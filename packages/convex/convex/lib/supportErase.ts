/**
 * **What one Erase in the console takes, and its passes** (B06): an admin erases a support
 * conversation for good when the person asks (`supportErase.erase`). This holds the rule for what
 * one press takes ({@link eraseSetOf}), the marking that takes it out of every list first
 * ({@link markErasing}), and one pass of its erase ({@link eraseSetPass}), which goes through the one
 * shared erase (`lib/supportThread.erasePass` → `eraseTicket`).
 *
 * **Marked first.** A ticket being erased carries `erasing` from the press on: the Inbox reads it as
 * no row (`lib/inboxItems.factsOf`), so its item is left in the press and nothing files it again —
 * no reply, note, resolve or reopen reaches it (each asks its item first), and the repair leaves it
 * out — and People's Appeals lane and a person's record leave it out too. The erase then runs in
 * passes, each deleting what fits and scheduling the next.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { inboxBatch, leaveMember, ticketSource } from './inboxItems';
import { ReadBudget, ROW_MAX } from './readBudget';
import { ticketOrigin, ticketsFromEmail } from './supportLookups';
import { erasePass, ticketErase } from './supportThread';

/**
 * **What one press erases** — the one rule, asked by the press, its count and each pass:
 *
 * - an **emailed** ticket: every conversation emailed from its sender's address, and then that
 *   address's ledger rows that never became a ticket (the address door the account erase uses);
 * - an **app** ticket: that ticket only.
 *
 * The other reading (each press erases the one conversation it was pressed on, emailed or not) is
 * this function answering `{ ticketId }` for both.
 */
export type EraseSet =
  | { readonly kind: 'ticket'; readonly ticketId: Id<'supportTickets'> }
  | { readonly kind: 'address'; readonly address: string };

export function eraseSetOf(
  ticket: Pick<Doc<'supportTickets'>, '_id' | 'origin' | 'fromEmail'>,
): EraseSet {
  return ticketOrigin(ticket) === 'email' && ticket.fromEmail !== undefined
    ? { kind: 'address', address: ticket.fromEmail }
    : { kind: 'ticket', ticketId: ticket._id };
}

/**
 * The conversations of an address the press counts and marks, and each pass marks ahead of its
 * erase, at most: so the confirm can say how many, and every one the erase will reach next is out of
 * the Inbox before it gets there. 50 tickets at their worst (`ROW_MAX`, 29,668 bytes) is 1.5 MiB.
 */
export const ERASE_AHEAD = 50;

/** Rows one pass deletes at most (messages, ledger rows and tickets), as the account erase's stage. */
export const ERASE_ROWS = 200;

/** The set's tickets the press and each pass reach first: {@link ERASE_AHEAD} and one more. */
async function aheadOf(ctx: QueryCtx, set: EraseSet): Promise<Doc<'supportTickets'>[]> {
  const budget = new ReadBudget((ERASE_AHEAD + 1) * ROW_MAX.supportTicket);
  if (set.kind === 'ticket') {
    const ticket = await budget.measured('supportTicket', () => ctx.db.get(set.ticketId));
    return ticket ? [ticket] : [];
  }
  return budget.takeWeighed('supportTicket', ERASE_AHEAD + 1, (n) =>
    ticketsFromEmail(ctx, set.address, { limit: n }),
  );
}

/** How many conversations the set holds now (`capped`: more than {@link ERASE_AHEAD}). */
export async function eraseCountOf(
  ctx: QueryCtx,
  set: EraseSet,
): Promise<{ conversations: number; capped: boolean }> {
  const tickets = await aheadOf(ctx, set);
  return {
    conversations: Math.min(tickets.length, ERASE_AHEAD),
    capped: tickets.length > ERASE_AHEAD,
  };
}

/**
 * One ticket marked as being erased, and its Inbox item left: gone from every list from here on.
 * `false` when it was marked already (a second press, a retry, a pass after the press).
 */
async function markOne(ctx: MutationCtx, ticket: Doc<'supportTickets'>): Promise<boolean> {
  if (ticket.erasing === true) return false;
  await ctx.db.patch(ticket._id, { erasing: true });
  await leaveMember(ctx, ticketSource(ticket._id));
  return true;
}

/**
 * **The set's first {@link ERASE_AHEAD} tickets marked, and their Inbox items left** — by the press,
 * and again by each pass, so the marked window stays ahead of the erase (each pass erases from the
 * front), and the ticket `pressed` on wherever it falls. Returns the count the press answers with.
 * One Inbox batch: each item refreshed once.
 */
export async function markErasing(
  ctx: MutationCtx,
  set: EraseSet,
  pressed?: Doc<'supportTickets'>,
): Promise<{ conversations: number; capped: boolean }> {
  const tickets = await aheadOf(ctx, set);
  await inboxBatch(ctx, async () => {
    for (const ticket of tickets.slice(0, ERASE_AHEAD)) await markOne(ctx, ticket);
    // The one pressed, wherever it falls in its address's conversations (re-read: marked above?).
    const own = pressed && (await ctx.db.get(pressed._id));
    if (own) await markOne(ctx, own);
  });
  return {
    conversations: Math.min(tickets.length, ERASE_AHEAD),
    capped: tickets.length > ERASE_AHEAD,
  };
}

/**
 * **One pass of a press's erase**: the set's tickets ahead marked ({@link markErasing}), then the
 * shared erase over the set's doors — the one ticket, or the address's tickets and then its ledger
 * rows — each ticket marked as it is reached too (a ticket past the window, or one emailed in since
 * the press). `more` while anything is left; the caller schedules the next pass.
 */
export async function eraseSetPass(
  ctx: MutationCtx,
  set: EraseSet,
  size: number = ERASE_ROWS,
  now: number = Date.now(),
): Promise<{ deleted: number; more: boolean }> {
  await markErasing(ctx, set);
  const reached = async (ticket: Doc<'supportTickets'>) => {
    await markOne(ctx, ticket);
  };
  if (set.kind === 'ticket') {
    const { ticketId } = set;
    return erasePass(ctx, ticketErase(size, now), {
      doors: [
        async () => {
          const ticket = await ctx.db.get(ticketId);
          return ticket ? [ticket] : [];
        },
      ],
      addresses: [],
      reached,
    });
  }
  return erasePass(ctx, ticketErase(size, now), {
    doors: [(n) => ticketsFromEmail(ctx, set.address, { limit: n })],
    addresses: [set.address],
    reached,
  });
}
