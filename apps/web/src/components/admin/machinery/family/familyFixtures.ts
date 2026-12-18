import type { Id } from '@skating/convex/dataModel';
import {
  type CronSchedule,
  cronNextDueAt,
  cronSchedulePeriodMs,
  FAMILY_TOTAL_DAYS,
  type FamilyDayWork,
  RETENTION_COUNTS,
  RETENTION_DAILY_TIMES,
  RETENTION_GROUPS,
  RETENTION_SIX_HOURLY_TIMES,
  type RetentionJob,
} from '@skating/core';
import { cronRun, NOW, ZONE } from '../crons/cronFixtures';
import type { CronLogLineView, CronRunView } from '../crons/cronViews';
import { healthCron, settled, summaryOf } from '../health/healthFixtures';
import type { HealthCronView, HealthSummaryView } from '../machineryTypes';
import { humanize } from '../runs/runFormat';
import type { FamilyDaysRead, FamilyPageSpec, FamilyTodayRead } from './familyModel';

/**
 * **The scaffold's fixtures** (stories and tests only) on the cron pieces' pinned clock (Wed 14 Oct
 * 2026, 14:12:30 in New York). A stand-in family on Retention's thirteen crons and three groups —
 * the scaffold's words, never Retention's page (W-B's) — with a red, an amber, a quiet, a never-ran
 * and many ok crons; its days rolled up for the last 30, today live.
 */

export { NOW, ZONE };

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** The fixtures' UTC day. */
export const DAY_MS = Math.floor(NOW / DAY) * DAY;

const every = (ms: number): CronSchedule => ({ every: ms });
const daily = (job: keyof typeof RETENTION_DAILY_TIMES): CronSchedule => ({
  daily: { ...RETENTION_DAILY_TIMES[job] },
});
const sixHourly = (job: keyof typeof RETENTION_SIX_HOURLY_TIMES): CronSchedule => ({
  sixHourly: { ...RETENTION_SIX_HOURLY_TIMES[job] },
});

/** The registry's schedules (core's fixed times; the three hourly crons are intervals). */
export const SCHEDULES: Readonly<Record<RetentionJob, CronSchedule>> = {
  'finalize account deletions': every(HOUR),
  'sweep expired exports': every(HOUR),
  'prune person limits': every(HOUR),
  'prune photo picker sessions': every(HOUR),
  'prune oauth states': sixHourly('prune oauth states'),
  'prune weather cache': sixHourly('prune weather cache'),
  'prune forecast cache': sixHourly('prune forecast cache'),
  'sweep orphan photos': daily('sweep orphan photos'),
  'expire departed skaters photos': daily('expire departed skaters photos'),
  'purge last season notifications': daily('purge last season notifications'),
  'purge removed photos': daily('purge removed photos'),
  'sweep photo files': daily('sweep photo files'),
  'purge support email ledger': daily('purge support email ledger'),
  'sweep email images': daily('sweep email images'),
  'clear group archive': daily('clear group archive'),
  'clear old support conversations': daily('clear old support conversations'),
  'expire bounties': sixHourly('expire bounties'),
  'expire access alerts': sixHourly('expire access alerts'),
};

/** The count each row's bars draw: its spec's first change. */
export const barKeyOf = (job: RetentionJob) => RETENTION_COUNTS[job].changed[0] ?? 'deleted';

/** A fixed-time cron's last due at or before `now` (core's rule); an interval's two-fifths of a period ago. */
function lastDue(schedule: CronSchedule, now: number): number {
  if ('every' in schedule) return now - Math.round(schedule.every * 0.4);
  // The first due time after `now`, a period back: the last one at or before it.
  return (cronNextDueAt(schedule, now) ?? now) - cronSchedulePeriodMs(schedule);
}

/** A cron on time: its last tick when due, a run at that tick (it changed something). */
export function okCron(job: RetentionJob, over: Partial<HealthCronView> = {}): HealthCronView {
  const schedule = SCHEDULES[job];
  const tick = lastDue(schedule, NOW);
  return settled(
    healthCron(job, {
      schedule,
      inputs: { lastTickAt: tick, lastOutcome: 'ok' },
      lastOkAt: tick,
      lastRun: { startedAt: tick, outcome: 'ok' },
      ...over,
    }),
    NOW,
  );
}

const ORPHAN_TICK = lastDue(SCHEDULES['sweep orphan photos'], NOW);
const FORECAST_TICK = lastDue(SCHEDULES['prune forecast cache'], NOW);
/** When the purge's oldest failing photo first failed: Sun 11 Oct. */
export const FAILING_SINCE = DAY_MS - 3 * DAY + 6 * HOUR + 20 * MIN;

/**
 * The family's crons, the board's busy day: *Sweep orphan photos* failed three days running (red);
 * *Prune forecast cache* failed once (amber, retrying); *Purge removed photos* holds two photos its
 * own walk retries (amber however old, *2 failing since Sun 11*); *Sweep photo files* not recorded
 * yet (quiet); *Purge last season notifications* ticks but has never changed anything (no runs);
 * the rest on time.
 */
export const FAMILY_CRONS: readonly HealthCronView[] = [
  okCron('finalize account deletions'),
  okCron('sweep expired exports'),
  okCron('prune person limits'),
  okCron('prune photo picker sessions'),
  okCron('prune oauth states'),
  okCron('prune weather cache'),
  okCron('prune forecast cache', {
    inputs: { lastTickAt: FORECAST_TICK, lastOutcome: 'failed' },
    lastOkAt: FORECAST_TICK - 6 * HOUR,
    lastRun: null,
    lastError: 'Too many reads in a single function execution',
    facts: { failStreak: 1, lastFailedAt: FORECAST_TICK, parked: 0, failing: 0 },
  }),
  okCron('sweep orphan photos', {
    inputs: { lastTickAt: ORPHAN_TICK, lastOutcome: 'failed' },
    lastOkAt: ORPHAN_TICK - 3 * DAY,
    lastRun: null,
    lastError: 'storage.delete timed out after 30 s',
    facts: { failStreak: 3, lastFailedAt: ORPHAN_TICK, parked: 0, failing: 0 },
  }),
  okCron('expire departed skaters photos'),
  okCron('purge last season notifications', { lastRun: null }),
  {
    ...okCron('purge removed photos', {
      facts: { failStreak: 0, lastFailedAt: null, parked: 0, failing: 2 },
    }),
    // The widen the scaffold reads where the summary carries it (a seam request).
    failingSince: FAILING_SINCE,
  } as HealthCronView,
  settled(
    healthCron('sweep photo files', {
      schedule: SCHEDULES['sweep photo files'],
      inputs: { watchedSince: NOW - 2 * HOUR },
    }),
    NOW,
  ),
  okCron('purge support email ledger'),
  okCron('sweep email images'),
  okCron('clear group archive', { lastRun: null }),
  okCron('clear old support conversations', { lastRun: null }),
  okCron('expire bounties'),
  okCron('expire access alerts'),
];

/** The console's summary over the family's crons (and nothing else of the 57). */
export const FAMILY_SUMMARY: HealthSummaryView = summaryOf(FAMILY_CRONS);
/** Every cron on time. */
export const ALL_OK_SUMMARY: HealthSummaryView = summaryOf(
  (Object.keys(SCHEDULES) as RetentionJob[]).map((j) => okCron(j)),
);

/** The crons whose work comes at the July switchover: no day's work, no runs on the board's clock. */
const JULY_WORK: readonly RetentionJob[] = [
  'purge last season notifications',
  'clear group archive',
  'clear old support conversations',
];

/** A day's work for every cron: a small, steady count of its bar key, more on a few days. */
function workOf(dayIndex: number): FamilyDayWork[] {
  return (Object.keys(SCHEDULES) as RetentionJob[]).flatMap((job, j) => {
    if (JULY_WORK.includes(job)) return [];
    if (job === 'sweep photo files') return [];
    const n = (dayIndex * 7 + j * 3) % 5;
    return [
      {
        job,
        worked: n === 0 ? 0 : 1,
        runs: n === 0 ? 0 : 1,
        counts: { [barKeyOf(job)]: n },
        capped: false,
      },
    ];
  });
}

/**
 * The last 30 days' rollup: the 29 days before today (`missing` days absent, as a rollup that stopped
 * short leaves them), with trouble on the orphan sweep (red, its last three days) and the forecast
 * cache (amber, three days ago).
 */
export function familyDays(missing: readonly number[] = []): FamilyDaysRead {
  const days: FamilyDaysRead['days'] = [];
  for (let i = FAMILY_TOTAL_DAYS - 1; i >= 1; i--) {
    if (missing.includes(i)) continue;
    const day = DAY_MS - i * DAY;
    const trouble: FamilyDaysRead['days'][number]['trouble'] = [];
    if (i <= 2) {
      trouble.push({
        job: 'sweep orphan photos',
        failed: 1,
        killed: 0,
        recovered: 0,
        lateSpells: 0,
        stalledSpells: 0,
      });
    }
    if (i === 3) {
      trouble.push({
        job: 'prune forecast cache',
        failed: 1,
        killed: 0,
        recovered: 1,
        lateSpells: 0,
        stalledSpells: 0,
      });
    }
    days.push({ day, work: workOf(i), trouble });
  }
  return { family: 'retention', days, rolledUpThrough: DAY_MS - DAY };
}

/** Today so far. */
export function familyToday(): FamilyTodayRead {
  return { family: 'retention', today: { day: DAY_MS, work: workOf(0) } };
}

export const FAMILY_DAYS = familyDays();
/** A rollup that missed two days: every total is a floor (*at least N*). */
export const FLOOR_DAYS = familyDays([5, 6]);
/**
 * Days rolled up before the rollup kept work (`recorded: false`): yesterday and the day before, as on
 * the first days after the deploy that began keeping it. Their trouble stays; their work is unknown.
 */
export const UNRECORDED_DAYS: FamilyDaysRead = {
  ...FAMILY_DAYS,
  days: FAMILY_DAYS.days.map((d) =>
    d.day >= DAY_MS - 2 * DAY ? { ...d, work: [], recorded: false } : d,
  ),
};
export const FAMILY_TODAY = familyToday();

/** What each Retention cron's runs table draws, in the stand-in's words: its changes, and passes. */
const columnsOf = (job: RetentionJob) =>
  RETENTION_COUNTS[job].keys
    .filter((key) => RETENTION_COUNTS[job].changed.includes(key) || key === 'passes')
    .map((key) => ({ key, label: humanize(key) }));

/**
 * **The stand-in family's spec**: Retention's crons and groups in the scaffold's own plain words, every
 * cron schedule-only. A section and a band prove the spec's slots; the real ones are W-B's.
 */
export const FIXTURE_SPEC: FamilyPageSpec<RetentionJob> = {
  family: 'retention',
  title: 'Retention',
  kicker: (n) => `${n} crons · on Convex`,
  listTitle: 'Sweeps',
  barLabel: 'Removed',
  groups: RETENTION_GROUPS.map((g) => ({
    ...g,
    title:
      g.id === 'erasesUser'
        ? 'Erases a user'
        : g.id === 'deletesForGood'
          ? 'Deletes for good'
          : 'Marks expired, keeps the row',
  })),
  subLineOf: (job, at) => {
    const n = at.week.counts[barKeyOf(job)] ?? 0;
    return n === 0 ? 'none this week' : `${n.toLocaleString('en-US')} this week`;
  },
  barCountOf: barKeyOf,
  runColumnsOf: columnsOf,
  actionOf: () => ({
    kind: 'scheduleOnly',
    reason: 'It deletes for good, so it only runs on its schedule — never more than a day away.',
  }),
};

/** A run for a story's runs table. */
export function familyRun(
  job: RetentionJob,
  startedAt: number,
  over: Partial<CronRunView> = {},
): CronRunView {
  return cronRun(job, startedAt, {
    id: `${job.replaceAll(' ', '-')}-${startedAt}` as Id<'cronRuns'>,
    ...over,
  });
}

/** Each cron's runs, newest first: one a day, a chained one with passes, the failures. */
export function familyRunsFor(job: RetentionJob): CronRunView[] {
  if (JULY_WORK.includes(job)) return [];
  if (job === 'sweep photo files') return [];
  const key = barKeyOf(job);
  const tick = lastDue(SCHEDULES[job], NOW);
  const step = 'every' in SCHEDULES[job] ? (SCHEDULES[job] as { every: number }).every : DAY;
  const failedRow =
    job === 'sweep orphan photos'
      ? [
          familyRun(job, tick, {
            outcome: 'failed',
            error: 'storage.delete timed out after 30 s',
            durationMs: 94_000,
            counts: { examined: 2, [key]: 0 },
          }),
        ]
      : [];
  const ok = Array.from({ length: 5 }, (_, i) =>
    familyRun(job, tick - (i + failedRow.length) * step, {
      counts:
        i === 1 && job === 'prune weather cache'
          ? { [key]: 1_200, passes: 3 }
          : { [key]: (i % 3) + 1 },
      durationMs: 400 + i * 100,
    }),
  );
  return [...failedRow, ...ok];
}

const line = (seq: number, loggedAt: number, kind: string, text: string): CronLogLineView => ({
  seq,
  loggedAt,
  kind,
  text,
  dropped: null,
});

/** A run's log lines, oldest first. */
export function familyLogOf(run: CronRunView): CronLogLineView[] {
  const t = run.startedAt;
  if (run.outcome === 'failed') {
    return [
      line(1, t, 'stage', 'sweep · unattached before 14 Sep'),
      line(2, t + 1_000, 'line', 'find · 2 photos'),
      line(3, t + 94_000, 'fail', run.error ?? 'failed'),
    ];
  }
  return [line(1, t, 'stage', 'sweep'), line(2, t + 400, 'line', 'ok')];
}
