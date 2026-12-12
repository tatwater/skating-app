/**
 * **The Clerk reconcile's step ends** (B01-8i, Machinery › People) — apart from `clerkReconcile.ts`
 * because the cron registry (`cronJobs.ts`) imports that module for its handler, and this one writes
 * to the tick's run through `cronRuns`, which imports the registry: kept here, no module joins an
 * import cycle (`packages/guards`' `importCycles.test.ts`).
 */

import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { countsArg, JOB, noteUnfinished, RUN_KEY, UNFINISHED_SCOPES } from './clerkReconcile';
import { addToTickRun, sumCounts } from './cronRuns';
import { runChanged } from './lib/cronDayCounts';
import { failureOf } from './lib/recurringWork';
import { literals } from './lib/validators';

/**
 * **A step's end, for its run** (B01-8i): a later step's counts added to its tick's run
 * (`cronRuns.addToTickRun`, exact: the run starts at the tick) — or, while that run is unwritten
 * (its steps so far read nothing of Clerk, by the job's spec), carried: summed into `carried` and
 * returned, until a step reads Clerk or repairs something or the run fails, which opens the run with
 * the whole sum. Since the founder's ruling of 2026-12-12 the tick's own step, which reads Clerk,
 * opens the run, so carrying is rare. The day counter moves with the run (the
 * addition's own hook). Then the unfinished row: written when the step waits on a retry or stopped,
 * cleared when a retry it was waiting on went through (`recovered`). Returns what the next step
 * carries (`null`: nothing, the run is written).
 */
export const endStep = internalMutation({
  args: {
    tickAt: v.optional(v.number()),
    counts: v.optional(countsArg),
    carried: v.optional(countsArg),
    detail: v.optional(v.string()),
    failure: v.optional(v.string()),
    unfinished: v.optional(
      v.object({
        cause: v.string(),
        scope: literals(UNFINISHED_SCOPES),
        tries: v.number(),
      }),
    ),
    recovered: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<Record<string, number> | null> => {
    const now = Date.now();
    let next: Record<string, number> | null = null;
    if (args.tickAt !== undefined && args.counts !== undefined) {
      const total = sumCounts(args.carried, args.counts);
      const failed = args.failure !== undefined;
      if (args.carried !== undefined && !failed && !runChanged(JOB, total)) next = total;
      else {
        await addToTickRun(
          ctx,
          JOB,
          args.tickAt,
          args.carried === undefined ? args.counts : total,
          {
            exact: true,
            ...(args.detail !== undefined && { detail: args.detail }),
            ...(failed && { failure: args.failure }),
          },
        );
      }
    }
    if (args.unfinished !== undefined) await noteUnfinished(ctx, args.unfinished, now);
    else if (args.recovered === true) {
      const row = await failureOf(ctx, 'clerkMirror', RUN_KEY);
      if (row?.scope === 'retrying') await ctx.db.delete(row._id);
    }
    return next;
  },
});
