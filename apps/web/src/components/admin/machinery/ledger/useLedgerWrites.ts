import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { LedgerMeterKey, LedgerRateKind } from '@skating/core';
import { useMutation } from 'convex/react';
import { useCallback, useMemo } from 'react';

import type { ToastManager } from '@/components/kit/toast';
import { useRole } from '@/lib/useRole';

import { said } from '../../said';
import { type Receipt, useUndo } from '../../shell/undo';
import { ledgerAccessOf, writesLedger } from './ledgerGates';
import type {
  LedgerInvoiceChange,
  LedgerInvoiceDraft,
  LedgerInvoiceReceipt,
  LedgerRateDraft,
  LedgerRateNoteDraft,
  LedgerRateNoteReceipt,
  LedgerRateReceipt,
} from './ledgerTypes';
import { wakeLedgerReads } from './ledgerWake';
import * as W from './sheets/sheetWords';

/**
 * **The Cost ledger's one write path** (B01-8f-2) — the five writes the sheets press, each through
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
 * | `setRateNote` | the version's note saved, nothing repriced | puts the note it replaced back |
 *
 * No reason is asked (`undoNeedsReason: false`): nothing here takes anything from a skater. Nothing
 * optimistic: a landed write wakes the page's paced `season` read and the tab's `totals`
 * (`wakeLedgerReads`), so the table, the stats, the lane's tail and Health's dollars show it at once.
 * Words are relaxed and human; no dollar figure goes in an audit reason (the server keeps it in the
 * row's metadata, which only admins read).
 *
 * A viewer without ledger editing never sends (`canWrite`, from the one gate in `ledgerGates`): the
 * sheets draw no write control for them, and the path holds the line too.
 */

/** The five mutations, as this path calls them (a story or a test fakes them). */
export type LedgerServer = {
  addInvoice: (args: LedgerInvoiceDraft) => Promise<LedgerInvoiceReceipt>;
  changeInvoice: (args: LedgerInvoiceChange) => Promise<LedgerInvoiceReceipt>;
  deleteInvoice: (args: { invoiceId: Id<'ledgerInvoices'> }) => Promise<LedgerInvoiceReceipt>;
  setRate: (args: LedgerRateDraft) => Promise<LedgerRateReceipt>;
  setRateNote: (args: LedgerRateNoteDraft) => Promise<LedgerRateNoteReceipt>;
};

/** The real server: the mutations. */
export function useLedgerServer(): LedgerServer {
  const addInvoice = useMutation(api.ledger.addInvoice);
  const changeInvoice = useMutation(api.ledger.changeInvoice);
  const deleteInvoice = useMutation(api.ledger.deleteInvoice);
  const setRate = useMutation(api.ledger.setRate);
  const setRateNote = useMutation(api.ledger.setRateNote);
  return useMemo(
    () => ({ addInvoice, changeInvoice, deleteInvoice, setRate, setRateNote }),
    [addInvoice, changeInvoice, deleteInvoice, setRate, setRateNote],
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
  /**
   * Change only a version's note, in place (`note`: empty clears it). No version is added and
   * nothing reprices; a refusal (the same note, too long, a version taken back) is a toast.
   */
  setRateNote: (
    draft: LedgerRateNoteDraft,
    subject: { meter: LedgerMeterKey; kind: LedgerRateKind },
  ) => Promise<boolean>;
};

export function useLedgerWrites({
  server,
  announce,
  manager,
  canWrite = true,
}: {
  server: LedgerServer;
  announce: (receipt: Receipt) => Promise<void>;
  manager?: ToastManager;
  /**
   * Whether the viewer holds ledger editing (`machinery.ledger`). Without it nothing is ever sent —
   * the sheets draw no write control either; this is the path's own half of the gate.
   */
  canWrite?: boolean;
}): LedgerWrites {
  const options = useMemo(() => (manager !== undefined ? { manager } : {}), [manager]);

  /** The receipt after an invoice write lands, with its own audit row's Undo (no reason asked). */
  const receipt = useCallback(
    (
      title: string,
      description: string,
      subject: LedgerInvoiceSubject,
      sent: LedgerInvoiceReceipt,
    ) =>
      void announce({
        title,
        description,
        subject: subjectWords(subject),
        target: { targetType: 'ledgerInvoice', targetId: sent.invoiceId },
        actionId: sent.actionId,
        undoNeedsReason: false,
      }).catch(() => {}),
    [announce],
  );

  const addInvoice = useCallback(
    async (draft: LedgerInvoiceDraft, subject: LedgerInvoiceSubject) => {
      if (!canWrite) return null;
      const sent = await said(
        () => server.addInvoice(draft),
        (why) => ({ title: W.NOT_ADDED(subjectWords(subject)), description: why }),
        options,
      );
      if (!sent.landed) return null;
      wakeLedgerReads();
      receipt(W.INVOICE_ADDED, W.INVOICE_COUNTED, subject, sent.value);
      return sent.value.invoiceId;
    },
    [canWrite, server, options, receipt],
  );

  const changeInvoice = useCallback(
    async (change: LedgerInvoiceChange, subject: LedgerInvoiceSubject) => {
      if (!canWrite) return false;
      const sent = await said(
        () => server.changeInvoice(change),
        (why) => ({ title: W.NOT_CHANGED(subjectWords(subject)), description: why }),
        options,
      );
      if (!sent.landed) return false;
      wakeLedgerReads();
      receipt(W.INVOICE_CHANGED, W.INVOICE_CHANGE_COUNTED, subject, sent.value);
      return true;
    },
    [canWrite, server, options, receipt],
  );

  const deleteInvoice = useCallback(
    async (invoiceId: Id<'ledgerInvoices'>, subject: LedgerInvoiceSubject) => {
      if (!canWrite) return false;
      const sent = await said(
        () => server.deleteInvoice({ invoiceId }),
        (why) => ({ title: W.NOT_DELETED(subjectWords(subject)), description: why }),
        options,
      );
      if (!sent.landed) return false;
      wakeLedgerReads();
      receipt(W.INVOICE_DELETED, W.INVOICE_DELETED_LINE, subject, sent.value);
      return true;
    },
    [canWrite, server, options, receipt],
  );

  const setRate = useCallback(
    async (draft: LedgerRateDraft, subject: { meter: LedgerMeterKey; kind: LedgerRateKind }) => {
      if (!canWrite) return false;
      const label = W.METER_LABEL[subject.meter];
      const price = subject.kind === 'price';
      const sent = await said(
        () => server.setRate(draft),
        (why) => ({
          title: price ? W.PRICE_NOT_SET(label) : W.LIMIT_NOT_SET(label),
          description: why,
        }),
        options,
      );
      if (!sent.landed) return false;
      wakeLedgerReads();
      void announce({
        title: price ? W.PRICE_SET : W.LIMIT_SET,
        description: price ? W.repricedLine(sent.value.repriced) : W.LIMIT_SET_LINE,
        subject: label,
        target: { targetType: 'ledgerRate', targetId: sent.value.rateId },
        actionId: sent.value.actionId,
        undoNeedsReason: false,
      }).catch(() => {});
      return true;
    },
    [canWrite, server, options, announce],
  );

  const setRateNote = useCallback(
    async (
      draft: LedgerRateNoteDraft,
      subject: { meter: LedgerMeterKey; kind: LedgerRateKind },
    ) => {
      if (!canWrite) return false;
      const label = W.METER_LABEL[subject.meter];
      const sent = await said(
        () => server.setRateNote(draft),
        (why) => ({ title: W.NOTE_NOT_SAVED(label), description: why }),
        options,
      );
      if (!sent.landed) return false;
      wakeLedgerReads();
      void announce({
        title: W.NOTE_SAVED,
        description: W.NOTE_SAVED_LINE,
        subject: label,
        target: { targetType: 'ledgerRate', targetId: sent.value.rateId },
        actionId: sent.value.actionId,
        undoNeedsReason: false,
      }).catch(() => {});
      return true;
    },
    [canWrite, server, options, announce],
  );

  return useMemo(
    () => ({ addInvoice, changeInvoice, deleteInvoice, setRate, setRateNote }),
    [addInvoice, changeInvoice, deleteInvoice, setRate, setRateNote],
  );
}

/** A toast's subject: the bill and its month (*Convex · Sep 2026*). */
const subjectWords = ({ label, monthText }: LedgerInvoiceSubject): string =>
  `${label} · ${monthText}`;

/** The page's writes, wired: the real mutations and the console's receipts. */
export function useLiveLedgerWrites(): LedgerWrites {
  const server = useLedgerServer();
  const { announce } = useUndo();
  const { can } = useRole();
  return useLedgerWrites({ server, announce, canWrite: writesLedger(ledgerAccessOf(can)) });
}
