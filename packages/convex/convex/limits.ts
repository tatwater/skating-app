/**
 * **The limiter's registered functions** (B07-2): the action-side take, the ceiling read, and the
 * hourly prune of rows whose window has emptied. The rules are `lib/limits`; the numbers core's.
 */

import { CEILING_PROVIDERS, LIMIT_ACTIONS, type LimitRefusal } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internalMutation, internalQuery, type MutationCtx } from './_generated/server';
import { getCurrentProfile } from './lib/auth';
import { ceilingRefusalNow, NO_PROFILE_TO_COUNT, tryTakeLimit } from './lib/limits';
import { literals } from './lib/validators';
import { type ChainPage, type ChainPageResult, runChainTick } from './retentionChain';

/**
 * Internal: count `cost` of `action` for **the caller** (an action's identity rides into the
 * mutation it runs), for an action about to call out. `null` when it fits, else the refusal, for
 * the action to throw — returned rather than thrown so its words cross the boundary intact.
 */
export const take = internalMutation({
  args: { action: literals(LIMIT_ACTIONS), cost: v.optional(v.number()) },
  handler: async (ctx, { action, cost }): Promise<LimitRefusal | null> => {
    // Any status counts: a suspended person may still read the weather, and is counted doing it.
    // The act's own gate (its `requireProfile`) is the action's, not the limiter's.
    const profile = await getCurrentProfile(ctx);
    if (profile === null) throw new ConvexError(NO_PROFILE_TO_COUNT);
    return await tryTakeLimit(ctx, profile, action, cost ?? 1);
  },
});

/** Internal: the refusal when `provider`'s ceiling is reached today, else `null`. A read only. */
export const ceiling = internalQuery({
  args: { provider: literals(CEILING_PROVIDERS) },
  handler: async (ctx, { provider }): Promise<LimitRefusal | null> =>
    await ceilingRefusalNow(ctx, provider),
});

/** Emptied rows a page deletes at most (D380: a full page continues itself). */
export const PERSON_LIMITS_PAGE = 500;

/** The prune's page, behind an object a test can spy on: rows whose window has emptied, deleted. */
export const chainPages = {
  'prune person limits': async (ctx: MutationCtx, now: number): Promise<ChainPageResult> => {
    const stale = await ctx.db
      .query('personLimits')
      .withIndex('by_expires', (q) => q.lt('expiresAt', now))
      .take(PERSON_LIMITS_PAGE);
    for (const row of stale) await ctx.db.delete(row._id);
    return {
      changed: stale.length,
      full: stale.length >= PERSON_LIMITS_PAGE,
      counts: { deleted: stale.length },
    };
  },
} satisfies { 'prune person limits': ChainPage };

/**
 * Cron: the rows whose newest counted act has left its window. Such a row decides nothing (the next
 * take starts from empty either way), so deleting it only keeps the table to the people acting now.
 */
export const pruneExpired = internalMutation({
  args: {},
  handler: async (ctx) => {
    const { page, cronReport } = await runChainTick(
      ctx,
      'prune person limits',
      chainPages['prune person limits'],
    );
    return { pruned: page.changed, cronReport };
  },
});

/** One page of {@link pruneExpired}, as a pass's nested transaction. */
export const pruneExpiredPage = internalMutation({
  args: { now: v.number() },
  handler: (ctx, { now }): Promise<ChainPageResult> => chainPages['prune person limits'](ctx, now),
});
