import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { LedgerMeterKey, LedgerRateKind } from '@skating/core';
import { useMutation } from 'convex/react';
import { useMemo } from 'react';

import type { ToastManager } from '@/components/kit/toast';

import { type Receipt, useUndo } from '../../shell/undo';
import type {
  LedgerInvoiceChange,
  LedgerInvoiceDraft,
  LedgerInvoiceReceipt,
  LedgerRateDraft,
  LedgerRateReceipt,
} from './ledgerTypes';

/**
 * **The Cost ledger's one write path** (B01-8f-2) — the four writes the sheets press, each through
 * `said` (`components/admin/said.ts`): a refusal — the server's own sentence (a credit or refund
 * *can't be entered yet*, a note-only rate version *changes nothing*, a month after this one, the
 * table full…), a throw, a failed send — is one toast naming what wasn't saved, wherever the
 * operator is (D268), never inline. A landing raises the house **undo toast** (`useUndo().announce`)
 * with the write's own audit row (`actionId`), so its Undo needs no lookup:
 *
 * | Write | Its toast | Its Undo (the server's, D226) |
 * |---|---|---|
 * | `addInvoice` | the invoice added, naming provider and month | deletes it |
 * | `changeInvoice` | the invoice changed | puts its fields back |
 * | `deleteInvoice` | the invoice deleted | restores it |
 * | `setRate` | the price or limit set, and what a price repriced (`receipt.repriced`) | withdraws the version |
 *
 * No reason is asked (`undoNeedsReason: false`): nothing here takes anything from a skater. Nothing
 * optimistic: the page's paced `season` read and the frame's `totals` move once the row lands.
 * Words are relaxed and human; no dollar figure goes in an audit reason (the server keeps it in the
 * row's metadata, which only admins read).
 *
 * W12 owns this file and keeps every exported name and signature. PLACEHOLDER (B01-8f-2 seams):
 * {@link useLedgerWrites} sends nothing and answers not landed.
 */

/** The four mutations, as this path calls them (a story or a test fakes them). */
export type LedgerServer = {
  addInvoice: (args: LedgerInvoiceDraft) => Promise<LedgerInvoiceReceipt>;
  changeInvoice: (args: LedgerInvoiceChange) => Promise<LedgerInvoiceReceipt>;
  deleteInvoice: (args: { invoiceId: Id<'ledgerInvoices'> }) => Promise<LedgerInvoiceReceipt>;
  setRate: (args: LedgerRateDraft) => Promise<LedgerRateReceipt>;
};

/** The real server: the mutations. */
export function useLedgerServer(): LedgerServer {
  const addInvoice = useMutation(api.ledger.addInvoice);
  const changeInvoice = useMutation(api.ledger.changeInvoice);
  const deleteInvoice = useMutation(api.ledger.deleteInvoice);
  const setRate = useMutation(api.ledger.setRate);
  return useMemo(
    () => ({ addInvoice, changeInvoice, deleteInvoice, setRate }),
    [addInvoice, changeInvoice, deleteInvoice, setRate],
  );
}

/** What a write names in its toasts: the invoice's provider label and month (*Convex · Sep 2026*). */
export type LedgerInvoiceSubject = { label: string; monthText: string };

/** What the sheets call. Each resolves whether its write landed (the words went to a toast). */
export type LedgerWrites = {
  /** Add an invoice: its id once landed, else `null` (the form keeps what was typed). */
  addInvoice: (
    draft: LedgerInvoiceDraft,
    subject: LedgerInvoiceSubject,
  ) => Promise<Id<'ledgerInvoices'> | null>;
  changeInvoice: (change: LedgerInvoiceChange, subject: LedgerInvoiceSubject) => Promise<boolean>;
  deleteInvoice: (
    invoiceId: Id<'ledgerInvoices'>,
    subject: LedgerInvoiceSubject,
  ) => Promise<boolean>;
  /** Set a price or limit version (`subject`: the meter and kind it's for, for the toast). */
  setRate: (
    draft: LedgerRateDraft,
    subject: { meter: LedgerMeterKey; kind: LedgerRateKind },
  ) => Promise<boolean>;
};

export function useLedgerWrites({
  server: _server,
  announce: _announce,
  manager: _manager,
}: {
  server: LedgerServer;
  announce: (receipt: Receipt) => Promise<void>;
  manager?: ToastManager;
}): LedgerWrites {
  // PLACEHOLDER: nothing is sent until W12 builds the path.
  return useMemo(
    () => ({
      addInvoice: async () => null,
      changeInvoice: async () => false,
      deleteInvoice: async () => false,
      setRate: async () => false,
    }),
    [],
  );
}

/** The page's writes, wired: the real mutations and the console's receipts. */
export function useLiveLedgerWrites(): LedgerWrites {
  const server = useLedgerServer();
  const { announce } = useUndo();
  return useLedgerWrites({ server, announce });
}
