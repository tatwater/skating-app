import type { api } from '@skating/convex/api';
import { crossingOffMapBadge, hazardTypeLabel } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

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
