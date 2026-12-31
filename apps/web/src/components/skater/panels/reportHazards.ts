import type { api } from '@skating/convex/api';
import {
  crossingOffMapBadge,
  hazardDetailLine,
  type LatLng,
  type PlaceNamesNear,
  seasonOf,
  tellHazardsApart,
  type Units,
} from '@skating/core';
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
  /** "The Narrows, by Shaker Bridge · Seen yesterday, posted today · A line about 1,200 ft long". */
  detail: string;
  /** The kind and the place, for a button or a question about this one of them. */
  called: string;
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
 * Each hazard on a report's list: what it is, where, when this report's author saw it, and how it was drawn,
 * in words that are its own among them. One that's off the map says so in the words its own page has, which
 * are about the marker and never the ice (D3).
 */
export function reportHazardLines(
  hazards: readonly ReportHazard[],
  now: number,
  { place, units }: { place?: PlaceNamesNear | undefined; units?: Units } = {},
): ReportHazardLine[] {
  const told = tellHazardsApart(hazards, place, units);
  return hazards.map((hazard) => {
    const one = told.get(hazard.id);
    const label = one?.label ?? '';
    const offMap = hazard.retired
      ? 'Retired'
      : hazard.expired || hazard.ridgeGone
        ? crossingOffMapBadge(hazard)
        : undefined;
    return {
      id: hazard.id,
      label,
      detail: hazardDetailLine(one, hazardWhen(hazard, now), offMap),
      called: one?.called ?? label,
    };
  });
}
