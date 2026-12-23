/**
 * **Strava's deauthorization webhook** (D487): the two routes `http.ts` mounts under
 * {@link STRAVA_WEBHOOK_PREFIX}, the subscription's validation `GET` and its event `POST`.
 *
 * **Strava does not sign these calls** (<https://developers.strava.com/docs/webhooks/> gives no way
 * to authenticate an event), so the address is the only key: it carries `STRAVA_WEBHOOK_SECRET` as
 * its `key`, compared in constant time. A wrong or missing secret, or the variable unset or malformed on this
 * deployment, is answered with the status and words Convex's router gives a path it doesn't route,
 * so a prober learns nothing about the secret (that the route exists shows in timing: it runs an
 * action, an unrouted path doesn't). Nothing here logs the secret or the address, and
 * Convex's own log names the path without its query (`lib/webhookAddress`). The first subscription
 * was made with the secret as the path's last segment, which that log does show: the route still
 * takes that form, so events keep arriving until the founder subscribes again with a new secret.
 *
 * **An event is a hint, never proof.** A forged one with the right address is still only a reason
 * to ask Strava: `stravaWebhook.claimDeauthorizationCheck` starts at most one check per connection
 * per window, and only for an athlete we hold a connection for; the check itself is a token refresh,
 * and only Strava refusing the refresh token lets the row go (`stravaWebhook.ts`). Every call with
 * the right address is answered 200 at once (Strava retries anything else, up to three attempts), and
 * whatever isn't a deauthorization is ignored.
 */

import { internal } from '../_generated/api';
import type { ActionCtx } from '../_generated/server';
import { notRouted, pathCarries, queryCarries, sameSecret, usableSecret } from './webhookAddress';

/** Where the webhook lives. */
export const STRAVA_WEBHOOK_PREFIX = '/strava/webhook/';

/** The address a subscription is given: the secret in the query, which Convex's log leaves out. */
export const stravaCallback = (site: string, secret: string): string =>
  `${site}${STRAVA_WEBHOOK_PREFIX}?key=${secret}`;

/** A larger body than any event Strava sends is ignored unread. */
const MAX_EVENT_BYTES = 4096;

/** Strava's challenge is echoed back, so only a short run of printable ASCII is. */
const CHALLENGE_SHAPE = /^[\x21-\x7e]{1,255}$/;

/** This deployment's webhook secret, or `null` while it is unset or not a usable one. */
export function webhookSecret(): string | null {
  return usableSecret(process.env.STRAVA_WEBHOOK_SECRET);
}

/** The secret this deployment holds, when the request's address carries exactly it. */
async function addressSecret(url: URL): Promise<string | null> {
  const secret = webhookSecret();
  const carried =
    (await queryCarries(url, STRAVA_WEBHOOK_PREFIX, secret)) ||
    (await pathCarries(url, STRAVA_WEBHOOK_PREFIX, secret));
  return carried ? secret : null;
}

/**
 * The validation request's address, its query read whichever way Strava joins its own parameters to
 * ours: with `&`, or with a second `?`, since its documentation shows only an address without any.
 */
function validationUrl(request: Request): URL {
  const url = new URL(request.url);
  url.search = url.search.slice(1).replaceAll('?', '&');
  return url;
}

/**
 * `GET`: Strava's check while a subscription is being made. `hub.mode` must be `subscribe` and
 * `hub.verify_token` the same secret (the subscribe action sends it as both); the answer echoes
 * `hub.challenge` as JSON, which Strava wants within two seconds.
 */
export async function validateStravaWebhook(_ctx: ActionCtx, request: Request): Promise<Response> {
  const url = validationUrl(request);
  const secret = await addressSecret(url);
  if (secret === null) return notRouted(url);
  const mode = url.searchParams.get('hub.mode');
  const challenge = url.searchParams.get('hub.challenge') ?? '';
  const token = url.searchParams.get('hub.verify_token') ?? '';
  if (
    mode !== 'subscribe' ||
    !CHALLENGE_SHAPE.test(challenge) ||
    !(await sameSecret(token, secret))
  ) {
    return notRouted(url);
  }
  return new Response(JSON.stringify({ 'hub.challenge': challenge }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * `POST`: one event. A deauthorization for an athlete is handed to `claimDeauthorizationCheck` (one
 * mutation, which may schedule the check); anything else, or a body this can't read, is ignored.
 * Answered 200 either way, before any call to Strava.
 */
export async function receiveStravaEvent(ctx: ActionCtx, request: Request): Promise<Response> {
  const url = new URL(request.url);
  if ((await addressSecret(url)) === null) return notRouted(url);
  const text = await readCapped(request, MAX_EVENT_BYTES);
  const athleteId = text !== null ? deauthorizedAthlete(parseJson(text)) : null;
  if (athleteId !== null) {
    await ctx.runMutation(internal.stravaWebhook.claimDeauthorizationCheck, { athleteId });
  }
  return new Response(null, { status: 200 });
}

/**
 * The body as text, or `null` once it passes `max` bytes: read through the stream and stopped there,
 * so a large body is never held whole, whether or not it declared its length.
 */
async function readCapped(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? '0') > max) return null;
  if (request.body === null) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The athlete an event says has removed Gli, as we store it (`externalUserId`), or `null` for any
 * other event. A deauthorization is an athlete `update` whose `updates` hold `"authorized": "false"`
 * (Strava: "there is always an "authorized" : "false" key-value pair"); the athlete is `owner_id`.
 */
export function deauthorizedAthlete(event: unknown): string | null {
  if (typeof event !== 'object' || event === null) return null;
  const e = event as Record<string, unknown>;
  if (e.object_type !== 'athlete' || e.aspect_type !== 'update') return null;
  const updates = e.updates as Record<string, unknown> | null | undefined;
  if (typeof updates !== 'object' || updates === null) return null;
  if (updates.authorized !== 'false' && updates.authorized !== false) return null;
  const owner = e.owner_id;
  if (typeof owner === 'number' && Number.isSafeInteger(owner) && owner > 0) return String(owner);
  if (typeof owner === 'string' && /^[1-9]\d{0,19}$/.test(owner)) return owner;
  return null;
}
