import { Meter } from '@/components/kit/meter';
import { Section } from '@/components/kit/section-slug';

import type { LedgerFreeTierRow } from './ledgerModel';
import * as L from './ledgerWords';

/**
 * ***Free tiers*** (board 6.1): one row per meter with a typed limit — its unit, its month, its
 * season, and its figure against the limit, drawn the way the provider enforces it (`ledgerLimits`):
 * a day's limit against today, a month's against the month, a stored limit against the newest level,
 * a minute's or an hour's in words only. A meter with no typed limit has **no row and no bar**; R2 is
 * absent until it has a reading. The bar turns amber from 70 % of the limit and red at it (the
 * console's line).
 *
 * Kit candidate (`FreeTierRow`): a figure against a typed limit, or words where none can be drawn.
 */
export function FreeTiers({ rows }: { rows: readonly LedgerFreeTierRow[] }) {
  // The month's name heads the column only when every row's figure is that month's: a meter quiet
  // this month shows its latest month's figure (its cell's title names it) under a plain *Month*.
  const first = rows[0]?.monthLabel;
  const monthHead =
    first !== undefined && rows.every((r) => r.monthLabel === first) ? first : L.MONTH;
  return (
    <Section
      data-slot="ledger-free-tiers"
      title={L.LEDGER_SECTIONS.freeTiers}
      className="px-gutter pt-(--space-8) pb-(--space-8)"
    >
      {rows.length === 0 ? (
        <p data-slot="ledger-free-none" className="m-0 text-assist leading-body text-fg3">
          {L.FREE_TIERS_NONE}
        </p>
      ) : (
        <div className="-mx-gutter min-w-0 overflow-x-auto">
          <table className="w-full min-w-max border-collapse text-left [&_td]:py-0 [&_th]:py-0">
            <thead>
              <tr className="h-[1.375rem] align-top">
                {[L.PROVIDER, L.UNIT, monthHead, L.SEASON_COL, L.AGAINST_LIMIT].map((h, i) => (
                  <th
                    key={h}
                    scope="col"
                    className={[
                      'border-0 border-b border-solid border-line2 text-kick leading-none font-medium tracking-kick whitespace-nowrap text-fg3 uppercase',
                      i === 0 ? 'ps-gutter' : 'ps-(--space-4)',
                      i === 2 || i === 3 ? 'text-right' : '',
                      i === 4 ? 'pe-gutter' : '',
                    ].join(' ')}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.meter}
                  data-slot="ledger-free-row"
                  data-meter={row.meter}
                  className="h-[2.125rem]"
                >
                  <th
                    scope="row"
                    className="border-0 border-b border-dotted border-line ps-gutter text-row leading-none font-medium whitespace-nowrap text-fg"
                  >
                    {row.provider}
                  </th>
                  <td className="border-0 border-b border-dotted border-line ps-(--space-4) text-assist leading-none whitespace-nowrap text-fg3">
                    {row.unit}
                  </td>
                  <td
                    title={row.monthLabel}
                    className="border-0 border-b border-dotted border-line ps-(--space-4) text-right font-(family-name:--family-mono) text-assist leading-none text-fg1 tabular-nums"
                  >
                    {row.monthText}
                  </td>
                  <td
                    {...(row.seasonIsLevel && { title: L.LEVEL_SEASON_TITLE })}
                    className="border-0 border-b border-dotted border-line ps-(--space-4) text-right font-(family-name:--family-mono) text-assist leading-none text-fg1 tabular-nums"
                  >
                    {row.seasonText}
                  </td>
                  <td className="border-0 border-b border-dotted border-line ps-(--space-4) pe-gutter">
                    <span
                      data-slot="ledger-free-limit"
                      className="flex items-center gap-(--space-2_5) whitespace-nowrap"
                    >
                      {row.limit.value !== null && (
                        <span className="block w-[7.5rem] shrink-0">
                          <Meter
                            data-slot="ledger-free-meter"
                            aria-label={row.limit.text}
                            value={Math.min(row.limit.value, row.limit.max)}
                            min={0}
                            max={row.limit.max}
                            tone={row.limit.tone}
                          />
                        </span>
                      )}
                      <span className="text-assist leading-none text-fg3">{row.limit.text}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.flatMap((row) =>
            row.providerNote === null
              ? []
              : [
                  <p
                    key={row.meter}
                    data-slot="ledger-free-provider-count"
                    className="m-0 mt-(--space-3) px-gutter text-assist leading-body text-fg3"
                  >
                    {row.providerNote}
                  </p>,
                ],
          )}
        </div>
      )}
    </Section>
  );
}
