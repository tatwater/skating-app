import { cmToInches, roundTo, type ThicknessMethod } from '@skating/core';
import { clock, dayMonth, utcDayMonth } from '../../../shell/timeWords';

/**
 * **How the flag handler and *Around it* write a time, a distance, a thickness and a count** — pure,
 * each one rule, so a property test can hold it. Imperial on screen (D25); a time is the console
 * reader's own zone unless a story pins one.
 */

export { isoDay as dayKey, weekdayDayMonth as dayLabel } from '../../../shell/timeWords';
/** "15:40", "10 Oct", "Sun 11 Oct" and a local day's key: the console's one formatter (`shell/timeWords`). */
export { clock, dayMonth };

/** "10 Oct 18:02". */
export const dayTime = (at: number, timeZone?: string): string =>
  `${dayMonth(at, timeZone)} ${clock(at, timeZone)}`;

/**
 * A `weatherDays.dayMs` (UTC midnight of the lake's own date) as "9 Oct": the lake's date, read in
 * UTC, never in the viewer's zone (which would show the day before west of Greenwich).
 */
export const lakeDayMonth = utcDayMonth;

/** A skate's time: "15:40–17:05", or "08:40" when only its end is known. */
export function skateTimes(start: number | null, end: number, timeZone?: string): string {
  if (start === null || start >= end) return clock(end, timeZone);
  return `${clock(start, timeZone)}–${clock(end, timeZone)}`;
}

/** A skate's day and time, for a head: "10 Oct 15:40–17:05". */
export const skateSpan = (start: number | null, end: number, timeZone?: string): string =>
  `${dayMonth(end, timeZone)} ${skateTimes(start, end, timeZone)}`;

/** A thickness in inches, one decimal, no unit: "3.5" (the unit sits in its own slot). */
export const inchesFigure = (cm: number): string => String(roundTo(cmToInches(cm), 1));

/** "1st", "2nd", "3rd", "4th", "11th", "22nd". */
export function ordinal(n: number): string {
  const whole = Math.max(0, Math.floor(n));
  const mod100 = whole % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${whole}th`;
  switch (whole % 10) {
    case 1:
      return `${whole}st`;
    case 2:
      return `${whole}nd`;
    case 3:
      return `${whole}rd`;
    default:
      return `${whole}th`;
  }
}

/** A count a read may have stopped short on: "14", or "400+" as a floor. */
export const countWords = (c: { count: number; capped: boolean }): string =>
  `${c.count.toLocaleString('en-US')}${c.capped ? '+' : ''}`;

/** One stored thickness reading, as core's validator shapes it. */
export type Reading = {
  valueCm?: number;
  minCm?: number;
  maxCm?: number;
  method: ThicknessMethod;
};

/** A reading's centimeters: its value, a range's middle, a floor's floor; `null` for none. */
export function readingCm(r: Reading): number | null {
  if (r.valueCm !== undefined) return r.valueCm;
  if (r.minCm !== undefined) return r.maxCm === undefined ? r.minCm : (r.minCm + r.maxCm) / 2;
  return null;
}

/**
 * The mean of a report's **measured** readings, in cm, or `null` when it measured nothing — an
 * estimate or a poke never counts as measured (D160's rule, *Around it*'s).
 */
export function measuredMeanCm(
  thickness: { readings: readonly Reading[] } | null | undefined,
): number | null {
  const cms = (thickness?.readings ?? [])
    .filter((r) => r.method === 'measured')
    .map(readingCm)
    .filter((c): c is number => c !== null);
  if (cms.length === 0) return null;
  return cms.reduce((a, b) => a + b, 0) / cms.length;
}
