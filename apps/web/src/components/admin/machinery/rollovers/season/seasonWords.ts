import {
  DORMANT_APPLIED_KEEP_MS,
  DORMANT_DRY_KEEP_MS,
  DRY_RUN_COOLDOWN_MS,
  PASS_NAME,
  ROLLOVER_DAILY_TIMES,
  ROLLOVER_RECURRENCE_JOB,
  ROLLOVER_STANDING_JOB,
  ROLLOVER_WINDOW_DAYS,
  STANDING_STALE_MS,
  STANDING_WINDOW_DAYS,
} from '@skating/core';

import {
  calendarDays,
  dayNumber,
  fixedTimeClock,
  fixedTimeWords,
  timeParts,
} from '../../../shell/timeWords';

/**
 * **A season's detail and the two presses, in words** (B01-8h-2; W-B): every string a person reads
 * on the season's body under its head, on *Dry run now*'s confirm and on *Resume the pass*. One place
 * for the copy pass. The numbers inside the rules (the windows, the six-hour rule, the week between
 * dry runs, the daily checks' times, how long a list is kept) are core's, never restated here.
 *
 * **D3.** *Dormant* is a body's standing on the map: off the push surfaces, drawn only zoomed in, back
 * on its next report. Nothing here says a word about a lake's ice. **No person, ever**: who pressed
 * is the audit row's alone.
 */

const n = (x: number) => x.toLocaleString('en-US');
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const STANDING_CHECK = ROLLOVER_DAILY_TIMES[ROLLOVER_STANDING_JOB];
const RECURRENCE_CHECK = ROLLOVER_DAILY_TIMES[ROLLOVER_RECURRENCE_JOB];

/**
 * The 1 July the gates next act on: this July's while its standing window is still open, else next
 * July's. A check time on a gate is read at that day's check, so it carries July's clock and zone
 * (*23:05 EDT* in New York), whatever the season it's read in.
 */
function gateJuly(now: number): number {
  const year = new Date(now).getUTCFullYear();
  const july = Date.UTC(year, 6, 1);
  return now < july + STANDING_WINDOW_DAYS * DAY_MS ? july : Date.UTC(year + 1, 6, 1);
}

/** A daily check's time as the viewer's clock on the first day its gate acts: *23:05 EDT*. */
const gateCheckTime = (t: { hourUTC: number; minuteUTC: number }, now: number, timeZone?: string) =>
  fixedTimeWords(t, gateJuly(now) - 1, timeZone);

/** The local hour from which a check the day before reads as *the evening before*. */
const EVENING_HOUR = 18;

/**
 * A gate's check as the viewer's clock, and where it falls against the named July days it acts on.
 * West of Greenwich a July day's check lands on the viewer's day before — *23:05 EDT, the evening
 * before each of those days* (*the day before* when that clock isn't evening yet, as in Hawaii);
 * otherwise on the day itself (*03:05 UTC on each of those days*). *The day after* is unreachable at
 * today's early-UTC check times, kept so a later time can't read as the wrong day. The window's days
 * stay named July days (never converted), so the clock must not read as if it fell on them.
 */
export const gateCheckWords = (
  t: { hourUTC: number; minuteUTC: number },
  now: number,
  timeZone?: string,
) => {
  const july = gateJuly(now);
  const local = fixedTimeClock(t, july - 1, timeZone);
  const at = local.at;
  const shift = dayNumber(at, timeZone) - dayNumber(july, 'UTC');
  const time = `${local.clock} ${local.zone}`;
  if (shift < 0) {
    const evening = timeParts(at, timeZone).hour >= EVENING_HOUR;
    return `${time}, the ${evening ? 'evening' : 'day'} before each of those days`;
  }
  if (shift > 0) return `${time}, the day after each of those days`;
  return `${time} on each of those days`;
};

/** The standing daily check's time on 1 July, the viewer's clock and zone (*23:05 EDT*). */
export const standingCheckTime = (now: number, timeZone?: string) =>
  gateCheckTime(STANDING_CHECK, now, timeZone);
/** The recurrence daily check's time on 1 July, the viewer's clock and zone (*23:00 EDT*). */
export const recurrenceCheckTime = (now: number, timeZone?: string) =>
  gateCheckTime(RECURRENCE_CHECK, now, timeZone);

/** A window's days, named and never converted: *1–14 July*. */
const julyDays = (days: number) => calendarDays(7, 1, days);

const STALE_HOURS = STANDING_STALE_MS / HOUR_MS;
const COOLDOWN_DAYS = DRY_RUN_COOLDOWN_MS / DAY_MS;

// ── The stats ───────────────────────────────────────────────────────────────────────────────────

export const STAT_GOING_DORMANT = 'Going dormant';
export const STAT_MADE_DORMANT = 'Made dormant';
export const ofActive = (active: number) => `of ${n(active)} active`;
export const SUB_AS_OF_DRY_RUN = 'As of the dry run';
export const SUB_IN_JULY = 'In the July pass';
export const SUB_SO_FAR = 'So far';
export const SUB_BEFORE_STOP = 'Before it stopped';
export const SUB_NO_DRY_RUN = 'No dry run yet';
export const SUB_NO_JULY_PASS = 'No July pass on record';
/** A count the run never wrote: never a zero. */
export const NOT_RECORDED = 'Not recorded';
export const EMPTY = '—';

export const STAT_USE_FROM = 'Use counts from';
export const lastSeasons = (k: number) => `The last ${n(k)} seasons`;
export const STAT_LAST_DRY_RUN = 'Last dry run';
export const STAT_JULY_PASS = 'The July pass';
export const STAT_STARTED = 'Started';
export const STAT_STATUS = 'Status';

/** A walk's state in one word (a stat's value, the seed's status). */
export const WALK_STATE = {
  running: 'Running',
  done: 'Done',
  stopped: 'Stopped',
  failed: 'Failed',
  notRun: 'Not run',
} as const;

// ── Corpus standing ─────────────────────────────────────────────────────────────────────────────

export const STANDING_PLAIN = 'Corpus standing';
export const standingTitle = (applied: boolean) =>
  applied ? 'Corpus standing · the July pass' : 'Corpus standing · dry run';
export const NO_WALK_PREVIEW =
  'No dry run yet for next July. Dry run now, on the Corpus standing row, previews it.';
export const NO_WALK_PAST = 'No July pass on record for this season.';
/** A season asked by URL that the page's read doesn't cover. */
export const OUT_OF_RANGE = 'This season is outside the ones this page reads.';
export const NO_WALK_NOT_YET = 'The July pass hasn’t run yet for this season.';
export const pagesWords = (pages: number) => `${n(pages)} ${pages === 1 ? 'page' : 'pages'}`;
export const NOTHING_WRITTEN = 'nothing written';
export const RUNNING_NOW = 'running now';
export const runningLine = (page: number | null, scanned: number | null) =>
  [
    'Running',
    ...(page !== null ? [`page ${n(page)}`] : []),
    ...(scanned !== null ? [`${n(scanned)} bodies so far`] : []),
  ].join(' · ');

/** How far a walk that stopped got, from its counts. */
export function stoppedAt(pages: number | null, scanned: number | null): string {
  if (pages !== null && scanned !== null) {
    return `It stopped at page ${n(pages)}, after ${n(scanned)} bodies.`;
  }
  if (pages !== null) return `It stopped at page ${n(pages)}.`;
  if (scanned !== null) return `It stopped after ${n(scanned)} bodies.`;
  return 'It stopped before it reported how far it got.';
}
export const quietFor = (quiet: string) => `No word from it for ${quiet}.`;
export const MAY_STILL_GO = 'It may still be going.';
export const heldUntil = (time: string) => `It’s held until ${time} before it’s called stalled.`;
/**
 * A July walk that failed, before the window closes (core's `standingRetryOf`: `nextCheck`): the next
 * check's time as the viewer's clock and zone at its next occurrence.
 */
export const retryNextCheck = (now: number, timeZone?: string) =>
  `The next daily check, at ${fixedTimeWords(STANDING_CHECK, now, timeZone)}, starts it again.`;
/** A July walk still `running` but silent: the check starts it again once it is treated as dead. */
export const RETRY_AFTER_QUIET = `Once it’s been quiet ${STALE_HOURS} hours, the next daily check starts it again.`;
/** A July walk that failed too late for a check before 15 July (`nextJuly`; no press, D419). */
export const RETRY_NEXT_JULY =
  'No daily check is left in this July’s window, so it waits for next July’s pass. There’s nothing to press for it.';
export const DRY_STOPPED =
  'Its numbers stop there. A dry run that didn’t finish starts no week’s wait, so another can start once July’s window allows.';
export const DRY_QUIET = `Once it’s been quiet ${STALE_HOURS} hours, Dry run now can start a fresh one.`;

/** The split's key, first reason first (core's `RETENTION_REASONS`, the order the rule counts by). */
export const REASON_WORDS = {
  activity: (from: string) => `Use since ${from}`,
  curated: 'A boost',
  favorited: 'A favorite',
  put_in: 'A put-in',
  lake_cam: 'A lake cam',
} as const;
/** The first key reads as the sentence's start (*Kept by use since 1 Jul 2024*). */
export const keptBy = (label: string) =>
  `Kept by ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
export const KEY_FAILED = 'Couldn’t decide';
export const keyDormant = (applied: boolean) => (applied ? 'Made dormant' : 'Going dormant');
export const carriedLine = (carried: number) => `${n(carried)} from an earlier try`;
export const SPLIT_LABEL = 'What kept each active body, and what goes dormant';

export const NOTE_PUT_INS = 'Put-ins';
export const notePutIns = (kept: number) =>
  `A saved put-in keeps a body active, as a boost or a favorite does. ${n(kept)} ${kept === 1 ? 'stays' : 'stay'} for that, with no use, boost or favorite.`;
export const NOTE_LAKE_CAMS = 'Lake cams';
export const noteLakeCams = (kept: number) =>
  `A lake cam keeps a body active too, unless it was taken down or hidden, or hasn’t worked for a year. ${n(kept)} ${kept === 1 ? 'stays' : 'stay'} for that alone.`;
export const NOTE_BACK = 'Coming back';
export const NOTE_BACK_TEXT =
  'One report brings a dormant body back: it returns the moment someone reports on it, records a skate there or adds a put-in.';
export const NOTE_KEPT = 'Nothing deleted';
export const NOTE_KEPT_TEXT =
  'Dormant bodies are off every push surface and drawn only when zoomed in. Nothing is deleted, and removing a body is still a person’s call.';

// ── The going-dormant list ──────────────────────────────────────────────────────────────────────

export const colName = (applied: boolean) => (applied ? 'Made dormant' : 'Going dormant');
export const COL_STATE = 'State';
export const COL_AREA = 'Area';
export const COL_HAS = 'What it has';
export const hasWords = (have: number, of: number) => `${n(have)} of ${n(of)}`;
/** An area in acres, as the board writes it (*1,650 ac*, *4.2 ac*). */
export function acresWords(areaSqM: number): string {
  const acres = areaSqM / 4046.8564224;
  const shown = acres < 10 ? (Math.round(acres * 10) / 10).toString() : n(Math.round(acres));
  return `${shown} ac`;
}
export const SHOW_LIST = 'Show the list';
export const HIDE_LIST = 'Hide the list';
export const listSize = (bodies: number | null, pages: number) =>
  [
    ...(bodies !== null ? [`${n(bodies)} ${bodies === 1 ? 'body' : 'bodies'}`] : []),
    pagesWords(pages),
  ].join(' · ');
export const pageOf = (page: number, pages: number) => `Page ${n(page)} of ${n(pages)}`;
export const PAGER_LABEL = 'The list’s pages';
export const FIRST = 'First';
export const PREVIOUS = 'Previous';
export const NEXT = 'Next';
export const LAST = 'Last';
export const LIST_ORDER =
  'Largest first within each page. The pages run in the order the walk reached the bodies, up to 500 a page.';
/** `cams`: the walk counted lake cams too. One from before they counted doesn't claim to have looked. */
export const listWhy = (from: string, cams: boolean) =>
  `None has a report, skate or hazard since ${from}, a boost, a favorite${cams ? ', a put-in or a lake cam that counts' : ' or a put-in'}.`;
export const LIST_SWEPT_DRY = `This list is gone: a dry run’s list is kept ${DORMANT_DRY_KEEP_MS / DAY_MS} days after it’s written.`;
export const LIST_SWEPT_APPLIED = `This list is gone: the July pass’s list is kept ${DORMANT_APPLIED_KEEP_MS / DAY_MS} days after it’s written.`;
export const LIST_NONE_KEPT = 'This run kept no list of its bodies.';
export const listEmpty = (applied: boolean) =>
  applied ? 'Nothing went dormant in this pass.' : 'Nothing would go dormant.';
export const LIST_SOON = 'The first page shows up once the walk has made one.';
export const LIST_FAILED = 'The going-dormant list didn’t load';
export const LIST_FAILED_KEY = 'rollovers-dormant-page';
export const DORMANT_NOW = 'What’s dormant now';
export const DORMANT_NOW_WHAT =
  'Corpus’s dormant lane: what July made dormant, less any that came back since. A dry run’s list isn’t dormant yet, so only a past July links here.';
export const RUN_IN_CORPUS = 'Its run in Corpus';

// ── Hazard recurrence ───────────────────────────────────────────────────────────────────────────

export const RECURRENCE_TITLE = 'Hazard recurrence · the run';
export const PASS_NOT_STARTED = `Not started. The daily check starts the ${PASS_NAME} on 1 July.`;
export const PASS_NONE_PAST = `No ${PASS_NAME} on record for this season.`;
export const passComputing = (steps: number | null) =>
  steps === null
    ? 'Being computed'
    : `Being computed · ${n(steps)} ${steps === 1 ? 'step' : 'steps'} so far`;
export const passQuiet = (quiet: string) =>
  `Being computed, but no word from its run for ${quiet}.`;
export const PASS_STOPPED = 'Stopped before it finished computing.';
export const PASS_STOPPED_NOW = `The daily check in 1–${ROLLOVER_WINDOW_DAYS} July resumes it; outside those days, Resume the pass on the Hazard recurrence row starts it again.`;
export const PASS_STOPPED_PAST = 'It never finished computing.';
export const passOpened = (date: string, decided: number, total: number) =>
  `Opened ${date} · ${n(decided)} of ${n(total)} decided`;
export const passDone = (date: string) => `Done ${date} · every task decided`;
export const passEnded = (open: number) => `Ended with ${n(open)} undecided`;
export const stepsWords = (steps: number) => `${n(steps)} ${steps === 1 ? 'step' : 'steps'}`;
export const steppedOver = (bodies: number) =>
  `${n(bodies)} ${bodies === 1 ? 'body' : 'bodies'} stepped over`;
export const CORPUS_DECIDE = 'Decide in Corpus';
export const CORPUS_DECISIONS = 'Its decisions in Corpus';

// ── The gates ───────────────────────────────────────────────────────────────────────────────────

export const GATES_TITLE = 'The gates';
export const GATE_RECURRENCE = 'Recurrence';
/** The gates' days are named calendar days (*1–7 July*); their check times the viewer's clock. */
export const gateRecurrenceText = (now: number, timeZone?: string) =>
  `Its daily check acts on ${julyDays(ROLLOVER_WINDOW_DAYS)}; here that’s ${gateCheckWords(RECURRENCE_CHECK, now, timeZone)}. It starts the ${PASS_NAME} when there’s none, resumes it if its run stopped, and does nothing once it has opened.`;
export const GATE_STANDING = 'Standing';
export const gateStandingText = (now: number, timeZone?: string) =>
  `Its daily check acts on ${julyDays(STANDING_WINDOW_DAYS)}; here that’s ${gateCheckWords(STANDING_CHECK, now, timeZone)}. A failed walk is tried again the next day; one still running after ${STALE_HOURS} hours is treated as dead. A walk that fails after the window’s last check waits for next July.`;
export const GATE_BY_HAND = 'By hand';
export const GATE_BY_HAND_TEXT = `Dry run now previews next July without changing anything: once a week at most after one finishes, and never during ${julyDays(STANDING_WINDOW_DAYS)}. Resume the pass appears only when the pass has stopped.`;

// ── A By hand row ───────────────────────────────────────────────────────────────────────────────

export const SEED_TITLE = 'Standing seed';
export const SEED_APPLIED = 'Applied';
export const SEED_DRY = 'Dry: nothing changed';
export const SEED_COUNTS = 'As the script counted';
export const SEED_NO_COUNTS = 'It wrote no counts.';
export const WALK_MISSING =
  'This run isn’t one the page holds. It may be older than the runs listed here, or not a standing run.';

// ── The presses ─────────────────────────────────────────────────────────────────────────────────

export const DRY_RUN = 'Dry run now';
export const DRY_RUN_WHAT =
  'Preview next July’s standing pass. It reads every lake’s record, as July does, so it’s expensive.';
export const lastPressed = (when: string) => `Last pressed ${when}.`;
export const CONFIRM_TITLE = 'Start a dry run now?';
export const CONFIRM_ACTION = 'Start the dry run';
export const CONFIRM_CHANGES_NOTHING =
  'It changes nothing: no body goes dormant. It writes only its own record and its list of what would.';
export const CONFIRM_WEEK = `Once it finishes, the next one waits ${COOLDOWN_DAYS} days.`;
export const NOT_STARTED = 'Dry run not started';
export const STARTED = 'Dry run started';
export const startedLine = (took: string | null) =>
  took === null
    ? 'Its numbers show up on next July’s preview when it’s done.'
    : `Its numbers show up on next July’s preview when it’s done, in ${took} if it runs like last time.`;

export const RESUME = 'Resume the pass';
export const RESUME_WHAT = `Start this season’s ${PASS_NAME} again from where its run stopped.`;
/** *Resume the pass* for an admin without expensive runs (D426): who has to press it, and where it's given. */
export const RESUME_LOCKED = `Resuming the ${PASS_NAME} is an expensive run, so someone with the expensive-runs permission has to press it. They can also give it to you on People.`;
export const NOT_RESUMED = 'Pass not resumed';
export const RESUMED = 'Pass resumed';
export const RESUMED_LINE = 'It picks up where its run stopped. Its row goes live in a moment.';

// ── What a walk costs, in words a person reads ──────────────────────────────────────────────────

/** A byte count, decimal and rough (*about 205 MB*). */
export function sizeWords(bytes: number): string {
  const mb = bytes / 1_000_000;
  if (mb < 1) return 'under 1 MB';
  if (mb < 10) return `about ${Math.round(mb * 10) / 10} MB`;
  if (mb < 1000) return `about ${n(Math.round(mb))} MB`;
  return `about ${Math.round(mb / 100) / 10} GB`;
}

/** A duration, rough (*under a minute*, *about 3 minutes*, *about 1.5 hours*). */
export function durationWords(ms: number): string {
  const t = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const minutes = t / 60_000;
  if (minutes < 1) return 'under a minute';
  if (minutes < 90) {
    const m = Math.round(minutes);
    return `about ${m} ${m === 1 ? 'minute' : 'minutes'}`;
  }
  const h = Math.round((minutes / 60) * 2) / 2;
  return `about ${h} ${h === 1 ? 'hour' : 'hours'}`;
}

export const COST_UNMEASURED =
  'It reads every lake’s record, the same walk the July pass makes, so it’s expensive. It hasn’t been measured here yet, so there’s no size to show.';
/** The warning, from the last measured walk (the founder's ruling: a rough size and how long). */
export function costMeasured(m: {
  which: 'july' | 'dry';
  /** When it finished, phrased: *on 14 Oct*, *earlier today*. */
  when: string;
  scanned: number | null;
  pages: number | null;
  bytesRead: number;
  tookMs: number;
}): string {
  const lakes = m.scanned !== null ? ` (${n(m.scanned)} of them last time)` : '';
  const over = m.pages !== null ? ` over ${pagesWords(m.pages)}` : '';
  const which = m.which === 'july' ? 'the July pass' : 'a dry run';
  return `It reads every lake’s record${lakes}, the same walk the July pass makes, so it’s expensive. The last full walk, ${which} ${m.when}, read ${sizeWords(m.bytesRead)}${over} and took ${durationWords(m.tookMs)}.`;
}
