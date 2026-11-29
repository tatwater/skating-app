import { useEffect } from 'react';

import { onUndoLanded } from '../../shell/undo';

/**
 * **A ledger write shows at once** (B01-8f-2). The ledger's reads — the page's `season`, the tab's
 * `totals` (the lane's tail, Health's dollars, every drawn limit) — are paced to ten minutes so the
 * rollup's patches cost little. A write the operator just made is not that churn: it is their own
 * change, and the table, the stats, the lane's tail and Health's dollars must show it now. So every
 * landed ledger write ({@link wakeLedgerReads}, from `useLedgerWrites`) and every landed undo (the
 * shell's `onUndoLanded` — an undo of a ledger row is the operator's change too; an undo elsewhere
 * costs a ledger read at most one execution) ends the reads' rest, and each is asked again at once.
 */

const listeners = new Set<() => void>();

/** A ledger write landed: wake every paced ledger read in this tab. */
export function wakeLedgerReads(): void {
  for (const listener of listeners) listener();
}

/** Wake `wake` (a paced read's) on every landed ledger write and every landed undo. */
export function useLedgerWake(wake: () => void): void {
  useEffect(() => {
    listeners.add(wake);
    const offUndo = onUndoLanded(wake);
    return () => {
      listeners.delete(wake);
      offUndo();
    };
  }, [wake]);
}
