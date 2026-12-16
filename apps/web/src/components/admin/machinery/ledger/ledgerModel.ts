import {
  currentSeason,
  daysInLedgerMonth,
  divideHalfEven,
  LEDGER_METER_KEYS,
  LEDGER_METERS,
  LEDGER_PROVIDER_KEYS,
  LEDGER_PROVIDERS,
  type LedgerLimitPeriod,
  type LedgerMeterKey,
  type LedgerMonth,
  type LedgerProviderKey,
  type LedgerUse,
  ledgerMonthOf,
} from '@skating/core';
import { clock, dayMonth } from '../../shell/timeWords';
import { centsWords, changedWhen } from '../frame/ledgerFrame';
import { limitOf, type MeterFigures, meterLimitFacts } from '../ledgerLimits';
import { ledgerCellOf } from '../ledgerSearch';
import { type LedgerAccess, writesLedger } from './ledgerGates';
import type {
  LedgerCellView,
  LedgerInvoiceView,
  LedgerLimitView,
  LedgerSeasonView,
} from './ledgerTypes';
import * as L from './ledgerWords';

/**
 * **The Cost ledger page's view model** (board 6.1) — what the page draws, every fact a string or a
 * number it doesn't compute. Pure: the season read, the viewer's access, the clock and the URL's
 * `cell` in; the page out. Dollars stay **integer cents** until `ledgerWords.dollars` formats them;
 * every division (a share, a pace) is core's integer `divideHalfEven`.
 *
 * The rules it holds (*B01-8f — The design*, 8f-2):
 * - **Nothing entered yet is said, never zeros** (ruling 9): a season with no cell is `empty`; its
 *   stats say nothing's entered yet, no column is drawn, no month total reads `$0.00`.
 * - **An invoice replaces the estimate in every total; the estimate stays visible beside it**
 *   (ruling 1, D360): a cell counts what core's `reconcileLedger` counted, and shows the estimate it
 *   replaced beside it.
 * - **Columns only for providers with spend this season** (ruling 7), in the provider picker's order
 *   (core's `LEDGER_PROVIDER_KEYS`), the app's running costs before the founder's tooling; *Other*
 *   bills after their use's providers, by name.
 * - ***Last changed hh:mm*** from `computedAt` (Ma140: when the rollup last changed a month row, not
 *   when it last checked).
 * - **A truncated season says its figures may be short** (`invoicesTruncated`).
 * - **Read-only for an admin without ledger editing**: no cell is a button (`action: null`).
 * - **Free tiers by the limits rule** (`ledgerLimits`): only a meter with a typed limit gets a row; a
 *   day's limit against today's count, a month's against the month, a stored limit against the
 *   newest level, a minute's or an hour's in words only.
 */

/** What a cell does when pressed (only with `write` access: a reader's cells aren't buttons). */
export type LedgerCellAction =
  /** One invoice covers it: Edit invoice. */
  | { kind: 'open'; invoiceId: string }
  /** Several do (Ma133): the *Invoices* list narrowed to this provider-month (`cell=`). */
  | { kind: 'list'; month: LedgerMonth; column: string }
  /** None does: Add an invoice, its provider and month filled. */
  | { kind: 'add'; provider: LedgerProviderKey; month: LedgerMonth };

export interface LedgerColumnHead {
  column: string;
  /** The provider's name, or an *Other* bill's own. */
  label: string;
  /** The sub-line under it: how its season was counted (*invoiced*, *estimated*, or both). */
  sub: string;
  use: LedgerUse;
  /** The first column of its use (a rule is drawn before tooling when both uses are on the page). */
  firstOfUse: boolean;
}

export interface LedgerCellModel {
  column: string;
  month: LedgerMonth;
  /** What it counts (*$25.00*), the dash for nothing, or empty for a month still to come. */
  text: string;
  counted: 'invoice' | 'estimate' | null;
  /** The estimate an invoice replaced, shown beside it (ruling 1), or `null`. */
  besideText: string | null;
  /** How many live invoices cover it. */
  invoices: number;
  /** `null`: not a button (read-only, or a month still to come with nothing to open). */
  action: LedgerCellAction | null;
  /** The button's accessible name, or `null`. */
  actionLabel: string | null;
}

export interface LedgerMonthRow {
  month: LedgerMonth;
  /** *Jul*. */
  label: string;
  /** The current month (*so far*). */
  soFar: boolean;
  /** A month still to come. */
  toCome: boolean;
  cells: LedgerCellModel[];
  /** The month's counted dollars; the dash for a month with nothing; empty for one to come. */
  totalText: string;
}

export interface LedgerStat {
  label: string;
  value: string;
  sub: string;
  /** `dim`: nothing to count. */
  tone: 'default' | 'dim';
}

export interface LedgerSpendBar {
  month: LedgerMonth;
  /** *Sep*. */
  label: string;
  /** *September 2026* (the hover plate's title). */
  title: string;
  invoicedCents: number;
  estimatedCents: number;
  toCome: boolean;
}

export interface LedgerFreeTierRow {
  meter: LedgerMeterKey;
  provider: string;
  unit: string;
  /** The heading of the month column (*October*). */
  monthLabel: string;
  monthText: string;
  seasonText: string;
  /** The season figure is a level's newest reading (its title says so). */
  seasonIsLevel: boolean;
  /** The provider's own count, said under the table (Resend's), or `null` where it reports none. */
  providerNote: string | null;
  /**
   * The figure against the typed limit (`value` and `max` in units), or words only — a minute's or
   * an hour's limit, or no figure for its period (`value: null`).
   */
  limit: {
    value: number | null;
    max: number;
    text: string;
    period: LedgerLimitPeriod;
    /** `limitTone`'s, as Health and Weather draw it: amber from 70 %, red at the limit. */
    tone: 'default' | 'warn' | 'bad';
  };
}

export interface LedgerInvoiceCard {
  id: string;
  label: string;
  monthText: string;
  amountText: string;
  /** Its note (or number), how it's spread, then who entered it. */
  sub: string;
}

export interface LedgerPageView {
  access: LedgerAccess;
  season: number;
  /** The season is the current one (the picker says *Current season*). */
  current: boolean;
  /** *Last changed 12:10*, or `null` before the first rollup. */
  updatedText: string | null;
  /** Nothing invoiced or priced this season: the honest empty page (ruling 9). */
  empty: boolean;
  truncated: boolean;
  stats: { season: LedgerStat; month: LedgerStat; largest: LedgerStat };
  /** Both uses have columns: the head names each use over its columns. */
  bothUses: boolean;
  columns: LedgerColumnHead[];
  rows: LedgerMonthRow[];
  seasonRow: { cells: string[]; totalText: string };
  spend: LedgerSpendBar[];
  freeTiers: LedgerFreeTierRow[];
  invoices: LedgerInvoiceCard[];
  /** How many live invoices the season holds (the pane's count, before any narrowing). */
  invoiceCount: number;
  /** The pane narrowed to one cell (`cell=`), or `null`. */
  narrowed: { label: string; monthText: string } | null;
}

export interface LedgerPageInputs {
  season: LedgerSeasonView;
  access: LedgerAccess;
  now: number;
  timeZone?: string;
  /** The URL's `cell=` (`<month>.<column>`): the *Invoices* list narrowed to it. */
  cell?: string;
  /**
   * Today's typed limits (`ledger.totals`' `limits`, as Machinery's frame holds them): *Free tiers*
   * holds the current month against these, as every other page draws them. Absent while not held.
   */
  limitsToday?: readonly LedgerLimitView[];
}

// ── Helpers (exported for their tests) ──────────────────────────────────────────────────────────

const PICKER_ORDER = new Map<string, number>(LEDGER_PROVIDER_KEYS.map((k, i) => [k, i]));
const USES: readonly LedgerUse[] = ['running', 'tooling'];

/**
 * The columns drawn: exactly the columns with anything counted this season (ruling 7), the app's
 * running costs first, then tooling; inside a use, the provider picker's order, *Other* bills last
 * by name.
 */
export function columnsOf(
  cells: readonly LedgerCellView[],
  labelOf: (column: string, provider: LedgerProviderKey) => string,
): { column: string; provider: LedgerProviderKey; use: LedgerUse; label: string }[] {
  const seen = new Map<string, { provider: LedgerProviderKey; use: LedgerUse }>();
  for (const c of cells) {
    if (c.counted !== null && !seen.has(c.column)) {
      seen.set(c.column, { provider: c.provider, use: c.use });
    }
  }
  return [...seen.entries()]
    .map(([column, { provider, use }]) => ({
      column,
      provider,
      use,
      label: labelOf(column, provider),
    }))
    .sort(
      (a, b) =>
        USES.indexOf(a.use) - USES.indexOf(b.use) ||
        (PICKER_ORDER.get(a.provider) ?? 0) - (PICKER_ORDER.get(b.provider) ?? 0) ||
        a.label.localeCompare(b.label, 'en-US') ||
        a.column.localeCompare(b.column),
    );
}

/** The live invoices covering `month` in `column`. */
export function invoicesCovering(
  invoices: readonly LedgerInvoiceView[],
  month: LedgerMonth,
  column: string,
): LedgerInvoiceView[] {
  return invoices.filter((i) => i.column === column && i.month <= month && month <= i.lastMonth);
}

/** *Last changed 12:10* (on another day than now: *Last changed Oct 12, 12:10*); `null` before any. */
export function lastChangedOf(
  computedAt: number | null,
  now: number,
  timeZone?: string,
): string | null {
  return computedAt === null ? null : L.lastChanged(changedWhen(computedAt, now, timeZone));
}

/** `part` of `whole` as a whole percent (half to even); `null` without a whole. */
export function percentOf(part: number, whole: number): number | null {
  return whole <= 0 ? null : divideHalfEven(part * 100, whole);
}

/**
 * A month's estimate carried to its end at its pace so far: what it estimated through
 * `throughDay`, times the month's days over the days metered. `null` without a metered day.
 */
export function paceOf(
  estimatedCents: number,
  month: LedgerMonth,
  throughDay: number | null,
): number | null {
  if (throughDay === null || throughDay <= 0) return null;
  return divideHalfEven(estimatedCents * daysInLedgerMonth(month), throughDay);
}

const sumCents = (cells: readonly LedgerCellView[], kind: 'invoice' | 'estimate') =>
  cells.filter((c) => c.counted === kind).reduce((n, c) => n + c.countedCents, 0);

// ── The page ────────────────────────────────────────────────────────────────────────────────────

/** The page for one season's read. */
export function ledgerPageOf({
  season: s,
  access,
  now,
  timeZone,
  cell,
  limitsToday,
}: LedgerPageInputs): LedgerPageView {
  const write = writesLedger(access);
  const nowMonth = ledgerMonthOf(now);
  const soFar = new Set(s.monthsSoFar);
  const empty = s.cells.length === 0;

  // ── Columns ──
  const invoiceLabel = new Map(s.invoices.map((i) => [i.column, i.label]));
  const labelOf = (column: string, provider: LedgerProviderKey) =>
    invoiceLabel.get(column) ?? LEDGER_PROVIDERS[provider].label;
  const cols = columnsOf(s.cells, labelOf);
  const bothUses = USES.every((u) => cols.some((c) => c.use === u));
  const cellAt = new Map(s.cells.map((c) => [`${c.month} ${c.column}`, c]));
  const columns: LedgerColumnHead[] = cols.map((c, i) => {
    const kinds = new Set(
      s.cells.filter((x) => x.column === c.column && x.counted !== null).map((x) => x.counted),
    );
    return {
      column: c.column,
      label: c.label,
      sub:
        kinds.size > 1
          ? L.COUNTED_AS.both
          : kinds.has('invoice')
            ? L.COUNTED_AS.invoice
            : L.COUNTED_AS.estimate,
      use: c.use,
      firstOfUse: i === 0 || cols[i - 1]?.use !== c.use,
    };
  });

  // ── Rows ──
  const monthCents = new Map(s.totals.byMonth.map((m) => [m.month, m.cents]));
  const rows: LedgerMonthRow[] = s.months.map((month) => {
    const toCome = !soFar.has(month);
    const monthText = L.monthYear(month);
    const cells = cols.map((c): LedgerCellModel => {
      const x = cellAt.get(`${month} ${c.column}`);
      const counted = x?.counted ?? null;
      const covering = invoicesCovering(s.invoices, month, c.column);
      let action: LedgerCellAction | null = null;
      let actionLabel: string | null = null;
      if (write) {
        const [only] = covering;
        if (covering.length > 1) {
          action = { kind: 'list', month, column: c.column };
          actionLabel = L.listInvoicesLabel(c.label, monthText, covering.length);
        } else if (only !== undefined) {
          action = { kind: 'open', invoiceId: only.id };
          actionLabel = L.openInvoiceLabel(c.label, monthText);
        } else if (!toCome) {
          action = { kind: 'add', provider: c.provider, month };
          actionLabel = L.addInvoiceLabel(c.label, monthText);
        }
      }
      return {
        column: c.column,
        month,
        text:
          x === undefined || counted === null ? (toCome ? '' : L.DASH) : centsWords(x.countedCents),
        counted,
        besideText:
          counted === 'invoice' && x?.estimateCents != null ? centsWords(x.estimateCents) : null,
        invoices: covering.length,
        action,
        actionLabel,
      };
    });
    const any = cells.some((c) => c.counted !== null);
    return {
      month,
      label: L.monthShort(month),
      soFar: month === nowMonth,
      toCome,
      cells,
      totalText: any ? centsWords(monthCents.get(month) ?? 0) : toCome ? '' : L.DASH,
    };
  });
  const columnCents = new Map(s.totals.byColumn.map((c) => [c.column, c.cents]));
  const seasonRow = {
    cells: cols.map((c) => centsWords(columnCents.get(c.column) ?? 0)),
    totalText: empty ? L.DASH : centsWords(s.totals.countedCents),
  };

  // ── Stats ──
  const anyInvoice = s.cells.some((c) => c.counted === 'invoice');
  const anyEstimate = s.cells.some((c) => c.counted === 'estimate');
  const seasonStat: LedgerStat = empty
    ? { label: L.THIS_SEASON, value: L.DASH, sub: L.NOTHING_YET, tone: 'dim' }
    : {
        label: L.THIS_SEASON,
        value: centsWords(s.totals.countedCents),
        sub: [
          L.split(
            anyInvoice ? centsWords(s.totals.invoicedCents) : null,
            anyEstimate ? centsWords(s.totals.estimatedCents) : null,
          ),
          s.invoicesTruncated ? L.MAY_BE_SHORT : null,
        ]
          .filter(Boolean)
          .join(' · '),
        tone: 'default',
      };
  const statMonth = s.monthsSoFar.at(-1) ?? s.months[0] ?? nowMonth;
  const monthCells = s.cells.filter((c) => c.month === statMonth && c.counted !== null);
  const isNow = statMonth === nowMonth;
  let monthStat: LedgerStat;
  if (monthCells.length === 0) {
    monthStat = {
      label: L.monthStat(statMonth, isNow),
      value: L.DASH,
      sub: empty ? L.FIRST_INVOICE_HINT : L.NOTHING_THIS_MONTH,
      tone: 'dim',
    };
  } else {
    const estimated = sumCents(monthCells, 'estimate');
    const invoiced = sumCents(monthCells, 'invoice');
    const hasEstimate = monthCells.some((c) => c.counted === 'estimate');
    const hasInvoice = monthCells.some((c) => c.counted === 'invoice');
    const days = s.meterMonths
      .filter((m) => m.month === statMonth)
      .map((m) => m.days.at(-1)?.day ?? 0);
    const lastDay = days.length === 0 ? null : Math.max(...days);
    const pace = isNow && hasEstimate ? paceOf(estimated, statMonth, lastDay) : null;
    monthStat = {
      label: L.monthStat(statMonth, isNow),
      value: centsWords(monthCents.get(statMonth) ?? 0),
      sub:
        pace !== null
          ? L.onPace(centsWords(pace))
          : L.split(
              hasInvoice ? centsWords(invoiced) : null,
              hasEstimate ? centsWords(estimated) : null,
            ),
      tone: 'default',
    };
  }
  const top = s.totals.byColumn[0];
  const topCol = top === undefined ? undefined : cols.find((c) => c.column === top.column);
  const pct = top === undefined ? null : percentOf(top.cents, s.totals.countedCents);
  const largest: LedgerStat =
    top === undefined || topCol === undefined || top.cents <= 0 || pct === null
      ? { label: L.LARGEST_PROVIDER, value: L.DASH, sub: L.LARGEST_WAITS, tone: 'dim' }
      : {
          label: L.LARGEST_PROVIDER,
          value: centsWords(top.cents),
          sub: L.share(topCol.label, pct),
          tone: 'default',
        };

  // ── Spend ──
  const spend: LedgerSpendBar[] = s.months.map((month) => {
    const these = s.cells.filter((c) => c.month === month);
    return {
      month,
      label: L.monthShort(month),
      title: L.monthYearLong(month),
      invoicedCents: sumCents(these, 'invoice'),
      estimatedCents: sumCents(these, 'estimate'),
      toCome: !soFar.has(month),
    };
  });

  // ── Invoices ──
  const target = cell === undefined ? null : ledgerCellOf(cell);
  const listed =
    target === null ? s.invoices : invoicesCovering(s.invoices, target.month, target.column);
  const invoices = listed.map(
    (i): LedgerInvoiceCard => ({
      id: i.id,
      label: i.label,
      monthText: L.monthSpan(i.month, i.lastMonth),
      amountText: centsWords(i.amountCents),
      sub: [
        i.note ?? i.number,
        i.monthsCovered > 1 ? L.spreadOver(i.monthsCovered) : null,
        L.addedBy(i.createdBy.name),
      ]
        .filter((p): p is string => p !== null && p !== '')
        .join(' · '),
    }),
  );
  const narrowed =
    target === null
      ? null
      : {
          label: invoiceLabel.get(target.column) ?? labelOfColumn(target.column),
          monthText: L.monthYear(target.month),
        };

  return {
    access,
    season: s.season,
    current: s.season === currentSeason(now),
    updatedText: lastChangedOf(s.computedAt, now, timeZone),
    empty,
    truncated: s.invoicesTruncated,
    stats: { season: seasonStat, month: monthStat, largest },
    bothUses,
    columns,
    rows,
    seasonRow,
    spend,
    freeTiers: freeTiersOf(s, now, limitsToday, timeZone),
    invoices,
    invoiceCount: s.invoices.length,
    narrowed,
  };
}

/** A column's name with no invoice to borrow it from: its provider's, or the column itself. */
function labelOfColumn(column: string): string {
  return (LEDGER_PROVIDER_KEYS as readonly string[]).includes(column)
    ? LEDGER_PROVIDERS[column as LedgerProviderKey].label
    : column;
}

/**
 * The free tiers: one row per meter whose latest month this season carries a typed limit (none
 * where untyped, ruling 6; R2 has no row until it has a reading), in the meters' order. The current
 * month is held against the limit in force **today** (`limitsToday`, `ledger.totals`' `limits` — the
 * one every page draws), so a limit typed or stopped today shows here at once, as on Weather and
 * Health; an earlier month (or, before the totals are held, any month) against the limit in force on
 * its last metered day. The figure is the limit's own period's (`ledgerLimits`), by the meter's
 * measure: a sum meter's today's count for a day's limit (only in the current month, once today is
 * rolled up) and its month for a month's, a level meter's newest reading for a stored one; a minute's
 * or an hour's limit in words only.
 */
/** Resend's own count, in the viewer's zone: "Resend’s own count: 1,310 … as of 15 Dec, 16:43". */
function providerNoteOf(
  provider: string,
  count: { count: number; at: number } | null,
  timeZone?: string,
): string | null {
  if (count === null) return null;
  return L.providerCountWords(
    provider,
    L.units(count.count, 'email'),
    `${dayMonth(count.at, timeZone)}, ${clock(count.at, timeZone)}`,
  );
}

export function freeTiersOf(
  s: LedgerSeasonView,
  now: number,
  limitsToday?: readonly LedgerLimitView[],
  timeZone?: string,
): LedgerFreeTierRow[] {
  const nowMonth = ledgerMonthOf(now);
  const today = new Date(now).getUTCDate();
  return LEDGER_METER_KEYS.flatMap((meter): LedgerFreeTierRow[] => {
    const months = s.meterMonths.filter((m) => m.meter === meter);
    const latest = months.at(-1);
    if (latest === undefined) return [];
    const typed =
      latest.month === nowMonth && limitsToday !== undefined
        ? limitOf(limitsToday, meter)
        : (s.freeTiers.filter((f) => f.meter === meter).at(-1)?.limit ?? null);
    if (typed === null) return [];
    const def = LEDGER_METERS[meter];
    const per = def.basePerUnit;
    const level = def.measure === 'level';
    const seasonBase = level ? latest.total : months.reduce((n, m) => n + m.total, 0);
    const limitView = { meter, limitBase: typed.limitBase, period: typed.period };
    const todayRow =
      latest.month === nowMonth ? latest.days.find((d) => d.day === today) : undefined;
    // A level meter has no day's count nor month's sum: only its newest reading, as Health holds it.
    const figures: MeterFigures = {
      today: level || todayRow === undefined ? null : todayRow.quantity / per,
      month: level || latest.month !== nowMonth ? null : latest.total / per,
      stored: level ? latest.total / per : null,
    };
    // The one limits rule (`meterLimitFacts`): the figure of the limit's own period, and its tone.
    const facts = meterLimitFacts([limitView], meter, figures);
    const max = limitView.limitBase / per;
    const value = facts.kind === 'bar' ? facts.value : null;
    const tone = facts.kind === 'bar' ? facts.tone : 'default';
    const maxText = L.units(max, def.unit);
    return [
      {
        meter,
        provider: LEDGER_PROVIDERS[def.provider].label,
        unit: L.UNIT_WORDS[def.unit],
        monthLabel: L.monthLong(latest.month),
        monthText: L.units(latest.total / per, def.unit),
        seasonText: L.units(seasonBase / per, def.unit),
        seasonIsLevel: level,
        providerNote: providerNoteOf(
          LEDGER_PROVIDERS[def.provider].label,
          s.freeTiers.filter((f) => f.meter === meter).at(-1)?.providerCount ?? null,
          timeZone,
        ),
        limit: {
          value,
          max,
          period: typed.period,
          tone,
          text:
            value === null
              ? L.limitWords(maxText, typed.period)
              : `${L.units(value, def.unit)} ${L.ofLimit(maxText, typed.period)}`,
        },
      },
    ];
  });
}
