import { Button } from '@/components/kit/button';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';

import type { LedgerPageView, LedgerStat } from './ledgerModel';
import * as L from './ledgerWords';

/**
 * The three stats (board 6.1): *This season* with its *invoiced · estimated* split; the month so far
 * with its estimate's pace; the largest provider and its share. An empty ledger draws each with a
 * dash and what it waits for — never a `$0.00` — and invites the first invoice and the first price
 * (only a holder of ledger editing gets the buttons).
 */
export function LedgerStats({
  view,
  onAdd,
  onRates,
}: {
  view: Pick<LedgerPageView, 'stats' | 'empty' | 'access'>;
  onAdd?: (() => void) | undefined;
  onRates?: (() => void) | undefined;
}) {
  const { stats } = view;
  return (
    <div
      data-slot="ledger-stats"
      className="flex flex-col gap-(--space-4) border-0 border-b border-solid border-line px-gutter pt-(--space-3_5) pb-(--space-3_5)"
    >
      <StatGrid
        columns={3}
        ruled={false}
        style={{ gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr) max-content' }}
      >
        <Stat key="season" slot="ledger-stat-season" stat={stats.season} />
        <Stat key="month" slot="ledger-stat-month" stat={stats.month} />
        <Stat key="largest" slot="ledger-stat-largest" stat={stats.largest} />
      </StatGrid>
      {view.empty && (
        <div
          data-slot="ledger-empty"
          className="flex flex-col gap-(--space-2_5) border-0 border-t border-dotted border-line pt-(--space-3_5)"
        >
          <p className="m-0 text-row leading-none font-medium text-fg">{L.EMPTY_TITLE}</p>
          <p className="m-0 max-w-[40rem] text-assist leading-body text-fg3">
            {view.access === 'write' ? L.EMPTY_LINE_WRITE : L.EMPTY_LINE_READ}
          </p>
          {view.access === 'write' && (
            <span className="flex gap-(--space-3) pt-(--space-1)">
              <Button variant="primary" size="sm" data-slot="ledger-first-invoice" onClick={onAdd}>
                {L.ADD_FIRST_INVOICE}
              </Button>
              <Button size="sm" data-slot="ledger-first-price" onClick={onRates}>
                {L.SET_FIRST_PRICE}
              </Button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ stat, slot }: { stat: LedgerStat; slot: string }) {
  return (
    <StatTile
      data-slot={slot}
      label={stat.label}
      value={stat.value}
      sub={stat.sub}
      {...(stat.tone === 'dim' && { tone: 'dim' as const })}
    />
  );
}
