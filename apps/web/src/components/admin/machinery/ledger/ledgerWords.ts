import {
  formatSeason,
  type LedgerLimitPeriod,
  type LedgerMonth,
  type LedgerUnit,
} from '@skating/core';

/**
 * **The Cost ledger page's words** (board 6.1) — relaxed and human, sub-lines capitalized, no
 * decision numbers, nothing about the ice. W11 owns this file; the sheets keep theirs in
 * `sheets/`, and Health and the Overview in their own words files.
 *
 * Dollars are formatted here and only here, from **integer cents** — never float math: the whole
 * dollars and the cents are split with integer division, so `$0.10` can never read `$0.1`.
 */

/** The page's title (the head). */
export const LEDGER_TITLE = 'Cost ledger';
/** The head's kicker beside the title. */
export const LEDGER_KICKER = 'Metered + invoiced';
/** The sections, in the page's order. */
export const LEDGER_SECTIONS = {
  dollars: 'Dollars · by month',
  spend: 'Spend · by month',
  freeTiers: 'Free tiers',
  invoices: 'Invoices',
} as const;
/** The page's read failed: its toast's title. */
export const SEASON_FAILED = 'Couldn’t load the ledger';
/** For anyone without `machinery.read`: the page is withheld (no read, no toast). */
export const WITHHELD_TITLE = 'The cost ledger is for admins';
export const WITHHELD_LINE = 'Ask an admin if you need a figure from it.';

// ── Dollars and numbers ─────────────────────────────────────────────────────────────────────────

/** A count in a meter's units: whole numbers, GB to one place. */
export function units(value: number, unit: LedgerUnit): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: unit === 'gbStored' ? 1 : 0 });
}

// ── Months ──────────────────────────────────────────────────────────────────────────────────────

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const partsOf = (month: LedgerMonth) => {
  const [y = '0', m = '1'] = month.split('-');
  return { year: Number(y), index: Number(m) - 1 };
};

/** *Sep*. */
export const monthShort = (month: LedgerMonth) => SHORT[partsOf(month).index] ?? month;
/** *September*. */
export const monthLong = (month: LedgerMonth) => LONG[partsOf(month).index] ?? month;
/** *Sep 2026*. */
export const monthYear = (month: LedgerMonth) => `${monthShort(month)} ${partsOf(month).year}`;
/** *September 2026* (the hover plate's title). */
export const monthYearLong = (month: LedgerMonth) => `${monthLong(month)} ${partsOf(month).year}`;
/** An invoice's months: *Sep 2026*, or *Jul 2026 – Jun 2027* for a bill spread over several. */
export const monthSpan = (first: LedgerMonth, last: LedgerMonth) =>
  first === last ? monthYear(first) : `${monthYear(first)} – ${monthYear(last)}`;

// ── The head ────────────────────────────────────────────────────────────────────────────────────

/** When the rollup last changed a month (never "checked": a quiet month keeps its older time). */
export const lastChanged = (when: string) => `Last changed ${when}`;
/**
 * The head's one zone note: its times are the viewer's, while every billing day and month is the
 * provider's UTC one (*Times in EST · billing days in UTC*).
 */
export const zoneNote = (zone: string) => `Times in ${zone} · billing days in UTC`;
export const RATES = 'Rates';
export const ADD_INVOICE = 'Add invoice';
export const SEASON_PICKER = 'Season';
export const CURRENT_SEASON = 'Current season';
/** A season in the picker: *Season '25/'26*. */
export const seasonName = (season: number) => `Season ${formatSeason(season)}`;

// ── The stats ───────────────────────────────────────────────────────────────────────────────────

export const THIS_SEASON = 'This season';
/** *October so far*, or the month's name when it's over. */
export const monthStat = (month: LedgerMonth, soFar: boolean) =>
  soFar ? `${monthLong(month)} so far` : monthLong(month);
export const LARGEST_PROVIDER = 'Largest provider';
/** The season's split: *$70.00 invoiced · $5.80 estimated*. */
export const split = (invoiced: string | null, estimated: string | null) =>
  [invoiced && `${invoiced} invoiced`, estimated && `${estimated} estimated`]
    .filter(Boolean)
    .join(' · ');
/** This month's pace from its estimate so far. */
export const onPace = (amount: string) => `On pace for ${amount} estimated`;
export const NOTHING_THIS_MONTH = 'Nothing counted this month yet';
export const share = (label: string, percent: number) => `${label} · ${percent}% of the season`;
/** The empty ledger's stats: nothing's entered yet, never a zero. */
export const NOTHING_YET = 'Nothing entered yet';
export const FIRST_INVOICE_HINT = 'An invoice or a price starts it';
export const LARGEST_WAITS = 'Shows once something’s counted';
/** A season with more than 500 invoices: its figures may be short. */
export const MAY_BE_SHORT = 'May be short';
export const TRUNCATED =
  'This season holds more invoices than the page can read at once, so some aren’t counted here and these totals may be short.';

// ── The empty ledger ────────────────────────────────────────────────────────────────────────────

export const EMPTY_TITLE = 'Nothing’s been entered yet';
export const EMPTY_LINE_WRITE =
  'Add an invoice when a bill arrives, or set a price so the meters can estimate what they cost. Costs show up here as they come in.';
export const EMPTY_LINE_READ =
  'Costs show up here once someone with ledger editing enters an invoice or a price.';
export const ADD_FIRST_INVOICE = 'Add the first invoice';
export const SET_FIRST_PRICE = 'Set the first price';

// ── Dollars · by month ──────────────────────────────────────────────────────────────────────────

export const MONTH = 'Month';
export const TOTAL = 'Total';
export const SEASON_ROW = 'Season';
export const SO_FAR = 'so far';
export const DASH = '—';
/** A column's sub-head: how its season was counted. */
export const COUNTED_AS = {
  invoice: 'invoiced',
  estimate: 'estimated',
  both: 'invoiced + est.',
} as const;
export const USE_HEAD = { running: 'Running the app', tooling: 'Tooling' } as const;
/** The estimate beside an invoice that replaced it (ruling 1). */
export const estimateBeside = (amount: string) => `est. ${amount}`;
export const estimateBesideTitle = (amount: string) =>
  `The meters estimated ${amount}; the invoice counts instead`;
export const NO_COLUMNS =
  'Each provider gets a column here once it has an invoice or a priced meter this season.';
/** A cell's button, named for a reader. */
export const openInvoiceLabel = (label: string, month: string) =>
  `Open ${label}’s ${month} invoice`;
export const listInvoicesLabel = (label: string, month: string, n: number) =>
  `${label}, ${month}: ${n} invoices`;
export const addInvoiceLabel = (label: string, month: string) =>
  `Add an invoice for ${label}, ${month}`;

// ── Spend · by month ────────────────────────────────────────────────────────────────────────────

export const INVOICED = 'Invoiced';
export const ESTIMATED = 'Estimated';
export const SPEND_EMPTY = 'Spend shows up here by month once something’s counted.';

// ── Free tiers ──────────────────────────────────────────────────────────────────────────────────

export const PROVIDER = 'Provider';
export const UNIT = 'Unit';
export const SEASON_COL = 'Season';
export const AGAINST_LIMIT = 'Against the free limit';
export const UNIT_WORDS: Readonly<Record<LedgerUnit, string>> = {
  weightedCall: 'Weighted calls',
  request: 'Requests',
  email: 'Emails',
  machineMinute: 'Machine-minutes',
  gbStored: 'GB stored',
};
const PERIOD_WORDS: Readonly<Record<LedgerLimitPeriod, string>> = {
  minute: 'a minute',
  hour: 'an hour',
  day: 'a day',
  month: 'a month',
  stored: 'GB stored',
};
/** *of 10,000 a day* / *of 10 GB stored*. */
export const ofLimit = (limit: string, period: LedgerLimitPeriod) =>
  `of ${limit} ${PERIOD_WORDS[period]}`;
/** A limit drawn in words only (a minute's or an hour's, or no figure to hold it against). */
export const limitWords = (limit: string, period: LedgerLimitPeriod) =>
  `Limit ${limit} ${PERIOD_WORDS[period]}`;
export const LEVEL_SEASON_TITLE = 'The newest reading';
/**
 * Under a meter whose provider reports its own count (Resend's): its billing period starts on the
 * subscription's day and counts mail received too, so it's said beside the ledger's month, never in it.
 */
export const providerCountWords = (provider: string, count: string, when: string) =>
  `${provider}’s own count: ${count} this billing period, sent and received, as of ${when}`;
export const FREE_TIERS_NONE =
  'A free tier shows here once its limit is typed on the Rates sheet and its meter has counted something.';

// ── Invoices ────────────────────────────────────────────────────────────────────────────────────

export const invoicesThisSeason = (n: number) => `${n.toLocaleString('en-US')} this season`;
/** Who entered it (named to every admin who reads the ledger). */
export const addedBy = (name: string) => `Added by ${name}`;
/** *Spread over 12 months*. */
export const spreadOver = (n: number) => `Spread over ${n} months`;
export const SHOW_ALL = 'Show all';
/** The list narrowed to one cell. */
export const narrowedTo = (label: string, month: string) => `${label} · ${month}`;
export const NO_INVOICES_WRITE = 'No invoices yet. Add one when a bill arrives.';
export const NO_INVOICES_READ = 'No invoices have been entered yet.';
export const NO_INVOICES_CELL = 'No invoices cover this month for that provider.';
export const INVOICES_TRUNCATED = 'Some of this season’s invoices aren’t listed here.';
