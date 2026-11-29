import type { LedgerMeterKey, LedgerMonth, LedgerProviderKey, LedgerUse } from '@skating/core';

import type { LedgerAccess } from './ledgerGates';
import type { LedgerInvoiceView, LedgerSeasonView } from './ledgerTypes';

/**
 * **The Cost ledger page's view model** (board 6.1) — what the page draws, every fact a string or a
 * number it doesn't compute. W11 owns this file: it may refine these shapes (the sheets, Health and
 * the Overview never import it).
 *
 * The rules it holds (*B01-8f — The design*, 8f-2):
 * - **Nothing entered yet is said, never zeros** (ruling 9): a season with no cell has `empty`, and
 *   the stats read as nothing entered yet with an invitation to the first invoice and the first price.
 * - **An invoice replaces the estimate in every total; the estimate stays visible beside it**
 *   (ruling 1, D360).
 * - **Columns only for providers with spend this season** (ruling 7): a column appears once one of
 *   its cells counts something.
 * - ***Last changed hh:mm*** from `computedAt` (Ma140: when the rollup last changed a month row, not
 *   when it last checked).
 * - **A truncated season says its figures may be short** (`invoicesTruncated`).
 * - **Read-only for an admin without ledger editing**: no cell is a button, no write control drawn.
 *
 * PLACEHOLDER (B01-8f-2 seams): {@link ledgerPageOf} answers an empty page until W11 lands.
 */

/** What a cell does when pressed (only with `write` access, except opening an invoice to read). */
export type LedgerCellAction =
  /** One invoice covers it: Edit invoice (read-only for `read`). */
  | { kind: 'open'; invoiceId: string }
  /** Several do (Ma133): the *Invoices* list narrowed to this provider-month. */
  | { kind: 'list'; month: LedgerMonth; column: string }
  /** None does (write only): Add an invoice, its provider and month filled. */
  | { kind: 'add'; provider: LedgerProviderKey | null; month: LedgerMonth };

export interface LedgerColumnHead {
  column: string;
  /** The provider's name, or an *Other* bill's own. */
  label: string;
  /** The sub-line under it: how its season was counted (*metered*, *invoiced*, or both). */
  sub: string;
  use: LedgerUse;
}

export interface LedgerCellModel {
  column: string;
  month: LedgerMonth;
  /** What it counts (*$25.00*), or the dash for nothing, or empty for a month to come. */
  text: string;
  counted: 'invoice' | 'estimate' | null;
  /** The estimate beside an invoice (ruling 1), or `null`. */
  besideText: string | null;
  /** `null`: not a button (read-only, a month to come, or nothing to do). */
  action: LedgerCellAction | null;
}

export interface LedgerMonthRow {
  month: LedgerMonth;
  /** *Jul*. */
  label: string;
  /** The current month (*so far*). */
  soFar: boolean;
  /** A month still to come (drawn empty). */
  toCome: boolean;
  cells: LedgerCellModel[];
  totalText: string;
}

export interface LedgerStat {
  label: string;
  value: string;
  sub: string;
  /** `dim`: nothing entered yet. */
  tone: 'default' | 'dim';
}

export interface LedgerSpendBar {
  month: LedgerMonth;
  label: string;
  invoicedCents: number;
  estimatedCents: number;
  toCome: boolean;
}

export interface LedgerFreeTierRow {
  meter: LedgerMeterKey;
  provider: string;
  unit: string;
  monthText: string;
  seasonText: string;
  /** The busiest day against the typed limit, or `null` where none is typed (draw none). */
  busiest: { value: number; limit: number | null; text: string } | null;
}

export interface LedgerInvoiceCard {
  id: string;
  label: string;
  monthText: string;
  amountText: string;
  sub: string;
  invoice: LedgerInvoiceView;
}

export interface LedgerPageView {
  access: LedgerAccess;
  season: number;
  /** *Last changed 02:10*, or `null` before the first rollup. */
  updatedText: string | null;
  /** Nothing invoiced or priced this season: the honest empty page (ruling 9). */
  empty: boolean;
  truncated: boolean;
  stats: { season: LedgerStat; month: LedgerStat; largest: LedgerStat | null };
  columns: LedgerColumnHead[];
  rows: LedgerMonthRow[];
  seasonRow: { cells: string[]; totalText: string };
  spend: LedgerSpendBar[];
  freeTiers: LedgerFreeTierRow[];
  invoices: LedgerInvoiceCard[];
}

export interface LedgerPageInputs {
  season: LedgerSeasonView;
  access: LedgerAccess;
  now: number;
  timeZone?: string;
}

/** The page for one season's read. PLACEHOLDER: an empty page. */
export function ledgerPageOf({ season, access }: LedgerPageInputs): LedgerPageView {
  return {
    access,
    season: season.season,
    updatedText: null,
    empty: true,
    truncated: season.invoicesTruncated,
    stats: {
      season: { label: '', value: '', sub: '', tone: 'dim' },
      month: { label: '', value: '', sub: '', tone: 'dim' },
      largest: null,
    },
    columns: [],
    rows: [],
    seasonRow: { cells: [], totalText: '' },
    spend: [],
    freeTiers: [],
    invoices: [],
  };
}
