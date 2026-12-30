/**
 * Whether a crossing's ridge is on the map with it (D546): the rule `lib/crossingTies` keeps, over rows
 * already read. By itself, so the lake's card can ask it without importing the merge, which writes the card.
 */

import { isInSeason, MERGE_CHAIN_MAX_HOPS, seasonOf } from '@skating/core';
import type { Doc } from '../_generated/dataModel';

export type Crossing = Pick<
  Doc<'hazards'>,
  'crossesHazardId' | 'waterBodyId' | 'firstReportedAt' | 'type'
>;

/** Is this ridge on the map a crossing would be drawn on: the same lake's, the same winter's? */
export function holds(ridge: Doc<'hazards'> | null | undefined, crossing: Crossing): boolean {
  return (
    ridge != null &&
    ridge.mergedIntoHazardId === undefined &&
    ridge.moderationStatus === 'visible' &&
    ridge.status === 'active' &&
    ridge.waterBodyId === crossing.waterBodyId &&
    isInSeason(ridge.firstReportedAt, seasonOf(crossing.firstReportedAt))
  );
}

/**
 * Of a lake's hazards already read, which are crossings with no ridge among them. A ridge
 * that isn't in `rows` isn't drawn beside its crossing, so it counts as gone.
 */
export function ridgeGoneAmong(
  rows: readonly Doc<'hazards'>[],
): (hazard: Doc<'hazards'>) => boolean {
  const byId = new Map(rows.map((row) => [row._id, row]));
  return (hazard) => {
    let ridge = hazard.crossesHazardId === undefined ? undefined : byId.get(hazard.crossesHazardId);
    for (
      let hops = 0;
      ridge?.mergedIntoHazardId !== undefined && hops < MERGE_CHAIN_MAX_HOPS;
      hops++
    ) {
      ridge = byId.get(ridge.mergedIntoHazardId);
    }
    return hazard.crossesHazardId !== undefined && !holds(ridge, hazard);
  };
}
