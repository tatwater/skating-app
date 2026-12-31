import {
  NOTHING_OFFERED,
  type OfferedFacts,
  type OfferedList,
  offeredHazards,
} from '@skating/core';
import { useLayoutEffect } from 'react';

/**
 * What each report's hazard list has shown, for as long as the sheet is open. Kept outside the panel, which
 * goes when another lake's tab is looked at and is a new one when they come back to this.
 */
const lists = new Map<string, OfferedList>();

/** The hazards to ask about now, by id, in an order that never changes under somebody (core's `offeredHazards`). */
export function useOfferedHazards(report: string, facts: OfferedFacts): string[] {
  const { rows, list } = offeredHazards(lists.get(report) ?? NOTHING_OFFERED, facts);
  useLayoutEffect(() => {
    lists.set(report, list);
  });
  return rows;
}

/** The sheet has closed: the next one settles its own. */
export const forgetOfferedHazards = (): void => lists.clear();
