import { api } from '@skating/convex/api';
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
import { joinAccident, openWebDoor, restoreMatchesDoor } from '@/lib/sheetDoors';
import { releaseAllSheetPhotos } from '@/lib/sheetPhotos';
import {
  clearStoredSheet,
  getSheet,
  getSheetAttempt,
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
import { LeaveDialog, ReportSheet } from './ReportSheet';
import { SHEET_FRAME } from './sheetFrame';
import {
  ABANDON_KEY,
  ACCIDENT_ANSWERED,
  accidentAnswered,
  closedSearch,
  doorKey,
  entryRecorded,
  leaveAsks,
  parseAbandonMarker,
  type SheetDoor,
  settleAbandonMarker,
  sheetDoorOf,
  sheetOpenEntry,
  webDoorParams,
} from './sheetHostModel';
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
  const [error, setError] = useState<string | null>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  /** The sheet's own Cancel is asking *Leave without posting?*: the blocker never asks over it. */
  const [sheetAsking, setSheetAsking] = useState(false);

  /** The Report a door opened on *Someone went through the ice*: shown first, at that section. */
  const [accidentAt, setAccidentAt] = useState<string | null>(null);

  const open = door.kind !== 'none';
  const key = doorKey(door);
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

  // ── The leave guard (5.31): ×, Esc, Back, Forward and any link go through it ────────────────────
  const blocker = useBlocker({
    shouldBlockFn: ({ next }) => {
      const nextDoor = sheetDoorOf(skaterRootSearchSchema.parse(next.search ?? {}));
      if (doorKey(nextDoor) === key) return false;
      return leaveAsks({ how: 'close', sheet, attempt, persistedAt });
    },
    enableBeforeUnload: () => open && leaveAsks({ how: 'close', sheet, attempt, persistedAt }),
    disabled: !open,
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

  /** The accident door is answered, for this entry in the browser's history (`ACCIDENT_ANSWERED`). */
  const markAccidentAnswered = useCallback(() => {
    void navigate({
      to: '.',
      search: (prev: Record<string, unknown>) => prev,
      state: (prev: Record<string, unknown>) => ({ ...prev, [ACCIDENT_ANSWERED]: true }),
      replace: true,
      resetScroll: false,
      ignoreBlocker: true,
    } as never);
  }, [navigate]);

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
      setAccidentAt(null);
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
    // *Someone went through the ice* over a report already being written: the section joins it, and
    // everything in it stays. A Post on its way out takes no change, and is shown as it is.
    const joinIfAccident = async () => {
      if (!params.accident || postCreateSent(getSheetAttempt())) return;
      if (accidentAnswered(navState)) {
        const told = getSheet()?.reports.filter((r) => r.sheet.scalars.accident !== undefined);
        const here = told?.find((r) => r.sheet.waterBodyId === params.body) ?? told?.[0];
        setAccidentAt(here?.id ?? null);
        return;
      }
      const opened = await openWebDoor(convex, params, profile?.showPutInDefault, Date.now());
      if (answered.current !== key || opened === null) return;
      let at: { reportId: string; added: boolean } | null = null;
      updateSheet((post) => {
        const { post: next, ...where } = joinAccident(post, opened);
        at = where;
        return next;
      });
      const joined = at as { reportId: string; added: boolean } | null;
      if (joined === null) return;
      setAccidentAt(joined.reportId);
      markAccidentAnswered();
      if (!joined.added) return;
      capture('accident_section_added', { entry: 'water_body' });
      toast({ title: ACCIDENT_WEB_WORDS.joined });
    };
    // A sheet already open for this door is the one being written — never rebuilt under the author.
    // A sent Post is kept whatever the door: it may be live, and only a retry finds out.
    if (
      sheet !== null &&
      (restoreMatchesDoor(sheet, params) || postCreateSent(getSheetAttempt()))
    ) {
      settleAbandon(sheet.draftId);
      if (door.kind === 'skate') counted();
      keptOverSkate(sheet, params.skate, postCreateSent(getSheetAttempt()));
      void joinIfAccident();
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
        settleAbandon(restored.sheet.draftId);
        if (door.kind === 'skate') counted();
        keptOverSkate(restored.sheet, params.skate, postCreateSent(restored.attempt));
        capture('report_draft_restored');
        void joinIfAccident();
        // The reconnect hook fires only on the way into online; a restore owed a resend gets one try.
        if (restored.resendArmed) {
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
      if (params.accident) {
        setAccidentAt(next.reports[0]?.id ?? null);
        markAccidentAnswered();
        capture('accident_section_added', { entry: 'water_body' });
      }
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
    markAccidentAnswered,
    navigate,
    leaveTo,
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

  const ready = sheet !== null && !restoring && error === null;
  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={(next, details) => {
        if (!next && details.reason === 'escape-key') close();
      }}
    >
      <DialogContent
        ref={setContainer}
        size="viewer"
        // The words are where a report starts (5.1), or the lake search before a lake (5.2). The
        // search is the page's last card, so where the page scrolls it opens at its top all the same.
        // The accident's section, opened straight from its door, is scrolled to.
        initialFocus={() => {
          const accident =
            accidentAt === null
              ? null
              : container?.querySelector<HTMLElement>('[data-slot="accident-title"]');
          if (accident != null) return accident;
          const start = container?.querySelector<HTMLElement>(
            '[data-attr="which-lake-search"], [data-attr="sheet-title"]',
          );
          if (start == null) return true;
          start.focus({ preventScroll: true });
          return false;
        }}
        data-slot="report-sheet-frame"
        className={cn(SHEET_FRAME, 'overflow-hidden bg-bg')}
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
                accidentAt={accidentAt}
              />
            ) : (
              <div className="flex size-full items-center justify-center">
                <CellLoader label={restoring ? 'Bringing your draft back' : 'Opening the report'} />
              </div>
            )}
          </SheetSlotsProvider>
        </SheetContainerProvider>
        {/* Inside the sheet, not beside it: drawn over it, and its Esc is its own (Keep writing). */}
        <LeaveDialog
          open={leaveAsked}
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
