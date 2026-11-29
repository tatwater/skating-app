import type { LedgerTotalsView } from '../ledger/ledgerTypes';

/**
 * **The *Cost ledger* lane's tail** (B01-8f-2): the season's dollars so far (*$75.80*), quiet, from
 * the tab's one `ledger.totals` read — never a read of its own. Words, not figures: the lane draws
 * what this answers.
 *
 * The rules (W13 builds them): nothing while the read isn't held (`undefined`); a season with nothing
 * invoiced or priced (`totals: null`) reads as nothing entered yet — never `$0.00`, never a zero
 * standing in for an empty ledger (ruling 9); a truncated season (`invoicesTruncated`) says its figure
 * may be short rather than show it as whole.
 *
 * PLACEHOLDER (B01-8f-2 seams): answers `undefined`, so the lane draws no tail until W13 lands.
 */

/** The lane's tail, as the kit's `Lanes` draws a count. */
export type LedgerLaneTail = { word: string; tone: 'default' | 'lit' | 'warn' | 'bad' };

export function ledgerLaneTail(_totals: LedgerTotalsView | undefined): LedgerLaneTail | undefined {
  return undefined;
}
