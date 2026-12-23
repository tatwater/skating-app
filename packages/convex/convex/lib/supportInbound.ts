/**
 * **Email in: accepting, filing and the watch** (B06-2, plan §3.3–§3.4, §5.2–§5.3, §6; D428, D430–D432).
 * The registered functions are `convex/supportInbound.ts`; this is what they run.
 *
 * - **Accept** (`acceptInbound`, from the webhook): one ledger row per email id — a row that exists
 *   is a retry, answered "already have it" with nothing scheduled — the sender parsed, our own
 *   domains refused, and every cap that needs no body applied, before anything is fetched. A pending
 *   row gets its fetch and its watch.
 * - **File** (`fileInbound`, from the fetch): the row re-read (still `pending`, or nothing happens),
 *   then the token, then the message chain, then a new ticket; an auto-reply or a bounce never opens
 *   one, and list mail is filed like anyone's (D432, amended 2026-12-23); the
 *   caps that depend on joining or opening are checked again, finally. A person's email to a full
 *   thread opens a new ticket rather than being lost (D440); automated mail to one is dropped.
 * - **The watch** (`watchInbound`): a scheduled action runs at most once, so a fetch that dies is
 *   tried again, three times about five minutes apart (each email's own jitter added), then dropped
 *   (`fetchFailed`) with one staff alert. A fetch the provider rate-limited is put off without
 *   spending a try (`deferFetch`), for up to six hours from the email's arrival.
 * - **A sender's order** (`holdForOlder`): a tokenless email waits, the same way and as long at
 *   most, while an older one from its sender is still pending, so an answer never files ahead of the
 *   email it answers — first for about thirty seconds, then five minutes at a time.
 *
 * **Nothing here scales with user data.** Each mutation writes at most one ticket and its opening
 * message or one message, one ledger row or patch, one audit row (the automatic reopen) and one Inbox
 * item change, and reads bounded pages: the sender's day (≤ 20 rows), the token's day and the
 * ticket's day (≤ 20 each), the day's tickets (≤ 150), the day's emails accepted for fetching (≤ 600
 * small rows, accept only), the sender's mail in the life of a pending row up to this email (≤ 21
 * rows, at the claim and again at filing), and ten message ids of the chain (≤ 3 rows each). So there is no large write to prove;
 * the real-backend proof drives these at their caps.
 *
 * **Logs carry outcomes and classes only** — never an address, a name, a subject or a word. An inbound
 * email writes no `moderationActions` row, except the automatic reopen's, which has no actor.
 */

import {
  cleanSubject,
  type DroppedAttachment,
  EMAIL_AUTH_RESULTS,
  headerSubject,
  holdWaitMs,
  INBOUND_ACCEPTED_PER_DAY,
  INBOUND_ATTACHMENTS_ONLY_BODY,
  INBOUND_DAY_MS,
  INBOUND_EMAILS_PER_SENDER_DAY,
  INBOUND_FETCH_ATTEMPTS,
  INBOUND_HOUR_MS,
  INBOUND_LEDGER_KEEP_DAYS,
  INBOUND_LIST_TICKETS_PER_DAY,
  INBOUND_NEW_TICKETS_PER_SENDER_HOUR,
  INBOUND_PENDING_MAX_MS,
  INBOUND_PER_TICKET_DAY,
  INBOUND_PER_TICKET_TOTAL,
  INBOUND_RATE_LIMIT_DEADLINE_MS,
  INBOUND_RATE_LIMIT_RESCHEDULES,
  INBOUND_RETRY_MS,
  INBOUND_TICKETS_PER_DAY,
  INBOUND_TOO_LARGE_BODY,
  type InboundClass,
  inboundBody,
  inboundClass,
  inboundJitterMs,
  isOwnDomain,
  isThreadToken,
  MAX_EMAIL_REFERENCES,
  mergeReferences,
  mintThreadToken,
  openingExcerpt,
  parseEmailAddress,
  parseReferences,
  rateLimitDeferral,
  SUPPORT_IMAGE_CAPS,
  type SupportInboundDropReason,
  sortAttachments,
  storedMessageId,
} from '@skating/core';
import type { StaffContent } from '@skating/email';
import { type Infer, v } from 'convex/values';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { meterReceivedEmail } from './apiMeter';
import { firstToday } from './dailyThrottle';
import { fileMember, ticketSource, touchTicketItem } from './inboxItems';
import type { ReceivedEmail } from './resendInbound';
import { notifyEmailArrived } from './supportAccountMatch';
import { noteNewSupportTicket, SUPPORT_LANE_PATH } from './supportDigest';
import { queueSupportImages } from './supportEmailImages';
import {
  EMAILED_TICKET_CATEGORY,
  inboundAcceptedSince,
  inboundByEmailId,
  inboundByMessageId,
  inboundFromBetween,
  inboundFromSince,
  inboundOfTicket,
  inboundWithOutcomeSince,
  inboundWithTokenSince,
  isClosedRecord,
  isErasing,
  ticketByThreadToken,
} from './supportLookups';
import { answerStamps, bounceStamp } from './supportWaiting';
import { reopenTicketImpl } from './supportWrites';
import { droppedAttachment, literals } from './validators';

// ── Accept ───────────────────────────────────────────────────────────────────────────────────────

/** What the webhook hands accept: metadata only — never a subject, never a word of the body. */
export const acceptArgs = {
  emailId: v.string(),
  /** The `from` value as the provider gave it. */
  from: v.string(),
  messageId: v.union(v.string(), v.null()),
  /** The well-formed reply token a recipient carried (`inboundRoute`), or `null`. */
  token: v.union(v.string(), v.null()),
  /** A recipient carried this deployment's token tag with no well-formed token in it. */
  strayTag: v.boolean(),
};
export type AcceptArgs = Infer<ReturnType<typeof v.object<typeof acceptArgs>>>;

export type AcceptOutcome =
  | { outcome: 'duplicate' }
  | { outcome: 'pending' }
  | { outcome: 'dropped'; dropWhy: SupportInboundDropReason };

/** The throttle keys of the two staff alerts: each at most once a New York day. */
export const GLOBAL_CAP_ALERT_KEY = 'supportInbound:globalCap';
export const FETCH_FAILED_ALERT_KEY = 'supportInbound:fetchFailed';

/**
 * **Accept one email, once.** The ledger row is the idempotency key's record, written before anything
 * is fetched, in the same transaction as its meter (so a retried webhook counts once). `now` is the
 * mutation's clock.
 */
export async function acceptInbound(ctx: MutationCtx, args: AcceptArgs): Promise<AcceptOutcome> {
  if ((await inboundByEmailId(ctx, args.emailId)) !== null) return { outcome: 'duplicate' };
  const now = Date.now();
  const sender = parseEmailAddress(args.from);
  const token = args.token !== null && isThreadToken(args.token) ? args.token : null;
  const messageId = storedMessageId(args.messageId);
  const support = process.env.SUPPORT_INBOUND_EMAIL?.trim() ?? '';

  let dropWhy: SupportInboundDropReason | null;
  if (sender === null) dropWhy = 'badSender';
  else if (isOwnDomain(sender.email, support)) dropWhy = 'ownDomain';
  else dropWhy = await capAtAccept(ctx, sender.email, token, now);

  const inboundId = await ctx.db.insert('supportInbound', {
    emailId: args.emailId,
    receivedAt: now,
    ...(sender !== null ? { fromEmail: sender.email } : {}),
    ...(messageId !== null ? { messageId } : {}),
    ...(token !== null ? { token } : {}),
    ...(token === null && args.strayTag ? { strayTag: true as const } : {}),
    ...(dropWhy !== null
      ? { outcome: 'dropped' as const, dropWhy }
      : { outcome: 'pending' as const, accepted: true as const }),
    attempts: 0,
  });
  // Counted once per email, by whichever inbox took it first (the group archive may have, B08-3a).
  await meterReceivedEmail(ctx, args.emailId, now, 'groupMail');
  if (dropWhy !== null) return { outcome: 'dropped', dropWhy };
  await ctx.scheduler.runAfter(0, internal.supportInbound.ingest, { inboundId, round: 1 });
  await ctx.scheduler.runAfter(watchAfter(args.emailId, 1), internal.supportInbound.watch, {
    inboundId,
    round: 1,
  });
  return { outcome: 'pending' };
}

/**
 * When the watch of `round` looks, from its fetch's scheduling: five minutes, plus this email's own
 * jitter for that round (`inboundJitterMs`, from its id), so a burst that failed together is tried
 * again spread over a minute rather than in one second.
 */
function watchAfter(emailId: string, round: number): number {
  return INBOUND_RETRY_MS + inboundJitterMs(emailId, `watch:${round}`);
}

/**
 * The caps that need no body, at accept — each on an exact count, never a guess about what a pending
 * email will become. Whether the email joins or opens a ticket is decided here from the token alone
 * (a token that finds a ticket with room, open or resolved, joins); `fileInbound` checks again where
 * the answer is final. A token whose ticket is full is taken as opening one: only a person's email
 * does (D440), and the headers that tell a person from a machine come with the fetch, so it meets the
 * opening caps now and an automated one is dropped at filing. The sender's day counts every row of
 * theirs, dropped ones too, so a sender past the cap stays past it while they keep sending.
 *
 * An email that would open a ticket is set aside here only on counts of **tickets already opened**
 * (the sender's hour, everyone's day) — a pending row is not counted, since most of a burst turns out
 * automated, empty or an answer, and counting it would set real mail aside on a guess. Filing
 * counts the opened tickets again, exactly.
 *
 * **Two bounds on work hold for every email, a token's too.** A token that finds a ticket is counted
 * on the ledger's rows carrying it in the last day, pending and settled alike
 * ({@link tokenDayFull}): `threadRoom` counts only filed rows (a pending one names no ticket yet), so
 * without it a burst carrying one good token from many senders would be fetched without limit and
 * refused only at filing. And accept's own bound ({@link acceptedDayFull}) counts every email taken
 * in for fetching: an answer by token is no new ticket, so it is never held to the cap on tickets
 * opened, but it is work like any other.
 */
async function capAtAccept(
  ctx: MutationCtx,
  fromEmail: string,
  token: string | null,
  now: number,
): Promise<SupportInboundDropReason | null> {
  const day = await inboundFromSince(
    ctx,
    fromEmail,
    now - INBOUND_DAY_MS,
    INBOUND_EMAILS_PER_SENDER_DAY,
  );
  if (day.length >= INBOUND_EMAILS_PER_SENDER_DAY) return 'senderCap';
  const joining = token !== null ? await ticketByThreadToken(ctx, token) : null;
  let opening = true;
  if (token !== null && joining !== null) {
    if (await tokenDayFull(ctx, token, now)) return 'threadFull';
    const room = await threadRoom(ctx, joining, now);
    if (room === 'day') return 'threadFull';
    opening = room !== null;
  }
  if (opening) {
    // Opening: the tickets this sender opened in the hour. The day's read holds all of the sender's
    // rows (fewer than the day's cap, or it stopped above), so the count is exact.
    const opened = day.filter(
      (r) => r.receivedAt >= now - INBOUND_HOUR_MS && r.outcome === 'ticket',
    ).length;
    if (opened >= INBOUND_NEW_TICKETS_PER_SENDER_HOUR) return 'senderCap';
    if (await ticketDayFull(ctx, now)) return 'globalCap';
  }
  return (await acceptedDayFull(ctx, now)) ? 'globalCap' : null;
}

/**
 * **One token's day, at accept**: every ledger row carrying the token received in the last day,
 * whatever became of it — still pending, filed, dropped at filing, or set aside at accept (by this
 * cap or any other, an unreadable sender's and our own domain's included: accept stores the token on
 * every row it writes) — at {@link INBOUND_PER_TICKET_DAY}. Unlike the sender's day it is not one
 * sender's rows, and unlike the ticket's day it is not only the filed ones. A refusal here leaves
 * nothing on the ticket: no message, no reopen, no change to its count. One bounded read: `eq` on the
 * token and a range (`take` of the cap).
 */
async function tokenDayFull(ctx: MutationCtx, token: string, now: number): Promise<boolean> {
  const rows = await inboundWithTokenSince(
    ctx,
    token,
    now - INBOUND_DAY_MS,
    INBOUND_PER_TICKET_DAY,
  );
  return rows.length >= INBOUND_PER_TICKET_DAY;
}

/**
 * A ticket's room for one more email: `day` once its day's cap is reached (the ledger's rows for it),
 * else `full` at its total (`inboundCount`), else `null`. The day's cap is an abuse bound and drops
 * whatever comes (`threadFull`); a full thread is a long conversation, so a person's next email opens
 * a new ticket and only automated mail is dropped (D440). The day is read first, so a ticket at both
 * drops.
 */
async function threadRoom(
  ctx: MutationCtx,
  ticket: Doc<'supportTickets'>,
  now: number,
): Promise<'day' | 'full' | null> {
  const today = await inboundOfTicket(ctx, ticket._id, {
    since: now - INBOUND_DAY_MS,
    limit: INBOUND_PER_TICKET_DAY,
  });
  if (today.length >= INBOUND_PER_TICKET_DAY) return 'day';
  return (ticket.inboundCount ?? 0) >= INBOUND_PER_TICKET_TOTAL ? 'full' : null;
}

/**
 * **Accept's own bound on work, everyone together**: {@link INBOUND_ACCEPTED_PER_DAY} emails accepted
 * for fetching in the last day, pending and settled alike (`accepted` on the row; mail set aside at
 * accept stores no such mark, and mail not addressed to support no row at all), whatever they carry.
 * It is the bound that stops a burst from causing unbounded fetches: the cap on tickets
 * ({@link ticketDayFull}) counts only what was opened, which a burst of automatic or empty mail, or of
 * answers, never is. Reached, the email is set aside (`globalCap`) and staff are told, once a day.
 * One bounded read, an `eq` and a range (`take` of the bound).
 */
async function acceptedDayFull(ctx: MutationCtx, now: number): Promise<boolean> {
  const since = now - INBOUND_DAY_MS;
  const accepted = await inboundAcceptedSince(ctx, since, INBOUND_ACCEPTED_PER_DAY);
  if (accepted.length < INBOUND_ACCEPTED_PER_DAY) return false;
  await alertCapped(ctx);
  return true;
}

/**
 * The day's cap on emailed tickets, everyone together: the ledger's `ticket` rows in the last day,
 * exactly. Reached, staff are told (at most once a New York day).
 */
async function ticketDayFull(ctx: MutationCtx, now: number): Promise<boolean> {
  const since = now - INBOUND_DAY_MS;
  const tickets = await inboundWithOutcomeSince(ctx, 'ticket', since, INBOUND_TICKETS_PER_DAY);
  if (tickets.length < INBOUND_TICKETS_PER_DAY) return false;
  await alertCapped(ctx);
  return true;
}

/**
 * Whether list mail has opened its share of the day's tickets ({@link INBOUND_LIST_TICKETS_PER_DAY}).
 * Asked only when the day has room for everyone ({@link ticketDayFull}), so the read holds every
 * ticket of the day and the count is exact. Staff aren't emailed about it: the ledger row says `bulk`, and the provider keeps
 * the email.
 */
async function listDayFull(ctx: MutationCtx, now: number): Promise<boolean> {
  const since = now - INBOUND_DAY_MS;
  const tickets = await inboundWithOutcomeSince(ctx, 'ticket', since, INBOUND_TICKETS_PER_DAY);
  return tickets.filter((r) => r.listMail === true).length >= INBOUND_LIST_TICKETS_PER_DAY;
}

/** Every staff member told that new email is being set aside: the first time in a New York day. */
async function alertCapped(ctx: MutationCtx): Promise<void> {
  if (!(await firstToday(ctx, GLOBAL_CAP_ALERT_KEY))) return;
  await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
    kind: 'inboundCapped',
    hud: GLOBAL_CAP_ALERT,
  });
}

/**
 * The staff email when new email is being set aside: the day's tickets reached their cap, or accept's
 * bound on work was. One text for both, sent at most once a day whichever trips first, so it names no
 * count, and no sender, and promises only what both keep: an answer to a ticket's own reply address
 * isn't held to the cap on tickets, but accept's bound sets aside everything, answers too; a reply
 * that came some other way (matched by its chain, which accept can't see) or one to a full thread
 * would open a ticket, so it is set aside with the rest.
 */
export const GLOBAL_CAP_ALERT: StaffContent = {
  subject: 'Support is setting new emails aside',
  channel: 'SUPPORT · EMAIL IN',
  meta: ['ONCE A DAY'],
  title: 'Support is setting new emails aside',
  blocks: [
    {
      kind: 'lede',
      text: 'So much email has reached support in the last day that new emails are being set aside for now. New ones start coming in again once the day’s count drops.',
    },
    {
      kind: 'facts',
      rows: [
        {
          label: 'Answers',
          value:
            'Answers sent to a ticket’s own reply address keep coming in, unless far more mail than usual has arrived.',
        },
        {
          label: 'Set aside',
          value:
            'A reply sent some other way, or to a conversation that’s already full, may be set aside with the rest.',
        },
        { label: 'Kept', value: `With the mail provider for ${INBOUND_LEDGER_KEEP_DAYS} days` },
      ],
    },
  ],
  button: { label: 'Open support', path: SUPPORT_LANE_PATH },
};

/**
 * The staff email when an email couldn't be brought in. It names no sender, and no number of tries:
 * an email is given up after its three, after six hours of rate limits, or at once when the
 * deployment has no inbound key, and the words are true of each.
 */
export function fetchFailedAlert(emailId: string): StaffContent {
  return {
    subject: 'An email to support couldn’t be brought in',
    channel: 'SUPPORT · EMAIL IN',
    meta: ['ONCE A DAY'],
    title: 'An email to support couldn’t be brought in',
    blocks: [
      {
        kind: 'lede',
        text: 'An email sent to the support address couldn’t be fetched, so it isn’t in the Inbox.',
      },
      {
        kind: 'facts',
        rows: [
          {
            label: 'Where it is',
            value: 'In Resend, under Emails › Receiving. Search for the ID below to read it.',
          },
          { label: 'Email ID', value: emailId, mono: true },
          { label: 'Kept', value: `With the mail provider for ${INBOUND_LEDGER_KEEP_DAYS} days` },
          { label: 'More today', value: 'If more fail today, this is the only email about them' },
        ],
      },
    ],
    button: { label: 'Open support', path: SUPPORT_LANE_PATH },
  };
}

// ── The fetch's claim, its watch, and giving up ──────────────────────────────────────────────────
//
// **One chain of fetches per email.** Accept schedules the first fetch with its watch; each watch
// that finds the row still `pending` schedules the next fetch with the next watch, `round` 1 to
// {@link INBOUND_FETCH_ATTEMPTS}. A fetch the provider answered "too many requests" is put off
// (`deferFetch`): the try is given back, and the same round's fetch and watch are scheduled again
// later — as a new **generation** (`fetchGen` on the row, `gen` on every job). Every job checks its
// generation against the row first, so the jobs the put-off replaced find themselves stale and do
// nothing: a fetch and a watch running side by side, or the same failure reported twice, can never
// fork the chain in two. A mutation retried after a conflict re-runs whole, its schedules with it,
// so only the run that commits schedules anything.

/** A job's generation against the row's: absent on both (every job before a put-off) is `0`. */
const genOf = (row: Doc<'supportInbound'>) => row.fetchGen ?? 0;

/** The same round's fetch and its watch, as generation `gen`, `wait` from now. */
async function scheduleRound(
  ctx: MutationCtx,
  row: Doc<'supportInbound'>,
  round: number,
  gen: number,
  wait: number,
): Promise<void> {
  await ctx.scheduler.runAfter(wait, internal.supportInbound.ingest, {
    inboundId: row._id,
    round,
    gen,
  });
  await ctx.scheduler.runAfter(
    wait + watchAfter(row.emailId, round),
    internal.supportInbound.watch,
    { inboundId: row._id, round, gen },
  );
}

/**
 * A fetch about to run: the row still `pending` and on this fetch's generation, its try counted.
 * `null` when it is not (filed, dropped, gone, or put off since): nothing to fetch. `held` when an
 * older email from its sender is still coming in ({@link holdForOlder}): put off, no try spent,
 * nothing fetched.
 */
export async function claimFetch(
  ctx: MutationCtx,
  inboundId: Id<'supportInbound'>,
  gen = 0,
  round = 1,
): Promise<{ emailId: string; fromEmail: string } | 'held' | null> {
  const row = await ctx.db.get(inboundId);
  if (row === null || row.outcome !== 'pending' || row.fromEmail === undefined) return null;
  if (genOf(row) !== gen) return null;
  if (await holdForOlder(ctx, row, row.fromEmail, round, { spent: false })) return 'held';
  await ctx.db.patch(inboundId, { attempts: row.attempts + 1 });
  return { emailId: row.emailId, fromEmail: row.fromEmail };
}

// ── A sender's mail, in arrival order ────────────────────────────────────────────────────────────
//
// **A sender's tokenless mail files in the order it arrived.** The chain match reads a parent by its
// id **and its sender** (`ticketByChain`), so a parent is always an older row from the same sender;
// filed first, an answer whose parent is still pending (put off by a rate limit, or merely being
// fetched) would find no ticket on it and open a second one for the same conversation. So an email
// with no token and no stray tag — the only mail the chain is tried for — is not filed while an older
// row from its sender is still `pending`. It is put off as a rate limit puts it off: no try spent, a
// new generation, looked at again later, before anything is fetched. Checked twice, at the fetch's
// claim (so no fetch is spent on a wait) and in the filing's own transaction. Any older pending email
// from the sender holds it, whether or not it is the one this answers: a hold is made before the
// fetch, so it can't see the headers that would say.
//
// - **Older** is a strict total order ({@link arrivedBefore}): arrival, then creation, then id. A
//   row waits only on rows before it, so no two can wait on each other, and the oldest pending one
//   is never held.
// - **How long**: the first hold looks again after about thirty seconds (core's `holdWaitMs`), since
//   the older email is most often just being fetched; every later one after the usual watch, five
//   minutes and the email's jitter. The holds are counted on the row (`holds`); a rate-limit put-off
//   never moves the count.
// - **The wait ends** at the held email's next look after the older row settles, whatever its
//   outcome (filed, set aside, dropped, given up) — and **is bounded** regardless: never past
//   {@link INBOUND_RATE_LIMIT_DEADLINE_MS} from the email's own arrival, at which point it is fetched
//   and filed as if nothing were pending. That is the same clock as its rate-limit grace: held to its
//   deadline behind an email in a long run of rate limits, it has only its three ordinary tries left.
// - **A stuck row is never waited on**: an older row past its own longest life
//   ({@link INBOUND_PENDING_MAX_MS} from its arrival) has lost its jobs, and nothing but the purge
//   settles it, so it holds nothing.
// - **Mail carrying a token never waits**: the token finds its ticket whatever was filed first.
// - **One bounded read**: the sender's rows from that longest life before now through this one's
//   arrival, in the index's own order (arrival, then creation), at most
//   {@link INBOUND_EMAILS_PER_SENDER_DAY} + 1. Accept admitted this row only while fewer than that
//   cap of the sender's rows lay in the day before it, every older row was in the ledger by then, and
//   the window lies inside that day, so the read holds them all.
// - **What a wait costs**: each hold is one claim (that read, a patch, two jobs) and no fetch, at
//   most once every five minutes until the deadline, and one short first hold: one more hold per
//   email at most than five-minute holds alone would make.

type Ordered = Pick<Doc<'supportInbound'>, '_id' | '_creationTime' | 'receivedAt'>;

/** Whether `a` arrived before `b`: arrival time, then creation, then id — never both ways. */
export function arrivedBefore(a: Ordered, b: Ordered): boolean {
  if (a.receivedAt !== b.receivedAt) return a.receivedAt < b.receivedAt;
  if (a._creationTime !== b._creationTime) return a._creationTime < b._creationTime;
  return a._id < b._id;
}

/** Whether an email takes its turn behind its sender's older mail: no token and no stray tag. */
function waitsItsTurn(row: Doc<'supportInbound'>): boolean {
  return row.token === undefined && row.strayTag !== true;
}

/**
 * Whether an older email from the same sender is still `pending` and still alive (the one bounded
 * read above): one received at or after `now` less {@link INBOUND_PENDING_MAX_MS}. One received
 * before that is past its longest life, stuck, and is not waited on.
 */
async function olderPending(
  ctx: MutationCtx,
  row: Doc<'supportInbound'>,
  fromEmail: string,
  now: number,
): Promise<boolean> {
  const mine = await inboundFromBetween(
    ctx,
    fromEmail,
    now - INBOUND_PENDING_MAX_MS,
    row.receivedAt,
    INBOUND_EMAILS_PER_SENDER_DAY + 1,
  );
  return mine.some((r) => r.outcome === 'pending' && arrivedBefore(r, row));
}

/**
 * **Hold an email for an older one from its sender**, when it waits its turn, its deadline hasn't
 * come and an older row is pending: the row moves to the next generation, its holds are counted,
 * and the same round's fetch and watch are scheduled for its next look (`holdWaitMs`: about thirty
 * seconds the first time, the usual watch after; never past the deadline), so the jobs it replaces
 * find themselves stale. `fromEmail` is the row's own sender,
 * which both callers have already found present. `spent` when the claim already counted this try
 * (at filing): it is given back. `true` when held.
 */
async function holdForOlder(
  ctx: MutationCtx,
  row: Doc<'supportInbound'>,
  fromEmail: string,
  round: number,
  opts: { spent: boolean },
): Promise<boolean> {
  if (!waitsItsTurn(row)) return false;
  const now = Date.now();
  const deadline = row.receivedAt + INBOUND_RATE_LIMIT_DEADLINE_MS;
  if (now >= deadline) return false;
  if (!(await olderPending(ctx, row, fromEmail, now))) return false;
  const gen = genOf(row) + 1;
  const holds = row.holds ?? 0;
  const wait = Math.min(holdWaitMs(row.emailId, holds), deadline - now);
  await ctx.db.patch(row._id, {
    fetchGen: gen,
    holds: holds + 1,
    ...(opts.spent ? { attempts: Math.max(0, row.attempts - 1) } : {}),
  });
  await scheduleRound(ctx, row, round, gen, wait);
  return true;
}

/**
 * **The watch** (`round` 1, 2, …): a row still `pending`, on this watch's generation, this long after
 * its fetch was scheduled had no fetch that filed it. Before round {@link INBOUND_FETCH_ATTEMPTS} the
 * fetch is scheduled again with the next watch (each a little later than five minutes, by the
 * email's own jitter); at it, the email is dropped. One point read, never a sweep.
 */
export async function watchInbound(
  ctx: MutationCtx,
  inboundId: Id<'supportInbound'>,
  round: number,
  gen = 0,
): Promise<'done' | 'retried' | 'dropped'> {
  const row = await ctx.db.get(inboundId);
  if (row === null || row.outcome !== 'pending' || genOf(row) !== gen) return 'done';
  if (round < INBOUND_FETCH_ATTEMPTS) {
    const next = round + 1;
    await ctx.scheduler.runAfter(0, internal.supportInbound.ingest, {
      inboundId,
      round: next,
      ...(gen !== 0 ? { gen } : {}),
    });
    await ctx.scheduler.runAfter(watchAfter(row.emailId, next), internal.supportInbound.watch, {
      inboundId,
      round: next,
      ...(gen !== 0 ? { gen } : {}),
    });
    return 'retried';
  }
  await dropFetchFailed(ctx, row);
  return 'dropped';
}

/**
 * **A fetch the provider rate-limited** (after `fetchReceivedEmail` waited it out a couple of times):
 * put off, without spending a try, until the provider's wait or the backoff (`rateLimitWaitMs`) plus
 * the email's jitter. The try `claimFetch` counted is given back, the row moves to the next
 * generation, and the same round's fetch and watch are scheduled for then; the jobs it replaces
 * find themselves stale.
 *
 * Bounded twice: past {@link INBOUND_RATE_LIMIT_DEADLINE_MS} from the email's arrival, or after
 * {@link INBOUND_RATE_LIMIT_RESCHEDULES} put-offs, a rate-limited answer is an ordinary failed try —
 * nothing is given back or scheduled, and the round's own watch carries on to the usual give-up (one
 * drop, at most one staff email a day). A stale report (another generation, or a row no longer
 * pending) changes nothing.
 */
export async function deferFetch(
  ctx: MutationCtx,
  args: {
    inboundId: Id<'supportInbound'>;
    round: number;
    gen: number;
    retryAfterMs: number | null;
  },
): Promise<'deferred' | 'spent' | 'stale'> {
  const row = await ctx.db.get(args.inboundId);
  if (row === null || row.outcome !== 'pending' || genOf(row) !== args.gen) return 'stale';
  const deferrals = row.deferrals ?? 0;
  const wait = rateLimitDeferral({
    emailId: row.emailId,
    receivedAt: row.receivedAt,
    deferrals,
    retryAfterMs: args.retryAfterMs,
    now: Date.now(),
  });
  if (wait === null) return 'spent';
  const gen = args.gen + 1;
  await ctx.db.patch(row._id, {
    attempts: Math.max(0, row.attempts - 1),
    deferrals: deferrals + 1,
    fetchGen: gen,
  });
  await scheduleRound(ctx, row, args.round, gen, wait);
  return 'deferred';
}

/** A pending row given up on: `fetchFailed`, and staff told at most once a New York day. */
export async function dropFetchFailed(ctx: MutationCtx, row: Doc<'supportInbound'>): Promise<void> {
  if (row.outcome !== 'pending') return;
  await ctx.db.patch(row._id, { outcome: 'dropped', dropWhy: 'fetchFailed' });
  console.warn('support inbound: dropped (fetchFailed)');
  if (await firstToday(ctx, FETCH_FAILED_ALERT_KEY)) {
    await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
      kind: 'inboundFailed',
      hud: fetchFailedAlert(row.emailId),
    });
  }
}

// ── What the fetch brings to filing ─────────────────────────────────────────────────────────────

/** The classifier's answers, for the filing's validator. */
const INBOUND_CLASSES = [
  'person',
  'bounce',
  'autoReply',
  'bulk',
  'bulkAuto',
] as const satisfies readonly InboundClass[];

/** A fetched email as filing takes it: text, never HTML; every field already capped. */
export const fetchedEmail = v.object({
  kind: v.literal('email'),
  body: v.string(),
  bodyCut: v.boolean(),
  fromName: v.union(v.string(), v.null()),
  subject: v.union(v.string(), v.null()),
  emailAuth: literals(EMAIL_AUTH_RESULTS),
  class: literals(INBOUND_CLASSES),
  /** `In-Reply-To`'s ids and `References`' ids (each at most ten, stored form), in header order. */
  inReplyTo: v.array(v.string()),
  references: v.array(v.string()),
  messageId: v.union(v.string(), v.null()),
  attachments: v.array(droppedAttachment),
  /**
   * B06-6: the attachments that may be images we keep (core's `sortAttachments`: at most five, the
   * provider's id with each), to be fetched one at a time once the message is filed. Optional so a
   * fetch in flight at the deploy still files.
   */
  images: v.optional(
    v.array(
      v.object({
        attachmentId: v.string(),
        filename: v.string(),
        contentType: v.string(),
        size: v.number(),
      }),
    ),
  ),
});
export type FetchedEmail = Infer<typeof fetchedEmail>;
/** An answer too large to read: filed from the ledger's metadata, with a line saying so. */
export const fetchedArg = v.union(fetchedEmail, v.object({ kind: v.literal('tooLarge') }));
export type Fetched = Infer<typeof fetchedArg>;

/** A header's value as one string: a repeated header's values joined with a space; `null` if none. */
function headerOf(headers: ReceivedEmail['headers'], name: string): string | null {
  const value = headers[name];
  if (value === undefined) return null;
  return Array.isArray(value) ? value.join(' ') : value;
}

/** A header's first value; `null` if none. */
function firstHeader(headers: ReceivedEmail['headers'], name: string): string | null {
  const value = headers[name];
  if (value === undefined) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

/** The ids of a threading header, in the form they are stored; longer ones are left out. */
function storedIds(raw: string | null): string[] {
  return parseReferences(raw ?? undefined).filter((id) => storedMessageId(id) === id);
}

/**
 * The sender's display name: from the `From` header first, then the top-level `from` — the first of
 * them whose address is the ledger's own sender and that carries a name (`parseEmailAddress` decodes,
 * cleans and caps it). Resend's top-level `from` is the bare address ("For received events, this is
 * the bare email address only"), and the name is in `headers.from`; the top-level value is still read
 * second, in case it ever carries one.
 */
function senderName(email: ReceivedEmail, fromEmail: string): string | null {
  for (const raw of [firstHeader(email.headers, 'from'), email.from]) {
    if (raw === null) continue;
    const parsed = parseEmailAddress(raw);
    if (parsed !== null && parsed.email === fromEmail && parsed.name !== null) return parsed.name;
  }
  return null;
}

/**
 * **A fetched email, reduced to what filing stores** (pure): the body as text (plain text wins; else
 * HTML turned to text; HTML itself goes no further), its class, the sender's display name only when
 * the `From` that names it is the ledger's own sender ({@link senderName}), the subject cleaned, the
 * threading ids, its own id, the attachments not kept, and the ones that may be images we keep.
 */
export function fetchedFrom(email: ReceivedEmail, fromEmail: string): FetchedEmail {
  const { body, cut } = inboundBody({ text: email.text, html: email.html });
  const from = email.from ?? firstHeader(email.headers, 'from') ?? fromEmail;
  // The email's own `subject` is text already; the header it falls back to may hold encoded words.
  const header = firstHeader(email.headers, 'subject');
  const subject = email.subject != null ? cleanSubject(email.subject) : headerSubject(header ?? '');
  const sorted = sortAttachments(email.attachments, SUPPORT_IMAGE_CAPS);
  return {
    kind: 'email',
    body,
    bodyCut: cut,
    fromName: senderName(email, fromEmail),
    subject: subject === '' ? null : subject,
    emailAuth: email.dmarc,
    // The classifier reads a repeated header's every value at run time; its type names one string.
    class: inboundClass(email.headers as Readonly<Record<string, string | undefined>>, from),
    inReplyTo: storedIds(headerOf(email.headers, 'in-reply-to')),
    references: storedIds(headerOf(email.headers, 'references')),
    messageId: storedMessageId(email.messageId ?? firstHeader(email.headers, 'message-id')),
    attachments: sorted.dropped,
    images: sorted.candidates,
  };
}

// ── File ─────────────────────────────────────────────────────────────────────────────────────────

export type FileOutcome =
  | { outcome: 'skipped' }
  | { outcome: 'held' }
  | { outcome: 'ticket'; ticketId: Id<'supportTickets'> }
  | { outcome: 'threaded'; ticketId: Id<'supportTickets'>; reopened: boolean }
  | { outcome: 'dropped'; dropWhy: SupportInboundDropReason };

/** How many ledger rows one chain id reads: an id seen twice (a resend) still finds its ticket. */
const CHAIN_ROWS_PER_ID = 3;

/**
 * The ticket an answer's chain names: the first of its ids (`In-Reply-To` first, then `References`
 * newest first, ten at most) whose ledger row **from this same sender** points at a ticket that is
 * theirs. An app ticket stores no address, so it is never matched by chain.
 *
 * What that holds, exactly: a message id is not a secret, so the lookup is by id and sender
 * together — an honest stranger replying to an email they were copied on opens their own ticket,
 * and rows from other senders reusing the id can't crowd the real one out. It does not stop a
 * stranger who also forges the `From` line. That is stopped only when the sender's domain makes the
 * email's DMARC check fail (the caller skips the chain then); with `unknown` — a domain publishing
 * no DMARC record — the forged email joins the person's ticket, adds its words and can reopen it,
 * and reads nothing. The token is the secret path; the chain is a convenience for the person who
 * answers their own email.
 */
async function ticketByChain(
  ctx: MutationCtx,
  fromEmail: string,
  email: FetchedEmail,
): Promise<Doc<'supportTickets'> | null> {
  const ids = [...new Set([...email.inReplyTo, ...[...email.references].reverse()])].slice(
    0,
    MAX_EMAIL_REFERENCES,
  );
  for (const id of ids) {
    for (const hit of await inboundByMessageId(ctx, id, fromEmail, CHAIN_ROWS_PER_ID)) {
      if (hit.ticketId === undefined) continue;
      const ticket = await ctx.db.get(hit.ticketId);
      // A ticket being erased is read as one already gone (`isErasing`), and so is a closed record
      // (`isClosedRecord`, D458): the chain finds nothing.
      if (
        ticket !== null &&
        !isErasing(ticket) &&
        !isClosedRecord(ticket) &&
        ticket.fromEmail !== undefined &&
        ticket.fromEmail === fromEmail
      ) {
        return ticket;
      }
    }
  }
  return null;
}

/**
 * The ledger row settled: its outcome, and its `messageId` from the fetched email's own when the
 * webhook carried none — so a later answer's chain can still find it (`storedMessageId`'s cap, as
 * everywhere).
 */
async function settle(
  ctx: MutationCtx,
  row: Doc<'supportInbound'>,
  email: FetchedEmail | null,
  patch:
    | { outcome: 'dropped'; dropWhy: SupportInboundDropReason }
    | { outcome: 'ticket' | 'threaded'; ticketId: Id<'supportTickets'>; listMail?: true },
): Promise<void> {
  const own = row.messageId === undefined ? storedMessageId(email?.messageId) : null;
  await ctx.db.patch(row._id, { ...patch, ...(own !== null ? { messageId: own } : {}) });
}

/** The row dropped with its reason. */
async function drop(
  ctx: MutationCtx,
  row: Doc<'supportInbound'>,
  email: FetchedEmail | null,
  dropWhy: SupportInboundDropReason,
): Promise<FileOutcome> {
  await settle(ctx, row, email, { outcome: 'dropped', dropWhy });
  return { outcome: 'dropped', dropWhy };
}

/**
 * **File one fetched email** — first hit wins: its token's ticket, else (with no token or tag, and a
 * sender check that didn't fail) the ticket its chain names, else a new ticket. An auto-reply or a bounce
 * never opens a ticket: it is dropped unless it found one; with one, a bounce joins and reopens a
 * resolved ticket, an auto-reply joins and reopens nothing. **List mail joins or opens a ticket as a
 * person's does**, so staff see it, except that list mail a machine sent joins as an auto-reply, and
 * that only so many a day open one (`bulk` past it). A person's answer to a resolved ticket reopens it.
 * A ticket past its day's cap drops the email (`threadFull`); a full one sends a person's email to a new
 * ticket of its own, with a fresh token and not marked stray, and drops automated mail (`threadFull`;
 * D440). An email with no words and no attachments is dropped (`empty`).
 *
 * Before any of it, the sender's older mail is checked again in this transaction (`round` is the
 * fetch's): with one still pending the email settles nothing and is put off, its try given back
 * (`held`; {@link holdForOlder}). The claim's check already held it, and an older row only ever
 * settles, so this one is a guard: whatever comes to write the ledger, a tokenless email never
 * files ahead of its sender's older pending mail.
 */
export async function fileInbound(
  ctx: MutationCtx,
  inboundId: Id<'supportInbound'>,
  fetched: Fetched,
  round = 1,
): Promise<FileOutcome> {
  const row = await ctx.db.get(inboundId);
  if (row === null || row.outcome !== 'pending' || row.fromEmail === undefined) {
    return { outcome: 'skipped' };
  }
  const fromEmail = row.fromEmail;
  if (await holdForOlder(ctx, row, fromEmail, round, { spent: true })) return { outcome: 'held' };
  const now = Date.now();
  const email = fetched.kind === 'email' ? fetched : null;

  let ticket: Doc<'supportTickets'> | null = null;
  let via: 'token' | 'chain' | null = null;
  if (row.token !== undefined) {
    ticket = await ticketByThreadToken(ctx, row.token);
    if (ticket !== null) via = 'token';
  } else if (row.strayTag !== true && email !== null && email.emailAuth !== 'fail') {
    // The chain trusts the `From` line, which anyone copied on the first email could forge along
    // with its `Message-ID`. It is tried only when the sender check didn't fail: a forged `From` is
    // stopped here only when the sender's domain makes DMARC fail it, and that email opens a ticket
    // of its own, marked for staff. With `unknown` (a domain with no DMARC record, or a check the
    // provider couldn't make) a forged email joins, adds words, can reopen the ticket, and reads
    // nothing; its message records its check for staff. A token joins whatever the check said: the
    // token is the secret.
    ticket = await ticketByChain(ctx, fromEmail, email);
    if (ticket !== null) via = 'chain';
  }

  const cls = filedAs(email?.class ?? 'person');
  if ((email?.class === 'autoReply' || cls === 'bounce') && ticket === null) {
    return drop(ctx, row, email, 'automated');
  }

  // An auto-reply's or a bounce's images are never kept (B06-6): each is listed with the others,
  // saying why. The listing already held a slot for each, so it stays at ten in all.
  const candidates = email?.images ?? [];
  const images = cls === 'person' ? candidates : [];
  const attachments = [
    ...(email?.attachments ?? []),
    ...(cls === 'person' ? [] : candidates.map(automatedListing)),
  ];
  let body: string;
  let bodyCut = false;
  if (email === null) body = INBOUND_TOO_LARGE_BODY;
  else if (email.body !== '') {
    body = email.body;
    bodyCut = email.bodyCut;
  } else if (attachments.length > 0 || images.length > 0) body = INBOUND_ATTACHMENTS_ONLY_BODY;
  else return drop(ctx, row, email, 'empty');

  const message = {
    kind: 'inbound' as const,
    body,
    createdAt: now,
    // When it arrived (the ledger's accept), which filing can trail by hours: what its sender is read
    // against (`inboundSenders`). Thread order and display stay by `createdAt`.
    receivedAt: row.receivedAt,
    fromEmail,
    // Every emailed message records its sender check, the opening one included (`unknown` for an
    // answer too large to read, whose check came with the body), so staff see a failed one per message.
    emailAuth: email?.emailAuth ?? ('unknown' as const),
    ...(email?.messageId != null ? { emailMessageId: email.messageId } : {}),
    ...(bodyCut ? { bodyCut: true as const } : {}),
    ...(attachments.length > 0 ? { attachmentsDropped: attachments } : {}),
    ...(images.length > 0 ? { imagesPending: images.length } : {}),
  };
  // The ids a reply's `References` is built from: this email's chain, its parent, then itself —
  // newest last, each once (`mergeReferences` moves a repeat to the end and keeps the newest ten).
  const chain = email !== null ? [...email.references, ...email.inReplyTo, email.messageId] : [];

  if (ticket !== null && via !== null) {
    const room = await threadRoom(ctx, ticket, now);
    if (room === null)
      return joinTicket(ctx, { row, email, ticket, via, cls, message, chain, now, images });
    if (room === 'day' || cls !== 'person') return drop(ctx, row, email, 'threadFull');
    // A full thread (D440): the person's email is never silently lost. It opens a ticket of its own,
    // under the opening caps, and is not stray: its token was good.
    return openTicket(ctx, { row, email, message, chain, now, stray: false, images });
  }
  const stray = row.token !== undefined || row.strayTag === true;
  return openTicket(ctx, { row, email, message, chain, now, stray, images });
}

/**
 * How a class is filed. A list's marker says how an email was sent, not who wrote it, so list mail
 * is a person's (an answer to us can carry one), and an auto-reply only when a machine sent it.
 */
function filedAs(cls: InboundClass): 'person' | 'bounce' | 'autoReply' {
  if (cls === 'bulk') return 'person';
  if (cls === 'bulkAuto') return 'autoReply';
  return cls;
}

type InboundMessage = {
  kind: 'inbound';
  body: string;
  createdAt: number;
  receivedAt: number;
  fromEmail: string;
  emailAuth: FetchedEmail['emailAuth'];
  emailMessageId?: string;
  bodyCut?: true;
  attachmentsDropped?: DroppedAttachment[];
  imagesPending?: number;
};

/** The image candidates a filed message queues (`queueSupportImages`). */
type Candidates = NonNullable<FetchedEmail['images']>;

/** An automated email's image candidate, listed as not kept: automatic replies keep no images. */
function automatedListing(c: Candidates[number]): DroppedAttachment {
  return { filename: c.filename, contentType: c.contentType, size: c.size, why: 'automated' };
}

/**
 * An answer joins its ticket, which has room (`threadRoom`): one message, the ticket's count and
 * chain, the reopen when owed.
 */
async function joinTicket(
  ctx: MutationCtx,
  f: {
    row: Doc<'supportInbound'>;
    email: FetchedEmail | null;
    ticket: Doc<'supportTickets'>;
    via: 'token' | 'chain';
    cls: ReturnType<typeof filedAs>;
    message: InboundMessage;
    chain: (string | null)[];
    now: number;
    images: Candidates;
  },
): Promise<FileOutcome> {
  const { row, ticket, now } = f;
  // A token from a different sender joins all the same, with that sender's address on the message;
  // replies keep going to the ticket's own address. The token adds to a thread; it never reads one.
  const messageId = await ctx.db.insert('supportMessages', {
    ticketId: ticket._id,
    ...f.message,
    via: f.via,
    ...(f.cls === 'bounce' || f.cls === 'autoReply' ? { automated: f.cls } : {}),
  });
  // Its images, if any (B06-6): queued in this transaction, fetched one at a time after it — a
  // person's only (an automated email's come here as none, listed instead by `fileInbound`).
  await queueSupportImages(ctx, {
    messageId,
    ticketId: ticket._id,
    emailId: row.emailId,
    fromEmail: f.message.fromEmail,
    candidates: f.images,
    now,
  });
  // A person's answer stamps the ticket (`lib/supportWaiting`): when it arrived, the time staff are
  // shown, and when it was filed, the time "waiting on staff" is judged by — each the newest, never
  // moved back. A bounce or an auto-reply is no answer.
  const answer = f.cls === 'person';
  await ctx.db.patch(ticket._id, {
    inboundCount: (ticket.inboundCount ?? 0) + 1,
    emailReferences: mergeReferences(ticket.emailReferences, f.chain),
    ...(answer
      ? answerStamps(ticket, { arrivedAt: row.receivedAt, filedAt: f.message.createdAt })
      : {}),
    // A bounce of our reply: when it arrived, for the list row's "Our reply bounced" (never a wait).
    ...(f.cls === 'bounce' ? bounceStamp(ticket, row.receivedAt) : {}),
  });
  // A person's answer or a bounce reopens a resolved ticket; an auto-reply never does. The reopen is
  // the one write here with an audit row, and it has no actor (plan §9.2).
  const reopened = ticket.status === 'resolved' && f.cls !== 'autoReply';
  if (reopened) {
    await reopenTicketImpl(ctx, null, { ticketId: ticket._id, now, via: 'inboundEmail' });
  }
  // What it does to the Inbox item: a person's answer or a bounce is activity, stamped at its arrival
  // (after the reopen, whose refresh keeps the larger value); an auto-reply that joins without
  // reopening is not (plan §12.3, item 12), and moves nothing.
  if (f.cls !== 'autoReply') await touchTicketItem(ctx, ticket._id, row.receivedAt);
  // An answer on an open ticket can make it wait on staff again: its item and the lane's count follow
  // in this transaction (a reopen above already did; this is then unchanged).
  if (answer && !reopened) await fileMember(ctx, ticketSource(ticket._id), { now });
  await settle(ctx, row, f.email, { outcome: 'threaded', ticketId: ticket._id });
  return { outcome: 'threaded', ticketId: ticket._id, reopened };
}

/** A new emailed ticket: the row app-sized, its opening message, its Inbox item, the lane's email. */
async function openTicket(
  ctx: MutationCtx,
  f: {
    row: Doc<'supportInbound'>;
    email: FetchedEmail | null;
    message: InboundMessage;
    chain: (string | null)[];
    now: number;
    /** Its token (or tag) named no ticket: marked for staff, "sent to a conversation we no longer have". */
    stray: boolean;
    images: Candidates;
  },
): Promise<FileOutcome> {
  const { row, email, now } = f;
  const fromEmail = f.message.fromEmail;
  // The final word on the opening caps: this sender's hour, and everyone's day.
  const hour = await inboundFromSince(
    ctx,
    fromEmail,
    now - INBOUND_HOUR_MS,
    INBOUND_EMAILS_PER_SENDER_DAY,
  );
  if (hour.filter((r) => r.outcome === 'ticket').length >= INBOUND_NEW_TICKETS_PER_SENDER_HOUR) {
    return drop(ctx, row, email, 'senderCap');
  }
  if (await ticketDayFull(ctx, now)) return drop(ctx, row, email, 'globalCap');
  const listMail = email?.class === 'bulk' || email?.class === 'bulkAuto';
  if (listMail && (await listDayFull(ctx, now))) return drop(ctx, row, email, 'bulk');

  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const references = mergeReferences(undefined, f.chain);
  const opening = openingExcerpt(f.message.body);
  const ticketId = await ctx.db.insert('supportTickets', {
    // A sender's address is a hint, never an identity (D430): no `userId`, no `clerkUserId`, and
    // nothing here looks an account up.
    category: EMAILED_TICKET_CATEGORY,
    body: opening,
    status: 'open',
    createdAt: now,
    origin: 'email',
    fromEmail,
    ...(email?.fromName != null ? { fromName: email.fromName } : {}),
    ...(email?.subject != null ? { subject: email.subject } : {}),
    emailAuth: email?.emailAuth ?? 'unknown',
    threadToken: mintThreadToken(bytes),
    ...(email?.messageId != null ? { emailMessageId: email.messageId } : {}),
    ...(references.length > 0 ? { emailReferences: references } : {}),
    ...(f.stray ? { strayToken: true as const } : {}),
    inboundCount: 1,
  });
  // Its full text, on the opening message (the ticket row keeps only the excerpt).
  const messageId = await ctx.db.insert('supportMessages', {
    ticketId,
    ...f.message,
    opening: true,
    // Sent by a machine: what the console's "This looks like an automated sender" is read from.
    ...(email !== null && filedAs(email.class) === 'autoReply'
      ? { automated: 'autoReply' as const }
      : {}),
  });
  await queueSupportImages(ctx, {
    messageId,
    ticketId,
    emailId: row.emailId,
    fromEmail,
    candidates: f.images,
    now,
  });
  await fileMember(ctx, ticketSource(ticketId), { now });
  // The in-app notice (D432), when the address is on one account and the sender check passed. In
  // this transaction, so a match is invisible to the sender: they got their 200 at the webhook long
  // before, and match or not, nothing is sent, nothing fails and nothing answers differently.
  await notifyEmailArrived(ctx, { fromEmail, emailAuth: email?.emailAuth ?? 'unknown' });
  // The lane's hourly staff email (D436, D441): an emailed ticket is filed `other`, never safety, so
  // it opens the window or waits for its close; either email may quote its excerpt, cleaned there.
  await noteNewSupportTicket(ctx, {
    ticketId,
    category: EMAILED_TICKET_CATEGORY,
    createdAt: now,
    origin: 'email',
    body: opening,
  });
  await settle(ctx, row, email, {
    outcome: 'ticket',
    ticketId,
    ...(listMail ? { listMail: true as const } : {}),
  });
  return { outcome: 'ticket', ticketId };
}
