/**
 * **Every word Machinery › Weather draws** that no board supplied, kept here so the founder reads
 * them in one place. Relaxed and plain; no decision numbers, no phase tokens; Open-Meteo is counted
 * in calls, never money.
 *
 * **Safety (D3).** These words are about the machinery: what was fetched, stored, counted, and when.
 * Temperatures are *overnight air lows* at named sites, in °F — never a word about the water. The
 * archive's words are *stored*, *fetched*, *cells*, *days*; a gap is *not recorded*, never *clear*.
 * Nothing here says or hints that anything is frozen, skateable, safe or good, or forecasts it.
 */

import type {
  CronFailureCause,
  HealthWord,
  LedgerLimitPeriod,
  LedgerMeterKey,
} from '@skating/core';
import type { MeterLimitFacts } from '../ledgerLimits';
import type { WeatherJob } from '../weatherSearch';
import { HEALTH_WORD_TITLE } from '../words/machineryWords';

/** The lane's name, and the page word. */
export const WEATHER = 'Weather';
/** The lane's tail while the archive's season is shut: quiet, never amber (the board's *season not open*, shortened to fit beside the tag). */
export const SEASON_NOT_OPEN_TAIL = 'off season';
/** The head's kicker. */
export const HEAD_KICKER = '7 crons · Open-Meteo and the NWS · on Convex';

/** Each cron's name on the page, by its registry name (the board's). */
export const CRON_NAMES: Record<WeatherJob, string> = {
  'refresh nws alerts': 'Refresh NWS alerts',
  'append daily weather archive': 'Append daily weather archive',
  'refresh hazard weather': 'Refresh hazard weather',
  'append daily bay weather archive': 'Append daily bay weather archive',
  'repair weather archive gaps': 'Repair weather archive gaps',
  'watch for the imagery season to open': 'Watch for the imagery season to open',
  'reconcile weather cell registry': 'Reconcile weather cell registry',
};

// ── The head ───────────────────────────────────────────────────────────────────────────────────

export const METER = 'Open-Meteo · today, UTC';
/** The provider, as a limit's words name it. */
export const OPEN_METEO = 'Open-Meteo';
/** The meter's two reads, failed: toasts with *Try again* (the meter then draws no number). */
export const METER_TODAY_FAILED = 'Today’s Open-Meteo count didn’t load.';
export const METER_HISTORY_FAILED = 'The meter’s past days didn’t load.';
export const WEIGHTED_CALLS = 'weighted calls';
/** A meter's unit, as a limit's words name it (the ledger's meters). */
export const LIMIT_UNIT: Readonly<Record<LedgerMeterKey, string>> = {
  'open-meteo': 'weighted calls',
  ors: 'requests',
  resend: 'emails',
  fly: 'machine-min',
  r2: 'GB',
};
/** A limit's period, as the provider enforces it. */
export const LIMIT_PERIOD: Readonly<Record<LedgerLimitPeriod, string>> = {
  minute: 'a minute',
  hour: 'an hour',
  day: 'a day',
  month: 'a month',
  stored: 'stored',
};
/** A figure in a meter's units: whole counts, GB to one place. */
export const unitCount = (meter: LedgerMeterKey, n: number) =>
  n.toLocaleString('en-US', { maximumFractionDigits: meter === 'r2' ? 1 : 0 });

/** No limit typed: said plainly (the count stands alone). */
export const NO_LIMIT = 'No free limit entered';
/** The link to the ledger's Rates, for someone who can type one. */
export const ENTER_LIMIT = 'Enter one';

/**
 * The line under a meter drawn against its typed limit (`bar`), or a limit said in words (`words`):
 * *Of 10,000 free a day*, *This month 120,400 of 300,000 free*, *2.4 of 10 GB free*, *Free limit: 600
 * weighted calls a minute*.
 */
export function meterOf(limit: MeterLimitFacts): string | null {
  if (limit.kind === 'unread') return null;
  if (limit.kind === 'none') return NO_LIMIT;
  const n = unitCount(limit.meter, limit.units);
  if (limit.kind === 'words') {
    return `Free limit: ${n} ${LIMIT_UNIT[limit.meter]} ${LIMIT_PERIOD[limit.period]}`;
  }
  const v = unitCount(limit.meter, limit.value);
  switch (limit.period) {
    case 'month':
      return `This month ${v} of ${n} free`;
    case 'stored':
      return `${v} of ${n} ${LIMIT_UNIT[limit.meter]} free`;
    default:
      return `Of ${n} free ${LIMIT_PERIOD[limit.period]}`;
  }
}

/** The meter's name and tooltip: the limit as typed, or that none is. */
export function meterLimits(provider: string, limit: MeterLimitFacts): string {
  if (limit.kind === 'unread') return provider;
  if (limit.kind === 'none') return `${NO_LIMIT} for ${provider}`;
  const n = unitCount(limit.meter, limit.units);
  return `${provider}’s free limit, as entered in the ledger: ${n} ${LIMIT_UNIT[limit.meter]} ${LIMIT_PERIOD[limit.period]}`;
}
export const meterHistoryLine = (yesterday: number | null, peak: number | null) =>
  [
    `Yesterday ${yesterday === null ? 'not recorded' : yesterday.toLocaleString('en-US')}`,
    ...(peak === null ? [] : [`peak this week ${peak.toLocaleString('en-US')}`]),
  ].join(' · ');
export const dueTodayLine = (n: number) =>
  `About ${n.toLocaleString('en-US')} more from the crons due today`;

/** Never *Last night*: the lows are the last night stored, which an outage or the season's close
 * leaves behind (the sub says which night). */
export const SENTINELS = 'Last stored night · the sentinels';
export const DEGREES_F = '°F';
/** D3: air temperatures at named sites, never a word about the water. */
export const sentinelsSub = (night: string, had: number, of: number) =>
  ['Overnight air lows', night, `${had} of ${of}`].join(' · ');
export const SENTINELS_NONE = 'Not recorded yet';
export const SENTINELS_NONE_SUB = 'No overnight low is stored for this season yet';
export const SENTINELS_HIDDEN = 'Not shown';
export const SENTINELS_HIDDEN_SUB = 'The sentinels’ lows aren’t open to you';

export const ARCHIVE_YESTERDAY = 'Archive · yesterday';
export const ARCHIVE_LAST = 'Archive · last append';
export const CELLS = 'cells';
export const BAYS = 'bays';
export const soFar = (n: string) => `${n} so far`;
export const lastAppended = (day: string) => `Last appended ${day}`;
export const NOTHING_APPENDED = 'Nothing appended yet';
/** The append's word, then the bays' ("Append late · bays complete"). */
export const archiveSub = (append: string, bays: string) => `${append} · ${bays}`;
export const APPEND_WORDS = {
  running: 'Append running',
  stalled: 'Append stalled',
  cutOff: 'Append cut off',
  failed: 'Append failed',
  refused: 'Append refused',
  checksFailed: 'Append failed its checks',
  parked: 'Append has work parked',
  late: 'Append late',
  retrying: 'Append retrying',
  retried: 'Append retried',
  ok: 'Append done',
  waitingOnYou: 'Append waiting on you',
  notRecorded: 'Append not recorded yet',
  notRunHere: 'Append not run here',
  noTier: 'Append stopped: no tier set',
} as const satisfies Record<HealthWord, string>;
export const BAY_WORDS = {
  running: 'bays running',
  stalled: 'bays stalled',
  cutOff: 'bays cut off',
  failed: 'bays failed',
  refused: 'bays refused',
  checksFailed: 'bays failed their checks',
  parked: 'bays have work parked',
  late: 'bays late',
  retrying: 'bays retrying',
  retried: 'bays retried',
  ok: 'bays complete',
  waitingOnYou: 'bays waiting on you',
  notRecorded: 'bays not recorded yet',
  notRunHere: 'bays not run here',
  noTier: 'bays stopped: no tier set',
} as const satisfies Record<HealthWord, string>;
export const baysFailed = (n: number) => `${n.toLocaleString('en-US')} bays not fetched`;
/** The season gate shut: the head's note (the server's own sentence for a refused press). */
export const SEASON_SHUT_NOTE = 'The archive starts when the watch opens the season.';
export const seasonClosedOn = (day: string) =>
  `The archive starts when the watch opens the season. It closed for the last one on ${day}.`;

export const REGISTRY = 'Cell registry';
export const reconciled = (day: string) => `Reconciled ${day}`;
export const NOT_COUNTED = 'Not counted yet';
export const COUNTED_AFTER_WALK = 'Counted after the next full walk';

export const ALERTS = 'NWS alerts';
export const ACTIVE = 'active';
/**
 * When the NWS states were last asked, and how many answered: *5 states · 14:01* when all did,
 * *4 of 5 states · 14:01* when not, the time alone when it can't be told.
 */
export const alertsSub = (answered: number | null, asked: number, at: string) =>
  [
    ...(answered === null
      ? []
      : [
          `${answered === asked ? '' : `${answered} of `}${asked} ${asked === 1 ? 'state' : 'states'}`,
        ]),
    at,
  ].join(' · ');
export const NOT_FETCHED = 'Not fetched yet';

// ── The list ───────────────────────────────────────────────────────────────────────────────────

export const LIST_TITLE = 'Crons';
export const LIST_ORDER = 'Next run first';
export const LIST_LABEL = 'Weather crons';
export const DETAIL_LABEL = 'The cron';
export const EVERY = (interval: string) => `Every ${interval}`;
export const DAILY = 'Daily';
export const WEEKLY = 'Weekly';
export const next = (when: string) => `next ${when}`;
export const last = (when: string) => `last ${when}`;
export const AFTER_EACH_LOAD = 'and after each load';
/** A fixed time's tooltip: its registered time on the viewer's clock, with the zone (*Runs at 02:00 EST*). */
export const fixedTimeTitle = (when: string) => `Runs at ${when}`;
export const stepOf = (n: number) => `step ${n.toLocaleString('en-US')}`;
export const noWordSince = (when: string) => `No word since ${when}`;
export const stoppedAfter = (n: number) => `Cut off after step ${n.toLocaleString('en-US')}`;
export const PRESSED = 'Run now';

/** A row's or the detail's state word: the one table every Machinery page reads. */
export const STATE_WORDS = HEALTH_WORD_TITLE;

/** A row's sub-line fact from its last run. */
export const FACTS = {
  activeAlerts: (n: number) => `${n.toLocaleString('en-US')} active`,
  hazardsRefreshed: (n: number) =>
    `${n.toLocaleString('en-US')} ${n === 1 ? 'hazard' : 'hazards'} refreshed`,
  cellsStored: (n: number) => `${n.toLocaleString('en-US')} cells stored`,
  bays: (n: number) => `${n.toLocaleString('en-US')} bays`,
  gapsOpen: (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'gap' : 'gaps'} open`,
  sentinelsLows: 'the sentinels’ lows',
  cellsCounted: (n: number) => `${n.toLocaleString('en-US')} cells`,
  failed: (n: number) => `${n.toLocaleString('en-US')} failed`,
} as const;

// ── The detail ─────────────────────────────────────────────────────────────────────────────────

export const THIS_RUN = 'This run';
export const LAST_RUN = 'Last run';
export const STEPS = 'steps';
export const startedAt = (when: string) => `Started ${when}`;
export const startedBy = (when: string, name: string) => `Started ${when} · ${name}`;
export const NO_RUN = '—';
export const NO_RUN_SUB = 'No run recorded yet';
export const CELLS_STORED = 'Cells stored';
export const BAYS_STORED = 'Bays stored';
export const OF_THE_REGISTRY = 'Of the cells registered';
export const REGISTRY_UNKNOWN = 'The registry isn’t counted yet';
export const ofBaysAsked = (n: number) => `Of ${n.toLocaleString('en-US')} bays asked`;
export const WEIGHTED = 'Weighted calls';
export const THIS_RUN_SO_FAR = 'This run so far';
export const THIS_RUN_ALL = 'This run';
export const requests = (n: number) => `${n.toLocaleString('en-US')} requests`;
export const FAILED = 'Failed';
export const NONE_FAILED = 'Nothing failed';
export const CELLS_CHECKED = 'Cells checked';
export const OF_BOTH_REGISTRIES = 'Across both registries';
export const GAPS_FOUND = 'Gaps found';
export const gapsSub = (filled: number, borrowed: number, missing: number) =>
  `${filled.toLocaleString('en-US')} filled · ${borrowed.toLocaleString('en-US')} borrowed · ${missing.toLocaleString('en-US')} still missing`;
export const OPEN_GAPS = 'Gaps left open';
export const oldestDay = (day: string) => `Oldest ${day}`;
export const NONE_LEFT = 'None left by this run';
export const PARTIAL_DAYS = 'Partial days found';
export const partialSub = (filled: number, still: number, deferred: number, left: number) =>
  [
    `${filled.toLocaleString('en-US')} filled`,
    `${still.toLocaleString('en-US')} still partial`,
    ...(deferred > 0 ? [`${deferred.toLocaleString('en-US')} deferred`] : []),
    ...(left > 0 ? [`${left.toLocaleString('en-US')} left as they are`] : []),
  ].join(' · ');
export const LAST_WALK = 'Last walk';
export const WEEKLY_WALK = 'Weekly';
export const AFTER_A_LOAD = 'After a corpus load';
export const BY_HAND = 'By hand';
export const took = (words: string) => `Took ${words}`;
export const WALK_CELLS = 'Cells';
export const walkCellsSub = 'Filter · browse';
export const PRUNED = 'Pruned';
export const PRUNED_SUB = 'Cells no body needs any more';
export const WRITES_FAILED = 'Writes that failed';
export const STATES_ANSWERED = 'States answered';
export const ACTIVE_ALERTS = 'Active alerts';
export const NEW_ENDED = 'New · ended';
export const THIS_RUN_CHANGES = 'Started and ended in this run';
export const HAZARDS_REFRESHED = 'Hazards refreshed';
export const SKIPPED = 'Skipped';
export const SKIPPED_SUB = 'Refreshed recently';
export const ITS_LAST_TICK = 'Its last tick';
export const ITS_RECORD = 'Its record is on Seasons';
export const SEASONS_LINK = 'Seasons →';

/** The detail's sections. */
export const FAILURES_BY_CAUSE = 'Failures by cause';
export const STILL_FAILING = 'Still failing';
export const RUNS = 'Runs';
export const NEWEST_FIRST = 'Newest first';
export const failingRow = (attempts: number, since: string) =>
  `${attempts.toLocaleString('en-US')} ${attempts === 1 ? 'try' : 'tries'} · failing since ${since}`;
export const LIVE = 'Live';

/**
 * **What a cause says in a sentence** (the assist line): who didn't answer, and how. The words for a
 * cause standing alone in a list are the cron pieces' (`causeWords`).
 */
export const CAUSE_SENTENCE: Record<CronFailureCause, string> = {
  timeout: 'Open-Meteo didn’t answer in time',
  rateLimit: 'Open-Meteo asked us to slow down',
  serverError: 'Open-Meteo had a server error',
  refused: 'Open-Meteo turned the request down',
  unreachable: 'Open-Meteo couldn’t be reached',
  badAnswer: 'Open-Meteo’s answer didn’t read',
  emptyAnswer: 'Open-Meteo answered with no hours',
  writeFailed: 'a write to the database failed',
  other: 'something else went wrong',
};
/** The NWS cron's sentence, where the provider is the NWS. */
export const nwsCause = (cause: CronFailureCause) =>
  CAUSE_SENTENCE[cause].replace('Open-Meteo', 'The NWS');

/** The assist lines, per what the detail shows. */
export const ASSIST = {
  /** An archive run with failed cells: "3 cells weren't fetched (Open-Meteo didn't answer in time)…". */
  cellsFailed: (n: number, unit: 'cells' | 'bays', why: string, repairAt: string | null) =>
    `${n.toLocaleString('en-US')} ${n === 1 ? unit.slice(0, -1) : unit} weren’t fetched (${why}). ${
      repairAt === null
        ? 'The gap repair asks for their missing hours again on its next run.'
        : `The gap repair at ${repairAt} asks for their missing hours again.`
    }`,
  mixedCauses: 'for a few different reasons, listed below',
  stopped: (step: number, done: string, repairAt: string | null, needsPerson = false) =>
    `It was cut off after step ${step.toLocaleString('en-US')} · ${done}, ${
      needsPerson
        ? 'the third run in a row to be cut off or fail, so it needs a person'
        : 'and tries again on its own at its next run'
    }. The rest of the registry wasn’t asked today. ${
      repairAt === null ? 'The gap repair' : `The gap repair at ${repairAt}`
    } fills yesterday for the cells it has a partial day for; a cell this run never reached keeps yesterday’s partial day from the day before.`,
  quiet: (since: string, step: number) =>
    `No word since ${since}, after step ${step.toLocaleString('en-US')}. A batch may still be working. If it stays quiet, the next run closes this one and starts fresh.`,
  running: (step: number) =>
    `Running · step ${step.toLocaleString('en-US')}. Each step adds what it fetched to this run as it ends.`,
  partialDeferred: (n: number) =>
    `${n.toLocaleString('en-US')} partial ${n === 1 ? 'day was' : 'days were'} put off to a later run to stay inside the day’s Open-Meteo budget. They’re asked for first next time.`,
  statesFailed: (n: number, why: string) =>
    `${n} ${n === 1 ? 'state' : 'states'} didn’t answer (${why}). Their alerts stay as last fetched until the next run, in 15 minutes.`,
  hazardsFailed: (n: number, why: string) =>
    `${n.toLocaleString('en-US')} ${n === 1 ? 'hazard' : 'hazards'} weren’t refreshed (${why}). They go to the back of the line and are tried again next hour.`,
  walkFailed: (n: number) =>
    `${n.toLocaleString('en-US')} registry ${n === 1 ? 'write' : 'writes'} failed, so nothing was pruned this time. The next walk tries the whole registry again.`,
  walkRuns: 'It runs on Sundays and after each corpus load.',
  watchRuns: 'The season watch runs on its own each morning. Its record is on Seasons.',
  shut: 'The archive starts when the watch opens the season.',
  failedRun: (error: string) => `The run failed: ${error}`,
  busyRow: 'A run of this job was already going, so this one did nothing.',
} as const;

// ── The bar and its toasts ─────────────────────────────────────────────────────────────────────

export const BAR = 'This cron';
export const RUN_NOW = 'Run now';
export const RUN_NOW_WHAT = 'Starts this cron now, as if its time had come. It runs on its own.';
export const REPAIR_GAPS_NOW = 'Repair gaps now';
export const REPAIR_WHAT =
  'Starts the gap repair now: it asks Open-Meteo again for the days the archive is missing.';
export const startedToast = (name: string) => `Started · ${name}`;
export const STARTED_LINE = 'It runs in the background. Its run shows here once it starts.';
/** A press whose run lands under another cron than the one selected: where to look for it. */
export const startedElsewhere = (name: string) =>
  `It runs in the background. Its run shows under ${name}.`;
/** Where *Run now* would be, for a cron no one runs by hand: Machinery's one line (`scheduleOnlyLine`). */
export {
  SCHEDULE_ONLY as SCHEDULED_ONLY,
  scheduleOnlyLine as scheduledOnly,
} from '../words/machineryWords';
export const NOT_STARTED_TOAST = 'Didn’t start';
export const notStartedToast = (name: string) => `Didn’t start · ${name}`;

// ── The page's own states ──────────────────────────────────────────────────────────────────────

export const PAGE_FAILED = 'The weather crons didn’t load.';
export const NOTHING_RECORDED = 'Not recorded yet';
export const NOTHING_RECORDED_HINT =
  'Nothing has run since recording began. Each cron shows here after its first tick.';
export const BACK_TO_LIST = 'Back to the crons';
export const WEATHER_LINK = 'Open-Meteo calls are on Machinery › Weather →';
