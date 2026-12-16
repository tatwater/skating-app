/**
 * **Erase a support conversation for good** (B06) — an admin's (`inbox.support.erase`), done when the
 * person asks: every message on it, our replies and notes too, every kept image, and the ledger's
 * record of each email. On an **emailed** ticket the press takes every conversation emailed from that
 * address, and that address's ledger rows that never became a ticket; on an **app** ticket, that one
 * ticket (`lib/supportErase.eraseSetOf`, the one rule). An emailed ticket whose sender check didn't
 * pass takes itself alone: anyone can write a `From` line, and the confirm says why.
 *
 * - **The press** (`erase`) asks the Inbox's one rule (`erase`: a decided ticket too, never one the
 *   admin filed or emailed from their own address), marks what it takes as being erased and leaves
 *   its Inbox items — so it is gone from every list in that same write, and nothing answers it
 *   mid-erase — writes its audit row (no content: the verb's default reason and how many), and
 *   schedules the first pass. Refused, coded, to a staffer who isn't an admin, on a conversation
 *   already gone, and on one an earlier press is still erasing (a stale tab: "This conversation is
 *   being erased."). Its undo refuses ("An erased conversation can't be brought back.").
 * - **The passes** (`chain`) erase through the one shared erase (`lib/supportThread.erasePass`), each
 *   deleting what fits and scheduling the next until nothing is left. A pass re-run after a conflict
 *   repeats nothing: it starts again at the first row left, and every Inbox leave is a no-op the
 *   second time, so `open:support` and `waiting:support` move once. A chain that stops part-way is
 *   finished by the daily support clear (`supportClear`), from the marks it left.
 * - **The count** (`scope`) is what the confirm says before the press: how many conversations.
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
} from './lib/supportErase';
import { isErasing } from './lib/supportLookups';
import { assertNotOwnAddress, SUPPORT_REASONS, staffRefusal } from './lib/supportThread';

/** A press's set, as a pass carries it. */
const eraseSet = v.union(
  v.object({ kind: v.literal('ticket'), ticketId: v.id('supportTickets'), at: v.number() }),
  v.object({
    kind: v.literal('address'),
    address: v.string(),
    ticketId: v.id('supportTickets'),
    at: v.number(),
  }),
);

/**
 * How many conversations one press takes: at most `ERASE_AHEAD` counted, `capped` past that; and
 * `senderUnconfirmed` when an emailed ticket's sender check didn't pass, so only it goes.
 */
export type SupportEraseScope = EraseScope;

/** `erase`'s answer: the audit row, and how many conversations it took (the done toast's count). */
export type SupportEraseResult = Omit<SupportEraseScope, 'senderUnconfirmed'> & {
  ticketId: Id<'supportTickets'>;
  actionId: Id<'moderationActions'>;
  undoable: false;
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
    if (ticket === null || isErasing(ticket)) return null;
    return (await eraseScopeOf(ctx, ticket, Date.now())).scope;
  },
});

/** Erase a conversation for good — see the module's note. */
export const erase = mutation({
  args: { ticketId: v.id('supportTickets') },
  handler: async (ctx, { ticketId }): Promise<SupportEraseResult> => {
    const actor = await requireCapability(ctx, 'inbox.support');
    if (!hasCapability(actor, 'inbox.support.erase'))
      throw staffRefusal('support_erase_admin_only');
    const now = Date.now();
    const ticket = await ctx.db.get(ticketId);
    if (ticket === null) throw staffRefusal('support_conversation_gone');
    if (isErasing(ticket)) throw staffRefusal('support_conversation_erasing');
    // The Inbox's one rule, as the item's `can.erase` asks it (a ticket the backfill hasn't reached
    // is filed first, so it gets that answer too).
    const item = await itemToDecide(ctx, ticketSource(ticketId), { now });
    if (item === null) throw staffRefusal('support_conversation_gone');
    await assertInboxVerb(ctx, actor, item, 'erase');
    assertNotOwnAddress(actor, ticket);
    const set: EraseSet = eraseSetOf(ticket, now);
    // Out of every list first, in this write: no one answers it while its passes run.
    const taken = await markErasing(ctx, set);
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'erase_support_conversation',
      targetType: 'supportTicket',
      targetId: ticketId,
      reason: SUPPORT_REASONS.erase_support_conversation,
      metadata: {
        scope: set.kind,
        conversations: taken.conversations,
        ...(taken.capped ? { capped: true } : {}),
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
