/**
 * **The Cost Ledger** (B01-8f, D219, D227, D360–D363): who may edit it, its invoices, its price and
 * free-tier limit versions, and the reads the ledger page, the Overview's cost block, the Machinery
 * lane's tail and Health's dollars will mount (8f-2).
 *
 * - **Who may edit** is a per-person grant on an admin's profile, given and taken on the People page by
 *   an admin who already holds it (`machinery.ledger`; the rules in `lib/ledgerEditors.ts`, D227).
 * - **Every write** gates on `machinery.ledger` and writes one audit row (`add_invoice`,
 *   `change_invoice`, `delete_invoice`, `restore_invoice`, `set_rate`, `withdraw_rate`) naming its
 *   author to every admin (D227, amended 2026-11-29); undos in `lib/undoHandlersLedger.ts`. A refusal
 *   is one server sentence, shown as a toast.
 * - **Every read** gates on `machinery.read` (admin): dollars never reach a moderator. A read prices
 *   at the versions as they stand (core's `ledgerMoney`), so no dollar is ever stored and a backdated
 *   rate reprices every day since without rewriting anything (D227).
 * - **Bounds** (D358): a season's read is ≤ 500 invoices (`by_last_month` from the season's first
 *   month), ≤ 500 rate versions, and ≤ 60 `ledgerMonths` rows (12 months × 5 meters); a history ≤ 500
 *   audit rows of its target type. No read touches `externalApiCalls`' day rows.
 *
 * **Seams (B01-8f-1, X9).** The grant's three writes are real. Everything below them is PLACEHOLDER:
 * gates real, reads answer an empty ledger, writes refuse with {@link LEDGER_NOT_BUILT}; every
 * signature and view is final for the builders and the page slice.
 */

import {
  LEDGER_LIMIT_PERIODS,
  LEDGER_METER_KEYS,
  LEDGER_PROVIDER_KEYS,
  LEDGER_RATE_KINDS,
  LEDGER_USES,
  type LedgerCell,
  type LedgerLimitPeriod,
  type LedgerMeterKey,
  type LedgerMeterMonth,
  type LedgerMonth,
  type LedgerProviderKey,
  type LedgerRateKind,
  type LedgerRepricePreview,
  type LedgerTotals,
  type LedgerUse,
  normalizeUsername,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { internalMutation, mutation, query } from './_generated/server';
import { requireCapability } from './lib/auth';
import { grantLedgerEditorImpl, revokeLedgerEditorImpl } from './lib/ledgerEditors';
import { literals } from './lib/validators';
import { personWriteResult } from './moderation';

/** Give an admin ledger editing. The caller must hold it; giving asks no reason (D226). */
export const grantEditor = mutation({
  args: { userId: v.id('profiles'), reason: v.optional(v.string()) },
  handler: async (ctx, { userId, reason }) => {
    const actor = await requireCapability(ctx, 'machinery.ledger');
    const out = await grantLedgerEditorImpl(ctx, actor, { userId, ...(reason ? { reason } : {}) });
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
    const out = await revokeLedgerEditorImpl(ctx, actor, { userId, reason });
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
    if (profile.role !== 'admin') {
      throw new ConvexError(`${username} is not an admin; make them one first`);
    }
    if (profile.canEditLedger === true) return { seeded: false };
    await grantLedgerEditorImpl(ctx, null, {
      userId: profile._id,
      reason: 'The first ledger editor, seeded',
      seeded: true,
    });
    return { seeded: true };
  },
});

// ─── The record's views (final; the page slice derives its types from these) ───────────────────

/** Refused by every ledger write until the server builder lands it. */
export const LEDGER_NOT_BUILT = "The cost ledger can't be edited yet.";

/** Who wrote a ledger row, named to every admin who reads the ledger (D227, amended). */
export interface LedgerPerson {
  id: Id<'profiles'>;
  /** The person's display name, else their handle. */
  name: string;
}

export interface LedgerInvoiceView {
  id: Id<'ledgerInvoices'>;
  provider: LedgerProviderKey;
  /** `ledgerColumnOf(provider, otherName)`. */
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
  /** The newest rollup's time, or `null` before the first (the page's *Updated*). */
  computedAt: number | null;
}

/** `ledger.totals`: the small read the lane's tail, the Overview's cost block and Health share. */
export interface LedgerTotalsView {
  season: number;
  /** `null` when nothing is invoiced or priced this season (the page says *Nothing recorded yet*). */
  totals: LedgerTotals | null;
  /** This month's cells, for Health's dollars and the Overview's *this month*. */
  thisMonth: LedgerCell[];
  computedAt: number | null;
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
    | 'withdraw_rate';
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
  /** More than the bound held; the oldest were left out. */
  truncated: boolean;
}

/** What an invoice write returns: the audit row (for the undo toast) and the invoice. */
export interface LedgerInvoiceReceipt {
  actionId: Id<'moderationActions'>;
  invoiceId: Id<'ledgerInvoices'>;
}

/** What a rate write returns, with what it repriced (a price version only). */
export interface LedgerRateReceipt {
  actionId: Id<'moderationActions'>;
  rateId: Id<'ledgerRates'>;
  repriced: { days: number; beforeCents: number; afterCents: number } | null;
}

/** The bounds every read holds (D358). */
export const LEDGER_INVOICE_READ_CAP = 500;
export const LEDGER_RATE_READ_CAP = 500;
export const LEDGER_HISTORY_READ_CAP = 500;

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

const emptyTotals = (months: LedgerMonth[]): LedgerTotals => ({
  countedCents: 0,
  invoicedCents: 0,
  estimatedCents: 0,
  byUse: { running: 0, tooling: 0 },
  byGroup: { hosting: 0, ai: 0, compute: 0, tooling: 0 },
  byMonth: months.map((month) => ({ month, cents: 0 })),
  byColumn: [],
});

// ─── Writes (PLACEHOLDER: gated, refused) ───────────────────────────────────────────────────────

/**
 * Add an invoice: a provider, the first month it covers (not after this month), how many months it
 * covers (default 1, at most 36), and integer cents, accepted as typed (ruling 3). Undo: delete.
 */
export const addInvoice = mutation({
  args: invoiceFields,
  handler: async (ctx): Promise<LedgerInvoiceReceipt> => {
    await requireCapability(ctx, 'machinery.ledger');
    throw new ConvexError(LEDGER_NOT_BUILT);
  },
});

/** Replace a live invoice's fields; the audit row keeps the ones replaced (`prev`). Undo: put back. */
export const changeInvoice = mutation({
  args: { invoiceId: v.id('ledgerInvoices'), ...invoiceFields },
  handler: async (ctx): Promise<LedgerInvoiceReceipt> => {
    await requireCapability(ctx, 'machinery.ledger');
    throw new ConvexError(LEDGER_NOT_BUILT);
  },
});

/** Delete a live invoice (soft: kept for its undo and history). Undo: restore. */
export const deleteInvoice = mutation({
  args: { invoiceId: v.id('ledgerInvoices') },
  handler: async (ctx): Promise<LedgerInvoiceReceipt> => {
    await requireCapability(ctx, 'machinery.ledger');
    throw new ConvexError(LEDGER_NOT_BUILT);
  },
});

/**
 * Set a meter's price (integer micro-dollars per unit) or free-tier limit (integer base units over
 * its period) from an effective UTC day — a new version, never an overwrite (D227, D362). A backdated
 * price reprices every metered day since: the audit row records the days and the cents before and
 * after, and the receipt says so. Undo: withdraw the version.
 */
export const setRate = mutation({
  args: rateFields,
  handler: async (ctx): Promise<LedgerRateReceipt> => {
    await requireCapability(ctx, 'machinery.ledger');
    throw new ConvexError(LEDGER_NOT_BUILT);
  },
});

/**
 * Seed price and limit versions the founder has typed, as his own writes (one `set_rate` each,
 * `setBy` him). Nothing ships with a number in code (D219): every number is an argument.
 *
 * `pnpm --filter @skating/convex exec convex run ledger:seedRates '{"username":"admin1","rates":[…]}'`
 */
export const seedRates = internalMutation({
  args: { username: v.string(), rates: v.array(v.object(rateFields)) },
  handler: async (): Promise<{ seeded: number }> => {
    throw new ConvexError(LEDGER_NOT_BUILT);
  },
});

// ─── Reads (PLACEHOLDER: gated, an empty ledger) ────────────────────────────────────────────────

/** Everything the ledger page draws for a season (default: the current one). */
export const season = query({
  args: { season: v.optional(v.number()) },
  handler: async (ctx, args): Promise<LedgerSeasonView> => {
    await requireCapability(ctx, 'machinery.read');
    const s = args.season ?? 0;
    return {
      season: s,
      months: [],
      monthsSoFar: [],
      cells: [],
      totals: emptyTotals([]),
      invoices: [],
      meterMonths: [],
      freeTiers: [],
      computedAt: null,
    };
  },
});

/** The small totals read (the lane's tail, the Overview's cost block, Health's dollars). */
export const totals = query({
  args: { season: v.optional(v.number()) },
  handler: async (ctx, args): Promise<LedgerTotalsView> => {
    await requireCapability(ctx, 'machinery.read');
    return { season: args.season ?? 0, totals: null, thisMonth: [], computedAt: null };
  },
});

/** Every price and limit version in force or scheduled. */
export const rates = query({
  args: {},
  handler: async (ctx): Promise<LedgerRatesView> => {
    await requireCapability(ctx, 'machinery.read');
    return { prices: [], limits: [] };
  },
});

/** A ledger history: one invoice's, one meter's price or limit, or every invoice's or rate's. */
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
  handler: async (ctx): Promise<LedgerHistoryView> => {
    await requireCapability(ctx, 'machinery.read');
    return { lines: [], truncated: false };
  },
});

/** What a draft price version would reprice, before it is saved (Change rate's preview). */
export const repricePreview = query({
  args: {
    meter: literals(LEDGER_METER_KEYS),
    effectiveDay: v.number(),
    priceMicros: v.optional(v.number()),
    stops: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<LedgerRepricePreview> => {
    await requireCapability(ctx, 'machinery.read');
    return {
      meter: args.meter,
      from: null,
      to: null,
      days: 0,
      quantity: 0,
      beforeCents: 0,
      afterCents: 0,
      months: [],
    };
  },
});
