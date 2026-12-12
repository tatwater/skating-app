import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useMutation } from 'convex/react';
import {
  cloneElement,
  type MouseEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { loaded, read, readState, useConsoleReadSet } from '../../reads/consoleReads';
import { useMinuteNow } from '../../shell/presence';
import { useUndo } from '../../shell/undo';
import { firstName, personName } from '../person/personModel';
import { plainLinkTo } from './RecordItem';
import type { RecordLinkTo } from './RecordOpens';
import { RecordSheetView } from './RecordSheetView';
import type { RecordSitting } from './recordFollow';
import type { OpensCan, RecordLink } from './recordLinks';
import {
  countsPending,
  type EndingUndo,
  endingUndoWhat,
  type ItemRead,
  nextRestored,
  placeName,
  type RecordSubject,
  type RecordTab,
  type Restored,
  type RestoredEvent,
  receiptWords,
  type StandingCount,
  type StandingRow,
  type Target,
  targetKey,
} from './recordModel';
import { useRecordList } from './recordReads';
import type { RecordKind } from './recordWords';
import { RECORD_WORDS as W } from './recordWords';
import { type RecordServer, type RecordWriteResult, useRecordWrites } from './useRecordWrites';

/**
 * **The record sheet, wired** — opened from the person page's *On the record* row. It runs the
 * sheet's reads through the console's one read layer (the list's pages, the open item, a Post's
 * chooser) and its writes through one path, and hands both to `RecordSheetView`.
 *
 * - **Reads only while open**: nothing is asked of the server while the sheet is closed.
 * - **What it remembers is the sitting's**: the tab, the filter, the open item and every row
 *   restored here start over when the sheet opens again.
 * - **Standing's count and whether the record is being prepared** come from the person page, which
 *   already reads them (`people.person.hidden`, `contentRecord.recordPresence`); the counts by kind
 *   (`contentRecord.recordCounts`) are the sheet's own, read only while it is open.
 * - **Following a console link from *Opens*** (8.10) closes the sheet and hands the sitting to
 *   `onFollow`, which keeps it in the person's address so Back opens the sheet on the same item
 *   (`initial`, the sitting a page opened with). A skater-app link opens a new tab and leaves the
 *   sheet as it was; a link opened in a new tab (a modifier, the middle button) leaves it too.
 */
export type RecordSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subject: RecordSubject;
  standing: StandingCount | null;
  pending: boolean;
  container?: HTMLElement | null;
  /** The console pages the viewer may open from an item's *Opens*. */
  opensCan?: OpensCan;
  /** An *Opens* console link, as the router draws it. */
  linkTo?: RecordLinkTo;
  /** The sitting the sheet opens on when the page opened with one (Back from a link). */
  initial?: RecordSitting | null;
  /** A console link followed in place: where the sheet was, and where it goes. */
  onFollow?: (follow: { sitting: RecordSitting; to: RecordLink }) => void;
  /**
   * The item `initial` names is not on this person's record (gone, or someone else's): the pane
   * says so, and the page drops the sitting from its address so a reload doesn't open it again.
   */
  onInitialRefused?: () => void;
};

export function RecordSheet(props: RecordSheetProps) {
  // A fresh sitting each time it opens: nothing restored, nothing open. It starts on opening, so a
  // closing sheet slides out as it was; the sitting stays mounted, its reads live, until the slide
  // is over (`live`), then it unmounts and asks nothing more. Nothing is mounted, or asked of the
  // server, until it first opens — so a mounted sitting is always a live one.
  const [sitting, setSitting] = useState(0);
  const [wasOpen, setWasOpen] = useState(props.open);
  const [live, setLive] = useState(props.open);
  // The person's page this sheet belongs to: mounted while it is (the page remounts per person). A
  // write's receipt asks it once the write answers — never shown over another person's page.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const here = useCallback(() => mounted.current, []);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) {
      setSitting((n) => n + 1);
      setLive(true);
    }
  }
  if (!props.open && !live) return null;
  return (
    <SheetSitting
      key={sitting}
      {...props}
      // Only a sitting open as the page opened (sitting 0) starts where a followed link left it.
      initial={sitting === 0 ? (props.initial ?? null) : null}
      here={here}
      onClosed={() => setLive(false)}
    />
  );
}

/** The sitting's own state: the tab, the filter, the open item, the chooser, what was restored. */
export function useSittingState(initial: RecordSitting | null = null) {
  const [tab, setTab] = useState<RecordTab>(initial?.tab ?? 'standing');
  const [kind, setKind] = useState<RecordKind | null>(initial?.kind ?? null);
  const [selected, setSelected] = useState<Target | null>(initial?.selected ?? null);
  const [chooser, setChooser] = useState<Target | null>(null);
  const [restored, setRestored] = useState<readonly Restored[]>([]);
  // An answer that superseded nothing hands back the same array: nothing redraws for it.
  const settle = useCallback((event: RestoredEvent) => {
    setRestored((list) => nextRestored(list, event));
  }, []);
  return {
    tab,
    kind,
    selected,
    chooser,
    restored,
    onTab: useCallback((t: RecordTab) => {
      setTab(t);
      setSelected(null);
    }, []),
    onKind: useCallback((k: RecordKind | null) => {
      setKind(k);
      setSelected(null);
    }, []),
    onSelect: setSelected,
    onChooser: setChooser,
    /** A restore landed on a row the sheet holds: it keeps its place, with its undo, for now. */
    keepRestored: useCallback(
      (
        row: StandingRow | undefined,
        result: RecordWriteResult,
        at: number,
        actorId: string | null,
        cameWith?: Target,
      ) => {
        if (row === undefined) return;
        settle({
          kind: 'kept',
          restored: {
            row,
            at,
            actionId: result.actionId,
            actorId,
            undo: result.undoable ? { needsReason: result.undoNeedsReason } : null,
            ...(cameWith !== undefined && { cameWith }),
          },
        });
      },
      [settle],
    ),
    /** The server's answers that can supersede a kept row: the list, the open item, an Undo. */
    settle,
  };
}

function SheetSitting({
  open,
  onOpenChange,
  subject,
  standing,
  pending,
  container,
  onClosed,
  here,
  opensCan,
  linkTo,
  initial,
  onFollow,
  onInitialRefused,
}: RecordSheetProps & {
  here: () => boolean;
  onClosed: () => void;
}) {
  const now = useMinuteNow();
  const state = useSittingState(initial);
  const { tab, kind, selected, chooser } = state;
  // A console link from *Opens*: followed in place, it closes the sheet and leaves the sitting with
  // the page (`onFollow`); opened elsewhere (a modifier, another button), it leaves the sheet be.
  const sheetLinkTo = useCallback<RecordLinkTo>(
    (to) => {
      const link = (linkTo ?? plainLinkTo)(to) as ReactElement<{
        onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
      }>;
      return cloneElement(link, {
        onClick: (event: MouseEvent<HTMLAnchorElement>) => {
          link.props.onClick?.(event);
          if (event.defaultPrevented || event.button !== 0) return;
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          // Handed on, the page closes the sheet as it goes (it keeps the sitting); else it closes
          // here and the link goes on its own.
          if (onFollow === undefined) {
            onOpenChange(false);
            return;
          }
          event.preventDefault();
          onFollow({ sitting: { tab, kind, selected }, to });
        },
      });
    },
    [linkTo, onFollow, onOpenChange, tab, kind, selected],
  );
  const userId = subject.userId;

  // Mounted only while open or sliding out: every read here is the open sheet's own.
  const list = useRecordList({ tab, userId, kind });
  const { reads } = useConsoleReadSet({
    // Who is restoring, for a restored row's chip.
    viewer: read(api.profiles.current, {}),
    // The tabs' counts by kind, for the filter: only while the sheet is open.
    counts: read(api.contentRecord.recordCounts, { userId: userId as Id<'profiles'> }),
    item:
      selected !== null
        ? read(api.contentRecord.item, {
            targetType: selected.targetType,
            targetId: selected.targetId,
            // Only this person's item: an address naming another's reads as not found.
            subjectUserId: userId as Id<'profiles'>,
          })
        : null,
    choices:
      chooser !== null
        ? read(api.moderation.postRestoreChoices, { postId: chooser.targetId as Id<'posts'> })
        : null,
  });

  // The filter's counts, a secondary read: its value, or none to promise (`readState`).
  const countsState = readState(reads.counts);
  const counts = countsState.kind === 'value' ? countsState.value : null;
  const viewer = loaded(reads.viewer) ?? null;
  const viewerName = viewer === null ? null : personName(viewer);
  const viewerId = viewer === null ? null : (viewer._id as string);
  const setModerationStatus = useMutation(api.moderation.setModerationStatus);
  const overturnVerdict = useMutation(api.moderation.overturnVerdict);
  const keepOnRecord = useMutation(api.moderation.keepOnRecord);
  const server = useMemo<RecordServer>(
    () => ({
      setStatus: (args) => setModerationStatus(args),
      overturn: (args) => overturnVerdict(args),
      keep: (args) => keepOnRecord(args),
    }),
    [setModerationStatus, overturnVerdict, keepOnRecord],
  );
  const { announce, undo } = useUndo();

  // Where an item is, for its receipt: from the open item's read, else the row it was opened from.
  // The open item, a secondary read: its value, or nothing while on its way, failed or gone.
  const itemState = readState(reads.item);
  const item = itemState.kind === 'value' ? itemState.value : null;
  // The item the page opened on, refused by its read: the pane shows it as not found, and the
  // sitting leaves the address — once, while that item is still the one open.
  const seeded = initial?.selected ?? null;
  const refused =
    seeded !== null &&
    selected !== null &&
    targetKey(selected) === targetKey(seeded) &&
    itemState.kind === 'none';
  useEffect(() => {
    if (refused) onInitialRefused?.();
  }, [refused, onInitialRefused]);
  const rows = list.rows;
  const placeOf = useCallback(
    (target: Target) => {
      const key = targetKey(target);
      const from =
        item !== null && targetKey(item) === key ? item : rows.find((r) => targetKey(r) === key);
      return from === undefined ? null : placeName(target.targetType, from);
    },
    [item, rows],
  );
  const keepRestored = state.keepRestored;
  // Whether the sheet is open and staying: a restore that lands while it slides closed keeps no
  // row in a sitting on its way out (its receipt still says it, with its Undo).
  const staying = useRef(open);
  useLayoutEffect(() => {
    staying.current = open;
  }, [open]);
  const onRestored = useCallback(
    (target: Target, result: RecordWriteResult, withReportIds: readonly string[]) => {
      if (!staying.current || tab !== 'standing') return;
      const held = rows as StandingRow[];
      const rowOf = (t: Target) => held.find((r) => targetKey(r) === targetKey(t));
      const at = Date.now();
      const own = rowOf(target);
      keepRestored(own, result, at, viewerId);
      // The Reports chosen to come back with a Post leave Standing too: each keeps its row for the
      // sitting beside the Post's, on the same write — only beside it, since a Report's row goes when
      // the Post's does and its Undo is named from the Post's.
      if (own === undefined) return;
      for (const reportId of withReportIds) {
        const member = rowOf({ targetType: 'report', targetId: reportId });
        keepRestored(member, result, at, viewerId, target);
      }
    },
    [tab, rows, keepRestored, viewerId],
  );
  // The server's answers settle the rows kept for the sitting: Standing as loaded, the open item.
  const settle = state.settle;
  const standingRows =
    tab === 'standing' && list.status !== 'loading' && list.status !== 'error'
      ? (rows as StandingRow[])
      : null;
  useEffect(() => {
    if (standingRows !== null) settle({ kind: 'listed', rows: standingRows });
  }, [settle, standingRows]);
  useEffect(() => {
    if (item !== null) settle({ kind: 'item', item });
  }, [settle, item]);
  const comesBackOf = useCallback(
    (target: Target) =>
      item !== null && targetKey(item) === targetKey(target) ? item.comesBack : undefined,
    [item],
  );
  const onAct = useRecordWrites({
    server,
    announce,
    subject,
    placeOf,
    comesBackOf,
    onRestored,
    now,
    here,
  });

  return (
    <RecordSheetView
      open={open}
      onOpenChange={onOpenChange}
      onClosed={onClosed}
      {...(container !== undefined && { container })}
      subject={subject}
      standing={standing}
      pending={pending || countsPending(counts, null)}
      counts={counts}
      tab={tab}
      onTab={state.onTab}
      kind={kind}
      onKind={state.onKind}
      list={list}
      restored={state.restored}
      viewerFirst={viewerName === null ? W.notRecorded : firstName(viewerName)}
      selected={selected}
      onSelect={state.onSelect}
      item={reads.item}
      chooser={chooser}
      onChooser={state.onChooser}
      choices={reads.choices}
      now={now}
      onAct={onAct}
      {...(opensCan !== undefined && { opensCan })}
      linkTo={sheetLinkTo}
      onUndoRestored={(r: Restored) => {
        if (r.undo === null) return;
        // A Report kept with its Post undoes the Post's restore: the dialog names the Post's.
        const post =
          r.cameWith === undefined
            ? undefined
            : state.restored.find(
                (k) =>
                  k.actionId === r.actionId && targetKey(k.row) === targetKey(r.cameWith as Target),
              );
        const what = post ?? r;
        undo({
          actionId: r.actionId,
          needsReason: r.undo.needsReason,
          what: receiptWords(
            { kind: 'restore' },
            {
              kind: r.cameWith === undefined ? r.row.targetType : 'post',
              place: placeName(what.row.targetType, what.row),
              subject,
            },
            {},
            now,
          ).title,
        });
      }}
      onUndoEnd={(ending: EndingUndo, read: ItemRead) => {
        if (ending.undo.state !== 'available') return;
        undo({
          actionId: ending.actionId,
          needsReason: ending.undo.needsReason,
          // What happened, as every undo path says it: a restore's own receipt, or the ending's words.
          what: endingUndoWhat(ending, read, subject, now),
        });
      }}
    />
  );
}
