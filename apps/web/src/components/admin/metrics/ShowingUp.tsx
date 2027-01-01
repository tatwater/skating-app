import { SIGN_IN_GROUPS, type SignInCounts } from '@skating/core';
import { createColumnHelper, metaHelper, tableFeatures, useTable } from '@tanstack/react-table';
import { type ReactNode, useMemo } from 'react';

import { ChartLegend, type LegendItem } from '@/components/kit/chart-legend';
import { Section } from '@/components/kit/section-slug';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { DataTable, type TableColumnMeta } from '@/components/kit/table';
import { SparkbarSet, Sparkbars } from '@/components/kit/trace-chart';
import { cn } from '@/lib/utils';
import {
  BOUNTIES_FULFILLED,
  BOUNTIES_FULFILLED_ROW,
  BOUNTIES_LABEL,
  BOUNTIES_POSTED,
  BOUNTIES_POSTED_ROW,
  bountiesTotalSub,
  bountiesTotalWords,
  CONTRIBUTORS_NEW,
  CONTRIBUTORS_RETURNING,
  NEW_CONTRIBUTORS_ROW,
  vantageLine,
} from './eachDayWords';
import {
  type DayKey,
  dayLabel,
  dayTitle,
  instantLabel,
  type MostReportedRow,
  NOT_RECORDED,
  PULSE_KEYS,
  PULSE_LABELS,
  type PulseKey,
  pulseSub,
  pulseTicks,
  type ShowingUpData,
  SIGN_IN_LABELS,
  shareOf,
  VANTAGE_LABELS,
  type VantageCounts,
  vantageSegments,
} from './metricsModel';
import { ColumnHead, SpanTag, UnrecordedTile, useRecordBegins } from './metricsParts';

/**
 * Overview › Metrics, the right column: whether people are showing up. The top stats are the last
 * seven days; everything under them is the season.
 */

const KICK = 'text-kick leading-none font-medium tracking-head text-fg3 uppercase';

// ── The stats ────────────────────────────────────────────────────────────────────────────────

export function ShowingUpStats({ week }: { week: ShowingUpData['week'] }) {
  const { reports, accounts, signedIn, contributors } = week;
  return (
    <StatGrid columns={4}>
      {reports === null ? (
        <UnrecordedTile key="reports" label="Reports" />
      ) : (
        <StatTile
          key="reports"
          label="Reports"
          value={reports.count}
          unit="this week"
          sub={reports.people > 0 ? `By ${plural(reports.people, 'person', 'people')}` : undefined}
        />
      )}
      {accounts === null ? (
        <UnrecordedTile key="accounts" label="User accounts" />
      ) : (
        <StatTile
          key="accounts"
          label="User accounts"
          value={accounts.added}
          unit="new this week"
          sub={`${accounts.total.toLocaleString('en-US')} total`}
        />
      )}
      {signedIn === null ? (
        <UnrecordedTile key="signed" label="Signed in" />
      ) : (
        <StatTile
          key="signed"
          label="Signed in"
          value={signedIn.people}
          unit="this week"
          sub={
            signedIn.twoDaysOrMore > 0 ? `${signedIn.twoDaysOrMore} on two days or more` : undefined
          }
        />
      )}
      {contributors === null ? (
        <UnrecordedTile key="contributors" label="Contributors" />
      ) : (
        <StatTile
          key="contributors"
          label="Contributors"
          value={contributors.people}
          unit="this week"
          sub={
            // Who among them is new can be unknown while the count is not: say so, never a zero.
            contributors.firstTime === null
              ? 'First-timers not recorded'
              : contributors.firstTime > 0
                ? `${contributors.firstTime} for the first time`
                : undefined
          }
        />
      )}
    </StatGrid>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A count as the strips say it ("1,200"); `null` or absent, not recorded. */
const said = (n: number | null | undefined) =>
  n === null || n === undefined ? null : n.toLocaleString('en-US');

// ── Each day: the season's pulse ─────────────────────────────────────────────────────────────

/**
 * The least a strip's scale tops out at: each strip scales to its own busiest day, but a strip
 * whose busiest day is one or two (a hazard, a new account) stands short rather than shouting.
 */
const PULSE_FLOOR = 3;

/**
 * One strip of daily bars per kind of activity, its season total beside it, all on one day axis —
 * the kit's `SparkbarSet` of `Sparkbars`: hovering anywhere over the strips, or stepping with ← →
 * once the set has focus, draws one hairline through every strip at that day and one plate with
 * each strip's value. A day nothing recorded is an empty slot on its strip — on a two-series strip,
 * the not-recorded hair (`splitDay`) — never a zero stub, and the plate says *Not recorded yet* for it.
 */
export function PulseStrips({
  days,
  pulse,
  bounties: bountyRead = null,
  vantage: vantageRead = null,
  defaultActive = null,
}: {
  days: readonly DayKey[];
  pulse: ShowingUpData['pulse'];
  /** The bounties row: posted and fulfilled each day (B01-2b). */
  bounties?: ShowingUpData['bounties'];
  /** The season's vantage, said as a line under the Reports row. */
  vantage?: VantageCounts | null;
  /** A day to show hovered from the start (a board's drawn hover state). */
  defaultActive?: number | null;
}) {
  const begins = useRecordBegins();
  const ticks = pulseTicks(days);
  // Before the window opens, every strip says when its record begins.
  const seriesOf = (key: PulseKey) => (begins === null ? pulse[key] : null);
  const bounties = begins === null ? bountyRead : null;
  const reportsLine =
    begins === null && pulse.reports !== null && vantageRead !== null
      ? vantageLine(vantageRead)
      : null;
  // The grid's rows, in order: each strip, the Reports row's vantage line under it, the bounties.
  let next = 1;
  const rowOf = () => ({ gridRow: next++ });

  return (
    <SparkbarSet
      aria-label="Each day"
      length={days.length}
      title={(i) => dayTitle(days[i] as DayKey)}
      rows={(i) => [
        ...PULSE_KEYS.flatMap((key) => {
          const series = seriesOf(key);
          const row = { label: PULSE_LABELS[key], value: said(series?.daily[i]) };
          return key === 'contributors' && series?.split !== undefined
            ? [row, { label: NEW_CONTRIBUTORS_ROW, value: said(series.split.daily[i]) }]
            : [row];
        }),
        { label: BOUNTIES_POSTED_ROW, value: said(bounties?.posted[i]) },
        { label: BOUNTIES_FULFILLED_ROW, value: said(bounties?.fulfilled[i]) },
      ]}
      defaultActive={defaultActive}
      className={cn(
        'grid items-end gap-x-(--space-3_5) gap-y-[0.5625rem]',
        'grid-cols-[6.875rem_minmax(0,1fr)_4rem]',
      )}
    >
      {PULSE_KEYS.map((key) => {
        const series = seriesOf(key);
        const row = rowOf();
        const split = key === 'contributors' ? series?.split : undefined;
        return (
          <div key={key} className="contents" data-slot="pulse-strip" data-key={key}>
            {split === undefined ? (
              <span className={cn(KICK, 'pb-[0.125rem]')} style={{ ...row, gridColumn: 1 }}>
                {PULSE_LABELS[key]}
              </span>
            ) : (
              <RowName
                row={row}
                name={PULSE_LABELS[key]}
                legend={[
                  { label: CONTRIBUTORS_RETURNING, ink: 'var(--fg2)' },
                  { label: CONTRIBUTORS_NEW, ink: 'var(--fg2)', mark: 'outline' },
                ]}
              />
            )}
            <StripBars row={row} recorded={series !== null} note={begins ?? NOT_RECORDED}>
              {series !== null && (
                <Sparkbars
                  aria-label={`${PULSE_LABELS[key]}, each day`}
                  tone="muted"
                  lightLatest
                  max={PULSE_FLOOR}
                  values={series.daily}
                  // Contributors: returning solid, first-timers outlined on top (B01-2b).
                  {...(split !== undefined && {
                    split: {
                      values: split.daily,
                      layout: 'stack' as const,
                      marks: { first: 'solid' as const, second: 'outline' as const },
                    },
                  })}
                  // The season's days on one strip: the bars' gap is a hairline and a half.
                  className="h-full gap-[1.5px]"
                />
              )}
            </StripBars>
            <StripTotal
              row={row}
              figure={series === null ? null : series.total.toLocaleString('en-US')}
              sub={series === null ? null : pulseSub(key, series)}
            />
            {key === 'reports' && reportsLine !== null && (
              <small
                data-slot="pulse-vantage"
                className="text-kick leading-[1.3] text-fg3"
                style={{ ...rowOf(), gridColumn: '2 / 4' }}
              >
                {reportsLine}
              </small>
            )}
          </div>
        );
      })}
      <BountiesStrip row={rowOf()} bounties={bounties} note={begins ?? NOT_RECORDED} />
      <div
        data-slot="pulse-axis"
        className="-mt-1 flex justify-between"
        style={{ ...rowOf(), gridColumn: 2 }}
      >
        {ticks.map((day) => (
          <span
            key={day}
            className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase"
          >
            {dayLabel(day)}
          </span>
        ))}
      </div>
    </SparkbarSet>
  );
}

type GridRow = { gridRow: number };

/**
 * A two-series row's name with its key under it: which mark is which, so the two read apart by
 * shape — outlined and solid in the same ink — never by color.
 */
function RowName({
  row,
  name,
  legend,
}: {
  row: GridRow;
  name: string;
  legend: readonly LegendItem[];
}) {
  return (
    <span className="flex flex-col gap-(--space-1_5)" style={{ ...row, gridColumn: 1 }}>
      <span className={cn(KICK, 'pb-[0.125rem]')}>{name}</span>
      <ChartLegend
        data-slot="pulse-legend"
        className="gap-x-(--space-2_5) gap-y-(--space-1)"
        items={legend}
      />
    </span>
  );
}

/** A strip's bars, over its hairline — or, with nothing recorded, the note in their place. */
function StripBars({
  row,
  recorded,
  note,
  children,
}: {
  row: GridRow;
  recorded: boolean;
  note: string;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="pulse-bars"
      data-recorded={recorded ? 'true' : 'false'}
      className="h-[1.875rem] min-w-0 border-0 border-b-(length:--stroke-hair) border-solid border-line2"
      style={{ ...row, gridColumn: 2 }}
    >
      {recorded ? (
        children
      ) : (
        <span
          data-slot="pulse-note"
          className="flex h-full items-end pb-(--space-1) text-assist leading-none text-fg3"
        >
          {note}
        </span>
      )}
    </div>
  );
}

/** A strip's season total, and what it is spread over; a dash with nothing recorded. */
function StripTotal({
  row,
  figure,
  sub,
  label,
}: {
  row: GridRow;
  figure: string | null;
  sub: string | null;
  /** The total said whole, for a reader, where the figure and its sub-line don't read as one. */
  label?: string;
}) {
  return (
    <span
      data-slot="pulse-total"
      className="flex flex-col items-end gap-[0.1875rem] text-right"
      style={{ ...row, gridColumn: 3 }}
    >
      {label !== undefined && (
        <span data-slot="pulse-total-said" className="sr-only">
          {label}
        </span>
      )}
      <span
        aria-hidden={label !== undefined ? true : undefined}
        className={cn(
          'font-(family-name:--family-mono) text-[0.9375rem] leading-none font-medium tracking-value tabular-nums',
          figure === null ? 'text-fg3' : 'text-fg',
        )}
      >
        {figure ?? '—'}
      </span>
      {sub !== null && (
        <small
          aria-hidden={label !== undefined ? true : undefined}
          className="text-kick leading-[1.3] text-fg3"
        >
          {sub}
        </small>
      )}
    </span>
  );
}

/**
 * The bounties row (B01-2b, the founder's look): each day, the bounties posted as an outlined bar and
 * those fulfilled as a solid one beside it — side by side, never stacked, since a bounty fulfilled
 * today was mostly posted another day — with their key under the row's name, and the season's totals,
 * posted then fulfilled.
 */
function BountiesStrip({
  row,
  bounties,
  note,
}: {
  row: GridRow;
  bounties: ShowingUpData['bounties'];
  note: string;
}) {
  const totals = bounties?.totals ?? null;
  return (
    <div className="contents" data-slot="pulse-strip" data-key="bounties">
      <RowName
        row={row}
        name={BOUNTIES_LABEL}
        legend={[
          { label: BOUNTIES_POSTED, ink: 'var(--fg2)', mark: 'outline' },
          { label: BOUNTIES_FULFILLED, ink: 'var(--fg2)' },
        ]}
      />
      <StripBars row={row} recorded={bounties !== null} note={note}>
        {bounties !== null && (
          <Sparkbars
            aria-label={`${BOUNTIES_POSTED_ROW} and ${BOUNTIES_FULFILLED_ROW.toLowerCase()}, each day`}
            tone="muted"
            lightLatest
            max={PULSE_FLOOR}
            values={bounties.posted}
            split={{
              values: bounties.fulfilled,
              layout: 'beside',
              marks: { first: 'outline', second: 'solid' },
            }}
            className="h-full gap-[1.5px]"
          />
        )}
      </StripBars>
      <StripTotal
        row={row}
        figure={totals === null ? null : said(totals.posted)}
        sub={totals === null ? null : bountiesTotalSub(totals.fulfilled)}
        {...(totals !== null && { label: bountiesTotalWords(totals.posted, totals.fulfilled) })}
      />
    </div>
  );
}

// ── Reports by vantage ───────────────────────────────────────────────────────────────────────

const VANTAGE_INK: Record<keyof typeof VANTAGE_LABELS, string> = {
  on_ice: 'var(--fg)',
  shore: 'var(--fg3)',
  secondhand: 'var(--line)',
  unstated: 'transparent',
};

/**
 * How the season's reports saw the ice: one bar split by vantage, then each vantage's count. Reports
 * from before vantage was asked state none; they are drawn hollow, and only when there are some.
 */
export function VantageSplit({ counts: read }: { counts: VantageCounts | null }) {
  const begins = useRecordBegins();
  const counts = begins === null ? read : null;
  if (counts === null) {
    return (
      <div data-slot="vantage" data-unrecorded="" className="flex flex-col gap-(--space-2_5)">
        <i aria-hidden="true" className="block h-[1.375rem] bg-line" />
        <span className="text-assist leading-none text-fg3">{begins ?? NOT_RECORDED}</span>
      </div>
    );
  }
  const segments = vantageSegments(counts);
  const total = segments.reduce((sum, s) => sum + s.count, 0);
  return (
    <div data-slot="vantage" className="flex flex-col gap-(--space-2_5)">
      <div
        role="img"
        aria-label={segments.map((s) => `${VANTAGE_LABELS[s.key]} ${s.count}`).join(', ')}
        className="flex h-[1.375rem] gap-[0.125rem]"
      >
        {total === 0 ? (
          <i className="block flex-1 bg-line" />
        ) : (
          segments
            .filter((s) => s.count > 0)
            .map((s) => (
              <i
                key={s.key}
                data-slot="vantage-segment"
                data-key={s.key}
                className={cn(
                  'block min-w-[0.1875rem]',
                  s.key === 'unstated' && 'border border-solid border-line2',
                )}
                style={{ flexGrow: s.count, flexBasis: 0, background: VANTAGE_INK[s.key] }}
              />
            ))
        )}
      </div>
      <dl className="m-0 flex gap-(--space-7)">
        {segments.map((s) => (
          <div key={s.key} className="flex flex-col gap-[0.3125rem]">
            <dt
              className={cn(KICK, 'flex items-center gap-[0.4375rem] font-semibold tracking-kick')}
            >
              <i
                aria-hidden="true"
                className={cn(
                  'inline-block size-[0.5625rem]',
                  s.key === 'unstated' && 'border border-solid border-line2',
                )}
                style={{ background: VANTAGE_INK[s.key] }}
              />
              {VANTAGE_LABELS[s.key]}
            </dt>
            <dd className="m-0 font-(family-name:--family-mono) text-[0.9375rem] leading-none font-medium text-fg tabular-nums">
              {s.count.toLocaleString('en-US')}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// ── Most-reported ────────────────────────────────────────────────────────────────────────────

const mostFeatures = tableFeatures({ columnMeta: metaHelper<TableColumnMeta>() });
const mostColumn = createColumnHelper<typeof mostFeatures, MostReportedRow>();

function mostColumns(timeZone: string | undefined) {
  return mostColumn.columns([
    mostColumn.accessor('name', { header: 'Body', meta: { lead: true } }),
    mostColumn.accessor('reports', {
      header: 'Reports',
      cell: (c) => <span className="text-fg">{c.getValue()}</span>,
      meta: { align: 'end', mono: true, width: '5.125rem' },
    }),
    mostColumn.accessor('photos', {
      header: 'Photos',
      meta: { align: 'end', mono: true, width: '5.125rem' },
    }),
    mostColumn.accessor('people', {
      header: 'People',
      meta: { align: 'end', mono: true, width: '5.125rem' },
    }),
    mostColumn.accessor('lastReportAt', {
      header: 'Last report',
      cell: (c) => instantLabel(c.getValue(), timeZone),
      meta: { align: 'end', mono: true, width: '7.25rem' },
    }),
  ]);
}

/**
 * The season's most-reported bodies, most first (the read ranks them). A row opens its body
 * (`onOpenBody` — the Body console, by the governor's ruling; the page supplies where that is).
 */
export function MostReported({
  rows,
  timeZone,
  onOpenBody,
}: {
  /** `null` before a read ranks the season's bodies. */
  rows: MostReportedRow[] | null;
  timeZone?: string;
  /** Opens a row's body; without it, rows are plain and never wash. */
  onOpenBody?: ((bodyId: string) => void) | undefined;
}) {
  const begins = useRecordBegins();
  const columns = useMemo(() => mostColumns(timeZone), [timeZone]);
  const table = useTable({
    features: mostFeatures,
    columns,
    data: begins === null ? (rows ?? []) : [],
    getRowId: (row) => row.bodyId,
  });
  return (
    <DataTable
      table={table}
      inset
      stickyHeader={false}
      className="px-0"
      empty={begins ?? (rows === null ? NOT_RECORDED : 'No reports this season')}
      onRowClick={onOpenBody ? (row) => onOpenBody(row.original.bodyId) : undefined}
    />
  );
}

// ── Ways to sign in ──────────────────────────────────────────────────────────────────────────

/**
 * How many people have each way in connected (D648), each against everyone. Bars apart, never one
 * split bar: somebody with two ways in is counted in both, so the groups don't add up. Not the
 * season's: it is how accounts stand now, whichever season is shown.
 */
export function WaysToSignIn({ counts }: { counts: SignInCounts | null }) {
  if (counts === null) {
    return (
      <span data-slot="ways-in" data-unrecorded="" className="text-assist leading-none text-fg3">
        {NOT_RECORDED}
      </span>
    );
  }
  const { people } = counts;
  return (
    <div data-slot="ways-in" className="flex flex-col gap-(--space-2_5)">
      <dl className="m-0 flex flex-col gap-(--space-2)">
        {SIGN_IN_GROUPS.map((group) => (
          <div
            key={group}
            data-key={group}
            className="grid grid-cols-[5.5rem_minmax(0,1fr)_2.5rem_4.5rem] items-center gap-x-(--space-2_5)"
          >
            <dt className={cn(KICK, 'font-semibold tracking-kick')}>{SIGN_IN_LABELS[group]}</dt>
            <i aria-hidden="true" className="block h-[0.5625rem] bg-line">
              <i
                data-slot="ways-in-bar"
                className="block h-full bg-fg2"
                style={{ width: people === 0 ? 0 : `${(counts[group] / people) * 100}%` }}
              />
            </i>
            <dd className="m-0 text-right font-(family-name:--family-mono) text-[0.9375rem] leading-none font-medium text-fg tabular-nums">
              {counts[group].toLocaleString('en-US')}
            </dd>
            <dd className="m-0 text-right text-assist leading-none text-fg3">
              {shareOf(counts[group], people)}
            </dd>
          </div>
        ))}
      </dl>
      <p className="m-0 text-assist leading-list text-fg3">
        {`What ${people.toLocaleString('en-US')} ${people === 1 ? 'account has' : 'accounts have'} connected, not what was used. Someone with two counts in both.`}
      </p>
    </div>
  );
}

// ── The column ───────────────────────────────────────────────────────────────────────────────

export function ShowingUp({
  data,
  days,
  timeZone,
  pulseActive,
  onOpenBody,
  className,
}: {
  data: ShowingUpData;
  days: readonly DayKey[];
  timeZone?: string;
  /** A pulse day to show hovered from the start (a board's drawn hover). */
  pulseActive?: number | null;
  /** Opens a most-reported row's body. */
  onOpenBody?: ((bodyId: string) => void) | undefined;
  className?: string;
}) {
  return (
    <div
      data-slot="metrics-showing-up"
      className={cn('flex min-w-0 flex-col gap-(--space-5_5)', className)}
    >
      <ColumnHead>Showing up</ColumnHead>
      <ShowingUpStats week={data.week} />
      <Section title="Each day">
        <PulseStrips
          days={days}
          pulse={data.pulse}
          bounties={data.bounties}
          vantage={data.vantage}
          defaultActive={pulseActive ?? null}
        />
      </Section>
      <Section title="Reports by vantage" end={<SpanTag>This season</SpanTag>}>
        <VantageSplit counts={data.vantage} />
      </Section>
      <Section title="Most-reported" end={<SpanTag>This season</SpanTag>}>
        <MostReported rows={data.mostReported} timeZone={timeZone} onOpenBody={onOpenBody} />
      </Section>
      <Section
        title="Ways to sign in"
        end={
          // Absent, not `null`, from a server older than this page (a rollout, a rollback).
          data.signInMethods != null && (
            <SpanTag>As of {instantLabel(data.signInMethods.readAt, timeZone)}</SpanTag>
          )
        }
      >
        <WaysToSignIn counts={data.signInMethods?.counts ?? null} />
      </Section>
    </div>
  );
}
