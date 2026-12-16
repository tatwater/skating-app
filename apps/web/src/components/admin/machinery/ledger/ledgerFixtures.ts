import type { Id } from '@skating/convex/dataModel';
import {
  estimateMonth,
  LEDGER_METER_KEYS,
  LEDGER_PROVIDERS,
  type LedgerInvoiceInput,
  type LedgerLimitPeriod,
  type LedgerLimitVersion,
  type LedgerMeterKey,
  type LedgerMeterMonth,
  type LedgerMonth,
  type LedgerPriceVersion,
  type LedgerProviderKey,
  type LedgerUse,
  ledgerColumnOf,
  ledgerDayOf,
  ledgerMonthOf,
  ledgerMonthStartMs,
  ledgerMonthsOfSeason,
  ledgerTotals,
  ledgerUseOf,
  limitInForce,
  priceInForce,
  reconcileLedger,
} from '@skating/core';

import type {
  LedgerFreeTierView,
  LedgerHistoryLine,
  LedgerHistoryView,
  LedgerInvoiceView,
  LedgerPersonView,
  LedgerRatesView,
  LedgerRateView,
  LedgerSeasonView,
  LedgerTotalsView,
} from './ledgerTypes';

/**
 * **The Cost ledger's shared fixtures** (B01-8f-2 seams) — every builder's stories and tests draw from
 * here, so the page, the sheets, Health and the Overview show the same season. Each view is built
 * **through core's real money math** (`reconcileLedger`, `ledgerTotals`, `estimateMonth`,
 * `limitInForce`) the way `ledger.ts` builds it, so a fixture can't say a total the server wouldn't.
 *
 * - **The default is the EMPTY ledger** (`EMPTY_LEDGER`): nothing invoiced, no price, no limit, no
 *   month rolled up — the page as the founder first opens it (ruling 9: an honest "nothing entered
 *   yet", never zeros standing in for nothing).
 * - **`FILLED_LEDGER`**: the board's season as the rulings reshape it — Convex and Vercel invoiced,
 *   Fly priced (a September invoice replacing its estimate, ruling 1), R2 priced per GB-month, Apple's
 *   annual bill spread across twelve months (D363), two Convex bills in September (Ma133), the four
 *   limits typed with their own periods, no Anthropic rate (ruling 2) and an Anthropic invoice.
 *
 * "Today" is {@link LEDGER_NOW}: 14 October 2026, 14:00 UTC — the board's *October so far*.
 */

export const LEDGER_NOW = Date.UTC(2026, 9, 14, 14);
export const LEDGER_SEASON = 2026;
/** When the rollup last changed a month row (the page's *Last changed*, Ma140). */
export const LEDGER_COMPUTED_AT = Date.UTC(2026, 9, 14, 12, 10);

const DAY = 86_400_000;
const at = (month: LedgerMonth, day: number, hour = 0) =>
  ledgerMonthStartMs(month) + (day - 1) * DAY + hour * 3_600_000;

export const TEAGAN: LedgerPersonView = { id: 'p_teagan' as Id<'profiles'>, name: 'Teagan' };
export const SAM: LedgerPersonView = { id: 'p_sam' as Id<'profiles'>, name: 'Sam' };

// ── Builders ────────────────────────────────────────────────────────────────────────────────────

/** An invoice as the season read lists it. */
export function ledgerInvoice(
  over: Partial<LedgerInvoiceView> & { provider: LedgerProviderKey; month: LedgerMonth },
): LedgerInvoiceView {
  const otherName = over.otherName ?? null;
  const otherUse: LedgerUse | null = over.provider === 'other' ? (over.use ?? 'tooling') : null;
  const monthsCovered = over.monthsCovered ?? 1;
  const first = ledgerMonthStartMs(over.month);
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + monthsCovered - 1);
  const createdAt = over.createdAt ?? at(over.month, 1) + 40 * DAY;
  return {
    id: (over.id ?? `inv_${over.provider}_${over.month}`) as Id<'ledgerInvoices'>,
    provider: over.provider,
    column: ledgerColumnOf(over.provider, otherName, otherUse),
    label:
      over.provider === 'other' ? (otherName ?? 'Other') : LEDGER_PROVIDERS[over.provider].label,
    otherName,
    use: ledgerUseOf(over.provider, otherUse),
    month: over.month,
    monthsCovered,
    lastMonth: over.lastMonth ?? ledgerMonthOf(last.getTime()),
    amountCents: over.amountCents ?? 2_500,
    number: over.number ?? null,
    note: over.note ?? null,
    createdBy: over.createdBy ?? TEAGAN,
    createdAt,
    updatedBy: over.updatedBy ?? over.createdBy ?? TEAGAN,
    updatedAt: over.updatedAt ?? createdAt,
  };
}

/** A price or limit version. */
export function ledgerRate(
  over: Partial<LedgerRateView> & Pick<LedgerRateView, 'meter' | 'kind'>,
): LedgerRateView {
  const effectiveDay = over.effectiveDay ?? Date.UTC(2026, 6, 1);
  return {
    id: (over.id ?? `rate_${over.meter}_${over.kind}_${effectiveDay}`) as Id<'ledgerRates'>,
    meter: over.meter,
    kind: over.kind,
    effectiveDay,
    priceMicros: over.priceMicros ?? null,
    limitBase: over.limitBase ?? null,
    period: over.period ?? null,
    stops: over.stops ?? false,
    note: over.note ?? null,
    setBy: over.setBy ?? TEAGAN,
    setAt: over.setAt ?? effectiveDay + 2 * DAY,
  };
}

/** A meter's month, from its days (base units), as the rollup writes it. */
export function meterMonth(
  meter: LedgerMeterKey,
  month: LedgerMonth,
  days: readonly { day: number; quantity: number }[],
): LedgerMeterMonth {
  const level = meter === 'r2';
  const total = level ? (days.at(-1)?.quantity ?? 0) : days.reduce((s, d) => s + d.quantity, 0);
  const peak = days.reduce((m, d) => Math.max(m, d.quantity), 0);
  const peakDay = days.find((d) => d.quantity === peak && days.length > 0)?.day ?? null;
  return { meter, month, days: [...days], total, peak, peakDay };
}

/** Every day from `from` to `to` of a month, each `quantity(day)`. */
const daily = (from: number, to: number, quantity: (day: number) => number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    day: from + i,
    quantity: quantity(from + i),
  }));

const priceVersionOf = (r: LedgerRateView): LedgerPriceVersion => ({
  id: r.id,
  effectiveDay: r.effectiveDay,
  setAt: r.setAt,
  priceMicros: r.priceMicros,
  stops: r.stops,
});
const limitVersionOf = (r: LedgerRateView): LedgerLimitVersion => ({
  id: r.id,
  effectiveDay: r.effectiveDay,
  setAt: r.setAt,
  limitBase: r.limitBase,
  period: r.period,
  stops: r.stops,
});

/** What the ledger holds: the rows a season is read from. */
export type LedgerRecordFixture = {
  invoices: readonly LedgerInvoiceView[];
  /** Every live version (in force, past or scheduled). */
  rates: readonly LedgerRateView[];
  meterMonths: readonly LedgerMeterMonth[];
  computedAt: number | null;
  invoicesTruncated?: boolean;
};

/** `ledger.season` for `record`, at `now`, built as the server builds it. */
export function ledgerSeasonOf(
  record: LedgerRecordFixture,
  { season = LEDGER_SEASON, now = LEDGER_NOW }: { season?: number; now?: number } = {},
): LedgerSeasonView {
  const months = ledgerMonthsOfSeason(season);
  const first = months[0] as LedgerMonth;
  const last = months[months.length - 1] as LedgerMonth;
  const currentMonth = ledgerMonthOf(now);
  const invoices = record.invoices.filter((i) => i.lastMonth >= first && i.month <= last);
  const meterMonths = record.meterMonths.filter((m) => m.month >= first && m.month <= last);
  const prices = (meter: LedgerMeterKey) =>
    record.rates.filter((r) => r.meter === meter && r.kind === 'price').map(priceVersionOf);
  const limits = (meter: LedgerMeterKey) =>
    record.rates.filter((r) => r.meter === meter && r.kind === 'limit').map(limitVersionOf);
  const estimates = meterMonths.flatMap((mm) => {
    const e = estimateMonth(mm, prices(mm.meter));
    return e === null ? [] : [e];
  });
  const inputs: LedgerInvoiceInput[] = invoices.map((i) => ({
    id: i.id,
    provider: i.provider,
    otherName: i.otherName,
    otherUse: i.provider === 'other' ? i.use : null,
    month: i.month,
    monthsCovered: i.monthsCovered,
    amountCents: i.amountCents,
  }));
  const cells = reconcileLedger({ months, invoices: inputs, estimates });
  const freeTiers = meterMonths.map((mm): LedgerFreeTierView => {
    const lastDay = mm.days.at(-1);
    const inForce =
      lastDay === undefined ? null : limitInForce(limits(mm.meter), at(mm.month, lastDay.day));
    return {
      meter: mm.meter,
      month: mm.month,
      total: mm.total,
      peak: mm.peak,
      peakDay: mm.peakDay,
      providerCount: mm.providerCount ?? null,
      limit:
        inForce?.limitBase != null && inForce.period != null
          ? { limitBase: inForce.limitBase, period: inForce.period }
          : null,
    };
  });
  return {
    season,
    months,
    monthsSoFar: months.filter((m) => m <= currentMonth),
    cells,
    totals: ledgerTotals(cells, months),
    invoices: [...invoices].sort((a, b) =>
      a.month === b.month ? b.createdAt - a.createdAt : a.month < b.month ? 1 : -1,
    ),
    meterMonths,
    freeTiers,
    computedAt: record.computedAt,
    invoicesTruncated: record.invoicesTruncated ?? false,
  };
}

/** `ledger.totals` for `record`, at `now`, built as the server builds it. */
export function ledgerTotalsOf(
  record: LedgerRecordFixture,
  opts: { season?: number; now?: number } = {},
): LedgerTotalsView {
  const now = opts.now ?? LEDGER_NOW;
  const s = ledgerSeasonOf(record, opts);
  const currentMonth = ledgerMonthOf(now);
  const today = ledgerDayOf(now);
  return {
    season: s.season,
    totals: s.cells.length === 0 ? null : s.totals,
    thisMonth: s.cells.filter((c) => c.month === currentMonth),
    limits: LEDGER_METER_KEYS.flatMap((meter) => {
      const v = limitInForce(
        record.rates.filter((r) => r.meter === meter && r.kind === 'limit').map(limitVersionOf),
        today,
      );
      return v?.limitBase != null && v.period != null
        ? [{ meter, limitBase: v.limitBase, period: v.period as LedgerLimitPeriod }]
        : [];
    }),
    metersThisMonth: s.meterMonths
      .filter((m) => m.month === currentMonth)
      .map(({ meter, month, total, peak, peakDay }) => ({ meter, month, total, peak, peakDay })),
    computedAt: s.computedAt,
    invoicesTruncated: s.invoicesTruncated,
  };
}

/** `ledger.rates` for `record`, at `now`: the versions in force today and those scheduled. */
export function ledgerRatesOf(record: LedgerRecordFixture, now = LEDGER_NOW): LedgerRatesView {
  const today = ledgerDayOf(now);
  const shown = (kind: 'price' | 'limit') =>
    LEDGER_METER_KEYS.flatMap((meter) => {
      const versions = record.rates.filter((r) => r.meter === meter && r.kind === kind);
      const inForceId =
        kind === 'price'
          ? priceInForce(versions.map(priceVersionOf), today)?.id
          : limitInForce(versions.map(limitVersionOf), today)?.id;
      return versions
        .filter((r) => r.id === inForceId || r.effectiveDay > today)
        .sort((a, b) => a.effectiveDay - b.effectiveDay || a.setAt - b.setAt);
    });
  return { prices: shown('price'), limits: shown('limit') };
}

// ── The two ledgers ─────────────────────────────────────────────────────────────────────────────

/** Nothing entered yet: no invoice, no price, no limit, no month rolled up (the default). */
export const EMPTY_RECORD: LedgerRecordFixture = {
  invoices: [],
  rates: [],
  meterMonths: [],
  computedAt: null,
};

const OPEN_METEO_DAY = (d: number) => 18_000 + ((d * 7_919) % 40_000); // tenths
const FILLED_METERS: LedgerMeterMonth[] = [
  ...(['2026-07', '2026-08', '2026-09'] as const).flatMap((m) => {
    const n = m === '2026-09' ? 30 : 31;
    return [
      meterMonth('open-meteo', m, daily(1, n, OPEN_METEO_DAY)),
      meterMonth(
        'ors',
        m,
        daily(1, n, (d) => (d * 3) % 17),
      ),
      meterMonth(
        'resend',
        m,
        daily(1, n, (d) => (d % 9 === 0 ? 1 : 0)),
      ),
      meterMonth(
        'r2',
        m,
        daily(1, n, (d) => 2_000_000_000 + d * 10_000_000),
      ),
    ];
  }),
  meterMonth('open-meteo', '2026-10', daily(1, 14, OPEN_METEO_DAY)),
  meterMonth(
    'ors',
    '2026-10',
    daily(1, 14, (d) => (d * 5) % 31),
  ),
  {
    ...meterMonth(
      'resend',
      '2026-10',
      daily(1, 14, (d) => (d % 4 === 0 ? 1 : 0)),
    ),
    // Resend's own count for its billing period: mail received counts too, so it runs higher.
    providerCount: { count: 41, at: Date.UTC(2026, 9, 14, 20, 5) },
  },
  meterMonth(
    'r2',
    '2026-10',
    daily(1, 14, (d) => 2_300_000_000 + d * 7_000_000),
  ),
  meterMonth(
    'fly',
    '2026-09',
    daily(20, 30, (d) => (d % 3) * 240_000),
  ),
  meterMonth(
    'fly',
    '2026-10',
    daily(1, 14, (d) => (d % 2) * 180_000),
  ),
];

export const FILLED_RECORD: LedgerRecordFixture = {
  invoices: [
    ledgerInvoice({
      provider: 'convex',
      month: '2026-08',
      amountCents: 2_500,
      number: 'CVX-0812',
      note: 'Pro plan · 1 seat',
    }),
    ledgerInvoice({
      provider: 'convex',
      month: '2026-09',
      amountCents: 2_500,
      number: 'CVX-0913',
      note: 'Pro plan · 1 seat · First full month on Pro',
    }),
    ledgerInvoice({
      id: 'inv_convex_2026-09_usage' as Id<'ledgerInvoices'>,
      provider: 'convex',
      month: '2026-09',
      amountCents: 310,
      note: 'Function calls past the plan',
      createdBy: SAM,
      createdAt: Date.UTC(2026, 9, 3, 9),
    }),
    ledgerInvoice({
      provider: 'vercel',
      month: '2026-09',
      amountCents: 2_000,
      note: 'Pro · 1 seat',
    }),
    ledgerInvoice({ provider: 'fly', month: '2026-09', amountCents: 40 }),
    ledgerInvoice({
      provider: 'apple',
      month: '2026-07',
      monthsCovered: 12,
      amountCents: 9_900,
      note: 'Developer Program, a year',
    }),
    ledgerInvoice({ provider: 'anthropic', month: '2026-09', amountCents: 274 }),
  ],
  rates: [
    ledgerRate({
      id: 'rate_fly_price_jul' as Id<'ledgerRates'>,
      meter: 'fly',
      kind: 'price',
      priceMicros: 3_200,
      note: 'shared-cpu-1x',
    }),
    ledgerRate({ meter: 'r2', kind: 'price', priceMicros: 15_000 }),
    ledgerRate({ meter: 'open-meteo', kind: 'limit', limitBase: 100_000, period: 'day' }),
    ledgerRate({ meter: 'ors', kind: 'limit', limitBase: 2_000, period: 'day' }),
    ledgerRate({ meter: 'resend', kind: 'limit', limitBase: 100, period: 'day' }),
    ledgerRate({ meter: 'r2', kind: 'limit', limitBase: 10_000_000_000, period: 'stored' }),
    // A change scheduled ahead (drawn dashed on the Rates sheet).
    ledgerRate({
      id: 'rate_fly_price_nov' as Id<'ledgerRates'>,
      meter: 'fly',
      kind: 'price',
      effectiveDay: Date.UTC(2026, 10, 1),
      priceMicros: 3_500,
      setAt: Date.UTC(2026, 9, 12, 10),
    }),
  ],
  meterMonths: FILLED_METERS,
  computedAt: LEDGER_COMPUTED_AT,
};

/** The empty ledger's season, totals and rates (the default fixture). */
export const EMPTY_LEDGER = {
  season: ledgerSeasonOf(EMPTY_RECORD),
  totals: ledgerTotalsOf(EMPTY_RECORD),
  rates: ledgerRatesOf(EMPTY_RECORD),
} as const;

/** The filled season's season, totals and rates. */
export const FILLED_LEDGER = {
  season: ledgerSeasonOf(FILLED_RECORD),
  totals: ledgerTotalsOf(FILLED_RECORD),
  rates: ledgerRatesOf(FILLED_RECORD),
} as const;

// ── Histories ───────────────────────────────────────────────────────────────────────────────────

/** One history line. */
export function ledgerHistoryLine(
  over: Partial<LedgerHistoryLine> & Pick<LedgerHistoryLine, 'action' | 'targetId'>,
): LedgerHistoryLine {
  return {
    actionId: (over.actionId ?? `act_${over.action}_${over.targetId}`) as Id<'moderationActions'>,
    action: over.action,
    at: over.at ?? LEDGER_NOW - DAY,
    actor: over.actor === undefined ? TEAGAN : over.actor,
    targetId: over.targetId,
    metadata: over.metadata ?? {},
    undoable: over.undoable ?? false,
  };
}

/** No history yet (the default). */
export const EMPTY_HISTORY: LedgerHistoryView = { lines: [], truncated: false };

/** The September Convex invoice's history: added at $20.00, then changed to $25.00. */
export const INVOICE_HISTORY: LedgerHistoryView = {
  lines: [
    ledgerHistoryLine({
      action: 'change_invoice',
      targetId: 'inv_convex_2026-09',
      at: Date.UTC(2026, 9, 12, 9),
      metadata: { prev: { amountCents: 2_000 }, next: { amountCents: 2_500 } },
      undoable: true,
    }),
    ledgerHistoryLine({
      action: 'add_invoice',
      targetId: 'inv_convex_2026-09',
      at: Date.UTC(2026, 9, 12, 8),
      metadata: { next: { amountCents: 2_000 } },
    }),
  ],
  truncated: false,
};

/** Fly's price history: set from 1 July, then a change scheduled for 1 November. */
export const RATE_HISTORY: LedgerHistoryView = {
  lines: [
    ledgerHistoryLine({
      action: 'set_rate',
      targetId: 'rate_fly_price_nov',
      at: Date.UTC(2026, 9, 12, 10),
      metadata: {
        meter: 'fly',
        kind: 'price',
        repriced: { days: 0, beforeCents: 0, afterCents: 0 },
      },
      undoable: true,
    }),
    ledgerHistoryLine({
      action: 'set_rate',
      targetId: 'rate_fly_price_jul',
      at: Date.UTC(2026, 6, 3, 9),
      metadata: { meter: 'fly', kind: 'price', repriced: null },
    }),
  ],
  truncated: false,
};
