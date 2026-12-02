import type { LedgerLimitPeriod, LedgerMeterKey, LedgerUnit, LedgerUse } from '@skating/core';
import { LEDGER_METERS } from '@skating/core';

import { centsWords } from '../../frame/ledgerFrame';
import type { InvoiceField, SpreadRun } from './sheetModel';
import { monthShort } from './sheetModel';

/**
 * **The Cost ledger sheets' words** (boards *6.1 | Add Invoice*, *Edit Invoice*, *Rates*, *Rates |
 * Change Rate*) — relaxed and human, sub-lines capitalized, no decision numbers, nothing about the
 * ice. A refusal's words are never here: the server says them, in a toast (D268).
 */

// ── The invoice pane ────────────────────────────────────────────────────────────────────────────

export const ADD_TITLE = 'Add an invoice';
export const EDIT_TITLE = 'Edit invoice';
/** A read-only admin opening an invoice. */
export const VIEW_TITLE = 'Invoice';

export const PROVIDER = 'Provider';
export const PROVIDER_PLACEHOLDER = 'Who sent the bill';
/** The provider list's groups, in picker order. */
export const USE_GROUP: Record<LedgerUse | 'other', string> = {
  running: 'Runs the app',
  tooling: 'Your tooling',
  other: 'Not on the list',
};
export const OTHER_NAME = 'Name on the bill';
export const OTHER_NAME_PLACEHOLDER = 'e.g. the domain registrar';
export const OTHER_USE = 'What it’s for';
export const OTHER_USE_LABEL: Record<LedgerUse, string> = {
  running: 'It runs the app',
  tooling: 'It’s your own tooling',
};
export const MONTH = 'Month';
export const MONTH_PLACEHOLDER = 'Pick a month';
export const AMOUNT = 'Amount · USD';
export const AMOUNT_PLACEHOLDER = '0.00';
export const COVERS = 'Covers';
export const COVERS_UNIT = (n: number | null) => (n === 1 ? 'month' : 'months');
export const NUMBER = 'Invoice number · optional';
export const NUMBER_PLACEHOLDER = 'As printed on the bill';
export const NOTE = 'Note · optional';
export const NOTE_PLACEHOLDER = 'What it covers, and its units if it’s usage';

export const SAVE_INVOICE = 'Save invoice';
export const SAVE_CHANGES = 'Save changes';
export const DISCARD = 'Discard';
export const CANCEL = 'Cancel';
export const DELETE = 'Delete';
export const CLOSE = 'Close';

/** An Edit whose invoice the season read doesn't hold: deleted, or kept in another season. */
export const GONE_TITLE = 'This invoice isn’t in the ledger';
export const GONE_LINE =
  'It was deleted, or it belongs to another season. Its history is below; undo a delete from there.';

/** Every invoice's history (Add), and one invoice's (Edit). */
export const HISTORY_ALL = 'Invoice history';
export const HISTORY_ONE = 'This invoice’s history';
export const RATE_HISTORY = 'This rate’s history';
export const LIMIT_HISTORY = 'This limit’s history';
export const HISTORY_EMPTY_ALL = 'Nothing entered yet. Each invoice added shows up here.';
export const HISTORY_EMPTY_ONE = 'Nothing recorded for this one yet.';
export const HISTORY_EMPTY_RATE = 'Nothing set yet. Each change shows up here, with who made it.';
export const HISTORY_TRUNCATED = 'Older changes aren’t listed here.';
export const HISTORY_FAILED = 'Couldn’t load the history';
export const UNDO = 'Undo';

const UNIT_WORDS: Record<LedgerUnit, [one: string, many: string]> = {
  weightedCall: ['weighted call', 'weighted calls'],
  request: ['request', 'requests'],
  email: ['email', 'emails'],
  machineMinute: ['machine-minute', 'machine-minutes'],
  gbStored: ['GB stored', 'GB stored'],
};

/** A meter's unit, as a row names it ("Machine-minute"). */
export function unitName(meter: LedgerMeterKey): string {
  const [one] = UNIT_WORDS[LEDGER_METERS[meter].unit];
  return one.charAt(0).toUpperCase() + one.slice(1);
}
/** A meter's unit after a figure ("38 machine-minutes"). */
export function unitWord(meter: LedgerMeterKey, count: number): string {
  const [one, many] = UNIT_WORDS[LEDGER_METERS[meter].unit];
  return count === 1 ? one : many;
}

/** A meter as the Rates sheet and its toasts name it (R2, not its provider Cloudflare). */
export const METER_LABEL: Record<LedgerMeterKey, string> = {
  'open-meteo': 'Open-Meteo',
  ors: 'OpenRouteService',
  resend: 'Resend',
  fly: 'Fly',
  r2: 'R2',
};

/** The unit a limit's figure carries itself ("10 GB"); the counted units say theirs in the row. */
export const limitUnit = (meter: LedgerMeterKey): string => (meter === 'r2' ? ' GB' : '');

/** A limit's period after its figure ("per day", "stored"). */
export const PERIOD_WORDS: Record<LedgerLimitPeriod, string> = {
  minute: 'per minute',
  hour: 'per hour',
  day: 'per day',
  month: 'per month',
  stored: 'stored',
};
/** The period picker's options. */
export const PERIOD_OPTIONS: Record<LedgerLimitPeriod, string> = {
  minute: 'A minute',
  hour: 'An hour',
  day: 'A day',
  month: 'A month',
  stored: 'Stored at once',
};

const COUNT_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];
const countWord = (n: number) => COUNT_WORDS[n] ?? String(n);

/**
 * How *Covers N months* spreads the bill, as the ledger will count it: "Spread over Sep 2026 to Aug
 * 2027: three months at $8.34, nine at $8.33". `null` for a one-month bill.
 */
export function spreadLine(runs: readonly SpreadRun[]): string | null {
  const first = runs[0];
  const last = runs[runs.length - 1];
  if (first === undefined || last === undefined) return null;
  const total = runs.reduce((n, r) => n + r.months, 0);
  if (total <= 1) return null;
  const span = `${monthShort(first.from)} to ${monthShort(last.to)}`;
  if (runs.length === 1) {
    return `Spread over ${span}: ${centsWords(first.cents)} a month.`;
  }
  const parts = runs.map((r, i) => {
    const unit = i > 0 ? '' : r.months === 1 ? ' month' : ' months';
    return `${countWord(r.months)}${unit} at ${centsWords(r.cents)}`;
  });
  return `Spread over ${span}: ${parts.join(', ')}.`;
}

/** What an invoice change touched, in words ("the amount", "the month and the note"). */
const FIELD_WORDS: Record<InvoiceField, string> = {
  provider: 'the provider',
  otherName: 'the name',
  otherUse: 'what it’s for',
  month: 'the month',
  monthsCovered: 'the months it covers',
  amountCents: 'the amount',
  number: 'the invoice number',
  note: 'the note',
};
export function fieldsWords(fields: readonly InvoiceField[]): string {
  const words = fields.map((f) => FIELD_WORDS[f]);
  if (words.length === 0) return 'changed it';
  if (words.length === 1) return `changed ${words[0]}`;
  return `changed ${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** The verbs of a history line, one invoice's (`it`) or every invoice's (the bill named after). */
export const VERB = {
  add_invoice: 'added',
  change_invoice: 'changed',
  delete_invoice: 'deleted',
  restore_invoice: 'put back',
  set_rate: 'set',
  withdraw_rate: 'took back',
  note_rate: 'changed the note on',
} as const;

/** A history line's who when its row has no author (the system seeded it). */
export const SYSTEM = 'Set up';

// ── The write path's toasts ─────────────────────────────────────────────────────────────────────

export const INVOICE_ADDED = 'Invoice added';
export const INVOICE_CHANGED = 'Invoice changed';
export const INVOICE_DELETED = 'Invoice deleted';
export const INVOICE_COUNTED = 'The ledger counts it from now on';
export const INVOICE_CHANGE_COUNTED = 'The ledger counts the new figures from now on';
export const INVOICE_DELETED_LINE = 'It’s out of every total. Undo puts it back';
export const NOT_ADDED = (subject: string) => `Invoice not added · ${subject}`;
export const NOT_CHANGED = (subject: string) => `Invoice not changed · ${subject}`;
export const NOT_DELETED = (subject: string) => `Invoice not deleted · ${subject}`;

export const PRICE_SET = 'Price set';
export const LIMIT_SET = 'Limit set';
export const PRICE_NOT_SET = (label: string) => `Price not set · ${label}`;
export const LIMIT_NOT_SET = (label: string) => `Limit not set · ${label}`;
/** What a price version repriced: the days and the dollars before and after. */
export function repricedLine(
  repriced: { days: number; beforeCents: number; afterCents: number } | null,
): string {
  if (repriced === null || repriced.days === 0) {
    return 'No metered day was repriced';
  }
  return `Repriced ${repriced.days} metered ${repriced.days === 1 ? 'day' : 'days'}: ${centsWords(repriced.beforeCents)} → ${centsWords(repriced.afterCents)}`;
}
export const LIMIT_SET_LINE = 'Every page that draws it uses the new one';
export const NOTE_SAVED = 'Note saved';
export const NOTE_SAVED_LINE = 'Only the note changed. Nothing was repriced';
export const NOTE_NOT_SAVED = (label: string) => `Note not saved · ${label}`;

// ── The Rates sheet ─────────────────────────────────────────────────────────────────────────────

export const RATES_TITLE = 'Rates';
export const RATES_KICKER = 'What a metered unit costs, and since when';
export const STAT_IN_USE = 'Prices and limits in use';
export const STAT_CHANGED = 'Changed this season';
export const inUseLine = (prices: number, limits: number) =>
  prices + limits === 0
    ? 'Nothing typed yet'
    : `${prices} ${prices === 1 ? 'price' : 'prices'} · ${limits} ${limits === 1 ? 'limit' : 'limits'}`;
export const CHANGED_NONE = 'No change yet this season';
export const changedLine = (label: string, day: string) => `Newest: ${label}, from ${day}`;
export const STAT_FAILED = 'Not loaded';

export const PER_UNIT = 'Per unit';
export const FREE_TIERS = 'Free tiers';
export const COL_PROVIDER = 'Provider';
export const COL_UNIT = 'Unit';
export const COL_PRICE = 'Price';
export const COL_FREE_UP_TO = 'Free up to';
export const COL_SEASON = 'This season';
export const COL_FROM = 'From';
export const COL_SET_BY = 'Set by';
export const SCHEDULED = (figure: string, day: string) => `${figure} from ${day}`;
export const STOPPED = 'Stops';
export const NONE_IN_FORCE = 'Not yet';

/** The per-meter invitations: nothing is drawn until he types a number (ruling 9). */
export const PRICE_EMPTY_LINE =
  'No price typed yet. A provider still inside its free tier needs none: its bill, if any, comes as an invoice.';
export const LIMIT_EMPTY_LINE = 'No limit typed yet. Type the one the provider enforces.';
export const NO_PRICE = 'No price yet';
export const NO_LIMIT = 'No limit yet';
export const SET_PRICE = 'Set a price';
export const SET_LIMIT = 'Set a limit';
export const CHANGE = 'Change';
export const VIEW = 'History';
export const RATES_FAILED = 'Couldn’t load the rates';

// ── Change rate ─────────────────────────────────────────────────────────────────────────────────

export const CHANGE_PRICE_TITLE = 'Change rate';
export const CHANGE_LIMIT_TITLE = 'Change limit';
export const UNIT = 'Unit';
export const PRICE_PER_UNIT = 'Price per unit · USD';
export const PRICE_PLACEHOLDER = '0.00';
export const FREE_UP_TO = 'Free up to';
export const LIMIT_PLACEHOLDER = 'A whole number';
export const PERIOD = 'Counted over';
export const PERIOD_PLACEHOLDER = 'Pick a period';
export const EFFECTIVE_FROM = 'Effective from';
export const STOP_PRICE = 'Stop charging from this day';
export const STOP_LIMIT = 'Stop this limit from this day';
export const STOP_LINE = {
  price: 'From then on, nothing is priced for it until a new price is set.',
  limit: 'From then on, no limit is drawn for it until a new one is set.',
} as const;
export const RATE_NOTE_PLACEHOLDER = 'Why it changed, if it helps later';
/** The in-force version's own note, edited in place on Change rate (no new version). */
export const IN_FORCE_NOTE = {
  price: 'Note on the price in use',
  limit: 'Note on the limit in use',
};
export const IN_FORCE_NOTE_PLACEHOLDER = 'Add a note, then press Enter';
export const IN_FORCE_NOTE_NONE = 'No note';
export const IN_FORCE_NOTE_LINE =
  'Changes only the note. The price, its day and every total stay put';
/** A note line in a history: the new note, or that it was cleared. */
export const noteLine = (next: string | null) =>
  next === null ? 'cleared the note' : 'changed the note';
export const SAVE_RATE = 'Save rate';
export const SAVE_LIMIT = 'Save limit';

export const PREVIEW_TITLE = 'Reprices days already metered';
export const PREVIEW_NOW = 'As priced now';
export const PREVIEW_AT = (price: string) => `At ${price}`;
export const PREVIEW_STOPPED = 'Stopped';
export const PREVIEW_WAITING = 'Working it out…';
export const PREVIEW_QUIET = 'No preview for this one yet. Saving still checks it.';
export const PREVIEW_NOTHING =
  'Nothing metered falls on or after that day yet, so nothing is repriced.';
export function previewLine(
  quantity: string,
  unit: string,
  days: number,
  keepFrom: string | null,
): string {
  const head = `${quantity} ${unit} over ${days} metered ${days === 1 ? 'day' : 'days'}.`;
  return keepFrom === null ? head : `${head} Months before ${keepFrom} keep their price.`;
}
export const LIMIT_REPRICES_NOTHING =
  'A limit changes no dollar: pages draw the new one from its day.';
