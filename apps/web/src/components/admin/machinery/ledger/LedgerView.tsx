import { currentSeason } from '@skating/core';
import { type ReactNode, useRef } from 'react';

import { SkeletonText } from '@/components/kit/skeleton';
import { cn } from '@/lib/utils';

import { useColumnsFit } from '../../shell/columnsFit';
import { DollarsByMonth } from './DollarsByMonth';
import { FreeTiers } from './FreeTiers';
import { InvoicesPane } from './InvoicesPane';
import { LedgerHead } from './LedgerHead';
import { LedgerStats } from './LedgerStats';
import type { LedgerCellAction, LedgerPageView } from './ledgerModel';
import * as L from './ledgerWords';
import { SpendByMonth } from './SpendByMonth';

/**
 * **Machinery › Cost ledger, drawn** (board 6.1, 1440 × 1240) — the sidebar the frame hands it, then
 * the page (the head with *Add invoice*, *Rates* and the season picker; the three stats; *Dollars ·
 * by month*; *Spend · by month*; *Free tiers*) and the right pane (the *Invoices* list, or the
 * invoice sheet the route hands in), with the Rates sheet over it all when open. Pure: every fact
 * arrives in `page`.
 *
 * **The narrow rule** (`useColumnsFit`, the console's one): below the lanes, the page's own width and
 * the pane, everything stacks — the sidebar, the page, then the pane. Nothing scrolls sideways but a
 * wide table inside its own section.
 */

export type LedgerPageState =
  /** No `machinery.read`: the withheld state — nothing was read and nothing is toasted. */
  | { kind: 'withheld' }
  | { kind: 'loading' }
  /** The season read failed with nothing held: its toast is said; the place stays empty. */
  | { kind: 'failed' }
  | { kind: 'view'; view: LedgerPageView };

/** Where a press on the page goes. */
export type LedgerInvoiceTo =
  | { invoice: string }
  | { cell: string }
  | { add: { provider?: string; month?: string } };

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
  onInvoice?: (to: LedgerInvoiceTo) => void;
  /** Clear the *Invoices* list's narrowing (`cell=`). */
  onShowAll?: () => void;
  /** The season the URL names, for the head while nothing is held. */
  season?: number;
  now: number;
  timeZone?: string;
  className?: string;
};

/** The columns: the lanes, the page's own width and the pane; below their sum, one column. */
const COLUMNS = ['--size-lanes', '--size-ledger', '--size-ledger-pane'] as const;

export function LedgerView({
  sidebar,
  page,
  invoiceSheet,
  ratesSheet,
  onRates,
  onSeason,
  onInvoice,
  onShowAll,
  season,
  now,
  timeZone,
  className,
}: LedgerViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const narrow = !useColumnsFit(root, COLUMNS);
  const onAdd = () => onInvoice?.({ add: {} });
  const onCell = (action: LedgerCellAction) =>
    onInvoice?.(
      action.kind === 'open'
        ? { invoice: action.invoiceId }
        : action.kind === 'list'
          ? { cell: `${action.month}.${action.column}` }
          : { add: { provider: action.provider, month: action.month } },
    );
  const shownSeason = page.kind === 'view' ? page.view.season : (season ?? currentSeason(now));

  return (
    <div
      ref={root}
      data-slot="ledger-page"
      data-state={page.kind}
      data-narrow={narrow ? '' : undefined}
      className={cn(
        'h-full min-h-0 [--size-ledger-pane:24.375rem] [--size-ledger:40rem]',
        narrow
          ? 'flex flex-col overflow-x-hidden overflow-y-auto'
          : 'grid grid-cols-[var(--size-lanes)_minmax(0,1fr)_var(--size-ledger-pane)]',
        className,
      )}
    >
      <section
        data-pane="lanes"
        aria-label="Lanes"
        className={cn(
          'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
          narrow ? 'shrink-0 border-b' : 'border-r',
        )}
      >
        {sidebar}
      </section>
      <main
        aria-label={L.LEDGER_TITLE}
        className={cn('flex min-h-0 min-w-0 flex-col', !narrow && 'overflow-y-auto')}
      >
        {page.kind === 'withheld' ? (
          <div
            data-slot="ledger-withheld"
            className="flex flex-col gap-(--space-3) px-gutter pt-(--space-5)"
          >
            <h1 className="m-0 text-disp leading-none font-semibold tracking-disp text-fg uppercase">
              {L.LEDGER_TITLE}
            </h1>
            <p className="m-0 pt-(--space-2) text-row leading-none font-medium text-fg1">
              {L.WITHHELD_TITLE}
            </p>
            <p className="m-0 text-assist leading-body text-fg3">{L.WITHHELD_LINE}</p>
          </div>
        ) : page.kind === 'view' ? (
          <>
            <LedgerHead
              updatedText={page.view.updatedText}
              season={shownSeason}
              now={now}
              {...(timeZone !== undefined && { timeZone })}
              onRates={onRates}
              onSeason={onSeason}
            />
            <LedgerStats view={page.view} onAdd={onAdd} onRates={onRates} />
            <DollarsByMonth view={page.view} onCell={onCell} />
            <SpendByMonth bars={page.view.spend} empty={page.view.empty} />
            <FreeTiers rows={page.view.freeTiers} />
          </>
        ) : (
          <>
            <LedgerHead
              updatedText={null}
              season={shownSeason}
              now={now}
              {...(timeZone !== undefined && { timeZone })}
              onRates={onRates}
              onSeason={onSeason}
            />
            {page.kind === 'loading' ? (
              <div
                data-slot="ledger-loading"
                aria-busy="true"
                className="flex flex-col gap-(--space-3) px-gutter pt-(--space-4)"
              >
                <SkeletonText className="text-stat" width="30%" />
                <SkeletonText className="text-body" width="70%" />
                <SkeletonText className="text-body" width="55%" />
              </div>
            ) : (
              <div data-slot="ledger-failed" className="px-gutter pt-(--space-4)" />
            )}
          </>
        )}
      </main>
      {page.kind !== 'withheld' && (
        <aside
          data-pane="ledger-pane"
          aria-label={L.LEDGER_SECTIONS.invoices}
          className={cn(
            'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
            narrow ? 'shrink-0 border-t' : 'border-l',
          )}
        >
          {page.kind === 'view' &&
            (invoiceSheet ?? (
              <InvoicesPane
                view={page.view}
                onOpen={(invoice) => onInvoice?.({ invoice })}
                onAdd={onAdd}
                onShowAll={onShowAll}
              />
            ))}
        </aside>
      )}
      {ratesSheet}
    </div>
  );
}
