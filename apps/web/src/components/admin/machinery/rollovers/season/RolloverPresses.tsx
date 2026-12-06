import type { ReactNode } from 'react';
import type { RolloverSeasonsRead } from '../rolloversModel';

/**
 * **The page's two presses** (B01-8h-2; W-B), `machinery.rollovers` (admin), each one audit row, no
 * undo, every refusal a toast (core's `ROLLOVER_REFUSALS`, the server's words):
 *
 * - `standing` — **Dry run now** (V1 (a), D409, D413): guarded — a confirm that **warns it is
 *   expensive**: it reads the whole corpus, exactly as the July pass does, worded from
 *   `seasons.lastMeasured` (*the last walk read about 205 MB over 8,334 pages*; *not measured yet*
 *   when `null`), and that it writes nothing but its own record. Disabled with its reason inside 1–14
 *   July, while a dry run or this season's July pass is still going (core's `standingWalkGoing`), and
 *   within a week of the last *successful* dry run (a failed one starts no wait); its landing selects
 *   the coming season and shows the walk live (`machineryRollovers.dryRunStanding`; the receipt's
 *   `expected` is the same measure). Who pressed is never shown; `seasons.lastDryRunPress` says when.
 * - `recurrence` — **Resume the pass** (V4 (a), D414): rendered **only** when this season's pass is
 *   `computing` and its run has stopped (core's `chainLiveness` on the page's clock), never as a
 *   disabled button otherwise (`machineryRollovers.resumePass`). It is the recurrence pass's alone: a
 *   failed standing walk has no press (D419).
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
