/**
 * **The watch makers' gate, console side** (B09 §9): an admin invites a person to connect a maker,
 * or withdraws it, from that person's People page. The rules live in `lib/watchGate`; this file is
 * only the functions the console calls. Goes with the gate once no maker is by invitation.
 */

import { v } from 'convex/values';
import { internalMutation, mutation, query } from './_generated/server';
import { hasCapability, requireCapability } from './lib/auth';
import { ACCOUNT_BOUND_TRACK_PROVIDERS } from './lib/enums';
import { literals } from './lib/validators';
import {
  inviteToWatchImpl,
  type WatchGatePerson,
  watchGatePerson,
  withdrawWatchInviteImpl,
} from './lib/watchGate';
import { personWriteResult } from './moderation';

const maker = literals(ACCOUNT_BOUND_TRACK_PROVIDERS);

/** Invite them to connect a maker. Admins only; asks no reason. */
export const invite = mutation({
  args: { userId: v.id('profiles'), provider: maker, reason: v.optional(v.string()) },
  handler: async (ctx, { userId, provider, reason }) => {
    const actor = await requireCapability(ctx, 'people.watch');
    const out = await inviteToWatchImpl(ctx, actor, {
      userId,
      provider,
      ...(reason ? { reason } : {}),
    });
    return personWriteResult(ctx, actor._id, out.userId, out.actionId);
  },
});

/** Withdraw their invitation. Admins only; taking it away asks why. */
export const withdraw = mutation({
  args: { userId: v.id('profiles'), provider: maker, reason: v.string() },
  handler: async (ctx, { userId, provider, reason }) => {
    const actor = await requireCapability(ctx, 'people.watch');
    const out = await withdrawWatchInviteImpl(ctx, actor, { userId, provider, reason });
    return personWriteResult(ctx, actor._id, out.userId, out.actionId);
  },
});

/**
 * Their invitation and connection, per maker, for the admin's row on their page. `null` for a
 * moderator (the row is an admin's) and for no such person.
 */
export const forPerson = query({
  args: { userId: v.id('profiles') },
  handler: async (ctx, { userId }): Promise<WatchGatePerson[] | null> => {
    const viewer = await requireCapability(ctx, 'people.read');
    if (!hasCapability(viewer, 'people.watch')) return null;
    const target = await ctx.db.get(userId);
    if (target === null) return null;
    const out: WatchGatePerson[] = [];
    for (const provider of ACCOUNT_BOUND_TRACK_PROVIDERS) {
      out.push(await watchGatePerson(ctx, target, provider));
    }
    return out;
  },
});

/** Rows a pass of {@link clearInvites} deletes. */
const CLEAR_BATCH = 200;

/**
 * **Removing the gate only**: empty `watchInvites`, so the table can be dropped from the schema once
 * no maker is by invitation. Writes no audit row: nobody's invitation was withdrawn, the gate just
 * stopped asking. Run by hand until `done`, never from code.
 */
export const clearInvites = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ deleted: number; done: boolean }> => {
    const rows = await ctx.db.query('watchInvites').take(CLEAR_BATCH);
    for (const row of rows) await ctx.db.delete(row._id);
    return { deleted: rows.length, done: rows.length < CLEAR_BATCH };
  },
});
