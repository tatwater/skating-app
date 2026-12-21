/**
 * **C — Strava push** (Phase 08): upload a skater's own recorded activity to their own Strava account.
 *
 * This is the *only* legal direction. Strava's Nov-2024 API terms forbid displaying one athlete's
 * Strava data to any other user — even public data, even to no one but its owner's friends — and ban
 * AI/ML over it (L7). So we never **read** tracks from Strava; every path we draw came from our own
 * recorder. What we do here is the canonical complementary integration Strava explicitly permits and
 * that Garmin/Wahoo/COROS all do: write a user's own workout to their own account.
 *
 * It exists for adoption, not for data. A skater who has to choose between recording here and keeping
 * their Strava stats will choose Strava — so we remove the choice. **Record once, get both.**
 *
 * Three pieces:
 *  - **OAuth** (`beginConnect` → the `http.ts` callback → `completeConnect`), with the `state` nonce
 *    that binds an unauthenticated redirect back to a real user.
 *  - **Token refresh** — net-new for this repo; every other integration uses a static key, but Strava
 *    hands out 6-hour access tokens, so every upload has to be prepared to refresh first.
 *  - **Upload + poll** — `POST /uploads` is asynchronous: it returns an upload id, and the activity id
 *    appears seconds later. We poll, with a ceiling, and surface Strava's own error text (notably its
 *    duplicate rejection, which is the expected outcome when a watch already uploaded the same skate).
 *
 * **By invitation, for now** (D481): Strava caps Gli at ten athletes until it reviews the app, so a
 * connect is open only to a person an admin invited (`lib/stravaGate`, asked by `beginConnect` and
 * again by `consumeOAuthState`). An existing connection is never touched by the gate.
 *
 * **Letting go, at Strava too** (D482): a disconnect, an account's erasure and a lost authorization
 * each delete the row here *and* revoke the token at Strava (`lib/activityConnections`'
 * `scheduleStravaRevoke`), best-effort, so the athlete stops counting against the cap. When a refresh
 * or a push learns Strava has let go of Gli (the athlete removed it in Strava's settings), the row is
 * deleted and the push says so (`STRAVA_AUTHORIZATION_LOST`). Strava's deauthorization webhook
 * (D487, `stravaWebhook.ts`) asks the same question at once, through {@link refreshConnection}, when
 * Strava says an athlete removed Gli, so a dead row doesn't wait for a push that may never come.
 *
 * Everything degrades quietly when `STRAVA_CLIENT_ID` / `STRAVA_CLIENT_SECRET` are unset — the same
 * posture `isochrones.ts` takes with `ORS_API_KEY`. A missing key disables the feature; it never
 * breaks a recording, because the activity is already ours the moment it's ingested.
 */

import {
  accountBoundPushRefusal,
  isSafeOAuthRedirect,
  type OAuthFailureReason,
  STRAVA_AUTHORIZATION_LOST,
  stravaAccountUrl,
  type TrackPoint,
  toGpx,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { LineString } from 'geojson';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import {
  type ActionCtx,
  action,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  query,
} from './_generated/server';
import { scheduleStravaRevoke, storeActivityConnection } from './lib/activityConnections';
import { requireContributor, requireProfile } from './lib/auth';
import { stravaConnectRefusal, stravaInviteOf } from './lib/stravaGate';
import { type ChainPage, type ChainPageResult, runChainTick } from './retentionChain';

const STRAVA_AUTHORIZE_URL = 'https://www.strava.com/oauth/authorize';
const STRAVA_TOKEN_URL = 'https://www.strava.com/oauth/token';
const STRAVA_UPLOAD_URL = 'https://www.strava.com/api/v3/uploads';
const STRAVA_ACTIVITY_URL = 'https://www.strava.com/api/v3/activities';
/**
 * Strava's revoke endpoint (<https://developers.strava.com/docs/authentication/>, *Deauthorization*):
 * HTTP Basic with the app's id and secret, the token in a form body. "Revoking a refresh token will
 * also revoke any associated access tokens", it answers 200 "whether or not the token was found", and
 * a 503 is "safe to retry". It replaces the older `/oauth/deauthorize`, which stops on 2027-06-01.
 */
const STRAVA_REVOKE_URL = 'https://www.strava.com/oauth/revoke';

/**
 * A revoke that got no answer, a 429 or a 5xx is tried this many times in all, a minute further apart
 * each time (about ten minutes end to end). Strava says a 503 is "safe to retry"; a revoke of a token
 * it no longer knows answers 200 all the same, so a retry can never do harm at Strava.
 */
const REVOKE_ATTEMPTS = 5;
const REVOKE_RETRY_MS = 60_000;

/**
 * `activity:write` to upload, `read` for the athlete identity we store as `externalUserId`.
 * Deliberately nothing more: we have no use for reading anyone's activities, and asking for a scope
 * we can't legally act on would be both misleading on the consent screen and pointless.
 */
const STRAVA_SCOPES = 'read,activity:write';

/** A connect nonce is single-use and short-lived — long enough to sign in to Strava, no longer. */
const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;

/** Refresh a token this long before it actually expires, so an upload never races the boundary. */
const TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;

/** Strava's upload processing is usually < 2 s; poll at 1 s and give up well before an action times out. */
const UPLOAD_POLL_INTERVAL_MS = 1000;
const UPLOAD_POLL_MAX_ATTEMPTS = 20;

export function stravaConfigured(): boolean {
  return Boolean(process.env.STRAVA_CLIENT_ID && process.env.STRAVA_CLIENT_SECRET);
}

// ─────────────────────────────────────────────────────────────────────────────
// Connect (OAuth)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Start a connect flow: mint a single-use state nonce bound to the signed-in user, and return the URL
 * the app should open.
 *
 * **That URL is ours, not Strava's** — `/strava/start`, which sets the browser-session cookie and
 * *then* forwards to Strava. Handing out Strava's URL directly is what made the account-linking
 * attack possible: the nonce alone proves "some signed-in user began a flow", not "the person now
 * approving on Strava is that user". See `core/oauthSession.ts` for the full shape of that attack.
 */
export const beginConnect = mutation({
  args: { redirectTo: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const profile = await requireContributor(ctx);
    if (!stravaConfigured()) {
      throw new ConvexError('Strava is not configured on this deployment');
    }
    // The Strava gate (D481): only an invited person may connect, for now.
    const notInvited = await stravaConnectRefusal(ctx, profile._id);
    if (notInvited !== null) throw new ConvexError(notInvited);
    // Validate the return target here, at mint time, as well as in the callback: an unsafe target
    // should never reach the database in the first place, and rejecting it where the client supplies
    // it gives a real error instead of a silent fallback three redirects later.
    if (
      args.redirectTo !== undefined &&
      !isSafeOAuthRedirect(args.redirectTo, process.env.WEB_APP_URL)
    ) {
      throw new ConvexError('Unsafe redirect target');
    }
    const now = Date.now();
    // `crypto.randomUUID` is available in the Convex runtime; two of them make a nonce with far more
    // entropy than a guessing attack could cover inside the 15-minute window.
    const state = `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, '');
    await ctx.db.insert('oauthStates', {
      state,
      userId: profile._id,
      provider: 'strava',
      ...(args.redirectTo !== undefined ? { redirectTo: args.redirectTo } : {}),
      expiresAt: now + OAUTH_STATE_TTL_MS,
      createdAt: now,
    });

    // Our own start route — it binds the browser before anyone reaches Strava.
    return { connectUrl: `${process.env.CONVEX_SITE_URL}/strava/start?state=${state}` };
  },
});

/**
 * Strava's consent URL for a minted state. Built here (not in `beginConnect`) because only
 * `/strava/start` sends anyone there now, and having one construction site keeps the `redirect_uri`
 * we send from drifting away from the route that actually receives it.
 */
export function stravaAuthorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.STRAVA_CLIENT_ID as string,
    redirect_uri: `${process.env.CONVEX_SITE_URL}/strava/callback`,
    response_type: 'code',
    approval_prompt: 'auto',
    scope: STRAVA_SCOPES,
    state,
  });
  return `${STRAVA_AUTHORIZE_URL}?${params.toString()}`;
}

/** How long the browser-session cookie lives — the state TTL, in seconds. */
export const OAUTH_STATE_TTL_SECONDS = OAUTH_STATE_TTL_MS / 1000;

/**
 * Internal: does this state exist and is it still live? **Does not consume it** — `/strava/start`
 * runs before the user has even seen Strava's consent screen, so burning the nonce here would make
 * every flow fail at the callback. Only the callback consumes.
 */
export const peekOAuthState = internalQuery({
  args: { state: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query('oauthStates')
      .withIndex('by_state', (q) => q.eq('state', args.state))
      .unique();
    // A Google Photos nonce (A10-8) shares the table and is never a Strava one.
    if (row?.provider !== 'strava' || row.expiresAt < Date.now()) return null;
    return { ok: true as const };
  },
});

/**
 * Internal: consume a state nonce, returning whose flow it was. Single-use — deleted on read.
 *
 * The Strava gate's second check (D481): a person whose invitation was withdrawn since they began is
 * refused here, before the code is traded for a token (`notInvited`).
 */
export const consumeOAuthState = internalMutation({
  args: { state: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query('oauthStates')
      .withIndex('by_state', (q) => q.eq('state', args.state))
      .unique();
    if (row?.provider !== 'strava') return null;
    await ctx.db.delete(row._id); // single-use, whatever happens next
    if (row.expiresAt < Date.now()) return null;
    const notInvited = (await stravaConnectRefusal(ctx, row.userId)) !== null;
    return {
      userId: row.userId,
      redirectTo: row.redirectTo ?? null,
      ...(notInvited ? { notInvited: true as const } : {}),
    };
  },
});

/**
 * Internal: store (or replace) a user's Strava connection. Tokens are SERVER-ONLY, never returned.
 *
 * The write itself — and the account-deletion gate that has to guard it — lives in
 * `lib/activityConnections`, because `activityConnections` is a provider-generic table and the next
 * integration would otherwise hand-roll this and re-lose the gate. **`stored: false` means refused,
 * and callers must treat it as a failure**, not as a write they can shrug at; see that module.
 */
export const storeConnection = internalMutation({
  args: {
    userId: v.id('profiles'),
    externalUserId: v.string(),
    accessToken: v.string(),
    refreshToken: v.string(),
    tokenExpiresAt: v.number(),
    scopes: v.array(v.string()),
    externalDisplayName: v.optional(v.string()),
    /** A refresh's write: the refresh token it traded (`storeActivityConnection`). */
    replacing: v.optional(v.string()),
  },
  handler: (ctx, args) => storeActivityConnection(ctx, { ...args, provider: 'strava' }),
});

/** The shape of Strava's token endpoint response (the fields we use). */
interface StravaTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_at: number; // epoch SECONDS
  /**
   * The summary athlete the authorization-code exchange returns under the `read` scope we already
   * request (a refresh returns none). `firstname`/`lastname` are its display name.
   */
  athlete?: { id: number; firstname?: string; lastname?: string };
}

/** "Ada Lovelace" from the exchange's summary athlete, or `undefined` when it carried no name. */
export function stravaAthleteName(athlete: StravaTokenResponse['athlete']): string | undefined {
  const name = [athlete?.firstname, athlete?.lastname]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(' ');
  return name.length > 0 ? name.slice(0, 120) : undefined;
}

/** A refused token request: what to log, and whether Strava said the refresh token is no good. */
interface TokenRefusal {
  error: string;
  /** The refresh token itself was refused: the athlete has let go of Gli (see {@link refreshLost}). */
  lost: boolean;
}

/** Exchange an authorization code (or a refresh token) for a token pair. */
async function requestTokens(
  body: Record<string, string>,
): Promise<StravaTokenResponse | TokenRefusal> {
  try {
    const res = await fetch(STRAVA_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: process.env.STRAVA_CLIENT_ID,
        client_secret: process.env.STRAVA_CLIENT_SECRET,
        ...body,
      }),
    });
    if (!res.ok) {
      const faults = stravaFaults(await res.json().catch(() => null));
      return {
        error: `Strava token request failed: ${res.status}${faults.length > 0 ? ` (${faults.map(faultWords).join('; ')})` : ''}`,
        lost: refreshLost(res.status, faults),
      };
    }
    return (await res.json()) as StravaTokenResponse;
  } catch (err) {
    return { error: `Strava token request threw: ${String(err)}`, lost: false };
  }
}

/** One entry of a Strava `Fault`'s `errors` (<https://developers.strava.com/docs/reference/>). */
export interface StravaFault {
  resource: string;
  field: string;
  code: string;
}

/** The `errors` of a Strava fault body, each field kept only when it is a short schema word. */
export function stravaFaults(body: unknown): StravaFault[] {
  const errors = (body as { errors?: unknown } | null)?.errors;
  if (!Array.isArray(errors)) return [];
  const word = (x: unknown) => (typeof x === 'string' && /^[\w:.-]{1,40}$/.test(x) ? x : '');
  return errors.slice(0, 5).map((e) => {
    const f = (typeof e === 'object' && e !== null ? e : {}) as Record<string, unknown>;
    return { resource: word(f.resource), field: word(f.field), code: word(f.code) };
  });
}

function faultWords(f: StravaFault): string {
  return `${f.resource || '?'}.${f.field || '?'} ${f.code || '?'}`;
}

/**
 * Did Strava refuse a refresh because the refresh token is no good — the athlete removed Gli in
 * their Strava settings? **Strava does not document this answer** (its authentication page gives only
 * a refresh's success), so the rule is narrow on purpose: a 400 or 401 whose fault names the refresh
 * token. A refusal for any other reason (a wrong client secret names the application, not the token)
 * keeps the row, so a misconfigured deployment can never delete every connection; each refusal's
 * fault is logged (`strava: token refresh refused`), so production's logs show the real answer.
 */
export function refreshLost(status: number, faults: readonly StravaFault[]): boolean {
  if (status !== 400 && status !== 401) return false;
  return faults.some((f) => f.field === 'refresh_token' || f.resource === 'RefreshToken');
}

/**
 * Internal: finish the OAuth flow — called by the HTTP callback with the code + state.
 *
 * Returns where to send the browser, so the callback can bounce back into the app. A failure here is
 * returned rather than thrown: the user is sitting in a browser redirect, and an unhandled action
 * error would show them a bare error page instead of a "couldn't connect" screen in the app.
 */
export const completeConnect = internalAction({
  args: { code: v.string(), state: v.string() },
  handler: async (
    ctx,
    args,
  ): Promise<{ ok: boolean; redirectTo: string | null; reason?: OAuthFailureReason }> => {
    const claim = await ctx.runMutation(internal.strava.consumeOAuthState, { state: args.state });
    // No claim ⇒ unknown, expired, or already-used state. Refuse: this is exactly the replay the
    // nonce exists to stop, and there's no user to attribute the connection to anyway.
    if (!claim) return { ok: false, redirectTo: null };
    // Not invited (anymore): refused before any token is asked for, and the app says why.
    if (claim.notInvited) return { ok: false, redirectTo: claim.redirectTo, reason: 'invite' };

    const tokens = await requestTokens({ code: args.code, grant_type: 'authorization_code' });
    if ('error' in tokens) {
      console.warn(tokens.error);
      return { ok: false, redirectTo: claim.redirectTo };
    }

    const athleteName = stravaAthleteName(tokens.athlete);
    const { stored } = await ctx.runMutation(internal.strava.storeConnection, {
      userId: claim.userId,
      externalUserId: String(tokens.athlete?.id ?? ''),
      ...(athleteName !== undefined ? { externalDisplayName: athleteName } : {}),
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      tokenExpiresAt: tokens.expires_at * 1000,
      scopes: STRAVA_SCOPES.split(','),
    });
    // Refused ⇒ the account was deleted between "connect" and this redirect. Report it as a failed
    // connect rather than a successful one, so the app shows "couldn't connect" instead of claiming a
    // link that deliberately wasn't made.
    return { ok: stored, redirectTo: claim.redirectTo };
  },
});

/** Internal: the stored connection for a user, tokens included (never exposed to a client). */
export const getConnection = internalQuery({
  args: { userId: v.id('profiles') },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query('activityConnections')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .collect();
    return rows.find((c) => c.provider === 'strava') ?? null;
  },
});

/**
 * Public: is this user connected to Strava? Deliberately returns **only** a boolean, the connect
 * time and the account's own name — the tokens on that row are server-only, and a query that
 * returned the row wholesale would hand a user's access token to their own client for no reason.
 */
export const connectionStatus = query({
  args: {},
  handler: async (ctx) => {
    const profile = await requireProfile(ctx);
    const rows = await ctx.db
      .query('activityConnections')
      .withIndex('by_user', (q) => q.eq('userId', profile._id))
      .collect();
    const strava = rows.find((c) => c.provider === 'strava');
    return {
      configured: stravaConfigured(),
      connected: strava !== undefined,
      connectedAt: strava?.connectedAt ?? null,
      // The owner's own Strava name (B03 §11), for "Connected as …"; `null` until a connect that
      // captured it.
      athleteName: strava?.externalDisplayName ?? null,
      // Their own Strava account, for the connected row's *View on Strava* (Strava's API policy asks
      // for a clear way there). Their own athlete id, to its own athlete only.
      stravaUrl: strava !== undefined ? stravaAccountUrl(strava.externalUserId) : null,
      // The Strava gate (D481): may they connect? Not invited and not connected reads coming soon.
      invited: (await stravaInviteOf(ctx, profile._id)) !== null,
    };
  },
});

/**
 * Disconnect: forget the tokens, and tell Strava (D482). We keep every track — they were always ours,
 * not Strava's. The row goes in this write whatever Strava later says; the revoke is scheduled from it
 * and best-effort, so a failure at Strava never keeps the row or holds the person up. Revoking is what
 * makes the athlete stop counting against the app's cap.
 */
export const disconnect = mutation({
  args: {},
  handler: async (ctx) => {
    const profile = await requireProfile(ctx);
    const rows = await ctx.db
      .query('activityConnections')
      .withIndex('by_user', (q) => q.eq('userId', profile._id))
      .collect();
    for (const row of rows.filter((c) => c.provider === 'strava')) {
      await ctx.db.delete(row._id);
      await scheduleStravaRevoke(ctx, row);
    }
  },
});

/**
 * Internal: revoke one token at Strava, best-effort (D482), the row it came from already gone. No
 * answer, a 429 or a 5xx is tried again, up to {@link REVOKE_ATTEMPTS} times in all; any other answer
 * is final. Each try first asks whether the person holds that token again (a reconnect in between can
 * be handed the same authorization back), and then revokes nothing.
 */
export const revokeAtStrava = internalAction({
  args: {
    token: v.string(),
    hint: v.union(v.literal('refresh_token'), v.literal('access_token')),
    /** Whose connection it was: a try is skipped while they hold the token again. */
    userId: v.optional(v.id('profiles')),
    attempt: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<null> => {
    if (!stravaConfigured()) return null;
    if (
      args.userId !== undefined &&
      (await ctx.runQuery(internal.strava.holdsToken, { userId: args.userId, token: args.token }))
    ) {
      console.warn('strava.revoke: skipped, the person holds that token again');
      return null;
    }
    const status = await revokeToken(args.token, args.hint);
    const attempt = args.attempt ?? 1;
    const retryable = status === null || status === 429 || status >= 500;
    if (retryable && attempt < REVOKE_ATTEMPTS) {
      await ctx.scheduler.runAfter(REVOKE_RETRY_MS * attempt, internal.strava.revokeAtStrava, {
        ...args,
        attempt: attempt + 1,
      });
    } else if (retryable) {
      console.warn(`strava.revoke: gave up after ${attempt} tries`);
    }
    return null;
  },
});

/** Internal: does this person's Strava connection hold `token` now? */
export const holdsToken = internalQuery({
  args: { userId: v.id('profiles'), token: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    const rows = await ctx.db
      .query('activityConnections')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .take(10);
    return rows.some(
      (c) =>
        c.provider === 'strava' && (c.refreshToken === args.token || c.accessToken === args.token),
    );
  },
});

/** POST the revoke; Strava's status, or `null` when there was no answer. */
async function revokeToken(
  token: string,
  hint: 'refresh_token' | 'access_token',
): Promise<number | null> {
  try {
    const res = await fetch(STRAVA_REVOKE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${process.env.STRAVA_CLIENT_ID}:${process.env.STRAVA_CLIENT_SECRET}`)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ token, token_type_hint: hint }).toString(),
    });
    if (!res.ok) console.warn(`strava.revoke: Strava answered ${res.status}`);
    return res.status;
  } catch (err) {
    console.warn(`strava.revoke threw: ${String(err)}`);
    return null;
  }
}

/**
 * Internal: Strava has let go of Gli for this person (D482) — forget the connection, **only if it is
 * still the one the push used** (`refreshToken`): a reconnect in between made a new row, which stays.
 * Returns whether a row went.
 */
export const forgetLostConnection = internalMutation({
  args: { userId: v.id('profiles'), refreshToken: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    const rows = await ctx.db
      .query('activityConnections')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .collect();
    const row = rows.find((c) => c.provider === 'strava' && c.refreshToken === args.refreshToken);
    if (row === undefined) return false;
    await ctx.db.delete(row._id);
    // Revoked at Strava too, with the retries every letting-go gets: Strava may still count it.
    await scheduleStravaRevoke(ctx, row);
    console.warn('strava: the authorization is gone at Strava; the connection was forgotten');
    return true;
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Push
// ─────────────────────────────────────────────────────────────────────────────

/** Internal: the activity data an upload needs, plus its owner, in one read. */
export const getActivityForUpload = internalQuery({
  args: { activityId: v.id('gpsActivities') },
  handler: async (ctx, args) => {
    const activity = await ctx.db.get(args.activityId);
    if (!activity) return null;
    const body = activity.waterBodyId ? await ctx.db.get(activity.waterBodyId) : null;
    return {
      userId: activity.userId,
      // Read before anything is spent: a provider's track that is never sent on is refused (D485).
      provider: activity.provider,
      path: activity.path ?? null,
      startTime: activity.startTime,
      // Both carried because the GPX needs a *span*, not just an origin — see `pathToTrackPoints`.
      endTime: activity.endTime ?? null,
      elapsedSeconds: activity.elapsedSeconds ?? null,
      bodyName: body?.name ?? null,
    };
  },
});

/** What a push holds once it has a usable token, or why it has none. */
export type TokenFor =
  | { kind: 'token'; token: string; refreshToken: string }
  | { kind: 'none' }
  /** The connection changed while the refresh was at Strava: try again later. */
  | { kind: 'stale' }
  /** Strava refused the refresh token itself: the athlete has let go of Gli. */
  | { kind: 'lost'; refreshToken: string }
  /** Strava answered, but the write was refused: the account is being deleted. */
  | { kind: 'refused' };

/** A valid access token for `userId`, refreshing first if it's expired or about to be. */
async function accessTokenFor(ctx: ActionCtx, userId: Id<'profiles'>): Promise<TokenFor> {
  const connection = await ctx.runQuery(internal.strava.getConnection, { userId });
  if (!connection?.accessToken || !connection.refreshToken) return { kind: 'none' };

  const expiresAt = connection.tokenExpiresAt ?? 0;
  if (expiresAt - TOKEN_REFRESH_SKEW_MS > Date.now()) {
    return { kind: 'token', token: connection.accessToken, refreshToken: connection.refreshToken };
  }

  // Refresh. This is net-new for this repo — every other integration uses a static key — and it's
  // why the upload path is an action: Strava access tokens live ~6 hours, so a track queued offline
  // for a week will *always* need one before it can be sent.
  return await refreshConnection(ctx, userId, {
    externalUserId: connection.externalUserId,
    refreshToken: connection.refreshToken,
    scopes: connection.scopes,
  });
}

/**
 * Trade a connection's refresh token at Strava now and keep what comes back, whatever the access
 * token's expiry. A push calls it when its token is about to lapse; the deauthorization webhook's
 * check (D487) calls it to ask Strava whether the authorization still stands, since a refused
 * refresh token is the one answer that says it is gone (`refreshLost`).
 */
export async function refreshConnection(
  ctx: ActionCtx,
  userId: Id<'profiles'>,
  connection: { externalUserId: string; refreshToken: string; scopes?: string[] },
): Promise<TokenFor> {
  const tokens = await requestTokens({
    grant_type: 'refresh_token',
    refresh_token: connection.refreshToken,
  });
  if ('error' in tokens) {
    console.warn(`strava: token refresh refused: ${tokens.error}`);
    return tokens.lost ? { kind: 'lost', refreshToken: connection.refreshToken } : { kind: 'none' };
  }
  const { stored, stale } = await ctx.runMutation(internal.strava.storeConnection, {
    userId,
    externalUserId: connection.externalUserId,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    tokenExpiresAt: tokens.expires_at * 1000,
    scopes: connection.scopes ?? STRAVA_SCOPES.split(','),
    replacing: connection.refreshToken,
  });
  // Stale ⇒ the connection changed while we were at Strava (another push refreshed it, or they
  // disconnected or connected again): this push tries again later, on whatever is there then.
  if (stale) return { kind: 'stale' };
  // Refused ⇒ the account was being deleted while we were at Strava's token endpoint. Returning the
  // token anyway would push a track on behalf of an account mid-erasure, using a credential we just
  // declined to keep.
  if (!stored) return { kind: 'refused' };
  return { kind: 'token', token: tokens.access_token, refreshToken: tokens.refresh_token };
}

/**
 * Strava has let go of Gli for this person: forget the connection (if it is still the one this push
 * used; the forget schedules its revoke at Strava, so they stop counting against the cap), and
 * answer the push the way a never-connected one is answered, in words that say what happened. A
 * connection that changed meanwhile (a concurrent push refreshed it, or they reconnected) is kept,
 * and this push is a miss the queue tries again.
 */
async function letGo(
  ctx: ActionCtx,
  userId: Id<'profiles'>,
  refreshToken: string,
): Promise<UploadResult> {
  const forgot = await ctx.runMutation(internal.strava.forgetLostConnection, {
    userId,
    refreshToken,
  });
  if (!forgot) return CHANGED_MEANWHILE;
  return { ok: false, error: STRAVA_AUTHORIZATION_LOST, reason: 'not_connected' };
}

/**
 * Turn a stored GeoJSON path back into the points the GPX emitter wants, spread evenly across the
 * activity's **real** span.
 *
 * Timestamps aren't stored per-coordinate (the path is geometry, not a time series), so the span has
 * to come from the row: Strava derives distance from the geometry but *duration and pace from the
 * timestamps*, so anything other than the recorded span posts a skate with the wrong elapsed time —
 * an hour on the ice arriving as twelve seconds. An even spread over the true span yields the correct
 * totals with a smoothed pace, which is honest for a track we post-processed anyway.
 *
 * `endTime` is preferred over `elapsedSeconds` because it *is* the elapsed span; `elapsedSeconds` is
 * moving time (pauses excluded) and so understates it. The 1 Hz fallback only catches rows predating
 * the field — both are optional in the schema.
 */
function pathToTrackPoints(
  path: LineString,
  startTime: number,
  endTime: number | null,
  elapsedSeconds: number | null,
): TrackPoint[] {
  const coords = path.coordinates;
  const span =
    endTime !== null && endTime > startTime
      ? endTime - startTime
      : elapsedSeconds !== null && elapsedSeconds > 0
        ? elapsedSeconds * 1000
        : (coords.length - 1) * 1000;
  const step = coords.length > 1 ? span / (coords.length - 1) : 0;
  return coords.map(([lng, lat, elevation], i) => ({
    lat: lat as number,
    lng: lng as number,
    t: Math.round(startTime + i * step),
    ...(typeof elevation === 'number' ? { elevation } : {}),
  }));
}

/**
 * Why a push didn't happen. The client needs this to tell "we never tried" from "Strava refused":
 * the first is a `skipped` track, the second a `failed` one, and the difference is what the skater
 * eventually sees. `duplicate` is a *success* wearing a failure's clothes — the activity is already
 * on Strava (a watch beat us to it), so there is nothing to retry and nothing to apologise for.
 */
export type StravaPushFailure =
  | 'not_configured'
  | 'not_signed_in'
  | 'not_connected'
  | 'not_found'
  | 'not_owner'
  | 'no_path'
  | 'too_short'
  | 'duplicate'
  | 'upload_failed'
  /** Pushed often today (B07-2's limit): the queue tries again later, like a failed upload. */
  | 'rate_limited'
  /**
   * The track came from a provider whose tracks are never sent on (D485, Garmin to start). Final:
   * no try, token or quota is spent on it, and the queue never sends it again.
   */
  | 'account_bound';

interface UploadResult {
  ok: boolean;
  activityId?: number;
  error?: string;
  reason?: StravaPushFailure;
}

/**
 * Push one of the caller's own recorded skates to their own Strava.
 *
 * Owner-checked, obviously — but note the wider rule this enforces: there is no code path anywhere
 * that sends one user's track to another user's Strava, or that reads anything back from Strava into
 * a shared surface. The integration is strictly *your data → your account*.
 */
export const pushActivity = action({
  args: { activityId: v.id('gpsActivities') },
  handler: async (ctx, args): Promise<UploadResult> => {
    if (!stravaConfigured()) {
      return { ok: false, error: 'Strava is not configured', reason: 'not_configured' };
    }
    const profile = await ctx.runQuery(internal.strava.getPushProfile, {});
    if (!profile) return { ok: false, error: 'Not signed in', reason: 'not_signed_in' };

    const activity = await ctx.runQuery(internal.strava.getActivityForUpload, {
      activityId: args.activityId,
    });
    if (!activity) return { ok: false, error: 'Activity not found', reason: 'not_found' };
    if (activity.userId !== profile._id) {
      return { ok: false, error: 'Not your activity', reason: 'not_owner' };
    }
    // A Garmin-delivered skate is never sent to Strava (D485), so it is refused here, before a token
    // is refreshed or the app's quota is touched; its words tell the person where it can go instead.
    const keptBack = accountBoundPushRefusal(activity.provider);
    if (keptBack !== null) return { ok: false, error: keptBack, reason: 'account_bound' };
    if (activity.path?.type !== 'LineString') {
      return { ok: false, error: 'That skate has no recorded path', reason: 'no_path' };
    }

    const held = await accessTokenFor(ctx, profile._id);
    if (held.kind === 'lost') return await letGo(ctx, profile._id, held.refreshToken);
    if (held.kind === 'none' || held.kind === 'refused') {
      return { ok: false, error: 'Strava is not connected', reason: 'not_connected' };
    }
    if (held.kind === 'stale') return CHANGED_MEANWHILE;
    // The app's Strava quota is one for everyone (B07-2): a push that will be sent is counted (a
    // skater not connected never is). Returned, like every failure here, so the queue retries it.
    const refusal = await ctx.runMutation(internal.limits.take, { action: 'stravaPush' });
    if (refusal !== null) return { ok: false, error: refusal.message, reason: 'rate_limited' };

    const name = activity.bodyName ? `Skate on ${activity.bodyName}` : 'Ice skate';
    const gpx = toGpx(
      pathToTrackPoints(
        activity.path as LineString,
        activity.startTime,
        activity.endTime,
        activity.elapsedSeconds,
      ),
      { name, type: 'IceSkate' },
    );
    if (!gpx) {
      return { ok: false, error: 'That recording is too short to upload', reason: 'too_short' };
    }

    const sent = await uploadAndPoll(held.token, gpx, name, String(args.activityId));
    // A 401 at upload: "All requests made using invalidated tokens will receive a 401" (Strava's
    // *Deauthorization*), and a missing upload permission answers the same way. Either way this
    // connection can no longer push.
    if (sent === UNAUTHORIZED) return await letGo(ctx, profile._id, held.refreshToken);
    return sent;
  },
});

/** Internal: the caller's profile, for the action (which has no db access of its own). */
export const getPushProfile = internalQuery({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    return await ctx.db
      .query('profiles')
      .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', identity.subject))
      .unique();
  },
});

/**
 * `POST /uploads` then poll `GET /uploads/{id}` until Strava finishes processing.
 *
 * The upload endpoint is **asynchronous**: it returns an upload id immediately and the activity id
 * appears a second or two later, so there's no way to confirm success without polling. `external_id`
 * carries our own activity id, which is what lets Strava recognize a re-send of the same skate and
 * reject it as a duplicate — and a duplicate rejection is a *success* from our side (the activity is
 * already on Strava), not something to retry.
 */
async function uploadAndPoll(
  token: string,
  gpx: string,
  name: string,
  externalId: string,
): Promise<UploadResult | typeof UNAUTHORIZED> {
  let uploadId: number;
  try {
    const form = new FormData();
    form.append('file', new Blob([gpx], { type: 'application/gpx+xml' }), 'skate.gpx');
    form.append('data_type', 'gpx');
    form.append('name', name);
    form.append('external_id', externalId);
    form.append('sport_type', 'IceSkate');

    const res = await fetch(STRAVA_UPLOAD_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    if (res.status === 401) {
      const faults = stravaFaults(await res.json().catch(() => null));
      console.warn(
        `strava: upload refused: 401 (${faults.map(faultWords).join('; ') || 'no fault'})`,
      );
      return UNAUTHORIZED;
    }
    const body = (await res.json()) as { id?: number; error?: string; message?: string };
    if (!res.ok) return uploadError(body.message ?? body.error ?? `HTTP ${res.status}`);
    if (body.error) return uploadError(body.error);
    if (typeof body.id !== 'number') return uploadError('Strava returned no upload id');
    uploadId = body.id;
  } catch (err) {
    return uploadError(`Strava upload threw: ${String(err)}`);
  }

  for (let attempt = 0; attempt < UPLOAD_POLL_MAX_ATTEMPTS; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, UPLOAD_POLL_INTERVAL_MS));
    try {
      const res = await fetch(`${STRAVA_UPLOAD_URL}/${uploadId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = (await res.json()) as {
        activity_id?: number | null;
        error?: string | null;
        status?: string;
      };
      // Strava reports a duplicate here rather than at POST time. Surface it verbatim — it's the
      // expected outcome when a watch already uploaded this skate, and the caller treats it as
      // "nothing more to do" rather than as a failure worth retrying.
      if (body.error) return uploadError(body.error);
      if (typeof body.activity_id === 'number') {
        // GPX carries no formal sport vocabulary, so the type is set explicitly once the activity
        // exists — otherwise the skate lands as a generic workout.
        await setSportType(token, body.activity_id);
        return { ok: true, activityId: body.activity_id };
      }
    } catch (err) {
      return uploadError(`Strava poll threw: ${String(err)}`);
    }
  }
  return uploadError('Strava is still processing this upload');
}

/** A push whose connection changed under it: a miss the phone's queue tries again. */
const CHANGED_MEANWHILE: UploadResult = {
  ok: false,
  error: 'The Strava connection changed while this was sending; trying again',
  reason: 'upload_failed',
};

/** An upload Strava answered 401: the authorization is gone (see `pushActivity`). */
const UNAUTHORIZED = Symbol('unauthorized');

/**
 * Classify one of Strava's own error strings. Only `duplicate` is special-cased, and only because
 * Strava has no error code to key off — its own wording ("duplicate of activity 123") is the signal,
 * and the outcome it implies (the skate is already up there) is the opposite of every other failure.
 */
function uploadError(error: string): UploadResult {
  return { ok: false, error, reason: /duplicate/i.test(error) ? 'duplicate' : 'upload_failed' };
}

/** Best-effort: stamp the activity as an ice skate. A failure here doesn't undo a successful upload. */
async function setSportType(token: string, activityId: number): Promise<void> {
  try {
    await fetch(`${STRAVA_ACTIVITY_URL}/${activityId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sport_type: 'IceSkate' }),
    });
  } catch {
    // The activity is uploaded; its type being generic is cosmetic and the user can fix it.
  }
}

/** Expired connect nonces a page deletes at most (D380: a full page continues itself). */
const OAUTH_STATES_PAGE = 200;

/**
 * Sweep expired connect nonces. Cheap, bounded, and keeps a stale nonce from ever being usable. A
 * full page continues itself through `retentionChain.pass` (D380); reports `deleted` (D376).
 */
export const pruneOAuthStates = internalMutation({
  args: {},
  handler: async (ctx) => {
    const { page, cronReport } = await runChainTick(
      ctx,
      'prune oauth states',
      chainPages['prune oauth states'],
    );
    return { pruned: page.changed, cronReport };
  },
});

/** One page of {@link pruneOAuthStates}, as a pass's nested transaction. */
export const pruneOAuthStatesPage = internalMutation({
  args: { now: v.number() },
  handler: (ctx, { now }): Promise<ChainPageResult> => chainPages['prune oauth states'](ctx, now),
});

/** The prune's page, behind an object a test can spy on: the oldest expired nonces, deleted. */
export const chainPages = {
  'prune oauth states': async (ctx: MutationCtx, now: number): Promise<ChainPageResult> => {
    const stale = await ctx.db
      .query('oauthStates')
      .withIndex('by_expires_at', (q) => q.lt('expiresAt', now))
      .take(OAUTH_STATES_PAGE);
    for (const row of stale) await ctx.db.delete(row._id);
    return {
      changed: stale.length,
      full: stale.length >= OAUTH_STATES_PAGE,
      counts: { deleted: stale.length },
    };
  },
} satisfies { 'prune oauth states': ChainPage };
