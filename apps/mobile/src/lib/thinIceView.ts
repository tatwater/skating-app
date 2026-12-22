/**
 * **Thin ice, as a reader sees it on the phone** (D500): the mark for rows that aren't a feed card,
 * the warning for a card saved on the phone before cards carried it, and a reading in words with
 * where it was. The rule and the words are core's (`thinIce.ts`); nothing here decides what is thin.
 */

import {
  describeWhere,
  type FeedCardData,
  formatThicknessReading,
  inchesToCm,
  THIN_ICE_INCHES,
  type ThicknessReading,
  type ThicknessSummary,
  type ThinIce,
  type ThinIceContext,
  thinIceMark,
  thinIceOf,
  type Where,
  whereCoversBody,
} from '@skating/core';

/** A row that may say it is thin: worked out by the server, or read from its own readings. */
interface MaybeThin {
  skateEndTime: number;
  thinIce?: ThinIce;
  iceThickness?: { readings: readonly ThicknessReading[] };
}

/**
 * The mark on a compact row, `Thin ice: 1.5″`, worded as `buildFeedCardView` words a card's. `null`
 * when there is no warning, which says nothing about the ice (D3).
 */
export function thinIceMarkFor(row: MaybeThin): string | null {
  const thin = row.thinIce ?? thinIceOf(row.iceThickness);
  return thin ? thinIceMark(thin) : null;
}

/**
 * The warning as far as a card's `thickness` summary can tell it: the thinnest figure anyone gave.
 * Pokes and a spot that didn't hold aren't in the summary, so those come back with the next fetch.
 */
export function thinIceFromSummary(summary: ThicknessSummary | undefined): ThinIce | null {
  const { minCm, maxCm, readingCount, openEnded, methods } = summary ?? {};
  if (minCm === undefined) return null;
  const method = methods?.[0] ?? 'estimated';
  const reading: ThicknessReading =
    readingCount === 1 && openEnded
      ? { method, minCm }
      : readingCount === 1 && maxCm !== undefined && maxCm > minCm
        ? { method, minCm, maxCm }
        : // Several readings: the thinnest leads, never the span of them all. A floor of zero is a
          // range's (*Under 2″*), and "0″" would say something nobody did.
          minCm === 0 && maxCm !== 0
          ? { method, minCm, maxCm: inchesToCm(THIN_ICE_INCHES) }
          : { method, valueCm: minCm };
  const thin = thinIceOf({ readings: [reading] });
  // The span's top is a thicker reading's, unless it is one range's own.
  const thicker =
    readingCount !== 1 && maxCm !== undefined && maxCm > inchesToCm(THIN_ICE_INCHES) + 0.01;
  return thin && thicker ? { ...thin, throughout: false } : thin;
}

/**
 * A card read back from the phone's cache, with its warning. One saved before cards carried
 * `thinIce` gets it from its thickness summary, so thin ice read offline is still marked.
 */
export function withThinIce(card: FeedCardData): FeedCardData {
  if (card.thinIce) return card;
  const thinIce = thinIceFromSummary(card.thickness);
  return thinIce ? { ...card, thinIce } : card;
}

/**
 * One reading in words, with where it was: `1.5″ (measured), held, north end`. A spot marked only
 * *held* or *didn't hold* is nothing without its place, so one that can't be named says it was part
 * of the lake, as a sighting does. `null` for a reading that carries nothing.
 */
export function thicknessReadingLine(
  reading: ThicknessReading & { where?: Where },
  bayNames?: Readonly<Record<string, string>>,
): string | null {
  const words = formatThicknessReading(reading);
  if (words === null || reading.where === undefined) return words;
  const place = describeWhere(reading.where, bayNames);
  if (place) return `${words}, ${place}`;
  return whereCoversBody(reading.where) ? words : `${words}, part of the lake`;
}

/** The author's answers on a report, absent on one from before they were asked. */
export function thinIceContextOf(report: {
  skateEndTime: number;
  thinIceContext?: ThinIceContext;
}): ThinIceContext | undefined {
  return report.thinIceContext;
}
