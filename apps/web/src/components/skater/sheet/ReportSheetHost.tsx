import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { type PostSheet, postCreateSent, sectionsFilled } from '@skating/core';
import { useBlocker, useNavigate, useRouterState } from '@tanstack/react-router';
import { useConvex, useConvexAuth, useQuery } from 'convex/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { CellLoader } from '@/components/kit/meter';
import { toast } from '@/components/kit/toast';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { useAnalytics } from '@/lib/analytics';
import { toastRefusal } from '@/lib/limitToast';
import { postSheetOnWeb } from '@/lib/sheetActions';
import { openWebDoor, restoreMatchesDoor } from '@/lib/sheetDoors';
import { releaseAllSheetPhotos } from '@/lib/sheetPhotos';
import {
  clearStoredSheet,
  getSheet,
  getSheetAttempt,
  getSheetResend,
  resendSheet,
  restoreStoredSheet,
  setSheet,
  updateSheet,
  usePersistedAt,
  useSheet,
  useSheetAttempt,
  useSheetPhotosNotKept,
  useSheetRestoring,
} from '@/lib/sheetStore';
import { releaseAllSheetTracks } from '@/lib/sheetTracks';
import { type SkaterRootSearch, skaterRootSearchSchema } from '@/lib/skaterSearch';
import { cn } from '@/lib/utils';
import { SKATE_DOOR_WORDS } from '@/lib/watchWords';
import { type DraftAnswer, DraftQuestion } from './DraftQuestion';
import { LeaveDialog, ReportSheet } from './ReportSheet';
import { SHEET_CLIP, SHEET_FRAME } from './sheetFrame';
import {
  ABANDON_KEY,
  closedSearch,
  doorKey,
  draftIsElsewhere,
  entryRecorded,
  lakelessSearch,
  leaveAsks,
  parseAbandonMarker,
  type SheetDoor,
  settleAbandonMarker,
  sheetDoorOf,
  sheetOpenEntry,
  webDoorParams,
} from './sheetHostModel';
import { closeTopSheetLayer } from './sheetLayers';
import { useSheetPhone } from './sheetLayout';
import { reportOnLake, withLake } from './sheetModel';
import { SheetContainerProvider, SheetSlotsProvider } from './sheetSlots';
import { SHEET_SLOTS } from './slots';
import { openSkateDoor } from './watchSkateDoor';

/**
 * The New report sheet's host (B03 §5, D242): mounted once in the skater layout, beside the page,
 * it reads `?post=` / `?postBody=` and opens the sheet over **whatever skater page is current** —
 * the page dims behind the scrim; the region map behind it is legitimate (§1.8).
 *
 * - **Doors.** `?post=new` a blank sheet (or the draft this browser kept for it), `?postBody=` its
 *   lake, `?post=<reportId>` that report for editing (`sheetDoors`), `?postSkate=<activityId>` a
 *   new report from one of the person's skates from their watch (`openSkateDoor`), whose refusals
 *   (gone, posted, too old) are toasts, never a message in the sheet. A door is answered once.
 * - **Restore.** A reload lands on the draft that was being written (`restoreStoredSheet`, with a
 *   restoring state while the photos come back); a draft that was owed a resend gets one try.
 * - **A lake the draft isn't about asks first** (`draftIsElsewhere`): a draft someone has begun is
 *   never dropped for a new door, and never opened as if it were about the lake on screen either.
 * - **Closing removes the params** (`replace`), never `history.back()` — a deep link has nothing to
 *   go back to. Close keeps the draft; Cancel throws it away.
 * - **The browser's Back closes the sheet too**, which would slip past the leave dialog — so the
 *   guard is a router blocker (5.31), asking whenever leaving would lose what was written.
 */
export function ReportSheetHost() {
  const location = useRouterState({ select: (s) => s.location });
  const search = skaterRootSearchSchema.parse(location.search) as SkaterRootSearch;
  const door = sheetDoorOf(search);
  return <Host door={door} navState={location.state} />;
}

function Host({ door, navState }: { door: SheetDoor; navState: unknown }) {
  const navigate = useNavigate();
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const profile = useQuery(api.profiles.current, isAuthenticated ? {} : 'skip');
  const { capture } = useAnalytics();
  const sheet = useSheet();
  const attempt = useSheetAttempt();
  const persistedAt = usePersistedAt();
  const restoring = useSheetRestoring();
  const photosNotKept = useSheetPhotosNotKept();
  const phone = useSheetPhone();
  const [error, setError] = useState<string | null>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  /** The sheet's own Cancel is asking *Leave without posting?*: the blocker never asks over it. */
  const [sheetAsking, setSheetAsking] = useState(false);

  const open = door.kind !== 'none';
  const key = doorKey(door);
  /** The door whose sheet is up. A draft about another lake waits on its question till then. */
  const [shown, setShown] = useState<string | null>(null);
  /** The lake asked for, while the draft in the store isn't about it (`DraftQuestion`). */
  const [question, setQuestion] = useState<{
    lake: string;
    answer: (answer: DraftAnswer) => void;
  } | null>(null);
  /** The door this mount already answered — what the author does to the sheet then is theirs. */
  const answered = useRef<string | null>(null);
  /** The first door this host saw arrived with the page: a landing, not an in-app open. */
  const firstDoor = useRef<string | null>(null);
  if (firstDoor.current === null) firstDoor.current = key;

  // ── Closing ───────────────────────────────────────────────────────────────────────────────────
  /**
   * Remove the sheet's params. `settled`: the author already answered the leave question (Cancel's
   * own dialog) or the sheet just went out — so the blocker is skipped. It has to be: the blocker
   * runs synchronously inside this navigation, holding the `shouldBlockFn` of the last commit,
   * whose sheet is still the touched one `setSheet(null)` just cleared — and would ask again.
   */
  const leaveTo = useCallback(
    (settled: boolean) => {
      void navigate({
        to: '.',
        search: (prev: Record<string, unknown>) => closedSearch(prev),
        replace: true,
        ...(settled ? { ignoreBlocker: true } : {}),
      } as never);
    },
    [navigate],
  );
  const close = useCallback(() => leaveTo(false), [leaveTo]);
  // *Save it for later* is Close said out loud: the draft stays, and it says where. When the browser
  // wouldn't store it, the leave question asks instead, so nothing is promised that isn't kept.
  const saveForLater = useCallback(() => {
    if (persistedAt !== null) toast({ title: ACCIDENT_WEB_WORDS.saved });
    leaveTo(false);
  }, [leaveTo, persistedAt]);

  const discard = useCallback(() => {
    const current = sheet;
    if (
      current !== null &&
      current.mode.kind === 'create' &&
      (current.dirty || postCreateSent(attempt))
    ) {
      capture('report_sheet_abandoned', {
        sections_answered: current.reports.reduce((n, r) => n + sectionsFilled(r.sheet), 0),
      });
    }
    if (current?.mode.kind !== 'edit') writeAbandonMarker(null);
    releaseAllSheetPhotos();
    releaseAllSheetTracks();
    setSheet(null);
    // An edit was never the stored one: a new report left for later stays where it is.
    if (current?.mode.kind !== 'edit') clearStoredSheet();
    leaveTo(true);
  }, [attempt, capture, leaveTo, sheet]);

  const done = useCallback(
    (reportId: string) => {
      const editing = getSheet()?.mode.kind === 'edit';
      if (!editing) writeAbandonMarker(null);
      setSheet(null);
      if (!editing) clearStoredSheet();
      // Posted or saved: nothing is left to lose, whatever the last render's blocker still holds.
      void navigate({ to: '/report/$id', params: { id: reportId }, ignoreBlocker: true });
    },
    [navigate],
  );

  // ── Back, with something open over the sheet ───────────────────────────────────────────────────
  /**
   * The placing map, *Where was it?* and a stacked hazard cover the sheet, so Back means out of
   * those: it closes the top one and the sheet stays (`sheetLayers`). Before the leave guard, which
   * would ask about the draft, and never rebuilt, so it stays before it.
   *
   * For a laptop: on a phone they close as every overlay does, before this hears of it
   * (`useBackToClose`).
   */
  const closeLayer = useCallback(
    ({ action }: { action: string }) =>
      action !== 'PUSH' && action !== 'REPLACE' && closeTopSheetLayer(),
    [],
  );
  useBlocker({ shouldBlockFn: closeLayer, enableBeforeUnload: false, disabled: !open });

  // ── A draft about another lake ─────────────────────────────────────────────────────────────────
  /**
   * Ask what to do with a draft that says nothing about the door's lake. `keep` as well when there's
   * no such lake to add, or it turns out to be on the draft under the lake it was merged into.
   */
  const askAbout = useCallback(
    async (waterBodyId: string, still: () => boolean): Promise<DraftAnswer> => {
      const read = await convex
        .query(api.waterBodies.get, { waterBodyId: waterBodyId as Id<'waterBodies'> })
        .catch(() => null);
      const draft = getSheet();
      if (!still() || draft === null) return 'close';
      if (!read?.available) return 'keep';
      const lake = { waterBodyId: read.body._id as string, name: read.body.name };
      if (reportOnLake(draft, lake.waterBodyId) !== undefined) return 'keep';
      const answer = await new Promise<DraftAnswer>((resolve) =>
        setQuestion({ lake: lake.name, answer: resolve }),
      );
      setQuestion(null);
      if (answer === 'add') {
        updateSheet((p) => withLake(p, lake, Date.now(), () => crypto.randomUUID()));
      }
      return answer;
    },
    [convex],
  );
  // Gone from under its question (Back, a link): that's an answer too.
  useEffect(() => {
    if (!open) question?.answer('close');
  }, [open, question]);

  /**
   * The address names the lake a report was opened on, and the report can stop being about it: that
   * lake wasn't added, or was changed for another. A reload would ask about it all over again.
   */
  const strayed =
    shown === key && sheet !== null && draftIsElsewhere(door, sheet, postCreateSent(attempt));
  useEffect(() => {
    if (!strayed) return;
    void navigate({
      to: '.',
      search: (prev: Record<string, unknown>) => lakelessSearch(prev),
      replace: true,
      ignoreBlocker: true,
    } as never);
  }, [strayed, navigate]);

  // ── The leave guard (5.31): ×, Esc, Back, Forward and any link go through it ────────────────────
  const blocker = useBlocker({
    shouldBlockFn: ({ next }) => {
      const nextDoor = sheetDoorOf(skaterRootSearchSchema.parse(next.search ?? {}));
      if (doorKey(nextDoor) === key) return false;
      return leaveAsks({ how: 'close', sheet, attempt, persistedAt });
    },
    enableBeforeUnload: () => open && leaveAsks({ how: 'close', sheet, attempt, persistedAt }),
    // Nothing is up to leave while a draft's question is: it's as it was, whichever way they go.
    disabled: !open || question !== null,
    withResolver: true,
  });

  // Photos this browser couldn't keep live only in the page, the sheet open or closed over them: so
  // closing it asks nothing, and leaving the page (a reload, or off to a watch maker's sign-in) asks.
  useEffect(() => {
    if (!photosNotKept) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [photosNotKept]);

  // A Back or a link while Cancel's question is up: held (leaving would lose the draft) but not asked
  // again — the question already up is the one that answers it.
  const heldUnderCancel = blocker.status === 'blocked' && sheetAsking;
  useEffect(() => {
    if (heldUnderCancel) blocker.reset?.();
  }, [heldUnderCancel, blocker]);

  /** The host's leave question is up (5.31): the sheet's own Remove question gives way to it. */
  const leaveAsked = blocker.status === 'blocked' && !sheetAsking;

  // A Post landing while the leave question is up (a reconnect's resend) closes the sheet past the
  // blocker, which still holds what it blocked — and would ask it again over the next sheet. Settled
  // as the sheet goes. A held link or × is dropped: letting it through would go where it was going.
  // A held Back is let through: the browser has already gone back, and a drop would send it forward
  // to an entry the Post's navigation replaced, leaving the router to swallow the next real Back.
  const heldPastClose = !open && blocker.status === 'blocked';
  useEffect(() => {
    if (!heldPastClose) return;
    if (blocker.action === 'PUSH' || blocker.action === 'REPLACE') blocker.reset?.();
    else blocker.proceed?.();
  }, [heldPastClose, blocker]);

  /** The next open settles a marker: the draft came back, or it was abandoned. */
  const settleAbandon = useCallback(
    (reopenedDraftId: string | null) => {
      const settled = settleAbandonMarker(readAbandonMarker(), reopenedDraftId);
      writeAbandonMarker(null);
      if (settled !== null) {
        capture('report_sheet_abandoned', { sections_answered: settled.sectionsAnswered });
      }
    },
    [capture],
  );

  // ── Opening: the door, the restore, the analytics ───────────────────────────────────────────────
  useEffect(() => {
    if (!open) {
      answered.current = null;
      setShown(null);
      return;
    }
    if (!isAuthenticated || profile === undefined) return;
    if (answered.current === key) return;
    answered.current = key;
    setError(null);

    const entry = sheetOpenEntry({
      door,
      landed: firstDoor.current === key,
      recorded: entryRecorded(navState),
    });
    // A skate door counts once a sheet is up: a skate that's gone or too old opens nothing.
    const counted = () => {
      if (entry !== null) capture('report_sheet_opened', { entry });
    };
    if (door.kind !== 'skate') counted();

    const params = webDoorParams(door);
    const still = () => answered.current === key;
    /** The draft goes up, once it's settled that it's the one they mean. `false`: they went back. */
    const toBeOpened = async (draft: PostSheet): Promise<boolean> => {
      if (door.kind === 'new' && door.waterBodyId !== undefined) {
        const going = postCreateSent(getSheetAttempt()) || getSheetResend() === 'sending';
        if (draftIsElsewhere(door, draft, going)) {
          const answer = await askAbout(door.waterBodyId, still);
          if (!still()) return false;
          if (answer === 'close') {
            leaveTo(true);
            return false;
          }
        }
      }
      setShown(key);
      return true;
    };
    // A sheet already open for this door is the one being written — never rebuilt under the author.
    // A sent Post is kept whatever the door: it may be live, and only a retry finds out.
    if (
      sheet !== null &&
      (restoreMatchesDoor(sheet, params) || postCreateSent(getSheetAttempt()))
    ) {
      void (async () => {
        if (!(await toBeOpened(sheet))) return;
        settleAbandon(sheet.draftId);
        if (door.kind === 'skate') counted();
        keptOverSkate(sheet, params.skate, postCreateSent(getSheetAttempt()));
      })();
      return;
    }
    void (async () => {
      const restored = await restoreStoredSheet(Date.now());
      if (answered.current !== key) return;
      if (
        restored !== null &&
        (restoreMatchesDoor(restored.sheet, params) || postCreateSent(restored.attempt))
      ) {
        setSheet(restored.sheet, restored.attempt, restored.resendArmed);
        if (!(await toBeOpened(restored.sheet))) return;
        settleAbandon(restored.sheet.draftId);
        if (door.kind === 'skate') counted();
        keptOverSkate(restored.sheet, params.skate, postCreateSent(restored.attempt));
        capture('report_draft_restored');
        // The reconnect hook fires only on the way into online; a restore owed a resend gets one try.
        // Unless a lake was just added to it: that's the author writing again, and theirs to post.
        if (restored.resendArmed && getSheetResend() === 'waiting') {
          capture('report_post_retried', { offline: true });
          const result = await resendSheet((s, previous) =>
            postSheetOnWeb(convex, s, Date.now(), previous),
          );
          if (result.kind === 'posted') {
            capture('report_posted', { report_count: restored.sheet.reports.length });
            // Only while it is still this opening's sheet: an author who closed it and started
            // another report while the resend was out keeps that work (the store has already
            // forgotten the posted one).
            if (result.stillOpen && answered.current === key) done(result.reportId);
          } else if (result.kind === 'refused' && result.refusal !== undefined) {
            // A limit still holds it: said in its own words, as a pressed *Post* says it (D268); the
            // sheet keeps the Post and sends it once the window clears (`useResendOnReconnect`).
            toastRefusal(result.refusal);
          }
        }
        return;
      }
      // An edit leaves a kept draft where it is, so opening one isn't the draft being given up on.
      if (door.kind !== 'edit') settleAbandon(null);
      if (params.skate !== undefined) {
        const opened = await openSkateDoor(
          convex,
          params.skate,
          profile?.showPutInDefault,
          Date.now(),
          () => answered.current === key,
        );
        if (answered.current !== key || opened.kind === 'left') return;
        if (opened.kind === 'sheet') {
          setSheet(opened.sheet);
          setShown(key);
          counted();
          return;
        }
        // A read that failed is a failure; a skate that can't start a report is a heads-up.
        const failed = opened.refusal.words === SKATE_DOOR_WORDS.failed;
        toast({ title: opened.refusal.words, tone: failed ? 'bad' : 'warn' });
        const reportId = opened.refusal.reportId;
        if (reportId !== undefined) {
          void navigate({ to: '/report/$id', params: { id: reportId }, replace: true });
        } else {
          leaveTo(true);
        }
        return;
      }
      const next = await openWebDoor(convex, params, profile?.showPutInDefault, Date.now());
      if (answered.current !== key) return;
      if (next === null) {
        setError("That report isn't yours to edit, or it's no longer there.");
        return;
      }
      setSheet(next);
      setShown(key);
    })();
  }, [
    open,
    isAuthenticated,
    profile,
    key,
    door,
    navState,
    sheet,
    convex,
    capture,
    done,
    settleAbandon,
    navigate,
    leaveTo,
    askAbout,
  ]);

  // ── Abandonment: a page hidden over an unsent, touched draft leaves a marker ──────────────────
  useEffect(() => {
    if (!open) return;
    const onHide = () => {
      const current = sheet;
      if (current === null || current.mode.kind !== 'create' || !current.dirty) return;
      writeAbandonMarker({
        draftId: current.draftId,
        sectionsAnswered: current.reports.reduce((n, r) => n + sectionsFilled(r.sheet), 0),
      });
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [open, sheet]);

  // A draft about another lake isn't drawn, nor a frame for it, until it's settled what they mean.
  const waiting =
    shown !== key && sheet !== null && draftIsElsewhere(door, sheet, postCreateSent(attempt));
  const ready = sheet !== null && !restoring && error === null;
  const startOn =
    sheet !== null && door.kind === 'new' && door.waterBodyId !== undefined
      ? reportOnLake(sheet, door.waterBodyId)?.id
      : undefined;
  return (
    <>
      {question !== null && sheet !== null ? (
        <DraftQuestion post={sheet} lake={question.lake} onAnswer={question.answer} />
      ) : null}
      <Dialog
        open={open && !waiting && question === null}
        ownsAddress
        disablePointerDismissal
        onOpenChange={(next, details) => {
          if (!next && details.reason === 'escape-key') close();
        }}
      >
        <DialogContent
          ref={setContainer}
          size="viewer"
          // The words are where a report starts (5.1), or the lake search before a lake (5.2). The
          // search is a laptop's last card, so where the page scrolls it opens at its top all the same.
          initialFocus={() => {
            const start = container?.querySelector<HTMLElement>(
              '[data-attr="which-lake-search"], [data-attr="sheet-title"]',
            );
            if (start == null) return true;
            start.focus({ preventScroll: true });
            return false;
          }}
          data-slot="report-sheet-frame"
          data-phone={phone ? '' : undefined}
          // A phone on its side is past `md` and still has no room to inset it.
          className={cn(SHEET_FRAME, SHEET_CLIP, 'bg-bg data-phone:inset-0')}
        >
          <DialogTitle className="sr-only">
            {sheet?.mode.kind === 'edit' ? 'Editing a post' : 'New report'}
          </DialogTitle>
          <SheetContainerProvider value={container}>
            <SheetSlotsProvider value={SHEET_SLOTS}>
              {error !== null ? (
                <HostMessage text={error} onClose={close} />
              ) : ready ? (
                <ReportSheet
                  post={sheet}
                  exits={{
                    onClose: close,
                    onSaveForLater: saveForLater,
                    onDiscard: discard,
                    onDone: done,
                    onAsking: setSheetAsking,
                  }}
                  leaveAsked={leaveAsked}
                  {...(startOn !== undefined ? { startOn } : {})}
                />
              ) : (
                <div className="flex size-full items-center justify-center">
                  <CellLoader
                    label={restoring ? 'Bringing your draft back' : 'Opening the report'}
                  />
                </div>
              )}
            </SheetSlotsProvider>
          </SheetContainerProvider>
          {/* Inside the sheet, not beside it: drawn over it, and its Esc is its own (Keep writing). */}
          <LeaveDialog
            open={leaveAsked}
            editing={sheet?.mode.kind === 'edit'}
            sent={postCreateSent(attempt)}
            container={container}
            onKeep={() => blocker.reset?.()}
            onLeave={() => {
              // An edit closed without saving leaves nothing behind to restore.
              if (sheet?.mode.kind === 'edit') setSheet(null);
              blocker.proceed?.();
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * A skate door that found a draft already being written: kept, and the skate is one pick away.
 * Nothing to say over a Post on its way out (it takes no change), or one already on the skate.
 */
function keptOverSkate(kept: PostSheet, skate: string | undefined, sent: boolean): void {
  if (skate === undefined || sent || kept.reports.some((r) => r.activityId === skate)) return;
  toast({ title: SKATE_DOOR_WORDS.keptDraft, tone: 'default' });
}

function HostMessage({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-(--space-4) p-(--space-8)">
      <p role="alert" className="m-0 text-row text-fg2">
        {text}
      </p>
      <button
        type="button"
        data-attr="sheet-close"
        onClick={onClose}
        className="h-btn-sm cursor-pointer rounded-control border-0 bg-transparent px-(--space-3) text-kick font-semibold tracking-head text-fg1 uppercase inset-ring inset-ring-line2 outline-none focus-visible:shadow-focus"
      >
        Close
      </button>
    </div>
  );
}

function readAbandonMarker() {
  try {
    return parseAbandonMarker(window.localStorage.getItem(ABANDON_KEY));
  } catch {
    return null;
  }
}

function writeAbandonMarker(marker: { draftId: string; sectionsAnswered: number } | null): void {
  try {
    if (marker === null) window.localStorage.removeItem(ABANDON_KEY);
    else window.localStorage.setItem(ABANDON_KEY, JSON.stringify(marker));
  } catch {
    // A disabled store: the marker is a convenience for the count, never for the draft.
  }
}
