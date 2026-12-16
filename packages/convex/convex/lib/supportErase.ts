/**
 * **What one Erase in the console takes, and its passes** (B06): an admin erases a support
 * conversation for good when the person asks (`supportErase.erase`). This holds the rule for what
 * one press takes ({@link eraseSetOf}), the marking that takes it out of every list first
 * ({@link markErasing}), and one pass of its erase ({@link eraseSetPass}), which goes through the one
 * shared erase (`lib/supportThread.erasePass` → `eraseTicket`).
 *
 * **Marked first.** A ticket being erased carries `erasingAt` (the press's time) from the press on:
 * the Inbox reads it as no row (`lib/inboxItems.factsOf`), so its item is left in the press and
 * nothing files it again; a staff write on it is refused, coded (`support_conversation_erasing`); an
 * email aimed at it is filed as one aimed at a ticket no longer here (`lib/supportInbound`); and
 * People's Appeals lane and a person's record leave it out. The erase then runs in passes, each
 * deleting what fits and scheduling the next. A press whose passes stopped part-way (a pass that
 * kept failing, a deploy that changed its arguments) is finished by the daily support clear
 * (`supportClear`), which reads every ticket still marked a while after its press.
 *
 * **Only what existed at the press.** The set carries the press's time: the address's tickets
 * created after it and its ledger rows received after it are never touched — a new email from the
 * address opens an ordinary ticket. And the set carries the ticket pressed, which every pass reaches
 * first, so it goes even where its address's door can't find it.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { inboxBatch, leaveMember, ticketSource } from './inboxItems';
import { ReadBudget, ROW_MAX } from './readBudget';
import { isErasing, type LedgerMark, ticketOrigin, ticketsFromEmail } from './supportLookups';
import { type ErasePassResult, erasePass, ticketErase } from './supportThread';

/**
 * **What one press erases** — the one rule, asked by the press, its count and each pass:
 *
 * - an **emailed** ticket whose sender check passed (`emailAuth: 'pass'`): every conversation
 *   emailed from its sender's address — those whose own check failed or was unknown included, since
 *   the person asking is the address's owner — and then that address's ledger rows that never
 *   became a ticket (the address door the account erase uses);
 * - an emailed ticket whose check **didn't pass** (`fail`, `unknown`, or none recorded): that ticket
 *   only — anyone can write a `From` line, so an email we couldn't confirm never reaches the rest of
 *   that address's mail; the confirm says so ({@link eraseScopeOf}'s `senderUnconfirmed`);
 * - an **app** ticket: that ticket only.
 *
 * Either way, only what existed at the press (`at`), and always the ticket pressed (`ticketId`).
 * The other reading (each press erases the one conversation it was pressed on, emailed or not) is
 * this function answering `kind: 'ticket'` for all.
 */
export type EraseSet =
  | { readonly kind: 'ticket'; readonly ticketId: Id<'supportTickets'>; readonly at: number }
  | {
      readonly kind: 'address';
      readonly address: string;
      readonly ticketId: Id<'supportTickets'>;
      readonly at: number;
    };

type ErasedTicket = Pick<Doc<'supportTickets'>, '_id' | 'origin' | 'fromEmail' | 'emailAuth'>;

/** Whether the ticket was emailed from an address its sender check didn't confirm. */
function senderUnconfirmedOf(ticket: ErasedTicket): boolean {
  return (
    ticketOrigin(ticket) === 'email' &&
    ticket.fromEmail !== undefined &&
    ticket.emailAuth !== 'pass'
  );
}

export function eraseSetOf(ticket: ErasedTicket, at: number): EraseSet {
  return ticketOrigin(ticket) === 'email' &&
    ticket.fromEmail !== undefined &&
    !senderUnconfirmedOf(ticket)
    ? { kind: 'address', address: ticket.fromEmail, ticketId: ticket._id, at }
    : { kind: 'ticket', ticketId: ticket._id, at };
}

/**
 * The conversations of an address the press counts and marks, and each pass marks ahead of its
 * erase, at most: so the confirm can say how many, and every one the erase will reach next is out of
 * the Inbox before it gets there. 50 tickets at their worst (`ROW_MAX`, 29,668 bytes) is 1.5 MiB.
 */
export const ERASE_AHEAD = 50;

/** Rows one pass deletes at most (messages, ledger rows and tickets), as the account erase's stage. */
export const ERASE_ROWS = 200;

/**
 * The set's tickets the press and each pass reach first: the one pressed, then the address's first
 * {@link ERASE_AHEAD} and one more that existed at the press — each once.
 */
async function aheadOf(ctx: QueryCtx, set: EraseSet): Promise<Doc<'supportTickets'>[]> {
  const budget = new ReadBudget((ERASE_AHEAD + 2) * ROW_MAX.supportTicket);
  const pressed = await budget.measured('supportTicket', () => ctx.db.get(set.ticketId));
  const own = pressed ? [pressed] : [];
  if (set.kind === 'ticket') return own;
  const door = await budget.takeWeighed('supportTicket', ERASE_AHEAD + 1, (n) =>
    ticketsFromEmail(ctx, set.address, { limit: n, through: set.at }),
  );
  return [...own, ...door.filter((t) => t._id !== set.ticketId)];
}

/** How many conversations a set's tickets ahead make (`capped`: more than {@link ERASE_AHEAD}). */
function countOf(tickets: readonly Doc<'supportTickets'>[]) {
  return {
    conversations: Math.min(tickets.length, ERASE_AHEAD),
    capped: tickets.length > ERASE_AHEAD,
  };
}

/** What a press on a ticket would take, as its confirm says it. */
export type EraseScope = {
  /** How many conversations, at most {@link ERASE_AHEAD}. */
  conversations: number;
  /** More than {@link ERASE_AHEAD}. */
  capped: boolean;
  /** Emailed, but its sender check didn't pass: only this conversation goes, and the confirm says why. */
  senderUnconfirmed: boolean;
};

/**
 * **What a press on this ticket would take now** — the confirm's answer, from the same rule the press
 * acts on ({@link eraseSetOf}): its set, how many conversations that holds, and whether the set is one
 * conversation only because the sender wasn't confirmed.
 */
export async function eraseScopeOf(
  ctx: QueryCtx,
  ticket: ErasedTicket,
  at: number,
): Promise<{ set: EraseSet; scope: EraseScope }> {
  const set = eraseSetOf(ticket, at);
  return {
    set,
    scope: { ...countOf(await aheadOf(ctx, set)), senderUnconfirmed: senderUnconfirmedOf(ticket) },
  };
}

/**
 * One ticket marked as being erased at the press's time, and its Inbox item left: gone from every
 * list from here on. A ticket already marked (a retry, a pass after the press, another press's) is
 * left as it is.
 */
async function markOne(ctx: MutationCtx, ticket: Doc<'supportTickets'>, at: number): Promise<void> {
  if (isErasing(ticket)) return;
  await ctx.db.patch(ticket._id, { erasingAt: at });
  await leaveMember(ctx, ticketSource(ticket._id));
}

/**
 * **The set's tickets ahead marked, and their Inbox items left** — the one pressed and the address's
 * first {@link ERASE_AHEAD} — by the press, and again by each pass, so the marked window stays ahead
 * of the erase (each pass erases from the front). Returns the count the press answers with. One
 * Inbox batch: each item refreshed once.
 */
export async function markErasing(
  ctx: MutationCtx,
  set: EraseSet,
): Promise<{ conversations: number; capped: boolean }> {
  const tickets = await aheadOf(ctx, set);
  await inboxBatch(ctx, async () => {
    // The one pressed comes first, so it is marked whatever the window holds.
    for (const ticket of tickets.slice(0, ERASE_AHEAD + 1)) await markOne(ctx, ticket, set.at);
  });
  return countOf(tickets);
}

/**
 * **One pass of a press's erase**: the set's tickets ahead marked ({@link markErasing}), then the
 * shared erase over the set's doors — the one pressed, then (for an address) the address's tickets
 * that existed at the press and its ledger rows received by then, past `ledgerAfter` (the last row
 * the previous pass read), but never a row that joined a conversation outside the set (one still here
 * and not being erased keeps its record) — each ticket marked as it is reached too (one past the
 * window). `more` while anything is left; the caller schedules the next with its `ledgerAfter`.
 */
export async function eraseSetPass(
  ctx: MutationCtx,
  set: EraseSet,
  size: number = ERASE_ROWS,
  now: number = Date.now(),
  ledgerAfter?: LedgerMark,
): Promise<ErasePassResult> {
  await markErasing(ctx, set);
  const reached = (ticket: Doc<'supportTickets'>) => markOne(ctx, ticket, set.at);
  const pressed = async () => {
    const ticket = await ctx.db.get(set.ticketId);
    return ticket ? [ticket] : [];
  };
  if (set.kind === 'ticket') {
    return erasePass(ctx, ticketErase(size, now), { doors: [pressed], addresses: [], reached });
  }
  return erasePass(ctx, ticketErase(size, now), {
    doors: [pressed, (n) => ticketsFromEmail(ctx, set.address, { limit: n, through: set.at })],
    addresses: [set.address],
    through: set.at,
    reached,
    // A row that joined a conversation outside the set stays with it.
    keepSurvivors: ledgerAfter !== undefined ? { after: ledgerAfter } : {},
  });
}
