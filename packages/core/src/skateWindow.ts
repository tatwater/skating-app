import type { ReportValidationError } from './report';

/**
 * **How long one skate may be** (D553): a report is about one skate, so between getting on the ice and
 * getting off it there is some time, and less than a day. One rule, asked by the sheet as the times are
 * given and by the validator again on the way in, however they were given: typed, as a length, by a
 * drag on the ruler, or by a track.
 *
 * Counted in time gone by, not by the clock on the wall, so the day the clocks change is no exception.
 */
export const LONGEST_SKATE_MS = 24 * 60 * 60_000;

/** What's wrong between the two times: on after off (or at the same minute), or a day or more apart. */
export type SkateWindowTrouble = 'backward' | 'too_long';

export function skateWindowTrouble(
  startMs: number | undefined,
  endMs: number | undefined,
): SkateWindowTrouble | null {
  if (startMs === undefined || endMs === undefined) return null;
  if (startMs >= endMs) return 'backward';
  return endMs - startMs >= LONGEST_SKATE_MS ? 'too_long' : null;
}

/** Said beside the times and by *Post* alike. */
export const SKATE_WINDOW_WORDS: Readonly<Record<SkateWindowTrouble, string>> = {
  backward: 'The time you got on the ice has to be before the time you got off it.',
  too_long:
    'That’s a whole day or more on the ice. A report is about one skate, so check when you got on and when you got off.',
};

/** The validator's own word for the second, so that its sentence can be told from the first's. */
export const SKATE_TOO_LONG = 'must be less than 24 hours before the end time';

/**
 * The validator's reading of the rule. A start at the very minute of the end is let through here, as it
 * always was, so that no report already posted that way can't be edited; the sheet holds it.
 */
export function skateWindowError(startMs: number, endMs: number): ReportValidationError | null {
  if (startMs === endMs) return null;
  const trouble = skateWindowTrouble(startMs, endMs);
  if (trouble === null) return null;
  return {
    field: 'skateStartTime',
    message: trouble === 'too_long' ? SKATE_TOO_LONG : 'must be before the end time',
  };
}
