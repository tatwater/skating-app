import {
  addLedgerMonths,
  isLedgerMonth,
  LEDGER_INVOICE_MAX_CENTS,
  LEDGER_INVOICE_MIN_CENTS,
  LEDGER_INVOICE_NUMBER_MAX,
  LEDGER_MAX_MONTHS_COVERED,
  LEDGER_MAX_PRICE_MICROS,
  LEDGER_METERS,
  LEDGER_NOTE_MAX,
  LEDGER_OTHER_NAME_MAX,
  LEDGER_PROVIDERS,
  type LedgerLimitPeriod,
  type LedgerMeterKey,
  type LedgerMonth,
  type LedgerProviderKey,
  type LedgerRateKind,
  type LedgerUse,
  ledgerDayOf,
  ledgerMonthOf,
  ledgerMonthStartMs,
  ledgerMonthsOfSeason,
  spreadInvoice,
} from '@skating/core';

import { centsWords } from '../../frame/ledgerFrame';
import type {
  LedgerHistoryLine,
  LedgerInvoiceDraft,
  LedgerInvoiceView,
  LedgerRateDraft,
  LedgerRateView,
  LedgerRepricePreviewArgs,
} from '../ledgerTypes';

/**
 * **The Cost ledger sheets' arithmetic and drafts** (B01-8f-2) — pure, so every rule the forms keep
 * is tested here.
 *
 * - **Money is typed as text and parsed as text**: the founder writes a bill as he would ("12",
 *   "12.5", "$1,234.56"), and the digits are read into integer cents (invoices) or integer
 *   micro-dollars (a price per unit) without a float ever holding the amount — never `× 100` on a
 *   `parseFloat`, which turns "0.29" into 28.999…. More decimals than the unit holds, a sign, a
 *   stray comma or anything out of range is no amount at all.
 * - **A draft's checks only disable *Save***: the server's sentence is the final word, said in a
 *   toast by the write path (D268). The form never prints why — what it flags is a field's state.
 * - **The spread is core's** (`spreadInvoice`), never re-derived: the line under *Covers* says what
 *   the ledger will count.
 */

// ─── Money, parsed exactly ──────────────────────────────────────────────────────────────────────

/** Why a typed amount isn't one (never printed: the field is marked, the server says the rest). */
export type MoneyRefusal = 'empty' | 'format' | 'decimals' | 'negative' | 'range';

export type Parsed = { ok: true; value: number } | { ok: false; why: MoneyRefusal };

/**
 * Digits, optionally grouped in threes by commas ("1,234,567"), then optionally a point and digits.
 * The sign and the dollar sign are stripped before this, so it only ever sees a plain figure.
 */
const FIGURE = /^(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?$/;

/**
 * A typed dollar figure as an integer count of `1 / 10^decimals` dollars: `decimals` 2 is cents,
 * 6 micro-dollars. `maxWholeDigits` bounds the whole part before any arithmetic, so the integer
 * built is always exact.
 */
function parseFixed(
  text: string,
  decimals: number,
  min: number,
  max: number,
  maxWholeDigits: number,
): Parsed {
  let s = text.trim();
  if (s === '') return { ok: false, why: 'empty' };
  if (s.includes('-') || s.includes('−')) return { ok: false, why: 'negative' };
  if (s.startsWith('$')) s = s.slice(1).trimStart();
  const m = FIGURE.exec(s);
  if (m === null) return { ok: false, why: 'format' };
  const whole = (m[1] ?? '').replaceAll(',', '');
  const frac = m[2] ?? '';
  if (whole === '' && frac === '') return { ok: false, why: 'format' };
  if (frac.length > decimals) return { ok: false, why: 'decimals' };
  const wholeDigits = whole.replace(/^0+/, '');
  if (wholeDigits.length > maxWholeDigits) return { ok: false, why: 'range' };
  // Each part is a short run of digits, so `Number` reads it exactly; the sum is an integer
  // well under 2^53 (the whole part is bounded above).
  const value =
    Number(wholeDigits === '' ? '0' : wholeDigits) * 10 ** decimals +
    Number(frac.padEnd(decimals, '0') || '0');
  if (value < min || value > max) return { ok: false, why: 'range' };
  return { ok: true, value };
}

/** An invoice's amount, typed in dollars, as integer cents: $0.01 to $100,000. */
export function parseCents(text: string): Parsed {
  return parseFixed(text, 2, LEDGER_INVOICE_MIN_CENTS, LEDGER_INVOICE_MAX_CENTS, 6);
}

/** A price per unit, typed in dollars, as integer micro-dollars: $0 to $10,000 (0 is a price). */
export function parseMicros(text: string): Parsed {
  return parseFixed(text, 6, 0, LEDGER_MAX_PRICE_MICROS, 5);
}

const grouped = (whole: number): string => whole.toLocaleString('en-US');

/** Cents as the form shows them typed back ("1234.56"): what Edit prefills. */
export function centsToTyped(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

/** Micro-dollars typed back: at least two decimals, as many as the price needs ("0.0032"). */
export function microsToTyped(micros: number): string {
  const frac = String(micros % 1_000_000)
    .padStart(6, '0')
    .replace(/0+$/, '')
    .padEnd(2, '0');
  return `${Math.floor(micros / 1_000_000)}.${frac}`;
}

/** Micro-dollars as a price ("$0.0032", "$2.00", "$1,000.00"). */
export function formatMicros(micros: number): string {
  const [whole = '0', frac = '00'] = microsToTyped(micros).split('.');
  return `$${grouped(Number(whole))}.${frac}`;
}

// ─── Limits, in the meter's own unit ────────────────────────────────────────────────────────────

/** A whole number above zero, commas allowed ("10,000"). */
const WHOLE = /^(\d{1,3}(?:,\d{3})+|\d+)$/;

/**
 * A limit typed in the meter's unit (10,000 weighted calls, 10 GB) as its base units (tenths,
 * bytes): a whole number above zero, times the meter's base, refused past an exact integer.
 */
export function parseLimitBase(text: string, meter: LedgerMeterKey): Parsed {
  const s = text.trim();
  if (s === '') return { ok: false, why: 'empty' };
  if (s.includes('-') || s.includes('−')) return { ok: false, why: 'negative' };
  if (!WHOLE.test(s)) return { ok: false, why: s.includes('.') ? 'decimals' : 'format' };
  const digits = s.replaceAll(',', '').replace(/^0+/, '');
  if (digits === '') return { ok: false, why: 'range' };
  const units = Number(digits);
  const base = units * LEDGER_METERS[meter].basePerUnit;
  if (!Number.isSafeInteger(units) || !Number.isSafeInteger(base)) {
    return { ok: false, why: 'range' };
  }
  return { ok: true, value: base };
}

/** A limit's base units back in its meter's unit, as typed ("10000"; "2.5" for a part). */
export function limitToTyped(limitBase: number, meter: LedgerMeterKey): string {
  return String(limitBase / LEDGER_METERS[meter].basePerUnit);
}

/** A limit as a figure in its meter's unit ("10,000", "10"). */
export function formatLimit(limitBase: number, meter: LedgerMeterKey): string {
  return (limitBase / LEDGER_METERS[meter].basePerUnit).toLocaleString('en-US', {
    maximumFractionDigits: 3,
  });
}

/** A metered quantity (base units) in its meter's unit ("38", "2.4"). */
export function formatQuantity(base: number, meter: LedgerMeterKey): string {
  return (base / LEDGER_METERS[meter].basePerUnit).toLocaleString('en-US', {
    maximumFractionDigits: 1,
  });
}

// ─── Days and months ────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
/** How far ahead a rate may start: a year (the server's bound, `LEDGER_RATE_MAX_AHEAD_DAYS`). */
export const RATE_MAX_AHEAD_DAYS = 365;
/** The ledger's earliest month (the server's `LEDGER_EARLIEST_MONTH`). */
export const EARLIEST_MONTH: LedgerMonth = '2000-01';

/** Whether a bill may start in `month`: not after this month, not before the ledger's first. */
export function monthOpen(month: LedgerMonth, now: number): boolean {
  return month >= EARLIEST_MONTH && month <= ledgerMonthOf(now);
}

/** A day input's value ("2026-10-01") as UTC midnight, or `null`. */
export function dayOfInput(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m === null) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    return null;
  }
  return ms;
}

/** UTC midnight as a day input's value. */
export const inputOfDay = (dayMs: number): string => new Date(dayMs).toISOString().slice(0, 10);

/** The first and last day a rate may start on, as day input values. */
export function rateDayBounds(now: number): { min: string; max: string } {
  return {
    min: inputOfDay(ledgerMonthStartMs(EARLIEST_MONTH)),
    max: inputOfDay(ledgerDayOf(now) + RATE_MAX_AHEAD_DAYS * DAY_MS),
  };
}

/** Whether a rate may start on `dayMs`: a UTC midnight from 2000 to a year from today. */
export function rateDayOpen(dayMs: number, now: number): boolean {
  return (
    dayMs % DAY_MS === 0 &&
    dayMs >= ledgerMonthStartMs(EARLIEST_MONTH) &&
    dayMs <= ledgerDayOf(now) + RATE_MAX_AHEAD_DAYS * DAY_MS
  );
}

// ─── The spread ─────────────────────────────────────────────────────────────────────────────────

/** A run of months a bill puts the same cents in, oldest first. */
export type SpreadRun = { cents: number; months: number; from: LedgerMonth; to: LedgerMonth };

/** How core spreads `amountCents` from `month` over `monthsCovered` (`spreadInvoice`), as runs. */
export function spreadRuns(
  amountCents: number,
  monthsCovered: number,
  month: LedgerMonth,
): SpreadRun[] {
  const parts = spreadInvoice({
    id: 'draft',
    provider: 'other',
    otherName: null,
    otherUse: null,
    month,
    monthsCovered,
    amountCents,
  });
  const runs: SpreadRun[] = [];
  for (const p of parts) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.cents === p.cents) {
      last.months += 1;
      last.to = p.month;
    } else runs.push({ cents: p.cents, months: 1, from: p.month, to: p.month });
  }
  return runs;
}

// ─── The invoice form ───────────────────────────────────────────────────────────────────────────

export type InvoiceDraft = {
  provider: LedgerProviderKey | null;
  otherName: string;
  otherUse: LedgerUse | null;
  month: LedgerMonth | null;
  /** As typed, in dollars. */
  amount: string;
  /** 1–36; `null` while the field is empty. */
  monthsCovered: number | null;
  number: string;
  note: string;
};

/** Why a draft can't be sent yet (only *Save* listens; nothing prints it). */
export type InvoiceBlocker =
  | 'provider'
  | 'otherName'
  | 'otherUse'
  | 'month'
  | 'amount'
  | 'monthsCovered'
  | 'number'
  | 'note';

/** A new invoice's draft: a cell's provider and month when it came from one, else this month. */
export function newInvoiceDraft(
  now: number,
  prefill: { provider?: LedgerProviderKey; month?: LedgerMonth } = {},
  /**
   * The season on screen: with no month prefilled, the draft takes its latest month that isn't
   * ahead of this one (a past season's last month, the current season's this month), so a saved
   * invoice lands in the season the operator is looking at.
   */
  season?: number,
): InvoiceDraft {
  const fallback =
    season === undefined
      ? ledgerMonthOf(now)
      : (ledgerMonthsOfSeason(season)
          .filter((m) => monthOpen(m, now))
          .at(-1) ?? ledgerMonthOf(now));
  const month =
    prefill.month !== undefined && isLedgerMonth(prefill.month) && monthOpen(prefill.month, now)
      ? prefill.month
      : fallback;
  return {
    provider: prefill.provider ?? null,
    otherName: '',
    otherUse: null,
    month,
    amount: '',
    monthsCovered: 1,
    number: '',
    note: '',
  };
}

/** An invoice as its form holds it (Edit's prefill). */
export function draftOfInvoice(invoice: LedgerInvoiceView): InvoiceDraft {
  return {
    provider: invoice.provider,
    otherName: invoice.otherName ?? '',
    otherUse: invoice.provider === 'other' ? invoice.use : null,
    month: invoice.month,
    amount: centsToTyped(invoice.amountCents),
    monthsCovered: invoice.monthsCovered,
    number: invoice.number ?? '',
    note: invoice.note ?? '',
  };
}

/** What *Save* sends for `draft`, or the first thing in the way. */
export function invoiceArgsOf(
  draft: InvoiceDraft,
  now: number,
): { ok: true; args: LedgerInvoiceDraft } | { ok: false; blocker: InvoiceBlocker } {
  const fail = (blocker: InvoiceBlocker) => ({ ok: false as const, blocker });
  if (draft.provider === null) return fail('provider');
  const other = draft.provider === 'other';
  const otherName = draft.otherName.trim();
  if (other && (otherName === '' || otherName.length > LEDGER_OTHER_NAME_MAX)) {
    return fail('otherName');
  }
  if (other && draft.otherUse === null) return fail('otherUse');
  if (draft.month === null || !isLedgerMonth(draft.month) || !monthOpen(draft.month, now)) {
    return fail('month');
  }
  const amount = parseCents(draft.amount);
  if (!amount.ok) return fail('amount');
  const covered = draft.monthsCovered;
  if (
    covered === null ||
    !Number.isInteger(covered) ||
    covered < 1 ||
    covered > LEDGER_MAX_MONTHS_COVERED
  ) {
    return fail('monthsCovered');
  }
  const number = draft.number.trim();
  if (number.length > LEDGER_INVOICE_NUMBER_MAX) return fail('number');
  const note = draft.note.trim();
  if (note.length > LEDGER_NOTE_MAX) return fail('note');
  return {
    ok: true,
    args: {
      provider: draft.provider,
      ...(other && { otherName, otherUse: draft.otherUse as LedgerUse }),
      month: draft.month,
      monthsCovered: covered,
      amountCents: amount.value,
      ...(number !== '' && { number }),
      ...(note !== '' && { note }),
    },
  };
}

/** The name a write's toast gives the bill: its provider, or an Other bill's own name. */
export function billLabel(draft: Pick<InvoiceDraft, 'provider' | 'otherName'>): string {
  if (draft.provider === null) return LEDGER_PROVIDERS.other.label;
  if (draft.provider === 'other') {
    const name = draft.otherName.trim();
    return name === '' ? LEDGER_PROVIDERS.other.label : name;
  }
  return LEDGER_PROVIDERS[draft.provider].label;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const MONTH_LONG = [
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
] as const;

/** "Sep 2026". */
export function monthShort(month: LedgerMonth): string {
  const [y, m] = month.split('-');
  return `${MONTH_SHORT[Number(m) - 1]} ${y}`;
}
/** "September 2026". */
export function monthLong(month: LedgerMonth): string {
  const [y, m] = month.split('-');
  return `${MONTH_LONG[Number(m) - 1]} ${y}`;
}
/** "Sep". */
export function monthAbbr(month: LedgerMonth): string {
  return MONTH_SHORT[Number(month.split('-')[1]) - 1] ?? '';
}
/** A UTC day as "1 Oct 2026" (a rate's day is a billing day: UTC, never the reader's zone). */
export function utcDayLong(dayMs: number): string {
  const d = new Date(dayMs);
  return `${d.getUTCDate()} ${MONTH_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** A UTC day as "1 Oct". */
export function utcDayShort(dayMs: number): string {
  const d = new Date(dayMs);
  return `${d.getUTCDate()} ${MONTH_SHORT[d.getUTCMonth()]}`;
}

/** The season's months, July first (as `ledgerMonthsOfSeason`), for the month grid. */
export function seasonMonths(season: number): LedgerMonth[] {
  const first = `${String(season).padStart(4, '0')}-07`;
  return Array.from({ length: 12 }, (_, i) => addLedgerMonths(first, i));
}

/** The season a month belongs to (July starts one). */
export function seasonOfMonth(month: LedgerMonth): number {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m >= 7 ? y : y - 1;
}

// ─── The rate form ──────────────────────────────────────────────────────────────────────────────

export type RateDraft = {
  meter: LedgerMeterKey;
  kind: LedgerRateKind;
  /** Dollars per unit, as typed (a price). */
  price: string;
  /** Whole units, as typed (a limit). */
  limit: string;
  period: LedgerLimitPeriod | null;
  /** The effective day, as a day input's value ("2026-10-01"). */
  day: string;
  /** The price or limit ends from that day. */
  stops: boolean;
  note: string;
};

export type RateBlocker = 'day' | 'price' | 'limit' | 'period' | 'note';

/** A new version's draft: the one in force prefilled (or empty), from today. */
export function newRateDraft(
  meter: LedgerMeterKey,
  kind: LedgerRateKind,
  now: number,
  inForce: LedgerRateView | null,
): RateDraft {
  return {
    meter,
    kind,
    price: inForce?.priceMicros != null ? microsToTyped(inForce.priceMicros) : '',
    limit: inForce?.limitBase != null ? limitToTyped(inForce.limitBase, meter) : '',
    period: inForce?.period ?? null,
    day: inputOfDay(ledgerDayOf(now)),
    stops: false,
    note: '',
  };
}

/** What *Save rate* sends for `draft`, or the first thing in the way. */
export function rateArgsOf(
  draft: RateDraft,
  now: number,
): { ok: true; args: LedgerRateDraft } | { ok: false; blocker: RateBlocker } {
  const fail = (blocker: RateBlocker) => ({ ok: false as const, blocker });
  const day = dayOfInput(draft.day);
  if (day === null || !rateDayOpen(day, now)) return fail('day');
  const note = draft.note.trim();
  if (note.length > LEDGER_NOTE_MAX) return fail('note');
  const base = {
    meter: draft.meter,
    kind: draft.kind,
    effectiveDay: day,
    ...(note !== '' && { note }),
  };
  if (draft.stops) return { ok: true, args: { ...base, stops: true } };
  if (draft.kind === 'price') {
    const price = parseMicros(draft.price);
    if (!price.ok) return fail('price');
    return { ok: true, args: { ...base, priceMicros: price.value } };
  }
  const limit = parseLimitBase(draft.limit, draft.meter);
  if (!limit.ok) return fail('limit');
  if (draft.period === null) return fail('period');
  return { ok: true, args: { ...base, limitBase: limit.value, period: draft.period } };
}

/**
 * What the reprice preview is asked for `draft`: a price version the form would send, else nothing
 * (a limit reprices nothing; a draft the form would refuse is never sent to be refused).
 */
export function previewArgsOf(draft: RateDraft, now: number): LedgerRepricePreviewArgs | null {
  if (draft.kind !== 'price') return null;
  const sent = rateArgsOf(draft, now);
  if (!sent.ok) return null;
  const { meter, effectiveDay, priceMicros, stops } = sent.args;
  return {
    meter,
    effectiveDay,
    ...(priceMicros !== undefined && { priceMicros }),
    ...(stops === true && { stops }),
  };
}

/** A meter's name (as `sheetWords.METER_LABEL`; kept here so the model needs no words file). */
const METER_NAMES: Record<LedgerMeterKey, string> = {
  'open-meteo': 'Open-Meteo',
  ors: 'OpenRouteService',
  resend: 'Resend',
  fly: 'Fly',
  r2: 'R2',
};

// ─── Histories ──────────────────────────────────────────────────────────────────────────────────

/** An invoice's fields as an audit row records them (any may be missing from an older row). */
type InvoiceRecord = Partial<{
  provider: LedgerProviderKey;
  otherName: string | null;
  month: LedgerMonth;
  monthsCovered: number;
  amountCents: number;
  number: string | null;
  note: string | null;
  otherUse: LedgerUse | null;
}>;

/** A rate version as an audit row records it. */
type VersionRecord = Partial<{
  effectiveDay: number;
  priceMicros: number | null;
  limitBase: number | null;
  period: LedgerLimitPeriod | null;
  stops: boolean;
}>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const recordOf = <T>(v: unknown): T | null => (isRecord(v) ? (v as T) : null);

/** The invoice fields an audit row says changed, in the form's order. */
export const INVOICE_FIELDS = [
  'provider',
  'otherName',
  'otherUse',
  'month',
  'monthsCovered',
  'amountCents',
  'number',
  'note',
] as const;
export type InvoiceField = (typeof INVOICE_FIELDS)[number];

/** One history line, ready to draw: who, the verb, what it touched, and the figures. */
export type HistoryFacts = {
  kind: LedgerHistoryLine['action'];
  /** The bill or the meter it touched (a type-wide history only): "Convex · Sep 2026". */
  subject: string | null;
  /** An invoice change: the fields it changed (none known: an empty list). */
  changed: InvoiceField[];
  /** The figure it set, or the figures before and after (an amount, a price, a limit). */
  figure: string | null;
  before: string | null;
  /** A rate's tail: its unit and day ("per machine-minute from 1 Jul 2026"). */
  tail: {
    meter: LedgerMeterKey;
    kind: LedgerRateKind;
    day: number | null;
    period: LedgerLimitPeriod | null;
  } | null;
  /** A version that stops a price or a limit. */
  stops: boolean;
  /** What a price repriced: days, and the cents before and after (none metered: `null`). */
  repriced: { days: number; beforeCents: number; afterCents: number } | null;
  /** A version's note changed in place: the one it replaced and the new one (`null`: none). */
  note: { prev: string | null; next: string | null } | null;
};

const invoiceSubject = (r: InvoiceRecord | null): string | null => {
  if (r === null || r.provider === undefined || r.month === undefined) return null;
  const label =
    r.provider === 'other'
      ? (r.otherName ?? LEDGER_PROVIDERS.other.label)
      : (LEDGER_PROVIDERS[r.provider]?.label ?? r.provider);
  return `${label} · ${monthShort(r.month)}`;
};

const versionFigure = (meter: LedgerMeterKey, v: VersionRecord | null): string | null => {
  if (v === null || v.stops === true) return null;
  if (typeof v.priceMicros === 'number') return formatMicros(v.priceMicros);
  if (typeof v.limitBase === 'number') return formatLimit(v.limitBase, meter);
  return null;
};

/** What one ledger history line says, from its row's own metadata (read defensively). */
export function historyFacts(line: LedgerHistoryLine): HistoryFacts {
  const md = line.metadata;
  const none: HistoryFacts = {
    kind: line.action,
    subject: null,
    changed: [],
    figure: null,
    before: null,
    tail: null,
    stops: false,
    repriced: null,
    note: null,
  };
  const textOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  switch (line.action) {
    case 'add_invoice': {
      const next = recordOf<InvoiceRecord>(md.next);
      return {
        ...none,
        subject: invoiceSubject(next),
        figure: typeof next?.amountCents === 'number' ? centsWords(next.amountCents) : null,
      };
    }
    case 'change_invoice': {
      const prev = recordOf<InvoiceRecord>(md.prev);
      const next = recordOf<InvoiceRecord>(md.next);
      const changed =
        prev === null || next === null
          ? []
          : INVOICE_FIELDS.filter(
              (f) => f in prev && f in next && (prev[f] ?? null) !== (next[f] ?? null),
            );
      const amountMoved = changed.includes('amountCents');
      return {
        ...none,
        subject: invoiceSubject(next),
        changed,
        figure: typeof next?.amountCents === 'number' ? centsWords(next.amountCents) : null,
        before:
          amountMoved && typeof prev?.amountCents === 'number'
            ? centsWords(prev.amountCents)
            : null,
      };
    }
    case 'delete_invoice':
    case 'restore_invoice': {
      const fields = recordOf<InvoiceRecord>(md.fields);
      return {
        ...none,
        subject: invoiceSubject(fields),
        figure: typeof fields?.amountCents === 'number' ? centsWords(fields.amountCents) : null,
      };
    }
    case 'note_rate': {
      const meter =
        typeof md.meter === 'string' && md.meter in LEDGER_METERS
          ? (md.meter as LedgerMeterKey)
          : null;
      const kind = md.kind === 'price' || md.kind === 'limit' ? md.kind : null;
      return {
        ...none,
        subject: meter === null ? null : METER_NAMES[meter],
        tail:
          meter === null || kind === null
            ? null
            : {
                meter,
                kind,
                day: typeof md.effectiveDay === 'number' ? md.effectiveDay : null,
                period: null,
              },
        note: { prev: textOrNull(md.prev), next: textOrNull(md.next) },
      };
    }
    case 'set_rate':
    case 'withdraw_rate': {
      const meter =
        typeof md.meter === 'string' && md.meter in LEDGER_METERS
          ? (md.meter as LedgerMeterKey)
          : null;
      const kind = md.kind === 'price' || md.kind === 'limit' ? md.kind : null;
      if (meter === null || kind === null) return none;
      const version = recordOf<VersionRecord>(md.version);
      const before = line.action === 'set_rate' ? recordOf<VersionRecord>(md.before) : null;
      const repriced = recordOf<{ days: number; beforeCents: number; afterCents: number }>(
        md.repriced,
      );
      const day =
        typeof md.effectiveDay === 'number'
          ? md.effectiveDay
          : typeof version?.effectiveDay === 'number'
            ? version.effectiveDay
            : null;
      return {
        ...none,
        subject: METER_NAMES[meter],
        figure: versionFigure(meter, version),
        before: versionFigure(meter, before),
        tail: { meter, kind, day, period: version?.period ?? null },
        stops: version?.stops === true,
        repriced:
          repriced !== null &&
          typeof repriced.days === 'number' &&
          repriced.days > 0 &&
          typeof repriced.beforeCents === 'number' &&
          typeof repriced.afterCents === 'number'
            ? {
                days: repriced.days,
                beforeCents: repriced.beforeCents,
                afterCents: repriced.afterCents,
              }
            : null,
      };
    }
  }
}

// ─── The Rates sheet ────────────────────────────────────────────────────────────────────────────

/** A meter's price or limit as the sheet draws it: the version in force, and any scheduled after. */
export type RateRow = {
  meter: LedgerMeterKey;
  kind: LedgerRateKind;
  /** In force today (`null`: none yet — only scheduled ones). */
  current: LedgerRateView | null;
  scheduled: LedgerRateView[];
};

/**
 * The `rates` read's versions for `kind`, one row per meter, in the meters' order. A version that
 * starts after today is scheduled; of the rest, the newest-starting is the one in force (as core's
 * `limitInForce` and `priceInForce` pick it), and a stop in force is none. The read normally returns
 * only that one and the scheduled, but an answer computed before UTC midnight (a query's `Date.now()`
 * is its run's, and nothing re-runs it at midnight) still lists yesterday's version beside the one
 * that took effect today: the newer one is in force.
 */
export function rateRows(
  versions: readonly LedgerRateView[],
  kind: LedgerRateKind,
  now: number,
): RateRow[] {
  const today = ledgerDayOf(now);
  const rows: RateRow[] = [];
  for (const meter of Object.keys(LEDGER_METERS) as LedgerMeterKey[]) {
    const mine = versions.filter((v) => v.meter === meter && v.kind === kind);
    if (mine.length === 0) continue;
    const newest = mine
      .filter((v) => v.effectiveDay <= today)
      .sort((a, b) => a.effectiveDay - b.effectiveDay || a.setAt - b.setAt)
      .at(-1);
    const current = newest === undefined || newest.stops ? null : newest;
    rows.push({
      meter,
      kind,
      current,
      scheduled: mine.filter((v) => v.effectiveDay > today),
    });
  }
  return rows;
}

/** Where a day falls along a season (0 at 1 July, 1 at the next 1 July), clamped. */
export function seasonFraction(dayMs: number, season: number): number {
  const start = Date.UTC(season, 6, 1);
  const end = Date.UTC(season + 1, 6, 1);
  return Math.min(1, Math.max(0, (dayMs - start) / (end - start)));
}

/** How many price and limit versions were set this season, from the rates' history lines. */
export function changedThisSeason(
  lines: readonly LedgerHistoryLine[],
  season: number,
): LedgerHistoryLine[] {
  const start = Date.UTC(season, 6, 1);
  const end = Date.UTC(season + 1, 6, 1);
  return lines.filter((l) => l.action === 'set_rate' && l.at >= start && l.at < end);
}
