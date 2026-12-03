// The state rule's stand-in while core's is the seams' stub (see `cronFixtures`).
import '../crons/cronFixtures';
import type { Id } from '@skating/convex/dataModel';
import { type CronCauseTally, failStreakOf } from '@skating/core';

import type { CronLogLineView } from '../crons/cronViews';
import type {
  MeterHistoryView,
  MeterTodayView,
  WeatherCronView,
  WeatherPageView,
  WeatherRunView,
} from './weatherModel';

/**
 * **Machinery › Weather's fixtures** (stories and tests only): board 6.5 on a pinned clock — Monday
 * 14 December 2026, 14:12:30 in New York (EST, UTC−5) — with the seven crons in every state the page
 * draws, shaped exactly as `machineryWeather`'s reads answer. The numbers are made up.
 */

export const ZONE = 'America/New_York';
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** The board's "now": Mon 14 Dec 2026, 14:12:30 EST. */
export const NOW = Date.UTC(2026, 11, 14, 19, 12, 30);
/** A local time today (EST, UTC−5): `at(2, 0)` is 02:00. */
export const at = (h: number, m: number, s = 0, daysAgo = 0) =>
  Date.UTC(2026, 11, 14, h + 5, m, s) - daysAgo * DAY;

export const SEASON = 'winter-2026-27';
const TEAGAN = { id: 'p_teagan' as Id<'profiles'>, name: 'Teagan', avatarUrl: null };

const runId = (s: string) => s as Id<'cronRuns'>;

// The server's sentences (`machineryWeather`'s exported refusals), as the page receives them.
export const BUSY = 'A run of this job is already going.';
export const SHUT = 'The archive starts when the watch opens the season.';
export const WALK_ITSELF = 'It runs on Sundays and after each corpus load.';
export const WATCH_ITSELF = 'The season watch runs on its own each morning.';
export const DUE_SOON =
  'It runs on its own within half an hour, so a press now would run it twice.';

type RunOver = Partial<WeatherRunView>;

/** A run as the reads send it. */
export function weatherRun(job: string, id: string, over: RunOver = {}): WeatherRunView {
  const startedAt = over.startedAt ?? NOW - HOUR;
  return {
    id: runId(id),
    job,
    startedAt,
    finishedAt: startedAt,
    outcome: 'ok',
    trigger: 'cron',
    by: null,
    season: SEASON,
    detail: null,
    error: null,
    counts: null,
    durationMs: null,
    chain: null,
    causes: [],
    owed: null,
    owedUntil: null,
    ...over,
  };
}

type CronOver = Partial<Omit<WeatherCronView, 'job'>>;

/** A cron as `page` sends it. */
export function weatherCron(job: WeatherCronView['job'], over: CronOver = {}): WeatherCronView {
  return {
    job,
    title: job.charAt(0).toUpperCase() + job.slice(1),
    pipeline: 'weather',
    record: 'every',
    schedule: { every: HOUR },
    liveness: { state: 'never' },
    inputs: {},
    // The heartbeat's failures in a row, as a row from before the streak was stored reads it.
    facts: { failStreak: failStreakOf(over.inputs ?? {}), lastFailedAt: null },
    lastRun: null,
    openRun: null,
    chainLiveness: null,
    runNowRefusal: null,
    expectedWeighted: null,
    ...over,
  };
}

/** A closed chain of `steps`, ended at `end`. */
const closed = (steps: number, end: number, lines = 40) => ({
  open: 0,
  steps,
  progressAt: end,
  lines,
  linesDropped: 0,
});

export const cause = (
  c: CronCauseTally['cause'],
  count: number,
  sampleText: string,
  sampleKey?: string,
): CronCauseTally => ({
  cause: c,
  count,
  sampleText,
  sampleAt: at(2, 20),
  ...(sampleKey !== undefined && { sampleKey }),
});

// ── The seven, on a normal in-season day ───────────────────────────────────────────────────────

const daily = (hourUTC: number, minuteUTC: number) => ({ daily: { hourUTC, minuteUTC } });

export const HAZARD_CRON = weatherCron('refresh hazard weather', {
  pipeline: 'hazards',
  schedule: { every: HOUR },
  inputs: { lastTickAt: at(13, 52), lastOutcome: 'worked' },
  lastRun: weatherRun('refresh hazard weather', 'hz-1352', {
    startedAt: at(13, 52),
    finishedAt: at(13, 52, 41),
    durationMs: 41_000,
    counts: { refreshed: 14, skipped: 3, failed: 0, calls: 14, weighted: 168, fetchMs: 9_800 },
  }),
});

export const WALK_CRON = weatherCron('reconcile weather cell registry', {
  schedule: { weekly: { dayOfWeek: 0, hourUTC: 5, minuteUTC: 0 } },
  inputs: { lastTickAt: at(0, 0, 0, 1), lastOutcome: 'worked' },
  runNowRefusal: WALK_ITSELF,
  lastRun: weatherRun('reconcile weather cell registry', 'walk-sun', {
    startedAt: at(0, 0, 0, 1),
    finishedAt: at(0, 4, 12, 1),
    durationMs: 4 * MIN + 12_000,
    chain: closed(98, at(0, 4, 12, 1), 6),
    counts: {
      scanned: 25_104,
      cellsFilter: 3_043,
      cellsBrowse: 9_120,
      pruned: 4,
      writesFailed: 0,
      superseded: 0,
    },
  }),
});

export const APPEND_RUN = weatherRun('append daily weather archive', 'append-today', {
  startedAt: at(2, 0),
  finishedAt: at(2, 41, 8),
  durationMs: 41 * MIN + 8_000,
  chain: closed(77, at(2, 41, 8), 165),
  counts: {
    registry: 3_043,
    pastDays: 3,
    cells: 3_043,
    cellsStored: 3_043,
    cellsFailed: 0,
    daysWritten: 12_172,
    calls: 3_043,
    weighted: 36_516,
    fetchMs: 1_710_000,
    fetchMsMax: 4_100,
  },
});

export const APPEND_CRON = weatherCron('append daily weather archive', {
  schedule: daily(7, 0),
  inputs: { lastTickAt: at(2, 0), lastOutcome: 'worked' },
  lastRun: APPEND_RUN,
});

export const BAY_CRON = weatherCron('append daily bay weather archive', {
  schedule: daily(7, 15),
  inputs: { lastTickAt: at(2, 15), lastOutcome: 'worked' },
  lastRun: weatherRun('append daily bay weather archive', 'bays-today', {
    startedAt: at(2, 15),
    finishedAt: at(2, 17, 30),
    durationMs: 2 * MIN + 30_000,
    chain: closed(4, at(2, 17, 30), 8),
    counts: {
      pastDays: 3,
      cells: 128,
      cellsStored: 128,
      cellsFailed: 0,
      calls: 128,
      weighted: 1_536,
    },
  }),
});

/** The lake day of 9 Dec (UTC midnight of the lake's date). */
export const DEC_9 = Date.UTC(2026, 11, 9);

export const REPAIR_RUN = weatherRun('repair weather archive gaps', 'repair-today', {
  startedAt: at(5, 0),
  finishedAt: at(5, 9, 40),
  durationMs: 9 * MIN + 40_000,
  chain: closed(96, at(5, 9, 40), 12),
  counts: {
    cellsChecked: 12_163,
    cellsUntouched: 6,
    holes: 12,
    filled: 9,
    borrowed: 2,
    stillMissing: 1,
    oldestOpenDay: DEC_9,
    partialDays: 4,
    partialFilled: 3,
    partialStill: 1,
    partialDeferred: 0,
    partialLeft: 0,
    calls: 13,
    weighted: 156,
  },
});

export const REPAIR_CRON = weatherCron('repair weather archive gaps', {
  schedule: daily(10, 0),
  inputs: { lastTickAt: at(5, 0), lastOutcome: 'worked' },
  lastRun: REPAIR_RUN,
});

export const WATCH_CRON = weatherCron('watch for the imagery season to open', {
  pipeline: 'imagery',
  schedule: daily(11, 30),
  inputs: { lastTickAt: at(6, 30), lastOutcome: 'ok' },
  runNowRefusal: WATCH_ITSELF,
});

export const NWS_CRON = weatherCron('refresh nws alerts', {
  schedule: { every: 15 * MIN },
  inputs: { lastTickAt: at(14, 1), lastOutcome: 'ok' },
  lastRun: weatherRun('refresh nws alerts', 'nws-1146', {
    startedAt: at(11, 46),
    finishedAt: at(11, 46, 3),
    durationMs: 3_100,
    counts: { states: 5, statesFailed: 0, active: 2, started: 1, ended: 0, swept: 0 },
  }),
});

const SEVEN = (over: Partial<Record<WeatherCronView['job'], WeatherCronView>> = {}) =>
  [HAZARD_CRON, WALK_CRON, APPEND_CRON, BAY_CRON, REPAIR_CRON, WATCH_CRON, NWS_CRON].map(
    (c) => over[c.job] ?? c,
  );

/** A normal in-season day: every cron on time. */
export const NORMAL_PAGE: WeatherPageView = {
  crons: SEVEN(),
  gate: { open: true, season: SEASON, opensOn: '2026-11-20', closesOn: null },
  registry: {
    filter: { cells: 3_043, completedAt: at(0, 4, 12, 1) },
    browse: { cells: 9_120, completedAt: at(0, 4, 12, 1) },
  },
  alerts: {
    active: 2,
    states: ['ME', 'NH', 'VT', 'MA', 'NY'],
    newestFetchedAt: at(14, 1),
    checkedAt: at(14, 1),
    statesAnswered: 5,
    statesAsked: 5,
  },
  failing: [],
  dueToday: null,
};

export const METER_TODAY: MeterTodayView = {
  utcDayMs: Date.UTC(2026, 11, 14),
  calls: 3_420,
  weighted: 4_118.4,
};
export const METER_HISTORY: MeterHistoryView = {
  yesterday: 4_410.2,
  peak7: 4_520.8,
  days: [
    { utcDayMs: Date.UTC(2026, 11, 12), weighted: 4_520.8 },
    { utcDayMs: Date.UTC(2026, 11, 13), weighted: 4_410.2 },
  ],
};

// ── Out of season: the archive's gate shut ─────────────────────────────────────────────────────

const lastSeason = (job: string, id: string, over: RunOver) =>
  weatherRun(job, id, { season: 'winter-2025-26', ...over });
const APRIL_12 = Date.UTC(2026, 3, 12, 6, 0);

export const SHUT_PAGE: WeatherPageView = {
  ...NORMAL_PAGE,
  gate: { open: false, season: SEASON, opensOn: null, closesOn: null },
  crons: SEVEN({
    'append daily weather archive': {
      ...APPEND_CRON,
      inputs: { lastTickAt: at(2, 0), lastOutcome: 'ok' },
      runNowRefusal: SHUT,
      lastRun: lastSeason('append daily weather archive', 'append-apr', {
        ...APPEND_RUN,
        id: runId('append-apr'),
        startedAt: APRIL_12,
        finishedAt: APRIL_12 + 40 * MIN,
        chain: closed(77, APRIL_12 + 40 * MIN),
      }),
    },
    'append daily bay weather archive': {
      ...BAY_CRON,
      inputs: { lastTickAt: at(2, 15), lastOutcome: 'ok' },
      runNowRefusal: SHUT,
    },
    'repair weather archive gaps': {
      ...REPAIR_CRON,
      inputs: { lastTickAt: at(5, 0), lastOutcome: 'ok' },
      runNowRefusal: SHUT,
    },
  }),
};

// ── A chain running, quiet, stopped ────────────────────────────────────────────────────────────

const openAppend = (progressAgo: number, steps: number): WeatherRunView =>
  weatherRun('append daily weather archive', 'append-open', {
    startedAt: NOW - 16 * MIN,
    finishedAt: NOW - 16 * MIN,
    trigger: 'manual',
    by: TEAGAN,
    durationMs: null,
    chain: { open: 1, steps, progressAt: NOW - progressAgo, lines: 14, linesDropped: 0 },
    counts: {
      registry: 3_043,
      pastDays: 3,
      cells: 1_163,
      cellsStored: 1_160,
      cellsFailed: 3,
      calls: 1_163,
      weighted: 13_956,
    },
    causes: [cause('timeout', 3, 'The operation was aborted due to timeout', 'c:44.27,-71.30')],
  });

const chainPage = (progressAgo: number, steps: number): WeatherPageView => {
  const open = openAppend(progressAgo, steps);
  return {
    ...NORMAL_PAGE,
    crons: SEVEN({
      'append daily weather archive': {
        ...APPEND_CRON,
        inputs: { lastTickAt: NOW - 16 * MIN, lastOutcome: 'worked' },
        lastRun: open,
        openRun: open,
        chainLiveness: 'running',
        runNowRefusal: BUSY,
      },
    }),
  };
};

/** A press of *Run now* on the append, step 9, its last step 40 s ago. */
export const RUNNING_PAGE = chainPage(40_000, 9);
/** The same chain with no word for 20 minutes. */
export const QUIET_PAGE = chainPage(20 * MIN, 9);
/** No word for 40 minutes: past the action limit, cut off. */
export const STOPPED_PAGE = chainPage(40 * MIN, 31);

// ── A run with failures of several causes ──────────────────────────────────────────────────────

export const FAILURES_PAGE: WeatherPageView = {
  ...NORMAL_PAGE,
  // The NWS tick below: four of the five states answered.
  alerts: { ...NORMAL_PAGE.alerts, statesAnswered: 4 },
  crons: SEVEN({
    'append daily weather archive': {
      ...APPEND_CRON,
      lastRun: {
        ...APPEND_RUN,
        counts: { ...APPEND_RUN.counts, cellsStored: 3_028, cellsFailed: 15 },
        causes: [
          cause('timeout', 4, 'The operation was aborted due to timeout', 'c:44.27,-71.30'),
          cause('rateLimit', 3, 'HTTP 429 Too Many Requests', 'c:43.91,-72.05'),
          cause('serverError', 2, 'HTTP 503 Service Unavailable', 'c:44.02,-71.12'),
          cause('emptyAnswer', 6, 'A 200 with no usable hour', 'c:42.88,-73.20'),
        ],
      },
    },
    'refresh nws alerts': {
      ...NWS_CRON,
      lastRun: {
        ...(NWS_CRON.lastRun as WeatherRunView),
        // As the job reports it: `states` the four refreshed, `statesFailed` the one that wasn't.
        counts: { states: 4, statesFailed: 1, active: 2, started: 0, ended: 0, swept: 0 },
        causes: [cause('serverError', 1, 'HTTP 503 Service Unavailable', 'ME')],
      },
    },
  }),
  failing: [
    {
      job: 'weatherGaps',
      key: 'c:44.27,-71.30',
      errorClass: 'timeout',
      attempts: 3,
      firstFailedAt: at(5, 2, 0, 2),
      lastFailedAt: at(5, 2),
      parked: false,
    },
    {
      job: 'nwsAlerts',
      key: 'ME',
      errorClass: 'serverError',
      attempts: 4,
      firstFailedAt: at(13, 1),
      lastFailedAt: at(14, 1),
      parked: false,
    },
  ],
};

/**
 * The same day with the gap repair's key out of tries: parked, red (only the daily retry or a person
 * moves it).
 */
export const PARKED_PAGE: WeatherPageView = {
  ...FAILURES_PAGE,
  failing: FAILURES_PAGE.failing.map((row) =>
    row.job === 'weatherGaps' ? { ...row, parked: true } : row,
  ),
};

// ── A gap repair with partial days deferred ────────────────────────────────────────────────────

export const DEFERRED_PAGE: WeatherPageView = {
  ...NORMAL_PAGE,
  crons: SEVEN({
    'repair weather archive gaps': {
      ...REPAIR_CRON,
      lastRun: {
        ...REPAIR_RUN,
        counts: {
          ...REPAIR_RUN.counts,
          holes: 48,
          filled: 48,
          borrowed: 0,
          stillMissing: 0,
          partialDays: 96,
          partialFilled: 24,
          partialStill: 1,
          partialDeferred: 23,
          partialLeft: 48,
          oldestPartialDay: Date.UTC(2026, 11, 6),
          calls: 75,
          weighted: 9_000,
        },
      },
    },
  }),
};

// ── The meter near its trigger, Run now refused ────────────────────────────────────────────────

export const NEAR_TRIGGER_TODAY: MeterTodayView = { ...METER_TODAY, weighted: 6_912.6 };
export const PAST_FREE_TODAY: MeterTodayView = { ...METER_TODAY, weighted: 10_480 };
export const BUSY_REPAIR_PAGE: WeatherPageView = {
  ...NORMAL_PAGE,
  crons: SEVEN({ 'repair weather archive gaps': { ...REPAIR_CRON, runNowRefusal: BUSY } }),
  dueToday: {
    weighted: 3_806.4,
    jobs: ['append daily weather archive', 'repair weather archive gaps'],
  },
};

// ── A press just before a fixed time ───────────────────────────────────────────────────────────

/**
 * The server's answer read within half an hour of the append's 07:00 UTC (02:00 here), and of the
 * gap repair's 10:00: both presses refused, so neither runs twice beside its own tick.
 */
export const DUE_SOON_PAGE: WeatherPageView = {
  ...NORMAL_PAGE,
  crons: SEVEN({
    'append daily weather archive': {
      ...APPEND_CRON,
      runNowRefusal: DUE_SOON,
      expectedWeighted: null,
    },
    'repair weather archive gaps': { ...REPAIR_CRON, runNowRefusal: DUE_SOON },
  }),
};

// ── Nothing recorded yet ───────────────────────────────────────────────────────────────────────

export const NOTHING_PAGE: WeatherPageView = {
  crons: SEVEN().map((c) => ({
    ...c,
    liveness: { state: 'never' as const },
    inputs: {},
    lastRun: null,
    openRun: null,
    chainLiveness: null,
  })),
  gate: { open: true, season: SEASON, opensOn: '2026-11-20', closesOn: null },
  registry: {
    filter: { cells: null, completedAt: null },
    browse: { cells: null, completedAt: null },
  },
  alerts: {
    active: 0,
    states: [],
    newestFetchedAt: null,
    checkedAt: null,
    statesAnswered: null,
    statesAsked: 5,
  },
  failing: [],
  dueToday: null,
};
export const NOTHING_TODAY: MeterTodayView = {
  utcDayMs: Date.UTC(2026, 11, 14),
  calls: 0,
  weighted: 0,
};
export const NOTHING_HISTORY: MeterHistoryView = { yesterday: null, peak7: null, days: [] };

// ── Logs ───────────────────────────────────────────────────────────────────────────────────────

const line = (seq: number, loggedAt: number, kind: string, text: string): CronLogLineView => ({
  seq,
  loggedAt,
  kind,
  text,
  dropped: null,
});

/** The lines of a run, oldest first, by its id. */
export function logFor(id: string): CronLogLineView[] {
  if (id === 'append-open') {
    return [
      line(0, NOW - 16 * MIN, 'start', '3-day append · 3,043 cells registered'),
      line(
        1,
        NOW - 9 * MIN,
        'warn',
        'step 4 · timeout ×2 · c:44.27,-71.30 · The operation was aborted due to timeout',
      ),
      line(
        2,
        NOW - 3 * MIN,
        'warn',
        'step 8 · timeout ×1 · c:44.31,-71.28 · The operation was aborted due to timeout',
      ),
      line(3, NOW - 40_000, 'info', 'step 9 · 1,160 of 3,043 cells stored'),
    ];
  }
  return [
    line(0, at(2, 0), 'start', '3-day append · 3,043 cells registered'),
    line(1, at(2, 13), 'info', 'step 10 · 400 cells stored'),
    line(2, at(2, 41, 8), 'stage', 'Done in 77 steps · 3,043 of 3,043 cells stored'),
  ];
}

/** A few past runs of a cron, newest first, for the board's runs table. */
export function runsFor(cron: WeatherCronView): WeatherRunView[] {
  const last = cron.openRun ?? cron.lastRun;
  if (last === null) return [];
  return [0, 1, 2, 3, 4].map((d) =>
    d === 0
      ? last
      : {
          ...last,
          id: runId(`${last.id}-${d}`),
          startedAt: last.startedAt - d * DAY,
          finishedAt: last.finishedAt - d * DAY,
          trigger: 'cron' as const,
          by: null,
          chain: last.chain === null ? null : { ...last.chain, open: 0 },
          durationMs: last.durationMs ?? 40 * MIN,
          causes: [],
          owed: null,
          owedUntil: null,
        },
  );
}

/**
 * A normal day, but NWS failed its last poll once (*Retrying*: it asks again on its own next tick)
 * and hazard weather failed three times in a row (*Failed*: a person has to step in).
 */
export const RETRYING_PAGE: WeatherPageView = {
  ...NORMAL_PAGE,
  crons: NORMAL_PAGE.crons.map((c) =>
    c.job === 'refresh nws alerts'
      ? {
          ...c,
          inputs: { ...c.inputs, lastOutcome: 'failed' as const },
          facts: { failStreak: 1, lastFailedAt: c.inputs.lastTickAt ?? null },
        }
      : c.job === 'refresh hazard weather'
        ? {
            ...c,
            inputs: { ...c.inputs, lastOutcome: 'failed' as const },
            facts: { failStreak: 3, lastFailedAt: c.inputs.lastTickAt ?? null },
          }
        : c,
  ),
};
