/**
 * **The Cost Ledger's undos** (B01-8f, D226, D227, D360–D363). Each runs its inverse's own `…Impl`
 * from `lib/ledgerWrites.ts` — the writer the press runs — so an undo writes the audit row a press
 * would.
 *
 * **The undos** — the code half of their `undoPolicy.ts` rows:
 *
 * - `add_invoice` → deleted (`delete_invoice`), while the invoice is still live;
 * - `change_invoice` → the fields it replaced put back (its row's `prev`), while the invoice is live
 *   and no later change replaced this one's (the engine's later-row rule);
 * - `delete_invoice` → put back (`restore_invoice`), while it is still deleted;
 * - `restore_invoice` → deleted again;
 * - `set_rate` → the version withdrawn (`withdraw_rate`), while it is not already withdrawn — the
 *   version before it is in force again, and the days it repriced price as they did;
 * - `note_rate` → the note it replaced put back (its row's `prev`), while the version is live and no
 *   later row on it replaced this one's (the engine's later-row rule). That rule reads every row on
 *   the version, so a note changed after a `set_rate` overtakes the set's own undo: once its note is
 *   edited, a version is no longer withdrawn from History (set a new version to change its number).
 *
 * Gated on `machinery.ledger` by the engine (the policy's capability). **No refusal read**: every write
 * to an invoice or a rate version goes through these impls, each with its audit row on the same
 * target, so the engine's own rules decide the offer from the audit trail alone — a later row on the
 * invoice overtakes an add, a change or a restore (a delete included), and a delete's or a set's only
 * inverse is its undo (`undone`). A History page of 500 ledger lines reads no invoice or version for
 * its offers. The run re-checks inside the write anyway: each impl refuses a state it can't act on
 * (already deleted, not deleted, already withdrawn) with its own sentence.
 */

import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { ModerationAction } from './audit';
import {
  changeInvoiceImpl,
  deleteInvoiceImpl,
  type LedgerInvoiceFields,
  noteRateImpl,
  restoreInvoiceImpl,
  withdrawRateImpl,
} from './ledgerWrites';
import { UNDO_POLICY } from './undoPolicy';
import { meta, PREDATES, type UndoHandler } from './undoTypes';

// ─── The undos ──────────────────────────────────────────────────────────────────────────────────

const invoiceIdOf = (row: Doc<'moderationActions'>) => row.targetId as Id<'ledgerInvoices'>;

/** A ledger undo: its inverse's own impl, on the row's target. Nothing here takes from a skater. */
function ledgerUndo(
  inverse: ModerationAction,
  run: UndoHandler['run'],
  blocked?: UndoHandler['blocked'],
): UndoHandler {
  return {
    undoTakesAway: () => UNDO_POLICY[inverse].takesAway(),
    ...(blocked ? { blocked } : {}),
    run,
  };
}

/** The fields a change replaced, as a form would send them back. */
function argsOfPrev(prev: LedgerInvoiceFields) {
  return {
    provider: prev.provider,
    ...(prev.otherName !== null ? { otherName: prev.otherName } : {}),
    ...(prev.otherUse !== null ? { otherUse: prev.otherUse } : {}),
    month: prev.month,
    monthsCovered: prev.monthsCovered,
    amountCents: prev.amountCents,
    ...(prev.number !== null ? { number: prev.number } : {}),
    ...(prev.note !== null ? { note: prev.note } : {}),
  };
}

export const LEDGER_UNDO_HANDLERS: Partial<Record<ModerationAction, UndoHandler>> = {
  add_invoice: ledgerUndo('delete_invoice', async ({ ctx, actor, row }) => {
    await deleteInvoiceImpl(ctx, actor, { invoiceId: invoiceIdOf(row) });
  }),
  change_invoice: ledgerUndo(
    'change_invoice',
    async ({ ctx, actor, row }) => {
      const prev = meta(row).prev as LedgerInvoiceFields | undefined;
      if (prev === undefined) throw new ConvexError(PREDATES);
      await changeInvoiceImpl(ctx, actor, { invoiceId: invoiceIdOf(row), ...argsOfPrev(prev) });
    },
    (row) => (meta(row).prev === undefined ? PREDATES : null),
  ),
  delete_invoice: ledgerUndo('restore_invoice', async ({ ctx, actor, row }) => {
    await restoreInvoiceImpl(ctx, actor, { invoiceId: invoiceIdOf(row) });
  }),
  restore_invoice: ledgerUndo('delete_invoice', async ({ ctx, actor, row }) => {
    await deleteInvoiceImpl(ctx, actor, { invoiceId: invoiceIdOf(row) });
  }),
  set_rate: ledgerUndo('withdraw_rate', async ({ ctx, actor, row }) => {
    await withdrawRateImpl(ctx, actor, { rateId: row.targetId as Id<'ledgerRates'> });
  }),
  note_rate: ledgerUndo(
    'note_rate',
    async ({ ctx, actor, row }) => {
      const prev = meta(row).prev as string | null | undefined;
      if (prev === undefined) throw new ConvexError(PREDATES);
      await noteRateImpl(ctx, actor, {
        rateId: row.targetId as Id<'ledgerRates'>,
        ...(prev !== null ? { note: prev } : {}),
      });
    },
    (row) => (meta(row).prev === undefined ? PREDATES : null),
  ),
};
