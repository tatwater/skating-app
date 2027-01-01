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

import { THICKNESS_METHOD_LABELS, type ThicknessReading } from './reportView';
import { asTypedOf, formatThickness, type ThicknessFigure } from './thicknessShown';
import { MEASURED_ONCE, warnedReading } from './thinIce';
import { THICKNESS_METHODS, type ThicknessMethod } from './types';
import type { Units } from './units';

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
 * warning says already (D704). The warned-of reading stays in it with the others: a thicker figure left by
 * itself beside the warning would read as the lake's.
 */
export function thicknessForCard(
  iceThickness: { readings: readonly ThicknessReading[] } | undefined,
): ThicknessFound[] {
  const warned = warnedReading(iceThickness);
  const others = iceThickness?.readings.filter((reading) => reading !== warned) ?? [];
  return warned !== undefined && thicknessFoundOf({ readings: others }).length === 0
    ? []
    : thicknessFoundOf(iceThickness);
}

/** How it was found, and how many times. */
const HOW: Record<ThicknessMethod, (count: number) => string> = {
  measured: (n) => (n === 1 ? MEASURED_ONCE : `${n} measurements`),
  estimated: (n) => (n === 1 ? 'estimated' : `${n} estimates`),
  poke: (n) => (n === 1 ? 'one poke test' : `${n} poke tests`),
  told: () => THICKNESS_METHOD_LABELS.told,
};

/** One way's figure and how it was found, or `null` where there's nothing to say of it. */
function label({ method, count, figure, pokes }: ThicknessFound, units: Units): string | null {
  const how = HOW[method](count);
  if (pokes !== undefined) {
    const [few, many] = pokes;
    return `${few === many ? few : `${few}–${many}`} ${many === 1 ? 'poke' : 'pokes'} · ${how}`;
  }
  const words = figure === undefined ? null : formatThickness(figure, units);
  if (words === null) return null;
  return `${method === 'estimated' || method === 'poke' ? 'about ' : ''}${words} · ${how}`;
}

/** The chips of a card, what was measured first. */
export const thicknessLabels = (
  found: readonly ThicknessFound[] | undefined,
  units: Units = 'us',
): string[] => (found ?? []).flatMap((one) => label(one, units) ?? []);
