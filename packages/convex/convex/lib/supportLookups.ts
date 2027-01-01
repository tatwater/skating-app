/**
 * **The email lane's reads over its optional fields** (B06, D430, D431): a ticket's origin, and every
 * lookup through an index on a field most rows lack.
 *
 * **None of these indexes is sparse.** A Convex index on an optional field holds every row, the ones
 * without the field under `undefined`, which sorts first — so a bare range (`lte`, `lt`, a prefix
 * with no `eq`) would match every app ticket, every profile with no address, every ledger row with
 * no message id. Each lookup here takes the one value it is asked for, refuses an empty or malformed
 * one before touching the index (answering "none"), and reads with `eq` on it — or, for a range over
 * an optional field (a ticket's replies by when each was fixed), a lower bound above `undefined` — so
 * no caller can write the bare range. Reach these indexes only through this file.
 */

import {
  emailKeyOf,
  isThreadToken,
  type LegalHoldState,
  type SupportInboundOutcome,
  storedMessageId,
  type TicketOrigin,
} from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

type Reader = Pick<QueryCtx, 'db'>;

/** A ticket's door: `email` only when it says so; absent — every ticket before email in — is `app`. */
export function ticketOrigin(ticket: Pick<Doc<'supportTickets'>, 'origin'>): TicketOrigin {
  return ticket.origin === 'email' ? 'email' : 'app';
}

/**
 * **An emailed ticket's category** (B06, §2.1): the channel is `origin`, the topic is `category`, and an
 * email has no topic picked — so it is `other`, always, and no verb changes a ticket's category. An
 * emailed appeal is found by its sender's address instead (D438).
 */
export const EMAILED_TICKET_CATEGORY = 'other' as const satisfies Doc<'supportTickets'>['category'];

/** `email` in the form it is stored and indexed in, or `null` when nothing is left of it. */
function addressKey(email: string): string | null {
  const key = emailKeyOf(email);
  return key === '' ? null : key;
}

/**
 * The ticket a reply token names (`by_thread_token`), or `null` — for a token that is not
 * well-formed (`isThreadToken`), without reading. Tokens are 16 random bytes, so at most one ticket
 * holds one; the first is answered rather than throwing on a duplicate.
 *
 * A ticket an admin's Erase is running on is no longer here ({@link isErasing}): its token names
 * nothing, so mail sent to it is filed as mail to a ticket already gone — a person's opens a new
 * ticket marked as sent to a conversation we no longer have, a bounce or auto-reply is dropped — and
 * never joins or reopens it mid-erase. A closed record ({@link isClosedRecord}) is read the same way.
 */
export async function ticketByThreadToken(
  ctx: Reader,
  token: string,
): Promise<Doc<'supportTickets'> | null> {
  if (!isThreadToken(token)) return null;
  const ticket = await ctx.db
    .query('supportTickets')
    .withIndex('by_thread_token', (q) => q.eq('threadToken', token))
    .first();
  return ticket !== null && !isErasing(ticket) && !isClosedRecord(ticket) ? ticket : null;
}

/**
 * **A closed record** (B06, D458): a conversation kept for a legal reason past the account it came
 * from (`accountGone`). It takes no reply, and mail aimed at it is read as mail to a conversation no
 * longer here — a person's opens a new one, a bounce or an auto-reply is dropped — exactly as for one
 * being erased; notes, resolve and reopen still work.
 */
export function isClosedRecord(ticket: Pick<Doc<'supportTickets'>, 'legalHold'>): boolean {
  return ticket.legalHold === 'accountGone';
}

/**
 * Whether an erase is running on this ticket (B06): an admin's Erase (`supportErase`), or the July
 * clear part-way through it (`supportClear`). It takes nothing more — no staff write, no email (read
 * as a ticket no longer here) — until its passes delete it.
 */
export function isErasing(ticket: Pick<Doc<'supportTickets'>, 'erasingAt'>): boolean {
  return ticket.erasingAt !== undefined;
}

/**
 * The emailed tickets from one address (`by_from_email_created`), at most `limit`, oldest first
 * unless `order` says otherwise; only those created at or after `since` when it is given (the
 * per-sender cap), and at or before `through` when it is given (an Erase's press: what existed then).
 * The address is compared in `emailKeyOf` form; an empty one reads nothing.
 */
export async function ticketsFromEmail(
  ctx: Reader,
  fromEmail: string,
  opts: { limit: number; since?: number; through?: number; order?: 'asc' | 'desc' },
): Promise<Doc<'supportTickets'>[]> {
  const key = addressKey(fromEmail);
  if (key === null || opts.limit <= 0) return [];
  const { since, through } = opts;
  return ctx.db
    .query('supportTickets')
    .withIndex('by_from_email_created', (q) => {
      const from = q.eq('fromEmail', key);
      const lower = since === undefined ? from : from.gte('createdAt', since);
      return through === undefined ? lower : lower.lte('createdAt', through);
    })
    .order(opts.order ?? 'asc')
    .take(opts.limit);
}

/**
 * Whether a ticket is kept for a legal reason (B06, D458): `held`, or `accountGone` once its
 * account's deletion passed it by. No erase reaches it; `eraseTicket` throws on one.
 */
export function isLegallyHeld(ticket: Pick<Doc<'supportTickets'>, 'legalHold'>): boolean {
  return ticket.legalHold !== undefined;
}

/**
 * **One address's tickets that an erase may take** (B06, D458): those emailed from it, then those
 * filed in the app that asked to be answered at it (`replyToEmail`, B10), which no ticket is both of.
 * Those with no legal hold, each kind oldest first, at most `limit` in all, created at or before
 * `through` when it is given — through `by_from_email_hold_created` and `by_reply_to_hold_created`, `eq` on the address and `eq(undefined)` on the hold, so a held ticket
 * is never read, let alone skipped: an erase that deletes as it reads, with no cursor, would stop on a
 * skipped one and never pass it. Every erase door reads an address through this (a guard holds them
 * to it). The address is compared in `emailKeyOf` form; an empty one reads nothing.
 */
export async function erasableFromEmail(
  ctx: Reader,
  fromEmail: string,
  opts: { limit: number; through?: number },
): Promise<Doc<'supportTickets'>[]> {
  const key = addressKey(fromEmail);
  if (key === null || opts.limit <= 0) return [];
  const { through } = opts;
  const from = await ctx.db
    .query('supportTickets')
    .withIndex('by_from_email_hold_created', (q) => {
      const free = q.eq('fromEmail', key).eq('legalHold', undefined);
      return through === undefined ? free : free.lte('createdAt', through);
    })
    .take(opts.limit);
  if (from.length >= opts.limit) return from;
  const answeredThere = await ctx.db
    .query('supportTickets')
    .withIndex('by_reply_to_hold_created', (q) => {
      const free = q.eq('replyToEmail', key).eq('legalHold', undefined);
      return through === undefined ? free : free.lte('createdAt', through);
    })
    .take(opts.limit - from.length);
  return [...from, ...answeredThere];
}

/**
 * One address's tickets kept in one hold state, emailed from it or answered at it as
 * {@link erasableFromEmail}'s are (`eq` on both fields), each kind oldest first, at most `limit`: the account erase's stamp of `held` ones, and the count an
 * address's Erase gives of the conversations it leaves.
 */
export async function heldFromEmail(
  ctx: Reader,
  fromEmail: string,
  state: LegalHoldState,
  limit: number,
): Promise<Doc<'supportTickets'>[]> {
  const key = addressKey(fromEmail);
  if (key === null || limit <= 0) return [];
  const from = await ctx.db
    .query('supportTickets')
    .withIndex('by_from_email_hold_created', (q) => q.eq('fromEmail', key).eq('legalHold', state))
    .take(limit);
  if (from.length >= limit) return from;
  const answeredThere = await ctx.db
    .query('supportTickets')
    .withIndex('by_reply_to_hold_created', (q) => q.eq('replyToEmail', key).eq('legalHold', state))
    .take(limit - from.length);
  return [...from, ...answeredThere];
}

/**
 * **The app tickets one person filed that an erase may take** (B06, D458): by their Clerk subject,
 * with no legal hold (`by_clerk_user_hold_created`, `eq` on both), oldest first, at most `limit`.
 */
export function erasableOfClerkUser(
  ctx: Reader,
  clerkUserId: string,
  limit: number,
): Promise<Doc<'supportTickets'>[]> {
  return ctx.db
    .query('supportTickets')
    .withIndex('by_clerk_user_hold_created', (q) =>
      q.eq('clerkUserId', clerkUserId).eq('legalHold', undefined),
    )
    .take(limit);
}

/** The app tickets one person filed that are kept in one hold state, oldest first, at most `limit`. */
export function heldOfClerkUser(
  ctx: Reader,
  clerkUserId: string,
  state: LegalHoldState,
  limit: number,
): Promise<Doc<'supportTickets'>[]> {
  return ctx.db
    .query('supportTickets')
    .withIndex('by_clerk_user_hold_created', (q) =>
      q.eq('clerkUserId', clerkUserId).eq('legalHold', state),
    )
    .take(limit);
}

/**
 * The hold record of a ticket's current hold (`by_ticket_lifted`, `eq` on the ticket and
 * `eq(undefined)` on the lift), or `null` when none stands.
 */
export function currentHoldRecord(
  ctx: Reader,
  ticketId: Id<'supportTickets'>,
): Promise<Doc<'supportLegalHolds'> | null> {
  return ctx.db
    .query('supportLegalHolds')
    .withIndex('by_ticket_lifted', (q) => q.eq('ticketId', ticketId).eq('liftedAt', undefined))
    .first();
}

/**
 * The profiles whose mirrored address is `email`, regardless of case (`by_email_key`, D430), at most
 * `limit` — more than one means the mirror holds the address twice, which the caller should treat
 * as no single match. A hint for staff, never an identity. An empty address reads nothing. `take`
 * is how the read is made: plainly, or charged to a caller's budget (the Inbox item's, B06).
 */
export async function profilesByEmailKey(
  ctx: Reader,
  email: string,
  limit = 2,
  take: ProfileTake = plainTake,
): Promise<Doc<'profiles'>[]> {
  const key = addressKey(email);
  if (key === null || limit <= 0) return [];
  return take(limit, (n) =>
    ctx.db
      .query('profiles')
      .withIndex('by_email_key', (q) => q.eq('emailKey', key))
      .take(n),
  );
}

/**
 * **A status's emailed tickets whose sender check passed** (`by_status_origin_auth`, D438), oldest
 * first, at most `limit`: the only emailed tickets that can be appeals, read with `eq` on all three
 * fields (none of `origin` and `emailAuth` is on an app ticket, so a bare range would read them all).
 */
export async function emailedPassedByStatus(
  ctx: Reader,
  status: Doc<'supportTickets'>['status'],
  limit: number,
): Promise<Doc<'supportTickets'>[]> {
  if (limit <= 0) return [];
  return ctx.db
    .query('supportTickets')
    .withIndex('by_status_origin_auth', (q) =>
      q.eq('status', status).eq('origin', 'email').eq('emailAuth', 'pass'),
    )
    .take(limit);
}

/** How a lookup's `take` is made: given its count and the read itself. */
export type Take<D> = (n: number, read: (n: number) => Promise<D[]>) => Promise<D[]>;
/** How a lookup's `take` of profiles is made. */
export type ProfileTake = Take<Doc<'profiles'>>;
const plainTake = <D>(n: number, read: (n: number) => Promise<D[]>): Promise<D[]> => read(n);

/**
 * **A ticket's replies, newest fixed first** (`by_ticket_fixed`, B06): the replies whose recipient was
 * fixed for a send, by when it was fixed (`recipientFixedAt`) — what an app ticket's answers are read
 * against (`lib/supportThread.inboundSenders`) — for a reader whose own window of the thread may have
 * cut the one an answer needs away (the Inbox thread's newest messages). `limit + 1` are read, so
 * `cut` says whether more remain: when it does, every reply fixed after the oldest one read is among
 * those read, and the ones fixed at or before it may not be. A negative `limit` reads nothing and is
 * `cut`: nothing is known. `take` is how the read is made: plainly, or charged to a caller's budget.
 *
 * `recipientFixedAt` is optional, so the index is not sparse — every note, answer and unfixed reply
 * sits under `undefined`, which sorts first — and the range is bounded below (`gt(0)`), so none of
 * them ever comes back. A reply whose send is known not to have left has its recipient cleared, the
 * instant with it, so it leaves the index too.
 *
 * A row holding a `recipientEmail` but no `recipientFixedAt` exists on no deployment: both arrived in
 * one change (B06-4), and every writer sets and clears them in one patch. So this index misses no
 * recorded recipient; `inboundSenders`' reading of such a row from its `createdAt` is for the rule's
 * completeness, never for data this read leaves out.
 */
export async function repliesFixedNewest(
  ctx: Reader,
  ticketId: Id<'supportTickets'>,
  limit: number,
  take: Take<Doc<'supportMessages'>> = plainTake,
): Promise<{ replies: Doc<'supportMessages'>[]; cut: boolean }> {
  if (limit < 0) return { replies: [], cut: true };
  const replies = await take(limit + 1, (n) =>
    ctx.db
      .query('supportMessages')
      .withIndex('by_ticket_fixed', (q) => q.eq('ticketId', ticketId).gt('recipientFixedAt', 0))
      .order('desc')
      .take(n),
  );
  return { replies, cut: replies.length > limit };
}

/** The ledger's row for the provider's email id (`by_email_id`), or `null`: a retried webhook. */
export async function inboundByEmailId(
  ctx: Reader,
  emailId: string,
): Promise<Doc<'supportInbound'> | null> {
  if (emailId === '') return null;
  return ctx.db
    .query('supportInbound')
    .withIndex('by_email_id', (q) => q.eq('emailId', emailId))
    .first();
}

/**
 * The ledger's rows for one `Message-ID` **from one sender** (`by_message_id`, `[messageId,
 * fromEmail]`), at most `limit`, newest first — for matching an answer by its chain. Both are asked
 * for together, so other senders reusing an id (a `Message-ID` is not a secret) can never crowd the
 * real row out of a small read. Both are concrete: the id compared as `storedMessageId` keeps it, the
 * address in `emailKeyOf` form; a malformed or over-long id, or an empty address, reads nothing.
 */
export async function inboundByMessageId(
  ctx: Reader,
  messageId: string,
  fromEmail: string,
  limit = 1,
): Promise<Doc<'supportInbound'>[]> {
  const id = storedMessageId(messageId);
  const key = addressKey(fromEmail);
  if (id === null || key === null || limit <= 0) return [];
  return ctx.db
    .query('supportInbound')
    .withIndex('by_message_id', (q) => q.eq('messageId', id).eq('fromEmail', key))
    .order('desc')
    .take(limit);
}

/**
 * The ledger's rows from one sender received at or after `since` (`by_from_received`), at most
 * `limit` — the per-sender caps. An empty address reads nothing.
 */
export async function inboundFromSince(
  ctx: Reader,
  fromEmail: string,
  since: number,
  limit: number,
): Promise<Doc<'supportInbound'>[]> {
  const key = addressKey(fromEmail);
  if (key === null || limit <= 0) return [];
  return ctx.db
    .query('supportInbound')
    .withIndex('by_from_received', (q) => q.eq('fromEmail', key).gte('receivedAt', since))
    .take(limit);
}

/**
 * The ledger's rows from one sender received from `since` through `through`, both included
 * (`by_from_received`), at most `limit`, oldest first — in the index's own order, arrival then
 * creation, which is the order a sender's mail files in (`lib/supportInbound`). An empty address
 * reads nothing.
 */
export async function inboundFromBetween(
  ctx: Reader,
  fromEmail: string,
  since: number,
  through: number,
  limit: number,
): Promise<Doc<'supportInbound'>[]> {
  const key = addressKey(fromEmail);
  if (key === null || limit <= 0) return [];
  return ctx.db
    .query('supportInbound')
    .withIndex('by_from_received', (q) =>
      q.eq('fromEmail', key).gte('receivedAt', since).lte('receivedAt', through),
    )
    .take(limit);
}

/**
 * The ledger's rows carrying one reply token received at or after `since` (`by_token_received`), at
 * most `limit`, pending and settled alike — accept's per-token bound. `token` is optional on the
 * row, so the index is not sparse: a token that is not well-formed (`isThreadToken`) reads nothing,
 * and the read is `eq` on the token, never a bare range.
 */
export async function inboundWithTokenSince(
  ctx: Reader,
  token: string,
  since: number,
  limit: number,
): Promise<Doc<'supportInbound'>[]> {
  if (!isThreadToken(token) || limit <= 0) return [];
  return ctx.db
    .query('supportInbound')
    .withIndex('by_token_received', (q) => q.eq('token', token).gte('receivedAt', since))
    .take(limit);
}

/**
 * The ledger's rows from one sender, every one (`by_from_received`, `eq` on the address only), at
 * most `limit`, oldest first — for erasing the address's whole record when the account it belongs
 * to is deleted, or an admin's Erase takes it (only those received at or before `through`, the
 * press, and only past `after`, the last row its passes have read). An empty address reads nothing:
 * `fromEmail` is optional, so the index is not sparse, and a bare range would match every row with
 * no sender.
 */
export async function inboundFromAddress(
  ctx: Reader,
  fromEmail: string,
  limit: number,
  through?: number,
  after?: LedgerMark,
): Promise<Doc<'supportInbound'>[]> {
  const key = addressKey(fromEmail);
  if (key === null || limit <= 0) return [];
  if (after === undefined) {
    return ctx.db
      .query('supportInbound')
      .withIndex('by_from_received', (q) =>
        through === undefined
          ? q.eq('fromEmail', key)
          : q.eq('fromEmail', key).lte('receivedAt', through),
      )
      .take(limit);
  }
  // Past the mark, in the index's own order: the rest of its millisecond, then every later one.
  const same = await ctx.db
    .query('supportInbound')
    .withIndex('by_from_received', (q) =>
      q
        .eq('fromEmail', key)
        .eq('receivedAt', after.receivedAt)
        .gt('_creationTime', after.creationTime),
    )
    .take(limit);
  if (same.length >= limit) return same;
  const later = await ctx.db
    .query('supportInbound')
    .withIndex('by_from_received', (q) => {
      const past = q.eq('fromEmail', key).gt('receivedAt', after.receivedAt);
      return through === undefined ? past : past.lte('receivedAt', through);
    })
    .take(limit - same.length);
  return [...same, ...later];
}

/** A ledger row's place in `by_from_received`: where an address's read picks up past it. */
export interface LedgerMark {
  receivedAt: number;
  creationTime: number;
}

/**
 * The ledger's rows that opened or joined one ticket (`by_ticket_received`), at most `limit`, oldest
 * first; only those received at or after `since` when it is given (the per-thread caps). For a
 * ticket's erasure, without `since`.
 */
export async function inboundOfTicket(
  ctx: Reader,
  ticketId: Id<'supportTickets'>,
  opts: { limit: number; since?: number },
): Promise<Doc<'supportInbound'>[]> {
  if (opts.limit <= 0) return [];
  const { since } = opts;
  return ctx.db
    .query('supportInbound')
    .withIndex('by_ticket_received', (q) =>
      since === undefined
        ? q.eq('ticketId', ticketId)
        : q.eq('ticketId', ticketId).gte('receivedAt', since),
    )
    .take(opts.limit);
}

/**
 * The ledger's rows with one outcome received at or after `since` (`by_outcome_received`), at most
 * `limit` — the day's global cap on emailed tickets, which counts `ticket` rows: tickets opened,
 * never the `pending` rows that might become one. `outcome` is a required field, so this index is dense;
 * the `eq` on it is what keeps a flood of dropped mail out of the count's read.
 */
export async function inboundWithOutcomeSince(
  ctx: Reader,
  outcome: SupportInboundOutcome,
  since: number,
  limit: number,
): Promise<Doc<'supportInbound'>[]> {
  if (limit <= 0) return [];
  return ctx.db
    .query('supportInbound')
    .withIndex('by_outcome_received', (q) => q.eq('outcome', outcome).gte('receivedAt', since))
    .take(limit);
}

/**
 * The ledger's rows accepted for fetching (`accepted: true`) received at or after `since`
 * (`by_accepted_received`), at most `limit` — accept's own bound on work (core's
 * `INBOUND_ACCEPTED_PER_DAY`). `accepted` is optional (absent on every row set aside at accept), so
 * the index is not sparse: it is read with `eq` on `true` only, which no row lacking the mark matches.
 */
export async function inboundAcceptedSince(
  ctx: Reader,
  since: number,
  limit: number,
): Promise<Doc<'supportInbound'>[]> {
  if (limit <= 0) return [];
  return ctx.db
    .query('supportInbound')
    .withIndex('by_accepted_received', (q) => q.eq('accepted', true).gte('receivedAt', since))
    .take(limit);
}

/**
 * The ledger's oldest rows received before `before` (`by_received`), at most `limit` — the 30-day
 * purge's page. Both bounds are given (`receivedAt` is required, so the range is dense either way,
 * but a range here is never written bare).
 */
export async function inboundReceivedBefore(
  ctx: Reader,
  before: number,
  limit: number,
): Promise<Doc<'supportInbound'>[]> {
  if (limit <= 0) return [];
  return ctx.db
    .query('supportInbound')
    .withIndex('by_received', (q) => q.gte('receivedAt', 0).lt('receivedAt', before))
    .take(limit);
}
