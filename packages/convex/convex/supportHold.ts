/**
 * **Keep a support conversation for a legal reason** (B06, D458) — an admin's
 * (`inbox.support.hold`), with a note saying why, audit-logged. The founder's rule (2026-12-16):
 *
 * - **While it's kept**, the July clear passes it by, an Erase refuses it (an address's Erase leaves
 *   it), no one deletes its images, admins included, and the person's account deletion leaves it as
 *   it is (`lib/supportHold`, and the doors in `lib/supportThread` and `lib/supportErase`).
 * - **Past its account** (`accountGone`, stamped by the account erase) it is a closed record: no reply
 *   is sent, mail aimed at it is read as mail to a conversation no longer here, and notes, resolve and
 *   reopen still work.
 * - **Lifting** puts it back under the usual rules. Lifted past its account, it is erased at once:
 *   the lift asks for that yes outright (`confirmErase`), which stands in for an Erase's open and
 *   held-appeal yeses, and in the same write clears the hold, marks the conversation as being erased
 *   (out of every list) and schedules the one-conversation erase (`supportErase.chain`).
 * - **The record.** The note lives on the hold's own row (`supportLegalHolds`), never the ticket's,
 *   and never reaches the audit log, a log line or an analytics event: the audit rows carry who and
 *   when, under fixed default reasons. A lifted record is kept `LEGAL_HOLD_SETTINGS.keepAfterLiftMs`,
 *   then cleared by the daily support clear.
 *
 * Every refusal is coded (`SUPPORT_STAFF_REFUSAL_CODES`), so the console says it in a toast. Neither
 * verb has an undo: each is undone by the other lever, which asks for its own note or its own yes.
 */

import { LEGAL_HOLD_SETTINGS, legalHoldNoteRefusal } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation, query } from './_generated/server';
import { writeAudit } from './lib/audit';
import { hasCapability, requireCapability } from './lib/auth';
import { itemToDecide, ticketSource } from './lib/inboxItems';
import { assertInboxVerb } from './lib/inboxRules';
import { type EraseSet, markErasing } from './lib/supportErase';
import { currentHoldRecord, isErasing, ticketOrigin } from './lib/supportLookups';
import { assertNotOwnAddress, SUPPORT_REASONS, staffRefusal } from './lib/supportThread';

/** A hold write's answer: the audit row, and that it has no undo. */
export type SupportHoldResult = {
  ticketId: Id<'supportTickets'>;
  actionId: Id<'moderationActions'>;
  undoable: false;
  /** Lifted past its account: the conversation is being erased. */
  erased: boolean;
};

/**
 * The ticket an admin's hold write acts on, and its Inbox item, refused in the writes' coded words:
 * a staffer who isn't an admin, a conversation gone, one being erased.
 */
async function heldTicketFor(
  ctx: MutationCtx,
  ticketId: Id<'supportTickets'>,
  now: number,
): Promise<{ actor: Doc<'profiles'>; ticket: Doc<'supportTickets'>; item: Doc<'inboxItems'> }> {
  const actor = await requireCapability(ctx, 'inbox.support');
  if (!hasCapability(actor, 'inbox.support.hold')) throw staffRefusal('support_hold_admin_only');
  const ticket = await ctx.db.get(ticketId);
  if (ticket === null) throw staffRefusal('support_conversation_gone');
  // A ticket an erase has started on may already have lost part of its history: no hold lands on it.
  if (isErasing(ticket)) throw staffRefusal('support_conversation_erasing');
  const item = await itemToDecide(ctx, ticketSource(ticketId), { now });
  if (item === null) throw staffRefusal('support_conversation_gone');
  return { actor, ticket, item };
}

/** Keep a conversation for a legal reason, with a note saying why — see the module's note. */
export const place = mutation({
  args: { ticketId: v.id('supportTickets'), note: v.string() },
  handler: async (ctx, { ticketId, note }): Promise<SupportHoldResult> => {
    const now = Date.now();
    const { actor, ticket, item } = await heldTicketFor(ctx, ticketId, now);
    if (ticket.legalHold !== undefined) throw staffRefusal('support_hold_already');
    const noteRefused = legalHoldNoteRefusal(note);
    if (noteRefused !== null) throw staffRefusal(noteRefused);
    // The Inbox's one rule, as the item's `can.hold` asks it (a resolved conversation too).
    await assertInboxVerb(ctx, actor, item, 'hold', { legalHold: null });
    assertNotOwnAddress(actor, ticket);
    await ctx.db.insert('supportLegalHolds', {
      ticketId,
      origin: ticketOrigin(ticket),
      placedAt: now,
      placedBy: actor._id,
      note: note.trim(),
    });
    await ctx.db.patch(ticketId, { legalHold: 'held' });
    // The audit row carries who and when, under the fixed reason: never the note.
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'hold_support_conversation',
      targetType: 'supportTicket',
      targetId: ticketId,
      reason: SUPPORT_REASONS.hold_support_conversation,
      metadata: { reasonDefaulted: true },
      createdAt: now,
    });
    return { ticketId, actionId, undoable: false, erased: false };
  },
});

/** Lift a conversation's legal hold — see the module's note. */
export const lift = mutation({
  args: {
    ticketId: v.id('supportTickets'),
    /** The dialog said yes to erasing it: asked, and needed, only once its account is gone. */
    confirmErase: v.optional(v.boolean()),
  },
  handler: async (ctx, { ticketId, confirmErase }): Promise<SupportHoldResult> => {
    const now = Date.now();
    const { actor, ticket, item } = await heldTicketFor(ctx, ticketId, now);
    const state = ticket.legalHold;
    if (state === undefined) throw staffRefusal('support_hold_not_held');
    await assertInboxVerb(ctx, actor, item, 'liftHold', { legalHold: state });
    assertNotOwnAddress(actor, ticket);
    const erases = state === 'accountGone';
    // Past its account, a lift erases it: only on the dialog's own yes to that, so a dialog drawn
    // before the account went never erases it unasked.
    if (erases && confirmErase !== true) throw staffRefusal('support_hold_changed');
    const hold = await currentHoldRecord(ctx, ticketId);
    if (hold !== null) {
      await ctx.db.patch(hold._id, {
        liftedAt: now,
        liftedBy: actor._id,
        ...(erases ? { erasedOnLift: true as const } : {}),
      });
    }
    await ctx.db.patch(ticketId, { legalHold: undefined });
    if (erases) {
      // The one-conversation erase, as a press starts it: marked and out of every list in this
      // write, then its passes.
      const set: EraseSet = { kind: 'ticket', ticketId, at: now };
      await markErasing(ctx, set);
      await ctx.scheduler.runAfter(0, internal.supportErase.chain, { set });
    }
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'lift_support_hold',
      targetType: 'supportTicket',
      targetId: ticketId,
      reason: SUPPORT_REASONS.lift_support_hold,
      metadata: { reasonDefaulted: true, ...(erases ? { erased: true } : {}) },
      createdAt: now,
    });
    return { ticketId, actionId, undoable: false, erased: erases };
  },
});

/** One hold as Machinery's list shows it: staff-only, admin-only. */
export type LegalHoldListRow = {
  holdId: Id<'supportLegalHolds'>;
  /** The conversation, while it still exists; `null` once it is gone. */
  ticketId: Id<'supportTickets'> | null;
  origin: 'app' | 'email';
  placedAt: number;
  placedBy: string | null;
  note: string;
  accountGoneAt: number | null;
  liftedAt: number | null;
  liftedBy: string | null;
  erasedOnLift: boolean;
};

/** One kind of hold on Machinery's list, read to its bound: `capped` past it (the page says "50+"). */
export type LegalHoldList = { rows: LegalHoldListRow[]; capped: boolean };

/**
 * **Machinery's legal holds**: every standing hold, newest first, then the most recently lifted ones
 * not yet cleared, each read to `LEGAL_HOLD_SETTINGS.listBound` on its own (`by_lifted_at`: `eq` on
 * no lift for the standing, `gte(0)` for the lifted), so a standing hold never drops off behind newer
 * lifted records. `null` to a staffer who isn't an admin. Who placed and lifted each is a display
 * name (`null` for a profile no longer there); the conversation's id only while it still exists and
 * isn't being erased.
 */
export const list = query({
  args: {},
  handler: async (ctx): Promise<{ standing: LegalHoldList; lifted: LegalHoldList } | null> => {
    const viewer = await requireCapability(ctx, 'inbox.support.read');
    if (!hasCapability(viewer, 'inbox.support.hold')) return null;
    const bound = LEGAL_HOLD_SETTINGS.listBound;
    // Both reads bounded: `liftedAt` is optional, so the index is not sparse; `eq(undefined)` is the
    // standing ones and `gte(0)` the lifted, never a bare range.
    const standing = await ctx.db
      .query('supportLegalHolds')
      .withIndex('by_lifted_at', (q) => q.eq('liftedAt', undefined))
      .order('desc')
      .take(bound + 1);
    const lifted = await ctx.db
      .query('supportLegalHolds')
      .withIndex('by_lifted_at', (q) => q.gte('liftedAt', 0))
      .order('desc')
      .take(bound + 1);
    // Staff are few: each name read once.
    const names = new Map<Id<'profiles'>, Promise<string | null>>();
    const nameOf = (id: Id<'profiles'> | undefined) => {
      if (id === undefined) return Promise.resolve(null);
      let hit = names.get(id);
      if (hit === undefined) {
        hit = ctx.db.get(id).then((p) => p?.displayName ?? null);
        names.set(id, hit);
      }
      return hit;
    };
    const listOf = async (holds: Doc<'supportLegalHolds'>[]): Promise<LegalHoldList> => {
      const rows: LegalHoldListRow[] = [];
      for (const h of holds.slice(0, bound)) {
        const ticket = await ctx.db.get(h.ticketId);
        rows.push({
          holdId: h._id,
          // A conversation being erased (a lift past its account) is as good as gone.
          ticketId: ticket !== null && !isErasing(ticket) ? h.ticketId : null,
          origin: h.origin,
          placedAt: h.placedAt,
          placedBy: await nameOf(h.placedBy),
          note: h.note,
          accountGoneAt: h.accountGoneAt ?? null,
          liftedAt: h.liftedAt ?? null,
          liftedBy: await nameOf(h.liftedBy),
          erasedOnLift: h.erasedOnLift === true,
        });
      }
      return { rows, capped: holds.length > bound };
    };
    return { standing: await listOf(standing), lifted: await listOf(lifted) };
  },
});
