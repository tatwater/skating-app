import type { TooltipContentProps, XAxisTickContentProps } from 'recharts';
import { BarChart } from 'recharts';

import {
  ChartBar,
  type ChartConfig,
  ChartContainer,
  ChartGrid,
  ChartTooltip,
  ChartXAxis,
  ChartYAxis,
  chartToneColor,
} from '@/components/kit/chart';
import { Section } from '@/components/kit/section-slug';
import { cn } from '@/lib/utils';
import { centsWords } from '../frame/ledgerFrame';
import type { LedgerSpendBar } from './ledgerModel';
import * as L from './ledgerWords';

/**
 * ***Spend · by month*** (board 6.1): a stacked bar per season month — invoiced under estimated —
 * the months to come drawn as empty labels; hovering a month shows its split and total on the kit's
 * square plate. Heights are cents (the chart only draws them); every figure the plate says is
 * `ledgerWords.dollars` of integer cents. An empty ledger draws no axes pretending to be data: a
 * note says spend shows up here once something's counted.
 *
 * Kit candidate (`InvoicedEstimatedBars`, shared with the Overview's *By month*).
 */

const SPEND: ChartConfig = {
  invoiced: { label: L.INVOICED, tone: 'quiet', format: centsWords },
  estimated: { label: L.ESTIMATED, tone: 'muted', format: centsWords },
};

const LEGEND = [
  { key: 'invoiced', label: L.INVOICED, tone: 'quiet' },
  { key: 'estimated', label: L.ESTIMATED, tone: 'muted' },
] as const;

type Row = { name: string; title: string; invoiced: number; estimated: number; toCome: boolean };

export function SpendByMonth({ bars, empty }: { bars: readonly LedgerSpendBar[]; empty: boolean }) {
  const rows: Row[] = bars.map((b) => ({
    name: b.label,
    title: b.title,
    invoiced: b.invoicedCents,
    estimated: b.estimatedCents,
    toCome: b.toCome,
  }));
  return (
    <Section
      data-slot="ledger-spend"
      title={L.LEDGER_SECTIONS.spend}
      className="px-gutter pt-(--space-8)"
      {...(!empty && { end: <Legend /> })}
    >
      {empty ? (
        <p data-slot="ledger-spend-empty" className="m-0 text-assist leading-body text-fg3">
          {L.SPEND_EMPTY}
        </p>
      ) : (
        <ChartContainer data-slot="ledger-spend-chart" config={SPEND} className="h-[12.5rem]">
          <BarChart
            data={rows}
            margin={{ top: 4, right: 0, bottom: 0, left: 0 }}
            barCategoryGap="28%"
          >
            <ChartGrid />
            <ChartXAxis
              dataKey="name"
              interval={0}
              tick={(props: XAxisTickContentProps) => {
                const row = rows[props.index];
                return (
                  <text
                    x={props.x}
                    y={props.y}
                    dy="0.71em"
                    textAnchor="middle"
                    className={cn(
                      'font-(family-name:--family-mono) text-kick tracking-micro uppercase',
                      row?.toCome ? 'fill-fg-disabled' : 'fill-fg2',
                    )}
                  >
                    {props.payload.value}
                  </text>
                );
              }}
            />
            <ChartYAxis
              tickFormatter={(cents: number) => centsWords(Math.round(cents)).replace(/\.00$/, '')}
              allowDecimals={false}
            />
            <ChartTooltip content={<SpendPlate />} />
            <ChartBar dataKey="invoiced" stackId="month" />
            <ChartBar dataKey="estimated" stackId="month" />
          </BarChart>
        </ChartContainer>
      )}
    </Section>
  );
}

/** The legend at the section's end. */
function Legend() {
  return (
    <span data-slot="ledger-spend-legend" className="flex items-center gap-(--space-3_5)">
      {LEGEND.map(({ key, label, tone }) => (
        <span
          key={key}
          className="inline-flex items-center gap-(--space-1_5) font-(family-name:--family-mono) text-kick leading-none tracking-micro whitespace-nowrap text-fg3 uppercase"
        >
          <span
            aria-hidden="true"
            className="size-(--space-2) shrink-0"
            style={{ background: chartToneColor(tone) }}
          />
          {label}
        </span>
      ))}
    </span>
  );
}

/** The hover plate: the month, its invoiced and estimated dollars, and their total. */
function SpendPlate({ active, payload }: Partial<TooltipContentProps>) {
  const row = payload?.[0]?.payload as Row | undefined;
  if (!active || row === undefined) return null;
  const line = (label: string, cents: number, tone?: 'quiet' | 'muted') => (
    <span
      key={label}
      data-slot="chart-tooltip-item"
      className="flex items-center gap-(--space-2) text-assist leading-none whitespace-nowrap text-fg2"
    >
      <span
        aria-hidden="true"
        className="size-(--space-2) shrink-0"
        style={{ background: tone === undefined ? 'transparent' : chartToneColor(tone) }}
      />
      {label}
      <span className="ms-auto ps-(--space-4) font-(family-name:--family-mono) text-fg tabular-nums">
        {centsWords(cents)}
      </span>
    </span>
  );
  return (
    <div
      data-slot="chart-tooltip"
      className="flex w-max min-w-[10rem] flex-col gap-(--space-1_5) rounded-container border border-solid border-line2 bg-plate-solid px-(--space-3) py-(--space-2_5) shadow-plate"
    >
      <span
        data-slot="chart-tooltip-title"
        className="text-kick leading-none font-medium tracking-head text-fg uppercase"
      >
        {row.title}
      </span>
      {line(L.INVOICED, row.invoiced, 'quiet')}
      {line(L.ESTIMATED, row.estimated, 'muted')}
      {line(L.TOTAL, row.invoiced + row.estimated)}
    </div>
  );
}
