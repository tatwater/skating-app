/**
 * **The one writer of `metricRollupLinks`** (B01-8h-1, A2 (a), provisional D411): a metrics rollup's
 * link, as it ends, keeps one row — its counts and kinds — and adds the same to its tick's run.
 *
 * The rollup's tick (`analyticsRollup.runRollup`, `passesTick`) reports `links` (the links it
 * started) and owes each one (`owed`, `owedUntil` from core's `rollupLinkOwedUntil`). Every link is
 * its own transaction, so a link's work never conflicts with another's; it ends by scheduling one
 * small record (the Notifications delivery record's shape, D387) that calls {@link recordRollupLink}:
 *
 * - inserts the link's row (`tickAt`, `link`, `covers`, its tally or its failure's class, its clock,
 *   `keepUntil` as long as the run's);
 * - `cronRuns.addToTickRun(ctx, 'roll up operator metrics', tickAt, counts, { exact: true, owed: -1,
 *   lines: [one line], failure? })` with `linksDone` or `linksFailed` 1, `metrics`, `scans`,
 *   `capsHit` — a failed link marks the run failed (Health: *retrying*, amber, D356 row 8), and the
 *   rest of the links go on;
 * - the line is kinds and counts only (*day 2026-10-13 · 13 metrics · fullest recurrenceClusters 14
 *   of 5,000*), never an id, a name or an error's message.
 *
 * Small records conflict only with each other on the run row, and Convex retries them (each reads
 * one document). A link that dies before its record never reports: the next tick's
 * `settleOwedRuns(…, rollupUnreportedLine)` counts it `unreported` and says so; the outcome stays.
 *
 * **The seams**: the signature is final; the body throws `not built yet` until S-A builds it.
 */

import type { RollupLinkKind, RollupLinkTally } from '@skating/core';
import type { MutationCtx } from '../_generated/server';

/** What one link ended with: its tally, or the class of what it threw. */
export type RollupLinkOutcome =
  | { ok: true; tally: RollupLinkTally }
  | { ok: false; errorClass: string };

/** One link's record, as {@link recordRollupLink} takes it. */
export interface RollupLinkRecord {
  /** The run's start (the rollup tick's `tickAt`). */
  tickAt: number;
  link: RollupLinkKind;
  /** A dated link's UTC day (`YYYY-MM-DD`). */
  covers?: string;
  /** When the link's own transaction began. */
  startedAt: number;
  outcome: RollupLinkOutcome;
}

/**
 * Keep one link's row and add it to its run. Returns whether the run was found (`addToTickRun`'s
 * answer): `false` when the tick's run was never written (its recorder failed), and the row is
 * kept all the same.
 */
export async function recordRollupLink(
  _ctx: MutationCtx,
  _record: RollupLinkRecord,
): Promise<boolean> {
  throw new Error('not built yet');
}
