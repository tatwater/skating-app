/**
 * Clerk's webhook, verified (A08 post-merge / D174 amendment).
 *
 * Clerk posts a signed event to `POST /clerk-webhook` (`http.ts`) whenever a user record changes.
 * This module is the trust boundary for it: the signature is checked against
 * `CLERK_WEBHOOK_SIGNING_SECRET` before a byte of the body is believed, and what comes out is a
 * narrow, typed event — not Clerk's whole `UserJSON`.
 *
 * ## Why `standardwebhooks` and not `@clerk/backend/webhooks`
 *
 * Clerk's own `verifyWebhook` is a thin wrapper over the Standard Webhooks library plus an env
 * lookup from `@clerk/shared` — and `@clerk/shared` is the package this monorepo carries in two
 * majors (web on v4, mobile on v3; see the root README). Pulling `@clerk/backend` into the Convex
 * bundle would resolve whichever copy is hoisted. `standardwebhooks` is the verifier itself, pure
 * JS (HMAC-SHA-256 from the `@noble/hashes` it bundles, no Node crypto), so it bundles into the
 * Convex runtime as-is.
 *
 * ## What verification buys
 *
 * A forged `user.updated` could point a person's notification mail at an attacker's address — the
 * one write in the app that redirects private information without a sign-in. So a bad or missing
 * signature is a 400, a missing *or malformed* secret is a 500 (misconfiguration must surface as
 * itself in Clerk's delivery log, not as "signature rejected"), and the timestamp tolerance the
 * library enforces (5 minutes) closes replay of a captured request.
 *
 * Svix retries **any** non-2xx for about three days, 400s included — so the status codes are for
 * the operator reading the endpoint's Messages tab, not for steering retries. What the retries do
 * buy is that an event posted before the secret is set is not lost once it lands.
 */

import { Webhook } from 'standardwebhooks';
import { type ClerkUserEmails, primaryEmailOf } from './clerkEmail';

/** The events this app acts on, reduced to what the profile mirror and the auth sender need. */
export type ClerkWebhookEvent =
  | {
      type: 'user.created' | 'user.updated';
      clerkUserId: string;
      /** `null` when the account has no address at all; `undefined` never — absent is `null`. */
      email: string | null;
      profileImageUrl: string | null;
      /** Clerk's `updated_at` (ms) — the recency stamp `applyClerkMirrors` orders writes by. */
      updatedAt: number | null;
    }
  | { type: 'user.deleted'; clerkUserId: string | null }
  | ClerkAuthEmail
  | { type: 'ignored'; raw: string };

/**
 * **The notices of Clerk's that are ours too** (D479), by Clerk's template slug: each needs nothing
 * from Clerk's template data but the address it goes to, except the invitation, whose link is
 * Clerk's own. Where each slug comes from, since Clerk documents no list of them:
 *
 * - `invitation` — Clerk's Backend API (`template_slug` on *Create an invitation*, default
 *   `invitation`) and `clerk/javascript`'s `InvitationApi.ts`. Confirmed.
 * - `sign_in_attempt_email_not_found` — named in a public issue of another Clerk app (2026-11-30);
 *   not in Clerk's docs. Unproven until dev's first one is seen.
 * - `passkey_added`, `passkey_removed`, `sign_up_attempt_email_exists` — read off the dashboard's
 *   template names the way the three above it are spelled. Unproven until dev's first one is seen.
 *
 * A slug that turns out wrong fails safe while Clerk's own delivery is on: that email is ignored here
 * and Clerk still sends its own. The webhook logs every slug it leaves to Clerk, so dev's log shows
 * the real one the first time each fires (B08 §18).
 */
export const CLERK_NOTICE_SLUGS = {
  passkey_added: 'passkeyAdded',
  passkey_removed: 'passkeyRemoved',
  sign_in_attempt_email_not_found: 'signInNoAccount',
  sign_up_attempt_email_exists: 'signUpExisting',
  invitation: 'invitation',
} as const;
export type ClerkNoticeSlug = keyof typeof CLERK_NOTICE_SLUGS;

/** Every `email.created` slug that is ours to send (D444, D479). */
export const OUR_EMAIL_SLUGS = [
  'verification_code',
  'primary_email_address_changed',
  'account_locked',
  ...(Object.keys(CLERK_NOTICE_SLUGS) as ClerkNoticeSlug[]),
] as const;
export type OurEmailSlug = (typeof OUR_EMAIL_SLUGS)[number];

/**
 * Templates switched off on purpose, neither Clerk's to send nor ours: *Sign in from new device*
 * (D444).
 */
export const SWITCHED_OFF_SLUGS: ReadonlySet<string> = new Set(['new_device_sign_in']);

const isOurSlug = (slug: string): slug is OurEmailSlug =>
  (OUR_EMAIL_SLUGS as readonly string[]).includes(slug);

/**
 * **An email Clerk asks us to send** (`email.created`, B08 D444, D479), reduced to what our template
 * needs: one of the slugs that are ours, the address, the account (none yet for a sign-up code or an
 * invitation), when Clerk made it and the requesting IP Clerk saw. The code is carried to the send and
 * nowhere else: never logged, never stored.
 */
export type ClerkAuthEmail = {
  type: 'email.created';
  /** Clerk's email id (`ema_…`): one send per id, and Resend's idempotency key. */
  emailId: string;
  to: string;
  clerkUserId: string | null;
  /** The event's own time (ms). */
  createdAt: number;
  /** The requester's IP as Clerk saw it (`event_attributes.http_request.client_ip`). */
  clientIp: string | null;
} & (
  | { slug: 'verification_code'; code: string }
  | { slug: 'primary_email_address_changed'; newEmail: string }
  | { slug: 'account_locked'; lockoutDuration: string | null; unlockTime: string | null }
  | { slug: Exclude<ClerkNoticeSlug, 'invitation'> }
  | {
      slug: 'invitation';
      /** Clerk's own link (`action_url`), sent exactly as Clerk gave it: never rewritten or tracked. */
      actionUrl: string;
      /** How many days the invitation lasts (`invitation.expires_in_days`); unread, none. */
      expiresInDays: number | null;
    }
);

/** Clerk's invitation link: an absolute `https` URL, or nothing we will send. */
function actionUrlOf(x: unknown): string | null {
  const raw = str(x);
  if (raw === null || raw.trim() !== raw) return null;
  try {
    return new URL(raw).protocol === 'https:' ? raw : null;
  } catch {
    return null;
  }
}

/** A whole number of days from 1 to 365, as a number or its digits; anything else, none. */
function daysOf(x: unknown): number | null {
  const n = typeof x === 'number' ? x : typeof x === 'string' && /^\d+$/.test(x) ? Number(x) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : null;
}

/** A one-time code as Clerk sends one: digits only. */
const OTP = /^\d{4,10}$/;

const str = (x: unknown): string | null => (typeof x === 'string' && x.length > 0 ? x : null);

export class ClerkWebhookError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 500,
  ) {
    super(message);
    this.name = 'ClerkWebhookError';
  }
}

/**
 * Verify a request from Clerk and reduce it to a {@link ClerkWebhookEvent}. Throws
 * {@link ClerkWebhookError} with the HTTP status the route should answer with.
 */
export async function verifyClerkWebhook(
  request: Request,
  secret: string | undefined = process.env.CLERK_WEBHOOK_SIGNING_SECRET,
): Promise<ClerkWebhookEvent> {
  if (!secret) {
    throw new ClerkWebhookError('CLERK_WEBHOOK_SIGNING_SECRET is not set', 500);
  }
  // Constructed before the request is read: the constructor base64-decodes the secret, so a value
  // pasted with a stray character fails *here*, as the misconfiguration it is — not inside the
  // signature check below, where it would read as every delivery being forged.
  let webhook: Webhook;
  try {
    webhook = new Webhook(secret);
  } catch (err) {
    throw new ClerkWebhookError(
      `CLERK_WEBHOOK_SIGNING_SECRET is malformed: ${err instanceof Error ? err.message : String(err)}`,
      500,
    );
  }
  const headers = {
    'webhook-id': request.headers.get('svix-id') ?? '',
    'webhook-timestamp': request.headers.get('svix-timestamp') ?? '',
    'webhook-signature': request.headers.get('svix-signature') ?? '',
  };
  const body = await request.text();
  let payload: unknown;
  try {
    payload = webhook.verify(body, headers);
  } catch (err) {
    throw new ClerkWebhookError(
      `signature rejected: ${err instanceof Error ? err.message : String(err)}`,
      400,
    );
  }
  return reduceEvent(payload);
}

/** The reduction on its own, so a test can drive the shape without signing. */
export function reduceEvent(payload: unknown): ClerkWebhookEvent {
  const event = payload as { type?: unknown; data?: unknown } | null;
  const type = typeof event?.type === 'string' ? event.type : '';
  const data = (event?.data ?? {}) as Record<string, unknown>;
  const id = typeof data.id === 'string' ? data.id : null;
  if (type === 'user.created' || type === 'user.updated') {
    // Authentic but unprocessable: acknowledged, not rejected. A non-2xx would have Svix redeliver
    // an event that can never become valid for days; the log line is the right terminal answer.
    if (!id) {
      console.warn(`clerk-webhook: ${type} without a user id — ignored`);
      return { type: 'ignored', raw: `${type}:no-id` };
    }
    return {
      type,
      clerkUserId: id,
      email: primaryEmailOf(data as ClerkUserEmails),
      profileImageUrl: typeof data.image_url === 'string' ? data.image_url : null,
      updatedAt: typeof data.updated_at === 'number' ? data.updated_at : null,
    };
  }
  if (type === 'user.deleted') return { type, clerkUserId: id };
  if (type === 'email.created') return reduceEmail(event as Record<string, unknown>, data);
  return { type: 'ignored', raw: type };
}

/** `email.created`: one of ours, whole, or ignored with the reason in the log (never the content). */
function reduceEmail(
  event: Record<string, unknown>,
  data: Record<string, unknown>,
): ClerkWebhookEvent {
  const slug = str(data.slug) ?? '';
  if (!isOurSlug(slug)) {
    // Every other template stays on Clerk's delivery (B08 §6). Its slug is logged (a template's
    // name, never a person's), so a template that should be ours shows here under its real name; and
    // one Clerk has been told not to deliver is said louder, since then nobody sends it.
    const name = slug || 'no-slug';
    if (data.delivered_by_clerk === false && !SWITCHED_OFF_SLUGS.has(slug)) {
      console.warn(`clerk-webhook: email.created (${name}) — not ours, and Clerk isn't sending it`);
    } else {
      console.log(`clerk-webhook: email.created (${name}) is Clerk's to send — ignored`);
    }
    return { type: 'ignored', raw: `email.created:${name}` };
  }
  const emailId = str(data.id);
  const to = str(data.to_email_address);
  const vars = (data.data ?? {}) as Record<string, unknown>;
  const http = ((event.event_attributes as Record<string, unknown> | undefined)?.http_request ??
    {}) as Record<string, unknown>;
  const head = {
    type: 'email.created' as const,
    clerkUserId: str(data.user_id),
    createdAt: typeof event.timestamp === 'number' ? event.timestamp : Date.now(),
    clientIp: str(http.client_ip),
  };
  if (emailId === null || to === null) {
    console.warn(`clerk-webhook: email.created (${slug}) without an id or an address — ignored`);
    return { type: 'ignored', raw: `email.created:${slug}:incomplete` };
  }
  if (slug === 'verification_code') {
    const code = str(vars.otp_code);
    if (code === null || !OTP.test(code)) {
      console.warn('clerk-webhook: email.created (verification_code) without a code — ignored');
      return { type: 'ignored', raw: `email.created:${slug}:no-code` };
    }
    return { ...head, emailId, to, slug, code };
  }
  if (slug === 'primary_email_address_changed') {
    const newEmail = str(vars.new_email_address);
    if (newEmail === null) {
      console.warn('clerk-webhook: email.created (address changed) without the new one — ignored');
      return { type: 'ignored', raw: `email.created:${slug}:no-address` };
    }
    return { ...head, emailId, to, slug, newEmail };
  }
  if (slug === 'invitation') {
    const actionUrl = actionUrlOf(vars.action_url);
    if (actionUrl === null) {
      console.warn('clerk-webhook: email.created (invitation) without a link — ignored');
      return { type: 'ignored', raw: `email.created:${slug}:no-link` };
    }
    const invitation = (vars.invitation ?? {}) as Record<string, unknown>;
    return {
      ...head,
      emailId,
      to,
      slug,
      actionUrl,
      expiresInDays: daysOf(invitation.expires_in_days),
    };
  }
  if (slug !== 'account_locked') return { ...head, emailId, to, slug };
  return {
    ...head,
    emailId,
    to,
    slug,
    lockoutDuration: str(vars.lockout_duration),
    unlockTime: str(vars.unlock_time),
  };
}
