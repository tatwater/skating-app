/**
 * **A family page's reads** (B01-8g, D400, D401) — what the cron-family scaffold mounts beside the
 * console's one Health summary (which already carries every cron's state, schedule and last run):
 *
 * - **`days({ family, day })`** — the rolled-up days before `day` (core's `FAMILY_TOTAL_DAYS` − 1 of
 *   `cronDays`, one `by_day` range): each counted cron's `work` (worked ticks, runs, summed counts)
 *   and its trouble (`jobs`). Day-keyed, no clock: a `cronDays` row is written once a day, so this
 *   re-runs about once a day per open tab.
 * - **`today({ family, day })`** — the asked day live: each of the family's crons' run rows since its
 *   UTC midnight (`by_job_started`, at most {@link FAMILY_TODAY_RUNS} a cron), their counts summed
 *   under the cron's spec. Re-runs on each run row the family writes, so the web paces it
 *   (`usePacedRead`, ten minutes).
 *
 * Both `machinery.read` (admin). Neither reads a heartbeat (`machineryHealth.summary` has them) nor a
 * person: counts only. S-B builds the bodies and their tests (the seams land the shapes).
 */

import type { CronCountSpec, FamilyDay, HealthFamily } from '@skating/core';
import { HEALTH_FAMILIES, RETENTION_COUNTS } from '@skating/core';
import { v } from 'convex/values';
import { query } from './_generated/server';
import { requireCapability } from './lib/auth';
import { literals } from './lib/validators';

/** Today's run rows a read sums per cron at most: an hourly cron's day and its slack. */
export const FAMILY_TODAY_RUNS = 48;

/**
 * **The crons whose counts a family page totals, and their specs** (D401): the day rollup keeps a
 * `cronDays.work` entry for exactly these (`cronRunJobs.ROLLUP_COUNTED` reads this table), and these
 * reads sum only their keys. Retention's thirteen (B01-8g-1); Notifications adds its own in 8g-2.
 */
export const FAMILY_COUNTED: Readonly<
  Partial<Record<HealthFamily, Readonly<Record<string, CronCountSpec>>>>
> = {
  retention: RETENTION_COUNTS,
};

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

export const days = query({
  args: { family: familyArg, day: v.number() },
  handler: async (ctx, args): Promise<FamilyDaysView> => {
    await requireCapability(ctx, 'machinery.read');
    // S-B: one `cronDays.by_day` range of FAMILY_TOTAL_DAYS − 1 rows before `day`, each row's
    // `work` and `jobs` filtered to the family's crons (`healthFamilyJobs`).
    return { family: args.family, days: [], rolledUpThrough: null };
  },
});

export const today = query({
  args: { family: familyArg, day: v.number() },
  handler: async (ctx, args): Promise<FamilyTodayView> => {
    await requireCapability(ctx, 'machinery.read');
    // S-B: per counted cron of the family, `cronRuns.by_job_started` gte `day` lt `day + 1 day`,
    // take(FAMILY_TODAY_RUNS); worked = runs whose counts changed something (core's
    // `changedSomething`); capped when the take is full.
    return { family: args.family, today: { day: args.day, work: [] } };
  },
});
