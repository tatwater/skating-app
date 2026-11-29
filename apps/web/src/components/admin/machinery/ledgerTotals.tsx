import { api } from '@skating/convex/api';
import { MACHINERY_READ_CLOCK_MS } from '@skating/core';
import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';

import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../reads/consoleReads';
import { useFailureToast } from './crons/CronRunsDrawer';
import type { LedgerTotalsView } from './ledger/ledgerTypes';
import { useLedgerWake } from './ledger/ledgerWake';
import { usePacedRead } from './readClock';

/**
 * **The ledger's small read, once per tab** (B01-8f-2): `ledger.totals` — the season's dollars, this
 * month's cells, **today's typed free-tier limits** and this month's meter totals. One subscription
 * per console tab serves every surface that draws a dollar or a limit:
 *
 * - **Machinery's frame** (`MachinerySidebarProvider`) mounts it for every Machinery page and hands it
 *   down ({@link LedgerTotalsContext}): the *Cost ledger* lane's tail, Health's dollars and limits,
 *   Weather's limit. The ledger page itself reads `ledger.season` on its own; it asks no second
 *   `totals`.
 * - **The Overview** (not under Machinery) mounts its own, for its cost block — the same read, one per
 *   tab, since a tab is on one route or the other.
 *
 * Its cost (the founder watches database I/O): `totals` takes no clock, so its subscription re-runs
 * only when a row it read changes — an invoice or rate written, the rollup patching a month (≤ 4 a
 * day). **Paced to ten minutes** besides (`usePacedRead`), so the rollup's patches run at most one
 * execution per ten minutes for this tab: ≤ 7 executions per open hour, typically one. A ledger
 * write or undo the operator makes in this tab wakes it at once (`useLedgerWake`): one execution
 * per write they press. Only for a
 * viewer holding `machinery.read` (`ledgerAccessOf`); nothing is asked otherwise, so a moderator is
 * never refused and never toasted. A failure is a toast with *Try again*; what was drawn stays drawn.
 */

/** How long the read rests after an answer that moved: Machinery's ten minutes. */
export const LEDGER_TOTALS_PACE_MS = MACHINERY_READ_CLOCK_MS;

/** The read failed: its toast's title (relaxed wording; the copy pass may tune it). */
export const LEDGER_TOTALS_FAILED = 'Couldn’t load the ledger’s totals';

/** Two answers that draw the same. */
export const sameLedgerTotals = (a: LedgerTotalsView, b: LedgerTotalsView) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** The totals as the tab holds them. */
export type LedgerTotalsRead = {
  /** `undefined` while it loads, failed with nothing held, or not the viewer's to read. */
  totals: LedgerTotalsView | undefined;
  /** Failed with nothing held (its toast is said): draw the place empty, not loading. */
  failed?: true;
  /** Not the viewer's to read (no `machinery.read`): draw the withheld state, never loading. */
  withheld?: true;
};

const NOT_READ: LedgerTotalsRead = { totals: undefined };
const WITHHELD: LedgerTotalsRead = { totals: undefined, withheld: true };

export const LedgerTotalsContext = createContext<LedgerTotalsRead>(NOT_READ);

/** The tab's one `ledger.totals` read: mounted by Machinery's frame, and by the Overview. */
export function useLedgerTotalsRead(canRead: boolean): LedgerTotalsRead {
  const [ask, setAsk] = useState(true);
  const { reads } = useConsoleReadSet({
    totals: canRead && ask ? read(api.ledger.totals, {}) : null,
  });
  const asked = reads.totals;
  const paced = usePacedRead(
    loaded(asked as Loadable<LedgerTotalsView>),
    LEDGER_TOTALS_PACE_MS,
    sameLedgerTotals,
  );
  if (paced.ask !== ask) setAsk(paced.ask);
  // A ledger write the operator just made (or undid) shows at once: the lane, Health's dollars.
  useLedgerWake(paced.wake);
  useFailureToast(isFailed(asked) ? asked : null, LEDGER_TOTALS_FAILED, 'ledger-totals');
  const totals = canRead ? paced.value : undefined;
  const failed = canRead && totals === undefined && isFailed(asked);
  return useMemo(() => {
    if (!canRead) return WITHHELD;
    if (totals === undefined && !failed) return NOT_READ;
    return { totals, ...(failed && { failed: true as const }) };
  }, [canRead, totals, failed]);
}

/** The tab's totals, as Machinery's frame read them. */
export function useLedgerTotals(): LedgerTotalsRead {
  return useContext(LedgerTotalsContext);
}

/** A tree given totals of its own (a story, a test): no read. */
export function LedgerTotalsFixture({
  totals,
  failed = false,
  withheld = false,
  children,
}: {
  totals: LedgerTotalsView | undefined;
  failed?: boolean;
  withheld?: boolean;
  children: ReactNode;
}) {
  const value: LedgerTotalsRead = withheld
    ? WITHHELD
    : { totals, ...(failed && totals === undefined && { failed: true as const }) };
  return <LedgerTotalsContext.Provider value={value}>{children}</LedgerTotalsContext.Provider>;
}
