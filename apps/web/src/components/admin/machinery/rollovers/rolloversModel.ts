import type { api } from '@skating/convex/api';
import type { FunctionReturnType } from 'convex/server';

/**
 * **Machinery › Rollovers' reads, as the server types them** (B01-8h-2). The page uses the family
 * scaffold's frame, head and runs pieces (from the console's one Health summary and the runs reads,
 * `machineryCrons.runsPage` / `runLog`) and brings its own list — the two job rows (countdown,
 * expected duration, live bar) over *By season* (next, past, by hand) — and its own detail (a
 * season's preview, live or past). Its own reads (`machineryRollovers.ts`):
 *
 * - `seasons({ season })` — the coming July's and the last few seasons' pass rows, July walks and
 *   newest dry runs: the job rows, the list and the season's stats. **No clock**: every liveness and
 *   the countdown are judged here on the browser's clock (core's `chainLiveness`, `runLiveness`,
 *   `rolloverCountdown`), so the read is mounted once (it changes only in July and on a press);
 * - `dormantPage({ runId, page })` — one stored page of a walk's going-dormant list, while the
 *   season's detail shows it (the founder's V2 (c));
 * - the presses, `dryRunStanding({})` (V1 (a)) and `resumePass({})` (V4 (a)), `machinery.rollovers`.
 *
 * Counts and kinds, and a lake's name in the going-dormant list: never a person (no *by Teagan*).
 * Days are UTC days and the page says so. A read failure or a refusal is a toast (D268). The model
 * below this line is the builders' to write; these types are the seam.
 */

export type RolloverSeasonsRead = FunctionReturnType<typeof api.machineryRollovers.seasons>;
/** One season's two rollovers: its pass, its July walk, its newest dry run (each `null` if none). */
export type RolloverSeasonRow = RolloverSeasonsRead['seasons'][number];
/** A standing walk (the July pass or a dry run), as counts. */
export type StandingRunRow = NonNullable<RolloverSeasonRow['standing']>;
/** A Pre-Season Pass row and its run's facts. */
export type PassRow = NonNullable<RolloverSeasonRow['pass']>;
export type DormantPageRead = FunctionReturnType<typeof api.machineryRollovers.dormantPage>;
/** One body on a going-dormant list (a place: its name, states, area, completeness). */
export type DormantEntryRow = NonNullable<DormantPageRead>['entries'][number];
export type DryRunReceipt = FunctionReturnType<typeof api.machineryRollovers.dryRunStanding>;
export type ResumeReceipt = FunctionReturnType<typeof api.machineryRollovers.resumePass>;
