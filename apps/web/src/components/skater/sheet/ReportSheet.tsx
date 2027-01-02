import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faXmark } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  accidentPinType,
  DELETE_WITH_PINS_WORDS,
  type DraftPhoto,
  editTried,
  findPhoto,
  hazardDayRefusal,
  isMinor,
  type PostSheet,
  polygonBBox,
  postCreateSent,
  reassignPool,
  reportsInTimeOrder,
  type SheetReport,
  sectionsFilled,
  sentWithNoAnswer,
  sheetRefusals,
  unassignedPhotos,
  updateReport,
} from '@skating/core';
import { useConvex, useQuery } from 'convex/react';
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Kbd } from '@/components/kit/kbd';
import { toast } from '@/components/kit/toast';
import { INK_PRIMARY } from '@/components/skater/styles';
import {
  fileSpotWithReport,
  hasSpotToSend,
  withFiledSpots,
  withMovedSpot,
} from '@/lib/accidentSpot';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { useAnalytics } from '@/lib/analytics';
import { useBodyOutlines } from '@/lib/bodyOutlines';
import { useFeatureFlag } from '@/lib/featureFlags';
import { useGpxOnTheWay } from '@/lib/gpxRuns';
import { toastLimitRefusal, toastRefusal } from '@/lib/limitToast';
import { editOfReport, sending, useSending } from '@/lib/sends';
import { useShareDay } from '@/lib/shareDay';
import {
  editPhotos,
  postSheetOnWeb,
  type ShareAnswer,
  saveSheetEditOnWeb,
} from '@/lib/sheetActions';
import { sheetCandidates } from '@/lib/sheetCandidates';
import { sheetPhotoPreview } from '@/lib/sheetPhotos';
import { useResendOnReconnect } from '@/lib/sheetReconnect';
import {
  dismissSheetPhotosLost,
  getAuthorEdits,
  getSheet,
  getSheetResend,
  type SheetSender,
  type SheetSendResult,
  sendSheet,
  updateSheet,
  usePersistedAt,
  useSheetAttempt,
  useSheetPhotosLost,
  useSheetPhotosNotKept,
  useSheetResend,
} from '@/lib/sheetStore';
import { useConnection } from '@/lib/useConnection';
import { useMinuteNow } from '@/lib/useMinuteNow';
import { cn } from '@/lib/utils';
import { watchPostingClosedWords } from '@/lib/watchConnection';
import { WATCH_CARD_WORDS } from '@/lib/watchWords';
import { ReshapeHazard } from '../panels/ReshapeHazard';
import { PhoneInstrumentStrip } from '../phone/PhoneInstrumentStrip';
import { StillWaiting } from '../StillWaiting';
import { AccidentSpotFrame } from './AccidentSpotFrame';
import { AccidentWaitDialog } from './AccidentWaitDialog';
import { graveReport } from './accidentModel';
import { ConsoleModeProvider, useConsoleMode } from './ConsoleMode';
import { DropLight } from './DropLight';
import { endFromPhotos, guessedEndMs } from './endGuess';
import { goTo as goToAnswer, goToFirstGap } from './firstGap';
import { InstrumentPane } from './InstrumentPane';
import { LakeNameSearch } from './LakeNameSearch';
import {
  AllLakes,
  LAKES_LISTED_FROM,
  LakeTabs,
  LimitNote,
  openOf,
  TwoLines,
  topWords,
} from './LakeTabs';
import { LeaveQuestion, SENT_LEAVE_WORDS } from './LeaveQuestion';
import { changeHasWords } from './offItsLake';
import { addSheetPhotos, PhotoSorter } from './PhotoSorter';
import { PlacingFrame } from './PlacingFrame';
import { dayKey, fromAnotherDay } from './photoSort';
import { limitNote, overLimitWords, roomInPost } from './postLimit';
import { RemoveLakeDialog } from './RemoveLakeDialog';
import { pinsStayWords } from './RemoveTrack';
import { ReportPanels } from './ReportPanels';
import { SectionMeter } from './SectionMeter';
import { StatusSquare } from './SheetPanel';
import { SheetShare, sheetOffers, sheetShares } from './SheetShare';
import { SheetWords } from './SheetWords';
import { SHEET_COLUMN, SHEET_QUESTIONS } from './sheetFrame';
import { reportPinsOut, sheetHasWork, sheetPinsOut } from './sheetHostModel';
import { useSheetPhone } from './sheetLayout';
import {
  defaultFold,
  gapsFor,
  inTabOrder,
  lakeIsTracks,
  lakeRemovalWords,
  missingCount,
  needsAccidentWho,
  openGaps,
  refusalMessage,
  removeLake,
  type SheetRefusal,
  savedState,
  sectionsToOpen,
  setReportBody,
  standingRefusals,
  stillRefused,
  topGapsFor,
  withoutNoLake,
} from './sheetModel';
import { useSheetContainer, useSheetSlots } from './sheetSlots';
import { thicknessHolds, toFinish, UNREAD_THICKNESS_POST } from './ThicknessPanel';
import { UnfinishedHazardDialog } from './UnfinishedHazardDialog';
import { useUnfinishedHazards } from './unfinishedHazard';
import { useAccidentSpot } from './useAccidentSpot';
import { useAddPhotos } from './useAddPhotos';
import { ArrivedAtProvider, useOwnArrivedAt } from './useArrivedAt';
import { useReportLake } from './useBayBehind';
import { useEmailWarns } from './useEmailWarns';
import { isLake, isNoLake, useLakeReads } from './useLakeReads';
import { forgetOfferedHazards } from './useOfferedHazards';
import { usePhotoDrop } from './usePhotoDrop';
import { usePlaceAlongTracks } from './usePlaceAlongTracks';
import { WhichLakeCards } from './WhichLakeCards';

/** What leaving the sheet asks of the host. */
export interface ReportSheetExits {
  /** × or Esc: close, keeping the draft. The host's blocker asks first when that would lose it. */
  onClose: () => void;
  /** *Save it for later* (D503): the same, said: the host tells them where the draft is. */
  onSaveForLater: () => void;
  /** Cancel, confirmed: the draft is thrown away; the host closes. */
  onDiscard: () => void;
  /** Posted or saved: the host goes to the published report. */
  onDone: (reportId: string) => void;
  /**
   * Cancel's *Leave without posting?* is up (`true`) or answered (`false`): a Back or a link meanwhile
   * is held without the host asking a second time over it.
   */
  onAsking: (asking: boolean) => void;
}

const SENT_COPY =
  'This post was sent, but the server hasn’t responded, so it may already be up. It’s saved on this device and sends itself again when the connection comes back. It can’t take changes until it has landed, but once it does you’ll be able to edit it from its page.';

/** What came of an edit whose form was closed while it waited. */
export const EDIT_CLOSED_WORDS = {
  saved: 'Your changes to the report are saved.',
  notSaved: 'Your changes to the report weren’t saved',
} as const;

/** Words beside *Post*, and what makes them old: every box can be read, or the author changes something. */
interface FootMessage {
  words: string;
  overWhen: 'finished' | { editsPass: number };
}

const untilChanged = (words: string): FootMessage => ({
  words,
  overWhen: { editsPass: getAuthorEdits() },
});

/**
 * The New report sheet (B03 §5, boards 5.1–5.31): two panes over whatever page you came from. On
 * the left the instrument — the lake on its own map, the day's ruler, the weather you had — or,
 * until the open Report has a lake, *Which lake?*. On the right one sheet: your words and photos
 * first, then the questions in the fixed order (D187), the minimum-set ones open and the rest
 * folded to a line each; *Post* at its foot.
 *
 * The model, the doors, what refuses a Post and what *Post* does are all core's and the store's
 * (`postSheet`, `flushPost`, `sendSheet`) — the same sheet the phone draws; this is the composition.
 */
export function ReportSheet(props: SheetProps) {
  // Phone (row 9): the instrument is a summary strip, and a question opens the map over the sheet.
  const phone = useSheetPhone();
  return (
    <ArrivedAtProvider value={useOwnArrivedAt()}>
      <ConsoleModeProvider instrument={!phone}>
        <Sheet {...props} />
      </ConsoleModeProvider>
    </ArrivedAtProvider>
  );
}

interface SheetProps {
  post: PostSheet;
  exits: ReportSheetExits;
  /**
   * The host is asking *Leave without posting?* (a Back, a link): a lake's *Remove …?* closes as if
   * kept, so one question is up at a time and the leave's answer leaves nothing behind it.
   */
  leaveAsked?: boolean;
  /** The Report it opens on: the lake it was opened from. The first, when it wasn't from one. */
  startOn?: string;
}

function Sheet({ post, exits, leaveAsked = false, startOn }: SheetProps) {
  const convex = useConvex();
  const { capture } = useAnalytics();
  const profile = useQuery(api.profiles.current, {});
  const attempt = useSheetAttempt();
  const resend = useSheetResend();
  const persistedAt = usePersistedAt();
  const photosLost = useSheetPhotosLost();
  const photosNotKept = useSheetPhotosNotKept();
  const { status } = useConnection();
  const online = status !== 'offline';
  const outlines = useBodyOutlines();
  // The sheet is a viewer, a layer above an ordinary dialog: its own questions open inside it, or
  // they open unseen behind it (Cancel looked dead).
  const container = useSheetContainer();
  // Phone (row 9): one column, the instrument as its summary strip; its map opens over the sheet
  // while a question is asked on it (`PlacingFrame`).
  const phone = useSheetPhone();
  const { mode, setMode } = useConsoleMode();
  const { anotherReport, stackedHazard } = useSheetSlots();

  const [activeId, setActiveId] = useState(startOn ?? post.reports[0]?.id ?? '');
  const spot = useAccidentSpot(post);
  /** *You might want to wait a little* is up; answered once, it isn't asked again on a retry. */
  const [waiting, setWaiting] = useState(false);
  const waitAnswered = useRef(false);
  /** *Your hazard isn't posted yet*, asked at *Post*: the Report whose lake has one half told. */
  const findUnfinished = useUnfinishedHazards();
  const [unfinishedOn, setUnfinishedOn] = useState<string | null>(null);
  const goesWithout = useRef(new Set<string>());
  /** The Report whose hazard they went back to finish. */
  const [finishingOn, setFinishingOn] = useState<string | null>(null);
  const [refusals, setRefusals] = useState<SheetRefusal[]>([]);
  /** What the last *Post* or photo came to, beside what `refusals` says; over once `overWhen` is. */
  const [message, setMessage] = useState<FootMessage | null>(null);
  const minute = useMinuteNow();
  // Said of the sheet as it was: once what it asked for is there, or a time that hadn't come has, it
  // isn't said anymore. The server's words can't be checked from here, so the author's next change ends
  // those.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `minute` is when to look, not what at.
  useEffect(() => {
    setRefusals((said) =>
      said.length === 0
        ? said
        : inTabOrder(stillRefused(said, sheetRefusals(post, Date.now())), reportsInTimeOrder(post)),
    );
    setMessage((said) => {
      if (said === null) return said;
      if (said.overWhen !== 'finished')
        return getAuthorEdits() !== said.overWhen.editsPass ? null : said;
      const holds = post.reports.map((r) => thicknessHolds(r.sheet)).filter((w) => w !== null);
      if (holds.includes(said.words)) return said;
      return holds[0] === undefined ? null : { ...said, words: holds[0] };
    });
  }, [post, minute]);
  const footMessage =
    message?.words ?? (refusals.length > 0 ? refusalMessage(refusals, post.reports.length) : null);
  // Not this form's to remember: one drawn again after a crash is over the same save.
  const saving = useSending(post.mode.kind === 'edit' ? editOfReport(post.mode.reportId) : '');
  const drawn = useRef(true);
  useEffect(() => {
    drawn.current = true;
    return () => {
      drawn.current = false;
    };
  }, []);
  const [removing, setRemoving] = useState<SheetReport | null>(null);
  // Taking the lake off the only Report goes back to *Quick start* with the answers: a change, and asked
  // as one. Kept as it was asked, so the words hold still while the question closes.
  const [changing, setChanging] = useState(false);
  const [removalSays, setRemovalSays] = useState('');
  const removed = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const askRemove = (report: SheetReport) => {
    setChanging(post.reports.length === 1);
    setRemovalSays(lakeRemovalWords(post, report));
    removed.current = false;
    setRemoving(report);
  };
  useEffect(() => {
    if (leaveAsked) setRemoving(null);
  }, [leaveAsked]);
  const [discarding, setDiscarding] = useState(false);
  // "Also share to N groups" (9.7, 9.8): unticked each time a sheet opens, but a failed "Post and
  // share" keeps the choice on its attempt, so the sheet that comes back (a reload, a retry) is still
  // ticked. A ref too, so a reconnect's resend reads it as it is.
  const [shareTicked, setShareTicked] = useState(() => attempt?.shareToGroups === true);
  const attemptShares = attempt?.shareToGroups === true;
  const attemptId = attempt?.id;
  useEffect(() => {
    if (attemptId !== undefined && attemptShares) setShareTicked(true);
  }, [attemptId, attemptShares]);
  const shareRef = useRef(false);
  const shareAnswer = useRef<ShareAnswer | null>(null);

  const editing = post.mode.kind === 'edit';
  // A draft from before the sheet stopped at what a post holds.
  const overLimit = editing ? null : overLimitWords(roomInPost(post));
  // What an edit opened saying, so only an accident told for the first time is asked about.
  const [saidBefore] = useState(() => editing && graveReport(post) !== undefined);
  const grave = graveReport(post);
  const needsWait = grave !== undefined && !saidBefore;
  const sent = postCreateSent(attempt);
  const posting = resend === 'sending' || saving;
  // Files given to this Post are part of it: it goes once they're in, or refused.
  const filesOnTheWay = useGpxOnTheWay(post.draftId);
  const ordered = useMemo(() => reportsInTimeOrder(post), [post]);
  // What each lake still needs, for its tab: a sent Post isn't asked again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `minute` is when to look, not what at.
  const standing = useMemo(
    () => (sent || post.reports.length < 2 ? [] : standingRefusals(post, Date.now())),
    [post, sent, minute],
  );
  const active = post.reports.find((r) => r.id === activeId) ?? post.reports[0];
  const body = useReportLake(active);
  // The hazard being shown went with its lake, or came off the map: nothing here is it.
  const lookGone =
    mode?.kind === 'look' && body !== null && !body.hazards.some((h) => h.id === mode.hazardId);
  useEffect(() => {
    if (lookGone) setMode(null);
  }, [lookGone, setMode]);
  // Any photo can be placed from any tab, and its spot is filed with the report it is on: the lake
  // to press is that report's, or the pin lands on a lake the photo was never taken at. Read from the
  // sheet rather than the mode, since the photo can change reports while the question is open.
  const placing = mode?.kind === 'place' ? mode : null;
  const placingId =
    placing === null ? undefined : (findPhoto(post, placing.photoId)?.reportId ?? placing.reportId);
  const placed = post.reports.find((r) => r.id === placingId && r.id !== active?.id);
  const placedBody = useReportLake(placed);
  const lakeIds = useMemo(
    () =>
      [...new Set(post.reports.flatMap((r) => r.sheet.waterBodyId ?? []))] as Id<'waterBodies'>[],
    [post.reports],
  );
  const lakeReads = useLakeReads(lakeIds);
  // An address or a stored draft can name a lake that isn't one: ask again, rather than draw nothing.
  // Not quiet: the Post isn't what they pressed *Post* on anymore, so it doesn't resend itself.
  useEffect(() => {
    if (editing) return;
    for (const id of lakeIds) {
      if (isNoLake(lakeReads[id], post.dirty)) updateSheet((p) => withoutNoLake(p, id));
    }
  }, [editing, lakeIds, lakeReads, post.dirty]);
  const shareDay = useShareDay();
  const shareOffer = useQuery(
    api.groupShares.sheetOffer,
    !editing && lakeIds.length > 0 && lakeIds.every((id) => isLake(lakeReads[id]))
      ? { waterBodyIds: lakeIds, day: shareDay }
      : 'skip',
  );
  const sharing = !editing && sheetShares(shareOffer, shareTicked);
  const canPin = profile?.canPostHazards !== false;
  const emailWarns = useEmailWarns(post.reports, {
    offered: !editing && sheetOffers(shareOffer),
    canPin,
  });
  shareRef.current = sharing;
  useEffect(() => {
    if (active && active.id !== activeId) setActiveId(active.id);
  }, [active, activeId]);

  // The board's fold (5.1): the minimum-set questions open, the rest a line each — once per sheet,
  // quietly (the sheet's doing, not the author's), and never over a Post owed a resend. A report is
  // looked at once: every section open later is the author's doing, or a refused *Post*'s, and folding
  // them again would shut the question it had just gone to.
  const foldLooked = useRef(new Set<string>());
  useEffect(() => {
    if (getSheetResend() !== 'none') return;
    for (const r of post.reports) {
      if (foldLooked.current.has(r.id)) continue;
      foldLooked.current.add(r.id);
      if (defaultFold(r.sheet) === null) continue;
      // Folded inside the update, on the sheet as it stands then — never over a newer one.
      updateSheet(
        (p) =>
          updateReport(
            p,
            r.id,
            (x) => {
              const folded = defaultFold(x.sheet);
              return folded === null ? x : { ...x, sheet: folded };
            },
            { quiet: true },
          ),
        { quiet: true },
      );
    }
  }, [post.reports]);

  // The photo pool re-runs its rules when a lake's outline arrives (A10-7), or the sheet guesses when
  // a Report ended: photos with no place join it by their time. Quiet: the sheet's doing.
  const guesses = post.reports.map(guessedEndMs).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new guess is a reason to run it again; the update reads the sheet as it stands.
  useEffect(() => {
    if (!post.photos || post.photos.length === 0) return;
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    updateSheet(
      (p) =>
        reassignPool(p, sheetCandidates(p, outlines), (photo, r) =>
          fromAnotherDay(photo, r, timeZone),
        ),
      { quiet: true },
    );
  }, [outlines, post.photos, guesses]);
  usePlaceAlongTracks(post.reports);

  // A lake picked, or another lake's tab, starts at the top, where its title and words are, not wherever
  // the last one was scrolled to: one long column on a phone, the questions' own on a desk.
  const column = useRef<HTMLDivElement>(null);
  const questions = useRef<HTMLDivElement>(null);
  useEffect(() => forgetOfferedHazards, []);
  const showing = `${active?.id}:${active?.sheet.waterBodyId}`;
  const shown = useRef(showing);
  useEffect(() => {
    if (shown.current === showing) return;
    shown.current = showing;
    for (const box of [column.current, questions.current]) if (box !== null) box.scrollTop = 0;
  }, [showing]);
  // A refused *Post* goes to what it asks for, every time it's pressed: once the tab it's on is up
  // and its section is open, so after the effect above has put a new tab at its top.
  const [goTo, setGoTo] = useState<{ photos: boolean } | { unread: true } | null>(null);
  useEffect(() => {
    if (goTo === null || column.current === null) return;
    return 'unread' in goTo
      ? goToAnswer(toFinish(column.current))
      : goToFirstGap(column.current, goTo);
  }, [goTo]);

  const sender =
    (now: number): SheetSender =>
    (sheet, previous) =>
      postSheetOnWeb(convex, sheet, now, previous, {
        shareToGroups: shareRef.current,
        onShare: (answer) => {
          shareAnswer.current = answer;
        },
      });

  /** What came of a send — *Post* pressed, a retry, or a resend when the connection came back. */
  const afterSend = useCallback(
    (result: SheetSendResult) => {
      if (result.kind === 'skipped') return;
      if (result.kind === 'refused') {
        // A spot that got there ahead of a report that didn't is on the map: the sheet says so.
        updateSheet(withFiledSpots, { quiet: true });
        // A limit's refusal is a toast in its own words (D268), and the sheet keeps the Post — and
        // sends it once the window clears, unless the author changes it (`useResendOnReconnect`).
        if (result.refusal !== undefined) toastRefusal(result.refusal);
        else {
          // A watch maker's posting switch is the server's refusal, so it's a toast too (D268); so is
          // a day that a hazard drawn here can't have.
          const closed = watchPostingClosedWords(result.message);
          const badDay = hazardDayRefusal(result.message);
          if (closed !== null) toast({ title: closed, tone: 'warn' });
          else if (badDay !== null) toast({ title: badDay, tone: 'bad' });
          else setMessage(untilChanged(result.message));
        }
        return;
      }
      capture('report_posted', { report_count: post.reports.length });
      // Photos a limit left off a Post that went anyway, because it files a hazard (B07-2).
      if (result.notice !== undefined) toast({ title: result.notice });
      // The post stands either way; a share that couldn't start says why (D268: a toast).
      const share = shareAnswer.current;
      shareAnswer.current = null;
      if (share?.kind === 'refused') toast({ title: share.message, tone: 'bad' });
      // A Post that landed after the author moved on to another sheet leaves that one alone.
      if (result.stillOpen) exits.onDone(result.reportId);
    },
    [capture, exits, post.reports.length],
  );

  // A transient failure the author has not touched since goes out again when the connection returns.
  useResendOnReconnect((sheet, previous) => {
    capture('report_post_retried', { offline: true });
    return sender(Date.now())(sheet, previous);
  }, afterSend);

  /** To the first thing refused: its lake's tab, with the questions every lake was refused for open. */
  const goToRefused = (found: readonly SheetRefusal[]) => {
    for (const r of post.reports) {
      const gaps = sectionsToOpen(found, r.id);
      updateSheet((p) =>
        updateReport(p, r.id, (x) => ({ ...x, sheet: openGaps(x.sheet, gaps) }), { quiet: true }),
      );
    }
    const gapReport = post.reports.find((r) => r.id === found[0]?.reportId);
    if (gapReport) setActiveId(gapReport.id);
    // A new one each time, so a second press goes back to it.
    setGoTo({ photos: gapReport === undefined });
  };

  const onPost = async () => {
    if (filesOnTheWay) return;
    setMessage(null);
    const now = Date.now();
    // The server would refuse it, after the photos had gone up.
    if (!sent && overLimit !== null) {
      setMessage(untilChanged(overLimit));
      return;
    }
    // A thickness nobody could read is on the screen and not in the report: posting would drop it. So is a
    // spot they've placed and said nothing else of, which may be one that didn't hold (D748).
    // The open tab's first, so nobody is moved off the one in front of them.
    const unread = sent
      ? undefined
      : [active, ...ordered].find((r) => r !== undefined && thicknessHolds(r.sheet) !== null);
    if (unread !== undefined) {
      setMessage({
        words: thicknessHolds(unread.sheet) ?? UNREAD_THICKNESS_POST,
        overWhen: 'finished',
      });
      updateSheet(
        (p) =>
          updateReport(
            p,
            unread.id,
            (x) => ({ ...x, sheet: openGaps(x.sheet, new Set(['thickness'])) }),
            { quiet: true },
          ),
        { quiet: true },
      );
      setActiveId(unread.id);
      // A new one each time, so a second press goes back to it.
      setGoTo({ unread: true });
      return;
    }
    // A sent Post is not asked the create-only rules again: it may be live (flushPost skips them too).
    const found = sent ? [] : inTabOrder(sheetRefusals(post, now), ordered);
    setRefusals(found);
    if (found.length > 0) {
      capture('report_sheet_refused', { missing_count: missingCount(found) });
      goToRefused(found);
      return;
    }
    // A hazard left half told stays behind, and nothing on the way out would have said so.
    if (!sent && !editing) {
      const left = ordered.find((r) => {
        const hazard = findUnfinished(r.sheet.waterBodyId);
        return hazard !== null && !goesWithout.current.has(hazard.key);
      });
      if (left !== undefined) {
        setActiveId(left.id);
        setUnfinishedOn(left.id);
        return;
      }
    }
    // Badly hurt, or worse: the three reminders again, and they decide (D503). Never on a resend of
    // a Post that may be up, nor on an edit of a report that already said so.
    if (!sent && !waitAnswered.current && needsWait) {
      setActiveId(grave.id);
      setWaiting(true);
      return;
    }
    if (post.mode.kind === 'edit') {
      // It can be closed while it waits for a connection: what comes of it is said all the same, and
      // whatever they've opened since is left alone.
      const stillUp = () => getSheet()?.draftId === post.draftId;
      const photosNow = editPhotos(post);
      let leftOff = false;
      const save = async () => {
        // The spot first: it warns people whatever becomes of the words. The report takes it after.
        const pins: string[] = [];
        for (const r of post.reports) {
          if (!hasSpotToSend(r)) continue;
          const pin = await fileSpotWithReport(convex, r, now);
          if (pin === null) leftOff = true;
          else pins.push(pin);
        }
        return saveSheetEditOnWeb(convex, post, pins, (title) => toast({ title }), photosNow);
      };
      try {
        const reportId = await sending(editOfReport(post.mode.reportId), save());
        if (leftOff) toast({ title: ACCIDENT_WEB_WORDS.pinLeftOff });
        capture('report_updated');
        if (stillUp()) exits.onDone(reportId);
        else toast({ title: EDIT_CLOSED_WORDS.saved });
      } catch (error) {
        const up = stillUp();
        if (up) updateSheet(editTried, { quiet: true });
        if (toastLimitRefusal(error)) return;
        const words = error instanceof Error ? error.message : String(error);
        // Nor is anything said on a form that a crash has taken down.
        if (!up || !drawn.current) {
          toast({
            title: EDIT_CLOSED_WORDS.notSaved,
            description: words,
            tone: 'bad',
            timeout: 0,
          });
          return;
        }
        const badDay = hazardDayRefusal(words);
        if (badDay !== null) toast({ title: badDay, tone: 'bad' });
        else setMessage(untilChanged(words));
      }
      return;
    }
    if (attempt !== null) capture('report_post_retried', { offline: false });
    // Through the store, so *Post* and a reconnect's resend share one flight and one record.
    afterSend(await sendSheet(sender(now)));
  };

  // Open water or thin ice a failed send already put on the map stays there: the leave says so (B07).
  const pinsOut = sheetPinsOut(post, attempt);
  const onDiscard = () => {
    if (sheetHasWork(post, attempt, filesOnTheWay)) setDiscarding(true);
    else exits.onDiscard();
  };
  const { onAsking } = exits;
  useEffect(() => {
    if (!discarding) return;
    onAsking(true);
    return () => onAsking(false);
  }, [discarding, onAsking]);

  const minor = profile ? isMinor(profile.dateOfBirth, Date.now()) : false;
  const waitingForLake =
    active !== undefined && active.sheet.waterBodyId === undefined && active.coord === undefined;
  const photos = useAddPhotos(active, editing);
  const gpxOn = useFeatureFlag('gpx-import', false);
  // Dropped on the sheet, or on *Quick start*'s own photo box, or picked from it.
  const addPhotos = (files: File[]) =>
    void photos.add(files, {
      // A card of *Quick start*, then a button on the lake's map until there's a track.
      trackGoesOn:
        !gpxOn || editing || active?.activityId !== undefined
          ? null
          : waitingForLake
            ? WATCH_CARD_WORDS.title
            : 'Add your GPS track',
    });
  const drop = usePhotoDrop(minor || posting || sent ? null : addPhotos);

  const dayZone = body?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!active) return null;
  const asksAbout = post.reports.find((r) => r.id === unfinishedOn);
  const finishing = post.reports.find((r) => r.id === finishingOn)?.sheet.waterBodyId;
  const unfinished = findUnfinished(asksAbout?.sheet.waterBodyId);
  const spotFor = post.reports.find((r) => r.id === spot.pickingFor);
  // Saved as it's moved, whatever becomes of the rest of the form: it's a warning, and it's up already.
  const movePin = (hazardId: string) =>
    active.sheet.waterBodyId === undefined ? null : (
      <ReshapeHazard
        key={hazardId}
        hazardId={hazardId}
        waterBodyId={active.sheet.waterBodyId}
        type={accidentPinType(active.sheet.scalars.accident)}
        within={{
          container,
          onMoved: (coord) =>
            updateSheet(
              (p) => updateReport(p, active.id, (r) => withMovedSpot(r, coord), { quiet: true }),
              { quiet: true },
            ),
        }}
      />
    );
  const ordinal = ordered.findIndex((r) => r.id === active.id) + 1;
  const saved = savedState({ editing, persistedAt, online, now: Date.now() });
  /**
   * *Change lake*, on the one lake. With nothing said on the report and nothing on it, there's nothing to
   * ask about: it goes straight to *Quick start*, on every screen, however the lake got there. A sheet
   * nobody has touched is still untouched there.
   */
  const changeLake = (report: SheetReport) => {
    if (changeHasWords(post, report) || reportPinsOut(report, attempt)) return askRemove(report);
    updateSheet((p) => ({
      ...removeLake(p, report.id, () => crypto.randomUUID()),
      dirty: p.dirty,
    }));
    // The button pressed is gone with the strip: on to the search, which is what comes next.
    requestAnimationFrame(() =>
      column.current
        ?.querySelector<HTMLElement>('[data-attr="which-lake-search"]')
        ?.focus({ preventScroll: true }),
    );
  };
  const offlineCreate = !online && !editing;

  return (
    <div
      ref={root}
      data-slot="report-sheet"
      data-posting={posting ? '' : undefined}
      data-phone={phone ? '' : undefined}
      data-dropping={drop.over ? '' : undefined}
      className="relative flex size-full min-h-0 flex-col"
      {...drop.handlers}
    >
      {drop.over ? <DropLight /> : null}
      <SheetTop
        phone={phone}
        ordered={ordered}
        activeId={active.id}
        refusals={refusals}
        standing={standing}
        editing={editing}
        inert={posting}
        saved={saved}
        onSelect={setActiveId}
        onRemove={ordered.length > 1 ? askRemove : changeLake}
        onClose={exits.onClose}
      />
      {minor ? (
        <p className="m-0 p-(--space-6) text-row text-fg2">
          Reports are shared publicly with the community, so posting opens when you turn 18. You can
          keep reading reports in the meantime.
        </p>
      ) : (
        <div
          ref={column}
          data-slot="sheet-column"
          // The foot is stuck over the column's end: a field scrolled to must clear it.
          className={SHEET_COLUMN}
        >
          {waitingForLake && (phone || placed === undefined) ? (
            <WhichLake
              ordinal={ordinal}
              reportId={active.id}
              otherLakes={lakeIds}
              photosBusy={photos.busy}
              photosAdded={[...active.photos, ...unassignedPhotos(post)]}
              onPhotos={addPhotos}
            />
          ) : phone ? (
            <PhoneInstrumentStrip
              key={active.id}
              report={active}
              body={body}
              inert={posting || sent}
              {...(!editing && ordered.length === 1 && !lakeIsTracks(active)
                ? { onChange: () => changeLake(active) }
                : {})}
            />
          ) : (
            <InstrumentPane
              editing={editing}
              key={placed?.id ?? active.id}
              report={placed ?? active}
              ordered={ordered}
              body={placed === undefined ? body : placedBody}
              elsewhere={
                placed !== undefined && placed.sheet.waterBodyId !== active.sheet.waterBodyId
              }
              inert={posting || sent}
            />
          )}
          <aside
            aria-label="Your report"
            // A tablet held up gives the lake and the day as much room as the questions.
            className="flex w-[29.25rem] max-lg:not-in-data-phone:w-[22rem] shrink-0 flex-col min-h-0 in-data-phone:min-h-fit in-data-phone:w-full in-data-phone:flex-1"
          >
            <div ref={questions} data-slot="sheet-questions" className={SHEET_QUESTIONS}>
              <Notices
                sent={sentWithNoAnswer(attempt, { sending: posting, offline: !online })}
                overLimit={sent ? null : overLimit}
                photosLost={photosLost}
                photosNotKept={photosNotKept}
              />
              <div inert={posting || sent} className="empty:hidden">
                <PhotoSorter post={post} activeId={active.id} onActivate={setActiveId} />
              </div>
              <div
                inert={posting || sent}
                // Nothing between the line under the words and the first question but the question's own row.
                className={cn('flex flex-col', (posting || sent) && 'opacity-50')}
              >
                <SheetWords
                  post={post}
                  ordered={ordered}
                  editing={editing}
                  activeReport={active}
                  timeZone={dayZone}
                />
                <div
                  inert={waitingForLake}
                  className={cn(waitingForLake && 'opacity-30')}
                  {...(waitingForLake ? { 'aria-hidden': true } : {})}
                >
                  {/* Keyed by the Report as it's sent: the panels hold their own affordance state, a place
                      chosen for a number not typed yet included, and a Report that has let go of its lake
                      has a new key (`withoutTrack`). */}
                  <ReportPanels
                    key={`${active.id}:${active.idempotencyKey}`}
                    report={active}
                    body={body}
                    gaps={gapsFor(refusals, active.id)}
                    topGaps={topGapsFor(refusals, active.id)}
                    editing={editing}
                    accessKept={post.mode.kind === 'edit' && post.mode.access === undefined}
                    keptLine={post.mode.kind === 'edit' ? post.mode.gettingOnNote : undefined}
                    photoEnd={endFromPhotos(post, active, {
                      now: Date.now(),
                      dayOf: (ms) => dayKey(ms, dayZone),
                    })}
                    accident={{
                      spot,
                      canPin,
                      needsWho: needsAccidentWho(refusals, active.id),
                      movePin,
                    }}
                  />
                </div>
              </div>
              {phone && !editing && ordered.length === 1 && !waitingForLake ? (
                <div inert={posting} className={cn('pt-(--space-2)', posting && 'opacity-50')}>
                  {anotherReport?.({
                    activeReportId: active.id,
                    onAdded: setActiveId,
                    variant: 'button',
                  })}
                </div>
              ) : null}
              <div className="h-9 shrink-0" />
            </div>
            {!editing && sheetOffers(shareOffer) && (
              <SheetShare
                offer={shareOffer}
                checked={shareTicked}
                disabled={posting || sent || offlineCreate}
                thinIce={emailWarns}
                onCheckedChange={setShareTicked}
              />
            )}
            <SheetFoot
              {...(phone
                ? {
                    meter: (
                      <span className="flex items-center gap-(--space-2_5)">
                        <SectionMeter
                          answered={sectionsFilled(active.sheet)}
                          needed={gapsFor(refusals, active.id).size}
                        />
                        <span className="font-(family-name:--family-mono) text-mono-sm leading-none whitespace-nowrap text-fg2">
                          {sectionsFilled(active.sheet)} of 10
                        </span>
                      </span>
                    ),
                  }
                : {})}
              editing={editing}
              unchanged={editing && !post.dirty}
              sharing={sharing}
              sent={sent}
              posting={posting}
              waiting={filesOnTheWay}
              offline={offlineCreate}
              message={footMessage}
              {...(refusals.length > 0 && message === null
                ? { onMessage: () => goToRefused(refusals) }
                : {})}
              onCancel={onDiscard}
              onPost={() => void onPost()}
            />
          </aside>
        </div>
      )}

      <RemoveLakeDialog
        open={removing !== null}
        lake={removing?.bodyName ?? 'this lake'}
        changing={changing}
        says={removalSays}
        pinsStay={
          removing !== null && reportPinsOut(removing, attempt)
            ? pinsStayWords(removing.bodyName ?? 'this lake')
            : null
        }
        container={container}
        // The tab that asked is gone, and its focus with it: on to the lake that's open now, or to the
        // search for the next one.
        finalFocus={() =>
          (removed.current &&
            root.current?.querySelector<HTMLElement>(
              changing ? '[data-attr="which-lake-search"]' : '[role="tab"][aria-selected="true"]',
            )) ||
          true
        }
        onKeep={() => setRemoving(null)}
        onRemove={() => {
          const id = removing?.id;
          removed.current = true;
          setRemoving(null);
          if (id === undefined) return;
          // The open one gone, the one beside it opens: the one after, or the one before the last.
          const at = ordered.findIndex((r) => r.id === id);
          const beside = ordered[at + 1] ?? ordered[at - 1];
          if (id === active?.id && beside !== undefined) setActiveId(beside.id);
          updateSheet((p) => removeLake(p, id, () => crypto.randomUUID()));
        }}
      />

      <UnfinishedHazardDialog
        hazard={unfinished}
        lake={asksAbout?.bodyName}
        container={container}
        onKeep={() => setUnfinishedOn(null)}
        onPost={() => {
          if (unfinished !== null) goesWithout.current.add(unfinished.key);
          setUnfinishedOn(null);
          void onPost();
        }}
        onFinish={() => {
          capture('hazard_flow_started', { entry: 'report_sheet' });
          setFinishingOn(unfinishedOn);
          setUnfinishedOn(null);
        }}
      />
      {finishingOn !== null && finishing !== undefined
        ? stackedHazard?.({
            waterBodyId: finishing,
            reportId: finishingOn,
            container,
            onClose: () => setFinishingOn(null),
          })
        : null}

      {grave !== undefined ? (
        <AccidentWaitDialog
          // Down while the spot is picked on its map, and back with it on.
          open={waiting && spot.pickingFor === null}
          report={grave}
          editing={editing}
          canPin={canPin}
          spot={spot}
          container={container}
          onKeep={() => setWaiting(false)}
          onSave={() => {
            setWaiting(false);
            exits.onSaveForLater();
          }}
          onPost={() => {
            waitAnswered.current = true;
            setWaiting(false);
            void onPost();
          }}
        />
      ) : null}
      {phone && mode !== null ? (
        <PlacingFrame
          mode={mode}
          report={placed ?? active}
          container={container}
          onClose={() => setMode(null)}
        />
      ) : null}
      {spotFor !== undefined ? (
        <AccidentSpotFrame
          report={spotFor}
          body={spotFor.id === active.id ? body : null}
          container={container}
          onPlace={(coord) => spot.place(spotFor.id, coord)}
          onClose={() => spot.pick(null)}
        />
      ) : null}

      <LeaveDialog
        open={discarding}
        editing={editing}
        saving={saving}
        sent={sent}
        pinsOut={pinsOut}
        hazardsChanged={post.reports.some((r) => r.hazardsChanged)}
        container={container}
        onKeep={() => setDiscarding(false)}
        onLeave={() => {
          setDiscarding(false);
          exits.onDiscard();
        }}
      />
    </div>
  );
}

/**
 * 5.31: *Leave without posting?* — Leave or Keep writing. Shared by Cancel and by the host's blocker
 * (Back, a link) when leaving would lose the draft. An edit was posted long ago: what it can lose is
 * its changes, and it says what isn't: the report itself, or a hazard already added or taken back.
 */
export function LeaveDialog({
  open,
  editing = false,
  saving = false,
  sent,
  pinsOut = false,
  hazardsChanged = false,
  container,
  onKeep,
  onLeave,
}: {
  open: boolean;
  editing?: boolean;
  /** An edit that's been sent and not answered: closing it doesn't call it back. */
  saving?: boolean;
  sent: boolean;
  /** An edit that added a hazard or took one back: those went through as they were made. */
  hazardsChanged?: boolean;
  /** A failed send put this post's open water or thin ice on the map already (B07). */
  pinsOut?: boolean;
  /** The sheet's frame: over the sheet the question has to open inside it, or it sits behind. */
  container?: HTMLElement | null;
  onKeep: () => void;
  onLeave: () => void;
}) {
  const leave = editing ? 'Leave without saving' : 'Leave without posting';
  if (editing && saving) {
    return (
      <LeaveQuestion
        open={open}
        title="Close before it’s saved?"
        leave="Close"
        keep="Stay here"
        container={container}
        onKeep={onKeep}
        onLeave={onLeave}
      >
        <p className="m-0 text-row text-fg1">
          Your changes haven’t been saved yet. You can close this and Gli will still try to send
          them, as long as you keep it open. We’ll tell you how it went. If you reload or close the
          tab, they’re lost.
        </p>
      </LeaveQuestion>
    );
  }
  return (
    <LeaveQuestion
      open={open}
      title={sent ? 'Leave without finding out?' : `${leave}?`}
      leave={leave}
      container={container}
      onKeep={onKeep}
      onLeave={onLeave}
    >
      <p className="m-0 text-row text-fg1">
        {sent
          ? SENT_LEAVE_WORDS
          : editing
            ? hazardsChanged
              ? 'Your unsaved changes to the report will be gone.'
              : 'Your changes will be gone. The report stays as it was.'
            : 'What you wrote here will be gone.'}
      </p>
      {editing && hazardsChanged ? (
        <p className="m-0 mt-2 text-row text-fg1">
          The hazards you added or took back stay that way. Those happened as soon as you did them.
        </p>
      ) : null}
      {pinsOut ? <p className="m-0 mt-2 text-row text-fg1">{DELETE_WITH_PINS_WORDS}</p> : null}
    </LeaveQuestion>
  );
}

// ── The top: kicker, a tab per Report, the status, Close ────────────────────────────────────────

/** Exported for the phone's stories: which row holds what is only true in a browser. */
export function SheetTop({
  phone,
  ordered,
  activeId,
  refusals,
  standing = [],
  editing,
  inert,
  saved,
  onSelect,
  onRemove,
  onClose,
}: {
  phone: boolean;
  ordered: SheetReport[];
  activeId: string;
  refusals: readonly SheetRefusal[];
  /** What a *Post* would be refused for now, whether or not one has been pressed. */
  standing?: readonly SheetRefusal[];
  editing: boolean;
  inert: boolean;
  saved: ReturnType<typeof savedState>;
  onSelect: (id: string) => void;
  onRemove: (report: SheetReport) => void;
  onClose: () => void;
}) {
  const { anotherReport } = useSheetSlots();
  const many = ordered.length > 1;
  const at = ordered.findIndex((r) => r.id === activeId);
  // Chosen from the list, the open one is brought back too, wherever the row was scrolled to.
  const [brought, setBrought] = useState(0);
  const tabs = (
    <LakeTabs
      phone={phone}
      ordered={ordered}
      activeId={activeId}
      refusals={refusals}
      standing={standing}
      editing={editing}
      inert={inert}
      brought={brought}
      onSelect={onSelect}
      onRemove={onRemove}
    />
  );
  const words = topWords({ editing, of: ordered.length });
  // An edit has its own reports, and can't be given another.
  const limit = editing ? null : limitNote({ reports: ordered });
  const allLakes =
    ordered.length >= LAKES_LISTED_FROM ? (
      <AllLakes
        phone={phone}
        words={words}
        limit={limit}
        ordered={ordered}
        activeId={activeId}
        refusals={refusals}
        standing={standing}
        inert={inert}
        onSelect={(id) => {
          onSelect(id);
          setBrought((n) => n + 1);
        }}
      />
    ) : null;
  const full = !editing && roomInPost({ reports: ordered }) <= 0;
  // The last one that fits takes *Another report* away, with the keyboard on it: on to the one it opened.
  const top = useRef<HTMLDivElement>(null);
  const wasFull = useRef(full);
  useEffect(() => {
    const filled = full && !wasFull.current;
    wasFull.current = full;
    if (!filled) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        top.current
          ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
          ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [full]);
  const another =
    !editing && !full && anotherReport !== undefined ? (
      <div inert={inert} className={cn('flex shrink-0 items-stretch', inert && 'opacity-50')}>
        {anotherReport({
          activeReportId: activeId,
          onAdded: onSelect,
          besideNote: limit !== null,
          ...(phone ? { variant: 'icon' as const } : {}),
        })}
      </div>
    ) : null;
  return (
    <>
      <div
        ref={top}
        data-slot="sheet-top"
        className={cn(
          'flex h-13 shrink-0 items-stretch border-0 border-b border-solid border-line pl-(--space-5_5) in-data-phone:pl-(--space-4)',
          // As far in as Close is from the other end: the tabs need the width more than the count does.
          !phone && many && 'pl-(--space-3_5)',
          // With nothing said before them, the tabs start at the edge.
          !phone && limit !== null && 'max-xl:pl-0',
        )}
      >
        {/* The row of tabs holds only some of the lakes, so it's said how many there are: on a phone, which
            has no room for a list at the end of the row, that's what opens it. */}
        {phone && allLakes !== null ? (
          allLakes
        ) : !phone && many ? (
          <TwoLines
            slot="sheet-open-of"
            lines={openOf(editing, at + 1, ordered.length)}
            className={cn(
              'mr-(--space-3_5) shrink-0 justify-center',
              // The note has the count, and a tablet's or a small laptop's row needs the width for the open lake's tab.
              limit !== null && 'max-xl:sr-only max-xl:mr-0',
            )}
          />
        ) : (
          <span className="mr-(--space-5_5) self-center text-kick leading-none font-medium tracking-head text-fg2 uppercase shrink-0 whitespace-nowrap in-data-phone:mr-(--space-3)">
            {words}
          </span>
        )}
        {phone ? null : (
          <>
            {tabs}
            {allLakes}
            {another}
            {limit !== null ? (
              <p role="status" className="m-0 flex shrink-0 items-center pl-(--space-4)">
                <LimitNote note={limit} />
              </p>
            ) : null}
          </>
        )}
        <div className="ml-auto flex items-center gap-(--space-4) pl-(--space-4) not-in-data-phone:shrink-0 in-data-phone:min-w-0 in-data-phone:pl-0 pr-(--space-3_5) in-data-phone:gap-(--space-3)">
          <span
            data-slot="sheet-saved"
            className={cn(
              'inline-flex items-center gap-(--space-2) in-data-phone:min-w-0 font-(family-name:--family-mono) text-mono-sm',
              saved.tone === 'warn' ? 'text-warn' : 'text-fg2',
            )}
          >
            {phone && saved.short === null ? null : (
              <StatusSquare
                state={
                  saved.tone === 'hollow' ? 'empty' : saved.tone === 'warn' ? 'needed' : 'filled'
                }
              />
            )}
            {phone ? (
              <>
                <span className="sr-only">{saved.text}</span>
                {saved.short !== null ? (
                  <span aria-hidden="true" className="truncate">
                    {saved.short}
                  </span>
                ) : null}
              </>
            ) : saved.short === null ? (
              saved.text
            ) : (
              // On a tablet held up, or beside a second lake's tab, the line in full has no room.
              <>
                <span className={cn('whitespace-nowrap max-lg:sr-only', many && 'sr-only')}>
                  {saved.text}
                </span>
                <span aria-hidden="true" className={cn('whitespace-nowrap', !many && 'lg:hidden')}>
                  {saved.short}
                </span>
              </>
            )}
          </span>
          <Button size="sm" data-attr="sheet-close" onClick={onClose}>
            Close
            <Kbd
              variant="dim"
              aria-hidden="true"
              className={cn('in-data-phone:hidden', limit !== null && 'max-xl:hidden')}
            >
              Esc
            </Kbd>
          </Button>
        </div>
      </div>
      {/* Phone: with more than one lake the tabs take a row of their own, the plus held at its end;
          one lake is named in the strip below, and *Another report* waits under the questions. */}
      {phone && many ? (
        <div
          data-slot="sheet-tabs"
          className="flex h-12 shrink-0 items-stretch border-0 border-b border-solid border-line"
        >
          {tabs}
          {another}
        </div>
      ) : null}
    </>
  );
}

// ── The left pane before a lake: Which lake? ─────────────────────────────────────────────────────

function WhichLake({
  ordinal,
  reportId,
  otherLakes,
  photosBusy,
  photosAdded,
  onPhotos,
}: {
  ordinal: number;
  reportId: string;
  /** The lakes the post's other reports are on. */
  otherLakes: readonly string[];
  photosBusy: boolean;
  /** This Report's photos and the ones on none yet: both are waiting for the lake asked for here. */
  photosAdded: readonly DraftPhoto[];
  onPhotos: (files: File[]) => void;
}) {
  const gpxEnabled = useFeatureFlag('gpx-import', false);
  const { gpxImport, googlePhotos, watchSkates } = useSheetSlots();
  const outlines = useBodyOutlines();
  // The ones already drawn, so knowing where they are is no read of its own.
  const near = otherLakes.flatMap((id) => {
    const outline = outlines[id];
    if (outline === undefined) return [];
    const box = polygonBBox(outline);
    return { lat: (box.minLat + box.maxLat) / 2, lng: (box.minLng + box.maxLng) / 2 };
  });
  // Named by its own heading.
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      // On a phone the sheet is one scrolling column: the cards keep their height above the words.
      className="flex min-h-0 min-w-0 flex-1 flex-col border-0 border-r border-solid border-line in-data-phone:flex-none"
    >
      <WhichLakeCards
        headingId={headingId}
        ordinal={ordinal}
        gpxEnabled={gpxEnabled}
        {...(gpxEnabled && gpxImport !== undefined
          ? {
              gpx: (lead, takesFiles) =>
                gpxImport({ reportId, onImported: () => {}, lead, takesFiles }),
            }
          : {})}
        photosBusy={photosBusy}
        photosAdded={photosAdded.map(({ id }) => ({ id, preview: sheetPhotoPreview(id) }))}
        onPhotos={onPhotos}
        {...(googlePhotos !== undefined
          ? {
              googlePhotos: googlePhotos({
                disabled: photosBusy,
                onPhotos: (drafts) => addSheetPhotos(drafts, outlines),
              }),
            }
          : {})}
        search={
          // Keyed by the Report: what's typed is one lake's, never the next one's.
          <LakeNameSearch
            key={reportId}
            onPick={(picked) => updateSheet((p) => setReportBody(p, reportId, picked))}
            near={near}
          />
        }
        {...(watchSkates !== undefined ? { watch: watchSkates({ reportId }) } : {})}
      />
    </section>
  );
}

// ── Notices and the foot ─────────────────────────────────────────────────────────────────────────

function Notices({
  sent,
  overLimit,
  photosLost,
  photosNotKept,
}: {
  sent: boolean;
  /** More reports than a post holds, and what to do about it (`overLimitWords`). */
  overLimit: string | null;
  photosLost: number;
  photosNotKept: boolean;
}) {
  const items: ReactNode[] = [];
  if (sent) {
    items.push(
      <Notice key="sent" tone="warn" slot="sent">
        {SENT_COPY}
      </Notice>,
    );
  }
  if (overLimit !== null) {
    items.push(
      <Notice key="over" tone="warn" slot="over-limit">
        {overLimit}
      </Notice>,
    );
  }
  if (photosLost > 0) {
    items.push(
      <Notice key="lost" tone="warn" slot="photos-lost" onDismiss={dismissSheetPhotosLost}>
        Your words are back; {photosLost} {photosLost === 1 ? 'photo' : 'photos'} couldn't be kept.
        Add {photosLost === 1 ? 'it' : 'them'} again before you post.
      </Notice>,
    );
  }
  if (photosNotKept) {
    items.push(
      <Notice key="not-kept" tone="plain" slot="photos-not-kept">
        This browser won't keep these photos if the page reloads. They're still here, and they still
        post.
      </Notice>,
    );
  }
  return items.length > 0 ? <div className="flex flex-col gap-(--space-2)">{items}</div> : null;
}

function Notice({
  tone,
  slot,
  onDismiss,
  children,
}: {
  tone: 'warn' | 'plain';
  slot: string;
  onDismiss?: () => void;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      data-slot={`notice-${slot}`}
      className={cn(
        'flex items-start gap-(--space-3) border border-solid p-(--space-3) text-assist leading-body [text-wrap:pretty]',
        tone === 'warn' ? 'border-warn-line bg-warn-wash text-fg1' : 'border-line2 text-fg2',
      )}
    >
      <span className="flex-1">{children}</span>
      {onDismiss ? (
        <button
          type="button"
          aria-label="Dismiss"
          data-attr="notice-dismiss"
          onClick={onDismiss}
          className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-control border-0 bg-transparent text-fg2 outline-none hover:text-fg focus-visible:shadow-focus"
        >
          <FontAwesomeIcon icon={faXmark} />
        </button>
      ) : null}
    </div>
  );
}

/** Exported for the phone's stories, as the top is. */
export function SheetFoot({
  meter,
  editing,
  unchanged = false,
  sharing,
  sent,
  posting,
  waiting = false,
  offline,
  message,
  onMessage,
  onCancel,
  onPost,
}: {
  /** Phone (row 9): the ten cells and "N of 10", where the desktop draws them on the lake's tab. */
  meter?: ReactNode;
  editing: boolean;
  /** An edit nobody has changed yet: there is nothing to save. */
  unchanged?: boolean;
  /** "Also share" ticked: *Post* reads *Post and share*. */
  sharing: boolean;
  sent: boolean;
  posting: boolean;
  /** Files given to the Post are still on their way: *Post* is busy until they're in. */
  waiting?: boolean;
  offline: boolean;
  message: string | null;
  /** Goes to what the message is about, where that's a place on the sheet. */
  onMessage?: () => void;
  onCancel: () => void;
  onPost: () => void;
}) {
  const label = posting
    ? editing
      ? 'Saving…'
      : 'Posting…'
    : editing
      ? 'Save changes'
      : sent
        ? 'Try again'
        : sharing
          ? 'Post and share'
          : 'Post';
  const line =
    message ??
    (offline ? 'Your draft is saved on this device. Post once you’re back online.' : null);
  const says =
    line !== null ? (
      <span
        role={message !== null ? 'alert' : 'status'}
        data-slot="sheet-foot-message"
        className={cn(
          'flex min-w-0 flex-1 items-start gap-(--space-2) text-assist leading-body [text-wrap:pretty]',
          message !== null ? 'text-warn' : 'text-fg2',
        )}
      >
        {onMessage !== undefined && message !== null ? (
          <button
            type="button"
            data-attr="sheet-foot-go"
            onClick={onMessage}
            className="cursor-pointer border-0 bg-transparent p-0 text-left text-inherit underline decoration-warn-line underline-offset-3 outline-none hover:decoration-warn focus-visible:shadow-focus"
          >
            {line}
          </button>
        ) : (
          line
        )}
      </span>
    ) : null;
  const cancel = (
    <Button data-attr="sheet-cancel" disabled={posting && !editing} onClick={onCancel}>
      {/* An edit on its way can't be called back, and can be left to it. */}
      {posting && editing ? 'Close' : 'Cancel'}
    </Button>
  );
  const post = (
    <Button
      variant="primary"
      data-attr="sheet-post"
      className={cn('min-w-35 in-data-phone:flex-1', INK_PRIMARY)}
      loading={posting || waiting}
      disabled={offline || unchanged}
      onClick={onPost}
    >
      {label}
    </Button>
  );
  // Always there for an edit, so what comes into it is read out.
  const wait = editing ? <StillWaiting waiting={posting} className="basis-full" /> : null;
  if (meter !== undefined) {
    return (
      <div
        data-slot="sheet-foot"
        // What it says, then the buttons across the foot. It wraps by itself: two rows on a phone
        // held up, one on a phone on its side, where height is what's short.
        className="sticky bottom-0 z-(--z-raised) flex shrink-0 flex-wrap items-center gap-x-(--space-4) gap-y-(--space-2) border-0 border-t border-solid border-line bg-bg px-(--space-4) pt-(--space-2_5) pb-[max(var(--space-3_5),env(safe-area-inset-bottom))]"
      >
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-(--space-1)">
          <span data-slot="sheet-foot-meter">{meter}</span>
          {says}
          {wait}
        </div>
        <div className="flex min-w-0 flex-1 basis-60 items-center gap-(--space-3)">
          {cancel}
          {post}
        </div>
      </div>
    );
  }
  return (
    <div
      data-slot="sheet-foot"
      className="flex shrink-0 flex-wrap items-center gap-x-(--space-3) gap-y-(--space-2) border-0 border-t border-solid border-line px-(--space-6) py-(--space-3_5)"
    >
      {/* Over the buttons, the form's whole width: between them it was a column of up to eight lines. */}
      {says !== null ? <div className="flex basis-full">{says}</div> : null}
      {wait}
      {cancel}
      <span className="flex-1" />
      {post}
    </div>
  );
}
