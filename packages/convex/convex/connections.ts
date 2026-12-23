/**
 * **Connecting a watch maker** (B09 §4.6): the provider-neutral connect, status and disconnect, each
 * taking the maker. Strava keeps its own (`strava.ts`); every watch maker goes through these, and
 * only its adapter (`lib/watchAdapters`) knows the maker's sign-in.
 *
 * **The flow.** `begin` mints a single-use state (and a PKCE verifier when the maker's sign-in takes
 * one) and answers the maker's sign-in address. The maker sends the person back to the website's
 * `/<maker>/callback` page, which calls `complete` **as the signed-in person**: the state is taken
 * only by the person who minted it, so a sign-in begun by someone else can never land on this
 * account (the account-linking attack `core/oauthSession.ts` describes, closed by the caller rather
 * than by a cookie). Both steps ask the gate again (`lib/watchGate`): an account on its way out, a
 * minor, and while the maker is by invitation, anyone not invited, are refused.
 *
 * With no adapter registered for a maker, or no credentials for it on this deployment, `begin`
 * answers "not available" and nothing is ever sent anywhere.
 *
 * **Kept fresh** (`keepFresh`): a maker's refresh token can run out while someone isn't skating, and
 * with it the way to let go of them there. Each store of a connection's tokens books their next
 * trade, so there is no sweep and no cron.
 */

import { isWatchMaker, WATCH_WORDS as W, WATCH_MAKERS, type WatchMakerId } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from './_generated/server';
import { scheduleLetGo, storeActivityConnection } from './lib/activityConnections';
import { getCurrentProfile, requireContributor, requireProfile } from './lib/auth';
import { ACCOUNT_BOUND_TRACK_PROVIDERS } from './lib/enums';
import { literals } from './lib/validators';
import { watchAdapterFor, watchRedirectUri } from './lib/watchAdapters';
import { watchConnectRefusal, watchInviteOf } from './lib/watchGate';

const maker = literals(ACCOUNT_BOUND_TRACK_PROVIDERS);

/** How long a begun sign-in may take: Strava's fifteen minutes. */
export const WATCH_STATE_TTL_MS = 15 * 60 * 1000;

/** Base64url without padding (RFC 7636 §A). */
function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A PKCE verifier (43 characters of 32 random bytes) and its S256 challenge. */
export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

/**
 * **Begin a connect.** Asks the gate, then mints the state and answers where to send the person.
 * A refusal is thrown with its words, which the settings row shows as a toast.
 */
export const begin = mutation({
  args: { provider: maker },
  handler: async (ctx, { provider }): Promise<{ authorizeUrl: string }> => {
    const profile = await requireContributor(ctx);
    const now = Date.now();
    const refused = await watchConnectRefusal(ctx, profile, provider, now);
    if (refused !== null) throw new ConvexError(refused);
    const adapter = watchAdapterFor(provider);
    if (adapter === null) throw new ConvexError(W.notAvailable(WATCH_MAKERS[provider].brand));
    // Two UUIDs, as Strava's nonce: far more than a guess could cover in fifteen minutes.
    const state = `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, '');
    const pkce = adapter.usesPkce ? await pkcePair() : null;
    await ctx.db.insert('oauthStates', {
      state,
      userId: profile._id,
      provider,
      ...(pkce !== null ? { codeVerifier: pkce.verifier } : {}),
      expiresAt: now + WATCH_STATE_TTL_MS,
      createdAt: now,
    });
    return {
      authorizeUrl: adapter.authorizeUrl({
        state,
        redirectUri: watchRedirectUri(provider),
        ...(pkce !== null ? { codeChallenge: pkce.challenge } : {}),
      }),
    };
  },
});

/** Why a connect didn't finish, as the callback page words it. */
export type ConnectFailure = 'session' | 'refused' | 'declined' | 'failed';

/**
 * Internal: **take a begun sign-in's state**, as the signed-in caller (an action's `runMutation`
 * carries its auth). Single-use: deleted whatever happens next. Answers the verifier, or why not:
 * no such state, someone else's, expired, or the gate now refuses them.
 */
export const takeState = internalMutation({
  args: { provider: maker, state: v.string() },
  handler: async (
    ctx,
    { provider, state },
  ): Promise<
    | { ok: true; userId: Id<'profiles'>; codeVerifier: string | null }
    | { ok: false; reason: ConnectFailure; words?: string }
  > => {
    const profile = await getCurrentProfile(ctx);
    const row = await ctx.db
      .query('oauthStates')
      .withIndex('by_state', (q) => q.eq('state', state))
      .unique();
    if (row === null || row.provider !== provider) return { ok: false, reason: 'session' };
    // Another person's sign-in is left for them (and its fifteen minutes): taking it would let anyone
    // holding a state burn it.
    if (profile === null || row.userId !== profile._id) return { ok: false, reason: 'session' };
    await ctx.db.delete(row._id);
    const now = Date.now();
    if (row.expiresAt < now) return { ok: false, reason: 'session' };
    const refused = await watchConnectRefusal(ctx, profile, provider, now);
    if (refused !== null) return { ok: false, reason: 'refused', words: refused };
    return { ok: true, userId: profile._id, codeVerifier: row.codeVerifier ?? null };
  },
});

/** Internal: store the connection a completed sign-in made (`storeActivityConnection`). */
export const storeConnection = internalMutation({
  args: {
    userId: v.id('profiles'),
    provider: maker,
    externalUserId: v.string(),
    accessToken: v.string(),
    refreshToken: v.string(),
    tokenExpiresAt: v.number(),
    scopes: v.array(v.string()),
    externalDisplayName: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ stored: boolean; words?: string }> => {
    // Asked a last time in the write itself: an invitation withdrawn while the code was traded.
    const profile = await ctx.db.get(args.userId);
    if ((await watchConnectRefusal(ctx, profile, args.provider, Date.now())) !== null) {
      await scheduleLetGo(ctx, args);
      return { stored: false };
    }
    // One maker account, one Gli account: a delivery names the maker's account, and must reach one
    // person. Nothing is let go, since the maker's authorization is the other person's too.
    const held = await ctx.db
      .query('activityConnections')
      .withIndex('by_provider_external', (q) =>
        q.eq('provider', args.provider).eq('externalUserId', args.externalUserId),
      )
      .take(5);
    if (held.some((c) => c.userId !== args.userId)) {
      return { stored: false, words: W.connectedElsewhere(WATCH_MAKERS[args.provider].brand) };
    }
    return await storeActivityConnection(ctx, args);
  },
});

/**
 * **Finish a connect**, from the callback page as the signed-in person. Never throws for the flow
 * itself: the person is on a redirect, and the page shows why it didn't connect.
 */
export const complete = action({
  args: { provider: maker, state: v.string(), code: v.string() },
  handler: async (
    ctx,
    { provider, state, code },
  ): Promise<{ ok: true } | { ok: false; reason: ConnectFailure; words?: string }> => {
    const taken = await ctx.runMutation(internal.connections.takeState, { provider, state });
    if (!taken.ok) return taken;
    const adapter = watchAdapterFor(provider);
    if (adapter === null) return { ok: false, reason: 'failed' };
    let account: Awaited<ReturnType<typeof adapter.completeConnect>>;
    try {
      account = await adapter.completeConnect({
        code,
        redirectUri: watchRedirectUri(provider),
        ...(taken.codeVerifier !== null ? { codeVerifier: taken.codeVerifier } : {}),
      });
    } catch {
      console.warn(`connections: completing a ${provider} sign-in failed`);
      return { ok: false, reason: 'failed' };
    }
    if ('refused' in account) return { ok: false, reason: account.refused };
    const stored = await ctx.runMutation(internal.connections.storeConnection, {
      userId: taken.userId,
      provider,
      ...account,
    });
    return stored.stored
      ? { ok: true }
      : {
          ok: false,
          reason: 'refused',
          ...(stored.words !== undefined ? { words: stored.words } : {}),
        };
  },
});

/** What the settings row reads about one maker. Never a token. */
export interface ConnectionStatus {
  provider: WatchMakerId;
  brand: string;
  /** An adapter is registered and has its credentials: a connect can begin at all. */
  available: boolean;
  connected: boolean;
  connectedAt: number | null;
  /** Their own name at the maker, when it gave one. */
  accountName: string | null;
  /** May they begin a connect now: `null`, or the words of why not (*Coming soon* when uninvited). */
  refusal: string | null;
  /** On the invitation list, while the maker is by invitation. */
  invited: boolean;
}

/** **The signed-in person's connection to a maker**, for its settings row. */
export const status = query({
  args: { provider: maker },
  handler: async (ctx, { provider }): Promise<ConnectionStatus | null> => {
    const profile = await getCurrentProfile(ctx);
    if (profile === null) return null;
    const rows = await ctx.db
      .query('activityConnections')
      .withIndex('by_user', (q) => q.eq('userId', profile._id))
      .take(20);
    const row = rows.find((c) => c.provider === provider);
    return {
      provider,
      brand: WATCH_MAKERS[provider].brand,
      available: watchAdapterFor(provider) !== null,
      connected: row !== undefined,
      connectedAt: row?.connectedAt ?? null,
      accountName: row?.externalDisplayName ?? null,
      refusal: await watchConnectRefusal(ctx, profile, provider, Date.now()),
      invited: (await watchInviteOf(ctx, profile._id, provider)) !== null,
    };
  },
});

/**
 * **Disconnect a maker** (B09 §4.3): the connection goes in this write, the maker is told (best
 * effort, `scheduleLetGo`), and every skate of theirs from it that isn't on a posted report is
 * deleted. Posted ones stay with their reports.
 */
export const disconnect = mutation({
  args: { provider: maker },
  handler: async (ctx, { provider }): Promise<{ disconnected: boolean }> => {
    const profile = await requireProfile(ctx);
    const rows = await ctx.db
      .query('activityConnections')
      .withIndex('by_user', (q) => q.eq('userId', profile._id))
      .take(20);
    const mine = rows.filter((c) => c.provider === provider);
    for (const row of mine) {
      await ctx.db.delete(row._id);
      await scheduleLetGo(ctx, row);
    }
    await ctx.scheduler.runAfter(0, internal.deliveries.dropUnposted, {
      userId: profile._id,
      provider,
      arrivedBefore: Date.now(),
    });
    return { disconnected: mine.length > 0 };
  },
});

/**
 * Internal: **tell the maker we let go** (a disconnect, a replaced or refused connection, an
 * erasure), through its adapter. Best-effort: the row is already gone, and nothing the maker
 * answers brings it back. Logs the maker and that it failed, never a token.
 */
export const letGoAtMaker = internalAction({
  args: {
    provider: maker,
    externalUserId: v.string(),
    accessToken: v.optional(v.string()),
    refreshToken: v.optional(v.string()),
  },
  handler: async (_ctx, { provider, ...tokens }): Promise<{ ok: boolean }> => {
    const adapter = watchAdapterFor(provider);
    if (adapter === null) return { ok: false };
    try {
      await adapter.letGo(tokens);
      return { ok: true };
    } catch {
      console.warn(`connections: letting go at ${provider} failed`);
      return { ok: false };
    }
  },
});

/**
 * Internal: the access token of the connection a maker's id names, while it is live; `null` for no
 * connection or a lapsed token. For asking the maker whether the person has really let go
 * (`lib/watchNotifyRoute`).
 */
export const liveToken = internalQuery({
  args: { provider: maker, externalUserId: v.string() },
  handler: async (ctx, { provider, externalUserId }): Promise<string | null> => {
    const row = await ctx.db
      .query('activityConnections')
      .withIndex('by_provider_external', (q) =>
        q.eq('provider', provider).eq('externalUserId', externalUserId),
      )
      .first();
    return row?.accessToken !== undefined && (row.tokenExpiresAt ?? 0) > Date.now()
      ? row.accessToken
      : null;
  },
});

/** How long after a trade that didn't come off the next is tried. */
const KEEP_FRESH_RETRY_MS = 24 * 60 * 60 * 1000;

/**
 * Internal: **a connection's tokens are due to be traded** (booked by `storeActivityConnection`).
 * Names the tokens by when they lapse, so a job for tokens since replaced, or for a connection that
 * has gone, does nothing. Books its own next try before it starts, so a trade that fails or never
 * finishes is tried again tomorrow; one that comes off replaces the tokens, and that try finds them
 * gone.
 */
export const keepFresh = internalMutation({
  args: { connectionId: v.id('activityConnections'), tokenExpiresAt: v.number() },
  handler: async (ctx, args): Promise<{ due: boolean }> => {
    const row = await ctx.db.get(args.connectionId);
    if (row === null || row.tokenExpiresAt !== args.tokenExpiresAt) return { due: false };
    await ctx.scheduler.runAfter(KEEP_FRESH_RETRY_MS, internal.connections.keepFresh, args);
    await ctx.scheduler.runAfter(0, internal.connections.tradeTokens, {
      connectionId: args.connectionId,
    });
    return { due: true };
  },
});

/** Internal: a connection as its trade needs it. */
export const forTrade = internalQuery({
  args: { connectionId: v.id('activityConnections') },
  handler: async (ctx, { connectionId }) => {
    const row = await ctx.db.get(connectionId);
    if (row === null || !isWatchMaker(row.provider) || row.refreshToken === undefined) return null;
    const { userId, provider, externalUserId, refreshToken, scopes } = row;
    return { userId, provider, externalUserId, refreshToken, scopes };
  },
});

/** Internal: {@link keepFresh}'s trade at the maker. A token the maker refuses ends the connection. */
export const tradeTokens = internalAction({
  args: { connectionId: v.id('activityConnections') },
  handler: async (ctx, args): Promise<{ outcome: 'fresh' | 'stale' | 'lost' | 'failed' }> => {
    const held = await ctx.runQuery(internal.connections.forTrade, args);
    if (held === null) return { outcome: 'stale' };
    const { provider, externalUserId, refreshToken } = held;
    const trade = watchAdapterFor(provider)?.keepFresh;
    if (trade === undefined) return { outcome: 'failed' };
    let fresh: Awaited<ReturnType<typeof trade.refresh>>;
    try {
      fresh = await trade.refresh(refreshToken);
    } catch {
      console.warn(`connections: refreshing at ${provider} failed`);
      return { outcome: 'failed' };
    }
    if (fresh === 'lost') {
      await ctx.runMutation(internal.deliveries.forgetConnection, {
        provider,
        externalUserId,
        holding: refreshToken,
      });
      return { outcome: 'lost' };
    }
    const stored = await ctx.runMutation(internal.connections.storeFresh, {
      ...held,
      ...fresh,
      replacing: refreshToken,
    });
    return { outcome: stored ? 'fresh' : 'stale' };
  },
});

/** Internal: a trade's new tokens, written only while the row holds the one it traded. */
export const storeFresh = internalMutation({
  args: {
    userId: v.id('profiles'),
    provider: maker,
    externalUserId: v.string(),
    accessToken: v.string(),
    refreshToken: v.string(),
    tokenExpiresAt: v.number(),
    scopes: v.array(v.string()),
    replacing: v.string(),
  },
  handler: async (ctx, args): Promise<boolean> => (await storeActivityConnection(ctx, args)).stored,
});
