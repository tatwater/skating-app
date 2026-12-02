/**
 * **The six one-page prunes, continued to the end** (the founder's ruling R5, D405): *prune photo
 * picker sessions*, *prune OAuth states*, *prune the weather cache*, *prune the forecast cache*,
 * *expire bounties*, *expire access alerts* (core's `RETENTION_CHAINED`).
 *
 * **The shape.** Each cron's function becomes one page ({@link ChainPage}): a bounded `take()` of its
 * due range and its deletes or patches, returning what it changed and whether the page was full. The
 * cron's tick runs the first page (recorded by the dispatcher as ever); a full page schedules
 * {@link pass} with the tick's clock and `pass: 1`. Each pass runs the next page as its own nested
 * transaction (as the dispatcher does, so a throw rolls back that page alone and is caught here),
 * adds its counts to the tick's run (`cronRuns.addToTickRun`: `passes` + 1, its changed counts
 * summed), and schedules the next while full.
 *
 * **The bounds** (each a test, each proven on a throwaway local backend at its edge before the PR):
 *
 * - **Per execution**: one page — the cron's own page size (500 for the caches and bounties, 200 for
 *   OAuth, picker sessions and access alerts), every delete or patch counting its row read against
 *   the 4,096 index ranges; no `.paginate()` (the range shrinks under its writes, so the front is
 *   always the next page); one nested call.
 * - **Per tick**: at most {@link CHAIN_PASSES_MAX} passes after the first; the rest wait for the next
 *   tick, and the run says so (`capped` in its detail).
 * - **The give-up rule**: a full page that changed nothing (its writes didn't move a row out of the
 *   range: a page that would come back the same every time), or a page that threw, ends the chain
 *   at once, and its tick's run is marked failed with the reason (`addToTickRun`'s `failure`). Health
 *   already reads a run that failed after its tick worked as *retrying* (D356, row 8 — the weather
 *   chains' case), and the runs pane shows it with its reason; the cron's next tick is its retry, and
 *   a good one writes a new run. Nothing here reschedules itself without having moved the range.
 *
 * S-A builds this module's bodies, the six pages and their tests; the seams land the contract.
 */

import type { RetentionChainedJob } from '@skating/core';
import { RETENTION_CHAINED } from '@skating/core';
import { v } from 'convex/values';
import type { MutationCtx } from './_generated/server';
import { internalMutation } from './_generated/server';
import { literals } from './lib/validators';

/** Passes after the tick's first page, at most, before the rest wait for the next tick. */
export const CHAIN_PASSES_MAX = 40;

/** What one page of a chained prune did. */
export type ChainPageResult = {
  /** Rows deleted or patched out of the due range. */
  changed: number;
  /** The page came back full: more may be due. */
  full: boolean;
  /** Its counts under the cron's spec (core's `RETENTION_COUNTS`), `passes` excluded. */
  counts: Record<string, number>;
};

/** One page of a chained prune at `now`: the function both the tick and each pass run. */
export type ChainPage = (ctx: MutationCtx, now: number) => Promise<ChainPageResult>;

/** Whether a page that came back is a stuck one (the give-up rule): full, and moved nothing. */
export function stuckPage(page: Pick<ChainPageResult, 'changed' | 'full'>): boolean {
  return page.full && page.changed === 0;
}

/** The pass's arguments: the cron, the tick's clock (its run's `startedAt` or later), the pass. */
export const passArgs = {
  job: literals(RETENTION_CHAINED),
  /** The tick's first page's clock: the run it adds to is the newest started at or before it. */
  tickAt: v.number(),
  /** 1 for the first continuation. */
  pass: v.number(),
};

/**
 * One continuation page of a chained prune (see the module's note). S-A: run the cron's page through
 * a nested `ctx.runMutation` under `cronRuns.nestedLimits`, catch a throw, apply the give-up rule,
 * add to the tick's run, schedule the next while full and under {@link CHAIN_PASSES_MAX}.
 */
export const pass = internalMutation({
  args: passArgs,
  handler: async (_ctx, args: { job: RetentionChainedJob; tickAt: number; pass: number }) => {
    throw new Error(`retentionChain.pass: not built yet (${args.job}, pass ${args.pass})`);
  },
});
