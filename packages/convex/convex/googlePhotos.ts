/**
 * *From Google Photos* on the web (A10-8 §8.6, D207). Nothing reads a Google library by date any
 * more, so the person picks **inside Google's own Photos Picker**, and what comes back is only what
 * they picked.
 *
 * **No stored token, no connection.** Every use is its own consent (`access_type=online`, one tap
 * once granted), and the one-hour access token lives only in the picker session's row
 * (`photoPickerSessions`), which is deleted when the add is done or abandoned, swept once past its
 * hour, and erased with a departing account. There is nothing to disconnect, revoke or export, and
 * testing mode's seven-day refresh-token expiry never applies.
 *
 * The flow — bound to the **signed-in person**, not just to a browser:
 *  1. `begin` mints a single-use state (`oauthStates`, `provider: 'google_photos'`) and returns
 *     Google's consent URL, whose redirect is the **web app's** `/google-photos/callback`.
 *  2. That page runs in the same browser as the Gli session, so `complete` runs **as the person**:
 *     it consumes the state only if that person minted it, trades the code for a token, creates a
 *     picker session, stores the row, and hands back the picker's URL. A state minted by someone
 *     else — a consent link forwarded to a victim — is refused there and spent, so a victim's
 *     picks can never land on another account. (A Convex-site callback could only bind a cookie
 *     set by whoever opened the link first, which a forwarded link defeats; the review of this PR
 *     found it.)
 *  3. The page that asked polls `status` on the session's own interval; on `picked` it calls
 *     `list` (which records the picked items on the row), then `photo` per item — the bytes at
 *     D31's full edge, **never stored** — and finally `close`.
 *
 * Degrades quietly: with `GOOGLE_PHOTOS_CLIENT_ID` / `GOOGLE_PHOTOS_CLIENT_SECRET` unset, `available`
 * says no and the web shows no button.
 */

import {
  autoclosePickerUri,
  GOOGLE_PICKER_API,
  GOOGLE_PICKER_MAX_ITEMS,
  GOOGLE_TOKEN_URL,
  googlePhotosAuthorizeUrl,
  grantsPickerScope,
  readPickedPhotos,
  readPickerPoll,
  readPickerSession,
  sizedBaseUrl,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import {
  action,
  type DatabaseReader,
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  query,
} from './_generated/server';
import { canConnectAccount } from './lib/activityConnections';
import { requireContributor } from './lib/auth';
import { takeLimit, takeLimitInAction } from './lib/limits';
import { type ChainPage, type ChainPageResult, runChainTick } from './retentionChain';

/** A consent nonce lives as long as Strava's: long enough to sign in to Google, no longer. */
const STATE_TTL_MS = 15 * 60 * 1000;

/** The web app's page that Google returns to — where the person is signed in. */
export const GOOGLE_PHOTOS_CALLBACK_PATH = '/google-photos/callback';

/** D31's full edge — Google scales the bytes, the browser still re-encodes them. */
const FULL_EDGE = 2048;

/** A photo larger than this is refused rather than returned: a 2048-px JPEG is a few MB at most. */
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

/** Every call to Google is bounded, so a hung request cannot hold an action to its limit. */
const FETCH_TIMEOUT_MS = 20_000;

function configured(): boolean {
  return Boolean(
    process.env.GOOGLE_PHOTOS_CLIENT_ID &&
      process.env.GOOGLE_PHOTOS_CLIENT_SECRET &&
      process.env.WEB_APP_URL,
  );
}

function redirectUri(): string {
  return `${(process.env.WEB_APP_URL as string).replace(/\/+$/, '')}${GOOGLE_PHOTOS_CALLBACK_PATH}`;
}

/** Is *From Google Photos* on for this deployment? The web hides the button when not. */
export const available = query({
  args: {},
  handler: async () => configured(),
});

// ── Consent ──────────────────────────────────────────────────────────────────────────────────

/** Start a pick: mint the state and return Google's consent URL, which returns to the web app. */
export const begin = mutation({
  args: {},
  handler: async (ctx) => {
    const profile = await requireContributor(ctx);
    if (!configured()) throw new ConvexError('Google Photos is not set up on this deployment');
    // A pick a person starts (B07-2): each is a consent and a picker session at Google.
    await takeLimit(ctx, profile, 'googlePhotosPick');
    const now = Date.now();
    const state = `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, '');
    await ctx.db.insert('oauthStates', {
      state,
      userId: profile._id,
      provider: 'google_photos',
      expiresAt: now + STATE_TTL_MS,
      createdAt: now,
    });
    return {
      state,
      consentUrl: googlePhotosAuthorizeUrl({
        clientId: process.env.GOOGLE_PHOTOS_CLIENT_ID as string,
        redirectUri: redirectUri(),
        state,
      }),
    };
  },
});

/** The Google Photos state row for a nonce — a Strava nonce is never one, whatever it says. */
async function stateRow(
  ctx: { db: DatabaseReader },
  state: string,
): Promise<Doc<'oauthStates'> | null> {
  const row = await ctx.db
    .query('oauthStates')
    .withIndex('by_state', (q) => q.eq('state', state))
    .unique();
  return row && row.provider === 'google_photos' ? row : null;
}

/**
 * Internal: consume the state **for the caller** — only the person who minted it. Single-use, but
 * **marked, not deleted**: the page that asked is polling on it, and until the session's row lands
 * the pick is still going. `storeSession` deletes it with the same write; `dropState` on every
 * failure. Someone else's state (a forwarded consent link) is refused and spent.
 */
export const consumeOwnState = internalMutation({
  args: { state: v.string() },
  handler: async (ctx, args) => {
    const profile = await requireContributor(ctx);
    const row = await stateRow(ctx, args.state);
    if (!row || row.consumedAt !== undefined) return null;
    if (row.userId !== profile._id || row.expiresAt < Date.now()) {
      await ctx.db.delete(row._id);
      return null;
    }
    await ctx.db.patch(row._id, { consumedAt: Date.now() });
    return { userId: row.userId };
  },
});

/** The person declined at Google, or the callback page gave up: the pick is over. Own states only. */
export const abandon = mutation({
  args: { state: v.string() },
  handler: async (ctx, args) => {
    const profile = await requireContributor(ctx);
    const row = await stateRow(ctx, args.state);
    if (row && row.userId === profile._id) await ctx.db.delete(row._id);
    return null;
  },
});

/** Internal: the callback failed — the pick is over, and the page's next poll says so. */
export const dropState = internalMutation({
  args: { state: v.string() },
  handler: async (ctx, args) => {
    const row = await stateRow(ctx, args.state);
    if (row) await ctx.db.delete(row._id);
  },
});

/**
 * Internal: store the picker session. Refused when the pick is no longer live — its consumed state
 * is gone because the person cancelled while the callback ran — and for an account that is being
 * deleted (the same gate a Strava connection takes, `canConnectAccount`), because this row holds a
 * live token. A refusal makes `complete` delete the session at Google.
 */
export const storeSession = internalMutation({
  args: {
    userId: v.id('profiles'),
    state: v.string(),
    sessionId: v.string(),
    accessToken: v.string(),
    pickerUri: v.string(),
    pollIntervalMs: v.number(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    const pending = await stateRow(ctx, args.state);
    if (!pending || pending.consumedAt === undefined || pending.userId !== args.userId) {
      return { stored: false };
    }
    await ctx.db.delete(pending._id);
    if (!(await canConnectAccount(ctx, args.userId))) return { stored: false };
    await ctx.db.insert('photoPickerSessions', { ...args, createdAt: Date.now() });
    return { stored: true };
  },
});

/**
 * Google's own error status (`PERMISSION_DENIED`, `FAILED_PRECONDITION`), as " (NAME)", or "" —
 * the enum only, never the message, which is free text.
 */
async function googleErrorStatus(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: { status?: unknown } } | null;
  const name = body?.error?.status;
  return typeof name === 'string' && /^[A-Z_]{1,40}$/.test(name) ? ` (${name})` : '';
}

async function google(
  url: string,
  init: RequestInit & { token?: string } = {},
): Promise<Response | null> {
  const { token, ...rest } = init;
  try {
    return await fetch(url, {
      ...rest,
      headers: {
        ...(rest.headers as Record<string, string> | undefined),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    console.warn(
      `googlePhotos: ${init.method ?? 'GET'} ${url.split('?')[0]} threw: ${String(err)}`,
    );
    return null;
  }
}

/**
 * The callback page's work, **as the signed-in person**: consume their own state, trade the code for
 * a token, open a picker session, store it. Returns the picker's URL for the window, or why not.
 * Never throws: whatever goes wrong spends the state (so the page that asked hears it is over) and
 * deletes a session already opened at Google.
 */
export const complete = action({
  args: { code: v.string(), state: v.string() },
  handler: async (
    ctx,
    args,
  ): Promise<{ ok: true; pickerUri: string } | { ok: false; reason: 'declined' | 'failed' }> => {
    const claim = await ctx.runMutation(internal.googlePhotos.consumeOwnState, {
      state: args.state,
    });
    if (!claim) return { ok: false, reason: 'failed' };
    let opened: { id: string; token: string } | null = null;
    const fail = async (reason: 'declined' | 'failed') => {
      if (opened) {
        await google(`${GOOGLE_PICKER_API}/sessions/${opened.id}`, {
          method: 'DELETE',
          token: opened.token,
        });
      }
      await ctx.runMutation(internal.googlePhotos.dropState, { state: args.state });
      return { ok: false as const, reason };
    };

    try {
      const tokenRes = await google(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: args.code,
          client_id: process.env.GOOGLE_PHOTOS_CLIENT_ID as string,
          client_secret: process.env.GOOGLE_PHOTOS_CLIENT_SECRET as string,
          redirect_uri: redirectUri(),
          grant_type: 'authorization_code',
        }).toString(),
      });
      if (!tokenRes?.ok) return await fail('failed');
      const token = (await tokenRes.json()) as {
        access_token?: string;
        expires_in?: number;
        scope?: string;
      };
      if (!token.access_token) return await fail('failed');
      // The person unticked the one scope on Google's consent: nothing to pick with.
      if (!grantsPickerScope(token.scope)) return await fail('declined');

      const now = Date.now();
      const created = await google(`${GOOGLE_PICKER_API}/sessions`, {
        method: 'POST',
        token: token.access_token,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pickingConfig: { maxItemCount: String(GOOGLE_PICKER_MAX_ITEMS) } }),
      });
      const session = created?.ok ? readPickerSession(await created.json(), now) : null;
      if (!session) return await fail('failed');
      opened = { id: session.id, token: token.access_token };

      const tokenExpiresAt = now + (token.expires_in ?? PICKER_SESSION_LIFETIME_MS / 1000) * 1000;
      const { stored } = await ctx.runMutation(internal.googlePhotos.storeSession, {
        userId: claim.userId,
        state: args.state,
        sessionId: session.id,
        accessToken: token.access_token,
        pickerUri: session.pickerUri,
        pollIntervalMs: session.pollIntervalMs,
        expiresAt: Math.min(tokenExpiresAt, session.expiresAtMs),
      });
      if (!stored) return await fail('failed');
      return { ok: true, pickerUri: autoclosePickerUri(session.pickerUri) };
    } catch (err) {
      console.warn(`googlePhotos.complete: ${String(err)}`);
      return await fail('failed');
    }
  },
});

// ── The page's side ──────────────────────────────────────────────────────────────────────────

/**
 * Internal: the caller's own session for a state, and whether the state is still waiting on
 * Google's consent. Reads the caller's identity (it runs from the page's actions), so one person
 * can never poll, list or fetch through another's session.
 */
export const callerSession = internalQuery({
  args: { state: v.string() },
  handler: async (ctx, args) => {
    const profile = await requireContributor(ctx);
    const row = await ctx.db
      .query('photoPickerSessions')
      .withIndex('by_state', (q) => q.eq('state', args.state))
      .unique();
    if (row && row.userId === profile._id && row.expiresAt >= Date.now()) {
      return { session: row, consenting: false, expired: false };
    }
    const pending = await stateRow(ctx, args.state);
    return {
      session: null,
      consenting:
        pending !== null && pending.userId === profile._id && pending.expiresAt >= Date.now(),
      // Their own session, past its hour: the pick timed out, which the page says in its own words.
      expired: row !== null && row.userId === profile._id,
    };
  },
});

/** Internal: record what the person picked, so a fetch can only name one of them. */
export const recordItems = internalMutation({
  args: {
    id: v.id('photoPickerSessions'),
    items: v.array(v.object({ id: v.string(), baseUrl: v.string(), mimeType: v.string() })),
  },
  handler: async (ctx, args) => {
    if (await ctx.db.get(args.id)) await ctx.db.patch(args.id, { items: args.items });
  },
});

/** Internal: the session row is done with. */
export const deleteSession = internalMutation({
  args: { id: v.id('photoPickerSessions') },
  handler: async (ctx, args) => {
    if (await ctx.db.get(args.id)) await ctx.db.delete(args.id);
  },
});

export type PickStatus =
  | { phase: 'consent'; pollIntervalMs: number }
  | { phase: 'picking'; pollIntervalMs: number }
  | { phase: 'picked' }
  /** Over: declined or failed (`ended`), or past the session's own expiry (`expired`). */
  | { phase: 'gone'; why?: 'ended' | 'expired' };

/** While the person is still on Google's consent screen, look this often. */
const CONSENT_POLL_MS = 2_000;

/**
 * Where the pick is: still consenting, still picking, picked, or gone (declined, expired, failed).
 *
 * **Picked is `mediaItemsSet === true` on any readable answer about this session** (`readPickerPoll`)
 * — nothing else is asked of it. An answer that isn't readable, or a hiccup at Google (no answer, a
 * 429, a 5xx), is "look again", never the end of a pick the person may still be making; but every
 * one is logged by kind (`lookAgainLine`), so production's logs name the cause if a pick hangs. The
 * wait is bounded by the session's row: past its expiry `callerSession` finds no session, and the
 * page hears `gone` (`expired`) and says so.
 */
export const status = action({
  args: { state: v.string() },
  handler: async (ctx, args): Promise<PickStatus> => {
    const { session, consenting, expired } = await ctx.runQuery(
      internal.googlePhotos.callerSession,
      args,
    );
    if (!session) {
      if (consenting) return { phase: 'consent', pollIntervalMs: CONSENT_POLL_MS };
      return { phase: 'gone', why: expired ? 'expired' : 'ended' };
    }
    const res = await google(`${GOOGLE_PICKER_API}/sessions/${session.sessionId}`, {
      token: session.accessToken,
    });
    const hiccup = (why: LookAgain): PickStatus => {
      console.warn(lookAgainLine(why));
      return { phase: 'picking', pollIntervalMs: Math.max(session.pollIntervalMs, 5_000) };
    };
    if (!res) return hiccup({ kind: 'no answer' });
    if (res.status === 429 || res.status >= 500)
      return hiccup({ kind: 'http', status: res.status });
    // Google's own "no" (a 4xx: not found, permission denied once access expires) ends the pick.
    if (!res.ok) {
      console.warn(
        `googlePhotos.status: Google answered ${res.status}${await googleErrorStatus(res)}; the pick ends`,
      );
      return { phase: 'gone', why: 'ended' };
    }
    const body = await res.json().catch(() => NOT_JSON);
    if (body === NOT_JSON) return hiccup({ kind: 'not JSON' });
    const look = readPickerPoll(body, session.sessionId);
    switch (look.kind) {
      case 'picked':
        return { phase: 'picked' };
      case 'timedOut':
        console.warn(
          'googlePhotos.status: Google says to stop polling, nothing picked; the pick ends',
        );
        return { phase: 'gone', why: 'expired' };
      case 'unreadable':
        return hiccup({ kind: 'unreadable', why: look.why });
      case 'picking':
        // Unpicked, and without the polling advice Google gives until a pick: the shape the
        // reference says only a finished pick has. Logged by field name, so a pick that hangs here
        // says what Google sent instead of `mediaItemsSet: true`.
        if (!look.polling)
          console.warn(lookAgainLine({ kind: 'no pollingConfig', fields: look.fields }));
        return { phase: 'picking', pollIntervalMs: look.pollIntervalMs };
    }
  },
});

/** A body that wasn't JSON, told apart from any JSON value (`null` included). */
const NOT_JSON = Symbol('not JSON');

/** Why `status` said "look again". Kinds and field names only: never a token, a URL or a value. */
export type LookAgain =
  | { kind: 'no answer' }
  | { kind: 'http'; status: number }
  | { kind: 'not JSON' }
  | { kind: 'unreadable'; why: 'not an object' | 'another session' }
  | { kind: 'no pollingConfig'; fields: readonly string[] };

/** The log line for a "look again", as production's Convex logs show it. */
export function lookAgainLine(why: LookAgain): string {
  const head = 'googlePhotos.status: looking again';
  switch (why.kind) {
    case 'no answer':
      return `${head}: no answer from Google (a timeout or a dropped connection)`;
    case 'http':
      return `${head}: Google answered ${why.status} (${why.status === 429 ? 'rate limited' : '5xx'})`;
    case 'not JSON':
      return `${head}: the answer was not JSON`;
    case 'unreadable':
      return `${head}: the answer was ${why.why === 'another session' ? 'about another session' : 'not an object'}`;
    case 'no pollingConfig':
      return `${head}: no mediaItemsSet and no pollingConfig; fields: ${why.fields.join(',') || '(none)'}`;
  }
}

/** What the page needs of a picked photo, before its bytes. */
export interface PickedMeta {
  id: string;
  takenAtMs?: number;
  /** Google's time named its zone, so `takenAtMs` is an instant (D478). */
  takenAtExact?: true;
  filename: string;
}

/** The photos the person picked (photos only; at most the session's cap), recorded on the row. */
export const list = action({
  args: { state: v.string() },
  handler: async (ctx, args): Promise<PickedMeta[]> => {
    const { session } = await ctx.runQuery(internal.googlePhotos.callerSession, args);
    if (!session) throw new ConvexError('That Google Photos pick has ended — start again.');
    const picked: ReturnType<typeof readPickedPhotos>['photos'] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({ sessionId: session.sessionId, pageSize: '100' });
      if (pageToken) params.set('pageToken', pageToken);
      const res = await google(`${GOOGLE_PICKER_API}/mediaItems?${params}`, {
        token: session.accessToken,
      });
      if (!res?.ok) {
        console.warn(
          `googlePhotos.list: ${res ? `Google answered ${res.status}${await googleErrorStatus(res)}` : 'no answer from Google'}`,
        );
        throw new ConvexError("Couldn't read what you picked — try again.");
      }
      const body = await res.json().catch(() => NOT_JSON);
      // A page that isn't JSON is a failure, never an empty page that ends the list early.
      if (body === NOT_JSON) {
        console.warn('googlePhotos.list: the answer was not JSON');
        throw new ConvexError("Couldn't read what you picked — try again.");
      }
      const page = readPickedPhotos(body);
      const { notAnItem, notAPhoto, noGoogleUrl } = page.skipped;
      // Counts only: what was left out, so a pick that brings nothing over says why.
      if (notAnItem + notAPhoto + noGoogleUrl > 0) {
        console.warn(
          `googlePhotos.list: left out ${notAPhoto} not a photo, ${noGoogleUrl} without a Google media URL, ${notAnItem} not an item`,
        );
      }
      picked.push(...page.photos);
      pageToken = page.nextPageToken;
    } while (pageToken && picked.length < GOOGLE_PICKER_MAX_ITEMS);
    const kept = picked.slice(0, GOOGLE_PICKER_MAX_ITEMS);
    await ctx.runMutation(internal.googlePhotos.recordItems, {
      id: session._id,
      items: kept.map((p) => ({ id: p.id, baseUrl: p.baseUrl, mimeType: p.mimeType })),
    });
    return kept.map((p) => ({
      id: p.id,
      filename: p.filename,
      ...(p.takenAtMs !== undefined ? { takenAtMs: p.takenAtMs } : {}),
      ...(p.takenAtExact ? { takenAtExact: true as const } : {}),
    }));
  },
});

/** One picked photo's bytes at the full edge — returned to the page, never stored. */
export const photo = action({
  args: { state: v.string(), itemId: v.string() },
  handler: async (ctx, args): Promise<{ bytes: ArrayBuffer; mimeType: string }> => {
    const { session } = await ctx.runQuery(internal.googlePhotos.callerSession, {
      state: args.state,
    });
    const item = session?.items?.find((i) => i.id === args.itemId);
    if (!session || !item) throw new ConvexError('That photo is not part of this pick.');
    // Each fetch carries up to 8 MB through the server, and the same item can be asked for again.
    await takeLimitInAction(ctx, 'googlePhotosFetch');
    const res = await google(sizedBaseUrl(item.baseUrl, FULL_EDGE), { token: session.accessToken });
    if (!res?.ok) {
      console.warn(
        `googlePhotos.photo: ${res ? `Google answered ${res.status}` : 'no answer from Google'}`,
      );
      throw new ConvexError("Couldn't fetch that photo from Google Photos.");
    }
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > MAX_PHOTO_BYTES) throw new ConvexError('That photo is too large.');
    return { bytes, mimeType: res.headers.get('content-type') ?? item.mimeType };
  },
});

/** Done, or abandoned: delete the session at Google and its row here. Idempotent. */
export const close = action({
  args: { state: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const { session } = await ctx.runQuery(internal.googlePhotos.callerSession, args);
    if (!session) return null;
    await google(`${GOOGLE_PICKER_API}/sessions/${session.sessionId}`, {
      method: 'DELETE',
      token: session.accessToken,
    });
    await ctx.runMutation(internal.googlePhotos.deleteSession, { id: session._id });
    return null;
  },
});

/**
 * A picker session's lifetime when Google's token says none (`expires_in` absent): one hour, Google's
 * own. A session row is kept no longer than its token (or the picker's own expiry, if sooner).
 */
export const PICKER_SESSION_LIFETIME_MS = 3_600_000;

/** Expired picker sessions a page deletes at most (D380: a full page continues itself). */
const PICKER_SESSIONS_PAGE = 200;

/**
 * Cron: rows past their hour. Their token is dead at Google by then; the row goes too. A full page
 * continues itself through `retentionChain.pass` (D380); reports `deleted` (D376).
 */
export const pruneSessions = internalMutation({
  args: {},
  handler: async (ctx) => {
    const { page, cronReport } = await runChainTick(
      ctx,
      'prune photo picker sessions',
      chainPages['prune photo picker sessions'],
    );
    return { pruned: page.changed, cronReport };
  },
});

/** One page of {@link pruneSessions}, as a pass's nested transaction. */
export const pruneSessionsPage = internalMutation({
  args: { now: v.number() },
  handler: (ctx, { now }): Promise<ChainPageResult> =>
    chainPages['prune photo picker sessions'](ctx, now),
});

/** The prune's page, behind an object a test can spy on: the oldest expired sessions, deleted. */
export const chainPages = {
  'prune photo picker sessions': async (
    ctx: MutationCtx,
    now: number,
  ): Promise<ChainPageResult> => {
    const stale = await ctx.db
      .query('photoPickerSessions')
      .withIndex('by_expires_at', (q) => q.lt('expiresAt', now))
      .take(PICKER_SESSIONS_PAGE);
    for (const row of stale) await ctx.db.delete(row._id);
    return {
      changed: stale.length,
      full: stale.length >= PICKER_SESSIONS_PAGE,
      counts: { deleted: stale.length },
    };
  },
} satisfies { 'prune photo picker sessions': ChainPage };
