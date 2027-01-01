/**
 * **Thin ice, as a reader sees it on the phone** (D502): the mark for rows that aren't a feed card,
 * the warning for a card saved on the phone before cards carried it, and a reading in words with
 * where it was. The rule and the words are core's (`thinIce.ts`); nothing here decides what is thin.
 */

import {
  type FeedCardData,
  inchesToCm,
  THIN_ICE_INCHES,
  type ThicknessReading,
  type ThicknessSummary,
  type ThinIce,
  type ThinIceContext,
  thinIceLabel,
  thinIceOf,
  type Units,
} from '@skating/core';

/** A row that may say it is thin: worked out by the server, or read from its own readings. */
interface MaybeThin {
  skateEndTime: number;
  thinIce?: ThinIce;
  /** Its author marked thin ice on the map that day (D655): worked out by the server alone. */
  thinIceMarked?: boolean;
  iceThickness?: { readings: readonly ThicknessReading[] };
}

/**
 * The mark on a compact row, `Thin ice: 1.5″`, worded as `buildFeedCardView` words a card's. `null`
 * when there is no warning, which says nothing about the ice (D3).
 */
export function thinIceMarkFor(row: MaybeThin, units: Units): string | null {
  return thinIceLabel({ ...row, thinIce: row.thinIce ?? thinIceOf(row.iceThickness) }, units);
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

/** The author's answers on a report, absent on one from before they were asked. */
export function thinIceContextOf(report: {
  skateEndTime: number;
  thinIceContext?: ThinIceContext;
}): ThinIceContext | undefined {
  return report.thinIceContext;
}
