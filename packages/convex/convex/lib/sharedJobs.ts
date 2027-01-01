/**
 * **The production-only jobs, as their own continuations ask** (B07 §2.3, D465). The registry marks
 * each cron `runsOn: 'production'` or `'both'` (`cronJobs.ts`), and the dispatcher skips a
 * production-only tick where this deployment doesn't write shared data. But a job's work goes on past
 * its tick — a chain's next batch, a page that schedules the next page, a retry it books itself, a
 * walk a corpus load starts — and none of that passes the dispatcher. Each of those entry points asks
 * {@link continuesHere} first and stops, doing nothing, where the deployment doesn't write shared data.
 *
 * This list is the registry's `production` marks by name, held equal to them by `cronJobs.test.ts`;
 * it lives here, not in `cronJobs.ts`, because the registry imports the very modules whose
 * continuations ask (an import back would be a cycle).
 */

import type { CronReportLine } from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import type { ActionCtx } from '../_generated/server';
import { chainStepSafely } from './chainRun';
import { isProduction } from './deployment';

export const PRODUCTION_ONLY_JOBS = [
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
  'check lake cams',
] as const;
export type ProductionOnlyJob = (typeof PRODUCTION_ONLY_JOBS)[number];

/** The jobs this isolate has logged a stop for: one line a job. */
const stopLogged = new Set<string>();

/**
 * **Whether a production-only job's work may go on here**: only where this deployment writes shared
 * data (`lib/deployment`'s `isProduction`). `false` is logged once a job, by name.
 */
export function continuesHere(job: ProductionOnlyJob): boolean {
  if (isProduction()) return true;
  if (!stopLogged.has(job)) {
    stopLogged.add(job);
    console.log(`cron "${job}": stopped, not run here (this deployment doesn't write shared data)`);
  }
  return false;
}

/**
 * What a press of a production-only job is refused with where it doesn't run (a toast, D268): plain
 * words, never a failure.
 */
export const NOT_RUN_HERE =
  'This job runs only on the deployment that writes shared data, and this one doesn’t.';

/**
 * **A press's refusal** (*Run now*, *Start imagery*, *Retry failed*, a dry run): thrown, before any
 * write, when `job` is production-only and this deployment doesn't write shared data. Any other
 * name passes: nothing here gates it.
 */
export function refuseUnlessHere(job: string): void {
  if (!jobRunsHere(job)) throw new ConvexError(NOT_RUN_HERE);
}

/**
 * **Whether a job runs on this deployment**, for a read that says so (a page's note): a job on both
 * always does, a production-only one only where the deployment writes shared data. Never logs.
 */
export function jobRunsHere(job: string): boolean {
  return !(PRODUCTION_ONLY_JOBS as readonly string[]).includes(job) || isProduction();
}

/** The line a chain's run closes on when its next batch finds it may not go on here. */
export const STOPPED_HERE_LINE =
  'Stopped here: this deployment no longer writes shared data, so the deployment that does takes the work from now on';

/**
 * A chained batch's stop (D349): when the job may not go on here, its branch is closed with
 * {@link STOPPED_HERE_LINE} and nothing else, so the run ends in plain words rather than reading
 * stopped, killed or failed; `true` when it stopped.
 */
export async function chainStopsHere(
  ctx: Pick<ActionCtx, 'runMutation'>,
  job: ProductionOnlyJob,
  runId: Id<'cronRuns'> | null | undefined,
): Promise<boolean> {
  if (continuesHere(job)) return false;
  const line: CronReportLine = { kind: 'warn', text: STOPPED_HERE_LINE, loggedAt: Date.now() };
  await chainStepSafely(ctx, runId, { closed: 1, lines: [line] });
  return true;
}
