import type { MetricKey } from '@skating/core';
import { Fragment, type ReactNode } from 'react';

import { FactList } from '@/components/kit/fact-list';
import { Section } from '@/components/kit/section-slug';
import { SkeletonText } from '@/components/kit/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { TableGroupRow } from '@/components/kit/table-group-row';
import { cn } from '@/lib/utils';

import type { AnalyticsCatalogRead, AnalyticsTrendRead } from '../analyticsModel';
import {
  type TrackingRow,
  type TrackingTone,
  trackingGroupsOf,
  trackingHeadOf,
  trendDaysOf,
} from './trackingModel';
import * as T from './trackingWords';

/**
 * ***What we track*, drawn** (B01-8h-1, D398; board 6.8's *Every metric*, as a freshness table):
 * the head (its title and the one line — the amber counts, or *Everything written on time*), then
 * one row a metric in the board's groups, each group its count: the metric, who writes it, the UTC
 * day it was last written (and a six-hourly write's clock time, the viewer's), its newest value in
 * one line, its state (amber for stale, partial, not recorded and failed; quiet for never written;
 * never red) and where else it's drawn. A row opens its 14 UTC days underneath (`daysOf`, mounted
 * only while it's open), with its description, its writer and its state in full.
 *
 * - **`catalog` not in, or failed** (the route toasted it): skeleton rows, never an empty table,
 *   never a *0*, never *Never written*.
 * - **A narrow pane** (under 44 rem — a phone): the metric and its state, with when it was written
 *   and its newest value under its name; the writer and *Drawn on* move into the open row.
 *   Nothing scrolls sideways.
 *
 * Pure: the wired `TrackingPane` hands it the read clock's `now` and the trend's slot.
 */
export type TrackingViewProps = {
  catalog: AnalyticsCatalogRead | undefined;
  now: number;
  /** The viewer's zone, unless a story or test pins it. */
  timeZone?: string;
  /** The metric whose 14 days are open. */
  metric: MetricKey | undefined;
  onMetric: (metric: MetricKey | undefined) => void;
  /** The open metric's 14 days: mounted only while its row is open. */
  daysOf: (metric: MetricKey, label: string) => ReactNode;
  className?: string;
};

const SQUARE: Readonly<Record<TrackingTone, string>> = {
  ok: 'bg-fg2',
  warn: 'bg-warn',
  quiet: 'bg-transparent shadow-[inset_0_0_0_var(--stroke-hair)_var(--fg3)]',
};
const INK: Readonly<Record<TrackingTone, string>> = {
  ok: 'text-fg2',
  warn: 'text-warn',
  quiet: 'text-fg3',
};
/** Shown from 44 rem up; below, its words move under the metric or into the open row. */
const WIDE = 'hidden @[44rem]/tracking:table-cell';
const COLUMNS = 6;
const MONO = 'font-(family-name:--family-mono) text-mono-sm tabular-nums';

export function TrackingView({
  catalog,
  now,
  timeZone,
  metric,
  onMetric,
  daysOf,
  className,
}: TrackingViewProps) {
  const groups = catalog === undefined ? null : trackingGroupsOf(catalog, now, timeZone);
  const head = catalog === undefined ? null : trackingHeadOf(catalog, now);
  const total = groups?.reduce((n, g) => n + g.rows.length, 0);
  return (
    <div
      data-slot="tracking-pane"
      className={cn('@container/tracking flex min-h-0 flex-1 flex-col', className)}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-(--space-3) gap-y-(--space-1_5) border-0 border-b border-solid border-line px-gutter py-(--space-3_5)">
        <h2
          data-slot="tracking-title"
          className="m-0 min-w-[min(100%,14rem)] flex-1 truncate text-disp leading-none font-semibold tracking-[0.08em] text-fg uppercase"
        >
          {T.TITLE}
        </h2>
        {head === null ? (
          <SkeletonText className="text-kick" width="9rem" />
        ) : (
          <span
            data-slot="tracking-head"
            className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase"
          >
            {head.map((p, i) => (
              <Fragment key={p.text}>
                {i > 0 && ' · '}
                <span className={cn(p.tone === 'warn' && 'text-warn')}>{p.text}</span>
              </Fragment>
            ))}
          </span>
        )}
      </div>
      <div
        data-slot="tracking-scroll"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-gutter pt-(--space-5) pb-[calc(var(--space-20)_+_var(--space-8))]"
      >
        <Section
          data-slot="tracking-table"
          title={T.TABLE_TITLE}
          {...(total !== undefined && { count: total })}
          end={
            <span className="hidden font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase @[44rem]/tracking:inline">
              {T.UTC_DAYS}
            </span>
          }
        >
          {groups === null ? (
            <div
              aria-busy="true"
              data-slot="tracking-loading"
              className="flex flex-col gap-(--space-3)"
            >
              {['72%', '58%', '66%', '50%', '62%', '70%'].map((w) => (
                <SkeletonText key={w} className="text-row" width={w} />
              ))}
            </div>
          ) : (
            <div className="min-w-0">
              <Table aria-label={T.TABLE_LABEL}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{T.COL_METRIC}</TableHead>
                    <TableHead className={WIDE}>{T.COL_WRITTEN_BY}</TableHead>
                    <TableHead className={WIDE}>{T.COL_LAST}</TableHead>
                    <TableHead className={WIDE}>{T.COL_NEWEST}</TableHead>
                    <TableHead>{T.COL_STATE}</TableHead>
                    <TableHead className={WIDE}>{T.COL_DRAWN}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {groups.map((g) => (
                    <Fragment key={g.group}>
                      <TableGroupRow
                        data-slot="metric-group"
                        data-group={g.group}
                        colSpan={COLUMNS}
                        label={g.label}
                        count={g.count}
                      />
                      {g.rows.map((r) => (
                        <MetricRow
                          key={r.metric}
                          row={r}
                          open={metric === r.metric}
                          onToggle={() => onMetric(metric === r.metric ? undefined : r.metric)}
                          days={metric === r.metric ? daysOf(r.metric, r.label) : null}
                        />
                      ))}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}

function MetricRow({
  row: r,
  open,
  onToggle,
  days,
}: {
  row: TrackingRow;
  open: boolean;
  onToggle: () => void;
  days: ReactNode;
}) {
  return (
    <>
      <TableRow
        clickable
        selected={open}
        onClick={onToggle}
        aria-expanded={open}
        data-slot="metric-row"
        data-metric={r.metric}
        data-state={r.state}
        data-tone={r.tone}
        title={open ? undefined : T.OPEN_HINT}
      >
        <TableCell lead>
          <span
            aria-hidden="true"
            data-slot="metric-square"
            className={cn(
              'me-(--space-2_5) inline-block size-(--stroke-tick) align-middle',
              SQUARE[r.tone],
            )}
          />
          <span data-slot="metric-label" title={r.description}>
            {r.label}
          </span>
          <span className="block text-assist leading-list text-fg3 @[44rem]/tracking:hidden">
            <span data-slot="metric-last-narrow">{r.last}</span>
            {' · '}
            <span className="font-(family-name:--family-mono)">{r.newest}</span>
          </span>
        </TableCell>
        <TableCell className={cn(WIDE, 'whitespace-nowrap')}>{r.writtenBy}</TableCell>
        <TableCell className={cn(WIDE, 'whitespace-nowrap')}>
          <span data-slot="metric-last">{r.last}</span>
        </TableCell>
        <TableCell className={cn(WIDE, MONO)}>
          <span data-slot="metric-newest">{r.newest}</span>
        </TableCell>
        <TableCell className="whitespace-nowrap">
          <span data-slot="metric-state" data-tone={r.tone} className={INK[r.tone]}>
            {r.stateWord}
          </span>
        </TableCell>
        <TableCell className={cn(WIDE, 'text-fg3')}>
          <span data-slot="metric-drawn">{r.drawnOn}</span>
        </TableCell>
      </TableRow>
      {open && (
        <TableRow data-slot="metric-open" data-metric={r.metric}>
          <TableCell colSpan={COLUMNS} className="pb-(--space-5)">
            <div className="flex min-w-0 flex-col gap-(--space-4) pt-(--space-1)">
              <FactList
                data-slot="metric-facts"
                rows={[
                  { label: T.ABOUT, value: r.description },
                  { label: T.WRITTEN_BY, value: r.writerDetail },
                  {
                    label: T.STATE,
                    value: (
                      <span data-slot="metric-state-line" className={INK[r.tone]}>
                        {r.stateLine}
                      </span>
                    ),
                  },
                  { label: T.DRAWN_ON, value: r.drawnOn },
                ]}
              />
              {days}
            </div>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

/** The trend read's three answers: on its way, failed (its toast said so), or its days. */
export type TrendState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'view'; read: AnalyticsTrendRead };

/**
 * **A metric's 14 UTC days**: a small bar a day of its number (a scalar, or a total), its figure
 * and its day, the newest last; a day with no row is a gap said as *not written*, a row saved with
 * no number *not recorded*. Bars stand in columns on a wide pane and lie in rows on a narrow one.
 * On its way or failed (toasted): a skeleton of its box, never empty days.
 */
export function MetricDays({
  label,
  state,
  endAt,
}: {
  label: string;
  state: TrendState;
  /** The last of the 14 (the read clock's `now`). */
  endAt: number;
}) {
  if (state.kind !== 'view') {
    return (
      <div
        data-slot="metric-days-held"
        data-state={state.kind}
        {...(state.kind === 'loading' && { 'aria-busy': true })}
        className="flex flex-col gap-(--space-2)"
      >
        <SkeletonText className="text-kick" width="10rem" />
        <SkeletonText className="text-row" width="100%" />
        <SkeletonText className="text-row" width="80%" />
      </div>
    );
  }
  const days = trendDaysOf(state.read, endAt);
  return (
    <section
      data-slot="metric-days"
      aria-label={T.DAYS_LABEL(label)}
      className="flex min-w-0 flex-col gap-(--space-3)"
    >
      <h3 className="m-0 text-kick leading-none font-semibold tracking-kick text-fg3 uppercase">
        {T.DAYS_TITLE}
      </h3>
      <ol className="m-0 grid list-none gap-(--space-1_5) p-0 @[36rem]/tracking:grid-cols-14 @[36rem]/tracking:gap-(--space-1)">
        {days.map((d) => (
          <li
            key={d.date}
            data-slot="metric-day"
            data-date={d.date}
            data-kind={d.kind}
            title={`${d.day} · ${d.figure}`}
            className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-(--space-2) @[36rem]/tracking:flex @[36rem]/tracking:flex-col-reverse @[36rem]/tracking:items-stretch @[36rem]/tracking:gap-(--space-1)"
          >
            <span
              data-slot="day-words"
              className="truncate text-assist leading-none text-fg3 @[36rem]/tracking:hidden"
            >
              {d.day}
            </span>
            {/* A column's day: its weekday over its date, so 14 fit without cutting. */}
            <span
              aria-hidden="true"
              className="hidden flex-col items-center gap-(--space-0_5) text-assist leading-none text-fg3 @[36rem]/tracking:flex"
            >
              <span>{d.day.split(' ')[0]}</span>
              <span className="font-(family-name:--family-mono) tabular-nums">
                {d.day.split(' ')[1]}
              </span>
            </span>
            <span className="relative flex h-(--stroke-tick) min-w-0 items-center @[36rem]/tracking:h-(--space-14) @[36rem]/tracking:items-end @[36rem]/tracking:justify-center">
              {d.kind === 'written' ? (
                <span
                  data-slot="day-bar"
                  style={{ ['--h' as string]: Math.max(d.height, 0.02) }}
                  className="block h-full w-[calc(var(--h)*100%)] bg-fg2 @[36rem]/tracking:h-[calc(var(--h)*100%)] @[36rem]/tracking:w-full"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="block h-0 w-full border-0 border-t-(length:--stroke-hair) border-dotted border-line2"
                />
              )}
            </span>
            <span
              data-slot="day-figure"
              className={cn(
                'text-right leading-tight @[36rem]/tracking:text-center',
                d.kind === 'written'
                  ? 'font-(family-name:--family-mono) text-mono-sm text-fg2 tabular-nums'
                  : 'text-assist text-fg3',
              )}
            >
              {d.figure}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
