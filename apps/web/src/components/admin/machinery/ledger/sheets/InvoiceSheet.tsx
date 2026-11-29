import type { LedgerMonth, LedgerProviderKey } from '@skating/core';

import type { LedgerAccess } from '../ledgerGates';
import type { LedgerInvoiceView } from '../ledgerTypes';
import type { LedgerWrites } from '../useLedgerWrites';

/**
 * **Add an invoice / Edit invoice** (boards *6.1 | Add Invoice*, *6.1 | Edit Invoice*) — the page's
 * right pane while `?invoice=` is set, in place of the *Invoices* list. W12 owns this file and keeps
 * its props.
 *
 * The form (ruling 3, D361, D363): provider (core's fixed list with *Other*, which asks a name and
 * whether it runs the app or is tooling), month (none after this one), amount in dollars typed as is
 * (sent as integer cents), *covers N months* (1–36, spread evenly), invoice number and note, both
 * optional. **No bill link, no file, no "drop the PDF"**, and no *native unit* row (it folds into the
 * note). Edit adds *Delete*, and the invoice's history (`ledger.history`, `{ kind: 'invoice' }`), each
 * line naming its author. *Add* shows every invoice's history (`{ kind: 'invoices' }`).
 *
 * With `read` access, Edit draws the invoice and its history read-only — no field, no button; Add is
 * never mounted (the page drops `invoice=new`). Every refusal is the write path's toast.
 *
 * PLACEHOLDER (B01-8f-2 seams): draws only its title until W12 lands.
 */
export type InvoiceSheetMode =
  | { kind: 'add'; provider?: LedgerProviderKey; month?: LedgerMonth }
  /** `invoice: null` — the id isn't a live invoice of this season (deleted, or another season). */
  | { kind: 'edit'; invoiceId: string; invoice: LedgerInvoiceView | null };

export type InvoiceSheetProps = {
  mode: InvoiceSheetMode;
  access: LedgerAccess;
  writes: LedgerWrites;
  /** The season shown: its months bound the month picker's default. */
  season: number;
  now: number;
  timeZone?: string;
  /** Back to the *Invoices* list (Cancel, Discard, Esc, after a delete). */
  onClose: () => void;
  /** After an add lands: open the new invoice (or close; W12's call). */
  onSaved?: (invoiceId: string) => void;
};

export function InvoiceSheet({ mode }: InvoiceSheetProps) {
  return (
    <section data-slot="ledger-invoice-sheet" data-mode={mode.kind} aria-label="Invoice">
      PLACEHOLDER
    </section>
  );
}
