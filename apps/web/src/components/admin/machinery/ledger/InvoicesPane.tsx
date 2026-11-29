import { Button } from '@/components/kit/button';

import type { LedgerPageView } from './ledgerModel';
import * as L from './ledgerWords';

/**
 * The right pane's ***Invoices*** (board 6.1): the season's live invoices, newest month first, each
 * card its provider, its months, its amount, its note and who entered it (named to every admin, D227
 * amended) — no bill link and no file (ruling 3). A card opens the invoice: Edit invoice for a holder
 * of ledger editing, the read-only detail otherwise. Narrowed to one provider-month by `cell=` (a cell
 * holding several invoices, Ma133), with *Show all*. A truncated season says some aren't listed.
 */
export function InvoicesPane({
  view,
  onOpen,
  onAdd,
  onShowAll,
}: {
  view: Pick<LedgerPageView, 'invoices' | 'invoiceCount' | 'narrowed' | 'truncated' | 'access'>;
  onOpen?: ((invoiceId: string) => void) | undefined;
  onAdd?: (() => void) | undefined;
  onShowAll?: (() => void) | undefined;
}) {
  const write = view.access === 'write';
  return (
    <div data-slot="ledger-invoices" className="flex min-h-0 flex-col">
      <div className="flex h-[2.25rem] shrink-0 items-center gap-(--space-3) border-0 border-b border-solid border-line px-gutter">
        <h2 className="m-0 text-assist leading-none font-medium tracking-kick text-fg uppercase">
          {L.LEDGER_SECTIONS.invoices}
        </h2>
        <span
          data-slot="ledger-invoice-count"
          className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase"
        >
          {L.invoicesThisSeason(view.invoiceCount)}
        </span>
      </div>
      <div className="flex min-h-0 flex-col overflow-y-auto px-gutter pt-(--space-2) pb-(--space-6)">
        {view.narrowed !== null && (
          <div
            data-slot="ledger-invoices-narrowed"
            className="flex items-center gap-(--space-3) border-0 border-b border-solid border-line2 py-(--space-2_5)"
          >
            <span className="min-w-0 flex-1 truncate text-assist leading-none font-medium text-fg1">
              {L.narrowedTo(view.narrowed.label, view.narrowed.monthText)}
            </span>
            <Button size="row" data-slot="ledger-show-all" onClick={onShowAll}>
              {L.SHOW_ALL}
            </Button>
          </div>
        )}
        {view.truncated && (
          <p
            data-slot="ledger-invoices-truncated"
            className="m-0 py-(--space-2_5) text-assist leading-body text-warn"
          >
            {L.INVOICES_TRUNCATED}
          </p>
        )}
        {view.invoices.length === 0 ? (
          <div data-slot="ledger-invoices-none" className="flex flex-col gap-(--space-3) py-(--space-3_5)">
            <p className="m-0 text-assist leading-body text-fg3">
              {view.narrowed !== null
                ? L.NO_INVOICES_CELL
                : write
                  ? L.NO_INVOICES_WRITE
                  : L.NO_INVOICES_READ}
            </p>
            {write && view.narrowed === null && (
              <span>
                <Button size="sm" data-slot="ledger-pane-add" onClick={onAdd}>
                  {L.ADD_FIRST_INVOICE}
                </Button>
              </span>
            )}
          </div>
        ) : (
          <ul className="m-0 list-none p-0">
            {view.invoices.map((card) => (
              <li key={card.id} className="border-0 border-b border-dotted border-line">
                <button
                  type="button"
                  data-slot="ledger-invoice-card"
                  data-invoice={card.id}
                  onClick={() => onOpen?.(card.id)}
                  className="flex w-full cursor-pointer flex-col gap-(--space-2) border-0 bg-transparent py-(--space-3) text-left outline-none hover:bg-lift-05 focus-visible:shadow-focus"
                >
                  <span className="flex w-full items-baseline gap-(--space-2)">
                    <span className="text-body leading-none font-medium text-fg">{card.label}</span>
                    <span className="min-w-0 flex-1 truncate text-assist leading-none text-fg3">
                      {card.monthText}
                    </span>
                    <span className="font-(family-name:--family-mono) text-row leading-none font-medium text-fg tabular-nums">
                      {card.amountText}
                    </span>
                  </span>
                  <span className="text-assist leading-snug text-fg2">{card.sub}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
