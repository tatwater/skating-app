import type { Capability } from '@skating/core';

/**
 * **Who sees a dollar, and who may change one** (B01-8f-2, D227 amended, ruling 10) — the one place
 * every surface asks, so no page draws a dollar on its own judgment:
 *
 * - **`withheld`** — no `machinery.read` (a moderator, anyone not an admin): the ledger page, its
 *   lane, Health's dollar figures and the Overview's cost block are withheld. Nothing is read
 *   (`'skip'`), so nothing is refused and no toast is said; the place draws its withheld state.
 * - **`read`** — an admin without ledger editing: everything drawn, read-only. No write control is
 *   drawn (no *Add invoice*, no *Rates* edit, no *Change rate*), an invoice cell is not a button, and
 *   a URL that asks for a write (`invoice=new`) opens nothing.
 * - **`write`** — `machinery.ledger` (an admin given ledger editing): everything, and the writes.
 *
 * The server holds the same line on every read and write (`ledger.ts`); this is the page's half.
 */
export type LedgerAccess = 'withheld' | 'read' | 'write';

export function ledgerAccessOf(can: (capability: Capability) => boolean): LedgerAccess {
  if (!can('machinery.read')) return 'withheld';
  return can('machinery.ledger') ? 'write' : 'read';
}

/** Whether a dollar may be read and drawn for this viewer (any ledger read is asked only then). */
export const seesDollars = (access: LedgerAccess): boolean => access !== 'withheld';

/** Whether write controls are drawn. */
export const writesLedger = (access: LedgerAccess): boolean => access === 'write';
