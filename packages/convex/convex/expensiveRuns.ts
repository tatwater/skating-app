/**
 * **Expensive runs** (D425): a per-person grant (`canRunExpensive`) an admin needs, on top of each
 * press's own capability, to start a run whose reads or calls cost real money — Rollovers' *Dry run
 * now* and *Resume the pass*, Season's *Fill history*, Weather's *Repair gaps now* and Imagery's
 * *Retry failed cuts* (each asks `requireHeld` for `machinery.expensive`). Opt-in: an admin holds it
 * only once given it.
 *
 * Given and taken exactly as ledger editing is (D227), by the one rule in `lib/grantHolders`: only a
 * holder gives or takes it, on an admin's People page; never no holder (the last one can't step
 * down, be demoted, suspended or banned until another admin holds it); a demotion clears it; each
 * write is an audit row with its undo. Who holds it is the holders' to know.
 */

import { normalizeUsername } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internalMutation, mutation } from './_generated/server';
import { requireCapability } from './lib/auth';
import { giveGrantImpl, seedHolder, takeGrantImpl } from './lib/grantHolders';
import { personWriteResult } from './moderation';

/** Give an admin expensive runs. The caller must hold it; giving asks no reason (D226). */
export const grantRunner = mutation({
  args: { userId: v.id('profiles'), reason: v.optional(v.string()) },
  handler: async (ctx, { userId, reason }) => {
    const actor = await requireCapability(ctx, 'machinery.expensive');
    const out = await giveGrantImpl(ctx, 'canRunExpensive', actor, {
      userId,
      ...(reason ? { reason } : {}),
    });
    return personWriteResult(ctx, actor._id, out.userId, out.actionId);
  },
});

/**
 * Take expensive runs from an admin — yourself included, once another admin holds it. Refused for
 * the last holder, so someone can always start them. Taking away asks a reason (D226).
 */
export const revokeRunner = mutation({
  args: { userId: v.id('profiles'), reason: v.string() },
  handler: async (ctx, { userId, reason }) => {
    const actor = await requireCapability(ctx, 'machinery.expensive');
    const out = await takeGrantImpl(ctx, 'canRunExpensive', actor, { userId, reason });
    return personWriteResult(ctx, actor._id, out.userId, out.actionId);
  },
});

/**
 * Seed the first holder (the founder, D425), by handle, as the ledger's seed identifies him. Until
 * it runs nobody can press an expensive run. Idempotent: the same holder again writes nothing;
 * refused when anyone else already holds it (a holder gives it on People). The audit row has no
 * actor: the system gave it.
 *
 * `pnpm --filter @skating/convex exec convex run expensiveRuns:seedRunner '{"username":"<handle>"}'`
 */
export const seedRunner = internalMutation({
  args: { username: v.string() },
  handler: async (ctx, { username }): Promise<{ seeded: boolean }> => {
    const profile = await ctx.db
      .query('profiles')
      .withIndex('by_username', (q) =>
        q.eq('username', normalizeUsername(username.replace(/^@/, ''))),
      )
      .unique();
    if (!profile) throw new ConvexError(`No profile has the handle ${username}`);
    return await seedHolder(ctx, 'canRunExpensive', {
      profile,
      reason: 'The first person who can start expensive runs, seeded',
      onlyHolder: true,
    });
  },
});
