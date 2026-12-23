/**
 * **The words the email lane stores** (B06, D428, D431): one home for each closed set a support row
 * holds, so the schema's validators (`convex/lib/enums.ts` re-exports these) and the console that
 * reads them can never list different values.
 */

/**
 * Which door a ticket came through (D428). `app` covers the Settings form, the phone's form and the
 * Feedback button; `email` is a message sent to the support address. A stored ticket with no origin
 * is an app ticket: every one filed before email in existed.
 */
export const TICKET_ORIGINS = ['app', 'email'] as const;
export type TicketOrigin = (typeof TICKET_ORIGINS)[number];

/**
 * The email provider's DMARC result for the message that opened a ticket (D430): `pass`, `fail`, or
 * `unknown` when the provider gave none we could read. A pass is still only a hint, never an identity.
 */
export const EMAIL_AUTH_RESULTS = ['pass', 'fail', 'unknown'] as const;
export type EmailAuthResult = (typeof EMAIL_AUTH_RESULTS)[number];

/**
 * How an emailed answer was matched to its ticket: `token` (a recipient address carried the ticket's
 * reply token) or `chain` (no token, but `In-Reply-To` or `References` named a message on the
 * ticket and the sender is the ticket's own address).
 */
export const INBOUND_VIAS = ['token', 'chain'] as const;
export type InboundVia = (typeof INBOUND_VIAS)[number];

/**
 * What an automated answer was: an out-of-office or other auto-reply, which joins the thread folded
 * and reopens nothing, or a bounce of one of our replies, which reopens the ticket.
 */
export const INBOUND_AUTOMATED = ['autoReply', 'bounce'] as const;
export type InboundAutomated = (typeof INBOUND_AUTOMATED)[number];

/**
 * Where one received email stands in the ledger (`supportInbound`): `pending` until its body is
 * fetched and filed, then `ticket` (it opened one), `threaded` (it joined one), or `dropped`.
 */
export const SUPPORT_INBOUND_OUTCOMES = ['pending', 'ticket', 'threaded', 'dropped'] as const;
export type SupportInboundOutcome = (typeof SUPPORT_INBOUND_OUTCOMES)[number];

/**
 * Why a received email was dropped, as a class — never the sender, the subject or any words:
 *
 * - `automated` — an auto-reply or a bounce that found no ticket (D432);
 * - `bulk` — list mail that found no ticket, past the few it may open in a day; on rows from before
 *   2026-12-23, any list mail with no ticket (D432);
 * - `ownDomain` — from one of our own domains;
 * - `badSender` — no single plausible sender address could be read;
 * - `senderCap` — past one sender's hourly or daily cap;
 * - `globalCap` — past the day's cap on emailed tickets, everyone together;
 * - `threadFull` — automated mail to a ticket that already holds as many emails as one ticket takes
 *   (a person's email there opens a new ticket instead, D440), or any email past a ticket's day's cap;
 * - `empty` — no words and no attachments once the body was read;
 * - `fetchFailed` — the body could not be brought in after every attempt.
 */
export const SUPPORT_INBOUND_DROP_REASONS = [
  'automated',
  'bulk',
  'ownDomain',
  'badSender',
  'senderCap',
  'globalCap',
  'threadFull',
  'empty',
  'fetchFailed',
] as const;
export type SupportInboundDropReason = (typeof SUPPORT_INBOUND_DROP_REASONS)[number];
