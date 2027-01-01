import type { Id } from '@skating/convex/dataModel';
import {
  ANALYTICS_COUNTS,
  ANALYTICS_DAILY_TIMES,
  ANALYTICS_JOBS,
  ANALYTICS_ROLLUP_JOB,
  type AnalyticsJob,
  type CronSchedule,
  cronNextDueAt,
  cronSchedulePeriodMs,
  FAMILY_TOTAL_DAYS,
  type FamilyDayWork,
  METRIC_HOME,
  METRIC_KEYS,
  type MetricKey,
  metricDigestOf,
  ROLLUP_DATED_LINKS,
  ROLLUP_LINK_KINDS,
  ROLLUP_OUTSIDE_LINKS,
  type RollupLinkKind,
  rollupLinkMetrics,
  rollupUnreportedLine,
} from '@skating/core';

import { cronRun, NOW, ZONE } from '../crons/cronFixtures';
import type { CronLogLineView, CronRunView } from '../crons/cronViews';
import type { FamilyDaysRead, FamilyTodayRead } from '../family/familyModel';
import { healthCron, settled, summaryOf } from '../health/healthFixtures';
import type { HealthCronView, HealthSummaryView } from '../machineryTypes';
import type {
  AnalyticsCatalogRead,
  LastRollupRead,
  MetricLatestRow,
  RollupLinkRow,
} from './analyticsModel';
import { BAR_COUNT } from './analyticsModel';

/**
 * **Machinery › Analytics' fixtures** (stories and tests only) on the cron pieces' pinned clock (Wed
 * 14 Oct 2026, 14:12:30 in New York, 18:12:30 UTC): the five crons on time, their 30 days rolled up,
 * every metric's newest row, and the rollup's runs and their parts — a quiet day, a run still
 * waiting on its parts, one with a failed part and two that never reported back, an R2 reading
 * refused on an OK run, scans at their caps, and a prune run cut off. Counts and kinds only:
 * nothing here names anyone.
 */

export { NOW, ZONE };

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** The fixtures' UTC day, and its key. */
export const DAY_MS = Math.floor(NOW / DAY) * DAY;
const key = (at: number) => new Date(at).toISOString().slice(0, 10);
export const TODAY_KEY = key(DAY_MS);
export const YESTERDAY_KEY = key(DAY_MS - DAY);

/** The registry's schedules (core's fixed times for the prunes; Saturday 05:00 UTC the sweep). */
export const SCHEDULES: Readonly<Record<AnalyticsJob, CronSchedule>> = {
  'roll up operator metrics': { every: 6 * HOUR },
  'sweep body summaries': { every: HOUR },
  'sweep water-body coverage': { weekly: { dayOfWeek: 6, hourUTC: 5, minuteUTC: 0 } },
  'prune bounty gate events': { daily: { ...ANALYTICS_DAILY_TIMES['prune bounty gate events'] } },
  'prune client signal events': {
    daily: { ...ANALYTICS_DAILY_TIMES['prune client signal events'] },
  },
};

/** A cron's last due tick at or before `now`: an interval's at 18:10 UTC's phase, a fixed time's rule. */
function lastDue(job: AnalyticsJob, now: number): number {
  const schedule = SCHEDULES[job];
  if (job === ANALYTICS_ROLLUP_JOB) return DAY_MS + 18 * HOUR + 10 * MIN;
  if (job === 'sweep body summaries') return DAY_MS + 18 * HOUR + 2 * MIN;
  return (cronNextDueAt(schedule, now) ?? now) - cronSchedulePeriodMs(schedule);
}

/** The rollup's newest tick: today 18:10 UTC (14:10 in New York). */
export const ROLLUP_TICK = lastDue(ANALYTICS_ROLLUP_JOB, NOW);

/** A cron on time: its last tick when due, a run at that tick. */
export function okCron(job: AnalyticsJob, over: Partial<HealthCronView> = {}): HealthCronView {
  const tick = lastDue(job, NOW);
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

/** The five, on time. */
export const ANALYTICS_CRONS: readonly HealthCronView[] = ANALYTICS_JOBS.map((j) => okCron(j));
export const ANALYTICS_SUMMARY: HealthSummaryView = summaryOf(ANALYTICS_CRONS);

/** The rollup's last run failed a part of its own: Health says *retrying* (amber). */
export const ROLLUP_RETRYING_SUMMARY: HealthSummaryView = summaryOf(
  ANALYTICS_JOBS.map((j) =>
    j === ANALYTICS_ROLLUP_JOB
      ? okCron(j, {
          inputs: { lastTickAt: ROLLUP_TICK, lastOutcome: 'failed' },
          lastOkAt: ROLLUP_TICK - 6 * HOUR,
          lastRun: { startedAt: ROLLUP_TICK, outcome: 'failed' },
          lastError: 'dayHazards · TooManyDocumentsRead',
          facts: { failStreak: 1, lastFailedAt: ROLLUP_TICK, parked: 0, failing: 0 },
        })
      : okCron(j),
  ),
);

const CLIENT_TICK = lastDue('prune client signal events', NOW);
/** The client-signal prune's last pass died outside its catch: its run closed cut off. */
export const PRUNE_CUT_OFF_SUMMARY: HealthSummaryView = summaryOf(
  ANALYTICS_JOBS.map((j) =>
    j === 'prune client signal events'
      ? okCron(j, {
          inputs: { lastTickAt: CLIENT_TICK, lastOutcome: 'killed' },
          lastOkAt: CLIENT_TICK - DAY,
          lastRun: { startedAt: CLIENT_TICK, outcome: 'killed' },
          lastError: 'No word after page 3; closed when the next run began',
          facts: { failStreak: 1, lastFailedAt: CLIENT_TICK, parked: 0, failing: 0 },
        })
      : okCron(j),
  ),
);

// ── The days ────────────────────────────────────────────────────────────────────────────────────

/** A day's work for each cron: a steady count of its bar key (and the prune's three others). */
function workOf(dayIndex: number): FamilyDayWork[] {
  return ANALYTICS_JOBS.map((job, j) => {
    const n = ((dayIndex * 7 + j * 3) % 5) + 1;
    const runs = job === ANALYTICS_ROLLUP_JOB ? 4 : job === 'sweep body summaries' ? 9 : 1;
    const counts: Record<string, number> =
      job === ANALYTICS_ROLLUP_JOB
        ? { links: 108, linksDone: 108, metrics: 140, scans: 204, capsHit: 0 }
        : job === 'sweep body summaries'
          ? { refreshed: n * 12, batches: n }
          : job === 'sweep water-body coverage'
            ? dayIndex % 7 === 4
              ? { pages: 63, bodies: 24_953, metrics: 2 }
              : {}
            : job === 'prune client signal events'
              ? { deleted: n * 40, signInDays: n, presence: n * 3, textLengths: n * 9 }
              : { deleted: n === 5 ? 0 : n };
    const worked = (counts[BAR_COUNT[job]] ?? 0) > 0 ? runs : 0;
    return { job, worked, runs: worked, counts, capped: false };
  }).filter((w) => w.runs > 0);
}

export function analyticsDays(): FamilyDaysRead {
  const days: FamilyDaysRead['days'] = [];
  for (let i = FAMILY_TOTAL_DAYS - 1; i >= 1; i--) {
    days.push({ day: DAY_MS - i * DAY, work: workOf(i), trouble: [] });
  }
  return { family: 'analytics', days, rolledUpThrough: DAY_MS - DAY };
}

export const ANALYTICS_DAYS = analyticsDays();
export const ANALYTICS_TODAY: FamilyTodayRead = {
  family: 'analytics',
  today: { day: DAY_MS, work: workOf(0) },
};

// ── The rollup's parts ──────────────────────────────────────────────────────────────────────────

const DATED: ReadonlySet<string> = new Set(ROLLUP_DATED_LINKS);
const OUTSIDE: ReadonlySet<string> = new Set(ROLLUP_OUTSIDE_LINKS);

/** The fullest scan each part reads on a quiet day, with its cap. */
const FULLEST: Partial<Record<RollupLinkKind, [string, number, number]>> = {
  dayActivity: ['reports', 14, 10_000],
  dayGate: ['bountyGateEvents', 6, 5_000],
  dayHazards: ['recurrenceClusters', 14, 5_000],
  dayFlags: ['actionedFlags', 2, 5_000],
  daySupport: ['supportTickets', 1, 5_000],
  pulse: ['comments', 31, 5_000],
  pulsePeople: ['signIns', 88, 5_000],
  textLengths: ['textLengthEvents', 212, 15_000],
  bounties: ['bountiesPosted', 3, 5_000],
  distributions: ['profiles', 41, 5_000],
  activeContributors: ['activeContributors', 286, 8_000],
  bountyFunnel: ['bountyFunnel', 11, 10_000],
  operational: ['openFlags', 7, 5_000],
  stripCoverage: ['stripReports', 412, 8_000],
  supportQueue: ['openTickets', 2, 5_000],
  photoOrphans: ['photoReferences', 115, 4_000],
  seasonReach: ['seasonWalk', 1_204, 5_000],
};

/** One part of a run started at `tickAt`. */
export function link(
  kind: RollupLinkKind,
  tickAt: number,
  over: Partial<RollupLinkRow> = {},
): RollupLinkRow {
  const f = FULLEST[kind];
  const metrics = rollupLinkMetrics(kind).length;
  return {
    link: kind,
    covers: null,
    outcome: 'ok',
    errorClass: null,
    metrics,
    scans: f === undefined ? 0 : 3,
    capsHit: 0,
    fullest: f === undefined ? null : { scan: f[0], rows: f[1], cap: f[2] },
    partial: [],
    startedAt: tickAt + 200,
    finishedAt: tickAt + 2_400,
    ...over,
  };
}

/** A whole run's parts: every dated part for yesterday and today, the rest once; R2 when `r2`. */
export function linksOf(tickAt: number, r2 = false): RollupLinkRow[] {
  const day = key(Math.floor(tickAt / DAY) * DAY);
  const before = key(Math.floor(tickAt / DAY) * DAY - DAY);
  return ROLLUP_LINK_KINDS.flatMap((kind, i): RollupLinkRow[] => {
    const end = tickAt + 400 + i * 110;
    if (DATED.has(kind)) {
      return [
        link(kind, tickAt, { covers: before, finishedAt: end }),
        link(kind, tickAt, { covers: day, finishedAt: end + 50 }),
      ];
    }
    if (OUTSIDE.has(kind) && !r2) return [];
    return [link(kind, tickAt, { finishedAt: end })];
  });
}

const run = (startedAt: number, links: RollupLinkRow[]): NonNullable<LastRollupRead> => ({
  startedAt,
  links,
  more: false,
});

/** The newest run, every part reported (27). */
export const QUIET_ROLLUP = run(ROLLUP_TICK, linksOf(ROLLUP_TICK));
/** The newest run still waiting on three of its parts. */
export const WAITING_ROLLUP = run(ROLLUP_TICK, linksOf(ROLLUP_TICK).slice(0, 24));
/** Its own part failed (the hazards' today), and two never reported back. */
export const FAILED_ROLLUP = run(
  ROLLUP_TICK,
  linksOf(ROLLUP_TICK)
    .filter((l) => !(l.link === 'seasonReach' || l.link === 'ledgerMonths'))
    .map((l) =>
      l.link === 'dayHazards' && l.covers === TODAY_KEY
        ? {
            ...l,
            outcome: 'failed' as const,
            errorClass: 'TooManyDocumentsRead',
            metrics: 0,
            scans: 0,
            fullest: null,
          }
        : l,
    ),
);
/** Cloudflare refused the R2 reading: kept failed, the run OK, the service's trouble. */
export const R2_REFUSED_ROLLUP = run(
  ROLLUP_TICK,
  linksOf(ROLLUP_TICK, true).map((l) =>
    l.link === 'r2Storage'
      ? { ...l, outcome: 'failed' as const, errorClass: 'refused (HTTP 403)' }
      : l,
  ),
);
/** Two scans stopped at their caps: the strip coverage wrote its metric short. */
export const CAPPED_ROLLUP = run(
  ROLLUP_TICK,
  linksOf(ROLLUP_TICK).map((l) =>
    l.link === 'stripCoverage'
      ? {
          ...l,
          capsHit: 1,
          fullest: { scan: 'stripReports', rows: 8_000, cap: 8_000 },
          partial: ['weather_strip_coverage' as MetricKey],
        }
      : l.link === 'pulse' && l.covers === TODAY_KEY
        ? { ...l, capsHit: 1, fullest: { scan: 'comments', rows: 5_000, cap: 5_000 } }
        : l,
  ),
);

/** A run's counts as its row keeps them, from its parts. */
export function runCountsOf(
  r: NonNullable<LastRollupRead>,
  over: Record<string, number> = {},
): Record<string, number> {
  const failed = r.links.filter((l) => l.outcome === 'failed').length;
  return {
    links: r.links.length,
    linksDone: r.links.length - failed,
    linksFailed: failed,
    metrics: r.links.reduce((n, l) => n + l.metrics, 0),
    scans: r.links.reduce((n, l) => n + l.scans, 0),
    capsHit: r.links.reduce((n, l) => n + l.capsHit, 0),
    ...over,
  };
}

const runId = (job: string, at: number) => `${job.replaceAll(' ', '-')}-${at}` as Id<'cronRuns'>;

/** A rollup run's row, from its parts; a mutation's time isn't measured. */
export function rollupRun(
  r: NonNullable<LastRollupRead>,
  over: Partial<CronRunView> = {},
): CronRunView {
  return cronRun(ANALYTICS_ROLLUP_JOB, r.startedAt, {
    id: runId(ANALYTICS_ROLLUP_JOB, r.startedAt),
    durationMs: null,
    counts: runCountsOf(r),
    ...over,
  });
}

/** The rollup's runs, newest first: today's three, yesterday's last. */
export function rollupRunsWith(newest: CronRunView): CronRunView[] {
  return [
    newest,
    ...[1, 2, 3].map((i) =>
      rollupRun(run(ROLLUP_TICK - i * 6 * HOUR, linksOf(ROLLUP_TICK - i * 6 * HOUR))),
    ),
  ];
}

export const QUIET_RUNS = rollupRunsWith(rollupRun(QUIET_ROLLUP));
/** Started 27, 24 reported, 3 still owed. */
export const WAITING_RUNS = rollupRunsWith(
  rollupRun(WAITING_ROLLUP, {
    counts: runCountsOf(WAITING_ROLLUP, { links: 27 }),
    owed: 3,
    owedUntil: ROLLUP_TICK + HOUR,
  }),
);
/** Started 27; 24 reported (one failed), 2 never reported back; the run failed (our part). */
export const FAILED_RUNS = rollupRunsWith(
  rollupRun(FAILED_ROLLUP, {
    outcome: 'failed',
    error: 'dayHazards · TooManyDocumentsRead',
    counts: runCountsOf(FAILED_ROLLUP, { links: 27, unreported: 2 }),
    owed: 0,
  }),
);
export const R2_REFUSED_RUNS = rollupRunsWith(rollupRun(R2_REFUSED_ROLLUP));
export const CAPPED_RUNS = rollupRunsWith(rollupRun(CAPPED_ROLLUP));

/** The other four's runs, newest first. */
export function cronRunsOf(job: AnalyticsJob, cutOff = false): CronRunView[] {
  if (job === ANALYTICS_ROLLUP_JOB) return QUIET_RUNS;
  const tick = lastDue(job, NOW);
  const step = 'every' in SCHEDULES[job] ? HOUR : 'weekly' in SCHEDULES[job] ? 7 * DAY : DAY;
  const counts = (i: number): Record<string, number> =>
    job === 'sweep body summaries'
      ? { refreshed: 12 + i, batches: 1 }
      : job === 'sweep water-body coverage'
        ? { pages: 63, bodies: 24_953 - i * 4, metrics: 2 }
        : job === 'prune client signal events'
          ? { deleted: 140 + i, signInDays: 2, presence: 6, textLengths: 31 }
          : { deleted: 3 + i };
  const rows = Array.from({ length: 5 }, (_, i) =>
    cronRun(job, tick - i * step, {
      id: runId(job, tick - i * step),
      counts: counts(i),
      durationMs: job === 'sweep body summaries' ? 1_800 + i * 90 : null,
    }),
  );
  if (cutOff && job === 'prune client signal events' && rows[0] !== undefined) {
    rows[0] = {
      ...rows[0],
      outcome: 'killed',
      error: 'No word after page 3; closed when the next run began',
      counts: { deleted: 12_000, passes: 3 },
    };
  }
  return rows;
}

const line = (seq: number, loggedAt: number, kind: string, text: string): CronLogLineView => ({
  seq,
  loggedAt,
  kind,
  text,
  dropped: null,
});

/** A run's log, oldest first: a rollup's one line a part, kinds and counts only. */
export function analyticsLogOf(r: CronRunView): CronLogLineView[] {
  const t = r.startedAt;
  if (r.job !== ANALYTICS_ROLLUP_JOB) {
    return r.outcome === 'killed'
      ? [line(1, t, 'stage', 'prune · page 1'), line(2, t + 5_000, 'fail', r.error ?? 'cut off')]
      : [line(1, t, 'stage', 'prune'), line(2, t + 400, 'line', 'ok')];
  }
  const parts = r.counts?.links ?? 0;
  const lines = [line(1, t, 'stage', `rollup · ${parts} parts started`)];
  lines.push(
    line(
      2,
      t + 400,
      'line',
      `dayActivity ${YESTERDAY_KEY} · 2 metrics · fullest reports 14 of 10,000`,
    ),
  );
  lines.push(
    line(3, t + 510, 'line', `dayActivity ${TODAY_KEY} · 2 metrics · fullest reports 9 of 10,000`),
  );
  if ((r.counts?.unreported ?? 0) > 0) {
    lines.push(line(4, t + 6 * HOUR, 'warn', rollupUnreportedLine(r.counts?.unreported ?? 0)));
  }
  return lines;
}

// ── `catalog` ───────────────────────────────────────────────────────────────────────────────────

const RATES: ReadonlySet<MetricKey> = new Set([
  'bounty_weather_reopen_rate',
  'bounty_cap_hit_rate',
]);

/** A metric's newest row: written by its writer's last run (a counter a few days back). */
function rowOf(
  metric: MetricKey,
  rollupAt: number,
  stale: ReadonlySet<MetricKey>,
): MetricLatestRow {
  const writer = METRIC_HOME[metric].writer;
  if (writer === 'catalog') {
    return {
      metric,
      date: '2026-08-03',
      updatedAt: Date.UTC(2026, 7, 3, 21),
      digest: metricDigestOf({ scalar: 0 }),
    };
  }
  const at =
    writer === 'coverage'
      ? lastDue('sweep water-body coverage', NOW) + 40 * MIN
      : writer === 'clerk'
        ? Date.UTC(2026, 9, 14, 10, 25)
        : writer === 'counter'
          ? NOW - 2 * DAY - 3 * HOUR
          : stale.has(metric)
            ? rollupAt - 20 * HOUR
            : rollupAt + 2_000;
  return {
    metric,
    date: key(Math.floor(at / DAY) * DAY),
    updatedAt: at,
    // The two rates are stored as fractions (3 %), every other figure a count.
    digest: metricDigestOf({ scalar: RATES.has(metric) ? 0.03 : 3 }),
  };
}

/** `catalog`'s answer: every metric's newest row, the newest run's parts, the coverage figures. */
export function catalogOf(
  lastRollup: LastRollupRead,
  over: { stale?: readonly MetricKey[]; capped?: readonly MetricKey[] } = {},
): AnalyticsCatalogRead {
  const stale = new Set(over.stale ?? []);
  const capped = new Set(over.capped ?? []);
  return {
    metrics: METRIC_KEYS.map((m) => {
      const row = rowOf(m, ROLLUP_TICK, stale);
      return capped.has(m) && row.digest !== null
        ? { ...row, digest: { ...row.digest, capped: true } }
        : row;
    }),
    lastRollup,
    coverage: {
      date: key(Math.floor(lastDue('sweep water-body coverage', NOW) / DAY) * DAY),
      bodies: 24_953,
      states: 5,
    },
  };
}

export const QUIET_CATALOG = catalogOf(QUIET_ROLLUP);
export const WAITING_CATALOG = catalogOf(WAITING_ROLLUP);
export const FAILED_CATALOG = catalogOf(FAILED_ROLLUP);
export const R2_REFUSED_CATALOG = catalogOf(R2_REFUSED_ROLLUP);
/** Scans at their caps, two metrics stale and the text lengths written short. */
export const CAPPED_CATALOG = catalogOf(CAPPED_ROLLUP, {
  stale: ['season_reach', 'most_reported'],
  capped: ['text_lengths'],
});
/** Before the first recorded rollup. */
export const NO_ROLLUP_CATALOG = catalogOf(null);

/** The counts each cron reports (core's), for a test that every one has a word. */
export const EVERY_COUNT = [...new Set(Object.values(ANALYTICS_COUNTS).flatMap((c) => c.keys))];
