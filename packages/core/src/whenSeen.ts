import type { ObservedFrom } from './types';

/**
 * **What the one time a report has to have is the time of.** On the ice it's when they got off it. From
 * shore, or told by somebody, nobody was on it: it's when the ice was seen, and that's all it may be
 * called, to its author and to every reader. The time is asked for either way, since how old a look is
 * decides how much it still says; the field it's kept in is the same one (`skateEndTime`).
 *
 * Nobody having said how they saw it reads as on the ice, as it always has.
 */
export function seenOffIce(observedFrom: ObservedFrom | undefined): boolean {
  return observedFrom !== undefined && observedFrom !== 'on_ice';
}

const MOMENTS: Readonly<Record<ObservedFrom, string>> = {
  on_ice: 'you got off the ice',
  shore: 'you looked',
  secondhand: 'it was seen',
};

/** What was seen, as the sheet asks it: nobody told about the ice saw any of it. */
export function seenQuestion(observedFrom: ObservedFrom | undefined): string {
  if (observedFrom === 'on_ice') return 'What did you see but not skate?';
  return observedFrom === 'secondhand' ? 'What was seen?' : 'What did you see?';
}

/** The moment, to its author, as what comes after "when" or "the time": "you looked". */
export function seenMoment(observedFrom: ObservedFrom | undefined): string {
  return MOMENTS[observedFrom ?? 'on_ice'];
}
