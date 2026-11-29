import type { LedgerTotalsView } from '../ledger/ledgerTypes';

/**
 * **The *Cost ledger* lane's tail** (B01-8f-2): the season's dollars so far (*$75.80*), quiet, from
 * the tab's one `ledger.totals` read — never a read of its own. Words, not figures: the lane draws
 * what this answers.
 *
 * - Nothing while the read isn't held (`undefined`): loading, failed with nothing held, or withheld
 *   from a viewer without `machinery.read` (the frame hands `undefined` then, and the mode isn't drawn
 *   for them at all).
 * - A season with nothing invoiced or priced (`totals: null`) reads *nothing yet* — never `$0.00`,
 *   never a zero standing in for an empty ledger (ruling 9).
 * - A truncated season (`invoicesTruncated`) reads *at least $N*, amber: its figure may be short.
 *
 * Also home to {@link centsWords}, the console's one way of writing integer cents as dollars (the
 * lane, Health's Quotas, the Overview's cost block).
 */

/** The lane's tail, as the kit's `Lanes` draws a count. */
export type LedgerLaneTail = { word: string; tone: 'default' | 'lit' | 'warn' | 'bad' };

/** The empty ledger's tail: nothing entered yet, never a zero. */
export const LEDGER_TAIL_EMPTY = 'nothing yet';
/** A truncated season's tail: its figure is a floor. */
export const ledgerTailAtLeast = (dollars: string) => `at least ${dollars}`;

/**
 * Integer cents as dollars, two places (`7580` → *$75.80*, `123456` → *$1,234.56*). Never a float:
 * the whole dollars and the cents are split by integer division, so no rounding can creep in.
 */
export function centsWords(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error(`centsWords: ${cents} is not whole cents`);
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const part = abs % 100;
  return `${sign}$${whole.toLocaleString('en-US')}.${String(part).padStart(2, '0')}`;
}

/**
 * When the rollup last changed a month (`computedAt`), as words: the time when it was today
 * (*12:10*), else the day and the time (*Oct 12, 12:10*). A quiet month keeps an older time (Ma140),
 * so a bare clock would pass days-old dollars off as today's. The ledger's head, Health's *Quotas &
 * spend* and the Overview's cost block all say it this one way.
 */
export function changedWhen(at: number, now: number, timeZone?: string): string {
  const zone = timeZone === undefined ? {} : { timeZone };
  const time = new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...zone,
  }).format(at);
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...zone });
  return day.format(at) === day.format(now) ? time : `${day.format(at)}, ${time}`;
}

export function ledgerLaneTail(totals: LedgerTotalsView | undefined): LedgerLaneTail | undefined {
  if (totals === undefined) return undefined;
  if (totals.totals === null) return { word: LEDGER_TAIL_EMPTY, tone: 'default' };
  const dollars = centsWords(totals.totals.countedCents);
  return totals.invoicesTruncated
    ? { word: ledgerTailAtLeast(dollars), tone: 'warn' }
    : { word: dollars, tone: 'default' };
}
