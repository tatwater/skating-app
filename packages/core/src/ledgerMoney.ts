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
 *
 * The functions marked *stub* throw until the core builder lands them; every signature here is final.
 */

import {
  daysInLedgerMonth,
  LEDGER_METERS,
  type LedgerGroup,
  type LedgerLimitPeriod,
  type LedgerMeterKey,
  type LedgerMonth,
  type LedgerProviderKey,
  type LedgerUse,
} from './ledger';

const NOT_BUILT = 'ledgerMoney: not built yet (B01-8f-1, the core builder)';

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
  /** `ledgerColumnOf(provider, otherName)`. */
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

/** A set of cells, totalled. */
export interface LedgerTotals {
  countedCents: number;
  /** Of `countedCents`, what invoices and estimates each contributed (they add to it). */
  invoicedCents: number;
  estimatedCents: number;
  byUse: Record<LedgerUse, number>;
  byGroup: Record<LedgerGroup, number>;
  /** Every month asked for, oldest first, its counted cents (0 when nothing counts). */
  byMonth: { month: LedgerMonth; cents: number }[];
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

// ─── Stubs (final signatures) ───────────────────────────────────────────────────────────────────

/**
 * *Stub.* An invoice's parts, one per month it covers, oldest first: `amountCents` split evenly over
 * `monthsCovered`, the remainder a cent each to the earliest months. Sums to `amountCents` exactly.
 */
export function spreadInvoice(_invoice: LedgerInvoiceInput): LedgerInvoicePart[] {
  throw new Error(NOT_BUILT);
}

/** *Stub.* The version in force on `dayMs` (UTC midnight), or `null` (none yet, or one that stops). */
export function priceInForce(
  _versions: readonly LedgerPriceVersion[],
  _dayMs: number,
): LedgerPriceVersion | null {
  throw new Error(NOT_BUILT);
}

/** *Stub.* The limit in force on `dayMs`, or `null` where the founder has typed none (draw none). */
export function limitInForce(
  _versions: readonly LedgerLimitVersion[],
  _dayMs: number,
): LedgerLimitVersion | null {
  throw new Error(NOT_BUILT);
}

/**
 * *Stub.* One meter's month from its `externalApiCalls` rows (any order; rows outside the month
 * ignored): each day's base quantity (Open-Meteo `round(weightedCalls × 10)`, ORS and Resend
 * `calls`, Fly and R2 `quantity ?? 0`), the total (a level: its newest reading), the peak.
 * Idempotent and order-free.
 */
export function rollupMeterMonth(
  _meter: LedgerMeterKey,
  _month: LedgerMonth,
  _rows: readonly LedgerMeterRow[],
): LedgerMeterMonth {
  throw new Error(NOT_BUILT);
}

/**
 * *Stub.* A meter's month priced at the versions in force each day, rounded once. `null` when no day
 * with a quantity has a price in force (the page draws no dollar: D219 never invents one).
 */
export function estimateMonth(
  _month: LedgerMeterMonth,
  _versions: readonly LedgerPriceVersion[],
): LedgerEstimate | null {
  throw new Error(NOT_BUILT);
}

/**
 * *Stub.* Every column's cell for every month in `months`: invoices spread, each provider's meters'
 * estimates summed, the invoice counted where one covers the month (ruling 1). A column appears
 * only where something is invoiced or estimated in `months`.
 */
export function reconcileLedger(_input: {
  months: readonly LedgerMonth[];
  invoices: readonly LedgerInvoiceInput[];
  estimates: readonly LedgerEstimate[];
}): LedgerCell[] {
  throw new Error(NOT_BUILT);
}

/** *Stub.* The cells totalled by use, group, month and column. */
export function ledgerTotals(
  _cells: readonly LedgerCell[],
  _months: readonly LedgerMonth[],
): LedgerTotals {
  throw new Error(NOT_BUILT);
}

/**
 * *Stub.* What saving `draft` would reprice: the metered days from its `effectiveDay` until the next
 * version after it, their dollars before and after, each month rounded once. A draft that changes
 * no metered day answers `days: 0` and equal cents.
 */
export function repricePreview(_input: {
  meter: LedgerMeterKey;
  months: readonly LedgerMeterMonth[];
  versions: readonly LedgerPriceVersion[];
  draft: { effectiveDay: number; priceMicros: number | null; stops: boolean; setAt: number };
}): LedgerRepricePreview {
  throw new Error(NOT_BUILT);
}
