/**
 * **Sending a sign-in or account email Clerk asked for** (B08, D444), from the webhook itself: the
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
 * Resend couldn't take it (no answer, a 5xx, its rate limit) while the code is still good, so Clerk's
 * retry tries again under the same key.
 */

import { internal } from '../_generated/api';
import type { ActionCtx } from '../_generated/server';
import {
  AUTH_EMAIL_SETTINGS,
  authEmailContent,
  authFromAddress,
  authKey,
  isClerkTestAddress,
  networkOf,
  normalizeAddress,
} from './authEmail';
import type { ClerkAuthEmail } from './clerkWebhook';
import { recipientZone, sendHud } from './hudMail';
import { sentOutcomeOf } from './sentEmails';
import { answersComeBackIn, supportInboundAddress } from './supportThread';

/** Logged when this deployment has no sender for these emails: Clerk's own delivery stands. */
export const AUTH_SENDER_UNSET_LOG = 'auth email not sent: AUTH_FROM_EMAIL is unset';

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
  try {
    const to = normalizeAddress(event.to);
    const network = event.clientIp !== null ? networkOf(event.clientIp) : null;
    const claim = await ctx.runMutation(internal.authEmails.claim, {
      clerkEmailId: event.emailId,
      slug: event.slug,
      clerkUserId: event.clerkUserId,
      to,
      toKey: await authKey('to', to),
      networkKey: network !== null ? await authKey('network', network) : null,
      createdAt: event.createdAt,
    });
    if (!claim.go) {
      if (claim.why !== 'repeat') {
        console.warn(`auth email dropped: past the hourly mark for one ${claim.why}`);
      }
      return 200;
    }
    const content = authEmailContent(event, {
      kind: claim.kind,
      timeZone: recipientZone(claim.timeZone),
      now,
    });
    const support = answersComeBackIn() ? supportInboundAddress() : '';
    const outcome = await sendHud(content, {
      to: event.to,
      from,
      ...(support !== '' ? { replyTo: support } : {}),
      context: 'auth email',
      idempotencyKey: event.emailId,
      refCode: claim.refCode,
      kind: claim.kind,
      meter: ctx,
    });
    await ctx.runMutation(internal.authEmails.settle, {
      rowId: claim.rowId,
      clerkUserId: event.clerkUserId,
      sent: { refCode: claim.refCode, ...sentOutcomeOf(outcome) },
    });
    const again =
      outcome.kind === 'unknown' || (outcome.kind === 'rejected' && outcome.code === 'rateLimited');
    return again ? 503 : 200;
  } catch (err) {
    console.error('auth email: the send threw', err instanceof Error ? err.message : 'unknown');
    return 503;
  }
}
