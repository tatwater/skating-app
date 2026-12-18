import type { Id } from '@skating/convex/dataModel';
import {
  CRON_SPARSE_QUIET_FLOOR_MS,
  CRON_TICK_CODES,
  type CronSchedule,
  FAMILY_TOTAL_DAYS,
  type FamilyDayWork,
  LISTS_JOBS,
  type ListsJob,
  machineryReadClock,
} from '@skating/core';
import { at, cronRun, NOW, ZONE } from '../crons/cronFixtures';
import type { CronRunView, CronStripView, CronTickView } from '../crons/cronViews';
import type { FamilyDaysRead, FamilyTodayRead } from '../family/familyModel';
import { healthCron, settled, summaryOf } from '../health/healthFixtures';
import type { HealthCronView, HealthSummaryView } from '../machineryTypes';
import { DAILY_RETRY_JOB, type ListsHeadRead, type ListsParkedRead } from './listsModel';

/**
 * **Machinery › Lists's fixtures** (stories and tests only) on the cron pieces' pinned clock (Wed 14
 * Oct 2026, 14:12:30 in New York — October, so the season turn is idle): the five crons as the
 * summary carries them, their 30 days, the page's two reads for each board (quiet, busy, parked,
 * drift) and the States strips. Bodies are made-up places; the counts are invented, as the mock's.
 */

export { at, NOW, ZONE };

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const DAY_MS = Math.floor(NOW / DAY) * DAY;

/** The registry's schedules: the drain each minute, the drifts every two or three, the turn hourly. */
export const LISTS_SCHEDULES: Readonly<Record<ListsJob, CronSchedule>> = {
  'drain the bodies library queue': { every: MIN },
  'turn the bodies library season': { every: HOUR },
  'repair bodies library drift': { every: 4 * MIN },
  'repair inbox items drift': { every: 60 * MIN },
  'repair corpus tasks drift': { every: 60 * MIN },
};

const SPARSE: ReadonlySet<ListsJob> = new Set([
  'drain the bodies library queue',
  'repair bodies library drift',
  'repair inbox items drift',
  'repair corpus tasks drift',
]);

/** The hour's kept quiet tick: 14:00 in New York. */
const QUIET_TICK = at(14, 0);
/** This morning's burst: the drain's last run, 11:44. */
export const MORNING_RUN = at(11, 44);

/**
 * A Lists cron on time: a sparse one's last tick the hour's kept quiet one, its last run earlier (a
 * run is kept only when a tick changed something); the hourly turn's tick twelve minutes ago.
 */
export function listsCron(job: ListsJob, over: Partial<HealthCronView> = {}): HealthCronView {
  const sparse = SPARSE.has(job);
  const tick = sparse ? QUIET_TICK : at(14, 0);
  const lastRun =
    job === 'drain the bodies library queue'
      ? { startedAt: MORNING_RUN, outcome: 'ok' }
      : job === 'repair inbox items drift'
        ? { startedAt: at(10, 21, 0, 1), outcome: 'ok' }
        : null;
  return settled(
    healthCron(job, {
      schedule: LISTS_SCHEDULES[job],
      record: sparse ? 'sparse' : 'every',
      inputs: {
        lastTickAt: tick,
        lastOutcome: 'ok',
        ...(sparse && { quietFloorMs: CRON_SPARSE_QUIET_FLOOR_MS }),
      },
      lastOkAt: tick,
      lastRun,
      ...over,
    }),
    NOW,
  );
}

/** *Retry parked recurring work*: daily at 09:50 UTC (05:50 in New York), ran this morning. */
export const DAILY_RETRY_CRON: HealthCronView = settled(
  healthCron(DAILY_RETRY_JOB, {
    schedule: { daily: { hourUTC: 9, minuteUTC: 50 } },
    inputs: { lastTickAt: at(5, 50), lastOutcome: 'ok' },
    lastOkAt: at(5, 50),
    lastRun: { startedAt: at(5, 50), outcome: 'ok' },
  }),
  NOW,
);

const crons = (over: Partial<Record<ListsJob, Partial<HealthCronView>>> = {}) => [
  ...LISTS_JOBS.map((job) => listsCron(job, over[job] ?? {})),
  DAILY_RETRY_CRON,
];

/** 6.12 default: everything quiet; this morning's short burst on the drain. */
export const LISTS_SUMMARY: HealthSummaryView = summaryOf(crons());

/** The busy drain: it worked a minute ago. */
export const BUSY_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    'drain the bodies library queue': {
      inputs: {
        lastTickAt: at(14, 11),
        lastOutcome: 'ok',
        quietFloorMs: CRON_SPARSE_QUIET_FLOOR_MS,
      },
      lastOkAt: at(14, 11),
      lastRun: { startedAt: at(14, 11), outcome: 'ok' },
    },
  }),
);

/** Three bodies parked: the drain reads red, *Parked*. */
export const PARKED_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    'drain the bodies library queue': {
      facts: { failStreak: 0, lastFailedAt: at(0, 12, 0, 3), parked: 3, failing: 0 },
    },
  }),
);

/** The Corpus tasks drift fixed three a few minutes ago. */
export const DRIFT_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    'repair corpus tasks drift': {
      inputs: {
        lastTickAt: at(14, 9),
        lastOutcome: 'ok',
        quietFloorMs: CRON_SPARSE_QUIET_FLOOR_MS,
      },
      lastOkAt: at(14, 9),
      lastRun: { startedAt: at(14, 9), outcome: 'ok' },
    },
  }),
);

/** States: the drain before its first recorded tick. */
export const NOT_RECORDED_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    'drain the bodies library queue': {
      inputs: { watchedSince: NOW - 20 * MIN },
      lastOkAt: null,
      lastRun: null,
    },
  }),
);

/** States: the drain's tick threw three times running. */
export const FAILED_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    'drain the bodies library queue': {
      inputs: {
        lastTickAt: at(14, 11),
        lastOutcome: 'failed',
        quietFloorMs: CRON_SPARSE_QUIET_FLOOR_MS,
      },
      lastOkAt: at(14, 8),
      lastRun: null,
      lastError: 'Too many reads in a single function execution',
      facts: { failStreak: 3, lastFailedAt: at(14, 11), parked: 0, failing: 0 },
    },
  }),
);

/** States: the Inbox drift's own walk retrying two items (amber, never parked). */
export const RETRYING_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    'repair inbox items drift': {
      inputs: {
        lastTickAt: at(14, 9),
        lastOutcome: 'ok',
        quietFloorMs: CRON_SPARSE_QUIET_FLOOR_MS,
      },
      lastOkAt: at(13, 42),
      lastRun: { startedAt: at(14, 9), outcome: 'ok' },
      facts: { failStreak: 0, lastFailedAt: at(14, 9), parked: 0, failing: 2 },
      failingSince: at(13, 30),
    },
  }),
);

// ── The days ───────────────────────────────────────────────────────────────────────────────────

/** A day's work: the drain's burst three days ago and this morning, a fix on the Inbox Tuesday. */
function workOf(dayIndex: number, corpusToday = 0): FamilyDayWork[] {
  const out: FamilyDayWork[] = [];
  const drain = dayIndex === 4 ? 312 : dayIndex === 0 ? 29 : dayIndex % 6 === 1 ? 2 : 0;
  if (drain > 0) {
    out.push({
      job: 'drain the bodies library queue',
      worked: Math.ceil(drain / 10),
      runs: Math.ceil(drain / 10),
      counts: { refreshed: drain, failed: 0, parked: 0 },
      capped: false,
    });
  }
  if (dayIndex === 1) {
    out.push({
      job: 'repair inbox items drift',
      worked: 1,
      runs: 1,
      counts: { checked: 40, fixed: 1, failed: 0 },
      capped: false,
    });
  }
  if (corpusToday > 0 && dayIndex === 0) {
    out.push({
      job: 'repair corpus tasks drift',
      worked: 1,
      runs: 1,
      counts: { checked: 10, lapped: 25, fixed: corpusToday, failed: 0 },
      capped: false,
    });
  }
  return out;
}

/** The 29 days before today, rolled up and counted (the day counter's). */
export const LISTS_DAYS: FamilyDaysRead = {
  family: 'lists',
  days: Array.from({ length: FAMILY_TOTAL_DAYS - 1 }, (_, k) => {
    const i = FAMILY_TOTAL_DAYS - 1 - k;
    return { day: DAY_MS - i * DAY, work: workOf(i), trouble: [] };
  }),
  rolledUpThrough: DAY_MS - DAY,
};
export const LISTS_TODAY: FamilyTodayRead = {
  family: 'lists',
  today: { day: DAY_MS, work: workOf(0) },
};
/** Today with the Corpus tasks drift's three fixes. */
export const DRIFT_TODAY: FamilyTodayRead = {
  family: 'lists',
  today: { day: DAY_MS, work: workOf(0, 3) },
};
/** Days before the family was counted (`recorded: false`): its totals a floor. */
export const UNRECORDED_DAYS: FamilyDaysRead = {
  ...LISTS_DAYS,
  days: LISTS_DAYS.days.map((d) =>
    d.day < DAY_MS - 7 * DAY ? { ...d, work: [], recorded: false } : d,
  ),
};

// ── The page's own reads ───────────────────────────────────────────────────────────────────────

const none = { count: 0, capped: false };

/** The server answers on the page's read clock (floored to ten minutes): 14:10, never 14:12. */
const READ_AT = machineryReadClock(NOW);

/** Quiet: nothing queued, the library lapping in about three and a half days. */
export const HEAD_QUIET: ListsHeadRead = {
  answeredAt: READ_AT,
  queue: { waiting: none, parked: none, oldestQueuedAt: null },
  library: { bodies: 24_953, oldestRefreshedAt: NOW - 3.5 * DAY },
  corpusLap: { part: 5, parts: 13, startedAt: at(9, 0, 0, 2), done: false },
  drainSpell: {
    startedAt: at(11, 42),
    lastAt: MORNING_RUN,
    runs: 3,
    refreshed: 29,
    failed: 0,
    capped: false,
  },
  corpusDrift: null,
};

/**
 * Busy: a coverage replacement queued 312; the drain is 30 in. Its newest run is no later than the
 * answer's clock, as the server reads only runs started by then.
 */
export const HEAD_BUSY: ListsHeadRead = {
  ...HEAD_QUIET,
  queue: { waiting: { count: 282, capped: false }, parked: none, oldestQueuedAt: at(14, 6) },
  drainSpell: {
    startedAt: at(14, 7),
    lastAt: at(14, 9),
    runs: 3,
    refreshed: 30,
    failed: 0,
    capped: false,
  },
};

/** Parked: three bodies out of tries since the weekend. */
export const HEAD_PARKED: ListsHeadRead = {
  ...HEAD_QUIET,
  queue: { waiting: none, parked: { count: 3, capped: false }, oldestQueuedAt: null },
};

/** Drift: the Corpus tasks repair found three a few minutes ago. */
export const HEAD_DRIFT: ListsHeadRead = {
  ...HEAD_QUIET,
  corpusDrift: {
    at: at(14, 9),
    counts: { orphanTask: 1, missingTask: 1, staleTask: 1, passDrift: 0, laneCounts: 0 },
  },
};

/** Past every cap. */
export const HEAD_CAPPED: ListsHeadRead = {
  ...HEAD_QUIET,
  queue: {
    waiting: { count: 500, capped: true },
    parked: { count: 500, capped: true },
    oldestQueuedAt: at(9, 0),
  },
};

const wid = (s: string) => s as Id<'waterBodies'>;

/** The three parked bodies: two too big to read at once, one a code error; none retried yet. */
export const PARKED_THREE: ListsParkedRead = {
  answeredAt: READ_AT,
  count: { count: 3, capped: false },
  maxTries: 3,
  rows: [
    {
      waterBodyId: wid('wb_champlain'),
      name: 'Lake Champlain',
      rowsFrom: at(22, 0, 0, 4),
      attempts: 3,
      lastErrorClass: 'OverBudget',
      parkedAt: at(22, 58, 0, 4),
      dailyTries: 0,
      rowsBefore: false,
    },
    {
      waterBodyId: wid('wb_squam'),
      name: 'Squam Lake',
      rowsFrom: at(22, 0, 0, 4),
      attempts: 3,
      lastErrorClass: 'OverBudget',
      parkedAt: at(23, 4, 0, 4),
      dailyTries: 0,
      rowsBefore: false,
    },
    {
      waterBodyId: wid('wb_unlisted'),
      name: null,
      rowsFrom: null,
      attempts: 4,
      lastErrorClass: 'TypeError',
      parkedAt: at(5, 50),
      dailyTries: 1,
      rowsBefore: false,
    },
  ],
};

/** More than twenty parked: the list stops at its cap and says so. */
export const PARKED_MANY: ListsParkedRead = {
  answeredAt: READ_AT,
  count: { count: 20, capped: true },
  maxTries: 3,
  rows: Array.from({ length: 20 }, (_, i) => ({
    waterBodyId: wid(`wb_many_${i}`),
    name: `Pond ${i + 1}`,
    rowsFrom: at(9, 0, 0, 5),
    attempts: 4,
    lastErrorClass: 'OverBudget',
    parkedAt: at(5, 50),
    dailyTries: 1,
    rowsBefore: false,
  })),
};

/** Seven parked, three named: the read stopped before a library row it had no room for. */
export const PARKED_SHORT: ListsParkedRead = {
  ...PARKED_THREE,
  count: { count: 7, capped: false },
};

export const PARKED_NONE: ListsParkedRead = {
  answeredAt: READ_AT,
  count: none,
  maxTries: 3,
  rows: [],
};

// ── The runs ───────────────────────────────────────────────────────────────────────────────────

const run = (
  job: ListsJob,
  startedAt: number,
  counts: Record<string, number>,
  over: Partial<CronRunView> = {},
) =>
  cronRun(job, startedAt, {
    id: `${job.replaceAll(' ', '-')}-${startedAt}` as Id<'cronRuns'>,
    counts,
    durationMs: 1_400,
    ...over,
  });

/** Each cron's kept runs, newest first: a run is kept only when a tick changed something. */
export function listsRunsFor(job: ListsJob, busy = false): CronRunView[] {
  switch (job) {
    case 'drain the bodies library queue': {
      const morning = [
        run(job, at(11, 44), { refreshed: 9, failed: 0, parked: 0, waiting: 0 }),
        run(job, at(11, 43), { refreshed: 10, failed: 0, parked: 0, waiting: 9 }),
        run(job, at(11, 42), { refreshed: 10, failed: 0, parked: 0, waiting: 19 }),
      ];
      if (!busy) return morning;
      return [
        run(job, at(14, 11), { refreshed: 10, failed: 0, parked: 0, waiting: 282 }),
        run(job, at(14, 10), { refreshed: 10, failed: 0, parked: 0, waiting: 292 }),
        run(job, at(14, 9), { refreshed: 10, failed: 0, parked: 0, waiting: 302 }),
        ...morning,
      ];
    }
    case 'repair corpus tasks drift':
      return busy
        ? [
            run(job, at(14, 9), {
              checked: 10,
              lapped: 25,
              fixed: 3,
              orphanTask: 1,
              missingTask: 1,
              staleTask: 1,
              passDrift: 0,
              laneCounts: 0,
              failed: 0,
              retried: 0,
              freed: 0,
            }),
          ]
        : [];
    case 'repair inbox items drift':
      return [
        run(job, at(10, 21, 0, 1), {
          checked: 40,
          decidedChecked: 12,
          fixed: 1,
          failed: 0,
          retried: 0,
          freed: 0,
        }),
      ];
    default:
      return [];
  }
}

// ── The strip ──────────────────────────────────────────────────────────────────────────────────

const tick = (atMs: number, code: number): CronTickView => ({ at: atMs, code, ms: null });

/** The drain's last six hours: a quiet tick kept each hour, tall where it worked. */
export function drainStrip(worked: readonly number[] = [at(11, 42), at(11, 43), at(11, 44)]) {
  const ticks: CronTickView[] = [];
  for (let h = 9; h <= 14; h++) ticks.push(tick(at(h, 0), CRON_TICK_CODES.ok));
  for (const w of worked) ticks.push(tick(w, CRON_TICK_CODES.worked));
  return { ticks, truncated: false } satisfies CronStripView;
}
