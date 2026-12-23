/**
 * **Strava telling us when someone removes Gli** (D487): the deauthorization webhook's work, and the
 * three one-time setup actions for its subscription. The routes are `lib/stravaWebhookRoute.ts`.
 *
 * Before this, a person who removed Gli in Strava's own settings kept a dead connection row here
 * until their next push found the authorization gone (D482), and that row held one of the ten
 * invited places (D481). Now Strava's event starts a check at once:
 *
 * 1. {@link claimDeauthorizationCheck}: the event names an athlete. Each connection we hold for that
 *    athlete whose last check is older than {@link DEAUTH_CHECK_WINDOW_MS} is stamped and gets one
 *    check, {@link DEAUTH_CHECK_DELAY_MS} later; one checked inside the window gets none. An athlete
 *    we hold nothing for (a stranger, or a row our own disconnect or erasure already let go, whose
 *    revoke makes Strava send this same event) is a quiet no-op, with nothing written.
 * 2. {@link confirmDeauthorization}: the event is a hint, never proof, since Strava doesn't sign it.
 *    The check trades the stored refresh token at Strava (`strava.refreshConnection`, the push's own
 *    path), and only #307's certain answer, Strava refusing the refresh token itself
 *    (`refreshLost`), lets the row go, through `forgetLostConnection`, which also revokes it. Still
 *    authorized: the fresh tokens are kept and the row stays, with one log line. Anything unclear
 *    (no answer, another refusal) is tried again, {@link DEAUTH_CHECK_TRIES} tries in all; after
 *    that the row stays, and the next push settles it as before.
 *
 * The setup ({@link subscribe}, {@link viewSubscription}, {@link unsubscribe}) is run by hand once
 * per Strava app through `@skating/deployment-data`'s `run-function`; each returns only what is safe
 * in a public transcript: never the secret, the callback address, a token or the client secret.
 */

import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { STRAVA_WEBHOOK_PREFIX, stravaCallback, webhookSecret } from './lib/stravaWebhookRoute';
import { refreshConnection, stravaConfigured } from './strava';

/**
 * A connection checked this recently gets no second check from another event, whatever a repeated
 * or forged event does: one check an hour per connection, of at most {@link DEAUTH_CHECK_TRIES}
 * token calls, so 72 a day per connection at the very worst (Strava never answering clearly) and 24
 * when it answers. The cost: a real removal inside an hour of a check that found Gli still
 * authorized waits for the next push, as before the webhook. A connect clears the stamp, so a
 * reconnect starts afresh.
 */
export const DEAUTH_CHECK_WINDOW_MS = 60 * 60 * 1000;

/** The check waits a minute after the event, so Strava's own revocation has surely landed. */
export const DEAUTH_CHECK_DELAY_MS = 60 * 1000;

/**
 * A check with no certain answer (no answer, a 5xx, a refusal that names something else) is tried
 * again, this many times in all, ten minutes further apart each time: all inside the window, since
 * Strava sends the event once and the one check is what the removal gets.
 */
export const DEAUTH_CHECK_TRIES = 3;
export const DEAUTH_RETRY_MS = 10 * 60 * 1000;

/** One athlete's rows read at most: a person holds one Strava row; a few people could share one. */
const ROWS_PER_ATHLETE = 10;

/**
 * Internal: an event says `athleteId` removed Gli. Stamps and schedules one check for each of that
 * athlete's connections outside the window; returns how many it scheduled.
 */
export const claimDeauthorizationCheck = internalMutation({
  args: { athleteId: v.string() },
  handler: async (ctx, { athleteId }): Promise<number> => {
    if (!stravaConfigured()) return 0;
    const rows = await ctx.db
      .query('activityConnections')
      .withIndex('by_provider_external', (q) =>
        q.eq('provider', 'strava').eq('externalUserId', athleteId),
      )
      .take(ROWS_PER_ATHLETE);
    const now = Date.now();
    let scheduled = 0;
    for (const row of rows) {
      if (!row.refreshToken) continue;
      if (row.deauthCheckAt !== undefined && now - row.deauthCheckAt < DEAUTH_CHECK_WINDOW_MS) {
        continue;
      }
      await ctx.db.patch(row._id, { deauthCheckAt: now });
      // The row's id, not its token, rides in the scheduled call (D482's note on tokens in args).
      await ctx.scheduler.runAfter(
        DEAUTH_CHECK_DELAY_MS,
        internal.stravaWebhook.confirmDeauthorization,
        { connectionId: row._id, athleteId },
      );
      scheduled++;
    }
    return scheduled;
  },
});

/** Internal: what the check needs of one connection, or `null` when it's gone or holds no token. */
export const connectionToCheck = internalQuery({
  args: { connectionId: v.id('activityConnections') },
  handler: async (ctx, { connectionId }) => {
    const row = await ctx.db.get(connectionId);
    if (row?.provider !== 'strava' || !row.refreshToken) return null;
    return {
      userId: row.userId,
      externalUserId: row.externalUserId,
      refreshToken: row.refreshToken,
      scopes: row.scopes,
    };
  },
});

/** How a check ended, for the tests and the scheduled function's own record. */
export type DeauthorizationCheck =
  | 'off'
  | 'already_gone'
  | 'forgotten'
  | 'authorized'
  | 'changed'
  /** No certain answer; tried again later, unless this was the last try. */
  | 'unclear';

/**
 * Internal: ask Strava whether the connection's authorization is really gone, by trading its refresh
 * token; only a certain "gone" lets the row go (see the module note). A row that now holds another
 * athlete (reconnected in place meanwhile) isn't the one the event named, and is left alone.
 */
export const confirmDeauthorization = internalAction({
  args: {
    connectionId: v.id('activityConnections'),
    athleteId: v.string(),
    attempt: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<DeauthorizationCheck> => {
    if (!stravaConfigured()) return 'off';
    const row = await ctx.runQuery(internal.stravaWebhook.connectionToCheck, {
      connectionId: args.connectionId,
    });
    if (row === null) return 'already_gone';
    if (row.externalUserId !== args.athleteId) return 'changed';
    const held = await refreshConnection(ctx, row.userId, row);
    if (held.kind === 'lost') {
      const forgot = await ctx.runMutation(internal.strava.forgetLostConnection, {
        userId: row.userId,
        refreshToken: held.refreshToken,
      });
      return forgot ? 'forgotten' : 'changed';
    }
    if (held.kind === 'token') {
      console.log(
        'strava.webhook: a deauthorization event, but Strava still holds the authorization; the connection stays',
      );
      return 'authorized';
    }
    if (held.kind === 'stale') return 'changed';
    // The account is being deleted: its erasure lets the row go, and the fresh tokens were revoked.
    if (held.kind === 'refused') return 'already_gone';
    const attempt = args.attempt ?? 1;
    if (attempt < DEAUTH_CHECK_TRIES) {
      console.warn(
        `strava.webhook: no certain answer from Strava; trying again (try ${attempt} of ${DEAUTH_CHECK_TRIES})`,
      );
      await ctx.scheduler.runAfter(
        DEAUTH_RETRY_MS * attempt,
        internal.stravaWebhook.confirmDeauthorization,
        { ...args, attempt: attempt + 1 },
      );
    } else {
      console.warn(
        `strava.webhook: no certain answer from Strava after ${attempt} tries; the connection stays for its next use to settle`,
      );
    }
    return 'unclear';
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// The one-time setup (run by hand through `@skating/deployment-data`'s run-function)
// ─────────────────────────────────────────────────────────────────────────────

/** Strava's push subscriptions (<https://developers.strava.com/docs/webhooks/>). */
const STRAVA_SUBSCRIPTIONS_URL = 'https://www.strava.com/api/v3/push_subscriptions';

/** Strava's cap on `callback_url`. */
const CALLBACK_URL_MAX = 255;

/** A setup action's answer when it did nothing: why, in words safe for a public transcript. */
interface Refused {
  ok: false;
  refused: string;
}

/** A setup action's answer when Strava refused or couldn't be reached. */
interface StravaSaid {
  ok: false;
  /** Strava's status, or `null` when there was no answer. */
  status: number | null;
  /** Strava's fault, by its schema words only (`stravaFaults`), and its message when it's plain words. */
  said: string;
}

/** The app's credentials, or why the setup can't run. */
function appCredentials(): { clientId: string; clientSecret: string } | Refused {
  if (!stravaConfigured()) {
    return {
      ok: false,
      refused:
        'STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET are not both set on this deployment; nothing was done',
    };
  }
  return {
    clientId: process.env.STRAVA_CLIENT_ID as string,
    clientSecret: process.env.STRAVA_CLIENT_SECRET as string,
  };
}

/** This deployment's own site address, without a trailing slash. */
function siteUrl(): string | null {
  const site = process.env.CONVEX_SITE_URL;
  return site ? site.replace(/\/+$/, '') : null;
}

/**
 * Plain words: letters, digits, spaces and `_ . : -`, short. A subscription fault reads like
 * `PushSubscription.callback url not verifiable` or `… already exists`, with spaces the push path's
 * `stravaFaults` drops; none of these can hold an address (no `/`) or a secret's length.
 */
const PLAIN = /^[\w .:-]{1,30}$/;
const plain = (x: unknown): string => (typeof x === 'string' && PLAIN.test(x) ? x : '');

/** What Strava said, kept to words that can't carry a value: its message and its faults' words. */
function stravaSaid(status: number | null, body: unknown): StravaSaid {
  const errors = (body as { errors?: unknown } | null)?.errors;
  const faults = (Array.isArray(errors) ? errors.slice(0, 5) : []).map((e) => {
    const f = (typeof e === 'object' && e !== null ? e : {}) as Record<string, unknown>;
    return `${plain(f.resource) || '?'}.${plain(f.field) || '?'} ${plain(f.code) || '?'}`;
  });
  const message = plain((body as { message?: unknown } | null)?.message);
  const said = [message, ...faults].filter(Boolean).join('; ');
  return { ok: false, status, said: said || (status === null ? 'no answer' : 'no fault given') };
}

/** One call to Strava's subscriptions endpoint: its status and body, or `null` on no answer. */
async function callStrava(
  url: string,
  init: RequestInit,
): Promise<{ status: number; ok: boolean; body: unknown } | null> {
  try {
    const res = await fetch(url, init);
    const body: unknown = res.status === 204 ? null : await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, body };
  } catch {
    return null;
  }
}

/** A subscription as the setup reports it: no address, only where it points. */
interface SubscriptionView {
  id: number;
  createdAt: string | null;
  updatedAt: string | null;
  /** The host the callback names (a `.convex.site` host is public). */
  callbackHost: string | null;
  /** Its callback is this deployment's webhook route. */
  pointsHere: boolean;
  /** Its callback is this deployment's route with today's secret, so events would be accepted. */
  secretMatches: boolean;
  /** Its callback has something after the route's path, where the first form's secret was. */
  secretInPath: boolean;
}

/** The app's subscriptions, read for the setup, or what Strava said instead. */
async function listSubscriptions(app: {
  clientId: string;
  clientSecret: string;
}): Promise<{ ok: true; subscriptions: SubscriptionView[] } | StravaSaid> {
  const query = new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret });
  const answer = await callStrava(`${STRAVA_SUBSCRIPTIONS_URL}?${query.toString()}`, {
    method: 'GET',
  });
  if (answer === null) return stravaSaid(null, null);
  if (!answer.ok || !Array.isArray(answer.body)) return stravaSaid(answer.status, answer.body);
  const site = siteUrl();
  const secret = webhookSecret();
  const ours =
    site !== null && secret !== null
      ? [stravaCallback(site, secret), `${site}${STRAVA_WEBHOOK_PREFIX}${secret}`]
      : [];
  const subscriptions = answer.body.flatMap((raw): SubscriptionView[] => {
    const s = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    if (typeof s.id !== 'number') return [];
    const callback = typeof s.callback_url === 'string' ? s.callback_url : '';
    let parsed: URL | null = null;
    try {
      parsed = new URL(callback);
    } catch {
      parsed = null;
    }
    const pointsHere =
      parsed !== null &&
      site !== null &&
      parsed.origin === new URL(site).origin &&
      parsed.pathname.startsWith(STRAVA_WEBHOOK_PREFIX);
    const when = (x: unknown) => (typeof x === 'string' && /^[\dT:.Z+-]{1,40}$/.test(x) ? x : null);
    return [
      {
        id: s.id,
        createdAt: when(s.created_at),
        updatedAt: when(s.updated_at),
        callbackHost: parsed?.host ?? null,
        pointsHere,
        secretMatches: ours.includes(callback),
        secretInPath: pointsHere && parsed?.pathname !== STRAVA_WEBHOOK_PREFIX,
      },
    ];
  });
  return { ok: true, subscriptions };
}

/**
 * Internal, run by hand once: subscribe this Strava app to its events, at this deployment's webhook
 * (`<CONVEX_SITE_URL>/strava/webhook/?key=<STRAVA_WEBHOOK_SECRET>`, the secret also the
 * `verify_token`).
 * Strava checks the address with a `GET` before it answers. Refuses, doing nothing, while a Strava
 * variable or the secret is unset. Returns the subscription's id and the host it points at.
 */
export const subscribe = internalAction({
  args: {},
  handler: async (): Promise<
    { ok: true; subscriptionId: number; callbackHost: string } | Refused | StravaSaid
  > => {
    const app = appCredentials();
    if ('ok' in app) return app;
    const secret = webhookSecret();
    if (secret === null) {
      return {
        ok: false,
        refused:
          'STRAVA_WEBHOOK_SECRET is unset, or not 32 to 128 letters, digits, - or _; nothing was done',
      };
    }
    const site = siteUrl();
    if (site === null) {
      return { ok: false, refused: 'CONVEX_SITE_URL is unset here; nothing was done' };
    }
    const callback = stravaCallback(site, secret);
    if (callback.length > CALLBACK_URL_MAX) {
      return {
        ok: false,
        refused: `the callback address would be longer than Strava's ${CALLBACK_URL_MAX} characters: set a shorter STRAVA_WEBHOOK_SECRET; nothing was done`,
      };
    }
    const answer = await callStrava(STRAVA_SUBSCRIPTIONS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: app.clientId,
        client_secret: app.clientSecret,
        callback_url: callback,
        verify_token: secret,
      }).toString(),
    });
    if (answer === null) return stravaSaid(null, null);
    const id = (answer.body as { id?: unknown } | null)?.id;
    if (!answer.ok || typeof id !== 'number') return stravaSaid(answer.status, answer.body);
    return { ok: true, subscriptionId: id, callbackHost: new URL(site).host };
  },
});

/**
 * Internal, run by hand: the app's subscription (Strava allows one), by id, dates, the host it
 * points at, whether that is this deployment's webhook, whether it carries today's secret, and
 * whether the secret is in the path, where Convex's log shows it.
 */
export const viewSubscription = internalAction({
  args: {},
  handler: async (): Promise<
    { ok: true; subscriptions: SubscriptionView[] } | Refused | StravaSaid
  > => {
    const app = appCredentials();
    if ('ok' in app) return app;
    return await listSubscriptions(app);
  },
});

/**
 * Internal, run by hand: delete the app's subscription. Without arguments, the one that points at
 * this deployment's webhook; one that points anywhere else is left alone, and said so. With
 * `subscriptionId` (as `viewSubscription` lists it), that one of the app's, wherever it points, so a
 * stray subscription is deleted without the app's secret passing through a terminal. Strava answers
 * 204.
 */
export const unsubscribe = internalAction({
  args: { subscriptionId: v.optional(v.number()) },
  handler: async (_ctx, args): Promise<{ ok: true; deleted: number } | Refused | StravaSaid> => {
    const app = appCredentials();
    if ('ok' in app) return app;
    const listed = await listSubscriptions(app);
    if (!listed.ok) return listed;
    const chosen =
      args.subscriptionId === undefined
        ? listed.subscriptions.filter((s) => s.pointsHere)
        : listed.subscriptions.filter((s) => s.id === args.subscriptionId);
    if (chosen.length !== 1) {
      return {
        ok: false,
        refused:
          args.subscriptionId === undefined
            ? `${chosen.length} of the app's ${listed.subscriptions.length} subscription(s) point at this deployment's webhook; nothing was deleted`
            : `the app has no subscription ${args.subscriptionId}; nothing was deleted`,
      };
    }
    const id = (chosen[0] as SubscriptionView).id;
    const query = new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret });
    const answer = await callStrava(`${STRAVA_SUBSCRIPTIONS_URL}/${id}?${query.toString()}`, {
      method: 'DELETE',
    });
    if (answer === null) return stravaSaid(null, null);
    if (!answer.ok) return stravaSaid(answer.status, answer.body);
    return { ok: true, deleted: id };
  },
});
