/**
 * **The cron day counter's one writer** (B01-8i): `cronDayCounts`, one row per UTC day and cron, for
 * the crons of core's `DAY_COUNTED_FAMILIES` (Privacy, Lists, People, Geometry). Their drains and
 * drift repairs tick every one to five minutes, so a busy day holds more run rows than the rollup's
 * run-row read sums (`cronRunJobs.ROLLUP_RUNS_PER_JOB`); here every run's counts are added as the
 * recorder writes it, and the rollup and `machineryFamily.today` read one small row instead.
 *
 * **Only a run's counts come here**, and on the tick's day (`tickAt`'s UTC midnight), so a day's
 * counts equal the sums of its runs' — the property the server's tests hold:
 *
 * - the recorder (`cronRuns.recordTick`) adds a run row it inserted: `runs` + 1, `worked` + 1 when the
 *   run's counts changed something (core's `changedSomething`), its counts;
 * - a continuation (`cronRuns.addToTickRun`) adds what it summed into its tick's run: its counts, and
 *   `worked` + 1 when the run's counts changed something only after it; a run it opened (its tick
 *   wrote none) is a run too.
 *
 * Keyed by cron, so a cron's tick contends only with its own continuations. One index range
 * (`by_job_day`, two `eq`s) and one write a call; nothing for a cron outside the four families.
 */

import { changedSomething, DAY_COUNTED_FAMILIES, DAY_COUNTED_SPECS } from '@skating/core';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

const DAY_MS = 86_400_000;
/** How long a row is kept: as long as the rollup's own rows (`cronDays`, 35 days). */
export const CRON_DAY_COUNT_KEEP_DAYS = 35;

/** The UTC midnight of `at`: a row's key. */
export function cronDayOf(at: number): number {
  return Math.floor(at / DAY_MS) * DAY_MS;
}

/** Whether a cron's runs are day-counted (a cron of the four families). */
export function isDayCounted(job: string): boolean {
  return Object.hasOwn(DAY_COUNTED_SPECS, job);
}

/** `counts` kept to the cron's spec keys, whole and finite, zeros dropped (pure). */
export function dayCountsOf(
  job: string,
  counts: Readonly<Record<string, number>> | undefined,
): Record<string, number> {
  const spec = DAY_COUNTED_SPECS[job];
  const kept: Record<string, number> = {};
  if (spec === undefined || counts === undefined) return kept;
  for (const key of spec.keys) {
    const n = counts[key];
    if (typeof n !== 'number' || !Number.isFinite(n) || n === 0) continue;
    kept[key] = n;
  }
  return kept;
}

/** Whether a run's counts changed something by its cron's spec (pure; false for an unknown cron). */
export function runChanged(job: string, counts: Readonly<Record<string, number>> | undefined) {
  const spec = DAY_COUNTED_SPECS[job];
  return spec !== undefined && changedSomething(spec, counts ?? {});
}

/** What one call adds to a day: its counts, and whether it is a new run and a newly worked one. */
export type CronDayAddition = {
  counts: Readonly<Record<string, number>> | undefined;
  /** A run row was written (the recorder's insert, or a continuation that opened its tick's run). */
  run: boolean;
  /** The run's counts changed something only now (a new run that did, or an addition that made it). */
  worked: boolean;
};

/**
 * Add a run's (or a continuation's) counts to its tick's day, on the cron's row. Does nothing for a
 * cron outside the four families, or when there is nothing to add. Returns whether it wrote.
 */
export async function addToCronDay(
  ctx: MutationCtx,
  job: string,
  tickAt: number,
  add: CronDayAddition,
): Promise<boolean> {
  if (!isDayCounted(job)) return false;
  const counts = dayCountsOf(job, add.counts);
  if (!add.run && !add.worked && Object.keys(counts).length === 0) return false;
  const day = cronDayOf(tickAt);
  const now = Date.now();
  const row = await ctx.db
    .query('cronDayCounts')
    .withIndex('by_job_day', (q) => q.eq('job', job).eq('day', day))
    .first();
  if (row === null) {
    await ctx.db.insert('cronDayCounts', {
      day,
      job,
      runs: add.run ? 1 : 0,
      worked: add.worked ? 1 : 0,
      counts,
      updatedAt: now,
      keepUntil: day + CRON_DAY_COUNT_KEEP_DAYS * DAY_MS,
    });
    return true;
  }
  const summed: Record<string, number> = { ...row.counts };
  for (const [key, n] of Object.entries(counts)) summed[key] = (summed[key] ?? 0) + n;
  await ctx.db.patch(row._id, {
    runs: row.runs + (add.run ? 1 : 0),
    worked: row.worked + (add.worked ? 1 : 0),
    counts: summed,
    updatedAt: now,
  });
  return true;
}

/** Whether a family's days come from the counter (Privacy, Lists, People, Geometry). */
export function isDayCountedFamily(family: string): boolean {
  return (DAY_COUNTED_FAMILIES as readonly string[]).includes(family);
}

/**
 * **The day counting began on** — the earliest counter row's day, one read (`by_keep_until`, whose
 * order is the day's: every row keeps the same span), or `null` before any row. Counting began
 * somewhere inside that day (a deploy mid-day, or the first run after it), so the day holds only
 * part of its runs; and a day before it holds none of them. The rows are pruned at 35 days, past
 * the 30-day window any page reads, so the earliest kept row stays before every day read once
 * counting has run that long. A quiet stretch with no run anywhere can only make it later: a floor,
 * never a day read as more complete than it was.
 */
export async function cronDayCountingSince(ctx: QueryCtx): Promise<number | null> {
  const first = await ctx.db.query('cronDayCounts').withIndex('by_keep_until').first();
  return first === null ? null : first.day;
}

/**
 * Whether a UTC day is wholly counted (pure): it starts after the day counting began on. The day
 * counting began, and every day before it, are not: their totals are floors, never recorded zeros.
 */
export function dayWhollyCounted(since: number | null, day: number): boolean {
  return since !== null && day > since;
}

/** A counter row as a family day's work (pure): `capped` never, since every run was counted. */
export function cronDayWorkOf(
  row: Pick<Doc<'cronDayCounts'>, 'job' | 'runs' | 'worked' | 'counts'>,
) {
  return { job: row.job, worked: row.worked, runs: row.runs, counts: row.counts, capped: false };
}
