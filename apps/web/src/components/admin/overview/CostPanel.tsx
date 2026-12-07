import type { ComponentProps } from 'react';
import { BarChart } from 'recharts';

import {
  ChartBar,
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  chartToneColor,
} from '@/components/kit/chart';
import { ChartLegend, ChartNote, type LegendItem } from '@/components/kit/chart-legend';
import { Meter } from '@/components/kit/meter';
import { Section } from '@/components/kit/section-slug';
import { StatTile } from '@/components/kit/stat-tile';
import { cn } from '@/lib/utils';
import { centsWords, changedWhen } from '../machinery/frame/ledgerFrame';
import { MONTHS } from '../shell/timeWords';
import { RowLink } from './CountCard';
import { COST_WORDS, type CostMonth, type CostState } from './overviewData';

/**
 * Home's cost, from the Cost ledger (the Overview's own paced `ledger.totals` read): what each group
 * has cost this season, each named by its providers with its share this month under it, then each
 * meter with a free limit the founder typed; then the spend by month — the last three full months of
 * the season and this one. The ledger has the rest.
 *
 * Its states: loading (the place held), *Not recorded yet* while nothing is entered (never zeros),
 * failed (its toast said; the place empty), and **withheld** for a viewer without `machinery.read` —
 * nothing read, and the block left out by Home, as the Machinery card is. Dollars come from the
 * six-hourly rollup: the block says when a month last changed, never implying live dollars.
 */

// ── This season, by group ────────────────────────────────────────────────────────────────────

type CostSectionProps = Omit<ComponentProps<'section'>, 'title' | 'children'> & {
  data: CostState;
  /** The instant *Last changed* is read against: a time today, else a day and a time. */
  now: number;
  /** The viewer's zone, for *Last changed hh:mm*. */
  timeZone?: string;
};

const TITLE = 'Cost · this season';

export function CostSection({ data, now, timeZone, className, ...props }: CostSectionProps) {
  if (data === 'withheld') return null;
  if (data === null || data === 'failed') {
    return (
      <Section
        title={TITLE}
        data-slot="cost-section"
        data-state={data === null ? 'empty' : 'failed'}
        className={className}
        {...props}
      >
        {data === null && (
          <p data-slot="cost-absent" className="m-0 text-assist leading-none text-fg3">
            Not recorded yet
          </p>
        )}
      </Section>
    );
  }
  return (
    <Section
      title={TITLE}
      end={
        <RowLink to={{ kind: 'ledger' }} inRow={false}>
          Ledger
        </RowLink>
      }
      data-slot="cost-section"
      className={className}
      {...props}
    >
      <div
        data-slot="cost-services"
        className="grid grid-cols-2 gap-x-(--space-8) gap-y-(--space-5_5)"
      >
        {data === undefined
          ? ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => (
              <StatTile key={k} loading label=" " value="$00.00" sub="Loading" />
            ))
          : data.services.map((service) => (
              <div
                key={service.id}
                data-slot="cost-service"
                data-id={service.id}
                className="flex flex-col gap-(--space-1)"
              >
                <StatTile
                  label={service.label}
                  value={service.amount ?? 'free'}
                  tone={service.amount === null ? 'dim' : 'default'}
                  sub={service.sub}
                />
                {service.meter && (
                  <Meter
                    aria-label={service.meter.label}
                    value={Math.min(service.meter.value, service.meter.max)}
                    max={service.meter.max}
                    // `limitTone`'s: amber from 70 % of the typed limit (Machinery's line), red at it.
                    tone={service.meter.tone}
                  />
                )}
              </div>
            ))}
      </div>
      {data !== undefined && data.services.length === 0 && (
        <p data-slot="cost-absent" className="m-0 text-assist leading-none text-fg3">
          {COST_WORDS.nothingYetSub}
        </p>
      )}
      {data !== undefined && data.changedAt !== null && (
        <p data-slot="cost-fresh" className="m-0 text-assist leading-none text-fg3">
          {COST_WORDS.lastChanged(changedWhen(data.changedAt, now, timeZone))}
        </p>
      )}
    </Section>
  );
}

// ── By month ─────────────────────────────────────────────────────────────────────────────────

const SPEND: ChartConfig = {
  hosting: { label: 'Hosting', tone: 'muted', format: centsWords },
  ai: { label: 'AI', tone: 'faint', format: centsWords },
  compute: { label: 'Compute', tone: 'lead', format: centsWords },
  tooling: { label: 'Tooling', tone: 'quiet', format: centsWords },
};
const GROUPS = ['hosting', 'ai', 'compute', 'tooling'] as const;

/** The legend: each group's word and its swatch, in the very ink the chart paints it. */
const LEGEND: LegendItem[] = GROUPS.map((g) => ({
  label: SPEND[g]?.label ?? g,
  ink: chartToneColor(SPEND[g]?.tone ?? 'faint'),
}));

/** A ledger month's short name (`Oct`): a billing month is UTC, read in UTC (and labeled so). */
const monthShort = (at: number) => MONTHS[new Date(at).getUTCMonth()] ?? '';

type MonthlySpendProps = Omit<ComponentProps<'section'>, 'title' | 'children'> & {
  /** `undefined` while it loads; `null` while nothing is spent; `'withheld'` / `'failed'`: empty. */
  months: readonly CostMonth[] | null | undefined | 'withheld' | 'failed';
};

/**
 * The spend by month: one bar per month stacked by group (hosting, AI, compute, tooling), filling its
 * column, heights as shares of the tallest month; under each, its month and total. The bars grow to
 * whatever height the page leaves them. Hovering a bar shows the month's split.
 */
export function MonthlySpend({ months, className, ...props }: MonthlySpendProps) {
  if (months === 'withheld') return null;
  const rows = Array.isArray(months) ? months.map((m) => ({ ...m, name: monthShort(m.at) })) : [];
  return (
    <Section
      // A billing month is the provider's, a UTC month: said in the title, never re-cut.
      title="By month (UTC)"
      {...(Array.isArray(months) && {
        end: <ChartLegend data-slot="spend-legend" items={LEGEND} />,
      })}
      data-slot="monthly-spend"
      aria-busy={months === undefined || undefined}
      className={cn('min-h-0', className)}
      {...props}
    >
      <div className="relative flex min-h-[3.75rem] flex-1 flex-col">
        {months === null && (
          <ChartNote title="Spend by month lands here" detail="Not recorded yet" />
        )}
        <ChartContainer
          config={SPEND}
          // The chart's bands are the label columns plus half a gap each side, so the bars line up
          // with the labels under them and run flush to the section's edges.
          className="-mx-[0.6875rem] h-auto min-h-0 w-auto flex-1 p-0"
        >
          <BarChart
            data={rows}
            margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
            barCategoryGap={11}
          >
            <ChartTooltip labelFormatter={(label) => label} />
            {GROUPS.map((g) => (
              <ChartBar key={g} dataKey={g} stackId="month" maxBarSize={10_000} />
            ))}
          </BarChart>
        </ChartContainer>
        <ol
          data-slot="spend-labels"
          className="m-0 grid list-none gap-x-(--space-5_5) p-0"
          style={{ gridTemplateColumns: `repeat(${Math.max(rows.length, 1)}, minmax(0, 1fr))` }}
        >
          {rows.map((m) => (
            <li
              key={m.at}
              className="flex items-baseline justify-between border-t border-solid border-line2 pt-(--space-1_5)"
            >
              <span className="text-kick leading-none font-medium tracking-head text-fg3 uppercase">
                {m.name}
              </span>
              <b
                className={cn(
                  'font-(family-name:--family-mono) text-assist leading-none font-medium tracking-value tabular-nums',
                  m.cents === 0 ? 'text-fg3' : 'text-fg',
                )}
              >
                {centsWords(m.cents)}
              </b>
            </li>
          ))}
        </ol>
      </div>
    </Section>
  );
}
