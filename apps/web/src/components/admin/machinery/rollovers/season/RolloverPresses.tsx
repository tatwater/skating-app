import type { ReactNode } from 'react';
import type { RolloverSeasonsRead } from '../rolloversModel';

/**
 * **The page's two presses** (B01-8h-2; W-B), `machinery.rollovers` (admin), each one audit row, no
 * undo, every refusal a toast (core's `ROLLOVER_REFUSALS`, the server's words):
 *
 * - `standing` — **Dry run now** (V1 (a)): guarded (a confirm that says what it reads and that it
 *   writes nothing but its own record), disabled with its reason inside 1–14 July, while a dry run
 *   runs, and within a week of the last; its landing selects the coming season and shows the walk
 *   live (`machineryRollovers.dryRunStanding`).
 * - `recurrence` — **Resume the pass** (V4 (a)): rendered **only** when this season's pass is
 *   `computing` and its run has stopped (core's `chainLiveness` on the page's clock), never as a
 *   disabled button otherwise (`machineryRollovers.resumePass`).
 *
 * A viewer without `machinery.rollovers` sees neither (Machinery is admin-only today, so the case is
 * a story). Nothing in a test or story calls the real mutation against a deployment.
 *
 * The seams: the props are the contract; the body draws nothing until W-B.
 */
export type RolloverPressesProps = {
  which: 'standing' | 'recurrence';
  seasons: RolloverSeasonsRead | null | undefined;
  now: number;
};

export function RolloverPresses(_props: RolloverPressesProps): ReactNode {
  return null;
}
