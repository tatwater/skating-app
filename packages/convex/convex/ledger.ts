/**
 * **The Cost Ledger** (B01-8f, D219, D227, D360–D363): who may edit it, its invoices, its price and
 * free-tier limit versions, and the reads the ledger page, the Overview's cost block, the Machinery
 * lane's tail and Health's dollars will mount (8f-2).
 *
 * - **Who may edit** is a per-person grant on an admin's profile, given and taken on the People page by
 *   an admin who already holds it (`machinery.ledger`; the rules in `lib/grantHolders.ts`, D227).
 * - **Every write** gates on `machinery.ledger` and writes one audit row (`add_invoice`,
 *   `change_invoice`, `delete_invoice`, `restore_invoice`, `set_rate`, `withdraw_rate`,
 *   `note_rate`) naming its author to every admin (D227, amended 2026-11-29); undos in
 *   `lib/undoHandlersLedger.ts`. A refusal is one server sentence, shown as a toast.
 * - **Every read** gates on `machinery.read` (admin): dollars never reach a moderator. A read prices
 *   at the versions as they stand (core's `ledgerMoney`), so no dollar is ever stored and a backdated
 *   rate reprices every day since without rewriting anything (D227).
 * - **Bounds** (D358): a season's read is ≤ 500 invoices (`by_last_month` from the season's first
 *   month), ≤ 500 rate versions, and ≤ 60 `ledgerMonths` rows (12 months × 5 meters); a history ≤ 500
 *   audit rows of its target type. No read touches `externalApiCalls`' day rows.
 *
 * **The record (B01-8f-1, S11).** Each write's rules live in its `…Impl` (`lib/ledgerWrites.ts`,
 * re-exported here), which the press and its undo both run, so an undo writes the row a press would.
 * A delete is soft; a rate is never rewritten — an undo withdraws its version. A price's reprice
 * (`setRate`'s receipt and audit row, a withdrawal's row, the `repricePreview` read) is one
 * computation, `previewOf`, run in the write's own transaction, so the three can't disagree.
 */

import {
  addLedgerMonths,
  currentSeason,
  estimateMonth,
  LEDGER_LIMIT_PERIODS,
  LEDGER_MAX_MONTHS_COVERED,
  LEDGER_METER_KEYS,
  LEDGER_PROVIDER_KEYS,
  LEDGER_PROVIDERS,
  LEDGER_RATE_KINDS,
  LEDGER_USES,
  type LedgerCell,
  type LedgerInvoiceInput,
  type LedgerLimitPeriod,
  type LedgerMeterKey,
  type LedgerMeterMonth,
  type LedgerMonth,
  type LedgerProviderCount,
  type LedgerProviderKey,
  type LedgerRateKind,
  type LedgerRepricePreview,
  type LedgerTotals,
  type LedgerUse,
  ledgerColumnOf,
  ledgerDayOf,
  ledgerMonthOf,
  ledgerMonthStartMs,
  ledgerMonthsOfSeason,
  ledgerTotals,
  ledgerUseOf,
  limitInForce,
  normalizeUsername,
  priceInForce,
  reconcileLedger,
  resolveSeason,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, mutation, type QueryCtx, query } from './_generated/server';
import { requireCapability } from './lib/auth';
import { photoOf } from './lib/authorView';
import {
  giveGrantImpl,
  holds,
  LEDGER_RECORD_ACTIONS,
  seedHolder,
  takeGrantImpl,
  withoutHiddenGrantRows,
} from './lib/grantHolders';
import {
  addInvoiceImpl,
  changeInvoiceImpl,
  DAY_MS,
  deleteInvoiceImpl,
  LEDGER_HISTORY_READ_CAP,
  LEDGER_INVOICE_READ_CAP,
  LEDGER_RATE_READ_CAP,
  LEDGER_SEASON_MONTH_ROWS,
  LEDGER_SEED_MAX,
  LEDGER_SEED_TOO_MANY,
  limitVersionOf,
  meterMonthOf,
  newestSetAt,
  noteRateImpl,
  previewOf,
  priceVersionOf,
  rateFieldsOf,
  setRateImpl,
  versionDocs,
} from './lib/ledgerWrites';
import { undoStates } from './lib/undo';
import { literals } from './lib/validators';
import { personWriteResult } from './moderation';

// The record's writers, their sentences and bounds live in `lib/ledgerWrites` (the undo engine's
// handlers run them, and this file reads the engine); re-exported so the page slice
// imports from here alone.
export {
  addInvoiceImpl,
  changeInvoiceImpl,
  deleteInvoiceImpl,
  invoiceFieldsOf,
  LEDGER_AMOUNT_INVALID,
  LEDGER_DAY_INVALID,
  LEDGER_DAY_TOO_FAR,
  LEDGER_EARLIEST_MONTH,
  LEDGER_HISTORY_READ_CAP,
  LEDGER_INVOICE_ALREADY_DELETED,
  LEDGER_INVOICE_DELETED,
  LEDGER_INVOICE_GONE,
  LEDGER_INVOICE_NOT_DELETED,
  LEDGER_INVOICE_READ_CAP,
  LEDGER_LIMIT_INVALID,
  LEDGER_LIMIT_NEEDS_PERIOD,
  LEDGER_MONTH_AHEAD,
  LEDGER_MONTH_INVALID,
  LEDGER_MONTH_TOO_OLD,
  LEDGER_MONTHS_COVERED_INVALID,
  LEDGER_NOTE_TOO_LONG,
  LEDGER_NOTHING_CHANGED,
  LEDGER_NUMBER_TOO_LONG,
  LEDGER_OTHER_NAME_TOO_LONG,
  LEDGER_OTHER_NEEDS_NAME,
  LEDGER_OTHER_NEEDS_USE,
  LEDGER_PRICE_INVALID,
  LEDGER_RATE_ALREADY_WITHDRAWN,
  LEDGER_RATE_GONE,
  LEDGER_RATE_MAX_AHEAD_DAYS,
  LEDGER_RATE_READ_CAP,
  LEDGER_RATE_WITHDRAWN_NOTE,
  LEDGER_REPRICE_ROW_CAP,
  LEDGER_REPRICE_TOO_FAR,
  LEDGER_SEASON_MONTH_ROWS,
  LEDGER_SEED_MAX,
  LEDGER_SEED_TOO_MANY,
  LEDGER_TOO_MANY_VERSIONS,
  type LedgerInvoiceArgs,
  type LedgerInvoiceFields,
  type LedgerRateArgs,
  type LedgerRateFields,
  noteRateImpl,
  rateFieldsOf,
  restoreInvoiceImpl,
  setRateImpl,
  withdrawRateImpl,
} from './lib/ledgerWrites';

/** Give an admin ledger editing. The caller must hold it; giving asks no reason (D226). */
export const grantEditor = mutation({
  args: { userId: v.id('profiles'), reason: v.optional(v.string()) },
  handler: async (ctx, { userId, reason }) => {
    const actor = await requireCapability(ctx, 'machinery.ledger');
    const out = await giveGrantImpl(ctx, 'canEditLedger', actor, {
      userId,
      ...(reason ? { reason } : {}),
    });
    return personWriteResult(ctx, actor._id, out.userId, out.actionId);
  },
});

/**
 * Take ledger editing from an admin — yourself included, once another admin holds it. Refused for
 * the last editor, so the ledger always has one. Taking away asks a reason (D226).
 */
export const revokeEditor = mutation({
  args: { userId: v.id('profiles'), reason: v.string() },
  handler: async (ctx, { userId, reason }) => {
    const actor = await requireCapability(ctx, 'machinery.ledger');
    const out = await takeGrantImpl(ctx, 'canEditLedger', actor, { userId, reason });
    return personWriteResult(ctx, actor._id, out.userId, out.actionId);
  },
});

/**
 * Seed the first ledger editor (D227: Teagan, from the start) — `@admin1` on dev at this branch's
 * first push there, and `@teagan` on prod after the founder's admin role is set by hand at first
 * init. Idempotent: an existing holder is left alone and no row is written. The audit row has no
 * actor: the system gave it.
 *
 * `pnpm --filter @skating/convex exec convex run ledger:seedEditor '{"username":"admin1"}'`
 * `pnpm --filter @skating/convex exec convex run --prod ledger:seedEditor '{"username":"teagan"}'`
 */
export const seedEditor = internalMutation({
  args: { username: v.string() },
  handler: async (ctx, { username }): Promise<{ seeded: boolean }> => {
    const profile = await ctx.db
      .query('profiles')
      .withIndex('by_username', (q) =>
        q.eq('username', normalizeUsername(username.replace(/^@/, ''))),
      )
      .unique();
    if (!profile) throw new ConvexError(`No profile has the handle ${username}`);
    return await seedHolder(ctx, 'canEditLedger', {
      profile,
      reason: 'The first ledger editor, seeded',
      onlyHolder: false,
    });
  },
});

// ─── The record's views (final; the page slice derives its types from these) ───────────────────

/** Who wrote a ledger row, named to every admin who reads the ledger (D227, amended). */
export interface LedgerPerson {
  id: Id<'profiles'>;
  /** The person's display name, else their handle. */
  name: string;
  profileImageUrl?: string;
}

export interface LedgerInvoiceView {
  id: Id<'ledgerInvoices'>;
  provider: LedgerProviderKey;
  /** `ledgerColumnOf(provider, otherName, otherUse)`. */
  column: string;
  /** The provider's label, or an Other bill's own name. */
  label: string;
  otherName: string | null;
  use: LedgerUse;
  month: LedgerMonth;
  monthsCovered: number;
  lastMonth: LedgerMonth;
  amountCents: number;
  number: string | null;
  note: string | null;
  createdBy: LedgerPerson;
  createdAt: number;
  updatedBy: LedgerPerson;
  updatedAt: number;
}

/** A price or limit version as it stands (withdrawn versions are history only). */
export interface LedgerRateView {
  id: Id<'ledgerRates'>;
  meter: LedgerMeterKey;
  kind: LedgerRateKind;
  effectiveDay: number;
  priceMicros: number | null;
  limitBase: number | null;
  period: LedgerLimitPeriod | null;
  stops: boolean;
  note: string | null;
  setBy: LedgerPerson;
  setAt: number;
}

/** One meter's free tier for a month: its use against the limit in force (none where untyped). */
export interface LedgerFreeTierView {
  meter: LedgerMeterKey;
  month: LedgerMonth;
  /** The month's total (a level's newest reading) and its busiest day, in base units. */
  total: number;
  peak: number;
  peakDay: number | null;
  /** The provider's own count, newest read in the month (Resend's, for its billing period). */
  providerCount: LedgerProviderCount | null;
  /** The limit in force on the month's last metered day, or `null` (draw none: ruling 6). */
  limit: { limitBase: number; period: LedgerLimitPeriod } | null;
}

/** `ledger.season`: everything the ledger page draws for one season. */
export interface LedgerSeasonView {
  season: number;
  /** The season's twelve months, July first. */
  months: LedgerMonth[];
  /** The months up to and including the current one (the rest are drawn as to come). */
  monthsSoFar: LedgerMonth[];
  /** Every provider-month with anything invoiced or estimated, reconciled (ruling 1). */
  cells: LedgerCell[];
  totals: LedgerTotals;
  /** Live invoices covering any month of the season, newest first. */
  invoices: LedgerInvoiceView[];
  /** The meters' months in the season (only meters with a row). */
  meterMonths: LedgerMeterMonth[];
  freeTiers: LedgerFreeTierView[];
  /**
   * When the rollup last changed one of the season's month rows, or `null` before the first. The
   * rollup patches a row only when its days changed, so a quiet season keeps an older time here even
   * though every tick re-checked it: the page's *Updated* reads it as "changed", never "checked".
   */
  computedAt: number | null;
  /**
   * More than 500 invoices (deleted ones included) end in or after the season's first month, so some
   * were left out and every total here may be short: the page says so rather than show it as whole.
   */
  invoicesTruncated: boolean;
}

/** A free-tier limit in force (a typed limit version's number and period, ruling 6). */
export interface LedgerLimitInForce {
  meter: LedgerMeterKey;
  /** In the meter's base units (Open-Meteo's tenths, R2's bytes) over `period`. */
  limitBase: number;
  period: LedgerLimitPeriod;
}

/** A meter's current month as the rollup last wrote it (≤ 6 h behind the meter; base units). */
export interface LedgerMeterSoFar {
  meter: LedgerMeterKey;
  month: LedgerMonth;
  /** A `sum` meter's month so far; a `level` meter's newest reading. */
  total: number;
  peak: number;
  peakDay: number | null;
}

/** `ledger.totals`: the small read the lane's tail, the Overview's cost block and Health share. */
export interface LedgerTotalsView {
  season: number;
  /** `null` when nothing is invoiced or priced this season (the page says *Nothing recorded yet*). */
  totals: LedgerTotals | null;
  /** This month's cells, for Health's dollars and the Overview's *this month*. */
  thisMonth: LedgerCell[];
  /**
   * The limit in force today for each meter the founder has typed one for, in the meters' order;
   * a meter with none is absent (draw none: ruling 6). Every page that draws a limit — Weather,
   * Health, the Overview's cost block — reads it from here (B01-8f-2), never a constant. Read from
   * the versions `loadSeason` already holds: no document more. "Today" is the read's own run: a
   * version scheduled for a later day shows from the read's next re-run (a write, or the rollup's
   * patch of the month, ≤ 6 h after midnight).
   */
  limits: LedgerLimitInForce[];
  /**
   * This month's meter totals (only meters with a month row; empty when `season` isn't the current
   * one), so a monthly or stored limit can be drawn against its use without the season read.
   */
  metersThisMonth: LedgerMeterSoFar[];
  computedAt: number | null;
  /** As `LedgerSeasonView.invoicesTruncated`: the totals may be short, and the page says so. */
  invoicesTruncated: boolean;
}

/** `ledger.rates`: every price and limit version in force or scheduled, by meter. */
export interface LedgerRatesView {
  prices: LedgerRateView[];
  limits: LedgerRateView[];
}

/** One line of a ledger history (an invoice's, a rate's, or every invoice's or rate's). */
export interface LedgerHistoryLine {
  actionId: Id<'moderationActions'>;
  action:
    | 'add_invoice'
    | 'change_invoice'
    | 'delete_invoice'
    | 'restore_invoice'
    | 'set_rate'
    | 'withdraw_rate'
    | 'note_rate';
  at: number;
  /** `null` only for a row the system wrote (the seed). */
  actor: LedgerPerson | null;
  /** The invoice or rate version it touched. */
  targetId: string;
  /** The row's own metadata: the fields before and after, the days repriced and cents before/after. */
  metadata: Record<string, unknown>;
  /** Whether an undo of it is still offered (the engine's rule). */
  undoable: boolean;
}

export interface LedgerHistoryView {
  lines: LedgerHistoryLine[];
  /**
   * More than the bound held, so the oldest lines were left out. A meter's own history is filtered
   * from its type's newest 500 rows, so it can hold fewer than 500 lines and still be cut (Ma132).
   */
  truncated: boolean;
}

/** What an invoice write returns: the audit row (for the undo toast) and the invoice. */
export interface LedgerInvoiceReceipt {
  actionId: Id<'moderationActions'>;
  invoiceId: Id<'ledgerInvoices'>;
}

/** What a note change returns: the audit row (for the undo toast) and the version. */
export interface LedgerRateNoteReceipt {
  actionId: Id<'moderationActions'>;
  rateId: Id<'ledgerRates'>;
}

/** What a rate write returns, with what it repriced (a price version only). */
export interface LedgerRateReceipt {
  actionId: Id<'moderationActions'>;
  rateId: Id<'ledgerRates'>;
  repriced: { days: number; beforeCents: number; afterCents: number } | null;
}

const invoiceFields = {
  provider: literals(LEDGER_PROVIDER_KEYS),
  otherName: v.optional(v.string()),
  otherUse: v.optional(literals(LEDGER_USES)),
  month: v.string(),
  monthsCovered: v.optional(v.number()),
  amountCents: v.number(),
  number: v.optional(v.string()),
  note: v.optional(v.string()),
};

const rateFields = {
  meter: literals(LEDGER_METER_KEYS),
  kind: literals(LEDGER_RATE_KINDS),
  effectiveDay: v.number(),
  priceMicros: v.optional(v.number()),
  limitBase: v.optional(v.number()),
  period: v.optional(literals(LEDGER_LIMIT_PERIODS)),
  stops: v.optional(v.boolean()),
  note: v.optional(v.string()),
};

// ─── Writes ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Add an invoice: a provider, the first month it covers (not after this month), how many months it
 * covers (default 1, at most 36), and integer cents, accepted as typed (ruling 3). Undo: delete.
 */
export const addInvoice = mutation({
  args: invoiceFields,
  handler: async (ctx, args): Promise<LedgerInvoiceReceipt> => {
    const actor = await requireCapability(ctx, 'machinery.ledger');
    return addInvoiceImpl(ctx, actor, args);
  },
});

/** Replace a live invoice's fields; the audit row keeps the ones replaced (`prev`). Undo: put back. */
export const changeInvoice = mutation({
  args: { invoiceId: v.id('ledgerInvoices'), ...invoiceFields },
  handler: async (ctx, args): Promise<LedgerInvoiceReceipt> => {
    const actor = await requireCapability(ctx, 'machinery.ledger');
    return changeInvoiceImpl(ctx, actor, args);
  },
});

/** Delete a live invoice (soft: kept for its undo and history). Undo: restore. */
export const deleteInvoice = mutation({
  args: { invoiceId: v.id('ledgerInvoices') },
  handler: async (ctx, args): Promise<LedgerInvoiceReceipt> => {
    const actor = await requireCapability(ctx, 'machinery.ledger');
    return deleteInvoiceImpl(ctx, actor, args);
  },
});

/**
 * Set a meter's price (integer micro-dollars per unit) or free-tier limit (integer base units over
 * its period) from an effective UTC day — a new version, never an overwrite (D227, D362). A backdated
 * price reprices every metered day since: the audit row records the days and the cents before and
 * after, and the receipt says so (`repriced`, for every price; `null` for a limit). Undo: withdraw.
 */
export const setRate = mutation({
  args: rateFields,
  handler: async (ctx, args): Promise<LedgerRateReceipt> => {
    const actor = await requireCapability(ctx, 'machinery.ledger');
    return setRateImpl(ctx, actor, args);
  },
});

/**
 * Change only a live version's note, in place (Ma139): its number, period, stop and day stand, no
 * version is added and nothing reprices. An empty note clears it. Undo: the note it replaced.
 */
export const setRateNote = mutation({
  args: { rateId: v.id('ledgerRates'), note: v.optional(v.string()) },
  handler: async (ctx, args): Promise<LedgerRateNoteReceipt> => {
    const actor = await requireCapability(ctx, 'machinery.ledger');
    return noteRateImpl(ctx, actor, args);
  },
});

/**
 * Seed price and limit versions the founder has typed, as his own writes (one `set_rate` each,
 * `setBy` him, through `setRate`'s own path and refusals). Nothing ships with a number in code (D219):
 * every number is an argument, and nothing runs this by default.
 *
 * `pnpm --filter @skating/convex exec convex run ledger:seedRates '{"username":"admin1","rates":[…]}'`
 */
export const seedRates = internalMutation({
  args: { username: v.string(), rates: v.array(v.object(rateFields)) },
  handler: async (ctx, { username, rates }): Promise<{ seeded: number }> => {
    if (rates.length > LEDGER_SEED_MAX) throw new ConvexError(LEDGER_SEED_TOO_MANY);
    const profile = await ctx.db
      .query('profiles')
      .withIndex('by_username', (q) =>
        q.eq('username', normalizeUsername(username.replace(/^@/, ''))),
      )
      .unique();
    if (!profile) throw new ConvexError(`No profile has the handle ${username}`);
    if (!holds(profile, 'canEditLedger')) {
      throw new ConvexError(`${username} can’t edit the ledger; give them ledger editing first`);
    }
    for (const rate of rates) await setRateImpl(ctx, profile, rate);
    return { seeded: rates.length };
  },
});

// ─── Reads ──────────────────────────────────────────────────────────────────────────────────────

/** Who wrote each id, read once each (a handful of admins). */
async function peopleOf(
  ctx: QueryCtx,
  ids: Iterable<Id<'profiles'>>,
): Promise<Map<Id<'profiles'>, LedgerPerson>> {
  const unique = [...new Set(ids)];
  const docs = await Promise.all(unique.map((id) => ctx.db.get(id)));
  return new Map(
    unique.map((id, i) => {
      const p = docs[i];
      const name = p?.displayName?.trim() || p?.username || 'Someone';
      return [id, { id, name, ...(p ? photoOf(p) : {}) }];
    }),
  );
}

const invoiceInputOf = (doc: Doc<'ledgerInvoices'>): LedgerInvoiceInput => ({
  id: doc._id,
  provider: doc.provider,
  otherName: doc.otherName ?? null,
  otherUse: doc.otherUse ?? null,
  month: doc.month,
  monthsCovered: doc.monthsCovered,
  amountCents: doc.amountCents,
});

/** Live versions grouped by meter, each meter's in one list (the math picks the one in force). */
function byMeter<V>(
  docs: readonly Doc<'ledgerRates'>[],
  kind: LedgerRateKind,
  as: (doc: Doc<'ledgerRates'>) => V,
): Record<LedgerMeterKey, V[]> {
  const out = Object.fromEntries(LEDGER_METER_KEYS.map((m) => [m, [] as V[]])) as Record<
    LedgerMeterKey,
    V[]
  >;
  for (const d of docs) if (d.kind === kind) out[d.meter].push(as(d));
  return out;
}

/** UTC midnight of day `day` (1–31) of `month`. */
const dayMsOf = (month: LedgerMonth, day: number): number =>
  ledgerMonthStartMs(month) + (day - 1) * DAY_MS;

/**
 * Everything a season's reads share (D360): its live invoices covering any of its months
 * (`by_last_month` from its first month to 35 past its last, ≤ 500, a 501st read only to say the
 * season holds more — `invoicesTruncated`), every live rate version (≤ 500: the whole table),
 * and its `ledgerMonths` (one range, ≤ 60) — never a meter's day row — reconciled by core.
 */
async function loadSeason(ctx: QueryCtx, requested: number | undefined) {
  const now = Date.now();
  const season = resolveSeason(requested, currentSeason(now));
  const months = ledgerMonthsOfSeason(season);
  const first = months[0] as LedgerMonth;
  const last = months[months.length - 1] as LedgerMonth;
  const currentMonth = ledgerMonthOf(now);
  const [invoiceRows, rateRows, monthRows] = await Promise.all([
    ctx.db
      .query('ledgerInvoices')
      .withIndex('by_last_month', (q) =>
        q
          .gte('lastMonth', first)
          .lte('lastMonth', addLedgerMonths(last, LEDGER_MAX_MONTHS_COVERED - 1)),
      )
      .take(LEDGER_INVOICE_READ_CAP + 1),
    ctx.db.query('ledgerRates').take(LEDGER_RATE_READ_CAP),
    ctx.db
      .query('ledgerMonths')
      .withIndex('by_month_meter', (q) => q.gte('month', first).lte('month', last))
      .take(LEDGER_SEASON_MONTH_ROWS),
  ]);
  const invoicesTruncated = invoiceRows.length > LEDGER_INVOICE_READ_CAP;
  const invoices = invoiceRows
    .slice(0, LEDGER_INVOICE_READ_CAP)
    .filter((d) => d.deletedAt === undefined && d.month <= last);
  const rates = rateRows.filter((d) => d.withdrawnAt === undefined);
  const prices = byMeter(rates, 'price', priceVersionOf);
  const meterMonths = monthRows.map(meterMonthOf);
  const estimates = meterMonths.flatMap((mm) => {
    const e = estimateMonth(mm, prices[mm.meter]);
    return e === null ? [] : [e];
  });
  const cells = reconcileLedger({ months, invoices: invoices.map(invoiceInputOf), estimates });
  const computedAt = monthRows.length > 0 ? Math.max(...monthRows.map((r) => r.computedAt)) : null;
  return {
    season,
    months,
    monthsSoFar: months.filter((m) => m <= currentMonth),
    currentMonth,
    invoices,
    rates,
    meterMonths,
    cells,
    computedAt,
    invoicesTruncated,
  };
}

/**
 * Everything the ledger page draws for a season (default: the current one). Reads ≤ 500 invoices,
 * ≤ 500 versions and ≤ 60 month rows, plus each author's profile once; never a meter's day row.
 */
export const season = query({
  args: { season: v.optional(v.number()) },
  handler: async (ctx, args): Promise<LedgerSeasonView> => {
    await requireCapability(ctx, 'machinery.read');
    const s = await loadSeason(ctx, args.season);
    const people = await peopleOf(
      ctx,
      s.invoices.flatMap((d) => [d.createdBy, d.updatedBy]),
    );
    const person = (id: Id<'profiles'>) => people.get(id) as LedgerPerson;
    const invoices = [...s.invoices]
      .sort((a, b) =>
        a.month === b.month ? b.createdAt - a.createdAt : a.month < b.month ? 1 : -1,
      )
      .map(
        (d): LedgerInvoiceView => ({
          id: d._id,
          provider: d.provider,
          column: ledgerColumnOf(d.provider, d.otherName, d.otherUse),
          label:
            d.provider === 'other' ? (d.otherName ?? 'Other') : LEDGER_PROVIDERS[d.provider].label,
          otherName: d.otherName ?? null,
          use: ledgerUseOf(d.provider, d.otherUse),
          month: d.month,
          monthsCovered: d.monthsCovered,
          lastMonth: d.lastMonth,
          amountCents: d.amountCents,
          number: d.number ?? null,
          note: d.note ?? null,
          createdBy: person(d.createdBy),
          createdAt: d.createdAt,
          updatedBy: person(d.updatedBy),
          updatedAt: d.updatedAt,
        }),
      );
    const limits = byMeter(s.rates, 'limit', limitVersionOf);
    const freeTiers = s.meterMonths.map((mm): LedgerFreeTierView => {
      const lastDay = mm.days[mm.days.length - 1];
      const inForce =
        lastDay === undefined
          ? null
          : limitInForce(limits[mm.meter], dayMsOf(mm.month, lastDay.day));
      return {
        meter: mm.meter,
        month: mm.month,
        total: mm.total,
        peak: mm.peak,
        peakDay: mm.peakDay,
        providerCount: mm.providerCount ?? null,
        limit:
          inForce !== null && inForce.limitBase !== null && inForce.period !== null
            ? { limitBase: inForce.limitBase, period: inForce.period }
            : null,
      };
    });
    return {
      season: s.season,
      months: s.months,
      monthsSoFar: s.monthsSoFar,
      cells: s.cells,
      totals: ledgerTotals(s.cells, s.months),
      invoices,
      meterMonths: s.meterMonths,
      freeTiers,
      computedAt: s.computedAt,
      invoicesTruncated: s.invoicesTruncated,
    };
  },
});

/**
 * The small totals read (the lane's tail, the Overview's cost block, Health's dollars, and every
 * drawn limit — B01-8f-2): the same reads as `season` without the authors, `null` totals when
 * nothing is invoiced or priced; today's limits and this month's meter totals from the rows already
 * read.
 */
export const totals = query({
  args: { season: v.optional(v.number()) },
  handler: async (ctx, args): Promise<LedgerTotalsView> => {
    await requireCapability(ctx, 'machinery.read');
    const s = await loadSeason(ctx, args.season);
    const today = ledgerDayOf(Date.now());
    const limitVersions = byMeter(s.rates, 'limit', limitVersionOf);
    const limits = LEDGER_METER_KEYS.flatMap((meter): LedgerLimitInForce[] => {
      const v = limitInForce(limitVersions[meter], today);
      return v === null || v.limitBase === null || v.period === null
        ? []
        : [{ meter, limitBase: v.limitBase, period: v.period }];
    });
    return {
      season: s.season,
      totals: s.cells.length === 0 ? null : ledgerTotals(s.cells, s.months),
      thisMonth: s.cells.filter((c) => c.month === s.currentMonth),
      limits,
      metersThisMonth: s.meterMonths
        .filter((mm) => mm.month === s.currentMonth)
        .map(({ meter, month, total, peak, peakDay }) => ({ meter, month, total, peak, peakDay })),
      computedAt: s.computedAt,
      invoicesTruncated: s.invoicesTruncated,
    };
  },
});

/**
 * Every price and limit version in force today or scheduled after it, by meter (in the list's order)
 * then start. A version in force that stops is none (nothing drawn). ≤ 500 versions read.
 */
export const rates = query({
  args: {},
  handler: async (ctx): Promise<LedgerRatesView> => {
    await requireCapability(ctx, 'machinery.read');
    const today = ledgerDayOf(Date.now());
    const live = (await ctx.db.query('ledgerRates').take(LEDGER_RATE_READ_CAP)).filter(
      (d) => d.withdrawnAt === undefined,
    );
    const shown = (kind: LedgerRateKind): Doc<'ledgerRates'>[] =>
      LEDGER_METER_KEYS.flatMap((meter) => {
        const versions = live.filter((d) => d.meter === meter && d.kind === kind);
        const inForceId =
          kind === 'price'
            ? priceInForce(versions.map(priceVersionOf), today)?.id
            : limitInForce(versions.map(limitVersionOf), today)?.id;
        return versions
          .filter((d) => d._id === inForceId || d.effectiveDay > today)
          .sort((a, b) => a.effectiveDay - b.effectiveDay || a.setAt - b.setAt);
      });
    const prices = shown('price');
    const limits = shown('limit');
    const people = await peopleOf(
      ctx,
      [...prices, ...limits].map((d) => d.setBy),
    );
    const view = (d: Doc<'ledgerRates'>): LedgerRateView => ({
      id: d._id,
      meter: d.meter,
      kind: d.kind,
      effectiveDay: d.effectiveDay,
      priceMicros: d.priceMicros ?? null,
      limitBase: d.limitBase ?? null,
      period: d.period ?? null,
      stops: d.stops,
      note: d.note ?? null,
      setBy: people.get(d.setBy) as LedgerPerson,
      setAt: d.setAt,
    });
    return { prices: prices.map(view), limits: limits.map(view) };
  },
});

/**
 * A ledger history: one invoice's (`by_target` on it), or one meter's price or limit, or every
 * invoice's or rate's lines (`by_target_type_time`, newest first, a meter's filtered from them) —
 * ≤ 500 audit rows, the newest; `truncated` says older ones were left out. A meter's history shares
 * that read with every meter's rows of its kind (the rates type can pass 500 rows within its own
 * bound: 500 versions and their withdrawals), so it can be cut short below 500 lines (Ma132). Each
 * line names its author to every admin (D227, amended) and says whether its undo is offered
 * (the engine's rule: no read past the row's own undo and its target's newest row). The rows pass
 * `withoutHiddenGrantRows` as every history does, so a viewer without `machinery.read` would get none
 * (the gate refuses one first).
 */
export const history = query({
  args: {
    target: v.union(
      v.object({ kind: v.literal('invoice'), invoiceId: v.id('ledgerInvoices') }),
      v.object({
        kind: v.literal('rate'),
        meter: literals(LEDGER_METER_KEYS),
        rateKind: literals(LEDGER_RATE_KINDS),
      }),
      v.object({ kind: v.literal('invoices') }),
      v.object({ kind: v.literal('rates') }),
    ),
  },
  handler: async (ctx, { target }): Promise<LedgerHistoryView> => {
    const viewer = await requireCapability(ctx, 'machinery.read');
    const targetType =
      target.kind === 'invoice' || target.kind === 'invoices' ? 'ledgerInvoice' : 'ledgerRate';
    const raw =
      target.kind === 'invoice'
        ? await ctx.db
            .query('moderationActions')
            .withIndex('by_target', (q) =>
              q.eq('targetType', targetType).eq('targetId', target.invoiceId),
            )
            .order('desc')
            .take(LEDGER_HISTORY_READ_CAP + 1)
        : await ctx.db
            .query('moderationActions')
            .withIndex('by_target_type_time', (q) => q.eq('targetType', targetType))
            .order('desc')
            .take(LEDGER_HISTORY_READ_CAP + 1);
    const truncated = raw.length > LEDGER_HISTORY_READ_CAP;
    const kept = raw.slice(0, LEDGER_HISTORY_READ_CAP).filter((r) => {
      if (!LEDGER_RECORD_ACTIONS.has(r.action)) return false;
      if (target.kind !== 'rate') return true;
      const m = (r.metadata ?? {}) as { meter?: unknown; kind?: unknown };
      return m.meter === target.meter && m.kind === target.rateKind;
    });
    const rows = withoutHiddenGrantRows(viewer, kept).sort((a, b) => b.createdAt - a.createdAt);
    const [states, people] = await Promise.all([
      undoStates(ctx, viewer, rows, target.kind === 'invoice' ? 'one' : 'list'),
      peopleOf(
        ctx,
        rows.flatMap((r) => (r.actorId !== undefined ? [r.actorId] : [])),
      ),
    ]);
    return {
      lines: rows.map((r, i) => ({
        actionId: r._id,
        action: r.action as LedgerHistoryLine['action'],
        at: r.createdAt,
        actor: r.actorId === undefined ? null : (people.get(r.actorId) as LedgerPerson),
        targetId: r.targetId,
        metadata: (r.metadata ?? {}) as Record<string, unknown>,
        undoable: states[i]?.state === 'available',
      })),
      truncated,
    };
  },
});

/**
 * What a draft price version would reprice, before it is saved (Change rate's preview): the meter's
 * live versions (≤ 500) and its months in the span (one range, ≤ 600 rows) through core's
 * `repricePreview` — the same path `setRate` records. Refused with `setRate`'s own sentences for a
 * draft whose fields it would refuse (`rateFieldsOf`, and a span too long to reprice). The full
 * table (`LEDGER_TOO_MANY_VERSIONS`) is not checked here — that needs the whole table's read — so at
 * 500 versions the preview still answers and the save is refused.
 */
export const repricePreview = query({
  args: {
    meter: literals(LEDGER_METER_KEYS),
    effectiveDay: v.number(),
    priceMicros: v.optional(v.number()),
    stops: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<LedgerRepricePreview> => {
    await requireCapability(ctx, 'machinery.read');
    const now = Date.now();
    const f = rateFieldsOf({ ...args, kind: 'price' }, now);
    const live = (await versionDocs(ctx, f.meter, 'price')).filter(
      (d) => d.withdrawnAt === undefined,
    );
    return previewOf(
      ctx,
      f.meter,
      live,
      {
        effectiveDay: f.effectiveDay,
        priceMicros: f.priceMicros,
        stops: f.stops,
        setAt: newestSetAt(live, now),
      },
      now,
    );
  },
});
