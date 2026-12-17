/**
 * **Every word the cron-family scaffold draws itself** (B01-8g, D375) — the head's counts, the list's
 * and the detail's own labels, the stats every family shares, the read failures' toasts (*Runs on
 * schedule only* is Machinery's, `scheduleOnlyLine`). A family's own words (its title, groups, sub-lines, stats and
 * sections) come in through its page spec, never from here. Relaxed and plain; no decision numbers,
 * no phase tokens, no dollars. Machinery only, never the ice (D3).
 */

import { plural } from '@/lib/ages';

/** The list pane's title when a family names none. */
export const LIST_TITLE = 'Crons';
/** The list pane's kicker: what the bars count, over how long (the rollup's UTC days, said so). */
export const listKicker = (barLabel: string | undefined) =>
  barLabel === undefined ? 'Last 7 UTC days' : `${barLabel} · last 7 UTC days`;
/** The list's accessible name. */
export const listLabel = (title: string) => `${title} crons`;
/** The detail pane's accessible name. */
export const DETAIL_LABEL = 'The cron';
export const BACK_TO_LIST = 'Back to the crons';
export const NOTHING_YET = 'None of these crons has reported yet.';

/** The head's two counts, from core's `healthCounts` over the family's crons. */
export const needsHand = (n: number) =>
  `${n.toLocaleString('en-US')} need${n === 1 ? 's' : ''} a hand`;
export const retrying = (n: number) =>
  `${n.toLocaleString('en-US')} retrying on ${n === 1 ? 'its' : 'their'} own`;

/** A schedule's parts (a cron's row and its detail's head). */
export const every = (interval: string) => `Every ${interval}`;
export const DAILY = 'Daily';
export const WEEKLY = 'Weekly';
export const next = (when: string) => `next ${when}`;
export const last = (when: string) => `last ${when}`;
/**
 * A sparse cron's last tick when it was quiet (Ma286): its quiet ticks are kept one an hour, so its
 * last check is known only to fall within the hour — the stat's value, the schedule's *last …*, and
 * the row's age.
 */
export const WITHIN_THE_HOUR = 'Within the hour';
export const LAST_WITHIN_THE_HOUR = 'last within the hour';
export const UNDER_AN_HOUR = '< 1 h';
export const tomorrow = (time: string) => `tomorrow ${time}`;
/** A fixed-time cron's tooltip: its time on the viewer's clock, with the zone (*Runs at 04:50 EST*). */
export const fixedTimeTitle = (when: string) => `Runs at ${when}`;
/**
 * A six-hourly cron's tooltip: its four times on the viewer's clock (*Runs at 03:05, 09:05, 15:05
 * and 21:05 EST*).
 */
export const fixedTimesTitle = (times: readonly string[], zone?: string) =>
  `Runs at ${times.length > 1 ? `${times.slice(0, -1).join(', ')} and ${times.at(-1)}` : (times[0] ?? '')}${zone === undefined ? '' : ` ${zone}`}`;

/**
 * Work that keeps failing and is retried by its own walk (the D356 amendment): amber however old,
 * with the age of the oldest piece (*2 failing since Tue*).
 */
export const failingSince = (n: string, day: string) => `${n} failing since ${day}`;

/** The detail's own stats, every family's. */
export const STAT_LAST_RUN = 'Last run';
export const STAT_LAST_CLEAN = 'Last clean run';
/** The month's stat, summed from the rollup's UTC days. */
export const STAT_MONTH = 'Last 30 UTC days';
export const NOT_YET = 'Not yet';
export const DID_SOMETHING = 'did something';
export const NOTHING_TO_DO = 'nothing to do';
/** A failure's streak, as the last run's sub-line says it: across days for a daily cron. */
export const streakWords = (n: number, daily: boolean) =>
  n <= 1 ? 'failed once' : daily ? `failed ${n} days running` : `failed ${n} times in a row`;
/**
 * The month's runs: ticks that changed something. With a day of the window not counted it is a
 * floor (*at least 3 runs…*), and a floor of none says nothing rather than *Nothing needed doing*.
 */
export const monthRuns = (n: number, floor = false): string | undefined => {
  if (floor)
    return n === 0 ? undefined : `at least ${plural(n, 'run', 'runs')} that changed something`;
  return n === 0 ? 'Nothing needed doing' : `${plural(n, 'run', 'runs')} that changed something`;
};
/** A total that may be short (a day not rolled up, or a capped day): *at least 6*. */
export const atLeast = (n: string) => `at least ${n}`;
/** A total a read hasn't given. */
export const UNKNOWN = '—';

/** The runs section. */
export const RUNS = 'Runs';
/** A chained run's passes: the tick's own, and the continuations that followed it. */
export const passesWords = (more: number) =>
  `First pass · ${more.toLocaleString('en-US')} more followed`;
/**
 * A cron with no runs: it hasn't needed to change anything yet (a run is a tick that changed
 * something), never a bare *No runs yet*.
 */
export const NOTHING_TO_DO_YET = 'Nothing to do yet — its checks run on schedule';
/**
 * What an empty runs list says, by filter: a run is kept 30 days, and only when a check changed
 * something or failed, so *Did something* empty is never a bare *No runs yet*.
 */
export const EMPTY_RUNS = {
  all: 'No runs in the last 30 days',
  worked: 'Nothing changed in the last 30 days',
  failed: 'No failed runs in the last 30 days',
} as const;
export const NOTHING_TO_DO_HINT =
  'A run is kept only when a check changes something. Until then, each check is quiet.';

/** The action bar. */
export const BAR = 'This cron';

/** The reads' toasts (D268: never inline). */
export const DAYS_FAILED = 'The last 30 days didn’t load.';
export const TODAY_FAILED = 'Today’s runs didn’t load.';

// ── Parked work (the four last families, B01-8i) ───────────────────────────────────────────────

/** The parked table's section and columns. */
export const PARKED = 'Parked';
export const TRIES = 'Tries';
export const LAST_ERROR = 'Last error';
export const PARKED_AT = 'Parked';
export const DAILY_RETRY = 'Daily retry';
export const ROW_ACTION = 'Action';
/** A parked piece with no error class recorded. */
export const NO_ERROR = 'Not recorded';
/** A piece's tries, out of its allowance (*3 / 3*). */
export const triesOf = (n: number, of: number) => `${n} / ${of}`;
/** The daily retry hasn't reached it yet. */
export const NOT_YET_RETRIED = 'Not yet';
export const FAILED_AGAIN = 'Failed again';
/** A failed read's section: the toast said why, this asks again. */
export const TRY_AGAIN = 'Try again';
export const COPY_ID = 'Copy id';
