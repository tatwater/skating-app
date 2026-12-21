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
import { UNDO_POLICY } from './undoPolicy';
import type { UndoHandler } from './undoTypes';

/** How many athletes Strava lets Gli connect before it reviews the app. */
export const STRAVA_ATHLETE_CAP = 10;

/**
 * Rows a count of the places reads at most, from each table. Far above the cap: the invitations
 * can't pass it, and Strava itself refuses an eleventh athlete. A count that would read past it is
 * no count, and an invitation is refused rather than made on a guess.
 */
export const PLACES_READ = 200;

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
  // `activityConnections` has no index by provider, and every row in it today is a Strava one.
  const connections = await ctx.db.query('activityConnections').take(PLACES_READ + 1);
  if (invites.length > PLACES_READ || connections.length > PLACES_READ) return null;
  const people = new Set<string>(invites.map((i) => i.userId));
  for (const c of connections) if (c.provider === 'strava') people.add(c.userId);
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
  const facts = await stravaGatePerson(ctx, target);
  if (facts.leaving) throw new ConvexError(W.refuseLeaving);
  if (facts.invited) throw new ConvexError(W.refuseAlready);
  if (facts.full) {
    throw new ConvexError(
      facts.used === null ? W.refuseUncounted : W.refuseFull(STRAVA_ATHLETE_CAP),
    );
  }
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
 * The undos, through the forward paths: an invitation is withdrawn (asking why, as a withdrawal
 * does), a withdrawal invited again — refused, by the invitation's own rules, once the places are
 * full.
 */
export const STRAVA_UNDO_HANDLERS = {
  invite_to_strava: {
    undoTakesAway: () => UNDO_POLICY.withdraw_strava_invite.takesAway(),
    run: async ({ ctx, actor, row, reason }) => {
      await withdrawStravaInviteImpl(ctx, actor, {
        userId: row.targetId as Id<'profiles'>,
        reason,
      });
    },
  },
  withdraw_strava_invite: {
    undoTakesAway: () => UNDO_POLICY.invite_to_strava.takesAway(),
    run: async ({ ctx, actor, row, reason }) => {
      await inviteToStravaImpl(ctx, actor, {
        userId: row.targetId as Id<'profiles'>,
        ...(reason.trim() ? { reason } : {}),
      });
    },
  },
} satisfies Record<'invite_to_strava' | 'withdraw_strava_invite', UndoHandler>;
