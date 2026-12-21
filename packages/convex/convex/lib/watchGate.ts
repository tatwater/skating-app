/**
 * **The watch makers' gates** (B09 §9): who may connect a maker, and who may post from its skates.
 *
 * Two switches, each opened without the other:
 *
 * 1. **The invitation list.** While a maker's entry in `WATCH_MAKERS` says `byInvitation`, only a
 *    person an admin has invited may start or finish its connect ({@link watchConnectRefusal}, asked
 *    by `connections.begin` and again by `connections.complete`, so a withdrawal mid-flow stops the
 *    connect before any code is traded). Everyone else reads the maker as coming soon. As with the
 *    Strava gate (D481), a withdrawal never touches a connection already made.
 * 2. **Posting.** A report that carries one of the maker's skates is refused until the founder opens
 *    posting, to everyone (`postingFlag`) or to invitees only (`invitedPostingFlag`), from the Convex
 *    dashboard ({@link watchPostingRefusal}, asked where a report links its skate).
 *
 * **Built to come out.** Taking a maker's invitation check away is `byInvitation: false` on its
 * entry. Once no maker is by invitation, the table (`watchInvites`), this file's half of it, the
 * capability (`people.watch`) and the console's row can go; the audit verbs stay, so the rows
 * already written still read.
 */

import {
  isLeaving,
  isMinor,
  WATCH_WORDS as W,
  WATCH_MAKERS,
  type WatchMakerId,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { typed, writePersonAudit } from './audit';
import { ROW_MAX } from './readBudget';
import { UNDO_POLICY } from './undoPolicy';
import type { UndoHandler } from './undoTypes';

type Ctx = QueryCtx | MutationCtx;

/** Their invitation to connect this maker, or `null`. */
export function watchInviteOf(ctx: Ctx, userId: Id<'profiles'>, provider: WatchMakerId) {
  return ctx.db
    .query('watchInvites')
    .withIndex('by_user_provider', (q) => q.eq('userId', userId).eq('provider', provider))
    .first();
}

function gone(profile: Doc<'profiles'> | null): boolean {
  return (
    profile === null ||
    profile.status === 'deleted' ||
    profile.status === 'deleting' ||
    isLeaving(profile)
  );
}

/**
 * **The connect gate.** Why this person may not start or finish a connect to this maker, or `null`
 * when they may: an account on its way out may not; a minor may not, since a skate from a watch is
 * only ever an invitation to write a report, which a minor can't post (D41, the founder's answer 6);
 * and while the maker is by invitation, only an invited person may.
 */
export async function watchConnectRefusal(
  ctx: Ctx,
  profile: Doc<'profiles'> | null,
  provider: WatchMakerId,
  now: number,
): Promise<string | null> {
  if (profile === null || gone(profile)) return W.leaving;
  if (isMinor(profile.dateOfBirth, now)) return W.minor;
  const maker = WATCH_MAKERS[provider];
  if (!maker.byInvitation) return null;
  return (await watchInviteOf(ctx, profile._id, provider)) !== null
    ? null
    : W.notInvited(maker.brand);
}

/** A flag's value, a missing row read as off (D240). */
async function flagOn(ctx: Ctx, key: (typeof WATCH_MAKERS)[WatchMakerId]['postingFlag']) {
  const row = await ctx.db
    .query('featureFlags')
    .withIndex('by_key', (q) => q.eq('key', key))
    .first();
  return row?.enabled ?? false;
}

/**
 * **The posting switch.** Why this person may not post a report carrying one of this maker's
 * skates, or `null` when they may: posting is open to everyone, or open to invitees and they are on
 * the maker's list. Both flags off (no rows, the default), nobody may.
 */
export async function watchPostingRefusal(
  ctx: Ctx,
  userId: Id<'profiles'>,
  provider: WatchMakerId,
): Promise<string | null> {
  const maker = WATCH_MAKERS[provider];
  if (await flagOn(ctx, maker.postingFlag)) return null;
  if ((await flagOn(ctx, maker.invitedPostingFlag)) && (await watchInviteOf(ctx, userId, provider)))
    return null;
  return W.postingClosed(maker.brand);
}

/** What an admin's row on a person's page reads, per maker. */
export interface WatchGatePerson {
  provider: WatchMakerId;
  brand: string;
  /** Whether the maker is by invitation at all: when it isn't, the row has nothing to offer. */
  byInvitation: boolean;
  invited: boolean;
  invitedAt: number | null;
  connected: boolean;
  /** On their way out: an invitation is refused. */
  leaving: boolean;
}

export async function watchGatePerson(
  ctx: Ctx,
  target: Doc<'profiles'>,
  provider: WatchMakerId,
): Promise<WatchGatePerson> {
  const invite = await watchInviteOf(ctx, target._id, provider);
  const connections = await ctx.db
    .query('activityConnections')
    .withIndex('by_user', (q) => q.eq('userId', target._id))
    .take(ROW_CAP);
  const maker = WATCH_MAKERS[provider];
  return {
    provider,
    brand: maker.brand,
    byInvitation: maker.byInvitation,
    invited: invite !== null,
    invitedAt: invite?.invitedAt ?? null,
    connected: connections.some((c) => c.provider === provider),
    leaving: gone(target),
  };
}

/** A person's connections read at most: one per provider, far fewer than this. */
const ROW_CAP = 50;

/** Why an invitation would be refused for them now, or `null`: one rule for the write and its undo. */
export function watchInviteRefusal(facts: WatchGatePerson): string | null {
  if (!facts.byInvitation) return W.refuseNotByInvitation(facts.brand);
  if (facts.leaving) return W.refuseLeaving;
  if (facts.invited) return W.refuseAlready(facts.brand);
  return null;
}

/** Invite them to connect this maker. Asks no reason (giving something asks none, D226). */
export async function inviteToWatchImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { userId, provider, reason }: { userId: Id<'profiles'>; provider: WatchMakerId; reason?: string },
): Promise<{ userId: Id<'profiles'>; actionId: Id<'moderationActions'> }> {
  const target = await ctx.db.get(userId);
  if (!target) throw new ConvexError('User not found');
  const refused = watchInviteRefusal(await watchGatePerson(ctx, target, provider));
  if (refused !== null) throw new ConvexError(refused);
  await ctx.db.insert('watchInvites', {
    userId,
    provider,
    invitedAt: Date.now(),
    invitedBy: actor._id,
  });
  const actionId = await writePersonAudit(ctx, {
    actorId: actor._id,
    action: 'invite_to_watch',
    targetType: 'user',
    targetId: userId,
    reason: typed(reason?.trim() || W.invitedReason(WATCH_MAKERS[provider].brand)),
    metadata: { provider },
  });
  return { userId, actionId };
}

/**
 * Withdraw their invitation. A connection they already made stays (they disconnect it themselves);
 * they just can't connect again. Taking it away asks a reason (D226).
 */
export async function withdrawWatchInviteImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { userId, provider, reason }: { userId: Id<'profiles'>; provider: WatchMakerId; reason: string },
): Promise<{ userId: Id<'profiles'>; actionId: Id<'moderationActions'> }> {
  if (reason.trim().length === 0) throw new ConvexError('A reason is required');
  const invite = await watchInviteOf(ctx, userId, provider);
  if (invite === null) throw new ConvexError(W.refuseNotInvited(WATCH_MAKERS[provider].brand));
  await ctx.db.delete(invite._id);
  const actionId = await writePersonAudit(ctx, {
    actorId: actor._id,
    action: 'withdraw_watch_invite',
    targetType: 'user',
    targetId: userId,
    reason: typed(reason.trim()),
    metadata: { provider },
  });
  return { userId, actionId };
}

/** Erase their invitations with their account (the `erase` stage). */
export async function eraseWatchInvites(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  size: number,
): Promise<{ _id: Id<'watchInvites'> }[]> {
  return await ctx.db
    .query('watchInvites')
    .withIndex('by_user_provider', (q) => q.eq('userId', userId))
    .take(size);
}

/** The maker an audit row names in its metadata, when it is one. */
function providerOf(row: Doc<'moderationActions'>): WatchMakerId | null {
  const provider = (row.metadata as { provider?: unknown } | undefined)?.provider;
  return typeof provider === 'string' && Object.hasOwn(WATCH_MAKERS, provider)
    ? (provider as WatchMakerId)
    : null;
}

/** A row of either list at its largest: ids, a date, and a connection's tokens and scopes. */
const ROW_BYTES = 4 * 1024;

/**
 * The undos, through the forward paths, offered only while those paths would take them: an
 * invitation is withdrawn (asking why) while it stands; a withdrawal is invited again by the
 * invitation's own rule.
 */
export const WATCH_UNDO_HANDLERS = {
  invite_to_watch: {
    undoTakesAway: () => UNDO_POLICY.withdraw_watch_invite.takesAway(),
    refusalCost: () => ({ bytes: ROW_BYTES, reads: 1 }),
    refusal: async (ctx, row) => {
      const id = ctx.db.normalizeId('profiles', row.targetId);
      const provider = providerOf(row);
      if (id === null || provider === null) return 'This invitation can’t be read.';
      return (await watchInviteOf(ctx, id, provider)) !== null
        ? null
        : W.refuseNotInvited(WATCH_MAKERS[provider].brand);
    },
    run: async ({ ctx, actor, row, reason }) => {
      const provider = providerOf(row);
      if (provider === null) throw new ConvexError('This invitation can’t be read.');
      await withdrawWatchInviteImpl(ctx, actor, {
        userId: row.targetId as Id<'profiles'>,
        provider,
        reason,
      });
    },
  },
  withdraw_watch_invite: {
    undoTakesAway: () => UNDO_POLICY.invite_to_watch.takesAway(),
    refusalCost: () => ({
      bytes: ROW_MAX.profile + (ROW_CAP + 2) * ROW_BYTES,
      reads: 3,
      docs: ROW_CAP + 2,
    }),
    refusal: async (ctx, row, read) => {
      const id = ctx.db.normalizeId('profiles', row.targetId);
      const provider = providerOf(row);
      if (provider === null) return 'This invitation can’t be read.';
      const target = id === null ? null : await read.row('profile', id);
      return target === null
        ? 'This account no longer exists.'
        : watchInviteRefusal(await watchGatePerson(ctx, target, provider));
    },
    run: async ({ ctx, actor, row, reason }) => {
      const provider = providerOf(row);
      if (provider === null) throw new ConvexError('This invitation can’t be read.');
      await inviteToWatchImpl(ctx, actor, {
        userId: row.targetId as Id<'profiles'>,
        provider,
        ...(reason.trim() ? { reason } : {}),
      });
    },
  },
} satisfies Record<'invite_to_watch' | 'withdraw_watch_invite', UndoHandler>;
