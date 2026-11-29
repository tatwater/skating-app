import type { ReactNode } from 'react';

import type { LedgerPageView } from './ledgerModel';
import * as L from './ledgerWords';

/**
 * **Machinery › Cost ledger, drawn** (board 6.1) — the sidebar the frame hands it, then the page (the
 * head with *Rates* and the season picker, the three stats, *Dollars · by month*, *Spend · by month*,
 * *Free tiers*) and the right pane (the *Invoices* list, or the invoice sheet the route hands in),
 * with the Rates sheet over it all when open. Pure: every fact arrives in `page`.
 *
 * W11 owns this file. PLACEHOLDER (B01-8f-2 seams): the head and one labeled empty slot per section.
 */

export type LedgerPageState =
  /** No `machinery.read`: the withheld state — nothing was read and nothing is toasted. */
  | { kind: 'withheld' }
  | { kind: 'loading' }
  /** The season read failed with nothing held: its toast is said; the place stays empty. */
  | { kind: 'failed' }
  | { kind: 'view'; view: LedgerPageView };

export type LedgerViewProps = {
  sidebar: ReactNode;
  page: LedgerPageState;
  /** The right pane's invoice sheet while `?invoice=` is set; else the page draws its *Invoices*. */
  invoiceSheet?: ReactNode;
  /** The Rates sheet (with Change rate) while `?rates=1`. */
  ratesSheet?: ReactNode;
  /** Open the Rates sheet (the head's *Rates*). */
  onRates?: () => void;
  /** A season chosen in the head's picker (`undefined`: the current one). */
  onSeason?: (season: number | undefined) => void;
  /** Open an invoice, a cell's invoices, or Add an invoice (a cell or the pane pressed). */
  onInvoice?: (
    to: { invoice: string } | { cell: string } | { add: { provider?: string; month?: string } },
  ) => void;
  now: number;
  timeZone?: string;
  className?: string;
};

export function LedgerView({
  sidebar,
  page,
  invoiceSheet,
  ratesSheet,
  className,
}: LedgerViewProps) {
  if (page.kind === 'withheld') {
    return (
      <div data-slot="ledger-page" data-state="withheld" className={className}>
        <p>{L.WITHHELD_TITLE}</p>
        <p>{L.WITHHELD_LINE}</p>
      </div>
    );
  }
  return (
    <div data-slot="ledger-page" data-state={page.kind} className={className}>
      {sidebar}
      <main>
        <h1>{L.LEDGER_TITLE}</h1>
        {Object.entries(L.LEDGER_SECTIONS).map(([key, title]) => (
          <section key={key} data-slot={`ledger-${key}`} aria-label={title} />
        ))}
      </main>
      {invoiceSheet}
      {ratesSheet}
    </div>
  );
}
