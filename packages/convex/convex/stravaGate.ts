/**
 * **The Strava gate's console side** (D481): an admin invites a person to connect Strava, or
 * withdraws it, from that person's People page, and reads how many of the places are used. The rules
 * live in `lib/stravaGate`; this file is only the three functions the console calls. Goes with the
 * gate (`plans/backlog/partnerships.md`, *Removing the Strava gate*).
 */

import { v } from 'convex/values';
import { internalMutation, mutation, query } from './_generated/server';
import { hasCapability, requireCapability } from './lib/auth';
import {
  inviteToStravaImpl,
  PLACES_READ,
  type StravaGatePerson,
  stravaGatePerson,
  withdrawStravaInviteImpl,
} from './lib/stravaGate';
import { personWriteResult } from './moderation';

/** Invite them to connect Strava. Admins only; asks no reason. */
export const invite = mutation({
  args: { userId: v.id('profiles'), reason: v.optional(v.string()) },
  handler: async (ctx, { userId, reason }) => {
    const actor = await requireCapability(ctx, 'people.strava');
    const out = await inviteToStravaImpl(ctx, actor, { userId, ...(reason ? { reason } : {}) });
    return personWriteResult(ctx, actor._id, out.userId, out.actionId);
  },
});

/** Withdraw their invitation. Admins only; taking it away asks why. */
export const withdraw = mutation({
  args: { userId: v.id('profiles'), reason: v.string() },
  handler: async (ctx, { userId, reason }) => {
    const actor = await requireCapability(ctx, 'people.strava');
    const out = await withdrawStravaInviteImpl(ctx, actor, { userId, reason });
    return personWriteResult(ctx, actor._id, out.userId, out.actionId);
  },
});

/**
 * Their invitation and connection, and the places used, for the admin's row on their page. `null`
 * for a moderator (the row is an admin's, and hidden from anyone else) and for no such person.
 */
export const forPerson = query({
  args: { userId: v.id('profiles') },
  handler: async (ctx, { userId }): Promise<StravaGatePerson | null> => {
    const viewer = await requireCapability(ctx, 'people.read');
    if (!hasCapability(viewer, 'people.strava')) return null;
    const target = await ctx.db.get(userId);
    return target === null ? null : await stravaGatePerson(ctx, target);
  },
});

/**
 * **Removing the gate only** (`plans/backlog/partnerships.md`, *Removing the Strava gate*): empty
 * `stravaInvites`, so the table can be dropped from the schema. Writes no audit row: nobody's
 * invitation was withdrawn, the gate just stopped asking. Answers how many rows went and whether
 * any are left (run it again until `done`). Run once by hand, with `run-function`, never from code.
 */
export const clearInvites = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ deleted: number; done: boolean }> => {
    const rows = await ctx.db.query('stravaInvites').take(PLACES_READ);
    for (const row of rows) await ctx.db.delete(row._id);
    return { deleted: rows.length, done: rows.length < PLACES_READ };
  },
});
