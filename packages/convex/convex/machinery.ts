/**
 * The Overview's Machinery card read, **retired into `machineryHealth.summary`** (B01-8e-1, D358;
 * Ma23): the card mounts the paced summary, which reads every cron by core's one state rule, and
 * leaves the minute clock.
 *
 * SHIM (B01-8e-1, S10): `overviewJobs` stays only so `apps/web` type-checks until W10's Overview
 * stops mounting it (they land together). It reads nothing and answers `null` — what a moderator's
 * read always answered, which the card draws as *Not recorded yet*. Delete this file with W10's
 * change (and `console.ts`' comment naming it).
 */

import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { query } from './_generated/server';
import type { JobState } from './lib/cronJobState';

/** The retired card's row, kept for the shim's answer type only. */
export type JobRow = {
  id: string;
  name: string;
  state: JobState;
  at: number | null;
  runId?: Id<'importRuns'>;
};

/** SHIM: retired — reads nothing, answers `null`. Mount `machineryHealth.summary`. */
export const overviewJobs = query({
  args: { now: v.optional(v.number()) },
  handler: async (): Promise<{
    jobs: JobRow[];
    more: number;
    moreAllOk: boolean;
    untracked: number;
  } | null> => null,
});
