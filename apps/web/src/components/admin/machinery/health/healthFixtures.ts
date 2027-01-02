import {
  type CronSchedule,
  HEALTH_FAMILY_OF,
  healthCounts,
  healthTitleOf,
  healthVerdict,
} from '@skating/core';

import { at, NOW } from '../crons/cronFixtures';
import { EMPTY_RECORD, FILLED_RECORD, ledgerTotalsOf } from '../ledger/ledgerFixtures';
import type { LedgerTotalsView } from '../ledger/ledgerTypes';
import type {
  HealthCronView,
  HealthMetersView,
  HealthSummaryView,
  HealthWeekView,
  LaneTailView,
} from '../machineryTypes';
import type { MeterHistoryView } from '../weather/weatherModel';
import { readingOf } from './healthModel';

/**
 * **Health's fixtures** (stories and tests only), shaped exactly as `machineryHealth`'s reads answer,
 * on the cron pieces' pinned clock (`cronFixtures.NOW`, Wed 14 Oct 2026, 14:12:30 in New York).
 *
 * The four builders ({@link healthCron}, {@link healthSummaryFixture}, {@link healthWeekFixture},
 * {@link healthMetersFixture}) keep the seams' names, signatures and defaults — every cron with
 * nothing recorded yet, no bars, nothing metered — since the frame's stories and the summary's test
 * read them. The page's states are built on them: the board's busy day ({@link BUSY_SUMMARY}), all
 * on time ({@link OK_SUMMARY}), a capped count ({@link CAPPED_SUMMARY}), and their weeks and meters.
 */

export const HEALTH_NOW = NOW;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** The fixtures' UTC day (what `week` and `meters` are asked with). */
export const HEALTH_DAY = Math.floor(HEALTH_NOW / DAY) * DAY;

/** One cron as `summary` sends it; with no override, a cron with no tick recorded yet. */
export function healthCron(job: string, over: Partial<HealthCronView> = {}): HealthCronView {
  const family = HEALTH_FAMILY_OF[job];
  if (family === undefined) throw new Error(`healthFixtures: "${job}" has no family`);
  return {
    job,
    title: healthTitleOf(job),
    family,
    // The registry's finer label; Health draws the family, never this.
    pipeline: 'hygiene',
    schedule: { every: 6 * 3_600_000 },
    record: 'every',
    inputs: {},
    facts: { failStreak: 0, lastFailedAt: null, parked: 0, failing: 0 },
    capped: false,
    failingSince: null,
    lastRun: null,
    lastOkAt: null,
    lastError: null,
    openRun: null,
    verdict: healthVerdict('notRecorded'),
    ...over,
  };
}

/** Every cron, nothing recorded yet (core's family table's order), over `over`. */
export function healthSummaryFixture(over: Partial<HealthSummaryView> = {}): HealthSummaryView {
  return {
    answeredAt: HEALTH_NOW,
    crons: Object.keys(HEALTH_FAMILY_OF).map((job) => healthCron(job)),
    running: [],
    counts: { needsHand: 0, retrying: 0 },
    corpus: null,
    enrichment: null,
    ...over,
  };
}

/** Seven days before the first rollup: no bars, today quiet. */
export function healthWeekFixture(over: Partial<HealthWeekView> = {}): HealthWeekView {
  return {
    days: [],
    today: { day: HEALTH_DAY, red: 0, amber: 0, jobs: [], local: { failed: 0, stalled: 0 } },
    rolledUpThrough: null,
    ...over,
  };
}

/** Nothing metered: no ORS request today or before, no season counted. */
export function healthMetersFixture(over: Partial<HealthMetersView> = {}): HealthMetersView {
  return {
    ors: { today: 0, history: [] },
    fly: { season: null, machineMinutes: null },
    ...over,
  };
}

// ── The registry's schedules (`cronJobs.ts`), for the page's states ─────────────────────────────

const every = (ms: number): CronSchedule => ({ every: ms });
const daily = (hourUTC: number, minuteUTC: number): CronSchedule => ({
  daily: { hourUTC, minuteUTC },
});
const weekly = (dayOfWeek: number, hourUTC: number, minuteUTC: number): CronSchedule => ({
  weekly: { dayOfWeek, hourUTC, minuteUTC },
});

/** Every cron's schedule, and the three recorded sparsely. */
export const FIXTURE_SCHEDULE: Readonly<Record<string, CronSchedule>> = {
  'check lake cams': every(5 * MIN),
  'erase old youtube data': daily(10, 35),
  'erase old camera pictures': every(HOUR),
  'refresh hazard weather': every(HOUR),
  'reconcile weather cell registry': weekly(0, 5, 0),
  'append daily weather archive': daily(7, 0),
  'append daily bay weather archive': daily(7, 15),
  'repair weather archive gaps': daily(10, 0),
  'watch for the imagery season to open': daily(11, 30),
  'refresh nws alerts': every(15 * MIN),
  'poll for new satellite imagery': every(6 * HOUR),
  'pump live satellite imagery': every(3 * MIN),
  'rebuild the live imagery index': every(10 * MIN),
  'flush notification queue': every(MIN),
  'retry parked notifications': every(HOUR),
  'prompt unreported skates': every(HOUR),
  'invite watch skates': every(5 * MIN),
  'recompute hazard recurrence at the rollover': every(DAY),
  'demote inactive bodies at the rollover': every(DAY),
  'roll up operator metrics': every(6 * HOUR),
  'sweep body summaries': every(HOUR),
  'sweep water-body coverage': weekly(6, 5, 0),
  'prune bounty gate events': every(DAY),
  'prune client signal events': every(DAY),
  'finalize account deletions': every(HOUR),
  'sweep expired exports': every(HOUR),
  'prune person limits': every(HOUR),
  'prune photo picker sessions': every(HOUR),
  'prune oauth states': every(6 * HOUR),
  'prune weather cache': every(6 * HOUR),
  'prune forecast cache': every(6 * HOUR),
  'sweep orphan photos': every(DAY),
  'expire departed skaters photos': every(DAY),
  'purge last season notifications': every(DAY),
  'purge removed photos': every(DAY),
  'sweep photo files': every(DAY),
  'purge support email ledger': every(DAY),
  'sweep email images': every(DAY),
  'clear group archive': every(DAY),
  'clear old support conversations': every(DAY),
  'expire bounties': every(6 * HOUR),
  'expire access alerts': every(6 * HOUR),
  'erase withdrawn content': every(HOUR),
  'settle photos erasure let go of': every(HOUR),
  'retry parked erasure work': daily(9, 40),
  'prune terms readings': daily(10, 30),
  'purge due consent records': daily(10, 40),
  'drain the bodies library queue': every(MIN),
  'turn the bodies library season': every(HOUR),
  'repair bodies library drift': every(4 * MIN),
  'repair inbox items drift': every(HOUR),
  'repair corpus tasks drift': every(HOUR),
  'reset lapsed suspensions': every(15 * MIN),
  'retry parked suspension resets': daily(9, 50),
  'repair people rows drift': every(10 * MIN),
  'reconcile clerk ban locks': daily(10, 20),
  'refresh sign-in methods': daily(10, 25),
  'compute body geometry facts': every(5 * MIN),
  'retry parked body geometry': every(DAY),
  'repair body geometry drift': every(30 * MIN),
  'find bodies missing geometry': weekly(3, 5, 0),
  'retry parked recurring work': daily(9, 50),
  'prune cron records': daily(10, 50),
};

/** The three crons recorded sparsely (one quiet tick an hour). */
export const FIXTURE_SPARSE: ReadonlySet<string> = new Set([
  'flush notification queue',
  'drain the bodies library queue',
  'repair bodies library drift',
]);

/** The schedule's last due time at or before `now` (an interval's: two-fifths of a period ago). */
function lastDue(schedule: CronSchedule, now: number, sparse: boolean): number {
  if ('every' in schedule)
    return now - Math.round(Math.min(sparse ? 20 * MIN : schedule.every * 0.4, DAY));
  const d = new Date(now);
  if ('sixHourly' in schedule) {
    const { hourUTC, minuteUTC } = schedule.sixHourly;
    let due = Date.UTC(
      d.getUTCFullYear(),
      d.getUTCMonth(),
      d.getUTCDate(),
      (hourUTC % 6) + 18,
      minuteUTC,
    );
    while (due > now) due -= 6 * HOUR;
    return due;
  }
  const fixed = 'daily' in schedule ? schedule.daily : schedule.weekly;
  let due = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    fixed.hourUTC,
    fixed.minuteUTC,
  );
  if (due > now) due -= DAY;
  if ('weekly' in schedule) {
    while (new Date(due).getUTCDay() !== schedule.weekly.dayOfWeek) due -= DAY;
  }
  return due;
}

/** A cron on time at `now`: its schedule, its last tick when due, nothing failing. */
export function onTimeCron(job: string, over: Partial<HealthCronView> = {}, now = HEALTH_NOW) {
  const schedule = FIXTURE_SCHEDULE[job] ?? every(6 * HOUR);
  const sparse = FIXTURE_SPARSE.has(job);
  const tick = lastDue(schedule, now, sparse);
  return settled(
    healthCron(job, {
      schedule,
      record: sparse ? 'sparse' : 'every',
      inputs: { lastTickAt: tick, lastOutcome: 'ok', ...(sparse && { quietFloorMs: HOUR }) },
      lastOkAt: tick,
      ...over,
    }),
    now,
  );
}

/** A cron with its `verdict` as the server reads it at `now` (core's rule, the page's reading). */
export function settled(cron: HealthCronView, now = HEALTH_NOW): HealthCronView {
  return { ...cron, verdict: readingOf(cron, now).verdict };
}

/** A summary over `crons` (each settled), its counts core's over their verdicts. */
export function summaryOf(
  crons: readonly HealthCronView[],
  over: Partial<HealthSummaryView> = {},
): HealthSummaryView {
  const settledCrons = crons.map((c) => settled(c));
  return {
    answeredAt: HEALTH_NOW,
    crons: settledCrons,
    running: settledCrons
      .filter((c) => c.verdict.word === 'running' && c.inputs.runningSince !== undefined)
      .map((c) => ({ job: c.job, since: c.inputs.runningSince as number })),
    counts: healthCounts(settledCrons.map((c) => c.verdict)),
    corpus: null,
    enrichment: null,
    ...over,
  };
}

const ALL = Object.keys(HEALTH_FAMILY_OF);

// ── All on time ────────────────────────────────────────────────────────────────────────────────

/** Every cron on time; the newest corpus run finished two hours ago, an enrichment run Saturday. */
export const OK_SUMMARY: HealthSummaryView = summaryOf(
  ALL.map((job) => onTimeCron(job)),
  {
    corpus: {
      runId: 'run_corpus_ok' as never,
      label: 'a07a-20261012',
      verdict: healthVerdict('ok'),
      at: at(12, 6),
    },
    enrichment: {
      runId: 'run_depth_ok' as never,
      label: 'Depth load',
      verdict: healthVerdict('ok'),
      at: at(22, 14, 0, 4),
    },
  },
);

/** The frame's lanes, quiet: the corpus run finished, an enrichment run last Saturday. */
export const OK_LANES: { corpus: LaneTailView; enrichment: LaneTailView } = {
  corpus: { state: 'ok', at: at(12, 6) },
  enrichment: { state: 'ok', at: at(22, 14, 0, 4) },
};

// ── The board's busy day ───────────────────────────────────────────────────────────────────────

/**
 * The board's day, in this design's words: the corpus load stalled and an enrichment run failed on
 * the laptop; *Sweep orphan photos* failed three times running (red); the notification flush holding
 * two parked notifications (red, *Run now* retries them); the filter append late, NWS failing once
 * (*retrying*) and the forecast cache prune recovered (*retried*), amber; the pump running.
 */
export const BUSY_CRONS: readonly HealthCronView[] = ALL.map((job) => {
  switch (job) {
    case 'sweep orphan photos':
      return onTimeCron(job, {
        inputs: { lastTickAt: at(4, 12), lastOutcome: 'failed' },
        facts: { failStreak: 3, lastFailedAt: at(4, 12), parked: 0, failing: 2 },
        lastOkAt: at(4, 12, 0, 3),
        lastError: 'Storage timed out',
      });
    case 'flush notification queue':
      return onTimeCron(job, {
        facts: { failStreak: 0, lastFailedAt: at(9, 2), parked: 2, failing: 0 },
      });
    case 'append daily weather archive':
      return onTimeCron(job, {
        inputs: { lastTickAt: Date.UTC(2026, 9, 13, 7, 0), lastOutcome: 'worked' },
        lastOkAt: Date.UTC(2026, 9, 13, 7, 0),
      });
    case 'refresh nws alerts':
      return onTimeCron(job, {
        inputs: { lastTickAt: at(14, 1), lastOutcome: 'failed' },
        facts: { failStreak: 1, lastFailedAt: at(14, 1), parked: 0, failing: 0 },
        lastOkAt: at(13, 46),
        lastError: 'The NWS had a server error (503)',
      });
    case 'prune forecast cache':
      return onTimeCron(job, {
        inputs: { lastTickAt: at(12, 6), lastOutcome: 'worked' },
        facts: { failStreak: 0, lastFailedAt: at(11, 58), parked: 0, failing: 0 },
        lastOkAt: at(12, 6),
      });
    case 'pump live satellite imagery':
      return onTimeCron(job, {
        inputs: {
          lastTickAt: at(14, 9),
          lastOutcome: 'worked',
          runningSince: at(14, 12),
          runningTrigger: 'cron',
        },
      });
    default:
      return onTimeCron(job);
  }
});

/**
 * The board's three by-hand passes, owed after the newest campaign finished: a prune tried dry on
 * 10 Aug, a standing seed that failed on 17 Sep, and the retire never run.
 */
export const BUSY_OWED: NonNullable<HealthSummaryView['owed']> = {
  runId: 'run_campaign_a07a' as never,
  passes: [
    { pass: 'prune-floor', required: false, at: Date.UTC(2026, 7, 10, 18, 4) },
    { pass: 'seed-standing', required: false, at: Date.UTC(2026, 8, 17, 15, 30) },
    { pass: 'retire-absorbed', required: false, at: null },
  ],
};

export const BUSY_SUMMARY: HealthSummaryView = summaryOf(BUSY_CRONS, {
  owed: BUSY_OWED,
  corpus: {
    runId: 'run_corpus_a07a' as never,
    label: 'a07a-20261012',
    verdict: healthVerdict('stalled'),
    at: at(13, 31),
  },
  enrichment: {
    runId: 'run_depth_sat' as never,
    label: 'Depth load',
    verdict: healthVerdict('failed'),
    at: at(22, 14, 0, 4),
  },
});

/** The frame's lanes on the busy day: the corpus load stalled, an enrichment run failed Saturday. */
export const BUSY_LANES: { corpus: LaneTailView; enrichment: LaneTailView } = {
  corpus: { state: 'stalled', at: at(13, 31) },
  enrichment: { state: 'failed', at: at(22, 14, 0, 4) },
};

const dayJob = (
  job: string,
  over: Partial<HealthWeekView['today']['jobs'][number]> = {},
): HealthWeekView['today']['jobs'][number] => ({
  job,
  tone: 'amber',
  failed: 0,
  killed: 0,
  recovered: 0,
  lateSpells: 0,
  stalledSpells: 0,
  ...over,
});

/** A rolled-up day, its counts as `week` sums them (red: failures that stayed, kills, stalls). */
function rolled(
  daysAgo: number,
  jobs: HealthWeekView['today']['jobs'],
  local = { failed: 0, stalled: 0 },
) {
  const red = jobs.filter((j) => j.tone === 'red').length + local.failed + local.stalled;
  return {
    day: HEALTH_DAY - daysAgo * DAY,
    red,
    amber: jobs.length - jobs.filter((j) => j.tone === 'red').length,
    jobs,
    local,
  };
}

/**
 * The board's week: Thu one late spell, Fri two, Sat an enrichment failure and a late append, Sun
 * quiet, Mon one recovered failure; Wed (the oldest) before the rollup began — no record.
 */
export const BUSY_WEEK: HealthWeekView = healthWeekFixture({
  days: [
    rolled(5, [dayJob('repair weather archive gaps', { lateSpells: 1 })]),
    rolled(4, [
      dayJob('append daily weather archive', { lateSpells: 1 }),
      dayJob('refresh nws alerts', { failed: 1, recovered: 1 }),
    ]),
    rolled(3, [dayJob('repair weather archive gaps', { lateSpells: 1 })], {
      failed: 1,
      stalled: 0,
    }),
    rolled(2, []),
    rolled(1, [dayJob('prune forecast cache', { failed: 2, recovered: 2 })]),
  ],
  today: {
    day: HEALTH_DAY,
    red: 1,
    amber: 0,
    jobs: [dayJob('sweep orphan photos', { tone: 'red', failed: 1 })],
    local: { failed: 0, stalled: 0 },
  },
  rolledUpThrough: HEALTH_DAY - DAY,
});

/** A quiet week, every day rolled up. */
export const OK_WEEK: HealthWeekView = healthWeekFixture({
  days: [6, 5, 4, 3, 2, 1].map((d) => rolled(d, [])),
  rolledUpThrough: HEALTH_DAY - DAY,
});

/** ORS: 14 drive-time requests today; Fly: the season's cutters. */
export const BUSY_METERS: HealthMetersView = healthMetersFixture({
  ors: {
    today: 14,
    history: [9, 22, 31, 12, 4, 0, 18].map((calls, i) => ({
      day: HEALTH_DAY - (i + 1) * DAY,
      calls,
    })),
  },
  fly: { season: '2026-27', machineMinutes: 38 },
});

/** Open-Meteo today (Weather's meter), weighted calls. */
export const OPEN_METEO_TODAY = 1_940;
export const OPEN_METEO_HISTORY: MeterHistoryView = {
  yesterday: 4_410,
  peak7: 7_400,
  days: [],
};

// ── A capped count ─────────────────────────────────────────────────────────────────────────────

/** The geometry facts holding more parked work than the summary counts: *20+ parked*. */
export const CAPPED_SUMMARY: HealthSummaryView = summaryOf(
  ALL.map((job) =>
    job === 'compute body geometry facts'
      ? onTimeCron(job, {
          facts: { failStreak: 0, lastFailedAt: at(6, 40), parked: 20, failing: 3 },
          capped: true,
        })
      : onTimeCron(job),
  ),
);

// ── Nothing recorded yet, with the registry's schedules ────────────────────────────────────────

/** Every cron by its schedule, none ticked yet (a fresh deployment). */
export const NOTHING_SUMMARY: HealthSummaryView = summaryOf(
  ALL.map((job) =>
    healthCron(job, {
      schedule: FIXTURE_SCHEDULE[job] ?? every(6 * HOUR),
      record: FIXTURE_SPARSE.has(job) ? 'sparse' : 'every',
    }),
  ),
);

// ── A cron never ticked since recording began, past its first due time (Ma157) ─────────────────

/**
 * Every cron on time but the coverage sweep: never ticked, recording began for it ten days ago, so
 * its first Saturday 05:00 since has passed — *late*, said as never having run, never a last tick.
 */
export const SWEEP_UNRUN_SUMMARY: HealthSummaryView = {
  ...OK_SUMMARY,
  ...(() => {
    const crons = OK_SUMMARY.crons.map((c) =>
      c.job === 'sweep water-body coverage'
        ? settled(
            healthCron(c.job, {
              schedule: c.schedule,
              inputs: { watchedSince: OK_SUMMARY.answeredAt - 10 * DAY },
            }),
          )
        : c,
    );
    return { crons, counts: healthCounts(crons.map((c) => c.verdict)) };
  })(),
};

/**
 * The jobs the registry marks production-only (B07 §2.3): the weather archive, imagery, the
 * corpus's upkeep and the standing pass. A fixture's copy; `sharedJobs.test.ts` pins the real list.
 */
export const PRODUCTION_ONLY = [
  'sweep water-body coverage',
  'reconcile weather cell registry',
  'append daily weather archive',
  'append daily bay weather archive',
  'repair weather archive gaps',
  'demote inactive bodies at the rollover',
  'watch for the imagery season to open',
  'poll for new satellite imagery',
  'pump live satellite imagery',
  'rebuild the live imagery index',
  'repair bodies library drift',
  'repair corpus tasks drift',
  'compute body geometry facts',
  'retry parked body geometry',
  'repair body geometry drift',
  'find bodies missing geometry',
] as const;

/**
 * **Dev after the cutover** (B07 §2.3): every cron on time but the production-only ones, which this
 * deployment no longer runs — the server sends only their mark, so they read *not run here*, never
 * late, failed or stalled, whatever their old heartbeats hold; and the head says who writes.
 */
export const NOT_HERE_SUMMARY: HealthSummaryView = {
  ...OK_SUMMARY,
  sharedData: 'elsewhere',
  ...(() => {
    const crons = OK_SUMMARY.crons.map((c) =>
      (PRODUCTION_ONLY as readonly string[]).includes(c.job)
        ? settled(healthCron(c.job, { schedule: c.schedule, inputs: { notRunHere: true } }))
        : c,
    );
    return { crons, counts: healthCounts(crons.map((c) => c.verdict)) };
  })(),
};

/**
 * **A deployment that states no tier** (B07 §2.3): `DEPLOYMENT_TIER` missing, misspelled or
 * contradicted. Its production-only jobs read *not run here* as on dev after the cutover, but the
 * head's note is red: nothing writes the shared data until someone sets it.
 */
export const NO_TIER_SUMMARY: HealthSummaryView = {
  ...NOT_HERE_SUMMARY,
  sharedData: 'noTier',
  // The server counts the missing tier as one item needing a hand.
  counts: healthCounts([...NOT_HERE_SUMMARY.crons.map((c) => c.verdict), healthVerdict('noTier')]),
};

// ── The Cost ledger's totals, as the frame hands them to Health (B01-8f-2) ─────────────────────

/** Typed limits and no price: the meters drawn against their limits, no dollar anywhere. */
export const LEDGER_LIMITS_ONLY: LedgerTotalsView = ledgerTotalsOf({
  ...EMPTY_RECORD,
  rates: FILLED_RECORD.rates.filter((r) => r.kind === 'limit'),
});
/** Prices and invoices, and no limit typed: dollars, and every meter's count alone. */
export const LEDGER_PRICES_ONLY: LedgerTotalsView = ledgerTotalsOf({
  ...FILLED_RECORD,
  rates: FILLED_RECORD.rates.filter((r) => r.kind === 'price'),
});
