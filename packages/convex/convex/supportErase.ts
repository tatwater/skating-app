/**
 * **Erase a support conversation for good** (B06) — an admin's (`inbox.support.erase`), done when the
 * person asks: every message on it, our replies and notes too, every kept image, and the ledger's
 * record of each email. The founder's rule (2026-12-16):
 *
 * - **One press takes the conversation pressed.** Asked to (`includeAddress`), and only on an emailed
 *   one whose sender check passed, it takes every conversation emailed from that address and the
 *   address's ledger rows that never became a ticket too (`lib/supportErase.eraseSetOf`, the one
 *   rule). Asked to on any other, it is refused (`support_erase_address_unconfirmed`) and takes
 *   nothing: anyone can write a `From` line, and a press is never quietly narrowed.
 * - **An open conversation, or an appeal the July clear keeps, needs saying so.** The press reads
 *   what it would take (`pressCheckOf`) and refuses (`support_erase_changed`, nothing erased) unless
 *   the confirm said yes to each condition present: `confirmOpen` for one still open,
 *   `confirmHeldAppeal` for an appeal the clear would keep (its own question, `heldByTheClear`). So a
 *   reopen or a suspension between the confirm and the press is caught at the press. A set larger
 *   than one bounded read (the pressed one and 51 of its address) needs both, outright.
 * - **The audit row says what it was**: its scope, whether the one pressed was open or a kept appeal,
 *   and, for the address, how many of those it took (or that some lay past what was read).
 *
 * - **The press** (`erase`) asks the Inbox's one rule (`erase`: a decided ticket too, never one the
 *   admin filed or emailed from their own address), marks what it takes as being erased and leaves
 *   its Inbox items — so it is gone from every list in that same write, and nothing answers it
 *   mid-erase — writes its audit row (no content), and schedules the first pass. Refused, coded, to a
 *   staffer who isn't an admin, on a conversation already gone, and on one an earlier press is still
 *   erasing (a stale tab: "This conversation is being erased."). Its undo refuses ("An erased
 *   conversation can't be brought back.").
 * - **The passes** (`chain`) erase through the one shared erase (`lib/supportThread.erasePass`), each
 *   deleting what fits and scheduling the next until nothing is left. A pass re-run after a conflict
 *   repeats nothing: it starts again at the first row left, and every Inbox leave is a no-op the
 *   second time, so `open:support` and `waiting:support` move once. A chain that stops part-way — one
 *   conversation's or an address's — is finished by the daily support clear (`supportClear`), from
 *   the marks it left.
 * - **The confirm's facts** (`scope`): whether the one pressed is open or a kept appeal, and, where it
 *   offers its address, how many others and how many of those are, and how many of the address's
 *   conversations are kept for a legal reason, which it leaves.
 * - **A conversation kept for a legal reason** (D458) is refused (`support_conversation_held`) and
 *   has no scope; an address's Erase leaves every held one, and its audit row says how many
 *   (`othersKept`).
 */

import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation, mutation, query } from './_generated/server';
import { writeAudit } from './lib/audit';
import { hasCapability, requireCapability } from './lib/auth';
import { itemToDecide, ticketSource } from './lib/inboxItems';
import { assertInboxVerb } from './lib/inboxRules';
import {
  type EraseScope,
  type EraseSet,
  eraseScopeOf,
  eraseSetOf,
  eraseSetPass,
  markErasing,
  offersAddress,
  pressCheckOf,
  withinBound,
} from './lib/supportErase';
import { isErasing, isLegallyHeld } from './lib/supportLookups';
import { assertNotOwnAddress, SUPPORT_REASONS, staffRefusal } from './lib/supportThread';

/** A press's set, as a pass carries it. */
const eraseSet = v.union(
  v.object({ kind: v.literal('ticket'), ticketId: v.id('supportTickets'), at: v.number() }),
  v.object({
    kind: v.literal('address'),
    address: v.string(),
    ticketId: v.id('supportTickets'),
    at: v.number(),
    markedOnly: v.optional(v.literal(true)),
  }),
);

/** What the confirm says before a press (`lib/supportErase.EraseScope`). */
export type SupportEraseScope = EraseScope;

/** `erase`'s answer: the audit row, and how many conversations it took (the done toast's count). */
export type SupportEraseResult = {
  ticketId: Id<'supportTickets'>;
  actionId: Id<'moderationActions'>;
  undoable: false;
  conversations: number;
  capped: boolean;
};

/**
 * What one press on this ticket would take, for its confirm: `null` to a staffer who may not erase,
 * and for a conversation already gone or going.
 */
export const scope = query({
  args: { ticketId: v.id('supportTickets') },
  handler: async (ctx, { ticketId }): Promise<SupportEraseScope | null> => {
    const viewer = await requireCapability(ctx, 'inbox.support.read');
    if (!hasCapability(viewer, 'inbox.support.erase')) return null;
    const ticket = await ctx.db.get(ticketId);
    if (ticket === null || isErasing(ticket) || isLegallyHeld(ticket)) return null;
    return eraseScopeOf(ctx, ticket, Date.now());
  },
});

/** Erase a conversation for good — see the module's note. */
export const erase = mutation({
  args: {
    ticketId: v.id('supportTickets'),
    /** Take the address's other conversations too: only on email whose sender check passed. */
    includeAddress: v.optional(v.boolean()),
    /** The confirm said yes to erasing a conversation still open. */
    confirmOpen: v.optional(v.boolean()),
    /** The confirm said yes to erasing an appeal the July clear keeps. */
    confirmHeldAppeal: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    { ticketId, includeAddress, confirmOpen, confirmHeldAppeal },
  ): Promise<SupportEraseResult> => {
    const actor = await requireCapability(ctx, 'inbox.support');
    if (!hasCapability(actor, 'inbox.support.erase'))
      throw staffRefusal('support_erase_admin_only');
    const now = Date.now();
    const ticket = await ctx.db.get(ticketId);
    if (ticket === null) throw staffRefusal('support_conversation_gone');
    if (isErasing(ticket)) throw staffRefusal('support_conversation_erasing');
    // Kept for a legal reason (D458): an admin lifts the hold first.
    if (isLegallyHeld(ticket)) throw staffRefusal('support_conversation_held');
    // The Inbox's one rule, as the item's `can.erase` asks it (a ticket the backfill hasn't reached
    // is filed first, so it gets that answer too).
    const item = await itemToDecide(ctx, ticketSource(ticketId), { now });
    if (item === null) throw staffRefusal('support_conversation_gone');
    await assertInboxVerb(ctx, actor, item, 'erase');
    assertNotOwnAddress(actor, ticket);
    // Never narrowed quietly: the address asked for on one that can't offer it takes nothing.
    if (includeAddress === true && !offersAddress(ticket)) {
      throw staffRefusal('support_erase_address_unconfirmed');
    }
    const asked: EraseSet = eraseSetOf(ticket, now, includeAddress === true);
    // What the confirm said yes to, checked against what the set holds now: a reopen or a
    // suspension since the confirm was drawn is caught here, before anything is marked.
    const check = await pressCheckOf(ctx, asked, now);
    // Read whole, the set is what was checked and marked here, and the passes take no more.
    const set = withinBound(asked, check.beyondBound);
    const anyOpen = check.beyondBound || check.pressed.open || check.others.open > 0;
    const anyHeld = check.beyondBound || check.pressed.heldAppeal || check.others.heldAppeals > 0;
    if ((anyOpen && confirmOpen !== true) || (anyHeld && confirmHeldAppeal !== true)) {
      throw staffRefusal('support_erase_changed');
    }
    // Out of every list first, in this write: no one answers it while its passes run.
    const taken = await markErasing(ctx, set);
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'erase_support_conversation',
      targetType: 'supportTicket',
      targetId: ticketId,
      reason: SUPPORT_REASONS.erase_support_conversation,
      metadata: {
        scope: set.kind === 'address' ? 'address' : 'one',
        conversations: taken.conversations,
        ...(taken.capped ? { capped: true } : {}),
        pressedOpen: check.pressed.open,
        pressedHeldAppeal: check.pressed.heldAppeal,
        ...(set.kind === 'address'
          ? check.beyondBound
            ? { othersBeyondBound: true }
            : { othersOpen: check.others.open, othersHeldAppeals: check.others.heldAppeals }
          : {}),
        // The address's conversations kept for a legal reason, which it leaves (D458).
        ...(check.kept.count > 0
          ? {
              othersKept: check.kept.count,
              ...(check.kept.capped ? { othersKeptCapped: true } : {}),
            }
          : {}),
        reasonDefaulted: true,
      },
      createdAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.supportErase.chain, { set });
    return { ticketId, actionId, undoable: false, ...taken };
  },
});

/**
 * One pass of a press's erase, and the next scheduled while anything is left, carrying the last
 * ledger row of the address it read (`ledgerAfter`: absent on the first pass).
 */
export const chain = internalMutation({
  args: {
    set: eraseSet,
    ledgerAfter: v.optional(v.object({ receivedAt: v.number(), creationTime: v.number() })),
  },
  handler: async (ctx, { set, ledgerAfter }) => {
    const pass = await eraseSetPass(ctx, set, undefined, undefined, ledgerAfter);
    if (pass.more) {
      await ctx.scheduler.runAfter(0, internal.supportErase.chain, {
        set,
        ...(pass.ledgerAfter !== undefined ? { ledgerAfter: pass.ledgerAfter } : {}),
      });
    }
    return { deleted: pass.deleted, more: pass.more };
  },
});
