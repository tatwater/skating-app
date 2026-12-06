/**
 * **Every word Machinery › Rollovers draws itself** (B01-8h-2, D408–D419): the head, the two job rows,
 * the *By season* list, the detail's head, the runs drawer's tabs and bars, and the reads' toasts.
 * W-B's detail body and presses keep their own words (`season/`).
 *
 * Relaxed and plain; US spelling; no decision numbers, phase tokens, field names or dollars. Counts
 * and kinds, a lake's name only where lakes are listed, never a person (no *by Teagan*: a dry run is
 * *Dry run · by hand*). A rollover is about records, never the ice (D3): *dormant* is a body's
 * standing on the map, and nothing here speaks of a lake's ice or predicts anything about it.
 *
 * A season's days are UTC days, and the head says so once ({@link UTC_NOTE}); an event's day and time
 * (a dry run's day, *Checked 03:05*, the next check) are the viewer's own, as every Machinery page
 * writes them.
 */

import { plural } from '@/lib/ages';

const n = (x: number) => x.toLocaleString('en-US');

// ── The head ────────────────────────────────────────────────────────────────────────────────────

export const TITLE = 'Rollovers';
export const KICKER = 'Once a year, in July · on Convex';
/** Said once, plainly: July's windows, the countdown and a season's dates are UTC days; runs are local. */
export const UTC_NOTE =
  'July’s windows and season dates are UTC days · run times are in your time zone';

export const TILE_CHECKS = 'Today’s checks';
/** *2 of 2*: how many of the two daily checks ticked today (the UTC day). */
export const ofChecks = (total: number) => `of ${total}`;
export const WONT_ACT = 'Won’t act until July';
export const actingDay = (day: number) => `Acting · day ${day} of the window`;

/** The July the current season began with: *This July* while it's still July, else *Last July*. */
export const TILE_THIS_JULY = 'This July';
export const TILE_LAST_JULY = 'Last July';
export const JULY_WORD = {
  notYet: 'Not yet',
  notRun: 'Didn’t run',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
} as const;
export type JulyWord = keyof typeof JULY_WORD;
export const julySub = (standing: JulyWord, recurrence: JulyWord) =>
  `Standing ${JULY_WORD[standing].toLowerCase()} · recurrence ${JULY_WORD[recurrence].toLowerCase()}`;

export const TILE_ADVISORIES = 'Hazard advisories';
export const ADVISORIES_OFF = 'Off';
export const ADVISORIES_ON = 'On';
export const ADVISORIES_OFF_SUB = 'Public after two rollovers have been read';
export const ADVISORIES_ON_SUB = 'Shown to skaters';

/** A figure a read hasn't given (never a zero). */
export const UNKNOWN = '—';

// ── The job rows ────────────────────────────────────────────────────────────────────────────────

export const JOBS_LABEL = 'The two rollovers';
export const JOB_TITLE = { standing: 'Corpus standing', recurrence: 'Hazard recurrence' } as const;
export const JOB_SUB = {
  standing: 'Acts 1–14 Jul · makes unused bodies dormant',
  recurrence: 'Acts 1–7 Jul · the Pre-Season Pass’s patterns',
} as const;

/** The countdown: *260 days · To 1 Jul 2027*, or inside the window *Day 3 of 14 · Into 2027–28*. */
export const daysUnit = (days: number) => (days === 1 ? 'day' : 'days');
export const toJuly = (day: string) => `To ${day}`;
export const dayOf = (day: number) => `Day ${day}`;
export const ofWindow = (days: number) => `of ${days}`;
/** A season by the winter it rolls into: *Into 2027–28*. */
export const into = (span: string) => `Into ${span}`;

export const EXPECTED = 'Expected';
export const about = (took: string) => `about ${took}`;
export const pages = (count: number) => `${n(count)} ${count === 1 ? 'page' : 'pages'}`;
export const NOT_MEASURED = 'Not measured yet';
export const NOT_MEASURED_FOOT = 'A dry run or the July pass will measure it';
export const measuredByDry = (day: string) => `Measured by the dry run on ${day}`;
export const measuredByJuly = (day: string) => `Measured by the July pass on ${day}`;

export const RUNNING = 'Running';
export const DRY_RUN = 'Dry run';
export const pageOf = (page: number, of: number | null) =>
  of === null ? `page ${n(page)}` : `page ${n(page)} of about ${n(of)}`;
export const liveCounts = (kept: number, dormant: number, dry: boolean) =>
  `Kept ${n(kept)} · ${dry ? 'would go dormant' : 'going dormant'} ${n(dormant)} so far`;
export const NO_BEAT_YET = 'No word from it yet';
export const quietFor = (age: string) => `No word for ${age}`;
export const quietStalled = (age: string) => `No word for ${age} · it may have stopped`;
export const waitingUntil = (time: string) => `Left to wait until ${time}`;

export const FAILED = 'Failed';
export const STOPPED = 'Stopped answering';
/** How far a failed or stopped July walk got, from its counts. */
export const gotTo = (page: number | null, dormant: number | null) =>
  [
    page === null ? 'It didn’t record a page' : `Got to page ${n(page)}`,
    ...(dormant === null ? [] : [`${n(dormant)} went dormant`]),
  ].join(' · ');
export const retryAt = (time: string) => `starts again at the next check, ${time}`;
export const WAITS_FOR_JULY = 'waits for next July';
export const dryFailed = (page: number | null) =>
  page === null ? 'The last dry run failed' : `The last dry run stopped on page ${n(page)}`;
export const DRY_STOPPED = 'The last dry run stopped answering';

export const COMPUTING = 'Computing';
export const STOPPED_PASS = 'Stopped';
export const TOOK = 'Took';
export const stepsSoFar = (steps: number | null) =>
  steps === null ? 'no steps yet' : `${plural(steps, 'step', 'steps')} so far`;
export const afterSteps = (steps: number | null) =>
  steps === null ? 'before its first step' : `after ${plural(steps, 'step', 'steps')}`;
export const PATTERNS_LAND = 'Its patterns land on Corpus when it’s done';
export const STOPPED_FOOT = 'It can pick up where it left off';
export const NEVER_WHOLE = 'Never run whole';
export const NEVER_WHOLE_FOOT = 'It runs whole for the first time in July';
export const computedWaiting = (day: string, waiting: number) =>
  `Computed ${day} · ${n(waiting)} waiting on Corpus`;
export const computedDone = (day: string, decided: number) =>
  decided === 0
    ? `Computed ${day} · nothing to decide`
    : `Computed ${day} · all ${n(decided)} decided`;
export const endedUndecided = (undecided: number) => `Ended with ${n(undecided)} undecided`;

export const checked = (time: string) => `Checked ${time}`;
export const NOT_CHECKED = 'Not checked yet';
export const RUNS = 'Runs';

// ── The list ────────────────────────────────────────────────────────────────────────────────────

export const LIST_TITLE = 'By season';
export const LIST_KICKER = 'Next first';
export const LIST_LABEL = 'Rollovers by season';
export const DETAIL_LABEL = 'The season';
export const BACK_TO_LIST = 'Back to the seasons';
export const EMPTY_LIST = 'No seasons on record yet';
export const SECTION = {
  now: 'This July',
  next: 'Next',
  past: 'Past',
  byHand: 'By hand',
} as const;

export const CHIP = {
  preview: 'Preview',
  running: 'Running',
  done: 'Done',
  notRun: 'Not run',
  failed: 'Failed',
  stopped: 'Stopped',
  ended: 'Ended',
  byHand: 'By hand',
  dryRun: 'Dry run',
  seed: 'Seed',
  applied: 'Applied',
  dry: 'Nothing applied',
} as const;

export const goingDormant = (count: number) => `${n(count)} going dormant`;
export const NO_DRY_RUN = 'No dry run yet';
export const dryOnPage = (page: number | null) =>
  page === null ? 'dry run starting' : `dry run on page ${n(page)}`;
export const daysAway = (days: number) => `${n(days)} d`;
export const wentDormant = (count: number) => `${n(count)} went dormant`;
export const onPage = (page: number | null) =>
  page === null ? 'walk starting' : `walk on page ${n(page)}`;
export const failedOnPage = (page: number | null, retry: 'nextCheck' | 'nextJuly') =>
  `${page === null ? 'walk failed' : `walk failed on page ${n(page)}`} · ${
    retry === 'nextCheck' ? 'tries again at the next check' : WAITS_FOR_JULY
  }`;
export const stoppedOnPage = (page: number | null) =>
  page === null ? 'walk stopped answering' : `walk stopped answering on page ${n(page)}`;
export const PASS_COMPUTING = 'pass computing';
export const PASS_STOPPED = 'pass stopped';
export const passWaiting = (waiting: number) =>
  `pass waiting on ${n(waiting)} ${waiting === 1 ? 'decision' : 'decisions'}`;
export const PASS_DONE = 'pass done';
export const passEnded = (undecided: number) => `pass ended with ${n(undecided)} undecided`;
export const NEITHER_RAN = 'Neither job ran';
export const PASS_BY_HAND = 'pass run by hand';
export const julyOf = (season: number) => `Jul ${season}`;

export const DRY_RUN_TITLE = 'Dry run · by hand';
export const SEED_TITLE = 'Seed';
export const wouldGoDormant = (dormant: number, kept: number | null) =>
  kept === null
    ? `${n(dormant)} would go dormant`
    : `${n(dormant)} would go dormant · kept ${n(kept)}`;
export const stoppedAt = (page: number | null) =>
  page === null ? 'stopped' : `stopped on page ${n(page)}`;
/**
 * **A standing seed's tallies, by the names its script writes** (`scripts/seed-destinations`'
 * `standing.ts`: `scanned`, `demoted`, `kept.<reason>` from `standing.seedStanding`'s six reasons, and
 * the keep list's `keepList.<outcome>`) — each a label for the detail's table and a phrase for the
 * list's line. A name with no entry here is never drawn (no raw name reaches the screen).
 */
export const SEED_COUNTS: Readonly<
  Record<string, { label: string; phrase: (c: string) => string }>
> = {
  scanned: { label: 'Bodies read', phrase: (c) => `${c} read` },
  demoted: { label: 'Made dormant', phrase: (c) => `${c} made dormant` },
  'kept.alreadyInactive': {
    label: 'Already dormant',
    phrase: (c) => `${c} already dormant`,
  },
  'kept.keepList': { label: 'Kept: on the keep list', phrase: (c) => `kept ${c} on the keep list` },
  'kept.userCreated': {
    label: 'Kept: added by a skater',
    phrase: (c) => `kept ${c} added by skaters`,
  },
  'kept.curated': { label: 'Kept: a boost', phrase: (c) => `kept ${c} with a boost` },
  'kept.includedByRequest': {
    label: 'Kept: added on request',
    phrase: (c) => `kept ${c} added on request`,
  },
  'kept.attached': {
    label: 'Kept: something on record',
    phrase: (c) => `kept ${c} with something on record`,
  },
  'keepList.matched': {
    label: 'Keep list: names matched',
    phrase: (c) => `${c} keep-list names matched`,
  },
  'keepList.ambiguous': {
    label: 'Keep list: names unclear',
    phrase: (c) => `${c} keep-list names unclear`,
  },
  'keepList.unmatched': {
    label: 'Keep list: names not found',
    phrase: (c) => `${c} keep-list names not found`,
  },
};
/** The tallies the list's line says (the rest are on the seed's detail). */
export const SEED_LIST_COUNTS = ['demoted', 'scanned'] as const;
export const NO_COUNTS = 'No counts recorded';

// ── The detail's head ───────────────────────────────────────────────────────────────────────────

export const BADGE = {
  preview: 'Preview',
  done: 'Done',
  notRun: 'Not run',
  failed: 'Failed',
  stopped: 'Stopped',
  ended: 'Ended',
} as const;
export const runningPage = (page: number | null) =>
  page === null ? 'Running' : `Running · page ${n(page)}`;
export const dryRunningPage = (page: number | null) =>
  page === null ? 'Dry run' : `Dry run · page ${n(page)}`;
export const BY_HAND_TITLE = 'By hand';

// ── The drawer ──────────────────────────────────────────────────────────────────────────────────

export const DRAWER_PIPELINE = 'Rollover';
export const CRON_TAB = { standing: 'Corpus standing', recurrence: 'Hazard recurrence' } as const;
export const CRON_BAR = 'This cron';
/** Why neither check can be pressed (the bar's *Runs on schedule only · …*). */
export const SCHEDULE_ONLY_REASON = {
  standing: 'It acts only 1–14 July. Dry run now previews it any other time.',
  recurrence: 'It acts only 1–7 July. A stopped pass picks up from its row.',
} as const;
/** An empty tab: a quiet check writes no run, so the strip is where the checks show. */
export const EMPTY_RUNS = {
  all: 'Nothing to do yet — its checks are on the strip',
  worked: 'Nothing to do yet — its checks are on the strip',
  failed: 'No failed runs in the last 35 days',
} as const;
export const COUNT_LABELS: Readonly<Record<string, string>> = { started: 'walks started' };
export const STRIP_DAYS = 35;
export const stripLabel = (days: number) => `The last ${days} days`;

// ── The reads' toasts (D268: never inline) ─────────────────────────────────────────────────────

export const SEASONS_FAILED = 'The rollovers didn’t load.';
