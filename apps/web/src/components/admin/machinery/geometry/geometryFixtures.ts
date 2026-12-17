import type { Id } from '@skating/convex/dataModel';
import {
  type CronSchedule,
  FAMILY_TOTAL_DAYS,
  type FamilyDayWork,
  type GeometryJob,
} from '@skating/core';

import { cronRun, NOW, ZONE } from '../crons/cronFixtures';
import type { CronLogLineView, CronRunView } from '../crons/cronViews';
import type { FamilyDaysRead, FamilyTodayRead } from '../family/familyModel';
import { healthCron, settled, summaryOf } from '../health/healthFixtures';
import type { HealthCronView, HealthSummaryView } from '../machineryTypes';
import { BAR_COUNT, type GeometryOverviewRead, type GeometryParkedRead } from './geometryModel';

/**
 * **Machinery › Geometry's fixtures** (stories and tests only) on the cron pieces' pinned clock (Wed
 * 14 Oct 2026, 14:12:30 in New York): Saturday's corpus load and its tail, the drift check's lap, the
 * weekly walk. Every number is made up (board 6.14's are invented too); the bodies are real lakes'
 * names, as bodies aren't people.
 */

export { NOW, ZONE };

const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** The fixtures' UTC day. */
export const DAY_MS = Math.floor(NOW / DAY) * DAY;

export const SCHEDULES: Readonly<Record<GeometryJob, CronSchedule>> = {
  'compute body geometry facts': { every: 5 * MIN },
  'retry parked body geometry': { every: DAY },
  'repair body geometry drift': { every: 30 * MIN },
  'find bodies missing geometry': { weekly: { dayOfWeek: 3, hourUTC: 5, minuteUTC: 0 } },
};

/** The ticks the board draws: compute at 14:10, the drift at 13:40, the retry at 09:12, the walk at 05:00 UTC. */
export const TICK: Readonly<Record<GeometryJob, number>> = {
  'compute body geometry facts': NOW - 2 * MIN - 30 * SEC,
  'retry parked body geometry': NOW - 5 * HOUR,
  'repair body geometry drift': NOW - 32 * MIN - 30 * SEC,
  'find bodies missing geometry': Date.UTC(2026, 9, 14, 5, 0),
};

/** A geometry cron on time, its last tick a run. */
export function okCron(job: GeometryJob, over: Partial<HealthCronView> = {}): HealthCronView {
  const tick = TICK[job];
  return settled(
    healthCron(job, {
      schedule: SCHEDULES[job],
      inputs: { lastTickAt: tick, lastOutcome: 'ok' },
      lastOkAt: tick,
      lastRun: { startedAt: tick, outcome: 'ok' },
      ...over,
    }),
    NOW,
  );
}

const JOBS = Object.keys(SCHEDULES) as GeometryJob[];

/** Every geometry cron on time (board 6.14's default). */
export const GEOMETRY_CRONS: readonly HealthCronView[] = JOBS.map((j) => okCron(j));
export const GEOMETRY_SUMMARY: HealthSummaryView = summaryOf(GEOMETRY_CRONS);

/** A summary with one cron changed. */
export function summaryWith(job: GeometryJob, cron: HealthCronView): HealthSummaryView {
  return summaryOf(GEOMETRY_CRONS.map((c) => (c.job === job ? cron : c)));
}

/** The computation mid-run (an announcing action): begun at 14:10. */
export const RUNNING_SUMMARY = summaryWith(
  'compute body geometry facts',
  okCron('compute body geometry facts', {
    inputs: {
      lastTickAt: TICK['compute body geometry facts'] - 5 * MIN,
      lastOutcome: 'ok',
      runningSince: NOW - 72 * SEC,
    },
  }),
);

/** Three bodies parked: the computation red, the retry tried them this morning and freed none. */
export const PARKED_SUMMARY = summaryOf(
  GEOMETRY_CRONS.map((c) =>
    c.job === 'compute body geometry facts' || c.job === 'retry parked body geometry'
      ? settled({ ...c, facts: { ...c.facts, parked: 3 } }, NOW)
      : c,
  ),
);

/** The computation mid-run with three bodies parked: the retry's press live (B01-8i). */
export const COMPUTE_RUNNING_PARKED_SUMMARY = summaryOf(
  PARKED_SUMMARY.crons.map((c) =>
    c.job === 'compute body geometry facts'
      ? settled({ ...c, inputs: { ...c.inputs, runningSince: NOW - 72 * SEC } }, NOW)
      : c,
  ),
);

/** The retry itself running: its press off. */
export const RETRY_RUNNING_SUMMARY = summaryOf(
  PARKED_SUMMARY.crons.map((c) =>
    c.job === 'retry parked body geometry'
      ? settled(
          {
            ...c,
            inputs: { ...c.inputs, runningSince: NOW - 22 * SEC },
          },
          NOW,
        )
      : c,
  ),
);

/** Not recorded yet: no tick on any geometry cron. */
export const UNRECORDED_SUMMARY = summaryOf(
  JOBS.map((j) =>
    settled(
      healthCron(j, { schedule: SCHEDULES[j], inputs: { watchedSince: NOW - 2 * MIN } }),
      NOW,
    ),
  ),
);

/** The computation cut off once (amber: the next run picks up). */
export const CUT_OFF_SUMMARY = summaryWith(
  'compute body geometry facts',
  okCron('compute body geometry facts', {
    inputs: { lastTickAt: NOW - 7 * MIN, lastOutcome: 'killed' },
    lastOkAt: NOW - 12 * MIN,
    lastRun: null,
    lastError: 'No word after 4 minutes; closed when the next run began',
    facts: { failStreak: 1, lastFailedAt: NOW - 7 * MIN, parked: 0, failing: 0 },
  }),
);

/** The computation failed three times in a row (red). */
export const FAILED_SUMMARY = summaryWith(
  'compute body geometry facts',
  okCron('compute body geometry facts', {
    inputs: { lastTickAt: TICK['compute body geometry facts'], lastOutcome: 'failed' },
    lastOkAt: TICK['compute body geometry facts'] - 15 * MIN,
    lastRun: null,
    lastError: 'Too many reads in a single function execution',
    facts: {
      failStreak: 3,
      lastFailedAt: TICK['compute body geometry facts'],
      parked: 0,
      failing: 0,
    },
  }),
);

/** The drift check late: no tick since 12:40. */
export const LATE_SUMMARY = summaryWith(
  'repair body geometry drift',
  okCron('repair body geometry drift', {
    inputs: { lastTickAt: NOW - 92 * MIN, lastOutcome: 'ok' },
    lastOkAt: NOW - 92 * MIN,
    lastRun: { startedAt: NOW - 92 * MIN, outcome: 'ok' },
  }),
);

// ── The day reads ──────────────────────────────────────────────────────────────────────────────

/** A day's work: Saturday's corpus load (four days back) computed 1,180; the rest a steady trickle. */
function workOf(i: number): FamilyDayWork[] {
  const computed = i === 4 ? 1_180 : i === 3 ? 28 : i === 0 ? 6 : i % 3;
  const behind = [2, 1, 0, 3, 2, 1, 0][i % 7] ?? 0;
  return [
    {
      job: 'compute body geometry facts',
      worked: computed > 0 ? Math.min(computed, 24) : 0,
      runs: computed > 0 ? Math.min(computed, 24) : 0,
      counts: { computed, failed: 0, parked: 0 },
      capped: false,
    },
    {
      job: 'repair body geometry drift',
      worked: behind > 0 ? 1 : 0,
      runs: behind > 0 ? 1 : 0,
      counts: {
        checked: behind > 0 ? 40 : 0,
        behind,
        failed: 0,
        outline: Math.min(1, behind),
        neighbor: Math.max(0, behind - 1),
        places: 0,
        rule: 0,
        gone: 0,
      },
      capped: false,
    },
    ...(i === 21
      ? [
          {
            job: 'find bodies missing geometry',
            worked: 1,
            runs: 1,
            counts: { checked: 24_951, missing: 2, failed: 0, passes: 49 },
            capped: false,
          },
        ]
      : []),
  ].map((w) => ({
    ...w,
    counts: Object.fromEntries(Object.entries(w.counts)) as Record<string, number>,
  }));
}

export function geometryDays(): FamilyDaysRead {
  const days: FamilyDaysRead['days'] = [];
  for (let i = FAMILY_TOTAL_DAYS - 1; i >= 1; i--) {
    days.push({ day: DAY_MS - i * DAY, work: workOf(i), trouble: [] });
  }
  return { family: 'geometry', days, rolledUpThrough: DAY_MS - DAY } as FamilyDaysRead;
}

export const GEOMETRY_DAYS = geometryDays();
export const GEOMETRY_TODAY: FamilyTodayRead = {
  family: 'geometry',
  today: { day: DAY_MS, work: workOf(0) },
};

// ── The page's own reads ───────────────────────────────────────────────────────────────────────

export const OVERVIEW: GeometryOverviewRead = {
  answeredAt: NOW,
  due: { n: 0, capped: false },
  notComputed: { n: 0, capped: false },
  libraryBodies: 24_953,
  parked: { n: 0, capped: false },
  drift: {
    batch: 40,
    perDay: 1_920,
    lap: {
      startedAt: Date.UTC(2026, 9, 6, 13, 40),
      checked: 15_221,
      lastLapRows: 24_953,
      lastLapMs: 13 * DAY,
    },
  },
  walk: {
    startedAt: TICK['find bodies missing geometry'],
    pages: 50,
    checked: 24_953,
    missing: 0,
    failed: 0,
    done: true,
    stopped: false,
    pageSize: 500,
    lastFoundAt: Date.UTC(2026, 8, 23, 5, 0),
    lastFound: 2,
  },
  lastRuns: {
    retry: null,
    drift: {
      startedAt: TICK['repair body geometry drift'],
      counts: {
        checked: 40,
        behind: 2,
        failed: 0,
        outline: 1,
        neighbor: 1,
        places: 0,
        rule: 0,
        gone: 0,
      },
    },
  },
};

/** During a corpus load: 286 due, 200+ past the cap's floor is not reached. */
/**
 * A missing-row walk the switch cut short (B07 §2.3): this deployment stopped writing the shared
 * data at page 12, so the walk is stopped there — never done, never still walking.
 */
export const STOPPED_WALK_OVERVIEW: GeometryOverviewRead = {
  ...OVERVIEW,
  walk: {
    ...(OVERVIEW.walk as NonNullable<GeometryOverviewRead['walk']>),
    pages: 12,
    checked: 6_000,
    done: false,
    stopped: true,
  },
};

export const RUNNING_OVERVIEW: GeometryOverviewRead = {
  ...OVERVIEW,
  due: { n: 200, capped: true },
  notComputed: { n: 112, capped: true },
};

export const PARKED_OVERVIEW: GeometryOverviewRead = {
  ...OVERVIEW,
  parked: { n: 3, capped: false },
  lastRuns: {
    ...OVERVIEW.lastRuns,
    retry: { startedAt: NOW - 5 * HOUR, counts: { tried: 3, freed: 0, failed: 3 } },
  },
};

/** More parked than the head counts: *20+*. */
export const MANY_PARKED_OVERVIEW: GeometryOverviewRead = {
  ...PARKED_OVERVIEW,
  parked: { n: 20, capped: true },
};

const bid = (s: string) => s as Id<'waterBodies'>;
const RETRIED = NOW - 5 * HOUR;

export const PARKED: GeometryParkedRead = {
  answeredAt: NOW,
  more: false,
  bodies: [
    {
      waterBodyId: bid('kd7winnipesaukee'),
      name: 'Lake Winnipesaukee',
      states: ['NH'],
      attempts: 4,
      errorClass: 'RangeError',
      parkedAt: RETRIED,
      firstFailedAt: Date.UTC(2026, 9, 11, 2, 41),
      retriedAt: RETRIED,
    },
    {
      waterBodyId: bid('kd7champlain'),
      name: 'Lake Champlain',
      states: ['VT', 'NY'],
      attempts: 4,
      errorClass: 'OverBudget',
      parkedAt: RETRIED,
      firstFailedAt: Date.UTC(2026, 9, 11, 2, 46),
      retriedAt: RETRIED,
    },
    {
      waterBodyId: bid('kd7moosehead'),
      name: 'Moosehead Lake',
      states: ['ME'],
      attempts: 3,
      errorClass: 'RangeError',
      parkedAt: Date.UTC(2026, 9, 11, 7, 15),
      firstFailedAt: Date.UTC(2026, 9, 11, 7, 5),
      retriedAt: null,
    },
  ],
};

/** Fifty parked of more: the list says so. */
export const MANY_PARKED: GeometryParkedRead = {
  answeredAt: NOW,
  more: true,
  bodies: Array.from({ length: 50 }, (_, i) => ({
    ...(PARKED.bodies[i % 3] as GeometryParkedRead['bodies'][number]),
    waterBodyId: bid(`kd7parked${i}`),
    name: `${(PARKED.bodies[i % 3] as { name: string }).name} ${i + 1}`,
  })),
};

// ── Runs ───────────────────────────────────────────────────────────────────────────────────────

function run(job: GeometryJob, startedAt: number, over: Partial<CronRunView> = {}): CronRunView {
  return cronRun(job, startedAt, {
    id: `${job.replaceAll(' ', '-')}-${startedAt}` as Id<'cronRuns'>,
    ...over,
  });
}

/** Each cron's runs, newest first, as board 6.14 draws them. */
export function geometryRunsFor(job: GeometryJob): CronRunView[] {
  const sat = Date.UTC(2026, 9, 11, 3, 40);
  switch (job) {
    case 'compute body geometry facts':
      return [
        run(job, NOW - 17 * MIN - 30 * SEC, {
          durationMs: 38 * SEC,
          counts: { computed: 6, failed: 0, parked: 0 },
        }),
        run(job, Date.UTC(2026, 9, 11, 4, 20), {
          durationMs: 106 * SEC,
          counts: { computed: 28, failed: 0, parked: 0 },
        }),
        run(job, sat + 15 * MIN, {
          durationMs: 192 * SEC,
          counts: { computed: 40, failed: 0, parked: 0 },
        }),
        ...[10, 5, 0].map((m) =>
          run(job, sat + m * MIN, {
            outcome: 'capped',
            durationMs: 238 * SEC,
            counts: { computed: 60, failed: 0, parked: 0 },
          }),
        ),
      ];
    case 'retry parked body geometry':
      return [
        run(job, NOW - 5 * HOUR, {
          durationMs: 41 * SEC,
          counts: { tried: 3, freed: 0, failed: 3 },
        }),
      ];
    case 'repair body geometry drift':
      return [0, 1, 2, 3, 4].map((d) =>
        run(job, TICK[job] - d * DAY - d * 90 * MIN, {
          durationMs: 210,
          counts: { checked: 40, behind: d === 0 ? 2 : 1, failed: 0 },
        }),
      );
    default:
      return [
        run(job, Date.UTC(2026, 8, 23, 5, 0), {
          durationMs: 250 * SEC,
          counts: { checked: 24_951, missing: 2, failed: 0, passes: 49 },
        }),
      ];
  }
}

const line = (seq: number, loggedAt: number, kind: string, text: string): CronLogLineView => ({
  seq,
  loggedAt,
  kind,
  text,
  dropped: null,
});

/** A run's log lines, oldest first, in the server's words. */
export function geometryLogOf(r: CronRunView): CronLogLineView[] {
  const t = r.startedAt;
  switch (r.job) {
    case 'compute body geometry facts':
      return [
        line(
          1,
          t + 12 * SEC,
          'line',
          'Mascoma Lake · 2 touching · Enfield, Lebanon · Grafton County · NH',
        ),
        line(2, t + 17 * SEC, 'line', 'Crystal Lake · 0 touching · Enfield · Grafton County · NH'),
        line(
          3,
          t + 21 * SEC,
          'line',
          'Goose Pond · 1 touching · Canaan, Hanover · Grafton County · NH',
        ),
        line(4, t + 38 * SEC, 'stage', '6 computed · 0 failed · 41 town names read'),
      ];
    case 'repair body geometry drift':
      return [
        line(1, t + 200, 'line', 'Mascoma Lake · behind · its outline changed'),
        line(2, t + 380, 'line', 'Crystal Lake · behind · a neighbor’s outline moved'),
        line(3, t + 470, 'stage', '40 checked · 2 marked for a recompute'),
      ];
    case 'find bodies missing geometry':
      return [
        line(1, t + 4_700, 'line', 'Lake Tarleton · no facts row · marked'),
        line(2, t + 6_100, 'line', 'Armington Lake · no facts row · marked'),
      ];
    default:
      return [line(1, t + 41 * SEC, 'stage', '3 tried · 0 freed · 3 still parked')];
  }
}

/** The bar key's count for a day of work (a story's own day reads). */
export const barKeyOf = (job: GeometryJob) => BAR_COUNT[job];
