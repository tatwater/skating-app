import { type LedgerMonth, ledgerMonthStartMs } from '@skating/core';
import type { ReactElement } from 'react';

import { Section } from '@/components/kit/section-slug';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { centsWords, changedWhen } from '../frame/ledgerFrame';
import type { MeterLimitFacts } from '../ledgerLimits';
import { ledgerHref } from '../ledgerSearch';
import { LimitedMeter } from '../weather/WeatherHead';
import * as W from '../weather/weatherWords';
import type { QuotaCellView, QuotaDollars, QuotasLedgerView } from './healthModel';
import { GoLink, type LinkTo } from './healthParts';
import * as H from './healthWords';

/**
 * ***Quotas & spend*** (board 6.0) — the meters against the limits the founder typed in the Cost
 * ledger, and this month's dollars where a price or an invoice exists:
 *
 * - **Open-Meteo** today and **OpenRouteService** today, each on a bar only against its typed limit
 *   (a day's against today, a month's against the month so far, a minute's or hour's in words); none
 *   typed, the count alone and *No free limit entered* (with *Enter one* for an editor).
 * - **Resend** and **R2** only once priced (R2 only with a reading), each its month's dollars. R2's
 *   cell is labeled *Cloudflare*: its dollars are Cloudflare's whole column of the ledger, so a bill
 *   for anything else Cloudflare sells counts there too; its stored bytes and limit stay R2's.
 * - **Fly**: this month's dollars when priced or invoiced, its machine-minutes under them; else its
 *   machine-minutes this season alone — never a `$0`.
 *
 * Dollars and *Cost ledger →* are for a viewer who sees dollars (`seesDollars`); anyone else reads
 * *Quotas* with the quantities alone. Dollars come from the six-hourly rollup, and the section says
 * when a month last changed — never live dollars.
 */
export function Quotas({
  cells,
  ledger,
  linkTo,
  narrow = false,
  now,
  timeZone,
}: {
  cells: readonly QuotaCellView[];
  ledger: QuotasLedgerView;
  linkTo: LinkTo;
  narrow?: boolean;
  /** The instant *last changed* is read against: a time today, else a day and a time. */
  now: number;
  timeZone?: string;
}) {
  const ratesLink = (limit: MeterLimitFacts) =>
    ledger.typesLimits && limit.kind === 'none'
      ? linkTo(ledgerHref({ rates: true, rate: `${limit.meter}.limit` }))
      : null;
  return (
    <Section
      data-slot="health-quotas"
      title={ledger.seesDollars ? H.QUOTAS_AND_SPEND : H.HEALTH_SECTIONS.quotas}
      {...(ledger.seesDollars && {
        end: (
          <GoLink
            href={ledgerHref()}
            label={H.COST_LEDGER}
            linkTo={linkTo}
            slot="health-cost-ledger"
          />
        ),
      })}
    >
      <StatGrid
        columns={narrow ? 1 : cells.length}
        data-slot="health-quota-cells"
        style={
          narrow
            ? undefined
            : {
                gridTemplateColumns: `minmax(0, 1.7fr) repeat(${cells.length - 1}, minmax(0, 1fr))`,
              }
        }
      >
        {cells.map((cell) => (
          <QuotaCell key={cell.id} cell={cell} ratesLink={ratesLink} />
        ))}
      </StatGrid>
      {ledger.changedAt !== null && (
        <p
          data-slot="health-quotas-fresh"
          className="m-0 pt-(--space-3) text-assist leading-none text-fg3"
        >
          {H.lastChanged(changedWhen(ledger.changedAt, now, timeZone))}
        </p>
      )}
    </Section>
  );
}

const count = (n: number) => n.toLocaleString('en-US');

/** The ledger's month (`YYYY-MM`, UTC) by name: *October*. */
const monthName = (month: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(
    ledgerMonthStartMs(month as LedgerMonth),
  );

/** A count's month of dollars, under its other lines. */
function DollarsLine({ dollars }: { dollars: QuotaDollars | null }) {
  if (dollars === null) return null;
  return (
    <span data-slot="quota-dollars">
      {H.monthDollars(centsWords(dollars.cents), dollars.counted)}
    </span>
  );
}

const NO_LINK = () => null;

export function QuotaCell({
  cell,
  ratesLink = NO_LINK,
}: {
  cell: QuotaCellView;
  /** *Enter one*'s link for a meter with no typed limit, or `null` (none drawn). */
  ratesLink?: (limit: MeterLimitFacts) => ReactElement | null;
}) {
  switch (cell.id) {
    case 'openMeteo':
      return (
        <StatTile
          data-slot="health-quota-open-meteo"
          label={W.METER}
          value={cell.today === null ? '—' : count(cell.today)}
          unit={W.WEIGHTED_CALLS}
          {...(cell.meter.tone !== 'default' && { tone: cell.meter.tone })}
          sub={
            <span className="flex flex-col gap-(--space-1_5)">
              <LimitedMeter
                limit={cell.meter.limit}
                provider={W.OPEN_METEO}
                ratesLink={ratesLink(cell.meter.limit)}
                slot="health-meter"
                barClassName="max-w-[22.5rem]"
              />
              {cell.meter.history && (
                <span data-slot="health-meter-history">
                  {W.meterHistoryLine(cell.meter.yesterday, cell.meter.peak)}
                </span>
              )}
              <DollarsLine dollars={cell.dollars} />
            </span>
          }
        />
      );
    case 'ors':
      return (
        <StatTile
          data-slot="health-quota-ors"
          label={H.ORS}
          value={cell.today === null ? '—' : count(cell.today)}
          unit={H.REQUESTS}
          {...(cell.limit.kind === 'bar' &&
            cell.limit.tone !== 'default' && { tone: cell.limit.tone })}
          sub={
            <span className="flex flex-col gap-(--space-1_5)">
              <LimitedMeter
                limit={cell.limit}
                provider={H.ORS_PROVIDER}
                ratesLink={ratesLink(cell.limit)}
                slot="health-ors-meter"
              />
              <span>
                {cell.busiest === null
                  ? H.ORS_SUB
                  : `${H.ORS_SUB} · ${H.orsBusiest(cell.busiest).toLowerCase()}`}
              </span>
              <DollarsLine dollars={cell.dollars} />
            </span>
          }
        />
      );
    case 'resend':
      return (
        <StatTile
          data-slot="health-quota-resend"
          label={H.monthCell(H.RESEND, monthName(cell.dollars.month))}
          value={centsWords(cell.dollars.cents)}
          sub={
            <span className="flex flex-col gap-(--space-1_5)">
              <span>{H.resendSub(cell.dollars.counted, cell.emails)}</span>
              <LimitedMeter
                limit={cell.limit}
                provider={H.RESEND}
                ratesLink={ratesLink(cell.limit)}
                slot="health-resend-meter"
              />
            </span>
          }
        />
      );
    case 'r2':
      return (
        <StatTile
          data-slot="health-quota-r2"
          label={H.monthCell(H.CLOUDFLARE, monthName(cell.dollars.month))}
          value={centsWords(cell.dollars.cents)}
          sub={
            <span className="flex flex-col gap-(--space-1_5)">
              <span>{H.r2Sub(cell.dollars.counted, cell.gb)}</span>
              <LimitedMeter
                limit={cell.limit}
                provider={H.R2}
                ratesLink={ratesLink(cell.limit)}
                slot="health-r2-meter"
              />
            </span>
          }
        />
      );
    case 'fly':
      if (cell.dollars !== null) {
        return (
          <StatTile
            data-slot="health-quota-fly"
            label={H.monthCell(H.FLY_PROVIDER, monthName(cell.dollars.month))}
            value={centsWords(cell.dollars.cents)}
            sub={H.flyDollarsSub(cell.dollars.counted, cell.monthMinutes, cell.machineMinutes)}
          />
        );
      }
      return (
        <StatTile
          data-slot="health-quota-fly"
          label={H.FLY}
          value={cell.machineMinutes === null ? '—' : count(cell.machineMinutes)}
          {...(cell.machineMinutes === null ? { tone: 'dim' as const } : { unit: H.MACHINE_MIN })}
          sub={
            cell.season !== null ? H.flySub(cell.season) : cell.read ? H.FLY_NONE_SUB : H.FLY_SUB
          }
        />
      );
  }
}
