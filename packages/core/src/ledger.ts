/**
 * **The cost ledger's vocabulary** (B01-8f, D219, D360–D363): who can bill, what the meters count,
 * and the months a ledger is kept in. Pure tables and calendar helpers; the money math is
 * `ledgerMoney.ts`.
 *
 * - **A provider** is anything the founder pays for: the app's running providers and his own tooling,
 *   from a fixed list with an *Other* entry (the founder's ruling 8, D361). Each is tagged `running`
 *   or `tooling` (Other's tag is the invoice's own) and mapped to the Overview's group.
 * - **A meter** is a provider's counted unit, one `externalApiCalls` provider key a UTC day. Each
 *   meter stores a **base quantity**, always an integer (Open-Meteo's weighted calls in tenths, Fly's
 *   machine time in milliseconds, R2 in bytes), so pricing multiplies integers. A `sum` meter adds
 *   up over a month; a `level` meter (R2's bytes stored) is a reading, priced per unit-month.
 * - **A month** is a UTC calendar month, `YYYY-MM`: providers bill by calendar month, never by the
 *   lake's local day. A season's months run July through June (`SEASON_START_MONTH`).
 *
 * Nothing here is about the ice (D3).
 */

import { SEASON_START_MONTH, type Season } from './season';

// ─── Providers ──────────────────────────────────────────────────────────────────────────────────

/** Whether a cost runs the app or is the founder's own tooling (D361). */
export const LEDGER_USES = ['running', 'tooling'] as const;
export type LedgerUse = (typeof LEDGER_USES)[number];

/** The Overview's cost groups (its *By month* stacks): `tooling` is the founder's own. */
export const LEDGER_GROUPS = ['hosting', 'ai', 'compute', 'tooling'] as const;
export type LedgerGroup = (typeof LEDGER_GROUPS)[number];

/** Every provider an invoice may name, in the order a picker lists them. ASCII keys. */
export const LEDGER_PROVIDER_KEYS = [
  // Running the app
  'convex',
  'vercel',
  'cloudflare',
  'clerk',
  'fly',
  'resend',
  'openMeteo',
  'ors',
  'expo',
  'sentry',
  'posthog',
  'geoapify',
  'typesafe',
  // The founder's tooling
  'anthropic',
  'apple',
  'googlePlay',
  'fontAwesome',
  'greptile',
  'zed',
  'claude',
  'paper',
  'figma',
  'github',
  // Anything else, named on the invoice
  'other',
] as const;
export type LedgerProviderKey = (typeof LEDGER_PROVIDER_KEYS)[number];

export interface LedgerProvider {
  key: LedgerProviderKey;
  /** The name a screen shows. */
  label: string;
  /** `null` only for `other`, whose invoice says which. */
  use: LedgerUse | null;
  /** The Overview's group; `null` only for `other` (its invoice's use decides: tooling, or hosting). */
  group: LedgerGroup | null;
  /** The meters that count this provider's units, if any. */
  meters: readonly LedgerMeterKey[];
}

/** One row per provider. Anthropic and TypeSafe are invoice-only: the app never calls them (D361). */
export const LEDGER_PROVIDERS: Readonly<Record<LedgerProviderKey, LedgerProvider>> = {
  convex: { key: 'convex', label: 'Convex', use: 'running', group: 'hosting', meters: [] },
  vercel: { key: 'vercel', label: 'Vercel', use: 'running', group: 'hosting', meters: [] },
  cloudflare: {
    key: 'cloudflare',
    label: 'Cloudflare',
    use: 'running',
    group: 'hosting',
    meters: ['r2'],
  },
  clerk: { key: 'clerk', label: 'Clerk', use: 'running', group: 'hosting', meters: [] },
  fly: { key: 'fly', label: 'Fly', use: 'running', group: 'compute', meters: ['fly'] },
  resend: { key: 'resend', label: 'Resend', use: 'running', group: 'hosting', meters: ['resend'] },
  openMeteo: {
    key: 'openMeteo',
    label: 'Open-Meteo',
    use: 'running',
    group: 'hosting',
    meters: ['open-meteo'],
  },
  ors: { key: 'ors', label: 'OpenRouteService', use: 'running', group: 'hosting', meters: ['ors'] },
  expo: { key: 'expo', label: 'Expo', use: 'running', group: 'hosting', meters: [] },
  sentry: { key: 'sentry', label: 'Sentry', use: 'running', group: 'hosting', meters: [] },
  posthog: { key: 'posthog', label: 'PostHog', use: 'running', group: 'hosting', meters: [] },
  geoapify: { key: 'geoapify', label: 'Geoapify', use: 'running', group: 'hosting', meters: [] },
  typesafe: { key: 'typesafe', label: 'TypeSafe', use: 'running', group: 'ai', meters: [] },
  // Tooling: only the founder's laptop evaluation harness calls Anthropic (D361, amended).
  anthropic: { key: 'anthropic', label: 'Anthropic', use: 'tooling', group: 'tooling', meters: [] },
  apple: { key: 'apple', label: 'Apple Developer', use: 'tooling', group: 'tooling', meters: [] },
  googlePlay: {
    key: 'googlePlay',
    label: 'Google Play',
    use: 'tooling',
    group: 'tooling',
    meters: [],
  },
  fontAwesome: {
    key: 'fontAwesome',
    label: 'Font Awesome',
    use: 'tooling',
    group: 'tooling',
    meters: [],
  },
  greptile: { key: 'greptile', label: 'Greptile', use: 'tooling', group: 'tooling', meters: [] },
  zed: { key: 'zed', label: 'Zed', use: 'tooling', group: 'tooling', meters: [] },
  claude: { key: 'claude', label: 'Claude', use: 'tooling', group: 'tooling', meters: [] },
  paper: { key: 'paper', label: 'Paper', use: 'tooling', group: 'tooling', meters: [] },
  figma: { key: 'figma', label: 'Figma', use: 'tooling', group: 'tooling', meters: [] },
  github: { key: 'github', label: 'GitHub', use: 'tooling', group: 'tooling', meters: [] },
  other: { key: 'other', label: 'Other', use: null, group: null, meters: [] },
};

export function isLedgerProviderKey(value: string): value is LedgerProviderKey {
  return (LEDGER_PROVIDER_KEYS as readonly string[]).includes(value);
}

/** An invoice's use: its provider's, or for `other` the one the invoice names. */
export function ledgerUseOf(provider: LedgerProviderKey, otherUse?: LedgerUse | null): LedgerUse {
  return LEDGER_PROVIDERS[provider].use ?? otherUse ?? 'tooling';
}

/** The Overview group a cost lands in: its provider's, or for `other` tooling or hosting by use. */
export function ledgerGroupOf(
  provider: LedgerProviderKey,
  otherUse?: LedgerUse | null,
): LedgerGroup {
  const fixed = LEDGER_PROVIDERS[provider].group;
  if (fixed !== null) return fixed;
  return ledgerUseOf(provider, otherUse) === 'running' ? 'hosting' : 'tooling';
}

/**
 * The column a cost is kept in: the provider's key, or `other:<use>:<name>` so two *Other* bills
 * share a column only when both their name and their use agree — one named *Domain* that runs the
 * app and one that is tooling are two columns, each counted under its own use. The name is trimmed
 * and compared without case; a missing use is `ledgerUseOf`'s (tooling).
 */
export function ledgerColumnOf(
  provider: LedgerProviderKey,
  otherName?: string | null,
  otherUse?: LedgerUse | null,
): string {
  if (provider !== 'other') return provider;
  return `other:${ledgerUseOf('other', otherUse)}:${(otherName ?? '').trim().toLowerCase()}`;
}

// ─── Meters ─────────────────────────────────────────────────────────────────────────────────────

/** The `externalApiCalls` provider keys a ledger meter reads (ruling 7: these five, no others). */
export const LEDGER_METER_KEYS = ['open-meteo', 'ors', 'resend', 'fly', 'r2'] as const;
export type LedgerMeterKey = (typeof LEDGER_METER_KEYS)[number];

/** `sum`: the month adds its days. `level`: each day is a reading (bytes stored), priced per month. */
export const LEDGER_MEASURES = ['sum', 'level'] as const;
export type LedgerMeasure = (typeof LEDGER_MEASURES)[number];

/** The unit a rate is quoted in and a screen shows. */
export const LEDGER_UNITS = [
  'weightedCall',
  'request',
  'email',
  'machineMinute',
  'gbStored',
] as const;
export type LedgerUnit = (typeof LEDGER_UNITS)[number];

export interface LedgerMeter {
  key: LedgerMeterKey;
  provider: LedgerProviderKey;
  /** The unit a rate and a limit are quoted in. */
  unit: LedgerUnit;
  /** How many base quantities make one unit (an integer): tenths, ms, bytes. */
  basePerUnit: number;
  measure: LedgerMeasure;
}

/**
 * Each meter's unit and base. A rate is integer micro-dollars **per unit**; a meter's day holds an
 * integer **base** quantity, so a day's price is `quantity × priceMicros / basePerUnit` micro-dollars.
 * Open-Meteo's weighted calls are fractional on the meter row (Ma97), so the ledger keeps them in
 * tenths, rounded once a day by the rollup.
 */
export const LEDGER_METERS: Readonly<Record<LedgerMeterKey, LedgerMeter>> = {
  'open-meteo': {
    key: 'open-meteo',
    provider: 'openMeteo',
    unit: 'weightedCall',
    basePerUnit: 10,
    measure: 'sum',
  },
  ors: { key: 'ors', provider: 'ors', unit: 'request', basePerUnit: 1, measure: 'sum' },
  resend: { key: 'resend', provider: 'resend', unit: 'email', basePerUnit: 1, measure: 'sum' },
  fly: { key: 'fly', provider: 'fly', unit: 'machineMinute', basePerUnit: 60_000, measure: 'sum' },
  r2: {
    key: 'r2',
    provider: 'cloudflare',
    unit: 'gbStored',
    basePerUnit: 1_000_000_000,
    measure: 'level',
  },
};

export function isLedgerMeterKey(value: string): value is LedgerMeterKey {
  return (LEDGER_METER_KEYS as readonly string[]).includes(value);
}

/** A rate row is a price or a free-tier limit (D362). */
export const LEDGER_RATE_KINDS = ['price', 'limit'] as const;
export type LedgerRateKind = (typeof LEDGER_RATE_KINDS)[number];

/**
 * The period a limit is enforced over, the way the provider enforces it (ruling 6): per minute,
 * hour, day or month, or `stored` for a level (R2's *10 GB stored*).
 */
export const LEDGER_LIMIT_PERIODS = ['minute', 'hour', 'day', 'month', 'stored'] as const;
export type LedgerLimitPeriod = (typeof LEDGER_LIMIT_PERIODS)[number];

// ─── Money bounds ───────────────────────────────────────────────────────────────────────────────

/** An invoice's amount, in integer cents: at least one cent, at most $100,000. */
export const LEDGER_INVOICE_MIN_CENTS = 1;
export const LEDGER_INVOICE_MAX_CENTS = 10_000_000;
/** How many months one bill may cover (an annual bill is 12; a three-year one 36). */
export const LEDGER_MAX_MONTHS_COVERED = 36;
/** A rate's price, integer micro-dollars per unit: up to $10,000 a unit. */
export const LEDGER_MAX_PRICE_MICROS = 10_000_000_000;
/** The text caps an invoice and a rate carry. */
export const LEDGER_INVOICE_NUMBER_MAX = 60;
export const LEDGER_NOTE_MAX = 500;
export const LEDGER_OTHER_NAME_MAX = 60;

// ─── Months ─────────────────────────────────────────────────────────────────────────────────────

/** A UTC calendar month, `YYYY-MM`. */
export type LedgerMonth = string;

const DAY_MS = 86_400_000;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isLedgerMonth(value: string): value is LedgerMonth {
  return MONTH_RE.test(value);
}

function partsOf(month: LedgerMonth): { year: number; month: number } {
  const m = MONTH_RE.exec(month);
  if (!m) throw new Error(`Not a ledger month: ${month}`);
  return { year: Number(m[1]), month: Number(m[2]) };
}

function monthKey(year: number, month: number): LedgerMonth {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

/** The UTC month an instant falls in. */
export function ledgerMonthOf(ms: number): LedgerMonth {
  const d = new Date(ms);
  return monthKey(d.getUTCFullYear(), d.getUTCMonth() + 1);
}

/** The month's first instant, UTC midnight on the 1st. */
export function ledgerMonthStartMs(month: LedgerMonth): number {
  const { year, month: m } = partsOf(month);
  return Date.UTC(year, m - 1, 1);
}

/** `month` moved by `n` months (negative goes back). */
export function addLedgerMonths(month: LedgerMonth, n: number): LedgerMonth {
  const { year, month: m } = partsOf(month);
  const index = year * 12 + (m - 1) + n;
  return monthKey(Math.floor(index / 12), (index % 12) + 1);
}

/** How many days the month has (28–31). */
export function daysInLedgerMonth(month: LedgerMonth): number {
  return Math.round(
    (ledgerMonthStartMs(addLedgerMonths(month, 1)) - ledgerMonthStartMs(month)) / DAY_MS,
  );
}

/** The months from `from` through `to`, inclusive, oldest first; empty when `to` is before `from`. */
export function ledgerMonthsFrom(from: LedgerMonth, to: LedgerMonth): LedgerMonth[] {
  const out: LedgerMonth[] = [];
  for (let m = from; m <= to; m = addLedgerMonths(m, 1)) out.push(m);
  return out;
}

/** A season's twelve months, July of its first year through June of the next. */
export function ledgerMonthsOfSeason(season: Season): LedgerMonth[] {
  const first = monthKey(season, SEASON_START_MONTH);
  return ledgerMonthsFrom(first, addLedgerMonths(first, 11));
}

/** UTC midnight of the day an instant falls in — a billing day. */
export function ledgerDayOf(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}
