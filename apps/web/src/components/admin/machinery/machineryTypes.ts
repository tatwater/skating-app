import type { api } from '@skating/convex/api';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';

/**
 * **Machinery's reads, as the page holds them** — derived from the published functions
 * (`packages/convex/convex/machineryRuns.ts`, a contract), so the page can't drift from what the
 * server returns. Every Machinery file reads its server shapes from here.
 */

/** `machineryRuns.lanes`: the sidebar's tail, one entry per built page. */
export type MachineryLanesView = FunctionReturnType<typeof api.machineryRuns.lanes>;
/** One lane's tail. */
export type LaneTailView = MachineryLanesView['corpus'];

/** `machineryRuns.listPage`: one page of a lane's runs. */
export type RunListPage = FunctionReturnType<typeof api.machineryRuns.listPage>;
export type RunListArgs = FunctionArgs<typeof api.machineryRuns.listPage>;
/** One row of the run list: a campaign, or a pass listed on its own. */
export type RunRowView = RunListPage['page'][number];

/** `machineryRuns.campaign`: the campaign page, or `null` for none. */
export type CampaignRead = FunctionReturnType<typeof api.machineryRuns.campaign>;
export type CampaignPageView = NonNullable<CampaignRead>;

/** `machineryRuns.run`: one run, or `null` for none. */
export type RunRead = FunctionReturnType<typeof api.machineryRuns.run>;
export type RunPageView = NonNullable<RunRead>;

// ── Summer aerial (B05-3): `machineryAerial`'s reads ─────────────────────────────────────────────

/** `machineryAerial.build`: one build, or `null` for none under the id. */
export type AerialBuildRead = FunctionReturnType<typeof api.machineryAerial.build>;
export type AerialBuildArgs = FunctionArgs<typeof api.machineryAerial.build>;
/** One build, whole: its four stages, its state, the shown run's mark and wait. */
export type AerialBuildPageView = NonNullable<AerialBuildRead>;
/** One of the four stages: its newest row, earlier attempts, and its state in the table. */
export type AerialStageView = AerialBuildPageView['stages'][number];
/** One stage row as the page draws it (its counts, notes, failures, liveness inputs). */
export type AerialStageRunView = NonNullable<AerialStageView['run']>;

/** `machineryAerial.builds`: the newest builds, and whether there are more. */
export type AerialBuildsView = FunctionReturnType<typeof api.machineryAerial.builds>;
/** One build in the list. */
export type AerialBuildRowView = AerialBuildsView['builds'][number];

/** The sidebar's Summer aerial tail (`machineryRuns.lanes`' `aerial`, the newest build's lead row's: its open row, the worst by the stall rule, else the row its state is about). */
export type AerialLaneTailView = MachineryLanesView['aerial'];

// ── Health (B01-8e-2): `machineryHealth`'s reads and its one write ────────────────────────────

/** `machineryHealth.summary`: every cron by the one state rule, the running list, the callouts. */
export type HealthSummaryView = FunctionReturnType<typeof api.machineryHealth.summary>;
/** One cron as Health, the lanes and the Overview read it. */
export type HealthCronView = HealthSummaryView['crons'][number];
/** `machineryHealth.week`: seven rolled-up days and today live. */
export type HealthWeekView = FunctionReturnType<typeof api.machineryHealth.week>;
/** One bar of *Failures · last 7 days*. */
export type HealthDayView = HealthWeekView['today'];
/** `machineryHealth.meters`: ORS's requests and Fly's machine-minutes (Open-Meteo is Weather's meter). */
export type HealthMetersView = FunctionReturnType<typeof api.machineryHealth.meters>;
/** A cron *Run now* takes on Health: the validator's six. */
export type HealthRunnableJob = FunctionArgs<typeof api.machineryHealth.runNow>['job'];

/**
 * Health's six, in the registry's order (`cronJobs.HEALTH_RUNNABLE`, which the web can't import).
 * Typed against the write's validator both ways: a name it refuses fails to compile here, and so does
 * one it takes that this list leaves out ({@link EVERY_RUNNABLE_LISTED}).
 */
export const HEALTH_RUNNABLE_JOBS = [
  'retry parked recurring work',
  'retry parked erasure work',
  'retry parked notifications',
  'retry parked suspension resets',
  'retry parked body geometry',
  'roll up operator metrics',
] as const satisfies readonly HealthRunnableJob[];

/** `true` only when {@link HEALTH_RUNNABLE_JOBS} lists every cron the write takes. */
export const EVERY_RUNNABLE_LISTED: Exclude<
  HealthRunnableJob,
  (typeof HEALTH_RUNNABLE_JOBS)[number]
> extends never
  ? true
  : false = true;

/** Whether `job` is one of Health's six. */
export const isHealthRunnable = (job: string): job is HealthRunnableJob =>
  (HEALTH_RUNNABLE_JOBS as readonly string[]).includes(job);

/** A run's liveness, core's union as the server returns it. */
export type LivenessView = RunRowView['liveness'];

/**
 * **Whether a campaign row was rebuilt from its runs** (the founder's ruling for campaigns from
 * before Machinery kept their own record: a server backfill stores a reconstructed row for each).
 * The one place the page reads it, so the flag's final name moves here alone: the stored
 * `reconstructed` when the view carries it, else the view's `recorded: false` (a campaign row with
 * no record of its own).
 */
export function isRebuilt(row: RunRowView): boolean {
  if (row.kind !== 'campaign' || row.line.kind !== 'campaign') return false;
  const flagged = row as RunRowView & { reconstructed?: unknown };
  const line = row.line as typeof row.line & { reconstructed?: unknown };
  if (flagged.reconstructed === true || line.reconstructed === true) return true;
  return !row.line.recorded;
}
