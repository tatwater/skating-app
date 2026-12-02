import type { api } from '@skating/convex/api';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';

/**
 * **The Cost ledger's server shapes, as the console holds them** (B01-8f-2) — derived from the
 * published functions (`packages/convex/convex/ledger.ts`, a contract), so no page can drift from
 * what the server returns. Every ledger file, and every page that draws a dollar or a limit (Health,
 * Weather, the Overview), reads its ledger shapes from here.
 */

// ── Reads (all `machinery.read`: admins only) ───────────────────────────────────────────────────

/** `ledger.season`: everything the page draws for one season. */
export type LedgerSeasonView = FunctionReturnType<typeof api.ledger.season>;
/** One provider-month, reconciled (ruling 1: an invoice replaces the estimate, which stays beside it). */
export type LedgerCellView = LedgerSeasonView['cells'][number];
/** A live invoice covering any month of the season. */
export type LedgerInvoiceView = LedgerSeasonView['invoices'][number];
/** A meter's month (the rollup's row): its days, total and busiest day, base units. */
export type LedgerMeterMonthView = LedgerSeasonView['meterMonths'][number];
/** A meter's month against the limit in force on its last metered day (`null`: none typed). */
export type LedgerFreeTierView = LedgerSeasonView['freeTiers'][number];
/** The season's totals: by use, group, month and column. */
export type LedgerTotalsShape = LedgerSeasonView['totals'];
/** Who wrote a ledger row, named to every admin (D227, amended). */
export type LedgerPersonView = LedgerInvoiceView['createdBy'];

/** `ledger.totals`: the lane's tail, Health's dollars, the Overview's cost block, every drawn limit. */
export type LedgerTotalsView = FunctionReturnType<typeof api.ledger.totals>;
/** A free-tier limit in force today (base units over its period). */
export type LedgerLimitView = LedgerTotalsView['limits'][number];
/** A meter's current month so far, as the rollup last wrote it. */
export type LedgerMeterSoFarView = LedgerTotalsView['metersThisMonth'][number];

/** `ledger.rates`: every price and limit version in force today or scheduled. */
export type LedgerRatesView = FunctionReturnType<typeof api.ledger.rates>;
/** One price or limit version. */
export type LedgerRateView = LedgerRatesView['prices'][number];

/** `ledger.history`: one invoice's, one meter's price or limit, or every invoice's or rate's lines. */
export type LedgerHistoryView = FunctionReturnType<typeof api.ledger.history>;
export type LedgerHistoryLine = LedgerHistoryView['lines'][number];
export type LedgerHistoryTarget = FunctionArgs<typeof api.ledger.history>['target'];

/** `ledger.repricePreview`: what a draft price would reprice (Change rate's box). */
export type LedgerRepricePreviewView = FunctionReturnType<typeof api.ledger.repricePreview>;
export type LedgerRepricePreviewArgs = FunctionArgs<typeof api.ledger.repricePreview>;

// ── Writes (all `machinery.ledger`: admins given ledger editing) ────────────────────────────────

/** What Add an invoice sends: a provider, a month and an amount typed, accepted as typed (ruling 3). */
export type LedgerInvoiceDraft = FunctionArgs<typeof api.ledger.addInvoice>;
/** What Edit invoice sends: the whole form again, for one invoice. */
export type LedgerInvoiceChange = FunctionArgs<typeof api.ledger.changeInvoice>;
/** What Change rate sends: one new price or limit version from its effective day. */
export type LedgerRateDraft = FunctionArgs<typeof api.ledger.setRate>;
/** An invoice write's answer: its audit row (the undo toast's) and the invoice. */
export type LedgerInvoiceReceipt = FunctionReturnType<typeof api.ledger.addInvoice>;
/** A rate write's answer, with what it repriced (a price only). */
export type LedgerRateReceipt = FunctionReturnType<typeof api.ledger.setRate>;
/** What a version's note change sends: the version and its new note (absent or empty clears it). */
export type LedgerRateNoteDraft = FunctionArgs<typeof api.ledger.setRateNote>;
/** A note change's answer: its audit row (the undo toast's) and the version. */
export type LedgerRateNoteReceipt = FunctionReturnType<typeof api.ledger.setRateNote>;
