import { api } from '@skating/convex/api';
import {
  currentSeason,
  LEDGER_METER_KEYS,
  type LedgerMeterKey,
  type LedgerRateKind,
  ledgerMonthOf,
} from '@skating/core';
import type { ReactNode } from 'react';

import { Button } from '@/components/kit/button';
import { PersonLockup } from '@/components/kit/person-lockup';
import { Section } from '@/components/kit/section-slug';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/kit/sheet';
import { SkeletonText } from '@/components/kit/skeleton';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { cn } from '@/lib/utils';

import { isFailed, read, useConsoleReadSet } from '../../../reads/consoleReads';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import { type LedgerRateRef, splitRateRef } from '../../ledgerSearch';
import { type LedgerAccess, writesLedger } from '../ledgerGates';
import type { LedgerHistoryView, LedgerRatesView, LedgerRateView } from '../ledgerTypes';
import type { LedgerWrites } from '../useLedgerWrites';
import { ChangeRate, ChangeRateSheet } from './ChangeRate';
import {
  changedThisSeason,
  formatLimit,
  formatMicros,
  historyFacts,
  type RateRow,
  rateRows,
  seasonFraction,
  seasonMonths,
  utcDayShort,
} from './sheetModel';
import * as W from './sheetWords';

/**
 * **Rates** and **Change rate** (boards *6.1 | Rates*, *6.1 | Rates | Change Rate*) — a sheet over the
 * ledger while `?rates=1`, with *Change rate* open beside it on `?rate=<meter>.<kind>`.
 *
 * - **Its reads, on demand** (only while open): `ledger.rates` (the versions in force and scheduled,
 *   a scheduled one drawn dashed) and the rates' history (`{ kind: 'rates' }`, for *Changed this
 *   season*); Change rate reads its own history and preview. A failure is a toast; the place stays
 *   empty, never a figure drawn as current.
 * - **The head's two figures**: *Prices and limits in use* and *Changed this season*.
 * - **Per unit**: one row per meter — Open-Meteo, ORS, Resend, Fly, R2; **no Anthropic rows**
 *   (ruling 2: invoice-only) — its price in force, its track across the season (a scheduled change
 *   dashed), its *From* day and who set it. **Free tiers**: the same for limits, each in its own
 *   period (*10,000 per day*, *10 GB stored*). A meter with nothing typed is an invitation to type
 *   the first, never a number (ruling 9): nothing ships with one.
 * - With `read` access: everything drawn, read-only — a row opens its history, never a form.
 */
export type RatesSheetProps = {
  access: LedgerAccess;
  writes: LedgerWrites;
  /** *Change rate* open on this meter's price or limit, or `undefined`. */
  rate?: LedgerRateRef;
  now: number;
  timeZone?: string;
  /** Open *Change rate* on a meter's price or limit, or close it (`undefined`). */
  onRate: (rate: LedgerRateRef | undefined) => void;
  /** Close the sheet (Esc, *Close*). */
  onClose: () => void;
};

/** The sheet, wired: its two reads (only while mounted), and Change rate when the URL asks. */
export function RatesSheet(props: RatesSheetProps) {
  const { access, rate, writes, now, timeZone, onRate } = props;
  const canRead = access !== 'withheld';
  const { reads } = useConsoleReadSet({
    rates: canRead ? read(api.ledger.rates, {}) : null,
    history: canRead ? read(api.ledger.history, { target: { kind: 'rates' } }) : null,
  });
  useFailureToast(isFailed(reads.rates) ? reads.rates : null, W.RATES_FAILED, 'ledger-rates');
  useFailureToast(
    isFailed(reads.history) ? reads.history : null,
    W.HISTORY_FAILED,
    'ledger-rates-history',
  );
  const rates = isFailed(reads.rates) ? null : reads.rates;
  const history = isFailed(reads.history) ? null : reads.history;
  const ref = rate === undefined ? null : splitRateRef(rate);
  const versions =
    ref === null ? [] : ref.kind === 'price' ? (rates?.prices ?? []) : (rates?.limits ?? []);
  const inForce =
    ref === null
      ? null
      : (rateRows(versions, ref.kind, now).find((r) => r.meter === ref.meter)?.current ?? null);
  return (
    <RatesSheetView
      {...props}
      rates={rates}
      history={history}
      changeRate={
        ref === null || rates === undefined ? null : (
          <ChangeRate
            key={rate}
            meter={ref.meter}
            kind={ref.kind}
            access={access}
            writes={writes}
            inForce={inForce}
            now={now}
            {...(timeZone !== undefined && { timeZone })}
            onClose={() => onRate(undefined)}
          />
        )
      }
    />
  );
}

export type RatesSheetViewProps = RatesSheetProps & {
  /** `undefined` while on its way; `null` when the read failed (said in a toast). */
  rates: LedgerRatesView | null | undefined;
  history: LedgerHistoryView | null | undefined;
  /** Change rate's body, nested over this sheet while `rate` is set. */
  changeRate?: ReactNode;
  /** Where the sheet portals (a story's frame). */
  container?: HTMLElement | null;
  /** Whether the page behind is inert while open (a story's pair keeps both live). */
  modal?: boolean;
};

/** The sheet, drawn (the stories' entry: no read). */
export function RatesSheetView({
  access,
  rate,
  now,
  onRate,
  onClose,
  rates,
  history,
  changeRate,
  container,
  modal = true,
}: RatesSheetViewProps) {
  const season = currentSeason(now);
  const prices =
    rates === null || rates === undefined ? null : rateRows(rates.prices, 'price', now);
  const limits =
    rates === null || rates === undefined ? null : rateRows(rates.limits, 'limit', now);
  return (
    <Sheet
      open
      modal={modal}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        size="default"
        data-ledger-sheet="rates"
        data-access={access}
        {...(container !== undefined && { container })}
      >
        <SheetHeader>
          <SheetTitle>{W.RATES_TITLE}</SheetTitle>
          <SheetDescription>{W.RATES_KICKER}</SheetDescription>
        </SheetHeader>
        <SheetBody className="gap-(--space-10) pt-(--space-5)">
          <Stats prices={prices} limits={limits} history={history} season={season} />
          <RateSection
            title={W.PER_UNIT}
            kind="price"
            rows={prices}
            access={access}
            season={season}
            now={now}
            open={rate}
            onRate={onRate}
          />
          <RateSection
            title={W.FREE_TIERS}
            kind="limit"
            rows={limits}
            access={access}
            season={season}
            now={now}
            open={rate}
            onRate={onRate}
          />
        </SheetBody>
        <ChangeRateSheet
          open={rate !== undefined && changeRate != null}
          onClose={() => onRate(undefined)}
          {...(container !== undefined && { container })}
        >
          {changeRate}
        </ChangeRateSheet>
      </SheetContent>
    </Sheet>
  );
}

function Stats({
  prices,
  limits,
  history,
  season,
}: {
  prices: RateRow[] | null;
  limits: RateRow[] | null;
  history: LedgerHistoryView | null | undefined;
  season: number;
}) {
  const inUse =
    prices === null || limits === null
      ? null
      : {
          prices: prices.filter((r) => r.current !== null).length,
          limits: limits.filter((r) => r.current !== null).length,
        };
  const changed = history == null ? null : changedThisSeason(history.lines, season);
  const newest = changed?.[0];
  const newestFacts = newest === undefined ? null : historyFacts(newest);
  return (
    <StatGrid columns={2} ruled={false} data-slot="ledger-rates-stats">
      <StatTile
        data-slot="ledger-rates-in-use"
        label={W.STAT_IN_USE}
        value={inUse === null ? '—' : String(inUse.prices + inUse.limits)}
        tone={inUse === null || inUse.prices + inUse.limits === 0 ? 'dim' : 'default'}
        loading={prices === null && limits === null && history === undefined}
        sub={inUse === null ? W.STAT_FAILED : W.inUseLine(inUse.prices, inUse.limits)}
      />
      <StatTile
        data-slot="ledger-rates-changed"
        label={W.STAT_CHANGED}
        value={changed === null ? '—' : String(changed.length)}
        tone={changed === null || changed.length === 0 ? 'dim' : 'default'}
        loading={history === undefined}
        sub={
          changed === null
            ? W.STAT_FAILED
            : newestFacts === null || newestFacts.subject === null
              ? W.CHANGED_NONE
              : W.changedLine(
                  newestFacts.subject,
                  newestFacts.tail?.day != null ? utcDayShort(newestFacts.tail.day) : '',
                )
        }
      />
    </StatGrid>
  );
}

function RateSection({
  title,
  kind,
  rows,
  access,
  season,
  now,
  open,
  onRate,
}: {
  title: string;
  kind: LedgerRateKind;
  rows: RateRow[] | null;
  access: LedgerAccess;
  season: number;
  now: number;
  open: LedgerRateRef | undefined;
  onRate: (rate: LedgerRateRef) => void;
}) {
  const byMeter = new Map(rows?.map((r) => [r.meter, r]) ?? []);
  const typed = rows?.length ?? 0;
  return (
    <Section title={title} count={typed} data-slot={`ledger-rates-${kind}`}>
      <Table aria-label={title} className="-mx-gutter w-[calc(100%+2*var(--gap-gutter))]">
        <TableHeader>
          <TableRow>
            <TableHead sticky={false} className="w-[9rem]">
              {W.COL_PROVIDER}
            </TableHead>
            <TableHead sticky={false} className="w-[8.5rem]">
              {W.COL_UNIT}
            </TableHead>
            <TableHead sticky={false} align="end" className="w-[9rem]">
              {kind === 'price' ? W.COL_PRICE : W.COL_FREE_UP_TO}
            </TableHead>
            <TableHead sticky={false}>
              <span className="flex flex-col gap-(--space-1_5)">
                <span>{W.COL_SEASON}</span>
                <MonthLetters season={season} now={now} />
              </span>
            </TableHead>
            <TableHead sticky={false} className="w-[4.5rem]">
              {W.COL_FROM}
            </TableHead>
            <TableHead sticky={false} className="w-[7rem]">
              {W.COL_SET_BY}
            </TableHead>
            <TableHead sticky={false} className="w-[6.5rem]">
              <span className="sr-only">{W.CHANGE}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {LEDGER_METER_KEYS.map((meter) => {
            const ref: LedgerRateRef = `${meter}.${kind}`;
            const row = byMeter.get(meter);
            if (rows === null) {
              return (
                <TableRow key={meter} data-slot="ledger-rate-loading">
                  <TableCell colSpan={7}>
                    <SkeletonText width="60%" />
                  </TableCell>
                </TableRow>
              );
            }
            return row === undefined ? (
              <EmptyRow
                key={meter}
                meter={meter}
                kind={kind}
                access={access}
                onRate={() => onRate(ref)}
              />
            ) : (
              <TypedRow
                key={meter}
                row={row}
                access={access}
                season={season}
                now={now}
                open={open === ref}
                onRate={() => onRate(ref)}
              />
            );
          })}
        </TableBody>
      </Table>
      {rows !== null && typed === 0 && (
        <p
          data-slot={`ledger-rates-${kind}-empty`}
          className="m-0 text-assist leading-list text-fg3"
        >
          {kind === 'price' ? W.PRICE_EMPTY_LINE : W.LIMIT_EMPTY_LINE}
        </p>
      )}
    </Section>
  );
}

const providerOf = (meter: LedgerMeterKey) => W.METER_LABEL[meter];

/** A version's figure: a price per unit, or a limit and its period. */
function figureOf(v: LedgerRateView): ReactNode {
  if (v.stops) return W.STOPPED;
  if (v.kind === 'price') return v.priceMicros === null ? '—' : formatMicros(v.priceMicros);
  return (
    <>
      {v.limitBase === null ? '—' : formatLimit(v.limitBase, v.meter)}
      {W.limitUnit(v.meter)}{' '}
      {v.period !== null && (
        <span className="font-(family-name:--family-sans) text-assist text-fg3">
          {W.PERIOD_WORDS[v.period]}
        </span>
      )}
    </>
  );
}

function TypedRow({
  row,
  access,
  season,
  now,
  open,
  onRate,
}: {
  row: RateRow;
  access: LedgerAccess;
  season: number;
  now: number;
  open: boolean;
  onRate: () => void;
}) {
  const shown = row.current ?? row.scheduled[0] ?? null;
  // The next version to start, under the figure in force (or under *Not yet* when none is): its
  // figure and day are always said, even when it is the only one.
  const next = row.scheduled[0];
  return (
    <TableRow
      data-slot="ledger-rate-row"
      data-meter={row.meter}
      clickable
      selected={open}
      onClick={onRate}
    >
      <TableCell lead>{providerOf(row.meter)}</TableCell>
      <TableCell className="text-assist">{W.unitName(row.meter)}</TableCell>
      <TableCell align="end">
        <span className="flex flex-col items-end gap-(--space-1)">
          <span
            data-slot="ledger-rate-figure"
            className={cn(
              'font-(family-name:--family-mono) whitespace-nowrap',
              row.current === null ? 'text-fg3' : 'text-fg',
            )}
          >
            {row.current === null ? W.NONE_IN_FORCE : figureOf(row.current)}
          </span>
          {next !== undefined && (
            <span
              data-slot="ledger-rate-scheduled"
              className="text-assist whitespace-nowrap text-fg3"
            >
              {scheduledLine(next)}
            </span>
          )}
        </span>
      </TableCell>
      <TableCell>
        <Track row={row} season={season} now={now} />
      </TableCell>
      <TableCell mono>{shown === null ? '—' : utcDayShort(shown.effectiveDay)}</TableCell>
      <TableCell>
        {shown !== null && (
          <PersonLockup name={shown.setBy.name} src={shown.setBy.profileImageUrl} size="sm" />
        )}
      </TableCell>
      <TableCell align="end">
        <Button
          size="xs"
          data-slot="ledger-rate-open"
          onClick={(e) => {
            // The row presses `onRate` too: the button's press is its own, not a second one.
            e.stopPropagation();
            onRate();
          }}
        >
          {writesLedger(access) ? W.CHANGE : W.VIEW}
        </Button>
      </TableCell>
    </TableRow>
  );
}

/** A scheduled version, under the figure in force ("$0.0035 from 1 Nov"). */
const scheduledLine = (s: LedgerRateView): string =>
  W.SCHEDULED(s.stops ? W.STOPPED : figureText(s), utcDayShort(s.effectiveDay));

/** A version's figure as plain text (a scheduled line). */
function figureText(v: LedgerRateView): string {
  if (v.kind === 'price') return v.priceMicros === null ? '—' : formatMicros(v.priceMicros);
  const figure = `${v.limitBase === null ? '—' : formatLimit(v.limitBase, v.meter)}${W.limitUnit(v.meter)}`;
  return v.period === null ? figure : `${figure} ${W.PERIOD_WORDS[v.period]}`;
}

function EmptyRow({
  meter,
  kind,
  access,
  onRate,
}: {
  meter: LedgerMeterKey;
  kind: LedgerRateKind;
  access: LedgerAccess;
  onRate: () => void;
}) {
  return (
    <TableRow data-slot="ledger-rate-empty-row" data-meter={meter} dim>
      <TableCell>{providerOf(meter)}</TableCell>
      <TableCell className="text-assist">{W.unitName(meter)}</TableCell>
      <TableCell align="end" className="text-assist">
        {kind === 'price' ? W.NO_PRICE : W.NO_LIMIT}
      </TableCell>
      <TableCell />
      <TableCell />
      <TableCell />
      <TableCell align="end">
        {writesLedger(access) && (
          <Button size="xs" data-slot="ledger-rate-set" onClick={onRate}>
            {kind === 'price' ? W.SET_PRICE : W.SET_LIMIT}
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

/** J A S O N D J F M A M J over the track, this month lit. */
function MonthLetters({ season, now }: { season: number; now: number }) {
  const current = ledgerMonthOf(now);
  return (
    <span className="grid grid-cols-12" aria-hidden="true">
      {seasonMonths(season).map((m) => (
        <span
          key={m}
          className={cn(
            'font-(family-name:--family-mono) text-kick leading-none',
            m === current ? 'font-semibold text-fg' : 'text-fg3',
          )}
        >
          {monthLetter(m)}
        </span>
      ))}
    </span>
  );
}
const monthLetter = (m: string) => 'JFMAMJJASOND'[Number(m.slice(5)) - 1] ?? '';

/**
 * The version's track across the season: the price or limit in force as a solid run from its day
 * (or July) on, a scheduled change dashed from its day, and today's tick.
 */
function Track({ row, season, now }: { row: RateRow; season: number; now: number }) {
  const today = seasonFraction(now, season);
  const firstScheduled = row.scheduled[0];
  const solidFrom = row.current === null ? null : seasonFraction(row.current.effectiveDay, season);
  const solidTo =
    firstScheduled === undefined ? 1 : seasonFraction(firstScheduled.effectiveDay, season);
  const pct = (f: number) => `${(f * 100).toFixed(2)}%`;
  return (
    <span data-slot="ledger-rate-track" className="relative block h-[0.75rem]" aria-hidden="true">
      <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line2" />
      {solidFrom !== null && (
        <span
          data-slot="ledger-rate-track-run"
          className="absolute top-1/2 h-[2px] -translate-y-1/2 bg-fg2"
          style={{ left: pct(solidFrom), width: pct(Math.max(0, solidTo - solidFrom)) }}
        />
      )}
      {row.scheduled.map((s, i) => {
        const from = seasonFraction(s.effectiveDay, season);
        const to =
          i + 1 < row.scheduled.length
            ? seasonFraction((row.scheduled[i + 1] as LedgerRateView).effectiveDay, season)
            : 1;
        return (
          <span
            key={s.id}
            data-slot="ledger-rate-track-scheduled"
            className="absolute top-1/2 h-0 -translate-y-1/2 border-0 border-t-2 border-dashed border-fg3"
            style={{ left: pct(from), width: pct(Math.max(0, to - from)) }}
          />
        );
      })}
      <span className="absolute top-0 h-full w-px bg-fg" style={{ left: pct(today) }} />
    </span>
  );
}
