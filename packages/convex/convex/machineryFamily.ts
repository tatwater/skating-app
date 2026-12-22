/**
 * **A family page's reads** (B01-8g, D375, D376) — what the cron-family scaffold mounts beside the
 * console's one Health summary (which already carries every cron's state, schedule and last run):
 *
 * - **`days({ family, day })`** — the rolled-up days before `day` (core's `FAMILY_TOTAL_DAYS` − 1 of
 *   `cronDays`, one `by_day` range): each counted cron's `work` (worked ticks, runs, summed counts)
 *   and its trouble (`jobs`). Day-keyed, no clock: a `cronDays` row is written once a day, so this
 *   re-runs about once a day per open tab.
 * - **`today({ family, day })`** — the asked day live: each of the family's crons' run rows since its
 *   UTC midnight (`by_job_started`, at most {@link FAMILY_TODAY_RUNS} a cron), their counts summed
 *   under the cron's spec — or, for the four day-counted families (B01-8i), each cron's day counter
 *   row (`cronDayCounts`, one point read). Re-runs on each run row the family writes, so the web
 *   paces it (`usePacedRead`, ten minutes).
 *
 * Both `machinery.read` (admin). Neither reads a heartbeat (`machineryHealth.summary` has them) nor a
 * person: counts only. Both take a day, never a clock, so their answer is the same for every caller
 * that asks the same day.
 */

import type { CronCountSpec, FamilyDay, FamilyDayWork, HealthFamily } from '@skating/core';
import {
  ANALYTICS_COUNTS,
  changedSomething,
  FAMILY_TOTAL_DAYS,
  GEOMETRY_COUNTS,
  HEALTH_FAMILIES,
  healthFamilyJobs,
  LISTS_COUNTS,
  NOTIFICATIONS_COUNTS,
  PEOPLE_COUNTS,
  PRIVACY_COUNTS,
  RETENTION_COUNTS,
} from '@skating/core';
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { query } from './_generated/server';
import { requireCapability } from './lib/auth';
import {
  cronDayCountingSince,
  cronDayWorkOf,
  dayWhollyCounted,
  isDayCounted,
  isDayCountedFamily,
} from './lib/cronDayCounts';
import { literals } from './lib/validators';

/** Today's run rows a read sums per cron at most: an hourly cron's day and its slack. */
export const FAMILY_TODAY_RUNS = 48;

/**
 * **The crons whose counts a family page totals, and their specs** (D376): the day rollup keeps a
 * `cronDays.work` entry for exactly these (`cronRunJobs.ROLLUP_COUNTED` reads this table), and these
 * reads sum only their keys. Retention's thirteen (B01-8g-1); Notifications' two hourly crons
 * (B01-8g-2). **Not the flush**: it ticks every minute, so a busy day is hundreds of runs, past the
 * rollup's {@link FAMILY_TODAY_RUNS}-a-day read (every day would be `capped`, a floor); its totals are
 * the day counter's (`notificationDays`, every run's counts summed as they happen). Nor the
 * five-minute invitation sweep, for the same reason (B09 §5.1). Analytics' five
 * (B01-8h-1): the rollup's four runs a day, the body-summary sweep's hourly ones that refreshed a
 * card, the weekly coverage sweep and the two daily prunes — each well inside the day's read.
 */
export const FAMILY_COUNTED: Readonly<
  Partial<Record<HealthFamily, Readonly<Record<string, CronCountSpec>>>>
> = {
  retention: RETENTION_COUNTS,
  notifications: {
    'retry parked notifications': NOTIFICATIONS_COUNTS['retry parked notifications'],
    'prompt unreported skates': NOTIFICATIONS_COUNTS['prompt unreported skates'],
  },
  analytics: ANALYTICS_COUNTS,
  // B01-8i: the four last families, each cron's day kept by the day counter (`lib/cronDayCounts`).
  privacy: PRIVACY_COUNTS,
  lists: LISTS_COUNTS,
  people: PEOPLE_COUNTS,
  geometry: GEOMETRY_COUNTS,
};

/**
 * The families a rolled-up day counted before `cronDays.counted` was kept (B01-8i): a row without the
 * field holds these families' work and nothing of any other's.
 */
export const COUNTED_BEFORE_MARKER: ReadonlySet<HealthFamily> = new Set([
  'retention',
  'notifications',
  'analytics',
]);

/** One cron's trouble on a rolled-up day (as Health's bars count it), beside its work. */
export type FamilyDayTroubleView = {
  job: string;
  failed: number;
  killed: number;
  recovered: number;
  lateSpells: number;
  stalledSpells: number;
};

export type FamilyDaysView = {
  family: HealthFamily;
  /** The rolled-up days before the asked day, oldest first; a day the rollup hasn't written is absent. */
  days: (FamilyDay & { trouble: FamilyDayTroubleView[] })[];
  /** The newest day rolled up at all, or `null` before the first rollup. */
  rolledUpThrough: number | null;
};

export type FamilyTodayView = {
  family: HealthFamily;
  /** The asked day live (its UTC midnight), each counted cron that ran today. */
  today: FamilyDay;
};

const familyArg = literals(HEALTH_FAMILIES);

const DAY_MS = 86_400_000;
/** The UTC midnight of an instant (a day key the caller sent mid-day still names its day). */
const dayOf = (at: number): number => Math.floor(at / DAY_MS) * DAY_MS;

/**
 * **A rolled-up day, filtered to one family** (pure): its counted crons' `work` and the trouble
 * entries of every cron of the family (as Health's bars count them, without the spells' lengths). A
 * row from before `work` existed says so (`recorded: false`): its empty work is missing history, and
 * core's `familyTotalsOf` reads a total over it as a floor.
 */
export function familyDayOf(
  row: Pick<Doc<'cronDays'>, 'day' | 'jobs' | 'work' | 'counted'>,
  jobs: ReadonlySet<string>,
  family?: HealthFamily,
  countingSince: number | null = null,
): FamilyDaysView['days'][number] {
  // A family the day didn't count (its reports came later, B01-8i) has no history that day. A
  // day-counted family's day is checked against when counting began here too, so a row a build
  // marked before the rollup knew it (the deploy day, a catch-up) still reads as missing history.
  const counted =
    row.work !== undefined &&
    (family === undefined ||
      ((row.counted === undefined
        ? COUNTED_BEFORE_MARKER.has(family)
        : row.counted.includes(family)) &&
        (!isDayCountedFamily(family) || dayWhollyCounted(countingSince, row.day))));
  return {
    day: row.day,
    work: (row.work ?? []).filter((w) => jobs.has(w.job)),
    ...(counted ? {} : { recorded: false }),
    trouble: row.jobs
      .filter((j) => jobs.has(j.job))
      .map((j) => ({
        job: j.job,
        failed: j.failed,
        killed: j.killed,
        recovered: j.recovered,
        lateSpells: j.lateSpells,
        stalledSpells: j.stalledSpells,
      })),
  };
}

/**
 * **One counted cron's live day from its run rows** (pure): `runs` the rows summed (at most `cap`;
 * one more read says `capped`), `worked` the runs whose counts changed something (core's
 * `changedSomething`), `counts` summed under the spec's keys. `null` with no run.
 */
export function todayWorkOf(
  job: string,
  spec: CronCountSpec,
  rows: readonly { counts?: Readonly<Record<string, number>> }[],
  cap: number = FAMILY_TODAY_RUNS,
): FamilyDayWork | null {
  const summed = rows.slice(0, cap);
  if (summed.length === 0) return null;
  const counts: Record<string, number> = {};
  let worked = 0;
  for (const row of summed) {
    const own = row.counts ?? {};
    if (changedSomething(spec, own)) worked++;
    for (const key of spec.keys) {
      const n = own[key];
      if (typeof n === 'number' && Number.isFinite(n)) counts[key] = (counts[key] ?? 0) + n;
    }
  }
  return { job, worked, runs: summed.length, counts, capped: rows.length > cap };
}

export const days = query({
  args: { family: familyArg, day: v.number() },
  handler: async (ctx, args): Promise<FamilyDaysView> => {
    await requireCapability(ctx, 'machinery.read');
    const day = dayOf(args.day);
    const before = FAMILY_TOTAL_DAYS - 1;
    const rows = await ctx.db
      .query('cronDays')
      .withIndex('by_day', (q) => q.gte('day', day - before * DAY_MS).lt('day', day))
      .take(before);
    const newest = await ctx.db.query('cronDays').withIndex('by_day').order('desc').first();
    const jobs = new Set(healthFamilyJobs(args.family));
    const since = isDayCountedFamily(args.family) ? await cronDayCountingSince(ctx) : null;
    return {
      family: args.family,
      days: rows.map((row) => familyDayOf(row, jobs, args.family, since)),
      rolledUpThrough: newest?.day ?? null,
    };
  },
});

export const today = query({
  args: { family: familyArg, day: v.number() },
  handler: async (ctx, args): Promise<FamilyTodayView> => {
    await requireCapability(ctx, 'machinery.read');
    const day = dayOf(args.day);
    const work: FamilyDayWork[] = [];
    for (const [job, spec] of Object.entries(FAMILY_COUNTED[args.family] ?? {})) {
      // A day-counted cron (B01-8i): its counter's row, one point read, every run counted.
      if (isDayCounted(job)) {
        const row = await ctx.db
          .query('cronDayCounts')
          .withIndex('by_job_day', (q) => q.eq('job', job).eq('day', day))
          .first();
        if (row !== null) work.push(cronDayWorkOf(row));
        continue;
      }
      const rows = await ctx.db
        .query('cronRuns')
        .withIndex('by_job_started', (q) =>
          q
            .eq('job', job)
            .gte('startedAt', day)
            .lt('startedAt', day + DAY_MS),
        )
        .take(FAMILY_TODAY_RUNS + 1);
      const done = todayWorkOf(job, spec, rows);
      if (done !== null) work.push(done);
    }
    // The day counting began on holds only part of its runs: a floor, as a rolled-up day reads.
    const partial =
      isDayCountedFamily(args.family) && !dayWhollyCounted(await cronDayCountingSince(ctx), day);
    return { family: args.family, today: { day, work, ...(partial && { recorded: false }) } };
  },
});
