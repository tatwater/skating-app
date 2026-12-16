/**
 * **Resend's inbound webhook, verified** (B06-2, plan §3.1; D431). Resend posts `email.received` to
 * `POST /resend-inbound` (`http.ts`) for every email its domain receives — for every address, and to
 * every endpoint on the account, dev's and production's alike. This module is the trust boundary:
 * the signature is checked against `RESEND_WEBHOOK_SECRET` before a byte of the body is believed,
 * and what comes out is a narrow, typed event with **no subject and no words** — the subject is never
 * read here, so it can't reach the ledger or a log.
 *
 * Resend signs the Svix way (`svix-id`, `svix-timestamp`, `svix-signature`, over the raw body), the
 * same scheme as Clerk's webhook (`lib/clerkWebhook.ts`): the one verifier, {@link verifySvixRequest},
 * is written so that module could adopt it. The status codes:
 *
 * - the secret unset or malformed: **500**, so the misconfiguration reads as itself in Resend's
 *   delivery log and its retries (about 27 hours of them) hold the mail until the secret is set;
 * - a signature rejected or a timestamp outside the library's five-minute tolerance: **400**;
 * - verified, any other event, or a payload this can't read: an `ignored` event, which the route
 *   answers 200 — an authentic delivery that can never become valid must not be redelivered for a
 *   day.
 *
 * No error here carries the secret, a header's value or the body: each has a fixed message.
 */

import { Webhook } from 'standardwebhooks';

/** Why a request was refused, and the status the route answers. Messages are fixed text. */
export class SvixWebhookError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 500,
  ) {
    super(message);
    this.name = 'SvixWebhookError';
  }
}

/**
 * **A Svix-signed request, verified**: the payload it carried, parsed, once its signature over the
 * raw body (read once) passed. Throws {@link SvixWebhookError}: 500 for an unset or malformed secret
 * (`secretName` names it in the message, never its value), 400 for a signature, timestamp or body the
 * verifier refuses — and for a request missing one of the three signature headers, before its body
 * is read.
 */
export async function verifySvixRequest(
  request: Request,
  secret: string | undefined,
  secretName: string,
): Promise<unknown> {
  if (!secret) throw new SvixWebhookError(`${secretName} is not set`, 500);
  // Constructed before the request is read: the constructor base64-decodes the secret, so a value
  // pasted with a stray character fails here, as the misconfiguration it is — not inside the check
  // below, where it would read as every delivery being forged.
  let webhook: Webhook;
  try {
    webhook = new Webhook(secret);
  } catch {
    throw new SvixWebhookError(`${secretName} is malformed`, 500);
  }
  const headers = {
    'webhook-id': request.headers.get('svix-id') ?? '',
    'webhook-timestamp': request.headers.get('svix-timestamp') ?? '',
    'webhook-signature': request.headers.get('svix-signature') ?? '',
  };
  // A request missing any of the three is refused before its body is read: it can never verify, and
  // an unsigned stranger never gets to make us read what it sent.
  if (Object.values(headers).some((h) => h.trim() === '')) {
    throw new SvixWebhookError('signature rejected', 400);
  }
  const body = await request.text();
  try {
    return webhook.verify(body, headers);
  } catch {
    throw new SvixWebhookError('signature rejected', 400);
  }
}

/** The provider's id for a received email: what the ledger keys on and the fetch puts in a URL. */
const EMAIL_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** Whether `id` has the shape of a provider email id (a UUID today): letters, digits, `-` and `_`. */
export function isEmailId(id: unknown): id is string {
  return typeof id === 'string' && EMAIL_ID.test(id);
}

/** The most recipient values one event carries into routing: far past any real email's. */
export const MAX_EVENT_RECIPIENTS = 100;
/** The longest recipient or sender value read: past it, the value is dropped (a header line's). */
const MAX_EVENT_VALUE = 2_048;

/** An email received, as far as routing and the ledger need it: never its subject or words. */
export type InboundEmailEvent = {
  type: 'email.received';
  emailId: string;
  /**
   * The `from` value as the provider gave it; `''` when it gave none. Resend documents it as the bare
   * address ("For received events, this is the bare email address only",
   * https://resend.com/docs/webhooks/emails/received, read 2026-12-14), and the first live delivery
   * agreed; a display-form value (`Name <a@b>`) is read the same way, in case one ever arrives. The
   * sender's name is taken at the fetch, from the email's `From` header (`lib/supportInbound`).
   */
  from: string;
  /** Every `to`, `cc` and `received_for` value, in that order, at most {@link MAX_EVENT_RECIPIENTS}. */
  recipients: string[];
  /**
   * The envelope's own recipients (`received_for`), at most {@link MAX_EVENT_RECIPIENTS}, read on
   * their own budget: a post with a hundred `to` and `cc` values crowds them out of `recipients`, and
   * the group archive's routing (B08-3a) must always see the address the mail was delivered to.
   */
  receivedFor: string[];
  /** The email's `Message-ID` as given, or `null`. */
  messageId: string | null;
};

/** Why a verified delivery is acknowledged and not acted on: a log class, never its content. */
export type IgnoredWhy = 'otherEvent' | 'malformed';

export type ResendWebhookEvent = InboundEmailEvent | { type: 'ignored'; why: IgnoredWhy };

/** A field's string values, wherever the provider put one (a string or a list of them), bounded. */
function stringsOf(value: unknown, room: number): string[] {
  const list = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const item of list) {
    if (out.length >= room) break;
    if (typeof item === 'string' && item.length <= MAX_EVENT_VALUE) out.push(item);
  }
  return out;
}

/**
 * A verified payload reduced to an {@link InboundEmailEvent}, defensively: any field may be missing
 * or the wrong type. Not `email.received` → `otherEvent`; no readable email id → `malformed`.
 * Everything else is carried as far as it reads — a missing sender becomes `''`, which the ledger
 * records as a bad sender. Never throws.
 */
export function reduceInboundEvent(payload: unknown): ResendWebhookEvent {
  const event = (payload !== null && typeof payload === 'object' ? payload : {}) as Record<
    string,
    unknown
  >;
  if (event.type !== 'email.received') return { type: 'ignored', why: 'otherEvent' };
  const data = (event.data !== null && typeof event.data === 'object' ? event.data : {}) as Record<
    string,
    unknown
  >;
  if (!isEmailId(data.email_id)) return { type: 'ignored', why: 'malformed' };
  const recipients: string[] = [];
  for (const field of ['to', 'cc', 'received_for'] as const) {
    recipients.push(...stringsOf(data[field], MAX_EVENT_RECIPIENTS - recipients.length));
  }
  const receivedFor = stringsOf(data.received_for, MAX_EVENT_RECIPIENTS);
  const from = stringsOf(data.from, 1)[0] ?? '';
  const messageId = stringsOf(data.message_id, 1)[0] ?? null;
  return {
    type: 'email.received',
    emailId: data.email_id,
    from,
    recipients,
    receivedFor,
    messageId,
  };
}

/**
 * Verify a request from Resend and reduce it to a {@link ResendWebhookEvent}. Throws
 * {@link SvixWebhookError} with the HTTP status the route answers.
 */
export async function verifyResendWebhook(
  request: Request,
  secret: string | undefined = process.env.RESEND_WEBHOOK_SECRET,
): Promise<ResendWebhookEvent> {
  const payload = await verifySvixRequest(request, secret, 'RESEND_WEBHOOK_SECRET');
  return reduceInboundEvent(payload);
}
