/**
 * **The Cost Ledger's writers and their undos** (B01-8f, D226, D227, D360–D363). Each write's rules
 * live in its `…Impl` here, which the press (`ledger.ts`' mutations) and its undo both run, so an undo
 * writes the audit row a press would. They live beside the undo handlers, not in `ledger.ts`, because
 * the handlers run them and `ledger.ts` reads the undo engine (History's offers): the engine imports
 * this file, so this file imports neither (`importCycles.test.ts`). `ledger.ts` re-exports every
 * sentence, bound and impl, so the page slice imports from `ledger.ts` alone.
 *
 * **The undos** — the code half of their `undoPolicy.ts` rows:
 *
 * - `add_invoice` → deleted (`delete_invoice`), while the invoice is still live;
 * - `change_invoice` → the fields it replaced put back (its row's `prev`), while the invoice is live
 *   and no later change replaced this one's (the engine's later-row rule);
 * - `delete_invoice` → put back (`restore_invoice`), while it is still deleted;
 * - `restore_invoice` → deleted again;
 * - `set_rate` → the version withdrawn (`withdraw_rate`), while it is not already withdrawn — the
 *   version before it is in force again, and the days it repriced price as they did.
 *
 * Gated on `machinery.ledger` by the engine (the policy's capability). **No refusal read**: every write
 * to an invoice or a rate version goes through these impls, each with its audit row on the same
 * target, so the engine's own rules decide the offer from the audit trail alone — a later row on the
 * invoice overtakes an add, a change or a restore (a delete included), and a delete's or a set's only
 * inverse is its undo (`undone`). A History page of 500 ledger lines reads no invoice or version for
 * its offers. The run re-checks inside the write anyway: each impl refuses a state it can't act on
 * (already deleted, not deleted, already withdrawn) with its own sentence.
 *
 * **The reprice** (D227): a price's reprice — `setRate`'s receipt and audit row, a withdrawal's row,
 * the `repricePreview` read — is one computation, {@link previewOf}, run in the write's own
 * transaction, so the three can't disagree.
 */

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
  type LedgerLimitVersion,
  type LedgerMeterKey,
  type LedgerMeterMonth,
  type LedgerMonth,
  type LedgerPriceVersion,
  type LedgerProviderKey,
  type LedgerRateKind,
  type LedgerRepricePreview,
  type LedgerUse,
  ledgerDayOf,
  ledgerMonthOf,
  ledgerMonthStartMs,
  limitInForce,
  repricePreview as previewReprice,
  priceInForce,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { LedgerInvoiceReceipt, LedgerRateReceipt } from '../ledger';
import { composed, type ModerationAction, writeAudit } from './audit';
import { UNDO_POLICY } from './undoPolicy';
import { meta, PREDATES, type UndoHandler } from './undoTypes';

/** The bounds every read holds (D358). */
export const LEDGER_INVOICE_READ_CAP = 500;
export const LEDGER_RATE_READ_CAP = 500;
export const LEDGER_HISTORY_READ_CAP = 500;

// ─── Refusals (each one server sentence, shown as a toast) ──────────────────────────────────────

export const LEDGER_OTHER_NEEDS_NAME = 'Give the bill a name when its provider isn’t on the list.';
export const LEDGER_OTHER_NEEDS_USE = 'Say whether this bill runs the app or is your own tooling.';
export const LEDGER_OTHER_NAME_TOO_LONG = `Keep the bill’s name to ${LEDGER_OTHER_NAME_MAX} characters.`;
export const LEDGER_MONTH_INVALID = 'Pick the month the bill is for.';
export const LEDGER_MONTH_TOO_OLD = 'That month is too far back for the ledger.';
export const LEDGER_MONTH_AHEAD =
  'A bill can’t start after this month. For a yearly bill, enter it this month and say how many months it covers.';
export const LEDGER_AMOUNT_INVALID = 'Type an amount between $0.01 and $100,000.';
export const LEDGER_MONTHS_COVERED_INVALID = `A bill can cover 1 to ${LEDGER_MAX_MONTHS_COVERED} months.`;
export const LEDGER_NUMBER_TOO_LONG = `Keep the invoice number to ${LEDGER_INVOICE_NUMBER_MAX} characters.`;
export const LEDGER_NOTE_TOO_LONG = `Keep the note to ${LEDGER_NOTE_MAX} characters.`;
export const LEDGER_INVOICE_GONE = 'That invoice no longer exists.';
export const LEDGER_INVOICE_DELETED = 'That invoice was deleted. Undo the delete to change it.';
export const LEDGER_INVOICE_ALREADY_DELETED = 'That invoice is already deleted.';
export const LEDGER_INVOICE_NOT_DELETED = 'That invoice isn’t deleted any more.';
export const LEDGER_NOTHING_CHANGED = 'Nothing changed, so there’s nothing to save.';
export const LEDGER_DAY_INVALID = 'Pick a whole day for the change to start on.';
export const LEDGER_DAY_TOO_FAR = 'A change can start at most a year from today.';
export const LEDGER_PRICE_INVALID = 'Type a price per unit between $0 and $10,000.';
export const LEDGER_LIMIT_INVALID = 'A limit needs a whole number above zero.';
export const LEDGER_LIMIT_NEEDS_PERIOD = 'Say what period the limit is counted over.';
export const LEDGER_TOO_MANY_VERSIONS = 'This meter has too many versions to add another.';
export const LEDGER_REPRICE_TOO_FAR =
  'That day is too far back to reprice in one go. Pick a later one.';
export const LEDGER_RATE_GONE = 'That price or limit no longer exists.';
export const LEDGER_RATE_ALREADY_WITHDRAWN = 'That price or limit was already taken back.';
export const LEDGER_SEED_TOO_MANY = 'Seed at most 50 versions at a time.';

/** The earliest month an invoice may cover, and the earliest day a rate may start (a sanity bound). */
export const LEDGER_EARLIEST_MONTH: LedgerMonth = '2000-01';
/** How far ahead a rate version may start (a scheduled change): a year. */
export const LEDGER_RATE_MAX_AHEAD_DAYS = 365;
/**
 * The `ledgerMonths` rows a reprice reads at most (every meter's, from the version's month on): ten
 * years of five meters. Past it the write is refused rather than priced from a partial read.
 */
export const LEDGER_REPRICE_ROW_CAP = 600;
/** A season's `ledgerMonths` rows: twelve months of five meters. */
export const LEDGER_SEASON_MONTH_ROWS = 60;
/** How many versions one `seedRates` call takes. */
export const LEDGER_SEED_MAX = 50;

export const DAY_MS = 86_400_000;

// ─── The fields, validated once for every writer ────────────────────────────────────────────────

/** An invoice's fields as the form sends them. */
export interface LedgerInvoiceArgs {
  provider: LedgerProviderKey;
  otherName?: string;
  otherUse?: LedgerUse;
  month: string;
  monthsCovered?: number;
  amountCents: number;
  number?: string;
  note?: string;
}

/** An invoice's fields as stored and as an audit row records them (`prev`, `next`). */
export interface LedgerInvoiceFields {
  provider: LedgerProviderKey;
  otherName: string | null;
  otherUse: LedgerUse | null;
  month: LedgerMonth;
  monthsCovered: number;
  amountCents: number;
  number: string | null;
  note: string | null;
}

const trimmedOrNull = (s: string | undefined): string | null => {
  const t = s?.trim() ?? '';
  return t.length > 0 ? t : null;
};

const isIntegerIn = (n: number, min: number, max: number): boolean =>
  Number.isSafeInteger(n) && n >= min && n <= max;

/**
 * The invoice the form describes, or the refusal (ruling 3, D361, D363): a provider from the list (an
 * Other bill with its name and use), a first month no later than this one, 1–36 months, integer
 * cents in range, text within its caps. Several invoices for one provider-month are allowed and add
 * up (the design dropped the draft's refusal), so a duplicate-looking one is accepted as typed.
 */
export function invoiceFieldsOf(args: LedgerInvoiceArgs, nowMs: number): LedgerInvoiceFields {
  const other = args.provider === 'other';
  const otherName = other ? trimmedOrNull(args.otherName) : null;
  const otherUse = other ? (args.otherUse ?? null) : null;
  if (other && otherName === null) throw new ConvexError(LEDGER_OTHER_NEEDS_NAME);
  if (other && otherUse === null) throw new ConvexError(LEDGER_OTHER_NEEDS_USE);
  if (otherName !== null && otherName.length > LEDGER_OTHER_NAME_MAX) {
    throw new ConvexError(LEDGER_OTHER_NAME_TOO_LONG);
  }
  if (!isLedgerMonth(args.month)) throw new ConvexError(LEDGER_MONTH_INVALID);
  if (args.month < LEDGER_EARLIEST_MONTH) throw new ConvexError(LEDGER_MONTH_TOO_OLD);
  if (args.month > ledgerMonthOf(nowMs)) throw new ConvexError(LEDGER_MONTH_AHEAD);
  const monthsCovered = args.monthsCovered ?? 1;
  if (!isIntegerIn(monthsCovered, 1, LEDGER_MAX_MONTHS_COVERED)) {
    throw new ConvexError(LEDGER_MONTHS_COVERED_INVALID);
  }
  if (!isIntegerIn(args.amountCents, LEDGER_INVOICE_MIN_CENTS, LEDGER_INVOICE_MAX_CENTS)) {
    throw new ConvexError(LEDGER_AMOUNT_INVALID);
  }
  const number = trimmedOrNull(args.number);
  if (number !== null && number.length > LEDGER_INVOICE_NUMBER_MAX) {
    throw new ConvexError(LEDGER_NUMBER_TOO_LONG);
  }
  const note = trimmedOrNull(args.note);
  if (note !== null && note.length > LEDGER_NOTE_MAX) throw new ConvexError(LEDGER_NOTE_TOO_LONG);
  return {
    provider: args.provider,
    otherName,
    otherUse,
    month: args.month,
    monthsCovered,
    amountCents: args.amountCents,
    number,
    note,
  };
}

export function invoiceFieldsOfDoc(doc: Doc<'ledgerInvoices'>): LedgerInvoiceFields {
  return {
    provider: doc.provider,
    otherName: doc.otherName ?? null,
    otherUse: doc.otherUse ?? null,
    month: doc.month,
    monthsCovered: doc.monthsCovered,
    amountCents: doc.amountCents,
    number: doc.number ?? null,
    note: doc.note ?? null,
  };
}

const sameInvoiceFields = (a: LedgerInvoiceFields, b: LedgerInvoiceFields): boolean =>
  (Object.keys(a) as (keyof LedgerInvoiceFields)[]).every((k) => a[k] === b[k]);

/** The stored columns (a `null` field is absent: a patch with `undefined` clears it). */
function invoiceColumns(f: LedgerInvoiceFields) {
  return {
    provider: f.provider,
    otherName: f.otherName ?? undefined,
    otherUse: f.otherUse ?? undefined,
    month: f.month,
    monthsCovered: f.monthsCovered,
    lastMonth: addLedgerMonths(f.month, f.monthsCovered - 1),
    amountCents: f.amountCents,
    number: f.number ?? undefined,
    note: f.note ?? undefined,
  };
}

/** A rate version's fields as the form sends them. */
export interface LedgerRateArgs {
  meter: LedgerMeterKey;
  kind: LedgerRateKind;
  effectiveDay: number;
  priceMicros?: number;
  limitBase?: number;
  period?: LedgerLimitPeriod;
  stops?: boolean;
  note?: string;
}

/** A rate version's fields as stored and recorded. A stop carries no number. */
export interface LedgerRateFields {
  meter: LedgerMeterKey;
  kind: LedgerRateKind;
  effectiveDay: number;
  priceMicros: number | null;
  limitBase: number | null;
  period: LedgerLimitPeriod | null;
  stops: boolean;
  note: string | null;
}

/** Why `effectiveDay` can't start a version, or `null`: a UTC midnight, at most a year ahead. */
function effectiveDayRefusal(effectiveDay: number, nowMs: number): string | null {
  if (
    !Number.isSafeInteger(effectiveDay) ||
    effectiveDay % DAY_MS !== 0 ||
    effectiveDay < ledgerMonthStartMs(LEDGER_EARLIEST_MONTH)
  ) {
    return LEDGER_DAY_INVALID;
  }
  if (effectiveDay > ledgerDayOf(nowMs) + LEDGER_RATE_MAX_AHEAD_DAYS * DAY_MS) {
    return LEDGER_DAY_TOO_FAR;
  }
  return null;
}

/** Why a price can't be one, or `null`: integer micro-dollars, 0 … $10,000 a unit. */
const priceRefusal = (priceMicros: number | undefined): string | null =>
  priceMicros === undefined || !isIntegerIn(priceMicros, 0, LEDGER_MAX_PRICE_MICROS)
    ? LEDGER_PRICE_INVALID
    : null;

/**
 * The version the form describes, or the refusal (D362): a meter and kind, a UTC-midnight start no
 * more than a year ahead, and — unless it stops — a price in integer micro-dollars, or a limit in
 * whole base units with the period it is enforced over. Only the kind's own number is kept.
 */
export function rateFieldsOf(args: LedgerRateArgs, nowMs: number): LedgerRateFields {
  const day = effectiveDayRefusal(args.effectiveDay, nowMs);
  if (day !== null) throw new ConvexError(day);
  const stops = args.stops === true;
  const note = trimmedOrNull(args.note);
  if (note !== null && note.length > LEDGER_NOTE_MAX) throw new ConvexError(LEDGER_NOTE_TOO_LONG);
  let priceMicros: number | null = null;
  let limitBase: number | null = null;
  let period: LedgerLimitPeriod | null = null;
  if (!stops && args.kind === 'price') {
    const why = priceRefusal(args.priceMicros);
    if (why !== null) throw new ConvexError(why);
    priceMicros = args.priceMicros as number;
  }
  if (!stops && args.kind === 'limit') {
    if (args.limitBase === undefined || !isIntegerIn(args.limitBase, 1, Number.MAX_SAFE_INTEGER)) {
      throw new ConvexError(LEDGER_LIMIT_INVALID);
    }
    if (args.period === undefined) throw new ConvexError(LEDGER_LIMIT_NEEDS_PERIOD);
    limitBase = args.limitBase;
    period = args.period;
  }
  return {
    meter: args.meter,
    kind: args.kind,
    effectiveDay: args.effectiveDay,
    priceMicros,
    limitBase,
    period,
    stops,
    note,
  };
}

export const priceVersionOf = (doc: Doc<'ledgerRates'>): LedgerPriceVersion => ({
  id: doc._id,
  effectiveDay: doc.effectiveDay,
  setAt: doc.setAt,
  priceMicros: doc.priceMicros ?? null,
  stops: doc.stops,
});

export const limitVersionOf = (doc: Doc<'ledgerRates'>): LedgerLimitVersion => ({
  id: doc._id,
  effectiveDay: doc.effectiveDay,
  setAt: doc.setAt,
  limitBase: doc.limitBase ?? null,
  period: doc.period ?? null,
  stops: doc.stops,
});

export const meterMonthOf = (doc: Doc<'ledgerMonths'>): LedgerMeterMonth => ({
  meter: doc.meter,
  month: doc.month,
  days: doc.days,
  total: doc.total,
  peak: doc.peak,
  peakDay: doc.peakDay ?? null,
});

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const providerLabelOfMeter = (meter: LedgerMeterKey): string =>
  LEDGER_PROVIDERS[LEDGER_METERS[meter].provider].label;

// ─── Invoices: the writers every press and undo runs ────────────────────────────────────────────

/** Add an invoice (ruling 3, D361, D363); one `add_invoice` row. */
export async function addInvoiceImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: LedgerInvoiceArgs,
): Promise<LedgerInvoiceReceipt> {
  const now = Date.now();
  const next = invoiceFieldsOf(args, now);
  const invoiceId = await ctx.db.insert('ledgerInvoices', {
    ...invoiceColumns(next),
    createdBy: actor._id,
    createdAt: now,
    updatedBy: actor._id,
    updatedAt: now,
  });
  const label = LEDGER_PROVIDERS[next.provider].label;
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'add_invoice',
    targetType: 'ledgerInvoice',
    targetId: invoiceId,
    reason: composed`Added an invoice from ${label} for ${next.month}`,
    metadata: { next },
    createdAt: now,
  });
  return { actionId, invoiceId };
}

/** The live invoice, or the refusal. */
async function liveInvoice(
  ctx: MutationCtx,
  invoiceId: Id<'ledgerInvoices'>,
): Promise<Doc<'ledgerInvoices'>> {
  const doc = await ctx.db.get(invoiceId);
  if (doc === null) throw new ConvexError(LEDGER_INVOICE_GONE);
  if (doc.deletedAt !== undefined) throw new ConvexError(LEDGER_INVOICE_DELETED);
  return doc;
}

/**
 * Replace a live invoice's fields with the whole form; one `change_invoice` row keeping what it
 * replaced (`prev`) for its undo. A form that changes nothing is refused: it would record a change
 * that isn't one (D270).
 */
export async function changeInvoiceImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { invoiceId, ...args }: LedgerInvoiceArgs & { invoiceId: Id<'ledgerInvoices'> },
): Promise<LedgerInvoiceReceipt> {
  const now = Date.now();
  const doc = await liveInvoice(ctx, invoiceId);
  const next = invoiceFieldsOf(args, now);
  const prev = invoiceFieldsOfDoc(doc);
  if (sameInvoiceFields(prev, next)) throw new ConvexError(LEDGER_NOTHING_CHANGED);
  await ctx.db.patch(invoiceId, { ...invoiceColumns(next), updatedBy: actor._id, updatedAt: now });
  const label = LEDGER_PROVIDERS[next.provider].label;
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'change_invoice',
    targetType: 'ledgerInvoice',
    targetId: invoiceId,
    reason: composed`Changed an invoice from ${label} for ${next.month}`,
    metadata: { prev, next },
    createdAt: now,
  });
  return { actionId, invoiceId };
}

/** Delete a live invoice — soft: the row stays for its undo and its history; every read skips it. */
export async function deleteInvoiceImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { invoiceId }: { invoiceId: Id<'ledgerInvoices'> },
): Promise<LedgerInvoiceReceipt> {
  const now = Date.now();
  const doc = await ctx.db.get(invoiceId);
  if (doc === null) throw new ConvexError(LEDGER_INVOICE_GONE);
  if (doc.deletedAt !== undefined) throw new ConvexError(LEDGER_INVOICE_ALREADY_DELETED);
  await ctx.db.patch(invoiceId, { deletedBy: actor._id, deletedAt: now });
  const fields = invoiceFieldsOfDoc(doc);
  const label = LEDGER_PROVIDERS[fields.provider].label;
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'delete_invoice',
    targetType: 'ledgerInvoice',
    targetId: invoiceId,
    reason: composed`Deleted an invoice from ${label} for ${fields.month}`,
    metadata: { fields },
    createdAt: now,
  });
  return { actionId, invoiceId };
}

/** Put a deleted invoice back — the undo of a delete (no press of its own). */
export async function restoreInvoiceImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { invoiceId }: { invoiceId: Id<'ledgerInvoices'> },
): Promise<LedgerInvoiceReceipt> {
  const now = Date.now();
  const doc = await ctx.db.get(invoiceId);
  if (doc === null) throw new ConvexError(LEDGER_INVOICE_GONE);
  if (doc.deletedAt === undefined) throw new ConvexError(LEDGER_INVOICE_NOT_DELETED);
  await ctx.db.patch(invoiceId, { deletedBy: undefined, deletedAt: undefined });
  const fields = invoiceFieldsOfDoc(doc);
  const label = LEDGER_PROVIDERS[fields.provider].label;
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'restore_invoice',
    targetType: 'ledgerInvoice',
    targetId: invoiceId,
    reason: composed`Put back an invoice from ${label} for ${fields.month}`,
    metadata: { fields },
    createdAt: now,
  });
  return { actionId, invoiceId };
}

// ─── Rates and limits: append-only versions ─────────────────────────────────────────────────────

/** Every version of one meter's price or limit, withdrawn ones included; refused at the bound. */
export async function versionDocs(
  ctx: QueryCtx | MutationCtx,
  meter: LedgerMeterKey,
  kind: LedgerRateKind,
): Promise<Doc<'ledgerRates'>[]> {
  return ctx.db
    .query('ledgerRates')
    .withIndex('by_meter_kind_day', (q) => q.eq('meter', meter).eq('kind', kind))
    .take(LEDGER_RATE_READ_CAP);
}

/**
 * One meter's months from `fromMonth` through `toMonth` (or on), read as one `by_month_meter` range
 * (every meter's rows in it, at most {@link LEDGER_REPRICE_ROW_CAP}); refused past the bound.
 */
async function meterMonthsBetween(
  ctx: QueryCtx | MutationCtx,
  meter: LedgerMeterKey,
  fromMonth: LedgerMonth,
  toMonth: LedgerMonth | null,
): Promise<LedgerMeterMonth[]> {
  const rows = await ctx.db
    .query('ledgerMonths')
    .withIndex('by_month_meter', (q) =>
      toMonth === null
        ? q.gte('month', fromMonth)
        : q.gte('month', fromMonth).lte('month', toMonth),
    )
    .take(LEDGER_REPRICE_ROW_CAP + 1);
  if (rows.length > LEDGER_REPRICE_ROW_CAP) throw new ConvexError(LEDGER_REPRICE_TOO_FAR);
  return rows.filter((r) => r.meter === meter).map(meterMonthOf);
}

/**
 * What `draft` would reprice against the live versions `live` (core's `repricePreview`), reading only
 * the meter's months its span can touch: from its day to the next version after it (a same-day
 * version set later overrides it), none at all for a day still to come. The one computation the
 * preview read, `setRate`'s receipt and audit row, and a withdrawal's audit row all make, so none of
 * them can disagree.
 */
export async function previewOf(
  ctx: QueryCtx | MutationCtx,
  meter: LedgerMeterKey,
  live: readonly Doc<'ledgerRates'>[],
  draft: { effectiveDay: number; priceMicros: number | null; stops: boolean; setAt: number },
  nowMs: number,
): Promise<LedgerRepricePreview> {
  const after = live
    .filter(
      (d) =>
        d.effectiveDay > draft.effectiveDay ||
        (d.effectiveDay === draft.effectiveDay && d.setAt > draft.setAt),
    )
    .map((d) => d.effectiveDay);
  const next = after.length > 0 ? Math.min(...after) : null;
  const fromMonth = ledgerMonthOf(draft.effectiveDay);
  const spanEmpty =
    (next !== null && next <= draft.effectiveDay) || fromMonth > ledgerMonthOf(nowMs);
  const months = spanEmpty
    ? []
    : await meterMonthsBetween(
        ctx,
        meter,
        fromMonth,
        next === null ? null : ledgerMonthOf(next - 1),
      );
  return previewReprice({ meter, months, versions: live.map(priceVersionOf), draft });
}

/**
 * When a new version counts as set: now, or just after the newest version there is, so a version set
 * on the same day as another always wins the tie (`setAt`), whatever the clocks of the two writes.
 */
export const newestSetAt = (live: readonly Doc<'ledgerRates'>[], now: number): number =>
  live.reduce((m, d) => Math.max(m, d.setAt + 1), now);

const repricedOf = (p: LedgerRepricePreview) => ({
  from: p.from,
  to: p.to,
  days: p.days,
  quantity: p.quantity,
  beforeCents: p.beforeCents,
  afterCents: p.afterCents,
  months: p.months,
});

/** A version as an audit row records it (the one before, or the one set or withdrawn). */
const versionRecord = (doc: Doc<'ledgerRates'>) => ({
  id: doc._id,
  effectiveDay: doc.effectiveDay,
  priceMicros: doc.priceMicros ?? null,
  limitBase: doc.limitBase ?? null,
  period: doc.period ?? null,
  stops: doc.stops,
});

/**
 * Add a price or limit version (D227, D362) — never an overwrite. A price's audit row and receipt
 * carry what it repriced (the days from its start to the next version, their cents before and after),
 * computed here, in the same transaction as the write, by the preview's own path.
 */
export async function setRateImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: LedgerRateArgs,
): Promise<LedgerRateReceipt> {
  const now = Date.now();
  const f = rateFieldsOf(args, now);
  const docs = await versionDocs(ctx, f.meter, f.kind);
  if (docs.length >= LEDGER_RATE_READ_CAP) throw new ConvexError(LEDGER_TOO_MANY_VERSIONS);
  const live = docs.filter((d) => d.withdrawnAt === undefined);
  const setAt = newestSetAt(live, now);
  const beforeId =
    f.kind === 'price'
      ? priceInForce(live.map(priceVersionOf), f.effectiveDay)?.id
      : limitInForce(live.map(limitVersionOf), f.effectiveDay)?.id;
  const before = live.find((d) => d._id === beforeId) ?? null;
  const preview =
    f.kind === 'price'
      ? await previewOf(
          ctx,
          f.meter,
          live,
          {
            effectiveDay: f.effectiveDay,
            priceMicros: f.priceMicros,
            stops: f.stops,
            setAt,
          },
          now,
        )
      : null;
  const rateId = await ctx.db.insert('ledgerRates', {
    meter: f.meter,
    kind: f.kind,
    effectiveDay: f.effectiveDay,
    ...(f.priceMicros !== null ? { priceMicros: f.priceMicros } : {}),
    ...(f.limitBase !== null ? { limitBase: f.limitBase } : {}),
    ...(f.period !== null ? { period: f.period } : {}),
    stops: f.stops,
    ...(f.note !== null ? { note: f.note } : {}),
    setBy: actor._id,
    setAt,
  });
  const label = providerLabelOfMeter(f.meter);
  const day = isoDay(f.effectiveDay);
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'set_rate',
    targetType: 'ledgerRate',
    targetId: rateId,
    reason:
      f.kind === 'price'
        ? composed`Set ${label}’s price from ${day}`
        : composed`Set ${label}’s free-tier limit from ${day}`,
    metadata: {
      meter: f.meter,
      kind: f.kind,
      effectiveDay: f.effectiveDay,
      version: { ...f, id: rateId },
      before: before === null ? null : versionRecord(before),
      repriced: preview === null ? null : repricedOf(preview),
    },
    createdAt: now,
  });
  return {
    actionId,
    rateId,
    repriced:
      preview === null
        ? null
        : { days: preview.days, beforeCents: preview.beforeCents, afterCents: preview.afterCents },
  };
}

/**
 * Withdraw a version — the undo of the write that added it (no press of its own). The version before
 * it is in force again, and the days it repriced price as they did: its audit row records them, the
 * set's preview run the other way.
 */
export async function withdrawRateImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { rateId }: { rateId: Id<'ledgerRates'> },
): Promise<{ actionId: Id<'moderationActions'> }> {
  const now = Date.now();
  const doc = await ctx.db.get(rateId);
  if (doc === null) throw new ConvexError(LEDGER_RATE_GONE);
  if (doc.withdrawnAt !== undefined) throw new ConvexError(LEDGER_RATE_ALREADY_WITHDRAWN);
  let repriced: ReturnType<typeof repricedOf> | null = null;
  if (doc.kind === 'price') {
    const others = (await versionDocs(ctx, doc.meter, doc.kind)).filter(
      (d) => d.withdrawnAt === undefined && d._id !== rateId,
    );
    const p = await previewOf(
      ctx,
      doc.meter,
      others,
      {
        effectiveDay: doc.effectiveDay,
        priceMicros: doc.priceMicros ?? null,
        stops: doc.stops,
        setAt: doc.setAt,
      },
      now,
    );
    // The preview prices the version going in; a withdrawal is the same days the other way round.
    repriced = { ...repricedOf(p), beforeCents: p.afterCents, afterCents: p.beforeCents };
  }
  await ctx.db.patch(rateId, { withdrawnBy: actor._id, withdrawnAt: now });
  const label = providerLabelOfMeter(doc.meter);
  const day = isoDay(doc.effectiveDay);
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'withdraw_rate',
    targetType: 'ledgerRate',
    targetId: rateId,
    reason:
      doc.kind === 'price'
        ? composed`Took back ${label}’s price from ${day}`
        : composed`Took back ${label}’s free-tier limit from ${day}`,
    metadata: {
      meter: doc.meter,
      kind: doc.kind,
      effectiveDay: doc.effectiveDay,
      version: versionRecord(doc),
      repriced,
    },
    createdAt: now,
  });
  return { actionId };
}

// ─── The undos ──────────────────────────────────────────────────────────────────────────────────

const invoiceIdOf = (row: Doc<'moderationActions'>) => row.targetId as Id<'ledgerInvoices'>;

/** A ledger undo: its inverse's own impl, on the row's target. Nothing here takes from a skater. */
function ledgerUndo(
  inverse: ModerationAction,
  run: UndoHandler['run'],
  blocked?: UndoHandler['blocked'],
): UndoHandler {
  return {
    undoTakesAway: () => UNDO_POLICY[inverse].takesAway(),
    ...(blocked ? { blocked } : {}),
    run,
  };
}

/** The fields a change replaced, as a form would send them back. */
function argsOfPrev(prev: LedgerInvoiceFields) {
  return {
    provider: prev.provider,
    ...(prev.otherName !== null ? { otherName: prev.otherName } : {}),
    ...(prev.otherUse !== null ? { otherUse: prev.otherUse } : {}),
    month: prev.month,
    monthsCovered: prev.monthsCovered,
    amountCents: prev.amountCents,
    ...(prev.number !== null ? { number: prev.number } : {}),
    ...(prev.note !== null ? { note: prev.note } : {}),
  };
}

export const LEDGER_UNDO_HANDLERS: Partial<Record<ModerationAction, UndoHandler>> = {
  add_invoice: ledgerUndo('delete_invoice', async ({ ctx, actor, row }) => {
    await deleteInvoiceImpl(ctx, actor, { invoiceId: invoiceIdOf(row) });
  }),
  change_invoice: ledgerUndo(
    'change_invoice',
    async ({ ctx, actor, row }) => {
      const prev = meta(row).prev as LedgerInvoiceFields | undefined;
      if (prev === undefined) throw new ConvexError(PREDATES);
      await changeInvoiceImpl(ctx, actor, { invoiceId: invoiceIdOf(row), ...argsOfPrev(prev) });
    },
    (row) => (meta(row).prev === undefined ? PREDATES : null),
  ),
  delete_invoice: ledgerUndo('restore_invoice', async ({ ctx, actor, row }) => {
    await restoreInvoiceImpl(ctx, actor, { invoiceId: invoiceIdOf(row) });
  }),
  restore_invoice: ledgerUndo('delete_invoice', async ({ ctx, actor, row }) => {
    await deleteInvoiceImpl(ctx, actor, { invoiceId: invoiceIdOf(row) });
  }),
  set_rate: ledgerUndo('withdraw_rate', async ({ ctx, actor, row }) => {
    await withdrawRateImpl(ctx, actor, { rateId: row.targetId as Id<'ledgerRates'> });
  }),
};
