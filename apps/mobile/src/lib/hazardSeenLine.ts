import { type HazardSightings, lastSeenClause, nobodyElseClause } from '@skating/core';

/**
 * When a hazard was reported and who else has seen it, in its page's one sentence. `evidence` is who stands
 * behind it (`evidenceClause`); with nobody, a later sighting says whose it was.
 */
export function hazardSeenLine(
  hazard: HazardSightings & {
    firstReportedAt: number;
    lastConfirmedAt: number;
    clusterLastConfirmedAt?: number | undefined;
  },
  evidence: string | null,
  when: (at: number) => string,
): string {
  const lastSeenAt = hazard.clusterLastConfirmedAt ?? hazard.lastConfirmedAt;
  // Somebody else's is said the day it was posted too. Theirs before that, and the line is the reporter's own.
  const again =
    hazard.seenByAnother === 'last' ||
    (hazard.seenByAnother === 'before' && lastSeenAt > hazard.firstReportedAt);
  return `${[
    `Reported ${when(hazard.firstReportedAt)}`,
    evidence === null && again ? lastSeenClause(when(lastSeenAt), hazard) : null,
    evidence ?? nobodyElseClause(hazard),
  ]
    .filter((part) => part !== null)
    .join(' · ')}.`;
}
