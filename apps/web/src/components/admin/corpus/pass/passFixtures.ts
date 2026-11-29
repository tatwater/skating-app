import { zonedInstant } from '@skating/core';

import type { CorpusLanesView, CorpusPassView } from '../corpusTypes';

/**
 * **The season's pass in every state `lanes` can serve** (B01-7d, GR38) — for stories and tests only,
 * typed to the seams' `CorpusPassView` (core's `PassVisibility` and the season, `computedAt`,
 * `skippedBodies`), so a shape S8 changes fails here first. The season is 2026–27's.
 */

const NY = 'America/New_York';
const SEASON = 2026;
const COMPUTED = zonedInstant(2026, 7, 2, 4 * 60, NY);
const base = { season: SEASON, computedAt: null, skippedBodies: 0 } as const;

const dressed = (
  state: Extract<CorpusPassView, { show: 'dressed' }>['state'],
  total: number,
  decided: number,
  alarm: boolean,
): Extract<CorpusPassView, { show: 'dressed' }> => ({
  ...base,
  ...(state === 'open' && { computedAt: COMPUTED }),
  show: 'dressed',
  state,
  total,
  decided,
  alarm,
});

export const PASS_STATES = {
  /** Before any pass of the deployment, outside a window: no group. */
  hidden: { ...base, show: 'hidden' },
  /** 1 July, before the first tick: dressed, *Starts this week*. */
  startsThisWeek: dressed('startsThisWeek', 0, 0, false),
  /** The window passed with no pass row: red. */
  notStarted: dressed('notStarted', 0, 0, true),
  /** The run is computing. */
  computing: dressed('computing', 0, 0, false),
  /** The run stopped before it opened the pass: red. */
  notComputed: dressed('notComputed', 0, 0, true),
  /** Open: 3 of 10 decided. */
  open: dressed('open', 10, 3, false),
  /** Done by decisions on 14 Sep: collapsed at the foot. */
  done: {
    ...base,
    computedAt: COMPUTED,
    show: 'collapsed',
    state: 'done',
    at: zonedInstant(2026, 9, 14, 15 * 60, NY),
    open: 0,
  },
  /** Opened with nothing filed (GR43). */
  nothingToDecide: {
    ...base,
    computedAt: COMPUTED,
    show: 'collapsed',
    state: 'nothingToDecide',
    at: COMPUTED,
    open: 0,
  },
  /** Ended unfinished by the next July (D328): the old pass's record (the sidebar never draws it). */
  ended: {
    ...base,
    computedAt: COMPUTED,
    show: 'collapsed',
    state: 'ended',
    at: zonedInstant(2027, 7, 1, 0, 'UTC'),
    open: 3,
  },
} as const satisfies Record<string, CorpusPassView>;

export type PassStateName = keyof typeof PASS_STATES;
export const PASS_STATE_NAMES = Object.keys(PASS_STATES) as PassStateName[];

/** The widest date of the year beside the kicker (FQ5's measure): *28 May*. */
export const WIDEST_DONE: CorpusPassView = {
  ...PASS_STATES.done,
  at: zonedInstant(2027, 5, 28, 15 * 60, NY),
};

/** The pass lanes' figures as `lanes` serves them while the pass is open: the board's 7 · 3 · 12. */
export const PASS_LANE_FIGURES: Pick<
  CorpusLanesView['lanes'],
  'recurrence' | 'promotion' | 'knownFeatures'
> = {
  recurrence: { open: 7, facets: { twoOrMore: 7 } },
  promotion: { open: 3, facets: {} },
  knownFeatures: { open: 12, facets: {} },
};

/** Done: nothing open in its queues; Known features still a record. */
export const PASS_DONE_FIGURES: typeof PASS_LANE_FIGURES = {
  recurrence: { open: 0, facets: { twoOrMore: 0 } },
  promotion: { open: 0, facets: {} },
  knownFeatures: { open: 12, facets: {} },
};

/** A lanes read with the pass in `state`, the pass lanes' figures to match. */
export function lanesWithPass(lanes: CorpusLanesView, state: CorpusPassView): CorpusLanesView {
  return {
    ...lanes,
    lanes: {
      ...lanes.lanes,
      ...(state.show === 'collapsed' ? PASS_DONE_FIGURES : PASS_LANE_FIGURES),
    },
    pass: state,
  };
}
