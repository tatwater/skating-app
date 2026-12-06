import { type ChainLiveness, chainLiveness } from '@skating/core';

import type { PassRow } from './rolloversModel';

/**
 * **One rule for a stopped Pre-Season Pass** (B01-8h-2b): what the job row, the head's tile, the
 * list's chip and the season's detail call *Stopped*, and what draws *Resume the pass* — the
 * server's own gate (`corpusPasses.rollover` by `passRunLiveness`) read on the page's clock. Two
 * answers from two copies of it would let a row say *Stopped* with no press beside it, or the press
 * appear on a row that says it's computing.
 */

/**
 * The pass's run liveness at `now` (core's `chainLiveness`), or `null` when it has no run or a run
 * with no chain record — as the server reads it (`run.chain === undefined` → `null`).
 */
export function passRunLiveness(pass: PassRow, now: number): ChainLiveness | null {
  const run = pass.run;
  if (run === null || run.chainOpen === null || run.progressAt === null) return null;
  return chainLiveness(
    { open: run.chainOpen, steps: run.steps ?? 0, progressAt: run.progressAt, lines: 0 },
    now,
  );
}

/**
 * Whether the pass has **stopped**: `computing`, and its run's liveness `stopped` or `closed`, or no
 * run on record. Exactly when *Resume the pass* is drawn and the server would resume it (D414).
 */
export function passStopped(pass: PassRow | null, now: number): boolean {
  if (pass === null || pass.state !== 'computing') return false;
  const live = passRunLiveness(pass, now);
  return live === null || live === 'stopped' || live === 'closed';
}
