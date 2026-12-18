import type { GeometryDriftKey } from '@skating/core';

/**
 * **Machinery › Geometry's words** (B01-8i, board 6.14): the page's own, beside the family
 * scaffold's (`../family/familyWords`). Nothing here says or implies anything about ice (D3): a body's
 * facts are its neighbors and places, never its condition.
 */

export const TITLE = 'Geometry';
export const kicker = (n: number) => `${n} crons · on Convex`;
/** The list's kicker: what the bars count. */
export const BAR_LABEL = 'Work done';
/** One section, untitled: the board draws no divider over four rows. */
export const GROUP_TITLE = '';

const n0 = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many: string) => `${n0(n)} ${n === 1 ? one : many}`;
/** A capped count: *200+* past the read's cap. */
export const cappedFigure = (n: number, capped: boolean) => `${n0(n)}${capped ? '+' : ''}`;

// ── The head ────────────────────────────────────────────────────────────────────────────────────

export const HEAD_DUE = 'Due for a recompute';
export const HEAD_DUE_SUB = 'An outline, a neighbor or a place changed';
export const HEAD_PARKED = 'Parked';
export const HEAD_PARKED_SUB = 'Retried every 24 hours';
export const HEAD_NOT_COMPUTED = 'Not computed yet';
export const HEAD_NOT_COMPUTED_ALL = 'Every listed body has its facts';
/** None among the rows read, but the reads stopped short: whether every body has its facts is unknown. */
export const HEAD_NOT_COMPUTED_NONE_READ = 'None among the bodies read';
export const notComputedSub = (n: string) => `${n} waiting for their first compute`;
export const HEAD_DRIFT = 'Drift check';
export const A_DAY = 'a day';
export const lapDaysSub = (days: number) =>
  `The corpus about every ${plural(Math.max(1, Math.round(days)), 'day', 'days')}`;
export const FIRST_LAP = 'Its first lap is under way';
export const HEAD_MISSING = 'Missing rows';
export const FOUND = 'found';
export const walkSub = (day: string, time: string) => `${day} walk · ${time}`;
export const walkDay = (dayWord: string) =>
  dayWord === 'Today' ? 'This morning’s' : `${dayWord}’s`;
export const walkUnderWay = (page: number) => `Walking · page ${n0(page)}`;
/** A walk cut short because this deployment stopped writing the shared data (B07 §2.3). */
export const walkStopped = (page: number) =>
  `Stopped after page ${n0(page)} · it doesn’t run here now`;
export const NO_WALK_YET = 'No walk yet';
export const BODIES = 'bodies';
export const UNKNOWN = '—';

// ── The rows ───────────────────────────────────────────────────────────────────────────────────

/** The day counter's: a UTC day, labeled as the console labels one. */
export const computedToday = (n: number, partial = false) =>
  `${partial ? 'at least ' : ''}${n0(n)} computed today, UTC`;
export const NOTHING_PARKED = 'nothing parked';
export const triedAt = (tried: number, time: string, freed: number) =>
  `tried ${n0(tried)} at ${time}, freed ${n0(freed)}`;
export const behindToday = (n: number, partial = false) =>
  `${partial ? 'at least ' : ''}${n0(n)} behind today, UTC`;
export const NONE_MISSING = 'none missing';
export const missingFound = (n: number) => `${n0(n)} missing`;
/** Bodies the walk's check failed on: skipped, so never counted as present. */
export const notChecked = (n: number) => `${n0(n)} not checked`;
/** A finished walk's row: what it found, and what it couldn't check (never *none missing* then). */
export const walkFound = (missing: number, failed: number) =>
  failed === 0
    ? missing === 0
      ? NONE_MISSING
      : missingFound(missing)
    : `${missing === 0 ? 'none found' : missingFound(missing)} · ${notChecked(failed)}`;

// ── The detail ─────────────────────────────────────────────────────────────────────────────────

export const STAT_DUE_NOW = 'Due now';
export const NOTHING_WAITING = 'Nothing waiting';
export const dueWaiting = (n: string) => `${n} waiting for the next run`;
export const STAT_PARKED = 'Parked';
export const parkedSince = (day: string) => `Out of tries since ${day}`;
export const STAT_LAP = 'This lap';
export const lapSince = (day: string, days: number | null) =>
  days === null
    ? `Since ${day} · its first lap`
    : `Since ${day} · about ${plural(Math.max(1, Math.round(days)), 'day', 'days')} a lap`;
export const lapChecked = (n: number) => `${n0(n)} checked`;
export const STAT_LAST_FOUND = 'Last found';
export const lastFoundSub = (n: number) => `${plural(n, 'body', 'bodies')} with no facts row`;
export const NONE_FOUND_YET = 'None yet';
export const STAT_LAST_WALK = 'Last walk';
export const walkChecked = (checked: number, pages: number) =>
  `${n0(checked)} checked · ${plural(pages, 'page', 'pages')}`;
export const walkMissing = (n: number, failed = 0) =>
  failed === 0
    ? n === 0
      ? 'Nothing missing'
      : `${n0(n)} missing`
    : `${n === 0 ? 'None found' : `${n0(n)} missing`} · ${notChecked(failed)}`;

export const FACTS_HOLD = 'What a body’s facts hold';
export const FACTS_ROWS: readonly { label: string; value: string }[] = [
  { label: 'Touching bodies', value: 'The bodies whose outlines meet this one.' },
  { label: 'Places', value: 'The towns, counties and states it sits in.' },
  {
    label: 'When it’s redone',
    value: 'Whenever its outline, a neighbor’s outline or the places layer changes.',
  },
];

export const WHY_BEHIND = 'Why they were behind';
export const REASON = 'Reason';
export const LAST_RUN = 'Last run';
export const LAST_7_DAYS = 'Last 7 UTC days';
export const DRIFT_REASON: Readonly<Record<GeometryDriftKey, string>> = {
  outline: 'Its outline changed',
  neighbor: 'A neighbor’s outline moved',
  places: 'The places layer is newer',
  rule: 'Computed by an older rule',
  gone: 'The body is gone or merged',
};
export const BEHIND_ASSIST =
  'Behind means marked for a recompute, which the five-minute job picks up.';

export const WHAT_ITS_FOR = 'What it’s for';
export const WALK_NOTE = (pageSize: number) =>
  `Every body gets its facts row when it’s created. This walk is the net under that: once a week it goes through every body in the library, ${n0(pageSize)} a page, and marks any body with no facts at all.`;

// ── Parked ─────────────────────────────────────────────────────────────────────────────────────

export const BODY = 'Body';
export const OPEN_IN_BODY = 'Open in Body →';
export const NOT_IN_LIBRARY = 'No longer in the library';
export const parkedKick = (when: string) => `Parked · ${when}`;
export const triesSpent = (n: number, of: number) => `${n0(n)} / ${n0(of)} tries spent`;
export const errorAt = (cls: string, name: string) => `${cls} · ${name}`;
export const PARKED_ASSIST = 'Nothing is half-done: the body keeps the facts it had.';
export const parkedMore = (shown: number) => `The first ${n0(shown)} parked, oldest first.`;
export const PARKED_FAILED = 'The parked bodies didn’t load.';
export const OVERVIEW_FAILED = 'Geometry’s counts didn’t load.';

/**
 * The geometry computation's errors in plain words (6.14's field labels): a giant outline is the
 * likely `RangeError`; the rest are Machinery's shared lines.
 */
export const GEOMETRY_ERROR_LINE: Readonly<Record<string, string>> = {
  RangeError: 'The outline was too big to test in one go',
  TypeError: 'A code error',
  OverBudget: 'Ran past its read limit',
};

// ── The bar ────────────────────────────────────────────────────────────────────────────────────

export const RETRY_LABEL = 'Retry parked now';
export const RETRY_NOUN = 'Parked work';
export const RETRY_WHAT =
  'Tries the parked bodies again now. Otherwise the next try is within 24 hours.';
export const RETRY_BUSY = 'A run of this job is already going.';
export const BAR_NOUN = 'This job';

/** Why a cron has no press (*Runs on schedule only · …*). */
export const COMPUTE_REASON = 'It runs every five minutes on its own.';
export const driftReason = (batch: number) =>
  `It checks ${n0(batch)} every half hour on purpose: each check reads an outline.`;
/** The walk's day and time on the viewer's clock (*Wednesdays at 01:00*). */
export const missingReason = (weekday: string, time: string) =>
  time === ''
    ? 'It reads every body in the library, so it runs once a week.'
    : weekday === ''
      ? `It reads every body in the library, so it runs once a week, at ${time}.`
      : `It reads every body in the library, so it runs once a week, on ${weekday}s at ${time}.`;
