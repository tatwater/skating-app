/**
 * **The Cost ledger page's words** (board 6.1) — relaxed and human, sub-lines capitalized, no
 * decision numbers, nothing about the ice. W11 owns this file; the sheets keep theirs in
 * `sheets/`, and Health and the Overview in their own words files.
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
