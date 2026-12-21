/**
 * **The Strava gate** (D481): only a person an admin has invited may start or finish a Strava
 * connect, until Strava reviews Gli and lifts its cap.
 *
 * Strava lets an app connect {@link STRAVA_ATHLETE_CAP} athletes and won't review a request for more
 * until all of them are used. The founder chooses those people; everyone else reads Strava as coming
 * soon. So the gate is a list (`stravaInvites`), one check ({@link stravaConnectRefusal}, asked by
 * `strava.beginConnect` and again by the callback's `strava.consumeOAuthState`), and an admin's
 * invite and withdraw on a person's People page, each an audit row with its undo.
 *
 * What it never touches: an existing connection. Someone connected and not invited keeps their row,
 * their pushes and their Disconnect; a withdrawal stops a *new* connect only. The places counted are
 * the people invited **or** connected, because a connected person holds one at Strava either way.
 *
 * **Built to come out.** The data is one table, the check one function, the words one block
 * (`@skating/core`'s `STRAVA_GATE_WORDS`). The steps, in deploy order, are in
 * `plans/backlog/partnerships.md` (*Removing the Strava gate*).
 */

import { isLeaving, STRAVA_GATE_WORDS as W } from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { typed, writePersonAudit } from './audit';
import { ROW_MAX, type WaveCost } from './readBudget';
import { UNDO_POLICY } from './undoPolicy';
import type { UndoHandler } from './undoTypes';

/** How many athletes Strava lets Gli connect before it reviews the app. */
export const STRAVA_ATHLETE_CAP = 10;

/**
 * Rows a count of the places reads at most, from each table. Far above what either can hold: the
 * invitations can't pass the cap, and Strava itself refuses an eleventh athlete, so the connections
 * are at most the ten and any made before the gate. A count that would read past it is no count,
 * and an invitation is refused rather than made on a guess.
 */
export const PLACES_READ = 50;

/** A row of either list at its largest: ids, a date, and a connection's tokens, scopes and name. */
const PLACE_ROW_BYTES = 4 * 1024;

type Ctx = QueryCtx | MutationCtx;

/** Their invitation, or `null`. */
export function stravaInviteOf(ctx: Ctx, userId: Id<'profiles'>) {
  return ctx.db
    .query('stravaInvites')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .first();
}

/** Do they hold a Strava connection now? */
async function connectedNow(ctx: Ctx, userId: Id<'profiles'>): Promise<boolean> {
  const rows = await ctx.db
    .query('activityConnections')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(PLACES_READ);
  return rows.some((c) => c.provider === 'strava');
}

/**
 * **The gate.** Why this person may not start or finish a Strava connect, or `null` when they may:
 * only an invited person may. Asked at both ends of a connect (minting the state, and consuming it
 * in the callback), so a withdrawal mid-flow still stops the connect before any token is asked for.
 */
export async function stravaConnectRefusal(
  ctx: Ctx,
  userId: Id<'profiles'>,
): Promise<string | null> {
  return (await stravaInviteOf(ctx, userId)) !== null ? null : W.notInvited;
}

/**
 * How many of the places are taken: the people invited, and the people connected (invited or not),
 * each once. `null` when either read would pass {@link PLACES_READ}.
 */
export async function stravaPlacesUsed(ctx: Ctx): Promise<number | null> {
  const invites = await ctx.db.query('stravaInvites').take(PLACES_READ + 1);
  // Strava's connections only, by the index the webhook reads (B09 §4.6): every other provider's
  // connections are none of this count's business, and once a watch maker's pass fifty, a count over
  // the whole table would read past its bound and refuse every invitation as uncountable.
  const connections = await ctx.db
    .query('activityConnections')
    .withIndex('by_provider_external', (q) => q.eq('provider', 'strava'))
    .take(PLACES_READ + 1);
  if (invites.length > PLACES_READ || connections.length > PLACES_READ) return null;
  const people = new Set<string>(invites.map((i) => i.userId));
  for (const c of connections) people.add(c.userId);
  return people.size;
}

/** What an admin's row on a person's page reads. */
export interface StravaGatePerson {
  invited: boolean;
  invitedAt: number | null;
  connected: boolean;
  /** Places taken, invited or connected; `null` when they couldn't be counted. */
  used: number | null;
  cap: number;
  /** An invitation would be refused for them because every place is taken (or uncounted). */
  full: boolean;
  /** On their way out: an invitation is refused. */
  leaving: boolean;
}

export async function stravaGatePerson(
  ctx: Ctx,
  target: Doc<'profiles'>,
): Promise<StravaGatePerson> {
  const invite = await stravaInviteOf(ctx, target._id);
  const connected = await connectedNow(ctx, target._id);
  const used = await stravaPlacesUsed(ctx);
  return {
    invited: invite !== null,
    invitedAt: invite?.invitedAt ?? null,
    connected,
    used,
    cap: STRAVA_ATHLETE_CAP,
    // A connected person already holds their place, so inviting them takes no new one.
    full: !connected && (used === null || used >= STRAVA_ATHLETE_CAP),
    leaving: isGone(target),
  };
}

function isGone(profile: Doc<'profiles'>): boolean {
  return profile.status === 'deleted' || profile.status === 'deleting' || isLeaving(profile);
}

/** Why an invitation would be refused for them now, or `null`: the one rule, for the write and its undo. */
export function inviteRefusal(facts: StravaGatePerson): string | null {
  if (facts.leaving) return W.refuseLeaving;
  if (facts.invited) return W.refuseAlready;
  if (facts.full) return facts.used === null ? W.refuseUncounted : W.refuseFull(STRAVA_ATHLETE_CAP);
  return null;
}

/**
 * Invite them. Refused for an account on its way out, one already invited, and one that would take
 * the places past the cap; asks no reason (giving something asks none, D226).
 */
export async function inviteToStravaImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { userId, reason }: { userId: Id<'profiles'>; reason?: string },
): Promise<{ userId: Id<'profiles'>; actionId: Id<'moderationActions'> }> {
  const target = await ctx.db.get(userId);
  if (!target) throw new ConvexError('User not found');
  const refused = inviteRefusal(await stravaGatePerson(ctx, target));
  if (refused !== null) throw new ConvexError(refused);
  await ctx.db.insert('stravaInvites', { userId, invitedAt: Date.now(), invitedBy: actor._id });
  const actionId = await writePersonAudit(ctx, {
    actorId: actor._id,
    action: 'invite_to_strava',
    targetType: 'user',
    targetId: userId,
    reason: typed(reason?.trim() || W.invitedReason),
  });
  return { userId, actionId };
}

/**
 * Withdraw their invitation. A connection they already made stays (they disconnect it themselves);
 * they just can't connect again. Taking it away asks a reason (D226).
 */
export async function withdrawStravaInviteImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { userId, reason }: { userId: Id<'profiles'>; reason: string },
): Promise<{ userId: Id<'profiles'>; actionId: Id<'moderationActions'> }> {
  if (reason.trim().length === 0) throw new ConvexError('A reason is required');
  const invite = await stravaInviteOf(ctx, userId);
  if (invite === null) throw new ConvexError(W.refuseNotInvited);
  await ctx.db.delete(invite._id);
  const actionId = await writePersonAudit(ctx, {
    actorId: actor._id,
    action: 'withdraw_strava_invite',
    targetType: 'user',
    targetId: userId,
    reason: typed(reason.trim()),
  });
  return { userId, actionId };
}

/** Erase their invitation with their account (the `erase` stage). */
export async function eraseStravaInvites(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  size: number,
): Promise<{ _id: Id<'stravaInvites'> }[]> {
  return await ctx.db
    .query('stravaInvites')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(size);
}

/**
 * What the re-invite's refusal reads at worst: their profile, their invitation and connections, and
 * the two lists the places are counted from. History asks it of each withdrawal it draws.
 */
const REINVITE_COST: WaveCost = {
  bytes: ROW_MAX.profile + (2 * (PLACES_READ + 1) + 2) * PLACE_ROW_BYTES,
  reads: 5,
  docs: 2 * (PLACES_READ + 1) + 3,
};

/**
 * The undos, through the forward paths, and offered only while those paths would take them: an
 * invitation is withdrawn (asking why, as a withdrawal does) while it stands; a withdrawal is invited
 * again by the invitation's own rule, so not once the places are full or the account is going.
 */
export const STRAVA_UNDO_HANDLERS = {
  invite_to_strava: {
    undoTakesAway: () => UNDO_POLICY.withdraw_strava_invite.takesAway(),
    refusalCost: () => ({ bytes: PLACE_ROW_BYTES, reads: 1 }),
    refusal: async (ctx, row) => {
      const id = ctx.db.normalizeId('profiles', row.targetId);
      return id !== null && (await stravaInviteOf(ctx, id)) !== null ? null : W.refuseNotInvited;
    },
    run: async ({ ctx, actor, row, reason }) => {
      await withdrawStravaInviteImpl(ctx, actor, {
        userId: row.targetId as Id<'profiles'>,
        reason,
      });
    },
  },
  withdraw_strava_invite: {
    undoTakesAway: () => UNDO_POLICY.invite_to_strava.takesAway(),
    refusalCost: () => REINVITE_COST,
    refusal: async (ctx, row, read) => {
      const id = ctx.db.normalizeId('profiles', row.targetId);
      const target = id === null ? null : await read.row('profile', id);
      return target === null
        ? 'This account no longer exists.'
        : inviteRefusal(await stravaGatePerson(ctx, target));
    },
    run: async ({ ctx, actor, row, reason }) => {
      await inviteToStravaImpl(ctx, actor, {
        userId: row.targetId as Id<'profiles'>,
        ...(reason.trim() ? { reason } : {}),
      });
    },
  },
} satisfies Record<'invite_to_strava' | 'withdraw_strava_invite', UndoHandler>;
