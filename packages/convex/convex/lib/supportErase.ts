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
import { APPEAL_PROFILE_READS, type AppealReads, heldByTheClear } from './supportAppeal';
import {
  erasableFromEmail,
  heldFromEmail,
  isErasing,
  type LedgerMark,
  ticketOrigin,
} from './supportLookups';
import { type ErasePassResult, erasePass, ticketErase } from './supportThread';

/**
 * **What one press erases** — the one rule (the founder's choice of 2026-12-16), asked by the confirm,
 * the press and each pass:
 *
 * - **By default, the conversation pressed alone**: the ticket, its messages, their kept images, its
 *   ledger rows and its Inbox item, whatever its door.
 * - **With the address, when asked for** (`includeAddress`) and only on an **emailed** ticket whose
 *   sender check passed (`emailAuth: 'pass'`, {@link offersAddress}): every conversation emailed
 *   from its sender's address, those whose own check failed or was unknown included, and every one
 *   filed in the app that asked to be answered there (B10), since the person asking is the address's
 *   owner; then that address's ledger rows that never became a ticket (the address door the account
 *   erase uses). Anyone can write a `From` line, so an email we
 *   couldn't confirm never reaches the rest of that address's mail: asking for the address on one is
 *   refused, never quietly narrowed (`supportErase.erase`).
 *
 * Either way, only what existed at the press (`at`), and always the ticket pressed (`ticketId`), and
 * **never a conversation kept for a legal reason** (D458): the press on a held one is refused, and an
 * address's Erase reads only its conversations with no hold, at the index (`erasableFromEmail`), so it
 * leaves the held ones as they are — with their ledger rows, as any conversation outside the set — and
 * says how many in its confirm and its audit row.
 */
export type EraseSet =
  | { readonly kind: 'ticket'; readonly ticketId: Id<'supportTickets'>; readonly at: number }
  | {
      readonly kind: 'address';
      readonly address: string;
      readonly ticketId: Id<'supportTickets'>;
      readonly at: number;
      /**
       * The press read the whole address and marked every conversation it took ({@link
       * withinBound}): the passes take only what this press marked, never one they find unmarked.
       */
      readonly markedOnly?: true;
    };

type ErasedTicket = Pick<Doc<'supportTickets'>, '_id' | 'origin' | 'fromEmail' | 'emailAuth'>;

/** Whether a press on this ticket may take its address's other conversations: emailed, check passed. */
export function offersAddress(ticket: ErasedTicket): boolean {
  return (
    ticketOrigin(ticket) === 'email' &&
    ticket.fromEmail !== undefined &&
    ticket.emailAuth === 'pass'
  );
}

/**
 * The set one press takes: the address's when `includeAddress` and the ticket {@link offersAddress},
 * the ticket alone otherwise. The press refuses `includeAddress` on a ticket that doesn't offer it
 * before asking this, so this never narrows a press silently.
 */
export function eraseSetOf(ticket: ErasedTicket, at: number, includeAddress = false): EraseSet {
  return includeAddress && offersAddress(ticket)
    ? { kind: 'address', address: ticket.fromEmail as string, ticketId: ticket._id, at }
    : { kind: 'ticket', ticketId: ticket._id, at };
}

/**
 * **An address set the press read whole**: when its read of the address didn't come back full, it
 * checked and marked every conversation the set holds, so the passes take only those
 * (`markedOnly`). A conversation the passes then find unmarked though created by the press's time
 * (mail whose filing began before the press and committed after it, without touching anything the
 * press wrote) was never checked: it stays, an ordinary conversation, with its ledger rows. Past the
 * bound, both confirmations were given outright and the passes take the tail as they find it.
 */
export function withinBound(set: EraseSet, beyondBound: boolean): EraseSet {
  return set.kind === 'address' && !beyondBound ? { ...set, markedOnly: true } : set;
}

/** The tickets one press marked, by its time (`by_erasing_at`, both bounds: never an unmarked one). */
const markedAt = (ctx: QueryCtx, at: number, n: number) =>
  ctx.db
    .query('supportTickets')
    .withIndex('by_erasing_at', (q) => q.gte('erasingAt', at).lte('erasingAt', at))
    .take(n);

/**
 * The conversations of an address the press counts, checks and marks, and each pass marks ahead of
 * its erase, at most: so the confirm can say how many, and every one the erase will reach next is out
 * of the Inbox before it gets there. 50 tickets at their worst (`ROW_MAX`, 29,668 bytes) is 1.5 MiB.
 */
export const ERASE_AHEAD = 50;

/** Rows one pass deletes at most (messages, ledger rows and tickets), as the account erase's stage. */
export const ERASE_ROWS = 200;

/**
 * The set's tickets the press and each pass reach first: the one pressed, then the address's first
 * {@link ERASE_AHEAD} and one more that existed at the press — each once — and whether the address's
 * read came back full (`more`: the set may hold more than was read).
 */
async function aheadOf(
  ctx: QueryCtx,
  set: EraseSet,
): Promise<{ tickets: Doc<'supportTickets'>[]; more: boolean }> {
  const budget = new ReadBudget((ERASE_AHEAD + 2) * ROW_MAX.supportTicket);
  const pressed = await budget.measured('supportTicket', () => ctx.db.get(set.ticketId));
  const own = pressed ? [pressed] : [];
  if (set.kind === 'ticket') return { tickets: own, more: false };
  const door = await budget.takeWeighed('supportTicket', ERASE_AHEAD + 1, (n) =>
    erasableFromEmail(ctx, set.address, { limit: n, through: set.at }),
  );
  return {
    tickets: [...own, ...door.filter((t) => t._id !== set.ticketId)],
    more: door.length > ERASE_AHEAD,
  };
}

/** How many conversations a set's tickets ahead make (`capped`: more than {@link ERASE_AHEAD}). */
function countOf(ahead: { tickets: readonly Doc<'supportTickets'>[]; more: boolean }) {
  return {
    conversations: Math.min(ahead.tickets.length, ERASE_AHEAD),
    capped: ahead.more || ahead.tickets.length > ERASE_AHEAD,
  };
}

/** Of some conversations: how many are still open, and how many the July clear keeps as appeals. */
export type EraseConditions = { open: number; heldAppeals: number };

/** One ticket's conditions: still open (not resolved), and an appeal the July clear keeps. */
type Condition = { open: boolean; heldAppeal: boolean };

/**
 * **What needs saying before a press**, ticket by ticket: whether each is still open, and whether the
 * July clear would keep it as an appeal (`heldByTheClear`, the clear's own question, asked of an open
 * ticket too). A ticket an earlier press is already erasing has neither: it is going either way.
 * Every ticket here is the one pressed or shares its address, so the address's holders are read once
 * (at most {@link APPEAL_PROFILE_READS} profiles), and an app ticket's filer, one profile, once.
 */
async function conditionsOf(
  ctx: QueryCtx,
  tickets: readonly Doc<'supportTickets'>[],
  now: number,
): Promise<Condition[]> {
  let holders: Promise<Doc<'profiles'>[]> | null = null;
  const reads: AppealReads = {
    profile: (id) => ctx.db.get(id),
    byEmail: (n, read) => {
      holders ??= read(n);
      return holders;
    },
  };
  const out: Condition[] = [];
  for (const ticket of tickets) {
    if (isErasing(ticket)) {
      out.push({ open: false, heldAppeal: false });
      continue;
    }
    out.push({
      open: ticket.status !== 'resolved',
      heldAppeal: await heldByTheClear(ctx, ticket, now, reads),
    });
  }
  return out;
}

/** Conditions counted. */
function tally(conditions: readonly Condition[]): EraseConditions {
  return {
    open: conditions.filter((c) => c.open).length,
    heldAppeals: conditions.filter((c) => c.heldAppeal).length,
  };
}

/**
 * **What a press would take now, and what it must have confirmed**, read once by the confirm
 * ({@link eraseScopeOf}) and again by the press: the set's tickets ahead ({@link aheadOf}: the one
 * pressed and at most {@link ERASE_AHEAD} + 1 of its address), their count, and each one's conditions.
 * `beyondBound` when the address's read came back full: the set may hold more than was checked, so a
 * press must confirm both conditions outright.
 */
export type PressCheck = {
  conversations: number;
  capped: boolean;
  pressed: Condition;
  /** The set's other conversations read: how many, and their conditions. */
  others: { count: number } & EraseConditions;
  beyondBound: boolean;
  /** An address set's conversations kept for a legal reason, which it leaves (D458). */
  kept: KeptCount;
};

/** How many of an address's conversations are kept for a legal reason: to {@link ERASE_AHEAD}, `capped` past it. */
export type KeptCount = { count: number; capped: boolean };

/**
 * **An address's conversations kept for a legal reason** (D458), which its Erase leaves: `held` ones,
 * then those past their account, at most {@link ERASE_AHEAD} and one more between them, so the
 * confirm can say "50+". Every one still here, created at any time: the confirm's count is a heads-up,
 * never what the press checks.
 */
async function keptOf(ctx: QueryCtx, address: string): Promise<KeptCount> {
  const held = await heldFromEmail(ctx, address, 'held', ERASE_AHEAD + 1);
  const gone =
    held.length > ERASE_AHEAD
      ? []
      : await heldFromEmail(ctx, address, 'accountGone', ERASE_AHEAD + 1 - held.length);
  const count = held.length + gone.length;
  return { count: Math.min(count, ERASE_AHEAD), capped: count > ERASE_AHEAD };
}

const NONE_KEPT: KeptCount = { count: 0, capped: false };

export async function pressCheckOf(ctx: QueryCtx, set: EraseSet, now: number): Promise<PressCheck> {
  const ahead = await aheadOf(ctx, set);
  const conditions = await conditionsOf(ctx, ahead.tickets, now);
  const pressedAt = ahead.tickets.findIndex((t) => t._id === set.ticketId);
  const pressed = conditions[pressedAt] ?? { open: false, heldAppeal: false };
  const others = conditions.filter((_, i) => i !== pressedAt);
  return {
    ...countOf(ahead),
    pressed,
    // Tallied over the first ERASE_AHEAD, as many as a count names: past the bound, the extra one
    // read only says there is more, and both conditions are asked for outright.
    others: { count: others.length, ...tally(others.slice(0, ERASE_AHEAD)) },
    beyondBound: ahead.more,
    kept: set.kind === 'address' ? await keptOf(ctx, set.address) : NONE_KEPT,
  };
}

/**
 * **What a press on this ticket would take now** — the confirm's answer, from the same rule and the
 * same reads the press acts on ({@link pressCheckOf}):
 *
 * - `pressed`: whether the conversation pressed is still open, and whether the July clear keeps it as
 *   an appeal;
 * - `others`: when the ticket {@link offersAddress} and its address has sent others, the ones a press
 *   may also take (`includeAddress`): how many (to {@link ERASE_AHEAD}, `capped` past it), and how
 *   many of them are open or kept appeals, of those read. When `capped`, what lies past the read is
 *   unchecked, so the confirm asks for both conditions;
 * - `othersNotOffered`: emailed, its sender check didn't pass, and its address has sent others — so
 *   the confirm can say why they aren't offered;
 * - `othersKept`: when it offers its address, how many of the address's conversations are kept for a
 *   legal reason (D458) — the address's Erase leaves them, and the confirm says so.
 */
export type EraseScope = {
  pressed: Condition;
  others: ({ count: number; capped: boolean } & EraseConditions) | null;
  othersNotOffered: boolean;
  othersKept: KeptCount;
};

export async function eraseScopeOf(
  ctx: QueryCtx,
  ticket: Doc<'supportTickets'>,
  now: number,
): Promise<EraseScope> {
  if (!offersAddress(ticket)) {
    const [pressed] = await conditionsOf(ctx, [ticket], now);
    const othersNotOffered =
      ticketOrigin(ticket) === 'email' &&
      ticket.fromEmail !== undefined &&
      (await erasableFromEmail(ctx, ticket.fromEmail, { limit: 2, through: now })).some(
        (t) => t._id !== ticket._id && !isErasing(t),
      );
    return { pressed: pressed as Condition, others: null, othersNotOffered, othersKept: NONE_KEPT };
  }
  const check = await pressCheckOf(ctx, eraseSetOf(ticket, now, true), now);
  const { count, open, heldAppeals } = check.others;
  const capped = check.beyondBound || count > ERASE_AHEAD;
  return {
    pressed: check.pressed,
    others: count === 0 ? null : { count: Math.min(count, ERASE_AHEAD), capped, open, heldAppeals },
    othersNotOffered: false,
    othersKept: check.kept,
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
  const ahead = await aheadOf(ctx, set);
  await inboxBatch(ctx, async () => {
    // The one pressed comes first, so it is marked whatever the window holds.
    for (const ticket of ahead.tickets.slice(0, ERASE_AHEAD + 1)) {
      await markOne(ctx, ticket, set.at);
    }
  });
  return countOf(ahead);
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
  // A set the press read whole was marked whole at the press: nothing more is marked after it.
  if (set.kind === 'ticket' || set.markedOnly !== true) await markErasing(ctx, set);
  const reached = (ticket: Doc<'supportTickets'>) => markOne(ctx, ticket, set.at);
  const pressed = async () => {
    const ticket = await ctx.db.get(set.ticketId);
    return ticket ? [ticket] : [];
  };
  if (set.kind === 'ticket') {
    return erasePass(ctx, ticketErase(size, now), { doors: [pressed], addresses: [], reached });
  }
  const address =
    set.markedOnly === true
      ? (n: number) => markedAt(ctx, set.at, n)
      : (n: number) => erasableFromEmail(ctx, set.address, { limit: n, through: set.at });
  return erasePass(ctx, ticketErase(size, now), {
    doors: [pressed, address],
    addresses: [set.address],
    through: set.at,
    reached,
    // A row that joined a conversation outside the set stays with it.
    keepSurvivors: ledgerAfter !== undefined ? { after: ledgerAfter } : {},
  });
}
