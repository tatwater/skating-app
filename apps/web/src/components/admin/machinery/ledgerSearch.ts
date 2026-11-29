import {
  isLedgerMeterKey,
  isLedgerMonth,
  isLedgerProviderKey,
  LEDGER_RATE_KINDS,
  type LedgerMeterKey,
  type LedgerMonth,
  type LedgerProviderKey,
  type LedgerRateKind,
} from '@skating/core';

/**
 * **Machinery › Cost ledger's place in the URL** (B01-8f-2), validated, never trusted (the route's
 * `validateSearch`). Every default is left out, and a value of the wrong shape is dropped:
 *
 * - **`season`**: the season shown (`2026` is winter 2026–27); absent, the current one.
 * - **`invoice`**: the right pane holds an invoice instead of the *Invoices* list — `new` (Add an
 *   invoice), or an invoice's id (Edit invoice; read-only for an admin without ledger editing).
 *   With `new`, **`provider`** and **`month`** prefill the form (an empty cell pressed: its column's
 *   provider and its month). An *Other* column prefills nothing but its month.
 * - **`cell`**: without `invoice`, the *Invoices* list narrowed to one provider-month's invoices
 *   (`<month>.<column>`, a cell holding several, Ma133).
 * - **`rates`**: the Rates sheet is open. With it, **`rate`** (`<meter>.<kind>`, e.g. `fly.price`)
 *   opens *Change rate* on that meter's price or limit.
 *
 * Whether the viewer may act on what the URL opens is the page's call (`ledger/ledgerGates`), not
 * this file's: a read-only admin's `invoice=new` is dropped by the page, never drawn.
 */

/** A meter's price or limit, as the URL names it. */
export type LedgerRateRef = `${LedgerMeterKey}.${LedgerRateKind}`;

/** What the page's search holds, every default left out. */
export type LedgerSearch = {
  season?: number;
  invoice?: 'new' | string;
  provider?: LedgerProviderKey;
  month?: LedgerMonth;
  cell?: string;
  rates?: true;
  rate?: LedgerRateRef;
};

/** The earliest and latest season the URL may name (the ledger's earliest month is 2000-01). */
const SEASON_MIN = 1999;
const SEASON_MAX = 2100;

/** A Convex document id's shape: lower-case letters and digits, no longer than this. */
const ID_SHAPE = /^[a-z0-9]{1,64}$/;

/** `raw` as a season, or `null`. */
export function ledgerSeasonOf(raw: unknown): number | null {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  return typeof n === 'number' && Number.isInteger(n) && n >= SEASON_MIN && n <= SEASON_MAX
    ? n
    : null;
}

/** `raw` as a rate reference (`fly.price`), or `null`. */
export function ledgerRateRefOf(raw: unknown): LedgerRateRef | null {
  if (typeof raw !== 'string') return null;
  const [meter, kind, ...rest] = raw.split('.');
  if (rest.length > 0 || meter === undefined || kind === undefined) return null;
  return isLedgerMeterKey(meter) && (LEDGER_RATE_KINDS as readonly string[]).includes(kind)
    ? (raw as LedgerRateRef)
    : null;
}

/** A rate reference's two halves. */
export function splitRateRef(ref: LedgerRateRef): { meter: LedgerMeterKey; kind: LedgerRateKind } {
  const [meter, kind] = ref.split('.') as [LedgerMeterKey, LedgerRateKind];
  return { meter, kind };
}

/** `raw` as a cell (`<month>.<column>`), or `null`. */
export function ledgerCellOf(raw: unknown): { month: LedgerMonth; column: string } | null {
  if (typeof raw !== 'string') return null;
  const dot = raw.indexOf('.');
  if (dot < 0) return null;
  const month = raw.slice(0, dot);
  const column = raw.slice(dot + 1);
  return isLedgerMonth(month) && column.trim() !== '' && column.length <= 200
    ? { month, column }
    : null;
}

const isTrue = (raw: unknown) => raw === true || raw === 1 || raw === '1' || raw === 'true';

/** The route's `validateSearch`. */
export function validateLedgerSearch(raw: Record<string, unknown>): LedgerSearch {
  const out: LedgerSearch = {};
  const season = ledgerSeasonOf(raw.season);
  if (season !== null) out.season = season;
  const invoice = typeof raw.invoice === 'string' ? raw.invoice.trim() : '';
  if (invoice === 'new') {
    out.invoice = 'new';
    if (typeof raw.provider === 'string' && isLedgerProviderKey(raw.provider)) {
      out.provider = raw.provider;
    }
    if (typeof raw.month === 'string' && isLedgerMonth(raw.month)) out.month = raw.month;
  } else if (ID_SHAPE.test(invoice)) {
    out.invoice = invoice;
  } else if (ledgerCellOf(raw.cell) !== null) {
    out.cell = raw.cell as string;
  }
  if (isTrue(raw.rates)) {
    out.rates = true;
    const rate = ledgerRateRefOf(raw.rate);
    if (rate !== null) out.rate = rate;
  }
  return out;
}

/** The page's URL for `search` (its defaults left out), as the lane, a link or a test builds it. */
export function ledgerHref(search: LedgerSearch = {}): string {
  const valid = validateLedgerSearch(search as Record<string, unknown>);
  const params = new URLSearchParams();
  if (valid.season !== undefined) params.set('season', String(valid.season));
  if (valid.invoice !== undefined) params.set('invoice', valid.invoice);
  if (valid.provider !== undefined) params.set('provider', valid.provider);
  if (valid.month !== undefined) params.set('month', valid.month);
  if (valid.cell !== undefined) params.set('cell', valid.cell);
  if (valid.rates) params.set('rates', '1');
  if (valid.rate !== undefined) params.set('rate', valid.rate);
  const query = params.toString();
  return query === '' ? LEDGER_PATH : `${LEDGER_PATH}?${query}`;
}

/** The page's own path. */
export const LEDGER_PATH = '/admin/machinery/ledger';
