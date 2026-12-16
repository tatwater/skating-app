/**
 * **The cost ledger's money math** (B01-8f, D219, D227, D360, D362). Pure, integer, and the only place
 * a dollar is computed: the server's reads call it, the web never re-derives a dollar.
 *
 * **Units.** An invoice is integer **cents**. A rate is integer **micro-dollars per unit**
 * (`$0.0032` a machine-minute is `3_200`). A meter's day is an integer **base** quantity
 * (`LEDGER_METERS[meter].basePerUnit` of them make one unit). Nothing here holds a float dollar: an
 * estimate is summed as an integer numerator (`Σ quantity × priceMicros`, and for a level meter each
 * day weighted `1 / daysInMonth`) and divided and **rounded once per provider-month** to cents,
 * half to even, so a month's cells add to its total and a season's months to the season.
 *
 * **Rules** (each a `fast-check` property in `ledgerMoney.test.ts`):
 *
 * - **Spreading conserves cents.** An N-month bill's parts sum to its amount exactly; parts differ by
 *   at most a cent, the earlier months taking the remainder (D363).
 * - **A rate in force** on day *d* is the newest version (by `effectiveDay`, ties by `setAt`) with
 *   `effectiveDay ≤ d`; a version that `stops` prices nothing from its day. A backdated version
 *   changes only the days from its `effectiveDay` up to the next version's — never earlier days, never
 *   counted twice across the boundary (D227).
 * - **The invoice replaces the estimate** in every total once any invoice part covers the
 *   provider-month; the estimate stays alongside for comparison and is never added (ruling 1, D360).
 * - **Totals are monotonic**: adding a part, a priced day or a quantity never lowers a total.
 * - **The month rollup is idempotent**: the same day rows give the same month, whatever their order.
 * - **Rounded once**: a month's cents are its whole numerator divided once, never a sum of rounded
 *   days. The numerator is summed as a `bigint` (it can pass `Number.MAX_SAFE_INTEGER` where the
 *   cents never do); every result is a safe integer or the call throws.
 */

import {
  addLedgerMonths,
  daysInLedgerMonth,
  LEDGER_GROUPS,
  LEDGER_MAX_MONTHS_COVERED,
  LEDGER_METERS,
  LEDGER_PROVIDER_KEYS,
  LEDGER_USES,
  type LedgerGroup,
  type LedgerLimitPeriod,
  type LedgerMeterKey,
  type LedgerMonth,
  type LedgerProviderKey,
  type LedgerUse,
  ledgerColumnOf,
  ledgerGroupOf,
  ledgerMonthOf,
  ledgerMonthStartMs,
  ledgerUseOf,
} from './ledger';

// ─── Shapes ─────────────────────────────────────────────────────────────────────────────────────

/** One UTC day of a meter inside a month: the day of the month (1–31) and its base quantity. */
export interface LedgerDayQuantity {
  day: number;
  quantity: number;
}

/** One `externalApiCalls` row, as the month rollup reads it. */
export interface LedgerMeterRow {
  /** UTC midnight. */
  dayMs: number;
  calls: number;
  weightedCalls: number;
  /** The base quantity where the meter's unit isn't calls (Fly's ms, R2's bytes). */
  quantity?: number;
  /** The provider's own running count for its billing period, newest of the day (Resend's). */
  providerCount?: number;
  /** When {@link providerCount} was read. */
  providerCountAt?: number;
}

/**
 * **A provider's own count, as it last told us** (B08, Resend's `x-resend-monthly-quota`): its
 * running total for its own billing period — Resend's counts mail sent and received, and its period
 * starts on the subscription's day, not the 1st — so it sits beside the ledger's count, never in it.
 */
export interface LedgerProviderCount {
  count: number;
  at: number;
}

/** A meter's month, as the rollup stores it (`ledgerMonths`) and the reads price it. */
export interface LedgerMeterMonth {
  meter: LedgerMeterKey;
  month: LedgerMonth;
  /** Only days with a row, ascending by day, at most 31. */
  days: LedgerDayQuantity[];
  /** A `sum` meter's month total; a `level` meter's newest reading. Base units. */
  total: number;
  /** The busiest day's quantity (a level's largest reading). Base units; 0 with no days. */
  peak: number;
  /** The busiest day of the month (the earliest on a tie), or `null` with no days. */
  peakDay: number | null;
  /** The provider's own count, newest read in the month; absent where it reports none. */
  providerCount?: LedgerProviderCount;
}

/** One version of a meter's price. `priceMicros: null` with `stops` ends pricing from its day. */
export interface LedgerPriceVersion {
  id: string;
  effectiveDay: number;
  /** When it was set: breaks a tie between two versions from the same day (the newer wins). */
  setAt: number;
  priceMicros: number | null;
  stops: boolean;
}

/** One version of a meter's free-tier limit, in base units over its own period (ruling 6). */
export interface LedgerLimitVersion {
  id: string;
  effectiveDay: number;
  setAt: number;
  limitBase: number | null;
  period: LedgerLimitPeriod | null;
  stops: boolean;
}

/** A meter's month priced at the versions in force each day. */
export interface LedgerEstimate {
  meter: LedgerMeterKey;
  month: LedgerMonth;
  /** Rounded once, half to even. */
  cents: number;
  /** Days with a quantity and a price in force, and days with a quantity and none. */
  pricedDays: number;
  unpricedDays: number;
  /** The base quantity priced (a level's: the sum of its day readings). */
  pricedQuantity: number;
}

/** An invoice as the math reads it. `month` is the first month it covers. */
export interface LedgerInvoiceInput {
  id: string;
  provider: LedgerProviderKey;
  otherName: string | null;
  otherUse: LedgerUse | null;
  month: LedgerMonth;
  monthsCovered: number;
  amountCents: number;
}

/** One month's share of an invoice. */
export interface LedgerInvoicePart {
  invoiceId: string;
  /** `ledgerColumnOf(provider, otherName, otherUse)`. */
  column: string;
  month: LedgerMonth;
  cents: number;
}

/** What a provider-month counts, and why. */
export interface LedgerCell {
  column: string;
  provider: LedgerProviderKey;
  use: LedgerUse;
  group: LedgerGroup;
  month: LedgerMonth;
  /** The invoices' parts for the month, summed; `null` when no invoice covers it. */
  invoicedCents: number | null;
  /** The meter's estimate (summed over the provider's meters); `null` when nothing is priced. */
  estimateCents: number | null;
  /** What totals count: the invoice when there is one, else the estimate, else nothing. */
  counted: 'invoice' | 'estimate' | null;
  countedCents: number;
}

/** A set of cells, totaled. */
export interface LedgerTotals {
  countedCents: number;
  /** Of `countedCents`, what invoices and estimates each contributed (they add to it). */
  invoicedCents: number;
  estimatedCents: number;
  byUse: Record<LedgerUse, number>;
  byGroup: Record<LedgerGroup, number>;
  /** Every month asked for, oldest first, its counted cents (0 when nothing counts). */
  byMonth: { month: LedgerMonth; cents: number }[];
  /**
   * Each month's split by group, only where it counts more than 0 cents, months oldest first and
   * groups in `LEDGER_GROUPS`' order (the Overview's stacked *By month*). Sparse, so a season adds a
   * few hundred bytes; each month's entries add to its `byMonth` cents.
   */
  byMonthGroup: { month: LedgerMonth; group: LedgerGroup; cents: number }[];
  /** Every column with anything counted, largest first. */
  byColumn: { column: string; cents: number }[];
}

/** What a draft price version would reprice, before it is saved (Change rate's preview). */
export interface LedgerRepricePreview {
  meter: LedgerMeterKey;
  /** The metered days the draft would cover before the next version (UTC midnights), or `null`. */
  from: number | null;
  to: number | null;
  days: number;
  /** Their base quantity. */
  quantity: number;
  /** Their dollars at the versions in force now, and with the draft in place (cents, each month rounded once). */
  beforeCents: number;
  afterCents: number;
  /** The months touched, oldest first. */
  months: LedgerMonth[];
}

// ─── Real helpers ───────────────────────────────────────────────────────────────────────────────

/**
 * `numerator / denominator`, rounded half to even, for a non-negative integer numerator and a
 * positive integer denominator. Refuses past `Number.MAX_SAFE_INTEGER`, where an integer stops
 * being exact.
 */
export function divideHalfEven(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || numerator < 0) {
    throw new Error(`divideHalfEven: numerator ${numerator} is not a safe non-negative integer`);
  }
  if (!Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new Error(`divideHalfEven: denominator ${denominator} is not a safe positive integer`);
  }
  const q = Math.floor(numerator / denominator);
  const r = numerator - q * denominator;
  const twice = r * 2;
  if (twice < denominator) return q;
  if (twice > denominator) return q + 1;
  return q % 2 === 0 ? q : q + 1;
}

/** Integer micro-dollars to cents, half to even. */
export function microsToCents(micros: number): number {
  return divideHalfEven(micros, 10_000);
}

/** The denominator one month's estimate is divided by to reach cents (level meters: × its days). */
export function estimateDenominator(meter: LedgerMeterKey, month: LedgerMonth): number {
  const m = LEDGER_METERS[meter];
  return m.basePerUnit * 10_000 * (m.measure === 'level' ? daysInLedgerMonth(month) : 1);
}

// ─── Internals ──────────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * `divideHalfEven` over `bigint`s: a month's numerator (`Σ quantity × priceMicros`) can pass
 * `Number.MAX_SAFE_INTEGER` long before its cents do (31 days of 20 GB stored at `$0.015` a GB-month
 * is already ~9.3 × 10¹⁵), so the sum and the one division happen exactly, and only the cents come
 * back to a `number`, refused past `MAX_SAFE_INTEGER`.
 */
function divideHalfEvenBig(numerator: bigint, denominator: bigint): bigint {
  const q = numerator / denominator;
  const twice = (numerator - q * denominator) * TWO;
  if (twice < denominator) return q;
  if (twice > denominator) return q + ONE;
  return q % TWO === ZERO ? q : q + ONE;
}

function toSafe(value: bigint, what: string): number {
  if (value > MAX_SAFE) throw new Error(`ledgerMoney: ${what} passes Number.MAX_SAFE_INTEGER`);
  return Number(value);
}

/** `a + b` for safe integers, refused when the sum stops being exact. */
function addSafe(a: number, b: number, what: string): number {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) {
    throw new Error(`ledgerMoney: ${what} passes Number.MAX_SAFE_INTEGER`);
  }
  return sum;
}

function assertCount(value: number, what: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`ledgerMoney: ${what} ${value} is not a safe non-negative integer`);
  }
}

/** UTC midnight of `day` (1–31) of `month`. */
function dayMsOf(month: LedgerMonth, day: number): number {
  return ledgerMonthStartMs(month) + (day - 1) * DAY_MS;
}

interface Versioned {
  id: string;
  effectiveDay: number;
  setAt: number;
}

/** Whether `a` outranks `b` on a day both are in force: the later day, then the later `setAt`, then the larger id. */
function outranks(a: Versioned, b: Versioned): boolean {
  if (a.effectiveDay !== b.effectiveDay) return a.effectiveDay > b.effectiveDay;
  if (a.setAt !== b.setAt) return a.setAt > b.setAt;
  return a.id > b.id;
}

/**
 * The version that governs `dayMs` — the newest with `effectiveDay ≤ dayMs` — stops included, or
 * `null` before the first. The id is the last tie-break only so that the answer never depends on the
 * versions' order (two versions set in the same millisecond on the same day).
 */
function governing<V extends Versioned>(versions: readonly V[], dayMs: number): V | null {
  let best: V | null = null;
  for (const v of versions) {
    if (v.effectiveDay <= dayMs && (best === null || outranks(v, best))) best = v;
  }
  return best;
}

function governingPrice(
  versions: readonly LedgerPriceVersion[],
  dayMs: number,
): LedgerPriceVersion | null {
  const v = governing(versions, dayMs);
  if (v === null || v.stops || v.priceMicros === null) return null;
  assertCount(v.priceMicros, 'priceMicros');
  return v;
}

/** A meter month's days, checked: each a day of the month, none twice, every quantity a count. */
function checkedDays(month: LedgerMeterMonth): LedgerDayQuantity[] {
  const last = daysInLedgerMonth(month.month);
  const seen = new Set<number>();
  for (const d of month.days) {
    if (!Number.isInteger(d.day) || d.day < 1 || d.day > last) {
      throw new Error(`ledgerMoney: day ${d.day} is not a day of ${month.month}`);
    }
    if (seen.has(d.day))
      throw new Error(`ledgerMoney: day ${d.day} of ${month.month} appears twice`);
    seen.add(d.day);
    assertCount(d.quantity, 'quantity');
  }
  return month.days;
}

// ─── The math ───────────────────────────────────────────────────────────────────────────────────

/**
 * An invoice's parts, one per month it covers, oldest first: `amountCents` split evenly over
 * `monthsCovered`, the remainder a cent each to the earliest months. Sums to `amountCents` exactly.
 * One month is the invoice itself. A negative amount (a credit) is refused: credits and refunds are
 * not part of the ledger yet, and the writer refuses them first.
 */
export function spreadInvoice(invoice: LedgerInvoiceInput): LedgerInvoicePart[] {
  const { amountCents, monthsCovered } = invoice;
  assertCount(amountCents, 'amountCents');
  if (
    !Number.isInteger(monthsCovered) ||
    monthsCovered < 1 ||
    monthsCovered > LEDGER_MAX_MONTHS_COVERED
  ) {
    throw new Error(
      `ledgerMoney: monthsCovered ${monthsCovered} is not 1–${LEDGER_MAX_MONTHS_COVERED}`,
    );
  }
  const column = ledgerColumnOf(invoice.provider, invoice.otherName, invoice.otherUse);
  const share = Math.floor(amountCents / monthsCovered);
  const remainder = amountCents - share * monthsCovered;
  const parts: LedgerInvoicePart[] = [];
  for (let i = 0; i < monthsCovered; i++) {
    parts.push({
      invoiceId: invoice.id,
      column,
      month: addLedgerMonths(invoice.month, i),
      cents: share + (i < remainder ? 1 : 0),
    });
  }
  return parts;
}

/**
 * The version in force on `dayMs` (UTC midnight), or `null` (none yet, or one that stops). The
 * caller passes only unwithdrawn versions, so withdrawing one restores whatever it had overtaken.
 */
export function priceInForce(
  versions: readonly LedgerPriceVersion[],
  dayMs: number,
): LedgerPriceVersion | null {
  return governingPrice(versions, dayMs);
}

/** The limit in force on `dayMs`, or `null` where the founder has typed none (draw none). */
export function limitInForce(
  versions: readonly LedgerLimitVersion[],
  dayMs: number,
): LedgerLimitVersion | null {
  const v = governing(versions, dayMs);
  if (v === null || v.stops || v.limitBase === null || v.period === null) return null;
  return v;
}

/** A row's base quantity for `meter`, rounded once (Open-Meteo's tenths) and checked. */
function rowQuantity(meter: LedgerMeterKey, row: LedgerMeterRow): number {
  const q =
    meter === 'open-meteo'
      ? Math.round(row.weightedCalls * 10)
      : meter === 'ors' || meter === 'resend'
        ? row.calls
        : (row.quantity ?? 0);
  assertCount(q, `${meter} quantity`);
  return q;
}

/**
 * One meter's month from its `externalApiCalls` rows (any order; rows outside the month
 * ignored): each day's base quantity (Open-Meteo `round(weightedCalls × 10)`, ORS and Resend
 * `calls`, Fly and R2 `quantity ?? 0`), the total (a level: its newest reading), the peak.
 * Idempotent and order-free. The meter keeps one row a day; should two rows share a day anyway, a
 * `sum` meter adds them and a `level` keeps the larger reading — either way, order never matters.
 */
export function rollupMeterMonth(
  meter: LedgerMeterKey,
  month: LedgerMonth,
  rows: readonly LedgerMeterRow[],
): LedgerMeterMonth {
  const level = LEDGER_METERS[meter].measure === 'level';
  const start = ledgerMonthStartMs(month);
  const byDay = new Map<number, number>();
  for (const row of rows) {
    if (ledgerMonthOf(row.dayMs) !== month) continue;
    const day = Math.floor((row.dayMs - start) / DAY_MS) + 1;
    const q = rowQuantity(meter, row);
    const prior = byDay.get(day);
    byDay.set(
      day,
      prior === undefined ? q : level ? Math.max(prior, q) : addSafe(prior, q, 'a day'),
    );
  }
  const days = [...byDay.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([day, quantity]) => ({ day, quantity }));
  let total = 0;
  let peak = 0;
  let peakDay: number | null = null;
  for (const d of days) {
    total = level ? d.quantity : addSafe(total, d.quantity, 'a month');
    if (peakDay === null || d.quantity > peak) {
      peak = d.quantity;
      peakDay = d.day;
    }
  }
  let providerCount: LedgerProviderCount | undefined;
  for (const row of rows) {
    if (ledgerMonthOf(row.dayMs) !== month) continue;
    const { providerCount: count, providerCountAt: at } = row;
    if (count === undefined || at === undefined) continue;
    if (providerCount === undefined || at > providerCount.at) providerCount = { count, at };
  }
  return {
    meter,
    month,
    days,
    total,
    peak,
    peakDay,
    ...(providerCount !== undefined ? { providerCount } : {}),
  };
}

/** One month's exact numerator and what it priced, at the price `priceOn` gives each day. */
function monthNumerator(
  month: LedgerMeterMonth,
  priceOn: (dayMs: number) => number | null,
): { numerator: bigint; pricedDays: number; unpricedDays: number; pricedQuantity: number } {
  let numerator = ZERO;
  let pricedDays = 0;
  let unpricedDays = 0;
  let pricedQuantity = 0;
  for (const d of checkedDays(month)) {
    if (d.quantity === 0) continue;
    const price = priceOn(dayMsOf(month.month, d.day));
    if (price === null) {
      unpricedDays++;
      continue;
    }
    numerator += BigInt(d.quantity) * BigInt(price);
    pricedDays++;
    pricedQuantity = addSafe(pricedQuantity, d.quantity, 'a priced quantity');
  }
  return { numerator, pricedDays, unpricedDays, pricedQuantity };
}

function estimateWith(
  month: LedgerMeterMonth,
  priceOn: (dayMs: number) => number | null,
): LedgerEstimate | null {
  const { numerator, pricedDays, unpricedDays, pricedQuantity } = monthNumerator(month, priceOn);
  if (pricedDays === 0) return null;
  const denominator = BigInt(estimateDenominator(month.meter, month.month));
  return {
    meter: month.meter,
    month: month.month,
    cents: toSafe(divideHalfEvenBig(numerator, denominator), 'an estimate'),
    pricedDays,
    unpricedDays,
    pricedQuantity,
  };
}

/**
 * A meter's month priced at the versions in force each day, rounded once. `null` when no day
 * with a quantity has a price in force (the page draws no dollar: D219 never invents one).
 *
 * Each day is priced at exactly one version (the one in force on it), so a mid-month change prices
 * the days before it at the old price and the rest at the new, none twice and none dropped. The
 * month's `Σ quantity × priceMicros` is summed exactly (as a `bigint`) and divided once by
 * `estimateDenominator` — for a level meter that includes the month's days, so each reading is a
 * `1 / daysInMonth` share of a unit-month.
 */
export function estimateMonth(
  month: LedgerMeterMonth,
  versions: readonly LedgerPriceVersion[],
): LedgerEstimate | null {
  return estimateWith(month, (dayMs) => governingPrice(versions, dayMs)?.priceMicros ?? null);
}

const PROVIDER_ORDER = new Map<string, number>(LEDGER_PROVIDER_KEYS.map((k, i) => [k, i]));

/** Columns in the picker's provider order, then *Other* bills by name. */
function compareColumns(a: string, b: string): number {
  const ia = PROVIDER_ORDER.get(a) ?? LEDGER_PROVIDER_KEYS.length;
  const ib = PROVIDER_ORDER.get(b) ?? LEDGER_PROVIDER_KEYS.length;
  if (ia !== ib) return ia - ib;
  // Only ever asked of two different columns (map keys), so never equal.
  return a < b ? -1 : 1;
}

function sortedMonths(months: readonly LedgerMonth[]): LedgerMonth[] {
  return [...new Set(months)].sort();
}

/**
 * Every column's cell for every month in `months`: invoices spread, each provider's meters'
 * estimates summed, the invoice counted where one covers the month (ruling 1). A column appears
 * only where something is invoiced or estimated in `months`.
 *
 * Cells come oldest month first, then in the picker's provider order (*Other* bills last, by use and
 * then name).
 * An invoice part of 0 cents (a one-cent bill spread over three months) still covers its month, so
 * the invoice still replaces the estimate there. An *Other* column carries its use in its key
 * (`ledgerColumnOf`), so every bill in it names the same use and each is counted under its own. The same
 * invoice id or the same meter-month given twice is refused: either would count money twice.
 */
export function reconcileLedger(input: {
  months: readonly LedgerMonth[];
  invoices: readonly LedgerInvoiceInput[];
  estimates: readonly LedgerEstimate[];
}): LedgerCell[] {
  const months = sortedMonths(input.months);

  interface Acc {
    provider: LedgerProviderKey;
    /** An *Other* column's use (one per column: it is part of the key); `null` otherwise. */
    otherUse: LedgerUse | null;
    invoiced: number | null;
    estimate: number | null;
  }
  const cells = new Map<string, Map<LedgerMonth, Acc>>();
  const accOf = (
    column: string,
    provider: LedgerProviderKey,
    otherUse: LedgerUse | null,
    month: LedgerMonth,
  ): Acc => {
    let col = cells.get(column);
    if (!col) {
      col = new Map();
      cells.set(column, col);
    }
    let acc = col.get(month);
    if (!acc) {
      acc = { provider, otherUse, invoiced: null, estimate: null };
      col.set(month, acc);
    }
    return acc;
  };

  const invoiceIds = new Set<string>();
  for (const invoice of input.invoices) {
    if (invoiceIds.has(invoice.id)) {
      throw new Error(`ledgerMoney: invoice ${invoice.id} is given twice`);
    }
    invoiceIds.add(invoice.id);
    const otherUse = invoice.provider === 'other' ? invoice.otherUse : null;
    for (const part of spreadInvoice(invoice)) {
      const acc = accOf(part.column, invoice.provider, otherUse, part.month);
      acc.invoiced = addSafe(acc.invoiced ?? 0, part.cents, 'an invoiced cell');
    }
  }

  const estimateKeys = new Set<string>();
  for (const e of input.estimates) {
    const key = `${e.meter} ${e.month}`;
    if (estimateKeys.has(key)) throw new Error(`ledgerMoney: estimate ${key} is given twice`);
    estimateKeys.add(key);
    assertCount(e.cents, 'estimate cents');
    const provider = LEDGER_METERS[e.meter].provider;
    const acc = accOf(ledgerColumnOf(provider), provider, null, e.month);
    acc.estimate = addSafe(acc.estimate ?? 0, e.cents, 'an estimated cell');
  }

  // Parts and estimates outside `months` are gathered too; only the months asked for are read out.
  const out: LedgerCell[] = [];
  const columns = [...cells.keys()].sort(compareColumns);
  for (const month of months) {
    for (const column of columns) {
      const acc = cells.get(column)?.get(month);
      if (!acc) continue;
      const use = ledgerUseOf(acc.provider, acc.otherUse);
      const group = ledgerGroupOf(acc.provider, acc.otherUse);
      const counted = acc.invoiced !== null ? 'invoice' : 'estimate';
      out.push({
        column,
        provider: acc.provider,
        use,
        group,
        month,
        invoicedCents: acc.invoiced,
        estimateCents: acc.estimate,
        counted,
        countedCents: (acc.invoiced ?? acc.estimate) as number,
      });
    }
  }
  return out;
}

/**
 * The cells totaled by use, group, month and column. Only cells in `months` count, so `byMonth`
 * always adds up to `countedCents`; the order of the cells never changes a figure. A column is
 * listed when any of its cells counts something (even 0 cents), largest first, ties in column order.
 */
export function ledgerTotals(
  cells: readonly LedgerCell[],
  months: readonly LedgerMonth[],
): LedgerTotals {
  const asked = sortedMonths(months);
  const byMonth = new Map<LedgerMonth, number>(asked.map((m) => [m, 0]));
  const byUse = Object.fromEntries(LEDGER_USES.map((u) => [u, 0])) as Record<LedgerUse, number>;
  const byGroup = Object.fromEntries(LEDGER_GROUPS.map((g) => [g, 0])) as Record<
    LedgerGroup,
    number
  >;
  const byColumn = new Map<string, number>();
  const byMonthGroup = new Map<string, number>();
  let countedCents = 0;
  let invoicedCents = 0;
  let estimatedCents = 0;
  for (const cell of cells) {
    const monthCents = byMonth.get(cell.month);
    if (monthCents === undefined || cell.counted === null) continue;
    const c = cell.countedCents;
    assertCount(c, 'counted cents');
    countedCents = addSafe(countedCents, c, 'the total');
    if (cell.counted === 'invoice') invoicedCents += c;
    else estimatedCents += c;
    byMonth.set(cell.month, monthCents + c);
    byUse[cell.use] += c;
    byGroup[cell.group] += c;
    const mg = `${cell.month}|${cell.group}`;
    byMonthGroup.set(mg, (byMonthGroup.get(mg) ?? 0) + c);
    byColumn.set(cell.column, (byColumn.get(cell.column) ?? 0) + c);
  }
  return {
    countedCents,
    invoicedCents,
    estimatedCents,
    byUse,
    byGroup,
    byMonth: asked.map((month) => ({ month, cents: byMonth.get(month) as number })),
    byMonthGroup: asked.flatMap((month) =>
      LEDGER_GROUPS.flatMap((group) => {
        const cents = byMonthGroup.get(`${month}|${group}`) ?? 0;
        return cents > 0 ? [{ month, group, cents }] : [];
      }),
    ),
    byColumn: [...byColumn.entries()]
      .sort((a, b) => b[1] - a[1] || compareColumns(a[0], b[0]))
      .map(([column, cents]) => ({ column, cents })),
  };
}

const DRAFT_ID = '\u0000draft';

/**
 * What saving `draft` would reprice: the metered days from its `effectiveDay` until the next
 * version after it, their dollars before and after, each month rounded once. A draft that changes
 * no metered day answers `days: 0` and equal cents.
 *
 * The days are exactly those the draft would govern once saved (so a version set later on the
 * same day still overrules it, and the span ends at the next version's day), counted where the
 * meter has a quantity. The cents are the **touched months' whole estimates** before and after —
 * each month rounded once, as the page will show it — so `afterCents − beforeCents` is precisely
 * how much the season's total moves when the draft is saved. A month the meter didn't price counts
 * as 0 cents.
 */
export function repricePreview(input: {
  meter: LedgerMeterKey;
  months: readonly LedgerMeterMonth[];
  versions: readonly LedgerPriceVersion[];
  draft: { effectiveDay: number; priceMicros: number | null; stops: boolean; setAt: number };
}): LedgerRepricePreview {
  const draft: LedgerPriceVersion = { id: DRAFT_ID, ...input.draft };
  const after = [...input.versions, draft];
  const seen = new Set<LedgerMonth>();
  let from: number | null = null;
  let to: number | null = null;
  let days = 0;
  let quantity = 0;
  let beforeCents = 0;
  let afterCents = 0;
  const touched: LedgerMonth[] = [];
  for (const month of input.months) {
    if (month.meter !== input.meter) {
      throw new Error(`ledgerMoney: a ${month.meter} month is not ${input.meter}'s`);
    }
    if (seen.has(month.month)) throw new Error(`ledgerMoney: ${month.month} is given twice`);
    seen.add(month.month);
    let hit = false;
    for (const d of checkedDays(month)) {
      if (d.quantity === 0) continue;
      const dayMs = dayMsOf(month.month, d.day);
      if (governing(after, dayMs) !== draft) continue;
      hit = true;
      days++;
      quantity = addSafe(quantity, d.quantity, 'the repriced quantity');
      if (from === null || dayMs < from) from = dayMs;
      if (to === null || dayMs > to) to = dayMs;
    }
    if (!hit) continue;
    touched.push(month.month);
    beforeCents = addSafe(beforeCents, estimateMonth(month, input.versions)?.cents ?? 0, 'before');
    afterCents = addSafe(afterCents, estimateMonth(month, after)?.cents ?? 0, 'after');
  }
  return {
    meter: input.meter,
    from,
    to,
    days,
    quantity,
    beforeCents,
    afterCents,
    months: touched.sort(),
  };
}
