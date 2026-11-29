import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';

import type { LedgerCellAction, LedgerCellModel, LedgerPageView } from './ledgerModel';
import * as L from './ledgerWords';

/**
 * ***Dollars · by month*** (board 6.1): the season's months as rows (the current one *so far*, the
 * months to come drawn empty unless a bill spread across them), a column for each provider with
 * spend this season under its use, each headed by how it was counted, and the *Season* row.
 *
 * A cell counts what the ledger counts: an invoice replaces the estimate, and the estimate stays
 * visible beside it in the faint ink (ruling 1). For a holder of ledger editing a cell is a button —
 * the invoice it holds, the list of several (Ma133), or *Add an invoice* filled with its provider and
 * month; for anyone else it is a figure, never a button.
 *
 * Kit candidate (`DollarCell`): a figure with its estimate beside it, as a button or not.
 */
export function DollarsByMonth({
  view,
  onCell,
}: {
  view: Pick<LedgerPageView, 'columns' | 'rows' | 'seasonRow' | 'empty' | 'bothUses' | 'truncated'>;
  onCell?: ((action: LedgerCellAction) => void) | undefined;
}) {
  const { columns, rows, seasonRow, bothUses } = view;
  const toolingStart = columns.findIndex((c) => c.use === 'tooling');
  const divided = (i: number) => bothUses && i === toolingStart;
  return (
    <Section
      data-slot="ledger-dollars"
      title={L.LEDGER_SECTIONS.dollars}
      className="px-gutter pt-(--space-6)"
    >
      {view.truncated && (
        <p data-slot="ledger-truncated" className="m-0 text-assist leading-body text-warn">
          {L.TRUNCATED}
        </p>
      )}
      {columns.length === 0 && (
        <p data-slot="ledger-no-columns" className="m-0 text-assist leading-body text-fg3">
          {L.NO_COLUMNS}
        </p>
      )}
      <div className="-mx-gutter min-w-0 overflow-x-auto">
        <table
          data-slot="ledger-table"
          className="w-full min-w-max border-collapse text-left [&_td]:py-0 [&_th]:py-0"
        >
          <thead>
            {bothUses && (
              <tr data-slot="ledger-uses">
                <td />
                {(['running', 'tooling'] as const).map((use) => {
                  const span = columns.filter((c) => c.use === use).length;
                  return (
                    <th
                      key={use}
                      colSpan={span}
                      scope="colgroup"
                      className={cn(
                        'pb-(--space-1_5) text-right text-kick leading-none font-medium tracking-kick text-fg3 uppercase',
                        use === 'tooling' && 'border-0 border-l border-solid border-line',
                      )}
                    >
                      {L.USE_HEAD[use]}
                    </th>
                  );
                })}
                <td className="border-0 border-l border-solid border-line" />
              </tr>
            )}
            <tr className="h-[1.9rem] align-bottom">
              <th
                scope="col"
                className="border-0 border-b border-solid border-line2 ps-gutter pb-(--space-2) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
              >
                {L.MONTH}
              </th>
              {columns.map((c, i) => (
                <th
                  key={c.column}
                  scope="col"
                  data-slot="ledger-column"
                  data-column={c.column}
                  className={cn(
                    'border-0 border-b border-solid border-line2 ps-(--space-2_5) pb-(--space-1) text-right align-bottom',
                    divided(i) && 'border-l border-l-line',
                  )}
                >
                  <span className="ms-auto block max-w-[6rem] text-kick leading-(--lead-snug) font-medium tracking-kick text-balance text-fg3 uppercase">
                    {c.label}
                  </span>
                  <span className="block pt-(--space-1) text-mono-sm leading-none whitespace-nowrap text-fg3">
                    {c.sub}
                  </span>
                </th>
              ))}
              <th
                scope="col"
                className="border-0 border-b border-l border-solid border-line2 border-l-line ps-(--space-3) pe-gutter pb-(--space-2) text-right text-kick w-px whitespace-nowrap leading-none font-medium tracking-kick text-fg3 uppercase"
              >
                {L.TOTAL}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.month}
                data-slot="ledger-row"
                data-month={row.month}
                data-to-come={row.toCome ? '' : undefined}
                className={row.toCome ? 'h-[1.625rem]' : 'h-[1.875rem]'}
              >
                <th
                  scope="row"
                  className={cn(
                    'border-0 border-b border-dotted border-line ps-gutter text-row leading-none font-medium whitespace-nowrap',
                    row.toCome ? 'text-fg3' : 'text-fg',
                  )}
                >
                  {row.label}
                  {row.soFar && (
                    <span className="ms-(--space-1_5) text-mono-sm font-normal text-fg3">
                      {L.SO_FAR}
                    </span>
                  )}
                </th>
                {row.cells.map((cell, i) => (
                  <td
                    key={cell.column}
                    className={cn(
                      'border-0 border-b border-dotted border-line ps-(--space-2_5) text-right',
                      divided(i) && 'border-l border-l-line border-l-solid',
                    )}
                  >
                    <DollarCell cell={cell} onCell={onCell} />
                  </td>
                ))}
                <td
                  data-slot="ledger-month-total"
                  className="border-0 border-b border-l border-dotted border-l-solid border-line ps-(--space-3) pe-gutter text-right font-(family-name:--family-mono) text-assist leading-none text-fg tabular-nums"
                >
                  {row.totalText}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr data-slot="ledger-season-row" className="h-[2.125rem]">
              <th
                scope="row"
                className="border-0 border-t border-solid border-line2 ps-gutter text-kick leading-none font-semibold tracking-kick text-fg uppercase"
              >
                {L.SEASON_ROW}
              </th>
              {seasonRow.cells.map((text, i) => (
                <td
                  // biome-ignore lint/suspicious/noArrayIndexKey: one cell per column, in the columns' order.
                  key={i}
                  className={cn(
                    'border-0 border-t border-solid border-line2 ps-(--space-2_5) text-right font-(family-name:--family-mono) text-assist leading-none font-medium text-fg tabular-nums',
                    divided(i) && 'border-l border-l-line',
                  )}
                >
                  {text}
                </td>
              ))}
              <td
                data-slot="ledger-season-total"
                className="border-0 border-t border-l border-solid border-line2 border-l-line ps-(--space-3) pe-gutter text-right font-(family-name:--family-mono) text-assist leading-none font-medium text-fg tabular-nums"
              >
                {seasonRow.totalText}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Section>
  );
}

/**
 * One provider-month: what it counts, with the estimate an invoice replaced beside it; a button for
 * an editor (boxed where it holds an invoice, a hover box on a dash), plain text otherwise.
 */
export function DollarCell({
  cell,
  onCell,
}: {
  cell: LedgerCellModel;
  onCell?: ((action: LedgerCellAction) => void) | undefined;
}) {
  const figure = (
    <span
      data-slot="ledger-cell-figure"
      className={cn(
        'font-(family-name:--family-mono) text-assist leading-none tabular-nums',
        cell.counted === null ? 'text-fg-disabled' : 'text-fg1',
      )}
    >
      {cell.text}
    </span>
  );
  const beside = cell.besideText !== null && (
    <span
      data-slot="ledger-cell-estimate"
      title={L.estimateBesideTitle(cell.besideText)}
      className="me-(--space-1) font-(family-name:--family-mono) text-mono-sm leading-none whitespace-nowrap text-fg3 tabular-nums"
    >
      {L.estimateBeside(cell.besideText)}
    </span>
  );
  const common = {
    'data-slot': 'ledger-cell',
    'data-month': cell.month,
    'data-column': cell.column,
    'data-counted': cell.counted ?? undefined,
  } as const;
  if (cell.action === null) {
    return (
      <span {...common} className="inline-flex items-center justify-end whitespace-nowrap">
        {beside}
        {figure}
      </span>
    );
  }
  const action = cell.action;
  return (
    <span className="inline-flex items-center justify-end whitespace-nowrap">
      {beside}
      <button
        type="button"
        {...common}
        data-action={action.kind}
        aria-label={cell.actionLabel ?? undefined}
        onClick={() => onCell?.(action)}
        className={cn(
          'inline-flex h-[1.25rem] min-w-[3.25rem] cursor-pointer items-center justify-end rounded-control border border-solid bg-transparent px-[0.3125rem] outline-none',
          'focus-visible:shadow-focus',
          cell.invoices > 0
            ? 'border-line2 hover:border-fg3'
            : 'border-transparent hover:border-line2',
        )}
      >
        {figure}
      </button>
    </span>
  );
}
