/**
 * **A nudge to a person's other devices that some of their sessions were just ended** (B08 §21).
 *
 * Clerk alone says who is signed in, and a revoked browser finds out only when it next asks: its
 * session token is good for about a minute, and pages already open keep answering from it. So after
 * *Sign out everywhere else* has ended at least one session, the browser that did it calls
 * {@link nudge}, which records when. Every signed-in website tab watches {@link mine} and, when the
 * time moves past the one it first saw, asks Clerk about its own session right then.
 *
 * **The record is only a nudge.** It signs nobody out and proves nothing: a tab Clerk still answers
 * for stays as it was. It holds the person and a time, one row each, replaced in place: no session
 * id, no device, no count. Its own table rather than a field on the profile, so writing it re-runs
 * nothing that reads the profile.
 */

import { ACCOUNT_NOT_ACTIVE_MESSAGE } from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { mutation, query } from './_generated/server';
import { getCurrentProfile } from './lib/auth';
import { takeLimit } from './lib/limits';

/** The person's one row, or `null`. */
export async function nudgeOf(ctx: QueryCtx, userId: Id<'profiles'>) {
  return await ctx.db
    .query('sessionNudges')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique();
}

/**
 * Some of the caller's own sessions were just ended. Open to anyone who still has an account, a
 * suspended or banned one included (as {@link getCurrentProfile} rather than `requireProfile`):
 * putting a lost phone out of an account is self-protection, not a contribution. An account being
 * finalized takes nothing: a row written between two of its stages would outlive it.
 */
export const nudge = mutation({
  args: {},
  handler: async (ctx) => {
    const profile = await getCurrentProfile(ctx);
    if (profile === null) throw new ConvexError('Not authenticated');
    if (profile.status === 'deleting' || profile.status === 'deleted') {
      throw new ConvexError(ACCOUNT_NOT_ACTIVE_MESSAGE);
    }
    await takeLimit(ctx, profile, 'sessionNudge');
    const row = await nudgeOf(ctx, profile._id);
    // Always later than the last, whichever server's clock wrote it: a tab reads only a later time.
    const at = row === null ? Date.now() : Math.max(Date.now(), row.at + 1);
    if (row === null) await ctx.db.insert('sessionNudges', { userId: profile._id, at });
    else await ctx.db.patch(row._id, { at });
    return null;
  },
});

/**
 * When the caller's sessions last changed, or `null` for never. `null` for nobody too, never a
 * throw: a tab whose session was just ended is still subscribed as its token lapses, and an error
 * here would take the page down in the very moment it should be leaving for sign-in.
 */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const profile = await getCurrentProfile(ctx);
    if (profile === null) return null;
    return (await nudgeOf(ctx, profile._id))?.at ?? null;
  },
});
