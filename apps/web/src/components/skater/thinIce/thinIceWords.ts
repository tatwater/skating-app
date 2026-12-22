import {
  describeWhere,
  formatThicknessReading,
  THIN_ICE_MARK,
  type ThicknessReading,
  type ThinIce,
  type Where,
  whereCoversBody,
} from '@skating/core';

/**
 * The mark on a row that isn't core's report card (a bounty's candidate): `Thin ice: 1.5″`, as
 * `buildFeedCardView` says it, or `null` with none. No mark says nothing about the ice (D3).
 */
export function thinIceMark(thin: ThinIce | null | undefined): string | null {
  return thin ? `${THIN_ICE_MARK}: ${thin.found}` : null;
}

/**
 * Said to the author wherever they can share a post that carries the warning: the group's email says
 * it too, and nothing we add to their words goes out without their knowing.
 */
export const THIN_ICE_EMAIL_NOTE = 'Gli adds a note about thin ice to the email.';

/**
 * One reading in words, with where it was: `1.5″ (measured), held, north end`. A spot marked only
 * *held* or *didn't hold* is nothing without its place, so one with no name says it was part of the
 * lake, as a sighting does. Figures are to the hundredth, as the warning above them says the same one.
 * `null` for a reading that carries nothing.
 */
export function thicknessReadingLine(
  reading: ThicknessReading & { where?: Where },
  bayNames?: Readonly<Record<string, string>>,
): string | null {
  const words = formatThicknessReading(reading, 2);
  if (words === null || reading.where === undefined) return words;
  const place = describeWhere(reading.where, bayNames);
  if (place) return `${words}, ${place}`;
  return whereCoversBody(reading.where) ? words : `${words}, part of the lake`;
}
