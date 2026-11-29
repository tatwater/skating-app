/**
 * **What the state rule reads of a cron's runs** (B01-8b, B01-8c-2): its last run, and — for a
 * chained job, whose run continues past its tick (the weather appends, the gap repair, the registry
 * walk) — its open run, read at `now` by core's `chainLiveness`. The rule itself is `healthState`
 * (D356); the card states this file once held (`cronJobState`, `cronCardState`, `worstCronJob`,
 * `weatherLaneTail`) retired once every reader moved to it (B01-8e-1).
 */

import { type ChainLiveness, type ChainState, chainLiveness } from './cronChain';

/** A cron's last run as the rule reads it: the newest tick that did work or failed. */
export type CronLastRun = { startedAt: number; outcome: string } | null;

/**
 * A chained job's open run as the rule reads it at `now` ({@link cronOpenRunAt}): core's
 * `chainLiveness` of its chain — never `closed` (a closed run is no open run) — and the two instants
 * a row dates it by: when it started, and its last step's end.
 */
export interface CronOpenRun {
  liveness: Exclude<ChainLiveness, 'closed'>;
  startedAt: number;
  progressAt: number;
}

/**
 * The open run the rule reads, from a run view (`openRun` on the weather page and the lane) at
 * `now`: `null` for no run, a run that isn't chained, or a chain that has closed.
 */
export function cronOpenRunAt(
  run: { startedAt: number; chain: ChainState | null } | null | undefined,
  now: number,
): CronOpenRun | null {
  if (run == null || run.chain == null) return null;
  const liveness = chainLiveness(run.chain, now);
  if (liveness === 'closed') return null;
  return { liveness, startedAt: run.startedAt, progressAt: run.chain.progressAt };
}
