import type { api } from '@skating/convex/api';
import { crossingOffMapBadge, hazardTypeLabel, type LatLng, seasonOf } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import type { AccidentStorySpot } from '../accident/AccidentStory';
import { hazardWhen } from './panelTime';

/** One of a report's hazards, as the server lists it. */
export type ReportHazard = FunctionReturnType<typeof api.hazards.listForReport>[number];

/** One of a report's hazards, in words: the same line on the report's page and in its sheet. */
export interface ReportHazardLine {
  id: string;
  /** "Pressure ridge". */
  label: string;
  /** "The Narrows, by Shaker Bridge · Seen yesterday, posted today". */
  detail: string;
}

/** Where someone went through, of a report's hazards (D542). */
export interface ReportSpot {
  /** What *What happened* says of it. */
  story: AccidentStorySpot;
  coord: LatLng;
  /** The lake's map draws it now, so it can be the one picked out there. One that has gone can't: with
   *  nothing to pick out, every other hazard would step back for it. */
  drawn: boolean;
}

/** The lake's map draws it now. */
export const onTheMap = (hazard: ReportHazard, now: number): boolean =>
  !hazard.retired &&
  !hazard.expired &&
  hazard.ridgeGone === undefined &&
  seasonOf(hazard.firstReportedAt) === seasonOf(now);

/** The spot a report gave for the accident, or `null`: which says nothing of where it was. */
export function accidentSpotOf(
  hazards: readonly ReportHazard[] | undefined,
  now: number,
): ReportSpot | null {
  const spot = hazards?.find((h) => h.wentThrough !== undefined);
  if (spot?.wentThrough === undefined) return null;
  const { placeLine, coord } = spot.wentThrough;
  return {
    story: { hazardId: spot.id, ...(placeLine !== undefined ? { place: placeLine } : {}) },
    coord,
    drawn: onTheMap(spot, now),
  };
}

/**
 * What it is, where, and when this report's author saw it. One that's off the map says so in the words
 * its own page has, which are about the marker and never the ice (D3).
 */
export function reportHazardLine(hazard: ReportHazard, now: number): ReportHazardLine {
  return {
    id: hazard.id,
    label: hazardTypeLabel(hazard.type),
    detail: [
      hazard.placeLine,
      hazardWhen(hazard, now),
      hazard.retired
        ? 'Retired'
        : hazard.expired || hazard.ridgeGone
          ? crossingOffMapBadge(hazard)
          : undefined,
    ]
      .filter(Boolean)
      .join(' · '),
  };
}
