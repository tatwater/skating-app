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

/** Is this pin up on the map a crossing would be drawn on (the same lake's, the same winter's), folded in or not? */
export function stands(pin: Doc<'hazards'>, crossing: Crossing): boolean {
  return (
    pin.moderationStatus === 'visible' &&
    pin.status === 'active' &&
    pin.waterBodyId === crossing.waterBodyId &&
    isInSeason(pin.firstReportedAt, seasonOf(crossing.firstReportedAt))
  );
}

/** Is this ridge on the map a crossing would be drawn on, as a pin of its own? */
export function holds(ridge: Doc<'hazards'> | null | undefined, crossing: Crossing): boolean {
  return ridge != null && ridge.mergedIntoHazardId === undefined && stands(ridge, crossing);
}

/**
 * Of a lake's hazards already read, the ridge each crossing is on: the one it was marked on, or the one that's
 * been folded into since. `null` where it isn't up among them. A ridge that isn't in `rows` isn't drawn beside
 * its crossing, so it counts as gone, and so does one that was itself taken down after it was folded in
 * (`ridgeUnder` in `lib/crossingTies` is the same walk, over rows not read yet).
 */
export function ridgeAmong(
  rows: readonly Doc<'hazards'>[],
): (hazard: Doc<'hazards'>) => Doc<'hazards'> | null {
  const byId = new Map(rows.map((row) => [row._id, row]));
  return (hazard) => {
    let ridge = hazard.crossesHazardId === undefined ? undefined : byId.get(hazard.crossesHazardId);
    for (
      let hops = 0;
      ridge?.mergedIntoHazardId !== undefined &&
      stands(ridge, hazard) &&
      hops < MERGE_CHAIN_MAX_HOPS;
      hops++
    ) {
      ridge = byId.get(ridge.mergedIntoHazardId);
    }
    return ridge !== undefined && holds(ridge, hazard) ? ridge : null;
  };
}

/**
 * Of a lake's hazards already read, the pins folded into each, however deep: what it's drawn as, besides its own
 * drawing (`foldedPins` in `lib/hazardMerge` is the same walk, over rows not read yet).
 */
export function foldedAmong(
  rows: readonly Doc<'hazards'>[],
): (hazard: Doc<'hazards'>) => readonly Doc<'hazards'>[] {
  const directly = new Map<string, Doc<'hazards'>[]>();
  for (const row of rows) {
    if (row.mergedIntoHazardId === undefined) continue;
    const into = directly.get(row.mergedIntoHazardId);
    if (into) into.push(row);
    else directly.set(row.mergedIntoHazardId, [row]);
  }
  return (hazard) => {
    const found = new Set(directly.get(hazard._id));
    // A set hands on what's added to it while it's read, so this ends once nothing new is.
    for (const pin of found) for (const under of directly.get(pin._id) ?? []) found.add(under);
    found.delete(hazard);
    return [...found];
  };
}

/** Which of a lake's hazards are crossings with no ridge up among them. */
export function ridgeGoneAmong(
  rows: readonly Doc<'hazards'>[],
): (hazard: Doc<'hazards'>) => boolean {
  const ridge = ridgeAmong(rows);
  return (hazard) => hazard.crossesHazardId !== undefined && ridge(hazard) === null;
}
