/**
 * **What `support.create` says when it refuses a ticket** (B06), for the refusals a person can do
 * something about. Each arrives as `ConvexError({ code, message })` — the clients' coded-refusal
 * shape, as consent's. The web shows the server's own `message` as a toast (D268), falling back to
 * these words for a code it knows when the message is missing; the phone app shows its own generic
 * failure line until it is updated to read the code. One home, so the server and the web say the
 * same sentence.
 */

import { MAX_FEEDBACK_LENGTH, MAX_SUPPORT_BODY_LENGTH } from './textCaps';

/**
 * - `support_rate_limited` — five tickets in the last hour from this account, every door together
 *   (the Settings form, the Feedback button, the phone's form).
 * - `feedback_too_long` — a Feedback ticket past {@link MAX_FEEDBACK_LENGTH}.
 * - `support_too_long` — any other ticket past {@link MAX_SUPPORT_BODY_LENGTH} (the Settings form's
 *   field stops there; a phone or an older page might not).
 * - `context_invalid` — what the client attached is not the shape the server stores (a page that is
 *   not a bare pathname, a screen size that is not `<width>x<height>`, an app version, platform,
 *   device model or Sentry event id past its cap in `textCaps`): a client's bug, not the person's, so
 *   the words don't ask them to change anything.
 */
export const SUPPORT_REFUSAL_CODES = [
  'support_rate_limited',
  'feedback_too_long',
  'support_too_long',
  'context_invalid',
] as const;
export type SupportRefusalCode = (typeof SUPPORT_REFUSAL_CODES)[number];

export const SUPPORT_REFUSAL_MESSAGES: Readonly<Record<SupportRefusalCode, string>> = {
  support_rate_limited: 'You’ve sent a few already — give us a bit to catch up.',
  feedback_too_long: `That’s a bit long — could you trim it to ${MAX_FEEDBACK_LENGTH.toLocaleString('en-US')} characters?`,
  support_too_long: `That’s a bit long — could you trim it to ${MAX_SUPPORT_BODY_LENGTH.toLocaleString('en-US')} characters?`,
  context_invalid: 'That didn’t send because of a problem on our end. Sorry about that.',
};
