/**
 * **The census** (B07 §3.2.6): the seed's own pass over a snapshot, with no output and no refusal —
 * every profile reference a crossing row would carry, grouped by profile, so the founder can decide
 * each id that is neither his nor staff he re-points. Run it with the staff he already knows; any id
 * it lists is his call before the seed.
 */

import { runSeed, type SeedReport } from './seed';

export function runCensus(
  snapshotPath: string,
  options: {
    founder: string;
    repoint: readonly string[];
    leaveStaffDrawings?: boolean;
    leaveIncompleteAudit?: boolean;
    cleanReferences?: boolean;
  },
): Promise<SeedReport> {
  return runSeed(snapshotPath, { ...options, target: new Map() }, null, false);
}
