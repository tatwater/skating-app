/**
 * **A support ticket's thread** (B01-5f, D284): a staffer's notes and email replies on a ticket
 * (`supportMessages`), the one rule that says who may change one and when, the reply's email, and the
 * bounded reads every reader of a thread takes — the Inbox item, a person's data export, the account
 * erasure.
 *
 * **Staff-only and PII.** A note or a reply is served by no read outside `inbox.support.read`: the
 * Inbox item (behind that capability), never a list row, an audit row (whose reason is the verb's
 * default and whose metadata names only the message's id and kind), People's record or the overview.
 * The person who filed the ticket gets the replies that reached them in their data export, and never a
 * note; erasing their account erases every message on their tickets with the tickets.
 *
 * **An app ticket's address is not kept on the ticket.** A reply is sent to `profiles.email`, else to
 * the Clerk address of the ticket's Clerk subject — so a ticket filed before the person had a profile
 * is answered — resolved when it is sent (`support.sendReply`). An emailed ticket (B06, D431) stores
 * its sender's address (`supportTickets.fromEmail`), which is where its replies go. A reply that can
 * be answered (B06: `SUPPORT_INBOUND_EMAIL` set, so it carries the ticket's reply address) records
 * on its own row where an app ticket's copy went (`recipientEmail`), so an answer emailed back can be
 * told from one sent by someone else ({@link inboundSenders}); it goes with the message.
 *
 * **An inbound message** (`kind: 'inbound'`, B06) — an answer the person emailed in — is a third kind
 * on the thread with no author. Every rule here that is a note's or a reply's asks the kind first, so
 * an inbound message is never removed, canceled, claimed, sent or watched, and its row never answers
 * a client key.
 */

import {
  CONVEX_ACTION_LIMIT_MS,
  cutUnits,
  emailKeyOf,
  givenNameOf,
  IMAGE_CONTENT_TYPES,
  isOwnDomain,
  MAX_SUPPORT_NOTE_LENGTH,
  MAX_SUPPORT_REPLY_LENGTH,
  parseEmailAddress,
  type ReplyThreading,
  replyThreading,
  SUPPORT_STAFF_BEFORE_SEND,
  SUPPORT_STAFF_REFUSAL_MESSAGES,
  type SupportStaffRefusalCode,
  takenAtIso,
} from '@skating/core';
import { REPLY_NOTE_ANSWERABLE, REPLY_NOTE_OFF, supportReplyEmail } from '@skating/email';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { HudContent } from './hudMail';
import { inboxBatch, leaveMember, ticketSource } from './inboxItems';
import { capabilityRefusal, DECIDED_REFUSAL } from './inboxRules';
import { profileEmailKeyOf } from './profileEmail';
import { DOC_MAX, ReadBudget, ROW_MAX } from './readBudget';
import { isSeedProfile } from './seedPeople';
import { eraseImagesOf, IMAGE_ERASE_COST } from './supportEmailImages';
import { stampAccountGone } from './supportHold';
import {
  erasableFromEmail,
  erasableOfClerkUser,
  heldFromEmail,
  heldOfClerkUser,
  inboundFromAddress,
  inboundOfTicket,
  isErasing,
  isLegallyHeld,
  type LedgerMark,
  ticketOrigin,
} from './supportLookups';

// ── The words ──────────────────────────────────────────────────────────────────────────────────

/**
 * **Every reply's footer while email in is off** (D284, the founder's words): with no support address
 * configured (`SUPPORT_INBOUND_EMAIL` unset) nothing reads an answer, so the person writes back from
 * the app instead. Unchanged, so a deployment without its webhook sends exactly what it always did.
 */
export const SUPPORT_REPLY_FOOTER = REPLY_NOTE_OFF;

/**
 * **The footer of a reply that can be answered** (B06, D431): with the support address configured,
 * every reply carries the ticket's own reply address, so an answer joins the same ticket.
 */
export const SUPPORT_REPLY_FOOTER_ANSWERABLE = REPLY_NOTE_ANSWERABLE;

/** An app ticket's reply subject, and an emailed one's when its own subject is empty (D284). */
export const SUPPORT_REPLY_SUBJECT = 'A reply to your message to Gli support';

/** What each support write's audit row says: its default, never the note's or reply's text (PII). */
export const SUPPORT_REASONS = {
  support_note: 'Added a staff note',
  remove_support_note: 'Removed a staff note',
  support_reply: 'Replied by email',
  cancel_support_reply: 'Canceled an email reply',
  resolve_ticket: 'Resolved',
  reopen_ticket: 'Reopened',
  delete_support_image: 'Deleted an emailed image',
  erase_support_conversation: 'Erased a support conversation',
  hold_support_conversation: 'Kept a support conversation for a legal reason',
  lift_support_hold: 'Lifted a legal hold on a support conversation',
  set_ticket_camera: 'Said which camera it’s about',
} as const;

/** A sent reply's undo: it went, and nothing calls an email back (D284). */
export const SENT_REPLY_REFUSAL = 'Sent replies can’t be unsent.';
/** A reply that failed or a seeded one never left: there is nothing in flight to cancel. */
export const UNSENT_REPLY_REFUSAL = 'This reply wasn’t sent, so there is nothing to cancel.';
export const CANCELED_REPLY_REFUSAL = 'This reply was already canceled.';
/** A reply past its window, or claimed by its send, with no outcome yet: it has started going. */
export const REPLY_SENDING_REFUSAL = 'This reply has started sending, so it can’t be canceled.';
/** A reply whose send stopped before saying how it went (`outcomeUnknown`). */
export const REPLY_OUTCOME_UNKNOWN_REFUSAL =
  'This reply may or may not have been sent, so it can’t be canceled.';
export const NOTE_REMOVED_REFUSAL = 'This note was already removed.';
export const NOTE_NOT_REMOVED_REFUSAL = 'This note isn’t removed.';
export const MESSAGE_GONE_REFUSAL = 'This message no longer exists.';
/** A reply is canceled while it settles, never removed. */
export const NOT_A_NOTE_REFUSAL = 'Only a note is removed; a reply is canceled while it settles.';
/** An answer the person emailed in (B06) is theirs: no staffer removes or undoes it. */
export const INBOUND_KEPT_REFUSAL = 'An answer emailed in stays on the thread.';
export const TICKET_GONE_REFUSAL = 'Ticket not found';
/** `whoRefusal`'s words for a ticket's Reopen while it is open (`lib/inboxRules`). */
export const TICKET_OPEN_REFUSAL = 'This ticket is still open.';

/** A client's idempotency key on a note or reply (`supportMessages.clientKey`). */
const CLIENT_KEY = /^[A-Za-z0-9_-]{8,64}$/;
export const CLIENT_KEY_REFUSAL = 'That request key isn’t valid.';
export const CLIENT_KEY_TAKEN_REFUSAL = 'That request key was already used for something else.';

/** What the write says of a malformed key, or `null`. */
export function clientKeyRefusal(key: string | undefined): string | null {
  return key === undefined || CLIENT_KEY.test(key) ? null : CLIENT_KEY_REFUSAL;
}

/**
 * The message an earlier write with this key made on this ticket, or `null` — one indexed point read,
 * `eq` on both fields (exact: rows with no key never match). Refused when that write was another
 * kind, or another staffer's: a key names one request, never someone else's.
 */
export async function messageByClientKey(
  ctx: QueryCtx,
  args: {
    ticketId: Id<'supportTickets'>;
    clientKey: string | undefined;
    kind: 'note' | 'reply';
    authorId: Id<'profiles'>;
  },
): Promise<Doc<'supportMessages'> | null> {
  const { clientKey } = args;
  if (clientKey === undefined) return null;
  const earlier = await ctx.db
    .query('supportMessages')
    .withIndex('by_ticket_client_key', (q) =>
      q.eq('ticketId', args.ticketId).eq('clientKey', clientKey),
    )
    .first();
  if (!earlier) return null;
  // An inbound message carries no client key, so it can't be found here; if one ever did, it is
  // another kind with no author — refused like any other request's key.
  if (earlier.kind !== args.kind || earlier.authorId !== args.authorId) {
    throw new ConvexError(CLIENT_KEY_TAKEN_REFUSAL);
  }
  return earlier;
}

/** A staffer's note or reply as it is written: its author always (an `inbound` message never has one). */
export type StaffMessageRow = Omit<
  Doc<'supportMessages'>,
  | '_id'
  | '_creationTime'
  | 'kind'
  | 'authorId'
  | 'fromEmail'
  | 'via'
  | 'automated'
  | 'emailMessageId'
  | 'bodyCut'
  | 'attachmentsDropped'
  | 'images'
  | 'imagesPending'
  | 'opening'
  | 'recipientEmail'
  | 'recipientFixedAt'
  | 'receivedAt'
> & { kind: 'note' | 'reply'; authorId: Id<'profiles'> };

/** What {@link insertStaffMessage} throws for a note or reply with no author: a bug, never data. */
export const STAFF_MESSAGE_AUTHOR_ERROR =
  'support: a note or a reply is always written with its author';

/**
 * **The one writer of a note or a reply** (B06): `authorId` became optional when inbound messages
 * arrived, and a note or reply without its author would read as "A former staffer" for good — so it
 * is asserted here, at run time as well as by the type, and the row carries none of an inbound
 * message's fields. `packages/guards`' `supportMessageWriters` holds every insert to this one.
 */
export async function insertStaffMessage(
  ctx: MutationCtx,
  row: StaffMessageRow,
): Promise<Id<'supportMessages'>> {
  const { kind, authorId } = row as { kind: unknown; authorId: unknown };
  if ((kind !== 'note' && kind !== 'reply') || typeof authorId !== 'string' || authorId === '') {
    throw new Error(STAFF_MESSAGE_AUTHOR_ERROR);
  }
  return ctx.db.insert('supportMessages', row);
}

/** What the write says of an empty note or reply, and of one past its cap. */
export function bodyRefusal(kind: 'note' | 'reply', body: string): string | null {
  const max = kind === 'note' ? MAX_SUPPORT_NOTE_LENGTH : MAX_SUPPORT_REPLY_LENGTH;
  if (body.trim().length === 0)
    return kind === 'note' ? 'Write the note first.' : 'Write the reply first.';
  if (body.trim().length > max) {
    return `${kind === 'note' ? 'A note' : 'A reply'} holds at most ${max.toLocaleString('en-US')} characters.`;
  }
  return null;
}

/** What a reply's email says besides the staffer's words (B08): who signs, what they wrote, when. */
export type ReplyFrame = {
  /** The send's moment, in the recipient's zone: the meta line's stamp. */
  stamp: string;
  /** The staffer's first name, when the reply has an author with one. */
  staffName?: string;
  /** What the person last wrote on the ticket, quoted under the reply. */
  theirs?: { text: string; stamp: string; inApp: boolean };
};

/**
 * The reply's email (B08, `@skating/email`'s `supportReplyEmail`): the staffer's words as a letter,
 * what the person wrote, then the note every reply carries — the answerable one when it carries the
 * ticket's reply address (B06), else D284's. `subject` is the threading's (core's `replySubject`,
 * built from the ticket); absent, the fixed {@link SUPPORT_REPLY_SUBJECT}.
 */
export function supportReplyContent(
  body: string,
  frame: ReplyFrame,
  opts: { subject?: string; answerable?: boolean } = {},
): HudContent {
  return supportReplyEmail({
    stamp: frame.stamp,
    subject: opts.subject ?? SUPPORT_REPLY_SUBJECT,
    ...(frame.staffName !== undefined ? { staffName: frame.staffName } : {}),
    body,
    ...(frame.theirs !== undefined ? { theirs: frame.theirs } : {}),
    answerable: opts.answerable === true,
  });
}

/** The longest quote of the person's words a reply carries: past it, cut at a word with "…". */
export const REPLY_QUOTE_MAX = 600;

/** The person's words as a reply quotes them: trimmed, cut at {@link REPLY_QUOTE_MAX} on a word. */
export function replyQuote(text: string): string {
  const t = text.trim();
  if (t.length <= REPLY_QUOTE_MAX) return t;
  const cut = cutUnits(t, REPLY_QUOTE_MAX);
  const space = cut.lastIndexOf(' ');
  return `${(space > REPLY_QUOTE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * A staffer's first name as a reply is signed: their given name (D476), or on a profile from before
 * the two fields the display name's first word; none without either.
 */
export function staffFirstName(
  staffer: { displayName: string; givenName?: string | undefined } | null | undefined,
): string | undefined {
  if (staffer === null || staffer === undefined) return undefined;
  const first = givenNameOf(staffer);
  return first.length > 0 ? first : undefined;
}

/**
 * **A reply's threading, from its ticket** (B06, D431): the reply address carrying the ticket's
 * token, `Re: <their subject>` for an emailed ticket (an app ticket keeps {@link SUPPORT_REPLY_SUBJECT}),
 * and the threading headers from the chain of ids the ticket has seen — all built by core's pure
 * functions (`replyThreading`), never joined here. Never the sender's display name, which no header
 * of ours carries. `null` when the support address can't make an answerable reply.
 */
export function replyThreadingFor(
  ticket: Pick<Doc<'supportTickets'>, 'origin' | 'subject' | 'emailReferences'>,
  supportAddress: string,
  token: string,
): ReplyThreading | null {
  return replyThreading({
    supportAddress,
    token,
    theirSubject: ticketOrigin(ticket) === 'email' ? (ticket.subject ?? null) : null,
    references: ticket.emailReferences ?? [],
    fallbackSubject: SUPPORT_REPLY_SUBJECT,
  });
}

/** What the send hands the provider for one reply, besides its sender, idempotency key and meter. */
export type SupportReplyMessage = {
  to: string;
  content: HudContent;
  headers?: Record<string, string>;
  replyTo?: string;
};

/**
 * **The one assembly of a reply's email** (B06), the call site's every header value: with its
 * threading, the threading's subject, reply address and headers and the answerable note; without,
 * exactly the reply before email in — the fixed subject, D284's note and `SUPPORT_REPLY_TO_EMAIL`'s
 * reply-to (`plainReplyTo`, read by the caller through {@link supportReplyTo}). Pure.
 */
export function supportReplyMessage(input: {
  to: string;
  body: string;
  frame: ReplyFrame;
  threading: ReplyThreading | null;
  plainReplyTo: string | undefined;
}): SupportReplyMessage {
  const { threading } = input;
  if (threading === null) {
    return {
      to: input.to,
      content: supportReplyContent(input.body, input.frame),
      ...(input.plainReplyTo !== undefined ? { replyTo: input.plainReplyTo } : {}),
    };
  }
  return {
    to: input.to,
    content: supportReplyContent(input.body, input.frame, {
      subject: threading.subject,
      answerable: true,
    }),
    replyTo: threading.replyTo,
    ...(Object.keys(threading.headers).length > 0 ? { headers: { ...threading.headers } } : {}),
  };
}

// ── Who may answer (B06) ───────────────────────────────────────────────────────────────────────

/**
 * **D289 read by address** (B06), as D505 left it: a staff member whose own mirrored account address
 * sent an emailed ticket doesn't erase it, or keep or release it for a legal reason — another admin
 * does. Every other verb is theirs. Compared
 * trimmed and lowercased, so a difference of case or a stray space is the same address. Reading the
 * ticket is never refused. `null` for an app ticket (D289 reads its filer), a staff member with no mirrored
 * address, or another sender. The staff member's address is keyed by the one rule every account's
 * address is (`profileEmailKeyOf`, as `profiles.emailKey` is written); an implausible mirror keys to
 * nothing and so refuses nothing — it could never equal a sender's parsed address anyway.
 */
export function ownAddressRefusal(
  viewer: Pick<Doc<'profiles'>, 'email'>,
  ticket: Pick<Doc<'supportTickets'>, 'origin' | 'fromEmail'>,
): string | null {
  if (ticketOrigin(ticket) !== 'email' || ticket.fromEmail === undefined) return null;
  const mine = profileEmailKeyOf(viewer.email);
  return mine !== undefined && mine === emailKeyOf(ticket.fromEmail)
    ? SUPPORT_STAFF_REFUSAL_MESSAGES.support_own_address
    : null;
}

/**
 * **Whether a support conversation is the viewer's own** (D289, D505): they filed it from the app, or
 * it was emailed from their own account address and the sender check passed. Their own is theirs to
 * answer and close, and the resolve's audit row says it was (`lib/supportWrites.resolveTicketImpl`).
 *
 * Narrower than {@link ownAddressRefusal} on purpose. That one refuses on the address alone, the
 * cautious side for a lever; this one is written into the record, and an email whose `From` anyone
 * could have typed (D430) is never recorded as a staff member's own.
 */
export function isOwnConversation(
  viewer: Pick<Doc<'profiles'>, '_id' | 'email'>,
  ticket: Pick<Doc<'supportTickets'>, 'origin' | 'fromEmail' | 'userId' | 'emailAuth'>,
): boolean {
  if (ticket.userId !== undefined && ticket.userId === viewer._id) return true;
  return ticket.emailAuth === 'pass' && ownAddressRefusal(viewer, ticket) !== null;
}

/** A coded staff refusal (D268), its words core's. */
export function staffRefusal(code: SupportStaffRefusalCode): ConvexError<{
  code: SupportStaffRefusalCode;
  message: string;
}> {
  return new ConvexError({ code, message: SUPPORT_STAFF_REFUSAL_MESSAGES[code] });
}

/**
 * The refusals an undo gives that are coded as their forward writes throw them. The own-address
 * refusal was one until D505: no undo gives it now.
 */
const UNDO_CODED = [
  'support_conversation_erasing',
] as const satisfies readonly SupportStaffRefusalCode[];

/**
 * A support refusal's error: a conversation an admin's Erase is still erasing
 * (`support_conversation_erasing`) coded, as its forward writes throw it, so the toast knows it from
 * the words alone; every older one as the plain sentence it has always been.
 */
export function supportRefusalError(
  refused: string,
): ConvexError<string | { code: SupportStaffRefusalCode; message: string }> {
  const code = UNDO_CODED.find((c) => SUPPORT_STAFF_REFUSAL_MESSAGES[c] === refused);
  return code !== undefined ? staffRefusal(code) : new ConvexError(refused);
}

/** The write's side of {@link ownAddressRefusal}: refused coded, for the toast. */
export function assertNotOwnAddress(
  viewer: Pick<Doc<'profiles'>, 'email'>,
  ticket: Pick<Doc<'supportTickets'>, 'origin' | 'fromEmail'>,
): void {
  if (ownAddressRefusal(viewer, ticket) !== null) throw staffRefusal('support_own_address');
}

/**
 * The support address this deployment receives at (`SUPPORT_INBOUND_EMAIL`, trimmed), or `''` when
 * email in is off. Configuration, never a secret, and never logged or served: the console is told
 * only whether answers come back ({@link answersComeBackIn}).
 */
export function supportInboundAddress(): string {
  return process.env.SUPPORT_INBOUND_EMAIL?.trim() ?? '';
}

/**
 * **Whether a reply sent now can be answered by email** (B06, D431): the support address is set and
 * is one address, so the claim gives each reply the ticket's reply address and the answerable footer
 * (`support.claimReply`'s own test). A boolean, never the address.
 */
export function answersComeBackIn(): boolean {
  const support = supportInboundAddress();
  return support !== '' && parseEmailAddress(support) !== null;
}

/**
 * **Where a reply on this ticket goes**, as far as its rows say: an emailed ticket's sender, never an
 * account a match suggests (D430); the address its filer asked for (B10); else their account's mirrored
 * one. `undefined` leaves it to the send, which asks Clerk.
 */
export function replyAddressOf(
  ticket: Pick<Doc<'supportTickets'>, 'origin' | 'fromEmail' | 'replyToEmail'>,
  filer: Pick<Doc<'profiles'>, 'email'> | null,
): string | undefined {
  return ticketOrigin(ticket) === 'email'
    ? ticket.fromEmail
    : (ticket.replyToEmail ?? filer?.email);
}

/**
 * **No reply to our own domain** (B06): one rule, read from the address known before a reply is
 * written ({@link replyAddressOf}) for the reply write
 * (which refuses with `support_reply_own_domain`, its words saying nothing was sent) and the Inbox
 * item's `can.reply`, which says it in place before anything is written, in core's words for then
 * (`SUPPORT_STAFF_BEFORE_SEND`). The send asks again of the address it resolves. `null` when the
 * reply may go.
 */
export function replyOwnDomainRefusal(
  ticket: Pick<Doc<'supportTickets'>, 'origin' | 'fromEmail' | 'replyToEmail'>,
  filer: Pick<Doc<'profiles'>, 'email'> | null,
): string | null {
  const known = replyAddressOf(ticket, filer);
  return known !== undefined && isOwnDomain(known, supportInboundAddress())
    ? SUPPORT_STAFF_BEFORE_SEND.support_reply_own_domain
    : null;
}

// ── An emailed answer's sender, and an automated one (B06) ─────────────────────────────────────

/**
 * Whether an answer emailed in came from the address the ticket's replies went to: `same`,
 * `different` ("From a different address", plan §5.3), or `unknown` when nothing says where they went
 * or the answer carries no address of its own to compare.
 */
export type InboundSender = 'same' | 'different' | 'unknown';

type SenderFacts = Pick<
  Doc<'supportMessages'>,
  '_id' | 'kind' | 'createdAt' | 'receivedAt' | 'fromEmail' | 'recipientEmail' | 'recipientFixedAt'
>;

/**
 * **The replies a reader's window may have cut away** (B06): an app ticket's replies by when their
 * recipient was fixed, newest first (`lib/supportLookups.repliesFixedNewest`), and where that read
 * stopped. `floor` is `null` when it read them all; when it was cut, the instant of the oldest it
 * read — every reply fixed after it was read, any fixed at or before it may not have been — and
 * `Infinity` when it read none.
 */
export type FixedHistory = { fixedReplies: readonly SenderFacts[]; floor: number | null };

/** The history a read of replies by fix instant gives (`repliesFixedNewest`): see {@link FixedHistory}. */
export function fixedHistory(read: {
  replies: readonly SenderFacts[];
  cut: boolean;
}): FixedHistory {
  const oldest = read.replies.at(-1)?.recipientFixedAt ?? Number.POSITIVE_INFINITY;
  return { fixedReplies: read.replies, floor: read.cut ? oldest : null };
}

/** Messages in thread order (oldest first; equal times keep their order). */
function threadOrder<M extends Pick<Doc<'supportMessages'>, 'createdAt'>>(
  messages: readonly M[],
): M[] {
  return messages
    .map((m, i) => ({ m, i }))
    .sort((a, b) => a.m.createdAt - b.m.createdAt || a.i - b.i)
    .map(({ m }) => m);
}

/**
 * **Each inbound message's sender, against where the ticket's replies went** (B06, answers out). An
 * emailed ticket's replies go to its `fromEmail`, always, so every answer is read against it. An app
 * ticket stores no address, so its replies' own record is read instead — each answerable reply's
 * `recipientEmail` — by one rule, for every ordering:
 *
 * - **A reply's recipient counts from the instant it was fixed for its send** (`recipientFixedAt`:
 *   the claim; the record made before the email left; or the send's answer — `replySent`, or an
 *   `outcomeUnknown` — when it is the first to record an address or names a different one), never
 *   from when staff wrote the reply. So a reply queued before an answer and sent after the account's
 *   address changed leaves that answer as it was. A row without the instant counts from its
 *   `createdAt`, the rule before it (never later than the true instant, so it can only read such a
 *   race as before).
 * - **An answer counts from when it arrived** (`receivedAt`, the ledger's accept), not from when it
 *   was filed (`createdAt`), which a fetch retried or put off can delay by hours: a reply fixed in
 *   that wait never rereads an answer that was already on its way. A row from before the field reads
 *   its `createdAt`. Thread order, and what any view shows, stay by `createdAt`.
 * - **An answer is read against the newest recipient fixed strictly before it arrived:** `same` from
 *   that address, `different` from any other, `unknown` when no reply's recipient was fixed before
 *   it or when the answer has no address of its own (never "a different address" with none to
 *   show). Two replies fixed to two addresses: an answer between them is read against the first,
 *   one after both against the second.
 * - **Only a reply holding a recipient counts.** A send known not to have left clears it, instant and
 *   all, so that reply counts for nothing; a reply whose outcome is unknown keeps both, and counts
 *   (it may have reached them).
 * - **Ties are deterministic:** an answer arriving at the very instant a recipient was fixed is read
 *   against the one before (an email can't be answered as its address is chosen); recipients fixed
 *   at one instant are ordered by when their replies were written, then by id. So every reader
 *   bringing the same messages, in any order, reads the same.
 *
 * Compared in `emailKeyOf` form. Pure: the caller brings the messages it already read (the Inbox
 * thread, the export), and a verdict is given for each answer among them. **A read of a thread's
 * oldest messages** (by `createdAt`, the export's) **loses no verdict:** a reply's recipient is fixed
 * after it was written, and an answer arrives no later than it is filed, so every reply fixed before
 * an answer arrived was written before that answer was filed, and is in the read.
 *
 * **A read of its newest can** (the Inbox thread's window): the reply an answer is read against may be
 * older than the window. So that reader brings `history` too — the ticket's replies newest by fix
 * instant ({@link FixedHistory}), counted beside the messages, each reply once (by `_id`) — and the
 * verdict stays exact or says `unknown`, never a wrong one. The history's read is contiguous from the
 * newest fix down: when it was whole, every reply holding a recipient is known and the verdict is the
 * whole ticket's. When it was cut, every reply fixed after its `floor` is known, and only those: an
 * answer whose newest reply fixed before it is one fixed after the floor reads exactly as the whole
 * ticket would (no reply it could be read against is missing, its ties included); any other — it
 * arrived at or before the floor, or nothing known was fixed between the floor and its arrival — may
 * be read against a reply never read, so it is `unknown`. A cleared recipient counts for nothing in
 * the history as anywhere (it leaves the index with its instant). An emailed ticket reads no history:
 * its replies always go to its `fromEmail`.
 */
export function inboundSenders(
  ticket: Pick<Doc<'supportTickets'>, 'origin' | 'fromEmail'>,
  messages: readonly SenderFacts[],
  history?: FixedHistory,
): Map<Id<'supportMessages'>, InboundSender> {
  const emailed = ticketOrigin(ticket) === 'email';
  const replies = new Map<Id<'supportMessages'>, SenderFacts>();
  if (!emailed) {
    for (const m of [...messages, ...(history?.fixedReplies ?? [])]) {
      if (m.kind === 'reply' && !replies.has(m._id)) replies.set(m._id, m);
    }
  }
  const fixed = [...replies.values()]
    .flatMap((m) =>
      m.recipientEmail !== undefined
        ? [
            {
              at: m.recipientFixedAt ?? m.createdAt,
              createdAt: m.createdAt,
              id: m._id as string,
              key: emailKeyOf(m.recipientEmail),
            },
          ]
        : [],
    )
    .sort(
      (a, b) =>
        a.at - b.at || a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  const floor = emailed ? null : (history?.floor ?? null);
  const emailedTo = emailed && ticket.fromEmail !== undefined ? emailKeyOf(ticket.fromEmail) : null;
  const out = new Map<Id<'supportMessages'>, InboundSender>();
  for (const m of threadOrder(messages)) {
    if (m.kind !== 'inbound') continue;
    let repliedTo = emailedTo;
    let fixedAt = Number.NEGATIVE_INFINITY;
    const arrived = m.receivedAt ?? m.createdAt;
    for (const f of fixed) {
      if (f.at >= arrived) break;
      repliedTo = f.key;
      fixedAt = f.at;
    }
    // At or below a cut history's floor, the reply it is read against may be one never read.
    if (floor !== null && fixedAt <= floor) repliedTo = null;
    // An answer with no address of its own is unknown, never "a different address" with none to show.
    const from = m.fromEmail === undefined ? '' : emailKeyOf(m.fromEmail);
    out.set(
      m._id,
      repliedTo === null || repliedTo === '' || from === ''
        ? 'unknown'
        : from === repliedTo
          ? 'same'
          : 'different',
    );
  }
  return out;
}

/**
 * **Whether the ticket's sender looks automated** (B06, plan §5.1, §6.1): an **emailed** ticket whose
 * newest emailed message is an automatic one (`automated: 'autoReply'`): an out-of-office, or the
 * newsletter that opened it. A bounce
 * of our own reply is not the sender being automated — the thread already says the reply bounced —
 * and an app ticket's sender is a signed-in person. Never a block on the reply: the console says
 * "This looks like an automated sender" above Send. Pure, over the messages the caller read; `false`
 * with no inbound message. The Inbox item is its one reader.
 */
export function senderLooksAutomated(
  ticket: Pick<Doc<'supportTickets'>, 'origin'>,
  messages: readonly Pick<Doc<'supportMessages'>, 'kind' | 'createdAt' | 'automated'>[],
): boolean {
  if (ticketOrigin(ticket) !== 'email') return false;
  const inbound = threadOrder(messages).filter((m) => m.kind === 'inbound');
  return inbound[inbound.length - 1]?.automated === 'autoReply';
}

/** Whether the person a ticket is from is one of the dev seed's fake people (D287): never mailed. */
export function seedTicket(
  ticket: Pick<Doc<'supportTickets'>, 'clerkUserId'>,
  profile: Pick<Doc<'profiles'>, 'clerkUserId'> | null,
): boolean {
  return isSeedProfile(ticket.clerkUserId) || isSeedProfile(profile);
}

/**
 * **Whether a support reply can be sent from this deployment** (B01-5f) — the one answer the ticket's
 * read (`replyBlocked`), the reply's write (stored `failed` at once, nothing scheduled) and its send
 * ask: both the support sender (`SUPPORT_FROM_EMAIL`) and the provider's key (`RESEND_API_KEY`) set.
 * A boolean and a code, never a value: what either variable holds never leaves here.
 */
export function supportSendability():
  | { sendable: true }
  | { sendable: false; code: 'unconfigured' } {
  return process.env.SUPPORT_FROM_EMAIL && process.env.RESEND_API_KEY
    ? { sendable: true }
    : { sendable: false, code: 'unconfigured' };
}

/** One address and nothing else: no whitespace or line break, no list, one `@` with text either side. */
const ONE_ADDRESS = /^[^\s@,;<>]+@[^\s@,;<>]+$/;

/** The line a support reply logs when `SUPPORT_REPLY_TO_EMAIL` is set but not one address. */
export const REPLY_TO_IGNORED_LOG =
  'support reply sent without a reply-to (SUPPORT_REPLY_TO_EMAIL is set but is not one address; ignored)';

/**
 * **Where a skater's answer to a support reply goes** — `SUPPORT_REPLY_TO_EMAIL`, trimmed, sent as
 * the reply's reply-to so an answer reaches a mailbox rather than the send-only support sender.
 * Optional, and **not part of {@link supportSendability}**: unset or blank, a reply still goes, with
 * no reply-to, as before. A value that is plainly not one address (a list, a space or line break
 * inside, no `@`) is ignored the same way, with one line logged — never the value.
 */
export function supportReplyTo(): string | undefined {
  const raw = process.env.SUPPORT_REPLY_TO_EMAIL?.trim();
  if (!raw) return undefined;
  if (ONE_ADDRESS.test(raw)) return raw;
  console.warn(REPLY_TO_IGNORED_LOG);
  return undefined;
}

/**
 * Why a reply written now to this ticket could not be sent, before it is written: a seeded person is
 * never mailed (D287), and a deployment without its sender can't mail anyone; `null` when it would go.
 */
export function replyBlockedOf(
  ticket: Pick<Doc<'supportTickets'>, 'clerkUserId'>,
  profile: Pick<Doc<'profiles'>, 'clerkUserId'> | null,
): 'seed' | 'unconfigured' | null {
  if (seedTicket(ticket, profile)) return 'seed';
  const sendability = supportSendability();
  return sendability.sendable ? null : sendability.code;
}

/**
 * **Watching a reply's send** (B01-5f review). Convex runs a scheduled action at most once and never
 * retries it, so a send that dies — a deploy, a timeout, a runtime error — would leave its reply
 * `settling` for good. Each reply that will be sent gets a watch, scheduled with it: one point read of
 * its own row, never a sweep.
 *
 * - **Not claimed** by its send this long after its window: no send ran (it can't have mailed — the
 *   claim comes before any address is looked up), so the send is scheduled again; the claim still
 *   makes it at most one email. After {@link REPLY_SEND_ATTEMPTS} such tries it is `failed`
 *   (`sendFailed`: no send ran).
 * - **Claimed, with no outcome**, once the claim is older than an action can run: the send stopped
 *   somewhere between its claim and its answer, so it **may or may not have been sent** —
 *   `failed` (`outcomeUnknown`). **Never resent by itself:** a second email to the person is worse
 *   than a staffer re-sending by hand, having read that it may not have gone.
 * - A late answer from that same claim (`claimedAt` matching) still lands and wins: it knows.
 */
export const REPLY_WATCH_MS = 5 * 60 * 1000;
/**
 * `support.sendReply`'s longest run — the default runtime's measured 30 minutes (core's
 * `CONVEX_ACTION_LIMIT_MS`; this was 10) — and a minute's slack: a claim older is dead.
 */
export const SEND_ACTION_LIMIT_MS = CONVEX_ACTION_LIMIT_MS + 60 * 1000;
/** How many times a reply's send is scheduled when none ever claimed it. */
export const REPLY_SEND_ATTEMPTS = 3;

/** The skip a blocked support reply logs, by its code (the ruling: logged, never sent). */
export const REPLY_SKIPPED_LOG =
  'support reply skipped (SUPPORT_FROM_EMAIL or RESEND_API_KEY not configured)';

// ── The one rule for changing a message, and a ticket's state, from an undo ─────────────────────

/** What an undo of a support row does to the ticket or its message (the policy's inverse). */
export type SupportUndoVerb = 'removeNote' | 'restoreNote' | 'cancelReply' | 'reopen' | 'resolve';

/** The facts the rule reads: who asks, the ticket, the message (for a message's verb), and the time. */
export type SupportRuleFacts = {
  ticket: Doc<'supportTickets'> | null;
  message?: Doc<'supportMessages'> | null;
  now: number;
};

/**
 * Whether a reply is still settling — inside its window and not yet claimed by its send. From the
 * claim on (`sentAt` stamped while it still reads `settling`), it is on its way.
 */
export function replySettling(message: Doc<'supportMessages'>, now: number): boolean {
  return (
    message.kind === 'reply' &&
    message.status === 'settling' &&
    message.sentAt === undefined &&
    message.sendAfter !== undefined &&
    now < message.sendAfter
  );
}

/** Why the message can't take `verb` as it stands (rule 3: its state), or `null`. */
function messageStateRefusal(
  verb: 'removeNote' | 'restoreNote' | 'cancelReply',
  message: Doc<'supportMessages'> | null | undefined,
  now: number,
): string | null {
  if (!message) return MESSAGE_GONE_REFUSAL;
  // An answer emailed in (B06) is no staffer's to remove, restore or cancel, whatever row names it.
  if (message.kind === 'inbound') return INBOUND_KEPT_REFUSAL;
  switch (verb) {
    case 'removeNote':
      return message.removedAt !== undefined ? NOTE_REMOVED_REFUSAL : null;
    case 'restoreNote':
      return message.removedAt === undefined ? NOTE_NOT_REMOVED_REFUSAL : null;
    case 'cancelReply':
      if (replySettling(message, now)) return null;
      if (message.status === 'canceled') return CANCELED_REPLY_REFUSAL;
      if (message.status === 'sent') return SENT_REPLY_REFUSAL;
      if (message.status === 'failed') {
        return message.failedWhy === 'outcomeUnknown'
          ? REPLY_OUTCOME_UNKNOWN_REFUSAL
          : UNSENT_REPLY_REFUSAL;
      }
      // Still settling, but claimed by its send or past its window: started, not yet confirmed.
      return REPLY_SENDING_REFUSAL;
  }
}

/**
 * **The one rule for a support undo — the offer and the run ask it** (B01-5f), in the Inbox rule's
 * order (`lib/inboxRules.whoRefusal`): the capability (`inbox.support`, a write, so refused to a
 * staffer on their way out); for the ticket's own state verbs, a decided ticket for a resolve and an
 * open one for a reopen; then the message as it stands.
 *
 * **Their own conversation refuses no undo** (D505): every verb undone here is one the forward write
 * gives a ticket's own filer or sender (`lib/inboxRules.OWN_TICKET_KEPT` names the ones it doesn't,
 * and none of those is undone through this rule).
 */
export function supportUndoRefusal(
  viewer: Pick<
    Doc<'profiles'>,
    '_id' | 'role' | 'canEditLedger' | 'canRunExpensive' | 'deletionRequestedAt' | 'email'
  >,
  verb: SupportUndoVerb,
  facts: SupportRuleFacts,
): string | null {
  const capability = capabilityRefusal(viewer, 'inbox.support');
  if (capability !== null) return capability;
  const { ticket } = facts;
  if (!ticket) return TICKET_GONE_REFUSAL;
  // An admin's Erase is running on it: nothing more is written to it, and an undo is a write.
  if (isErasing(ticket)) return SUPPORT_STAFF_REFUSAL_MESSAGES.support_conversation_erasing;
  const decided = ticket.status === 'resolved';
  if (verb === 'resolve' && decided) return DECIDED_REFUSAL;
  if (verb === 'reopen' && !decided) return TICKET_OPEN_REFUSAL;
  if (verb === 'resolve' || verb === 'reopen') return null;
  if (facts.message && facts.message.ticketId !== ticket._id) return MESSAGE_GONE_REFUSAL;
  return messageStateRefusal(verb, facts.message, facts.now);
}

// ── The thread, as the Inbox item reads it ─────────────────────────────────────────────────────

/** The newest messages a thread serves; older ones are cut, and the cut is said (`capped`). */
export const THREAD_MESSAGES = 100;

/**
 * **The replies a cut thread reads for its answers' senders, at most** (B06): when an app ticket's
 * window shows fewer messages than it holds, its newest replies by fix instant, this many and one more
 * to learn whether more remain (`repliesFixedNewest`; {@link FixedHistory}). What that costs against
 * the item's budget (`CHARGED_QUERY_BUDGET`, 12 MiB less the caller's profile, 11,534,336 bytes):
 *
 * - a full window is `THREAD_MESSAGES + 1` messages charged at a message's worst (`ROW_MAX`, 78,827
 *   bytes): 101 × 78,827 = 7,961,527, leaving 3,572,809 less what is read besides at its real weight
 *   (the item and its member, the ticket, who resolved and who filed it, the viewer, the authors);
 * - this read is reserved at the same worst and settled at what the replies really weigh
 *   (`takeWeighed`): 41 × 78,827 = 3,231,907, which fits while what is read besides stays under
 *   340,902 bytes — a ticket at its worst is 29,668, and a profile a few hundred bytes to a few KiB.
 *   50 would not fit at all: 51 × 78,827 = 4,020,177 is past the 3,572,809 a full window leaves.
 *
 * A budget holding fewer asks for what fits — the authors' cut (`keptCount`) leaves under one
 * profile's worst, so at most 13 — and the floor turns what wasn't read into `unknown`, never a guess.
 */
export const THREAD_FIXED_REPLIES = 40;

// ── Erasure ────────────────────────────────────────────────────────────────────────────────────

/**
 * **What one pass of a person's support erase may read, at its worst** (B06, answers out): 6 MiB of
 * the transaction's 16 — the account erase stage reads its other tables beside it — and so as much
 * written, since every row read here is deleted. Each read is charged at its table's worst case
 * (`ROW_MAX`) and each delete again as a second touch of the row: a message (77 KiB at its cap, an
 * email's 20,000 characters and its sender) twice, so about 39 messages a pass at the cap, where the
 * old `room + 1` read could take 200 of them — 15 MiB, past the limit.
 */
export const SUPPORT_ERASE_BUDGET = 6 * DOC_MAX;

/** A ticket at its worst, as an erase charges it (`ROW_MAX`). */
const ERASE_TICKET = ROW_MAX.supportTicket;
/** A message at its worst, as an erase charges its read. */
const ERASE_MESSAGE = ROW_MAX.supportMessage;
/**
 * A message's whole erase: read, deleted, and its images with it (B06-6: its rows and each kept
 * file's delete, `IMAGE_ERASE_COST`).
 */
const MESSAGE_ERASE = 2 * ERASE_MESSAGE + IMAGE_ERASE_COST;
/**
 * A ledger row: the provider's id (at most 128 ASCII characters), a sender, a message id and a
 * token, each capped by its writer, and literals — inside the small row's bound.
 */
const ERASE_LEDGER = ROW_MAX.small;

/**
 * **One erase pass's running state**, carried from ticket to ticket: its read budget, the rows it may
 * still delete (`room`), how many it has, the clock its images are erased at, and the tickets it
 * deleted — each of which must leave its Inbox item once the pass is done ({@link leaveErasedTickets}).
 */
export interface TicketErase {
  readonly budget: ReadBudget;
  room: number;
  deleted: number;
  readonly now: number;
  readonly gone: Id<'supportTickets'>[];
}

/** A fresh pass: `size` rows at most, {@link SUPPORT_ERASE_BUDGET} read at most. */
export function ticketErase(size: number, now: number = Date.now()): TicketErase {
  return { budget: new ReadBudget(SUPPORT_ERASE_BUDGET), room: size, deleted: 0, now, gone: [] };
}

/**
 * Whether a pass has room to read one more ticket and then erase at least one of its messages (read,
 * deleted) past a probe of one more, with the ticket's own delete held back: so {@link eraseTicket}
 * always makes progress on a ticket it is handed once this holds.
 */
export function eraseHasRoom(erase: TicketErase): boolean {
  return erase.room > 0 && erase.budget.affords(2 * ERASE_TICKET + ERASE_MESSAGE + MESSAGE_ERASE);
}

/** What {@link eraseTicket} throws if a door ever hands it a ticket kept for a legal reason. */
export const LEGAL_HOLD_ERASE_ERROR =
  'eraseTicket: this conversation is kept for a legal reason; no erase may take it';

/**
 * **One ticket's erase, everything on it first** (D62's bucket 1; B06): its messages, every kind
 * (notes, replies, every answer emailed in), each with its kept images (`eraseImagesOf`, in the same
 * transaction, before the message that names them); then its ledger rows (`supportInbound`, the
 * record of each email that opened or joined it, by `inboundOfTicket`); then the ticket — only once
 * nothing is left on it, so a ticket with hundreds of messages takes several passes and never leaves
 * an orphan. The ticket's id joins `erase.gone`, and its Inbox item must be left by
 * {@link leaveErasedTickets} before the pass ends (the guard `ticketDeleters` holds every deleter of
 * a ticket to this and to that).
 *
 * The ticket has been read and charged by the caller, after {@link eraseHasRoom}. Returns `true` when
 * the ticket is gone, `false` when rows are left on it (or no room for its own delete): the pass
 * stops there, and the next finishes it. **Throws on a ticket kept for a legal reason** (D458): every
 * door reads only tickets with no hold, so one here is a bug, and nothing on it is touched.
 */
export async function eraseTicket(
  ctx: MutationCtx,
  ticket: Doc<'supportTickets'>,
  erase: TicketErase,
): Promise<boolean> {
  // The backstop (D458): no door reads a held ticket, so reaching one here is a bug — refused before
  // anything on it is touched.
  if (isLegallyHeld(ticket)) throw new Error(LEGAL_HOLD_ERASE_ERROR);
  const { budget } = erase;
  /** How many rows costing `cost` each (read, then deleted) fit, past a probe of one more and `reserve`. */
  const fitting = (cost: number, probe: number, reserve: number) =>
    Math.min(erase.room, Math.floor((budget.bytes - probe - reserve) / cost));
  // Its messages, every kind: one past the room, to learn whether any stay for the next pass. The
  // ticket's own delete is held back.
  const m = fitting(MESSAGE_ERASE, ERASE_MESSAGE, ERASE_TICKET);
  const messages = await budget.take('supportMessage', m + 1, (n) =>
    ctx.db
      .query('supportMessages')
      .withIndex('by_ticket_created', (q) => q.eq('ticketId', ticket._id))
      .take(n),
  );
  for (const row of messages.slice(0, m)) {
    // Its kept images go in the same transaction, before the message that names them.
    await eraseImagesOf(ctx, row, erase.now, budget);
    budget.touch('supportMessage');
    await ctx.db.delete(row._id);
  }
  erase.deleted += Math.min(messages.length, m);
  erase.room -= Math.min(messages.length, m);
  if (messages.length > m) return false;
  // Its ledger rows: the record of each email that opened or joined it.
  const l = fitting(2 * ERASE_LEDGER, ERASE_LEDGER, ERASE_TICKET);
  if (l <= 0) return false;
  const ledger = await budget.take('small', l + 1, (n) =>
    inboundOfTicket(ctx, ticket._id, { limit: n }),
  );
  for (const row of ledger.slice(0, l)) {
    budget.touch('small');
    await ctx.db.delete(row._id);
  }
  erase.deleted += Math.min(ledger.length, l);
  erase.room -= Math.min(ledger.length, l);
  // Rows left on it, or no room for the ticket itself: the next pass finishes it.
  if (ledger.length > l || erase.room <= 0) return false;
  budget.touch('supportTicket');
  await ctx.db.delete(ticket._id);
  erase.deleted++;
  erase.room--;
  erase.gone.push(ticket._id);
  return true;
}

/**
 * **A ticket the pass started but couldn't finish, marked as being erased** (B06): when
 * {@link eraseTicket} returns `false` some of its rows may already be gone, so it carries `erasingAt`
 * (the pass's clock) from this same transaction on, and its Inbox item is left. Until a later pass
 * deletes it, it is what an admin's Erase leaves (`isErasing`): mail aimed at it opens a new
 * conversation rather than joining and reopening it, no staff write or second Erase reaches it, it
 * is no appeal, and if its passes stop the daily stray finish takes it after its grace. A ticket
 * already marked is left as it is. The patch is charged to the budget: {@link eraseTicket} always
 * leaves a ticket's worth unspent when it stops (the delete it held back).
 */
export async function markUnfinished(
  ctx: MutationCtx,
  ticket: Doc<'supportTickets'>,
  erase: TicketErase,
): Promise<void> {
  if (isErasing(ticket)) return;
  erase.budget.touch('supportTicket');
  await ctx.db.patch(ticket._id, { erasingAt: erase.now });
  await inboxBatch(ctx, () => leaveMember(ctx, ticketSource(ticket._id)));
}

/**
 * A deleted ticket is no question: each the pass deleted leaves its Inbox item (B01-5) —
 * `leaveMember`: the member goes, and an item with none left is deleted, so no phantom open item is
 * counted — in one Inbox batch.
 */
export async function leaveErasedTickets(ctx: MutationCtx, erase: TicketErase): Promise<void> {
  await inboxBatch(ctx, async () => {
    for (const ticketId of erase.gone) await leaveMember(ctx, ticketSource(ticketId));
  });
}

/**
 * **A departing person's tickets, with every message and ledger row on them** (D62's bucket 1,
 * B01-5f; B06): a ticket is private correspondence, and so is every note and reply on it — staff's
 * words about that person, which outlive no ticket — and every answer emailed into it, and the
 * ledger's record of each email (`supportInbound`, its sender's address). Two doors:
 *
 * - the tickets they filed from the app, by their Clerk subject (an emailed ticket has none, D430);
 * - **tickets emailed from one of `addresses`** (§10.3), or filed in the app and answered at one
 *   (`replyToEmail`, B10), with `eq` on each address in `emailKeyOf` form (`erasableFromEmail`:
 *   never another ticket, which sits in both indexes under `undefined`). Erasing
 *   on an address that was never verified is the accepted direction: the worst case is that a forged
 *   email goes.
 *
 * **A conversation kept for a legal reason is never erased here** (D458): both doors read only the
 * tickets with no hold, at the index (`erasableOfClerkUser`, `erasableFromEmail`), and each `held`
 * one either door would have reached is first stamped `accountGone` and left exactly as it is
 * (`stampHeld`), counted as `kept`: from then on it is a closed record that takes no reply and no
 * mail, erased if its hold is lifted. Its ledger rows still go with the address's below — they are
 * the record of its mail, not part of the conversation.
 *
 * Then, once every ticket is gone, **the ledger's rows from each of `addresses`**, ticket or none
 * (`inboundFromAddress`: `by_from_received`, `eq` on the address): mail set aside at the door
 * (dropped, or over a cap), mail still pending its fetch (whose fetch then finds no row and
 * does nothing), and mail that joined a ticket another door doesn't reach. Each row is the address
 * and when it wrote; the 30-day purge would take it, and this takes it now.
 *
 * `size` rows at most, and {@link SUPPORT_ERASE_BUDGET} read at most, each ticket by
 * {@link eraseTicket}, and "more" until every ticket of every door, and every ledger row of every
 * address, is gone. Deleting as it reads, each pass starts again at the first row left, so no cursor
 * is carried between passes and one never goes stale. A pass always deletes or stamps at
 * least one row while any is left (a fresh budget holds a ticket and dozens of messages), so the
 * stage converges. A ticket a pass stopped part-way through is marked as being erased
 * (`markUnfinished`), so nothing — a hold included — lands on it before the next pass finishes it. A reply still settling goes with its row; its send finds nothing and sends
 * nothing. Each deleted ticket leaves its Inbox item ({@link leaveErasedTickets}). The audit rows
 * stay (D62: the trail survives), holding only the verbs' default reasons and the messages' ids.
 */
export async function eraseTicketsOf(
  ctx: MutationCtx,
  clerkUserId: string,
  size: number,
  addresses: readonly string[] = [],
): Promise<{ deleted: number; more: boolean; kept: number }> {
  const unique = [...new Set(addresses)];
  const erase = ticketErase(size);
  // Kept for a legal reason (D458): each held ticket either door would reach is stamped first and
  // left as it is, counted as `kept`. The stamp takes it out of the `held` read, so this converges.
  const stamped = await stampHeld(ctx, erase, [
    (n) => heldOfClerkUser(ctx, clerkUserId, 'held', n),
    ...unique.map((address) => (n: number) => heldFromEmail(ctx, address, 'held', n)),
  ]);
  if (stamped.more) return { deleted: 0, more: true, kept: stamped.kept };
  // Then every ticket with no hold, through the doors that never read a held one.
  const { deleted, more } = await erasePass(ctx, erase, {
    doors: [
      (n) => erasableOfClerkUser(ctx, clerkUserId, n),
      ...unique.map((address) => (n: number) => erasableFromEmail(ctx, address, { limit: n })),
    ],
    addresses: unique,
  });
  return { deleted, more, kept: stamped.kept };
}

/** A held ticket's stamp at its worst: the ticket read and written, and its record read and written. */
const STAMP_COST = 2 * ERASE_TICKET + 2 * ROW_MAX.supportLegalHold;

/**
 * **The account erase's stamp of the held tickets it reaches** (B06, D458): each door's `held` tickets
 * (`eq` on the subject or address and on `held`), one at a time, stamped `accountGone`
 * (`lib/supportHold.stampAccountGone`). Each stamp moves its ticket out of the range that read it, so
 * the next read finds the next one and no cursor is carried. `more` when the budget ran out first
 * (the next pass goes on); `kept`, how many it stamped.
 */
async function stampHeld(
  ctx: MutationCtx,
  erase: TicketErase,
  doors: readonly ((n: number) => Promise<Doc<'supportTickets'>[]>)[],
): Promise<{ kept: number; more: boolean }> {
  let kept = 0;
  for (const next of doors) {
    for (;;) {
      if (!erase.budget.affords(STAMP_COST)) return { kept, more: true };
      const [ticket] = await erase.budget.take('supportTicket', 1, next);
      if (ticket === undefined) break;
      await stampAccountGone(ctx, ticket, erase.now, erase.budget);
      kept++;
    }
  }
  return { kept, more: false };
}

/** Where one erase pass finds its tickets, and which addresses' ledger rows go once they are gone. */
export interface EraseDoors {
  /** Each door's next tickets, oldest first: re-read each time, since the one before it is gone. */
  readonly doors: readonly ((n: number) => Promise<Doc<'supportTickets'>[]>)[];
  /** The addresses whose ledger rows go once every door is empty (`inboundFromAddress`). */
  readonly addresses: readonly string[];
  /** Only ledger rows received at or before this (an admin's Erase: what existed at its press). */
  readonly through?: number;
  /**
   * Called on each ticket as a door hands it over, before its erase (B06: an Erase pressed in the
   * console marks it and leaves its Inbox item first, `lib/supportErase`).
   */
  readonly reached?: (ticket: Doc<'supportTickets'>) => Promise<void>;
  /**
   * An admin's Erase (B06): its address's ledger rows that joined a ticket outside the set — one
   * still here and not being erased (another person's conversation the address wrote into, or one
   * opened after the press) — are left with that ticket, which keeps its record of each email; the
   * account erase takes every row. `after` is the last row the press's previous pass read, so the
   * rows it left are never read again ({@link ErasePassResult.ledgerAfter}).
   */
  readonly keepSurvivors?: { readonly after?: LedgerMark };
}

/** What one erase pass did: rows deleted, whether anything is left, and where its ledger read got to. */
export interface ErasePassResult {
  deleted: number;
  more: boolean;
  /**
   * With {@link EraseDoors.keepSurvivors}: the last ledger row the pass read, past which the next
   * pass's read starts. Every row up to it is gone or left with its ticket.
   */
  ledgerAfter?: LedgerMark;
}

/**
 * **One pass of the shared erase over its doors** — every ticket each door gives, by
 * {@link eraseTicket}, then every ledger row of each address, then each deleted ticket leaves its
 * Inbox item ({@link leaveErasedTickets}). The account erase ({@link eraseTicketsOf}) and the
 * console's Erase (`lib/supportErase`) are this over their own doors. Deleting as it reads, each pass
 * starts again at the first row left, so no cursor is carried; `more` until nothing is left.
 */
export async function erasePass(
  ctx: MutationCtx,
  erase: TicketErase,
  { doors, addresses, through, reached, keepSurvivors }: EraseDoors,
): Promise<ErasePassResult> {
  let more = false;
  let ledgerAfter = keepSurvivors?.after;
  pass: for (const next of doors) {
    for (;;) {
      if (!eraseHasRoom(erase)) {
        more = true;
        break pass;
      }
      const [ticket] = await erase.budget.take('supportTicket', 1, next);
      if (ticket === undefined) break; // this door is done
      if (reached !== undefined) await reached(ticket);
      if (!(await eraseTicket(ctx, ticket, erase))) {
        // Part of it may be gone: marked in this transaction (already, for an admin's press), so it
        // takes no mail, no staff write and no legal hold before the next pass finishes it.
        await markUnfinished(ctx, ticket, erase);
        more = true;
        break pass;
      }
    }
  }
  // The ledger's rows from each address, once no ticket is left: one read each, one past what fits.
  // Keeping survivors, each row is also asked about its ticket (one point read, at its worst).
  if (!more) {
    const perRow = 2 * ERASE_LEDGER + (keepSurvivors !== undefined ? ERASE_TICKET : 0);
    for (const address of addresses) {
      const l = Math.min(erase.room, Math.floor((erase.budget.bytes - ERASE_LEDGER) / perRow));
      if (l <= 0) {
        more = true;
        break;
      }
      const rows = await erase.budget.take('small', l + 1, (n) =>
        inboundFromAddress(ctx, address, n, through, ledgerAfter),
      );
      let gone = 0;
      let stopped = false;
      for (const row of rows.slice(0, l)) {
        if (keepSurvivors !== undefined) {
          const kept = await survives(ctx, row, erase);
          if (kept === null) {
            stopped = true;
            break;
          }
          ledgerAfter = { receivedAt: row.receivedAt, creationTime: row._creationTime };
          if (kept) continue;
        }
        erase.budget.touch('small');
        await ctx.db.delete(row._id);
        gone++;
      }
      erase.deleted += gone;
      erase.room -= gone;
      if (stopped || rows.length > l) {
        more = true;
        break;
      }
    }
  }
  await leaveErasedTickets(ctx, erase);
  return { deleted: erase.deleted, more, ...(ledgerAfter !== undefined ? { ledgerAfter } : {}) };
}

/**
 * Whether a ledger row belongs to a ticket that outlives an admin's Erase: it joined one still here
 * and not being erased. A row with no ticket, or whose ticket is gone or going, is the erase's.
 * `null` when the pass can't afford to ask (it stops there; each row's read is reserved, so it
 * doesn't happen).
 */
async function survives(
  ctx: MutationCtx,
  row: Doc<'supportInbound'>,
  erase: TicketErase,
): Promise<boolean | null> {
  if (row.ticketId === undefined) return false;
  const id = row.ticketId;
  const ticket = await erase.budget.measured('supportTicket', () => ctx.db.get(id));
  if (ticket === undefined) return null;
  return ticket !== null && !isErasing(ticket);
}

// ── The data export ────────────────────────────────────────────────────────────────────────────

/** A person's newest tickets an export carries, and the messages read across them at most. */
export const EXPORT_TICKETS = 200;
export const EXPORT_MESSAGES_READ = 400;
/**
 * **What the support part of an export may read**, inside the export's own read: 8 MiB (B06). Each
 * read is reserved at its table's worst case — a ticket 29,668 bytes, a message 78,827 (an emailed
 * answer at its 20,000-character cap) — so no read can pass the budget, then settled at what it really
 * read (`ReadBudget.takeWeighed`), so what is left is spent on real bytes. Guaranteed at the worst
 * case: a person with one ticket at its worst holding 100 messages at their caps — its 50 emailed
 * answers and 50 staff replies — has the whole thread read, since 8,388,608 − 29,668 leaves room for
 * 106 messages at their worst (105 and the probe that learns whether more remain); with 200 tickets
 * each at its worst, 5,933,600 bytes go on them and 30 messages are still read. Real rows weigh far
 * less — a note or a reply about 15 KiB at its longest and most a few hundred bytes, an answer what
 * was written — so a typical export pages on and carries far more, up to `EXPORT_MESSAGES_READ`, the
 * count's own ceiling. Any message of an exported ticket that isn't read is cut and said (`capped`),
 * never silently dropped. What a message adds to the bundle — its words, and its kept images' names,
 * types and sizes (B06-6) — is drawn from the row as read, so it is never more than the row weighed:
 * the read bounds the bundle's support part too.
 */
export const EXPORT_SUPPORT_BUDGET = 8 * 1024 * 1024;

/** A ticket as its filer's export carries it: their words, its state, and the replies they were sent. */
export type ExportedTicket = {
  ticketId: Id<'supportTickets'>;
  category: Doc<'supportTickets'>['category'];
  body: string;
  status: 'open' | 'resolved';
  createdAt: number;
  resolvedAt: number | null;
  context: Doc<'supportTickets'>['context'] | null;
  /** Where they asked to be answered, when it wasn't their account's own address (B10). */
  replyToEmail: string | null;
  /** The camera they wrote about (B10); `body` says which in words. */
  lakeCamId: Id<'lakeCams'> | null;
  /** And what they asked us to do with it. */
  lakeCamWants: Doc<'supportTickets'>['lakeCamWants'] | null;
  /**
   * The replies that reached them by email — their words to keep; never a note, never an unsent reply.
   * `delivery: 'unknown'` for one whose send stopped before saying how it went: it may have reached
   * them, so it is theirs to see, said as that (`sentAt` then `null`).
   */
  replies: { body: string; sentAt: number | null; delivery: 'sent' | 'unknown' }[];
  /**
   * What they emailed back into this app ticket (B06, D439), oldest first — their own words: body
   * text only, never an address, a message id or the ledger's facts. Only an answer from the address
   * the ticket's reply went to (`inboundSenders`: `same`), and never an automated one (an
   * out-of-office, a bounce): a token carried by someone else adds to a thread, it never puts a
   * stranger's words in this person's bundle. `receivedAt` is when the email arrived (the ledger's
   * accept), which filing can trail by hours; an answer written before that was recorded gives when
   * it was filed. The images it brought and kept (B06-6) are listed by name, type and size in bytes,
   * as text facts read from the message row the export already read — never a file, a storage id or
   * an image's row id: the bundle is text, and the person sent the image, so they hold it already. An
   * image whose file said when it was taken carries that too (`takenAt`, as ISO 8601 text: the
   * camera's clock, with its offset when known — the file's claim, as stored). An attachment listed
   * as not kept is not exported. (An app ticket's opening is its own words, typed in the app, so it
   * never carries an image.)
   */
  answers: {
    body: string;
    receivedAt: number;
    images: { name: string; type: string; bytes: number; takenAt?: string }[];
  }[];
};

/**
 * The person's own answers on an app ticket, in thread order: see {@link ExportedTicket}. `messages`
 * is the ticket's oldest (`exportMessagesOf`), cut or not, so it holds every reply each answer in it
 * is read against and reads no history (`inboundSenders`).
 */
function answersOf(
  ticket: Doc<'supportTickets'>,
  messages: readonly Doc<'supportMessages'>[],
): ExportedTicket['answers'] {
  const senders = inboundSenders(ticket, messages);
  return threadOrder(messages).flatMap((m) =>
    m.kind === 'inbound' && m.automated === undefined && senders.get(m._id) === 'same'
      ? [
          {
            body: m.body,
            receivedAt: m.receivedAt ?? m.createdAt,
            images: (m.images ?? []).map((i) => ({
              name: i.name,
              type: IMAGE_CONTENT_TYPES[i.type],
              bytes: i.bytes,
              ...(i.takenAt !== undefined ? { takenAt: takenAtIso(i.takenAt) } : {}),
            })),
          },
        ]
      : [],
  );
}

/**
 * **What a person's data export carries of support** (B01-5f; D439): every ticket they filed (their
 * own words, D33's "everything about you") and, on each, the replies **sent** to them — correspondence
 * they already hold, so theirs to keep — and the answers they emailed back into it (B06); never a
 * staff note (staff-only, D284), never a reply that didn't go (canceled, failed or still settling:
 * nothing they were told), never who on staff wrote one (the console's, as a request's decider is).
 * **Never an emailed ticket**, even one sent from their own address: a sender line is no proof of who
 * sent it (D430), so those are read by Clerk subject only, which an emailed ticket never has. Read
 * newest first within {@link EXPORT_SUPPORT_BUDGET}; past any bound, `capped` says so — the bundle's
 * no-silent-caps rule.
 */
export async function exportTicketsOf(
  ctx: QueryCtx,
  clerkUserId: string,
): Promise<{ tickets: ExportedTicket[]; capped: boolean }> {
  const budget = new ReadBudget(EXPORT_SUPPORT_BUDGET);
  // Through a concrete Clerk subject, so only app tickets (an emailed ticket has none, D430, and is
  // not in a person's export, D439) — each reserved at a ticket's worst, settled at what it weighs.
  const asked = Math.min(EXPORT_TICKETS + 1, budget.rows('supportTicket'));
  const rows = await budget.takeWeighed('supportTicket', asked, (n) =>
    ctx.db
      .query('supportTickets')
      .withIndex('by_clerk_user_created', (q) => q.eq('clerkUserId', clerkUserId))
      .order('desc')
      .take(n),
  );
  // Past the bound — or a budget that couldn't ask for one past it and came back full.
  let capped = rows.length > EXPORT_TICKETS || (asked <= EXPORT_TICKETS && rows.length === asked);
  let read = 0;
  const tickets: ExportedTicket[] = [];
  for (const t of rows.slice(0, EXPORT_TICKETS)) {
    const thread = await exportMessagesOf(ctx, budget, t._id, EXPORT_MESSAGES_READ - read);
    const kept = thread.messages;
    if (thread.capped) capped = true;
    read += kept.length;
    tickets.push({
      ticketId: t._id,
      category: t.category,
      body: t.body,
      status: t.status === 'resolved' ? 'resolved' : 'open',
      createdAt: t.createdAt,
      resolvedAt: t.resolvedAt ?? null,
      context: t.context ?? null,
      replyToEmail: t.replyToEmail ?? null,
      lakeCamId: t.lakeCamId ?? null,
      lakeCamWants: t.lakeCamWants ?? null,
      replies: kept.flatMap((m): ExportedTicket['replies'] =>
        m.kind !== 'reply'
          ? []
          : m.status === 'sent'
            ? [{ body: m.body, sentAt: m.sentAt ?? m.createdAt, delivery: 'sent' as const }]
            : m.status === 'failed' && m.failedWhy === 'outcomeUnknown'
              ? [{ body: m.body, sentAt: null, delivery: 'unknown' as const }]
              : [],
      ),
      answers: answersOf(t, kept),
    });
  }
  return { tickets, capped };
}

/** Where a ticket's export read stands: past this message, its ties on `createdAt` first or not. */
type ExportCursor = { createdAt: number; creationTime: number; ties: boolean };

/**
 * Up to `n` of a ticket's messages, oldest first, past `after` (`by_ticket_created`, whose last key is
 * `_creationTime`): the rest of its ties on `createdAt`, or those written later.
 */
function messagesPast(
  ctx: QueryCtx,
  ticketId: Id<'supportTickets'>,
  after: ExportCursor | null,
  n: number,
): Promise<Doc<'supportMessages'>[]> {
  return ctx.db
    .query('supportMessages')
    .withIndex('by_ticket_created', (q) => {
      const ticket = q.eq('ticketId', ticketId);
      if (after === null) return ticket;
      return after.ties
        ? ticket.eq('createdAt', after.createdAt).gt('_creationTime', after.creationTime)
        : ticket.gt('createdAt', after.createdAt);
    })
    .take(n);
}

/**
 * **One ticket's messages, as its filer's export reads them** (B06): oldest first, at most `limit`,
 * a page at a time. Each page asks for what the budget can hold at a message's worst — an emailed
 * one's 77 KiB — so no read can pass it, and is settled at what it really read
 * (`ReadBudget.takeWeighed`), so a ticket of short notes and replies pages on while real bytes
 * remain instead of stopping at the worst case's count. Each page asks one past its room, to learn
 * whether the ticket holds more; `capped` when it does, or when the room ran out before that was
 * known.
 */
export async function exportMessagesOf(
  ctx: QueryCtx,
  budget: ReadBudget,
  ticketId: Id<'supportTickets'>,
  limit: number,
): Promise<{ messages: Doc<'supportMessages'>[]; capped: boolean }> {
  const messages: Doc<'supportMessages'>[] = [];
  let after = null as ExportCursor | null;
  for (;;) {
    const room = Math.min(limit - messages.length, budget.rows('supportMessage') - 1);
    if (room <= 0) return { messages, capped: true };
    const past: ExportCursor | null = after;
    const page: Doc<'supportMessages'>[] = await budget.takeWeighed(
      'supportMessage',
      room + 1,
      (n) => messagesPast(ctx, ticketId, past, n),
    );
    const kept = page.slice(0, room);
    messages.push(...kept);
    const last = kept.at(-1);
    const next = page[room];
    if (last !== undefined && next !== undefined) {
      // More past this page: from its last message, through any ties it shares with the next.
      after = {
        createdAt: last.createdAt,
        creationTime: last._creationTime,
        ties: next.createdAt === last.createdAt,
      };
    } else if (past?.ties) {
      // Its ties are read: on to the messages written after them.
      after = { ...past, ties: false };
    } else {
      return { messages, capped: false };
    }
  }
}

/** The worst case of one message, for a caller sizing a read of them. */
export const MESSAGE_ROW_MAX = ROW_MAX.supportMessage;
