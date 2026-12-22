/**
 * **Sending a sign-in or account email Clerk asked for** (B08, D444, D479), from the webhook itself: the
 * code is in hand for the length of this request and nowhere else — not in a scheduled function's
 * arguments, not in a row, not in a log.
 *
 * 1. **Not configured, not sent.** Without `AUTH_FROM_EMAIL` this deployment sends none (Clerk's own
 *    delivery is the fallback, and stays on until the cutover); the skip is logged.
 * 2. **A stale code is never sent.** A code older than its ten minutes — a delivery Clerk retried
 *    late — would only confuse; it is acknowledged and dropped.
 * 3. **Claimed once** (`authEmails.claim`): Clerk's email id is the key, the hourly marks are checked
 *    there, and the claim says which code this is.
 * 4. **Sent** from `AUTH_FROM_EMAIL`, replies to the support address when email in is on, under the
 *    email id as Resend's idempotency key, then **recorded** (`authEmails.settle`).
 *
 * The answer to Clerk: 200 for everything settled — sent, dropped, a repeat, not ours — and 503 when
 * Resend couldn't take it (no answer, a 5xx, its rate limit) while the code is still good, or when an
 * earlier try is still sending, so Clerk's retry tries again under the same key. A refusal that's the
 * sender's setup (no key, a key or domain Resend won't take) also mails the operator.
 */

import { internal } from '../_generated/api';
import type { ActionCtx } from '../_generated/server';
import {
  AUTH_EMAIL_SETTINGS,
  authEmailContent,
  authFromAddress,
  authKey,
  inboxOf,
  isClerkTestAddress,
  networkOf,
  normalizeAddress,
  signedInByEmailCode,
} from './authEmail';
import { clerkAddressVerified } from './clerkEmail';
import type { ClerkAuthEmail } from './clerkWebhook';
import { recipientZone, sendHud } from './hudMail';
import type { SendOutcome } from './resend';
import { sentOutcomeOf } from './sentEmails';
import { answersComeBackIn, supportInboundAddress } from './supportThread';

/** Logged when this deployment has no sender for these emails: Clerk's own delivery stands. */
export const AUTH_SENDER_UNSET_LOG = 'auth email not sent: AUTH_FROM_EMAIL is unset';

/**
 * A refusal that's the sender's setup, not one email's — said to the operator, since once Clerk's own
 * delivery is off it stops every code. `null` for anything else (a sent email, a bad address's 422,
 * Resend's limit, an answer that never came).
 */
export function setupFaultOf(outcome: SendOutcome): string | null {
  if (outcome.kind !== 'rejected') return null;
  if (outcome.code === 'unconfigured') return 'Not set up: RESEND_API_KEY is unset.';
  if (outcome.code === 'refused4xx' && (outcome.status === 401 || outcome.status === 403)) {
    return `Refused (${outcome.status}): the key or the sending domain.`;
  }
  return null;
}

/** The notices Clerk sends in a code's place (D479): late, they're dropped as a code is. */
const STAND_IN_SLUGS: ReadonlySet<string> = new Set([
  'sign_in_attempt_email_not_found',
  'sign_up_attempt_email_claimed',
]);

/** Send one, and say what to answer Clerk. Never throws: a failure is a status and a log line. */
export async function sendAuthEmail(ctx: ActionCtx, event: ClerkAuthEmail): Promise<number> {
  const from = authFromAddress();
  if (from === '') {
    console.log(AUTH_SENDER_UNSET_LOG);
    return 200;
  }
  if (isClerkTestAddress(event.to)) {
    console.log('auth email not sent: a Clerk test address');
    return 200;
  }
  const now = Date.now();
  const validMs = AUTH_EMAIL_SETTINGS.codeValidMinutes * 60_000;
  if (event.slug === 'verification_code' && now - event.createdAt > validMs) {
    console.log('auth email not sent: the code expired before it reached us');
    return 200;
  }
  // The two notices sent in a code's place say someone "just" tried: as stale as a code, they'd mislead.
  if (STAND_IN_SLUGS.has(event.slug) && now - event.createdAt > validMs) {
    console.log('auth email not sent: a notice in place of a code, too late to be news');
    return 200;
  }
  try {
    const to = normalizeAddress(event.to);
    const network = event.clientIp !== null ? networkOf(event.clientIp) : null;
    const claim = await ctx.runMutation(internal.authEmails.claim, {
      clerkEmailId: event.emailId,
      slug: event.slug,
      clerkUserId: event.clerkUserId,
      to,
      toKey: await authKey('to', inboxOf(to)),
      networkKey: network !== null ? await authKey('network', network) : null,
      createdAt: event.createdAt,
      ...(event.slug === 'new_device_sign_in' && signedInByEmailCode(event.signIn.method)
        ? { byEmailCode: true }
        : {}),
    });
    if (!claim.go) {
      // The first try is still sending: not delivered yet, so Clerk is asked to come back.
      if (claim.why === 'busy') return 503;
      if (claim.why === 'quiet') {
        console.log('auth email not sent: a new-device sign-in by the code this inbox just got');
      } else if (claim.why !== 'repeat') {
        console.warn(`auth email dropped: past the hourly mark for one ${claim.why}`);
      }
      return 200;
    }
    // A code to an address other than the profile's may still be a sign-in — an address kept on the
    // account, or a new primary the profile hasn't caught up to. Clerk says which; if it can't, the
    // claim's guess stands.
    const kind =
      claim.kind === 'newAddressCode' &&
      event.clerkUserId !== null &&
      (await clerkAddressVerified(event.clerkUserId, to)) === true
        ? 'signInCode'
        : claim.kind;
    const content = authEmailContent(event, {
      kind,
      timeZone: recipientZone(claim.timeZone),
      now: claim.stampAt,
    });
    const support = answersComeBackIn() ? supportInboundAddress() : '';
    const outcome = await sendHud(content, {
      to: event.to,
      from,
      ...(support !== '' ? { replyTo: support } : {}),
      context: 'auth email',
      idempotencyKey: event.emailId,
      refCode: claim.refCode,
      kind,
      meter: ctx,
    });
    await ctx.runMutation(internal.authEmails.settle, {
      rowId: claim.rowId,
      clerkUserId: event.clerkUserId,
      sent: { refCode: claim.refCode, ...sentOutcomeOf(outcome) },
      ...(kind !== claim.kind ? { kind } : {}),
    });
    const setupFault = setupFaultOf(outcome);
    if (setupFault !== null) {
      await ctx.runMutation(internal.authEmails.alertSendFailing, { why: setupFault });
    }
    const again =
      outcome.kind === 'unknown' || (outcome.kind === 'rejected' && outcome.code === 'rateLimited');
    return again ? 503 : 200;
  } catch (err) {
    console.error('auth email: the send threw', err instanceof Error ? err.message : 'unknown');
    return 503;
  }
}
