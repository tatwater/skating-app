import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { type PostSheet, postCreateSent, sectionsFilled } from '@skating/core';
import {
  useBlocker,
  useCanGoBack,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { useConvex, useConvexAuth, useQuery } from 'convex/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { CellLoader } from '@/components/kit/meter';
import { toast } from '@/components/kit/toast';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { useAnalytics } from '@/lib/analytics';
import { endGpxRunsFor, gpxDrafts, useAnyGpxOnTheWay } from '@/lib/gpxRuns';
import { toastRefusal } from '@/lib/limitToast';
import { editOfReport, useSending } from '@/lib/sends';
import { postSheetOnWeb } from '@/lib/sheetActions';
import { openWebDoor, restoreMatchesDoor } from '@/lib/sheetDoors';
import {
  disarmResend,
  getSheet,
  getSheetAttempt,
  getSheetResend,
  keepSheet,
  readStoredSheet,
  resendSheet,
  restoreStoredSheet,
  setSheet,
  throwSheetAway,
  updateSheet,
  usePersistedAt,
  useSheet,
  useSheetAttempt,
  useSheetPhotosNotKept,
  useSheetResend,
  useSheetRestoring,
} from '@/lib/sheetStore';
import { type SkaterRootSearch, skaterRootSearchSchema } from '@/lib/skaterSearch';
import { useConnection } from '@/lib/useConnection';
import { cn } from '@/lib/utils';
import { SKATE_DOOR_WORDS } from '@/lib/watchWords';
import { CLOSING_MS } from '../panels/panelNavigation';
import { type DraftAnswer, DraftQuestion } from './DraftQuestion';
import { KeepDraftDialog } from './KeepDraftDialog';
import { LeaveDialog, ReportSheet } from './ReportSheet';
import { SHEET_CLIP, SHEET_FRAME } from './sheetFrame';
import {
  ABANDON_KEY,
  closedSearch,
  doorKey,
  draftIsElsewhere,
  entryRecorded,
  isOverPage,
  lakelessSearch,
  leaveAsks,
  parseAbandonMarker,
  type SheetDoor,
  settleAbandonMarker,
  sheetDoorOf,
  sheetOpenEntry,
  sheetPinsOut,
  webDoorParams,
} from './sheetHostModel';
import { closeTopSheetLayer } from './sheetLayers';
import { useSheetPhone } from './sheetLayout';
import { reportOnLake, withLake } from './sheetModel';
import { SheetContainerProvider, SheetSlotsProvider } from './sheetSlots';
import { SHEET_SLOTS } from './slots';
import { openSkateDoor } from './watchSkateDoor';

/** A lake looked up quicker than this shows nothing on the way. */
const LOOKUP_SHOWN_MS = 300;
/** How long the question waits for the name of the lake it's about. */
const LOOKUP_MS = 3000;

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
 *   go back to. Only a sheet that was opened over the page just behind it closes by that step
 *   (`isOverPage`): *Edit report*, which saves to where it was opened too, and *New report* (`useOpenNewReport`).
 *   Cancel throws the draft away.
 * - **Posted, it goes to the report**, which takes the sheet's place in the history: Back from it is the
 *   page that was under the sheet.
 * - **Closing asks** what to do with a new report that has something in it: keep it here, throw it
 *   away, or go on writing (`KeepDraftDialog`). With nothing to keep it in (an edit, or a browser that
 *   wouldn't store it) it asks whether to lose it (`LeaveDialog`). The browser's Back and any link
 *   close the sheet too, so the guard is a router blocker (5.31).
 */
export function ReportSheetHost() {
  const location = useRouterState({ select: (s) => s.location });
  const search = skaterRootSearchSchema.parse(location.search) as SkaterRootSearch;
  const door = sheetDoorOf(search);
  return <Host door={door} navState={location.state} />;
}

/** What the leave guard has stopped, and the way to let it go on. */
interface Guard {
  status: 'blocked' | 'idle';
  action?: string | undefined;
  proceed?: (() => void) | undefined;
}

function Host({ door, navState }: { door: SheetDoor; navState: unknown }) {
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const profile = useQuery(api.profiles.current, isAuthenticated ? {} : 'skip');
  const { capture } = useAnalytics();
  const sheet = useSheet();
  const attempt = useSheetAttempt();
  const persistedAt = usePersistedAt();
  const restoring = useSheetRestoring();
  const photosNotKept = useSheetPhotosNotKept();
  const resend = useSheetResend();
  const phone = useSheetPhone();
  const [error, setError] = useState<string | null>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  /** The sheet's own Cancel is asking *Leave without posting?*: the blocker never asks over it. */
  const [sheetAsking, setSheetAsking] = useState(false);

  const open = door.kind !== 'none';
  const key = doorKey(door);
  /** The door whose sheet is up. A draft about another lake waits on its question till then. */
  const [shown, setShown] = useState<string | null>(null);
  /** The lake asked for, while the draft in the store isn't about it (`DraftQuestion`); `null`, unread. */
  const [question, setQuestion] = useState<{
    lake: string | null;
    answer: (answer: DraftAnswer) => void;
  } | null>(null);
  /** That lake is being looked up, for long enough to say so: the loader is up, and can be closed. */
  const [lookingUp, setLookingUp] = useState(false);
  /** The door this mount already answered — what the author does to the sheet then is theirs. */
  const answered = useRef<string | null>(null);
  /** Which opening this is, so one that was closed answers nothing, its door opened again or not. */
  const opening = useRef(0);
  /** The draft this opening put up. A send of it that lands takes them to the report. */
  const up = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** The first door this host saw arrived with the page: a landing, not an in-app open. */
  const firstDoor = useRef<string | null>(null);
  if (firstDoor.current === null) firstDoor.current = key;

  // ── Closing ───────────────────────────────────────────────────────────────────────────────────
  const overPage = canGoBack && isOverPage(navState);
  /** What the leave guard below is holding as of the last render, for a save that lands under its question. */
  const guard = useRef<Guard>({ status: 'idle' });
  /** When it last asked to step back: a second press before the browser has would be a page further. */
  const steppedAt = useRef(Number.NEGATIVE_INFINITY);
  const stepBack = useCallback(
    (settled: boolean) => {
      const now = Date.now();
      if (now - steppedAt.current < CLOSING_MS) return;
      steppedAt.current = now;
      router.history.back({ ignoreBlocker: settled });
    },
    [router],
  );
  /**
   * Remove the sheet's params. `settled`: the author already answered the leave question (Cancel's
   * own dialog) or the sheet just went out — so the blocker is skipped. It has to be: the blocker
   * runs synchronously inside this navigation, holding the `shouldBlockFn` of the last commit,
   * whose sheet is still the touched one `setSheet(null)` just cleared — and would ask again.
   */
  const leaveTo = useCallback(
    (settled: boolean) => {
      if (overPage) return stepBack(settled);
      void navigate({
        to: '.',
        search: (prev: Record<string, unknown>) => closedSearch(prev),
        replace: true,
        ...(settled ? { ignoreBlocker: true } : {}),
      } as never);
    },
    [navigate, overPage, stepBack],
  );
  const close = useCallback(() => leaveTo(false), [leaveTo]);
  // *Save it for later* is Close with its question answered: the draft stays, and it says where. When
  // the browser wouldn't store it, the leave question asks, so nothing is promised that isn't kept.
  const saveForLater = useCallback(() => {
    const kept = keepSheet();
    if (kept) toast({ title: ACCIDENT_WEB_WORDS.saved });
    leaveTo(kept);
  }, [leaveTo]);

  /** What they wrote goes, and what was still on its way to it. The sheet's address is the caller's. */
  const throwAway = useCallback(() => {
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
    // Thrown away before its files end, so none of them has anything to say about it.
    throwSheetAway();
    if (current !== null && current.mode.kind !== 'edit') endGpxRunsFor(current.draftId);
  }, [attempt, capture, sheet]);
  const discard = useCallback(() => {
    throwAway();
    leaveTo(true);
  }, [leaveTo, throwAway]);

  const done = useCallback(
    (reportId: string) => {
      const editing = getSheet()?.mode.kind === 'edit';
      if (!editing) writeAbandonMarker(null);
      // A Post that went out has closed itself already, and what's stored by now may be another's.
      if (getSheet() !== null) setSheet(null);
      // Posted or saved: nothing is left to lose, whatever the last render's blocker still holds.
      const { status, action, proceed } = guard.current;
      // It landed with the leave question up over a Back: the browser has made that step already, and the
      // router is holding it, so what's in front of it is the page under the sheet.
      const steppedBack = status === 'blocked' && action !== 'PUSH' && action !== 'REPLACE';
      const toReport = (replace: boolean) =>
        void navigate({
          to: '/report/$id',
          params: { id: reportId },
          replace,
          ignoreBlocker: true,
        });
      // Closed while it was on its way: the entry they're on is a page's, and none of the sheet's to take.
      const at = skaterRootSearchSchema.parse(router.latestLocation.search);
      if (sheetDoorOf(at).kind === 'none') return toReport(false);
      // Let through, as a second would be a page further.
      if (editing && overPage) return steppedBack ? proceed?.() : stepBack(true);
      // The sheet's entry doesn't stay behind the report: Back from it would open an empty New report.
      if (steppedBack) return toReport(false);
      // By the sheet that's up now: the one that sent it may have been closed, and this one opened since.
      const over = router.history.canGoBack() && isOverPage(router.latestLocation.state);
      if (over) return toReport(true);
      // Landed on, so the page under the sheet has no entry but the sheet's: that one becomes the page.
      const page = router.buildLocation({
        to: '.',
        search: (prev: Record<string, unknown>) => closedSearch(prev),
      } as never);
      router.history.replace(page.href, {}, { ignoreBlocker: true });
      if (page.pathname === `/report/${reportId}`) return;
      // Two changes at once are written to the browser as one, which would lose this one.
      router.history.flush();
      toReport(false);
    },
    [navigate, overPage, router, stepBack],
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
   *
   * With no connection the lake is never read, so it isn't waited for: the question goes up without
   * it, and then the draft is all there is to open.
   */
  const askAbout = useCallback(
    async (waterBodyId: string, still: () => boolean): Promise<DraftAnswer> => {
      const timers: number[] = [];
      const after = (ms: number) =>
        new Promise<'unread'>((resolve) => {
          timers.push(window.setTimeout(() => resolve('unread'), ms));
        });
      timers.push(window.setTimeout(() => still() && setLookingUp(true), LOOKUP_SHOWN_MS));
      const read = await Promise.race([
        convex
          .query(api.waterBodies.get, { waterBodyId: waterBodyId as Id<'waterBodies'> })
          .catch(() => null),
        after(navigator.onLine ? LOOKUP_MS : LOOKUP_SHOWN_MS),
      ]);
      for (const timer of timers) window.clearTimeout(timer);
      const draft = getSheet();
      if (!still() || draft === null) return 'close';
      setLookingUp(false);
      if (read !== 'unread' && !read?.available) return 'keep';
      const lake =
        read === 'unread' ? null : { waterBodyId: read.body._id as string, name: read.body.name };
      if (lake !== null && reportOnLake(draft, lake.waterBodyId) !== undefined) return 'keep';
      const answer = await new Promise<DraftAnswer>((resolve) =>
        setQuestion({ lake: lake?.name ?? null, answer: resolve }),
      );
      setQuestion(null);
      if (answer === 'add' && lake !== null) {
        updateSheet((p) => withLake(p, lake, Date.now(), () => crypto.randomUUID()));
      }
      // The question said it isn't posted: a send it was owed doesn't go out on that answer.
      if (answer === 'keep') disarmResend();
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
      // Still the page it was opened over, and still closed by the step back to it.
      state: (prev: object) => prev,
      replace: true,
      ignoreBlocker: true,
    } as never);
  }, [strayed, navigate]);

  // A draft about another lake isn't drawn until it's settled what they mean.
  const waiting =
    shown !== key && sheet !== null && draftIsElsewhere(door, sheet, postCreateSent(attempt));

  // ── The leave guard (5.31): ×, Esc, Back, Forward and any link go through it ────────────────────
  const leaving = (sending: boolean) =>
    leaveAsks({
      sheet,
      attempt,
      persistedAt,
      fileComing: sheet !== null && gpxDrafts().includes(sheet.draftId),
      sending,
    });
  const blocker = useBlocker({
    shouldBlockFn: ({ next }) => {
      const nextDoor = sheetDoorOf(skaterRootSearchSchema.parse(next.search ?? {}));
      if (doorKey(nextDoor) === key) return false;
      // A draft kept behind this door's loader, or its message, isn't the one being closed.
      if (shown !== key) return false;
      // A door to a new report finds the draft still up, or asks about the lake itself.
      const another = nextDoor.kind === 'new' || nextDoor.kind === 'skate';
      if (another && sheet?.mode.kind === 'create') return false;
      return leaving(getSheetResend() === 'sending') !== 'nothing';
    },
    // A reload brings a stored draft back, so only one that isn't stored has anything to lose, its
    // Post on its way out or not.
    enableBeforeUnload: () => open && leaving(false) === 'lose',
    // Nothing is up to leave while a draft's question is: it's as it was, whichever way they go.
    disabled: !open || waiting || question !== null,
    withResolver: true,
  });
  guard.current = blocker;

  // Photos this browser couldn't keep live only in the page, the sheet open or closed over them: so
  // closing it asks nothing, and leaving the page (a reload, or off to a watch maker's sign-in) asks.
  useEffect(() => {
    if (!photosNotKept) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [photosNotKept]);

  // A GPX file being read or sent goes with the page too, and unlike the draft it isn't stored: so the
  // same prompt while one is on its way to the draft, on screen, closed, or waiting under an edit.
  const filesOnTheWay = useAnyGpxOnTheWay();
  useEffect(() => {
    if (!filesOnTheWay) return;
    const ask = (event: BeforeUnloadEvent) => {
      const drafts = [getSheet()?.draftId, readStoredSheet(Date.now())?.sheet.draftId];
      if (gpxDrafts().some((id) => drafts.includes(id))) event.preventDefault();
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [filesOnTheWay]);

  // It has stepped back, or been asked about instead: the next press of Close is a new one.
  const held = blocker.status === 'blocked';
  useEffect(() => {
    if (held || !open) steppedAt.current = Number.NEGATIVE_INFINITY;
  }, [held, open]);

  // A Back or a link while Cancel's question is up: held (leaving would lose the draft) but not asked
  // again — the question already up is the one that answers it.
  const heldUnderCancel = held && sheetAsking;
  useEffect(() => {
    if (heldUnderCancel) blocker.reset?.();
  }, [heldUnderCancel, blocker]);

  /** The host's leave question is up (5.31): the sheet's own Remove question gives way to it. */
  const leaveAsked = blocker.status === 'blocked' && !sheetAsking;
  /** There's somewhere to keep it, so that's what is asked. */
  const keepable = sheet?.mode.kind === 'create' && persistedAt !== null;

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

  /**
   * The last edit of this door's report is still waiting to be saved. Opened now, the form would have the
   * words from before it, and saving those would put them back.
   */
  const editWaiting = useSending(door.kind === 'edit' ? editOfReport(door.reportId) : '');

  // ── Opening: the door, the restore, the analytics ───────────────────────────────────────────────
  useEffect(() => {
    if (!open) {
      answered.current = null;
      opening.current += 1;
      up.current = null;
      setShown(null);
      setLookingUp(false);
      return;
    }
    if (!isAuthenticated || profile === undefined) return;
    if (answered.current === key) return;
    const params = webDoorParams(door);
    // A sheet already open for this door is the one being written — never rebuilt under the author.
    // A sent Post is kept whatever the door: it may be live, and only a retry finds out.
    const writing =
      sheet !== null && (restoreMatchesDoor(sheet, params) || postCreateSent(getSheetAttempt()));
    // Opened once it's saved, or wasn't. The form that sent it, still up after a crash, is shown.
    if (editWaiting && !writing) return;
    answered.current = key;
    opening.current += 1;
    up.current = null;
    setError(null);
    setLookingUp(false);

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

    const turn = opening.current;
    const still = () => opening.current === turn;
    const putUp = (draftId: string) => {
      up.current = draftId;
      setShown(key);
    };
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
      putUp(draft.draftId);
      return true;
    };
    if (writing) {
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
      if (!still()) return;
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
        // Unless they were just asked about it: that's the author writing again, and theirs to post.
        if (restored.resendArmed && getSheetResend() === 'waiting') {
          const result = await resendSheet(
            (s, previous) => {
              capture('report_post_retried', { offline: true });
              return postSheetOnWeb(convex, s, Date.now(), previous);
            },
            () => mounted.current && navigator.onLine && up.current === restored.sheet.draftId,
          );
          if (result.kind === 'posted') {
            capture('report_posted', { report_count: restored.sheet.reports.length });
            // Only while it is still the sheet on screen, whatever its address says by now: an author
            // who closed it and started another report while the resend was out keeps that work (the
            // store has already forgotten the posted one).
            if (result.stillOpen && up.current === restored.sheet.draftId) done(result.reportId);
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
          still,
        );
        if (!still() || opened.kind === 'left') return;
        if (opened.kind === 'sheet') {
          setSheet(opened.sheet);
          putUp(opened.sheet.draftId);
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
      if (!still()) return;
      if (next === null) {
        setError("That report isn't yours to edit, or it's no longer there.");
        return;
      }
      setSheet(next);
      putUp(next.draftId);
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
    editWaiting,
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

  /** What throwing it away doesn't undo, for both questions to say. */
  const outlasting = {
    sent: postCreateSent(attempt) || resend === 'sending',
    pinsOut: sheet !== null && sheetPinsOut(sheet, attempt),
  };
  // Gone, and on to wherever they were going: a held link or Back goes through.
  const throwAwayAndLeave = () => {
    throwAway();
    blocker.proceed?.();
  };

  const savingEdit = useSending(
    sheet?.mode.kind === 'edit' ? editOfReport(sheet.mode.reportId) : '',
  );
  // An edit's door draws that report's edit and nothing else: not a new report left open behind it, nor
  // another report's edit that was up as the address changed.
  const behind =
    door.kind === 'edit' &&
    sheet !== null &&
    !restoreMatchesDoor(sheet, webDoorParams(door)) &&
    !postCreateSent(attempt);
  const ready = sheet !== null && !behind && !restoring && !waiting && error === null;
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
        open={open && question === null && (!waiting || lookingUp)}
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
            // Still opening: the frame, not the loader's Close, which goes as the sheet arrives.
            if (start == null) return container ?? true;
            start.focus({ preventScroll: true });
            return false;
          }}
          data-slot="report-sheet-frame"
          data-phone={phone ? '' : undefined}
          // A phone on its side is past `md` and still has no room to inset it.
          className={cn(SHEET_FRAME, SHEET_CLIP, 'bg-bg data-phone:inset-0')}
        >
          <DialogTitle className="sr-only">
            {(ready ? sheet.mode.kind : door.kind) === 'edit' ? 'Editing a post' : 'New report'}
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
                <div className="relative flex size-full items-center justify-center">
                  {/* Where the sheet's own Close comes up: whatever this waits on, there's a way out. */}
                  <Button
                    size="sm"
                    data-attr="sheet-close"
                    className="absolute top-(--space-2) right-(--space-3_5)"
                    onClick={close}
                  >
                    Close
                  </Button>
                  <div className="flex flex-col items-center gap-(--space-4) px-(--space-8)">
                    <CellLoader
                      label={restoring ? 'Bringing your draft back' : 'Opening the report'}
                    />
                    {door.kind === 'edit' ? <OpensOnce saved={editWaiting} /> : null}
                  </div>
                </div>
              )}
            </SheetSlotsProvider>
          </SheetContainerProvider>
          {/* Inside the sheet, not beside it: drawn over it, and its Esc is its own (Keep writing). */}
          <LeaveDialog
            open={leaveAsked && !keepable && sheet !== null}
            editing={sheet?.mode.kind === 'edit'}
            saving={savingEdit}
            hazardsChanged={sheet?.reports.some((r) => r.hazardsChanged) ?? false}
            {...outlasting}
            container={container}
            onKeep={() => blocker.reset?.()}
            onLeave={throwAwayAndLeave}
          />
          <KeepDraftDialog
            open={leaveAsked && keepable}
            {...outlasting}
            photosNotKept={photosNotKept}
            container={container}
            onWrite={() => blocker.reset?.()}
            // Not kept after all: the question that takes this one's place says what goes.
            onKeep={() => keepSheet() && blocker.proceed?.()}
            onDiscard={throwAwayAndLeave}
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

/** An edit starts from what's posted, which has to be there and be fetched: what it's waiting for. */
function OpensOnce({ saved }: { saved: boolean }) {
  const { status } = useConnection();
  return (
    <p role="status" className="m-0 text-center text-row text-fg2 [text-wrap:pretty] empty:hidden">
      {saved
        ? 'Your last changes haven’t been saved yet. The report will open once they have.'
        : status === 'offline'
          ? 'No connection. The report will open once you’re back online.'
          : null}
    </p>
  );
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
