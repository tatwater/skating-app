/**
 * Writing a third-party activity connection — the one place credentials enter `activityConnections`.
 *
 * **Why this is a module and not three lines in `strava.ts`** (PR #29 review). The obvious place for
 * this code is next to the OAuth flow that produces the tokens, and that's where it was. But
 * `activityConnections` is a *provider-generic* table by design — `provider: literals(ACTIVITY_PROVIDERS)`
 * — so the second integration (Garmin, HealthKit, Whoop, …) writes the same rows from its own file,
 * with its own token exchange, and would naturally hand-roll its own copy of this. The rule below is
 * not one a second author would think to look for, because it isn't about OAuth at all.
 *
 * **The rule: a connection may not be written for an account that is being, or has been, deleted.**
 *
 * That sounds like something `requireProfile` should handle, and for every ordinary mutation it does.
 * It cannot handle this one. A connection write is *always* reached from an action holding a bare
 * `userId` rather than a caller identity, because the person is away at the provider's consent screen
 * — or, for a token refresh, because the write happens on the far side of a network round-trip. Two
 * concrete ways that goes wrong, both of which existed before this module:
 *
 * 1. The user starts a connect flow, account finalization begins, and the provider's redirect lands a
 *    second later carrying a valid code. The nonce was minted while the account was healthy.
 * 2. No callback at all: a refresh reads the connection while it exists, the erase stage drains the
 *    table during the token exchange, and the write-back finds nothing to patch and **inserts** a new
 *    row.
 *
 * `activityConnections` gets exactly one erase pass and no later deletion stage rescans it, so either
 * one leaves live OAuth credentials for an account that no longer exists — the single worst row in the
 * app to leak, since it grants continuing access to a *different* service's data.
 *
 * Reading the profile here has a second effect worth knowing: it puts this path under Convex's OCC
 * alongside every other write instead of beside it. A finalization lock committing concurrently now
 * conflicts with this mutation's read set, so the retry sees `deleting`.
 *
 * **If you are adding a provider:** call this, don't reimplement it. If your provider's shape doesn't
 * fit `storeActivityConnection`, call `canConnectAccount` and keep the refusal — the gate is the part
 * that matters, and a `false` return must abort the flow rather than be logged and ignored (see
 * `strava.completeConnect`, which reports it to the user as a failed connect).
 */

import { isWatchMaker } from '@skating/core';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { watchAdapterFor } from './watchAdapters';

/** Taken from the column rather than re-declared, so a new `ACTIVITY_PROVIDERS` value lands here free. */
type ActivityProvider = Doc<'activityConnections'>['provider'];

/** What a connection write reports back. `stored: false` ⇒ refused, and the caller must not proceed. */
export interface ConnectionWriteResult {
  stored: boolean;
  /**
   * A refresh's write found the connection changed while it was at the provider (disconnected, or
   * connected again): nothing written, and the caller tries later rather than calling it gone.
   */
  stale?: true;
}

/**
 * May this account receive a new or refreshed third-party connection?
 *
 * `false` for a profile that is gone, mid-finalization (`deleting`) or tombstoned (`deleted`). Banned
 * and suspended accounts are deliberately **allowed** here: a moderation state is reversible and its
 * gate belongs at the surfaces a banned user can reach, not on a row they already own. Deletion is the
 * one state that makes the row itself wrong.
 */
export async function canConnectAccount(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
): Promise<boolean> {
  const profile = await ctx.db.get(userId);
  if (profile === null || profile.status === 'deleting' || profile.status === 'deleted') {
    console.warn(
      `activityConnections: refusing a connection write for ${userId} (${
        profile?.status ?? 'no profile'
      })`,
    );
    return false;
  }
  return true;
}

/**
 * Store or replace one provider's connection for a user.
 *
 * Upserts on `(userId, provider)` — a re-connect updates the tokens in place rather than accumulating
 * rows, and `connectedAt` keeps the *original* connection date, since that's what a user reading
 * "connected since" means by it.
 */
export async function storeActivityConnection(
  ctx: MutationCtx,
  args: {
    userId: Id<'profiles'>;
    provider: ActivityProvider;
    externalUserId: string;
    accessToken: string;
    refreshToken: string;
    tokenExpiresAt: number;
    scopes: string[];
    /** The provider-side name to show its owner; absent ⇒ any stored one is kept. */
    externalDisplayName?: string;
    /**
     * A refresh's write: the refresh token it traded. Written only while the row still holds it, so
     * a refresh that outlived a disconnect or a reconnect never overwrites (or revokes) what came
     * after it.
     */
    replacing?: string;
  },
): Promise<ConnectionWriteResult> {
  if (!(await canConnectAccount(ctx, args.userId))) {
    // Refused (the account is going): the tokens just obtained are let go at the provider too (D482).
    await scheduleLetGo(ctx, args);
    return { stored: false };
  }

  const existing = (
    await ctx.db
      .query('activityConnections')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .collect()
  ).find((c: Doc<'activityConnections'>) => c.provider === args.provider);

  if (args.replacing !== undefined && existing?.refreshToken !== args.replacing) {
    // The tokens the stale refresh just got belong to a connection that has gone (disconnected, or
    // replaced by another athlete's): let them go too. The same athlete's are left alone, as below.
    if (existing === undefined || existing.externalUserId !== args.externalUserId) {
      await scheduleLetGo(ctx, args);
    }
    return { stored: false, stale: true };
  }

  const fields = {
    userId: args.userId,
    provider: args.provider,
    externalUserId: args.externalUserId,
    accessToken: args.accessToken,
    refreshToken: args.refreshToken,
    tokenExpiresAt: args.tokenExpiresAt,
    scopes: args.scopes,
    ...(args.externalDisplayName !== undefined
      ? { externalDisplayName: args.externalDisplayName }
      : {}),
    connectedAt: existing?.connectedAt ?? Date.now(),
  };
  // A reconnect as a different athlete replaces the first one's tokens: that athlete is let go at
  // Strava, or they would keep a place under its cap that Gli no longer counts (D482). The same
  // athlete's new tokens are left alone: revoking the old ones could end the one authorization both
  // belong to.
  if (existing && existing.externalUserId !== args.externalUserId) {
    await scheduleLetGo(ctx, existing);
    // A watch maker's skates from the account let go go with it, as at a disconnect (B09 §4.3).
    if (isWatchMaker(existing.provider)) {
      // Only what arrived before now: the new account's deliveries may land while it runs.
      await ctx.scheduler.runAfter(0, internal.deliveries.dropUnposted, {
        userId: existing.userId,
        provider: existing.provider,
        arrivedBefore: Date.now(),
      });
    }
  }
  // A connect starts the webhook's window afresh (D487): an athlete who removes Gli, connects again
  // and removes it again is checked the second time too. A refresh leaves it as it was, and so does a
  // watch maker's connect: its check may still be under way (`connections.noteLetGo`).
  let connectionId = existing?._id;
  if (existing) {
    await ctx.db.patch(existing._id, {
      ...fields,
      ...(args.replacing === undefined && !isWatchMaker(args.provider)
        ? { deauthCheckAt: undefined }
        : {}),
    });
  } else connectionId = await ctx.db.insert('activityConnections', fields);
  // A watch maker's tokens are traded for new ones before they run out (B09 §10), each store booking
  // the next.
  const trade = isWatchMaker(args.provider) ? watchAdapterFor(args.provider)?.keepFresh : undefined;
  if (trade !== undefined && connectionId !== undefined) {
    await ctx.scheduler.runAfter(trade.everyMs, internal.connections.keepFresh, {
      connectionId,
      tokenExpiresAt: args.tokenExpiresAt,
    });
  }
  return { stored: true };
}

/** A connection's provider, the person, and the credentials letting go needs. */
type LetGoRow = Pick<
  Doc<'activityConnections'>,
  'provider' | 'userId' | 'externalUserId' | 'accessToken' | 'refreshToken'
>;

/**
 * **Letting go at the provider, whichever it is** (D482, B09 §4.6): the one step a refused store, a
 * replaced connection, a disconnect and an account's erasure all take for a connection's tokens.
 * Strava's revoke (below), or a watch maker's adapter's `letGo` when one is registered, scheduled from
 * the same write so it happens only if that write commits. A provider with nothing to call is a no-op.
 */
export async function scheduleLetGo(ctx: MutationCtx, row: LetGoRow): Promise<void> {
  if (row.provider === 'strava') {
    await scheduleStravaRevoke(ctx, row);
    return;
  }
  if (!isWatchMaker(row.provider) || watchAdapterFor(row.provider) === null) return;
  if (row.accessToken === undefined && row.refreshToken === undefined) {
    console.warn(
      `activityConnections: no tokens left to let go of someone at ${row.provider} with`,
    );
    return;
  }
  // The tokens ride in the job's arguments, as Strava's revoke's do; let go, they grant nothing.
  await ctx.scheduler.runAfter(0, internal.connections.letGoAtMaker, {
    provider: row.provider,
    externalUserId: row.externalUserId,
    ...(row.accessToken !== undefined ? { accessToken: row.accessToken } : {}),
    ...(row.refreshToken !== undefined ? { refreshToken: row.refreshToken } : {}),
  });
}

/**
 * **The way credentials leave** (D482): a Strava row this transaction is deleting is revoked at
 * Strava too, so the athlete stops counting against the app's cap and the tokens die there as well
 * as here. Scheduled from the same write, so it happens only if the delete commits; best-effort, so
 * nothing Strava answers can keep the row. The refresh token is the one sent: it works after the
 * six-hour access token has lapsed, and revoking it revokes the access tokens with it.
 *
 * The token rides in the scheduled call's arguments, which Convex keeps with the job for a while
 * after it runs (dashboard eyes only, as this table is); revoked by then, it grants nothing.
 */
export async function scheduleStravaRevoke(
  ctx: MutationCtx,
  row: Pick<Doc<'activityConnections'>, 'provider' | 'userId' | 'accessToken' | 'refreshToken'>,
): Promise<void> {
  if (row.provider !== 'strava') return;
  const revoke = row.refreshToken
    ? { token: row.refreshToken, hint: 'refresh_token' as const }
    : row.accessToken
      ? { token: row.accessToken, hint: 'access_token' as const }
      : null;
  if (revoke !== null) {
    await ctx.scheduler.runAfter(0, internal.strava.revokeAtStrava, {
      ...revoke,
      userId: row.userId,
    });
  }
}
