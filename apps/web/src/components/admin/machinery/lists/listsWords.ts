/**
 * **Every word Machinery › Lists draws** (B01-8i, board 6.12) — its head, its groups, each cron's
 * sub-line and why it runs on schedule only, its stats and sections, the reads' toasts. Relaxed and
 * plain, US spelling; no decision numbers, no phase tokens, no dollars. This page is about the
 * console's own stored lists, never the ice (D3): nothing here says or implies that ice is safe, and a
 * body named here is a place, never a person.
 */

import { driftLapDays, type ListsJob } from '@skating/core';

import { plural } from '@/lib/ages';

// ── The head and the list ───────────────────────────────────────────────────────────────────────

export const TITLE = 'Lists';
export const kicker = (n: number) => `${plural(n, 'cron', 'crons')} · on Convex`;
export const LIST_TITLE = 'Jobs';
export const BAR_LABEL = 'Work done';

export const GROUP_TITLE = {
  library: 'Bodies library',
  inbox: 'Inbox',
  corpusTasks: 'Corpus tasks',
} as const;

// ── The head's stats ────────────────────────────────────────────────────────────────────────────

export const HEAD_QUEUE = 'Library queue';
export const HEAD_PARKED = 'Library parked';
export const HEAD_DRIFT = 'Library drift';
export const HEAD_FOUND = 'Drift found · 30 UTC days';
export const HEAD_LAP = 'Corpus tasks lap';

export const BODIES = 'bodies';
export const BODY = 'body';
export const bodiesUnit = (n: number, capped = false) => (n === 1 && !capped ? BODY : BODIES);
export const DRAINS_TEN = 'Drains 10 a minute';
export const KEEP_LAST_FACTS = 'Their rows keep their last facts';
export const A_LAP = 'a lap';
/**
 * The library drift's sub-line: its lap, from the library's size (it holds a week to 50,400 bodies,
 * then stretches), or plainly that it doesn't run here (B07 §2.3).
 */
export const libraryLapSub = (bodies: number, runsHere = true) => {
  const count = `${bodies.toLocaleString('en-US')} bodies`;
  if (!runsHere) return `${count} · the repair doesn’t run on this deployment`;
  const days = Math.max(1, Math.round(driftLapDays(bodies)));
  return `${count} · ${days === 7 ? 'a lap about once a week' : `a lap about every ${days} days`}`;
};
export const NO_ROWS_YET = 'No rows yet';
export const ROWS = 'rows';
export const ROW = 'row';
const FOUND_KIND = {
  inbox: (n: string) => `${n} Inbox ${n === '1' ? 'item' : 'items'}`,
  corpus: (n: string) => `${n} Corpus ${n === '1' ? 'task' : 'tasks'}`,
  library: (n: string) => `${n} library`,
} as const;
/** *Drift found*'s parts, in the order given (*3 Corpus tasks · 1 Inbox item · 0 library*). */
export const foundSub = (parts: readonly { kind: keyof typeof FOUND_KIND; n: string }[]) =>
  parts.map((p) => FOUND_KIND[p.kind](p.n)).join(' · ');
export const PART_OF = (part: number, parts: number) => `${part} of ${parts}`;
export const PARTS = 'parts';
export const LAP_SUB = 'Through the bodies with a question';
export const lapBegan = (day: string) => `Through the bodies with a question · began ${day}`;
export const LAP_DONE = 'Lap done';
export const LAP_DONE_SUB = 'A new lap starts on its next run';
export const NOT_STARTED = 'Not started';
export const minutesLeft = (n: string) => `About ${n} left`;
/** The queue past its count's cap: only how long its counted part takes is known. */
export const minutesLeftFloor = (n: string) => `At least ${n} left`;

/** A lap's length in days: *3½ days*, *1 day*, *Under a day*. */
export function lapDaysWords(ms: number): string {
  const days = ms / 86_400_000;
  if (days < 1) return 'Under a day';
  const whole = Math.floor(days);
  const half = days - whole >= 0.25 && days - whole < 0.75;
  const n = days - whole >= 0.75 ? whole + 1 : whole;
  if (half) return `${whole}½ days`;
  return n === 1 ? '1 day' : `${n} days`;
}

// ── A row's sub-line ────────────────────────────────────────────────────────────────────────────

export const NOTHING_QUEUED = 'nothing queued';
export const waitingSub = (n: string) => `${n} waiting`;
export const IDLE_UNTIL_JULY = 'idle until 1 July';
export const TURNING_NOW = 'turning the season';
export const NONE_FOUND_THIS_WEEK = 'none found this week';
export const fixedToday = (n: string) => `${n} fixed today`;
export const fixedThisWeek = (n: string) => `${n} fixed this week`;
/** The four sparse crons, as Notifications' flush says it: their quiet ticks are one an hour. */
export const QUIET_HOURLY = 'quiet ticks recorded hourly';

// ── Why each cron runs on schedule only (the founder's ruling: nothing here is pressed) ───────

export const scheduleOnlyReason = (
  dailyRetry: string | null,
  parked = false,
): Record<ListsJob, string> => ({
  'drain the bodies library queue': !parked
    ? 'It drains ten a minute on its own.'
    : dailyRetry === null
      ? 'It drains ten a minute on its own. Parked bodies are tried again daily, with the other parked work.'
      : `It drains ten a minute on its own. Parked bodies are tried again daily at ${dailyRetry}, with the other parked work.`,
  'turn the bodies library season': 'Outside early July it reads nothing.',
  'repair bodies library drift': 'It runs every 4 minutes on its own.',
  'repair inbox items drift': 'It runs hourly on its own.',
  'repair corpus tasks drift': 'It runs hourly on its own.',
});

/** Why a cron not run on this deployment has no button: never a promise that it runs on its own. */
export const NOT_RUN_HERE_REASON =
  'It runs only on the deployment that writes shared data, and this one doesn’t.';

// ── The runs table ──────────────────────────────────────────────────────────────────────────────

export const COUNT_LABEL: Readonly<Record<string, string>> = {
  refreshed: 'Refreshed',
  failed: 'Failed',
  parked: 'Parked',
  waiting: 'Left waiting',
  closed: 'Closed',
  checked: 'Checked',
  decidedChecked: 'Decided checked',
  fixed: 'Fixed',
  skipped: 'Skipped',
  retried: 'Retried',
  freed: 'Freed',
  lapped: 'Lapped',
};

// ── The detail's stats ──────────────────────────────────────────────────────────────────────────

export const STAT_LAST_BUSY = 'Last busy';
export const lastBusySub = (day: string, refreshed: string) => `${day} · ${refreshed} refreshed`;
export const STAT_WAITING = 'Waiting';
export const queuedAt = (when: string) => `Oldest queued ${when}`;
export const STAT_PACE = 'Pace';
export const TEN = '10';
export const A_MINUTE = 'a minute';
export const AN_HOUR = 'an hour';
export const STAT_REFRESHED_TODAY = 'Refreshed today';
export const STAT_FAILED = 'Failed';
export const NONE_THIS_DRAIN = 'None this drain';
export const thisDrain = (n: string) => `${n} this drain`;
/** The spell read stopped at its newest runs (an hour of ticks): what is known is that hour's. */
export const NONE_IN_ITS_LAST_HOUR = 'None in its last hour of runs';
export const inItsLastHour = (n: string) => `${n} in its last hour of runs`;
export const STAT_PARKED = 'Parked';
export const outOfTriesSince = (day: string) => `Out of tries since ${day}`;
/** The oldest parked body the daily retry re-stamped: when it first ran out is lost, as its row says. */
export const outOfTriesEarlier = (day: string) => `Out of tries earlier · retried ${day}`;
export const STAT_DAILY_RETRY = 'Daily retry';
export const dailyRetryNext = (when: string) => `Next ${when}`;
export const WITH_THE_OTHER_PARKED = 'With the other parked work';
export const STAT_LAST_TURNED = 'Last turned';
export const NOT_YET = 'Not yet';
export const FIRST_TURN = 'Its first turn is next July';
export const STAT_NEXT_TURN = 'Next turn';
export const TEN_AN_HOUR = '10 bodies an hour until it’s through';
export const STAT_RECOUNTED = 'Re-counted this July';
export const STAT_CLOSED = 'Parked, closed instead';
export const CLOSED_SUB = 'A parked body’s rows start the season empty';
export const BODIES_WITH_LAST_SEASON = 'Bodies whose rows counted last season';
export const STAT_LAP = 'Lap';

// ── The detail's sections ───────────────────────────────────────────────────────────────────────

export const LAST_6_HOURS = 'The last 6 hours';
export const STRIP_FAILED = 'The last 6 hours didn’t load.';

export const QUEUES = 'What queues a body';
export const QUEUES_ROWS: readonly { key: string; title: string; body: string }[] = [
  {
    key: 'load',
    title: 'A corpus load',
    body: 'The machine’s bulk writes queue every body they touch.',
  },
  {
    key: 'coverage',
    title: 'New coverage',
    body: 'Replacing a body’s depth or contour coverage queues it.',
  },
  {
    key: 'edit',
    title: 'Not an edit',
    body: 'A moderator’s edit refreshes the body’s rows at once, with no wait here.',
  },
];

export const progressWords = (done: string, total: string) => `${done} of ${total} refreshed`;
export const progressFloor = (done: string, total: string) =>
  `At least ${done} of ${total} refreshed`;

export const ITEM_HEAD = 'Body';
export const NOT_LISTED_YET = 'Not listed yet';
export const NO_ROWS_FOR_IT = 'No rows yet';
export const rowsFrom = (day: string) => `Rows from ${day}`;
/** Rows the drift repair refreshed since the body parked: they're no newer than its parking. */
export const rowsFromBefore = (day: string) => `Rows from before ${day}`;
export const EARLIER = 'Earlier';
export const OPEN_IN_BODY = 'Open in Body →';
export const PARKED_NOTE =
  'A parked body is skipped by the drain and by the drift repair. A new edit to the body frees it at once; otherwise the daily retry on Health tries it.';
/** The list is shorter than the count: the read stopped before a body's row it had no room for. */
export const parkedFirst = (shown: number) => `The first ${shown} parked, oldest first.`;
export const PARKED_FAILED = 'The parked bodies didn’t load.';
export const HEAD_FAILED = 'The lists’ numbers didn’t load.';

export const OUT_OF_STEP = 'What was out of step';
export const WHAT_IT_FOUND = 'What it found';
export const FIXED = 'Fixed';
export const CORPUS_LINK = 'Corpus →';
export const DRIFT_KIND: Readonly<Record<string, string>> = {
  orphanTask: 'A task with no question behind it',
  missingTask: 'A question with no task',
  staleTask: 'A task’s tab, rank or search text behind its body',
  passDrift: 'A pass task behind its pin or lake',
  laneCounts: 'A lane’s counts',
};
export const OUT_OF_STEP_NOTE =
  'Each one means a write skipped the task writer. They’re fixed; the write that skipped is worth a look.';

export const SEASON_NOTE =
  'Each library row counts this season’s reports. When the season turns over in early July, this job re-counts the rows that still count the season before. Any other hour it reads nothing.';
