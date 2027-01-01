/**
 * **The thickness on a report's card** (D628): what its author found, how they found it and how few times,
 * in the reader's units: `3″ · measured once`, `3–4″ · 3 measurements`, `about 3″ · estimated`.
 *
 * ⚠ **The author's number and nothing of ours (D3).** It is never held up against a line, never called
 * good, solid or enough, and never drawn in a color that says so. How many times is always said, since one
 * hole in a whole lake is very little to go on. A guess, a pole and somebody else's figure are each said
 * apart from what was measured, never in one range with it.
 *
 * A report with the thin-ice warning (`thinIceMark`) has that first. Beside it, where there's any reading
 * but the one the warning is of, is all that was found, thinnest first (D704).
 */

import {
  formatThicknessReading,
  guessed,
  THICKNESS_METHOD_LABELS,
  type ThicknessReading,
} from './reportView';
import { onlyHeld } from './thicknessOffIce';
import { asTypedOf, formatThickness, type ThicknessFigure } from './thicknessShown';
import { warnedReading } from './thinIce';
import { THICKNESS_METHODS, type ThicknessMethod } from './types';
import type { Units } from './units';
import { describeWhere, unnamedSpot, type Where } from './where';

/** One way the ice was checked: how many times, and from the thinnest found that way to the thickest. */
export interface ThicknessFound {
  method: ThicknessMethod;
  count: number;
  figure?: ThicknessFigure;
  /** The fewest and the most pokes a hole took. */
  pokes?: [number, number];
}

const given = (cm: number | undefined): cm is number => cm !== undefined && Number.isFinite(cm);

/** The readings with a figure, from thinnest to thickest: as one figure where they're the same. */
function span(readings: readonly ThicknessReading[]): ThicknessFigure | undefined {
  const ends = readings.flatMap((reading) => {
    const low = reading.valueCm ?? reading.minCm;
    if (!given(low)) return [];
    const high = reading.valueCm ?? reading.maxCm;
    const typed = asTypedOf(reading);
    return [
      {
        low,
        high: given(high) ? high : undefined,
        unit: typed?.unit,
        lowText: typed?.low,
        highText: typed?.high ?? typed?.low,
      },
    ];
  });
  const [first] = ends;
  if (first === undefined) return undefined;
  const least = ends.reduce((a, b) => (b.low < a.low ? b : a));
  // *At least 4″* has no top, so neither has what it's one of.
  if (ends.some((e) => e.high === undefined)) {
    return {
      minCm: least.low,
      ...(least.unit && least.lowText ? { asTyped: { unit: least.unit, low: least.lowText } } : {}),
    };
  }
  const most = ends.reduce((a, b) => ((b.high as number) > (a.high as number) ? b : a));
  const low = least.unit && least.lowText ? { unit: least.unit, low: least.lowText } : undefined;
  if (least.low === most.high) return { valueCm: least.low, ...(low ? { asTyped: low } : {}) };
  return {
    minCm: least.low,
    maxCm: most.high as number,
    // As they typed it only where both ends are in the one unit.
    ...(low && most.unit === low.unit && most.highText
      ? { asTyped: { ...low, high: most.highText } }
      : {}),
  };
}

/** What a report found of how thick it was, a way at a time. Whether a spot held says nothing of that. */
export function thicknessFoundOf(
  iceThickness: { readings: readonly ThicknessReading[] } | undefined,
): ThicknessFound[] {
  const readings = iceThickness?.readings ?? [];
  return THICKNESS_METHODS.flatMap((method): ThicknessFound[] => {
    const mine = readings.filter((r) => r.method === method);
    // A poke test that was counted is its count, and any figure with it a guess at what that means. One with
    // only a figure is told apart from those, or a count would seem to rest on it.
    const counted = mine.flatMap((r) =>
      method === 'poke' && given(r.pokeCount) ? [r.pokeCount] : [],
    );
    const figured = mine.filter(
      (r) => given(r.valueCm ?? r.minCm) && !(method === 'poke' && given(r.pokeCount)),
    );
    const figure = span(figured);
    return [
      ...(counted.length > 0
        ? [
            {
              method,
              count: counted.length,
              pokes: [Math.min(...counted), Math.max(...counted)] as [number, number],
            },
          ]
        : []),
      ...(figure !== undefined ? [{ method, count: figured.length, figure }] : []),
    ];
  });
}

/**
 * What a card says of it: all that was found, or nothing where the one thing found is what the thin-ice
 * warning says already (D704). The warned-of reading is in it with the others, and the way it was found comes
 * first: a thicker figure left by itself beside the warning would read as the lake's. So with a spot that
 * didn't hold and nobody gave a figure for, the warning stands alone.
 */
export function thicknessForCard(
  iceThickness: { readings: readonly ThicknessReading[] } | undefined,
): ThicknessFound[] {
  const warned = warnedReading(iceThickness);
  const found = thicknessFoundOf(iceThickness);
  if (warned === undefined) return found;
  const others = iceThickness?.readings.filter((reading) => reading !== warned) ?? [];
  const [own] = thicknessFoundOf({ readings: [warned] });
  if (own === undefined || thicknessFoundOf({ readings: others }).length === 0) return [];
  const isOwn = (one: ThicknessFound) =>
    one.method === own.method && (one.pokes === undefined) === (own.pokes === undefined);
  return [...found.filter(isOwn), ...found.filter((one) => !isOwn(one))];
}

/** How many times, as a plain count: for a way found more than once, or beside another. */
const COUNTED: Record<ThicknessMethod, (count: number) => string> = {
  measured: (n) => `${n} ${n === 1 ? 'measurement' : 'measurements'}`,
  estimated: (n) => `${n} ${n === 1 ? 'estimate' : 'estimates'}`,
  poke: (n) => `${n} ${n === 1 ? 'poke test' : 'poke tests'}`,
  told: (n) => `${n} ${THICKNESS_METHOD_LABELS.told}`,
};
/** The one time, by itself. */
const ONCE: Record<ThicknessMethod, string> = {
  measured: 'measured once',
  estimated: THICKNESS_METHOD_LABELS.estimated,
  poke: 'one poke test',
  told: THICKNESS_METHOD_LABELS.told,
};
/** How it was found, and how many times. */
const howOften = (method: ThicknessMethod, count: number): string =>
  count === 1 ? ONCE[method] : COUNTED[method](count);

/** One way's figure and how it was found, or `null` where there's nothing to say of it. */
function label(
  { method, count, figure, pokes }: ThicknessFound,
  units: Units,
  askedCm: number | undefined,
): string | null {
  const how = howOften(method, count);
  if (pokes !== undefined) {
    const [few, many] = pokes;
    return `${few === many ? few : `${few}–${many}`} ${many === 1 ? 'poke' : 'pokes'} · ${how}`;
  }
  const words = figure === undefined ? null : formatThickness(figure, units, askedCm);
  if (words === null) return null;
  return `${guessed(method, words)} · ${how}`;
}

/** The chips of a card, what was measured first. `askedCm`: the filter's figure the card is listed under. */
export const thicknessLabels = (
  found: readonly ThicknessFound[] | undefined,
  units: Units = 'us',
  askedCm?: number,
): string[] => (found ?? []).flatMap((one) => label(one, units, askedCm) ?? []);

/**
 * **What stands under a report's readings** (D715), in the card's own words: how few there were, always, a way
 * at a time. `Measured once`, `3 measurements`, `Estimated`, `1 measurement, 1 estimate`. A spot that only held,
 * or didn't, was no measurement of anything, and is counted as a spot.
 *
 * The readings above it each say where they were, so it doesn't again. Where none of them can, what the author
 * said of all of them is here: `3 measurements, all in one place`. It says how little a figure may stand
 * for, so it never adds them up into a claim about the lake (D3). `null` with none, and for the one spot that
 * held or didn't whose own line has said that's what it is (`Held, Mill Cove, at one spot`).
 */
export function thicknessCountLine(
  iceThickness:
    | {
        readings: readonly (ThicknessReading & { where?: Where })[];
        scope?: 'everywhere_tested' | 'at_spot';
      }
    | undefined,
  bayNames?: Readonly<Record<string, string>>,
): string | null {
  const readings = (iceThickness?.readings ?? []).filter((r) => formatThicknessReading(r) !== null);
  const figured = readings.filter((r) => given(r.valueCm ?? r.minCm) || given(r.pokeCount));
  const spots = readings.length - figured.length;
  const ways = THICKNESS_METHODS.flatMap((method) => {
    const count = figured.filter((r) => r.method === method).length;
    return count > 0 ? [{ method, count }] : [];
  });
  const counts = [
    ...ways.map(({ method, count }) => COUNTED[method](count)),
    ...(spots > 0 ? [`${spots} ${spots === 1 ? 'spot' : 'spots'}`] : []),
  ].join(', ');
  if (counts === '') return null;
  const placed = readings.some((r) => r.where && describeWhere(r.where, bayNames) !== '');
  // Where the author tested says nothing of a figure somebody else gave them, nor of a spot.
  if (
    !placed &&
    iceThickness?.scope === 'everywhere_tested' &&
    spots === 0 &&
    !readings.some((r) => r.method === 'told')
  )
    return `${counts}, everywhere they tested`;
  if (readings.length > 1)
    return !placed && iceThickness?.scope === 'at_spot' ? `${counts}, all in one place` : counts;
  const [only] = ways;
  if (only === undefined && placed && unnamedSpot(readings[0]?.where) !== undefined) return null;
  const once = only === undefined ? 'one spot' : ONCE[only.method];
  return `${once.charAt(0).toUpperCase()}${once.slice(1)}`;
}

/**
 * A reading named by its figure, for its *where* to be told from another's: "Same place as the 4.5″
 * measurement". The method and the skater's word stay off it, unless the word is all there is.
 */
export function readingLabel(reading: ThicknessReading, units: Units = 'us'): string {
  if (onlyHeld(reading)) return reading.supportable ? 'Spot that held' : 'Spot that didn’t hold';
  const figure = readingFigure(reading, units);
  return figure === null ? 'New measurement' : `${figure} measurement`;
}

/** What a reading came to and nothing else (*4.5″*, *3 pokes*, *Held*); `null` with nothing in it yet. */
export function readingFigure(reading: ThicknessReading, units: Units = 'us'): string | null {
  if (onlyHeld(reading)) return reading.supportable ? 'Held' : 'Didn’t hold';
  const { supportable: _word, ...figure } = reading;
  const text = formatThicknessReading(figure, units);
  const method = ` (${THICKNESS_METHOD_LABELS[reading.method]})`;
  return text?.endsWith(method)
    ? text.slice(0, -method.length).replace(/(^|, )about /, '$1')
    : text;
}
