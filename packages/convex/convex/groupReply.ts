/**
 * **The group reply address** (B08 §8, §17; D442, D451, D460): where replies to a skater's shared
 * posts go. It starts as "use my sign-in address", stored as nothing at all (`groupReplyEmail`
 * absent), so a change of sign-in address carries it along. Changing it adds the new address to the
 * skater's Clerk account as a secondary one, confirmed by a code — the web app drives Clerk
 * (create → prepare → attempt); here:
 *
 * 1. {@link begin} — the address is checked (one plausible address) and remembered as pending for a
 *    while, whoever's it is: whether it is another account's is said only after a right code (D475,
 *    so that `begin` can't be asked whether an address has an account), which is how the code email Clerk asks us to send for it
 *    reads "Confirm your group reply address" (`lib/authEmail.groupReplyKind`).
 * 2. {@link confirm} — once the skater entered the code, Clerk is asked whether the address is now
 *    verified on their account (`clerkAddressVerified`), and only then is it stored, unless it is
 *    another profile's address: the code has proved it is theirs, so saying so tells nothing. A verified
 *    address can sign in too; it never becomes primary here, and the old one is never removed.
 * 3. {@link useSignIn} — back to the sign-in address.
 *
 * Neither the code nor the address is ever logged.
 */

import { parseEmailAddress } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { action, internalMutation, internalQuery, mutation, query } from './_generated/server';
import { getCurrentProfile, requireContributor } from './lib/auth';
import { GROUP_REPLY_PENDING_MS } from './lib/authEmail';
import { clerkAddressVerified } from './lib/clerkEmail';
import { sharingConfigured } from './lib/groupShares';
import { takeLimit, takeLimitInAction } from './lib/limits';
import { profileEmailKeyOf } from './lib/profileEmail';

/**
 * The words a skater reads for each refusal (always a toast). Only `taken` says whose an address is,
 * and only after a right code (`confirm`).
 */
export const GROUP_REPLY_WORDS = {
  invalid: 'That doesn’t look like an email address.',
  taken: 'That address belongs to another account.',
  // Not "the code we sent": for an address on another account Clerk sends none (D475, Strict).
  notConfirmed: 'That address isn’t confirmed yet. Enter its code first.',
  noPending: 'Start again: enter the address you want replies to go to.',
} as const;

/**
 * Where replies go now: the chosen address, else the sign-in one, and which it is. `sharing`: whether
 * sharing to the groups is on at all (Settings shows the row only then).
 */
export const current = query({
  args: {},
  handler: async (
    ctx,
  ): Promise<{ address: string | null; chosen: boolean; sharing: boolean } | null> => {
    const profile = await getCurrentProfile(ctx);
    if (!profile) return null;
    const sharing = sharingConfigured();
    const chosen = profile.groupReplyEmail?.trim();
    if (chosen) return { address: chosen, chosen: true, sharing };
    return { address: profile.email?.trim() || null, chosen: false, sharing };
  },
});

/**
 * **Start a change.** Returns `signIn` when the address is the sign-in one (the setting goes back
 * to it, no code needed), `pending` when the web app should now add it to Clerk and send the code.
 */
export const begin = mutation({
  args: { address: v.string() },
  handler: async (
    ctx,
    { address },
  ): Promise<{ kind: 'signIn' } | { kind: 'pending'; address: string }> => {
    const profile = await requireContributor(ctx);
    const key = profileEmailKeyOf(address.trim());
    if (key === undefined || parseEmailAddress(key)?.email !== key) {
      throw new ConvexError(GROUP_REPLY_WORDS.invalid);
    }
    if (key === profileEmailKeyOf(profile.email)) {
      await ctx.db.patch(profile._id, {
        groupReplyEmail: undefined,
        groupReplyPendingEmail: undefined,
        groupReplyPendingAt: undefined,
      });
      return { kind: 'signIn' };
    }
    // Another profile's address is not refused here: that would tell anyone signed in whether an
    // address has an account. It is refused at `store`, after a right code.
    // Each change started sets off a code email through Clerk; a refused try rolls its count back.
    await takeLimit(ctx, profile, 'groupReplyBegin');
    await ctx.db.patch(profile._id, {
      groupReplyPendingEmail: key,
      groupReplyPendingAt: Date.now(),
    });
    return { kind: 'pending', address: key };
  },
});

/**
 * The confirmed address, stored: only the one pending, only while it is, and never another
 * profile's sign-in address (`taken`, said only now that a right code has proved it is theirs).
 */
export const store = internalMutation({
  args: { clerkUserId: v.string(), address: v.string() },
  handler: async (ctx, { clerkUserId, address }): Promise<'stored' | 'noPending' | 'taken'> => {
    const profile = await ctx.db
      .query('profiles')
      .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', clerkUserId))
      .unique();
    if (!profile || profile.deletionRequestedAt !== undefined) return 'noPending';
    if (profile.groupReplyPendingEmail !== address) return 'noPending';
    const other = await ctx.db
      .query('profiles')
      .withIndex('by_email_key', (q) => q.eq('emailKey', address))
      .first();
    if (other !== null && other._id !== profile._id) {
      await ctx.db.patch(profile._id, {
        groupReplyPendingEmail: undefined,
        groupReplyPendingAt: undefined,
      });
      return 'taken';
    }
    await ctx.db.patch(profile._id, {
      groupReplyEmail: address,
      groupReplyPendingEmail: undefined,
      groupReplyPendingAt: undefined,
    });
    return 'stored';
  },
});

/** What a pending change is, for the confirm: the address and when it began. */
export const pendingInternal = internalQuery({
  args: { clerkUserId: v.string() },
  handler: async (ctx, { clerkUserId }): Promise<{ address: string; at: number } | null> => {
    const profile = await ctx.db
      .query('profiles')
      .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', clerkUserId))
      .unique();
    if (!profile?.groupReplyPendingEmail || profile.groupReplyPendingAt === undefined) return null;
    return { address: profile.groupReplyPendingEmail, at: profile.groupReplyPendingAt };
  },
});

/**
 * **Finish a change**, after the skater entered Clerk's code: stored only when Clerk says the
 * address is verified on their account. Refused (a toast) otherwise. Another profile's address
 * answers `taken` rather than throwing, with its words: the right code has verified it on this
 * person's Clerk user too, where it would stay as a way to sign in, so the web app takes it off.
 */
export const confirm = action({
  args: {},
  handler: async (
    ctx,
  ): Promise<{ kind: 'stored'; address: string } | { kind: 'taken'; words: string }> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError('Not authenticated');
    const pending = await ctx.runQuery(internal.groupReply.pendingInternal, {
      clerkUserId: identity.subject,
    });
    if (pending === null || Date.now() - pending.at > GROUP_REPLY_PENDING_MS) {
      throw new ConvexError(GROUP_REPLY_WORDS.noPending);
    }
    // Each try asks Clerk, whose API limit the whole app shares (B07-2).
    await takeLimitInAction(ctx, 'groupReplyConfirm');
    const verified = await clerkAddressVerified(identity.subject, pending.address);
    if (verified !== true) throw new ConvexError(GROUP_REPLY_WORDS.notConfirmed);
    const stored = await ctx.runMutation(internal.groupReply.store, {
      clerkUserId: identity.subject,
      address: pending.address,
    });
    if (stored === 'taken') return { kind: 'taken', words: GROUP_REPLY_WORDS.taken };
    if (stored !== 'stored') throw new ConvexError(GROUP_REPLY_WORDS.noPending);
    return { kind: 'stored', address: pending.address };
  },
});

/** **Back to the sign-in address**: the chosen one and any pending change cleared. */
export const useSignIn = mutation({
  args: {},
  handler: async (ctx) => {
    const profile = await requireContributor(ctx);
    await ctx.db.patch(profile._id, {
      groupReplyEmail: undefined,
      groupReplyPendingEmail: undefined,
      groupReplyPendingAt: undefined,
    });
    return null;
  },
});
