import {
  NOTHING_OFFERED,
  type OfferedFacts,
  type OfferedList,
  offeredHazards,
  withTheRest,
} from '@skating/core';
import { useLayoutEffect, useReducer, useState } from 'react';

/**
 * What each report's hazard list has shown, for as long as the sheet is open. Kept outside the panel, which
 * goes when another lake's tab is looked at and is a new one when they come back to this.
 */
const lists = new Map<string, OfferedList>();

/**
 * The hazards to ask about now, by id, in an order that never changes under somebody (core's `offeredHazards`),
 * with what that order was, how many more the lake has, and the way to ask about those.
 */
export function useOfferedHazards(report: string, facts: OfferedFacts) {
  const [, again] = useReducer((n: number) => n + 1, 0);
  // Rows that are up don't go away for something being asked again: only a panel's first ones wait. Folded
  // away they aren't up yet, so a track chosen before it's opened is still waited for.
  const [up, setUp] = useState<string | null>(null);
  const ready = facts.ready !== false || up === report;
  const { rows, more, list } = offeredHazards(lists.get(report) ?? NOTHING_OFFERED, {
    ...facts,
    ready,
  });
  if (facts.open && rows.length > 0 && up !== report) setUp(report);
  useLayoutEffect(() => {
    lists.set(report, list);
  });
  return {
    rows,
    more,
    order: list.order,
    showTheRest: () => {
      lists.set(report, withTheRest(list));
      again();
    },
  };
}

/** The sheet has closed: the next one settles its own. */
export const forgetOfferedHazards = (): void => lists.clear();
