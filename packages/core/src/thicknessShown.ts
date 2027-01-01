/**
 * **How a thickness is said to somebody reading in inches or in centimeters.** Two rules (D559, D560):
 *
 * - in the unit it was typed in, it is said exactly as it was typed;
 * - in the other one, it is rounded to a step a person can picture.
 *
 * ⚠ **Nothing here decides anything.** The thin-ice warning, the audience and the alerts read the stored
 * centimeters (`thinIce.ts`), and what is shown must never disagree with them. So no rounding here moves
 * a thickness across the 2″ line: under it is never shown as it, and over it is never shown as it either
 * ({@link ShownFigure.nudge}).
 */

import { cmToInches, decimalPoint, inchesToCm, roundTo, type Units } from './units';

/** The figure at or under which a report carries the thin-ice warning, in inches. */
export const THIN_ICE_INCHES = 2;
/** The same line as somebody reading in centimeters is told it. 2″ is 5.08 cm. */
export const THIN_ICE_CM_SHOWN = 5;

/**
 * A stored thickness in inches as every rule reads it: rounded past any drift from the conversion, and
 * finer than anything a skater types.
 */
export const thicknessInches = (cm: number): number => Math.round(cmToInches(cm) * 100) / 100;

// ── The rounding ────────────────────────────────────────────────────────────────────────────────

/**
 * **Which way a converted thickness rounds below {@link THICKNESS_ROUNDING.fineBelow} inches**: `thinner`
 * never says more ice than was found, and `nearest` would say 4.8 cm (1.89″) is 2″ if the line at 2″
 * didn't hold it to 1.75″. The founder's to change, here and nowhere else.
 */
export const THIN_THICKNESS_ROUNDS: 'thinner' | 'nearest' = 'thinner';

/** The steps a converted thickness is shown in. Stated with every other unit's in `UNIT_RULES`. */
export const THICKNESS_ROUNDING = {
  /** Under this many inches a quarter inch is worth saying; from here up, half an inch is enough. */
  fineBelow: 2.5,
  fineInches: 0.25,
  inches: 0.5,
  cm: 1,
} as const;

/** A converted figure: a number on a step, or beside one where the number alone would be untrue. */
export interface ShownFigure {
  n: number;
  /**
   * `over`: a little more than `n`, and rounding to `n` would put it on the 2″ line it is past. `under`:
   * less than the smallest step, where `0` would say there was no ice. `short`: less than `n`, the figure
   * a reader asked for, where the step it's on would say it got there ({@link besideAsked}).
   */
  nudge?: 'over' | 'under' | 'short';
}

/** The step a figure of `n` stands on, in the unit it's shown in. */
const stepAt = (n: number, units: Units): number =>
  units === 'metric'
    ? THICKNESS_ROUNDING.cm
    : n < THICKNESS_ROUNDING.fineBelow
      ? THICKNESS_ROUNDING.fineInches
      : THICKNESS_ROUNDING.inches;

/** The 2″ line, as each reader is shown it. */
const lineIn = (units: Units): number => (units === 'metric' ? THIN_ICE_CM_SHOWN : THIN_ICE_INCHES);

/** One stored thickness, converted: the number shown to somebody who doesn't read the unit it was typed in. */
export function convertedThickness(
  cm: number,
  units: Units,
  rounds: 'thinner' | 'nearest' = THIN_THICKNESS_ROUNDS,
): ShownFigure {
  const inches = thicknessInches(cm);
  const line = lineIn(units);
  if (inches === THIN_ICE_INCHES) return { n: line };
  const size = units === 'metric' ? roundTo(cm, 2) : inches;
  const step = stepAt(size, units);
  const steps = size / step;
  const n =
    (units === 'us' && size < THICKNESS_ROUNDING.fineBelow && rounds === 'thinner'
      ? Math.floor(steps)
      : Math.round(steps)) * step;
  if (inches < THIN_ICE_INCHES && n >= line) return { n: line - step };
  if (inches > THIN_ICE_INCHES && n <= line) return { n: line, nudge: 'over' };
  if (n === 0 && cm > 0) return { n: step, nudge: 'under' };
  return { n };
}

const rank = ({ n, nudge }: ShownFigure) => n + (nudge === 'over' ? 0.01 : nudge ? -0.01 : 0);

/**
 * The two ends of a range, each converted as a number alone is. Two that land on one step are still a
 * range: the lower goes down one, toward thinner, or where it is on its step already, or that would reach
 * nothing, the upper goes up one. Neither goes onto the 2″ line from the side it isn't on: 2 1/4 to 2 3/8 is
 * 6–7 cm, since *5–6 cm* would say the line on a report with no warning.
 */
export function convertedRange(
  minCm: number,
  maxCm: number,
  units: Units,
  rounds?: 'thinner' | 'nearest',
): [ShownFigure, ShownFigure] {
  const [low, high] = [
    convertedThickness(minCm, units, rounds),
    convertedThickness(maxCm, units, rounds),
  ];
  // Less than the smallest step at both ends is one thing to say, and it says both.
  if (minCm >= maxCm || rank(high) > rank(low) || low.nudge === 'under') return [low, high];
  const line = lineIn(units);
  const down = low.n - stepAt(low.n - 0.01, units);
  const up = high.n + stepAt(high.n, units);
  const exact = Math.abs((units === 'metric' ? minCm : cmToInches(minCm)) - low.n) < 1e-3;
  const downOnLine = low.n >= line && down <= line;
  const upOnLine = high.n < line && up >= line;
  return downOnLine || down <= 0 || (exact && !upOnLine) ? [low, { n: up }] : [{ n: down }, high];
}

// ── What was typed ──────────────────────────────────────────────────────────────────────────────

export const THICKNESS_UNITS = ['in', 'cm'] as const;
export type ThicknessUnit = (typeof THICKNESS_UNITS)[number];

/** The unit somebody reading in `units` has a thickness in. */
export const thicknessUnitOf = (units: Units): ThicknessUnit => (units === 'metric' ? 'cm' : 'in');

/**
 * A thickness as its author typed it, kept beside the centimeters: `3 1/4` is 8.255 cm, and nothing in
 * that number says it was a fraction. `low` is the one figure, or a range's lower end.
 */
export interface ThicknessAsTyped {
  unit: ThicknessUnit;
  low: string;
  high?: string;
}

/** The centimeters of a reading: one figure, a range, or a floor. */
export interface ThicknessFigure {
  valueCm?: number;
  minCm?: number;
  maxCm?: number;
  asTyped?: ThicknessAsTyped;
}

/** Each its own number, never by Unicode's own folding: that turns `3½` into `31⁄2`. */
const GLYPHS: Readonly<Record<string, number>> = {
  '¼': 1 / 4,
  '½': 1 / 2,
  '¾': 3 / 4,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '⅛': 1 / 8,
  '⅜': 3 / 8,
  '⅝': 5 / 8,
  '⅞': 7 / 8,
};

/** What a tape measure or a person divides an inch into. Not `3 1/1`, half way to `3 1/16`. */
const DENOMINATORS = new Set([2, 3, 4, 5, 6, 8, 10, 12, 16, 32, 64]);

const DECIMAL = /^(?:\d{1,3}(?:\.\d*)?|\.\d+)$/;
/** A whole number then a space, a hyphen, a plus or *and*; or no whole number at all. */
const FRACTION = /^(?:(\d{1,3})(?:\s+and\s+|\s*\+\s*|\s+|-))?(\d{1,2})\s?[/⁄]\s?(\d{1,2})$/i;
const GLYPH = /^(?:(\d{1,3})(?:\s+and\s+|\s*\+\s*|\s*|-))?([¼½¾⅓⅔⅛⅜⅝⅞])$/i;

/** A bare number as it was typed. */
export interface Figure {
  n: number;
  /** The same number in its own notation, with nothing in it but the number: `3-1/2` is `3 1/2`, `3,5` is `3.5`. */
  text: string;
  /** A plain number, that no one could take for another. */
  decimal: boolean;
}

/** A whole number before a fraction, said once: `03 1/2` is `3 1/2`, and `0 1/2` is `1/2`. */
const wholeText = (whole: string | undefined) => (Number(whole ?? 0) || '').toString();

/** The bare number in the text, or `null` when it isn't one. */
export function readFigure(text: string): Figure | null {
  const pointed = decimalPoint(text);
  if (pointed !== null && DECIMAL.test(pointed)) {
    const [whole = '', part = ''] = pointed.split('.');
    return {
      n: Number(pointed),
      text: `${Number(whole)}${part === '' ? '' : `.${part}`}`,
      decimal: part === '' || pointed === text,
    };
  }
  // Nobody writes a half as zero and a half: `0-1/2` is nothing to a half.
  if (/^0+-/.test(text)) return null;
  const glyph = GLYPH.exec(text);
  if (glyph) {
    return {
      n: Number(glyph[1] ?? 0) + (GLYPHS[glyph[2] as string] as number),
      text: `${wholeText(glyph[1])}${glyph[2]}`,
      decimal: false,
    };
  }
  const fraction = FRACTION.exec(text);
  if (!fraction) return null;
  const [top, bottom] = [Number(fraction[2]), Number(fraction[3])];
  if (top === 0 || top >= bottom || !DENOMINATORS.has(bottom)) return null;
  return {
    n: Number(fraction[1] ?? 0) + top / bottom,
    text: `${wholeText(fraction[1])} ${top}/${bottom}`.trim(),
    decimal: false,
  };
}

const CM_PER_INCH = 2.54;
/** Far finer than anything typed, and coarser than a float's drift. */
const SAME_CM = 1e-6;
const same = (a: number, b: number) => Math.abs(a - b) < SAME_CM;

/** Longer than any thickness is written, and short enough to keep on a report whoever sent it. */
const TYPED_MAX = 16;

/** Does this text say this many centimeters? */
const says = (text: string | undefined, unit: ThicknessUnit, cm: number | undefined): boolean => {
  if (text === undefined || cm === undefined) return text === cm;
  if (text.length > TYPED_MAX) return false;
  const figure = readFigure(text);
  return figure !== null && same(figure.n * (unit === 'in' ? CM_PER_INCH : 1), cm);
};

/**
 * What was typed, as far as it is true of the stored centimeters, spelled our way; `undefined` where it
 * isn't. The number is what every rule reads, so a text that says another one (an older app that changed
 * the number and passed the rest along, or a client making it up) is dropped rather than shown.
 */
export function asTypedOf(figure: ThicknessFigure): ThicknessAsTyped | undefined {
  const typed = figure.asTyped;
  if (typed === undefined || !THICKNESS_UNITS.includes(typed.unit)) return undefined;
  const { unit, low, high } = typed;
  if (typeof low !== 'string' || (high !== undefined && typeof high !== 'string')) return undefined;
  const whole = figure.valueCm !== undefined;
  if (!says(low, unit, figure.valueCm ?? figure.minCm)) return undefined;
  if (!says(high, unit, whole ? undefined : figure.maxCm)) return undefined;
  const spelled = (text: string) => (readFigure(text) as Figure).text;
  return { unit, low: spelled(low), ...(high !== undefined ? { high: spelled(high) } : {}) };
}

/** Is this a size somebody would write as `per` parts of one? */
const wholeParts = (n: number, per: number) => Math.abs(n * per - Math.round(n * per)) < 1e-6 * per;

/**
 * The unit a reading was typed in, where nobody wrote it down. A reading from before it was kept is
 * inches, unless its number can only be centimeters: 8 cm is 3.1496…″, which no one typed.
 */
export function thicknessTypedUnit(figure: ThicknessFigure): ThicknessUnit {
  const typed = asTypedOf(figure);
  if (typed) return typed.unit;
  const ends = [figure.valueCm, figure.minCm, figure.maxCm].filter((cm) => cm !== undefined);
  const inInches = (cm: number) => [100, 64, 12].some((per) => wholeParts(cm / CM_PER_INCH, per));
  if (ends.every(inInches)) return 'in';
  return ends.every((cm) => wholeParts(cm, 100)) ? 'cm' : 'in';
}

// ── The words ───────────────────────────────────────────────────────────────────────────────────

const NUDGES = { over: 'just over ', under: 'under ', short: 'just under ' } as const;
const figureText = ({ n, nudge }: ShownFigure) => `${nudge ? NUDGES[nudge] : ''}${n}`;

/**
 * A converted figure beside the one a reader asked for, *at least 8 cm*: 3″ is 7.62, which falls short of
 * it, and rounds to 8. So it is *just under 8* there, and one that reached it is never shown as less.
 */
function besideAsked(
  shown: ShownFigure,
  cm: number,
  askedCm: number | undefined,
  units: Units,
): ShownFigure {
  const asked = thicknessFloorShown(askedCm, units);
  if (askedCm === undefined || asked === null || shown.nudge === 'under') return shown;
  if (cm < askedCm) return shown.n >= asked ? { n: asked, nudge: 'short' } : shown;
  return shown.n < asked ? { n: shown.n, nudge: 'over' } : shown;
}

const withUnit = (text: string, units: Units) => (units === 'metric' ? `${text} cm` : `${text}″`);

/**
 * The thickness in the reader's unit: `4″`, `3–4″`, `4″+` for a floor, or `8 cm`, `8–10 cm`, `10+ cm`;
 * `null` when the reading has none. As typed where it was typed in that unit, and otherwise converted, on
 * the right side of `askedCm` where a filter's figure is beside it.
 */
export function formatThickness(
  figure: ThicknessFigure,
  units: Units = 'us',
  askedCm?: number,
): string | null {
  const { valueCm, minCm, maxCm } = figure;
  const low = valueCm ?? minCm;
  if (low === undefined) return null;
  const high = valueCm === undefined && maxCm !== minCm ? maxCm : undefined;
  const floor = valueCm === undefined && maxCm === undefined;
  const own = thicknessTypedUnit(figure) === thicknessUnitOf(units);
  const typed = own ? asTypedOf(figure) : undefined;
  const stored = (cm: number) => String(roundTo(units === 'metric' ? cm : cmToInches(cm), 2));

  if (own) {
    const from = typed?.low ?? stored(low);
    if (floor) return units === 'metric' ? `${from}+ cm` : `${from}″+`;
    return withUnit(high === undefined ? from : `${from}–${typed?.high ?? stored(high)}`, units);
  }
  if (high === undefined) {
    const shown = besideAsked(convertedThickness(low, units), low, askedCm, units);
    if (!floor) return withUnit(figureText(shown), units);
    if (shown.nudge === 'over' || shown.nudge === 'short')
      return `${withUnit(figureText(shown), units)} or more`;
    // At least a hair is at least nothing.
    const from = shown.nudge === 'under' ? 0 : shown.n;
    return units === 'metric' ? `${from}+ cm` : `${from}″+`;
  }
  const ends = convertedRange(low, high, units);
  const from = besideAsked(ends[0], low, askedCm, units);
  const to = besideAsked(ends[1], high, askedCm, units);
  // From less than a step to less than a step, or from nothing to it, is under it.
  if (to.nudge === 'under') return withUnit(figureText(to), units);
  const between = from.nudge === undefined && to.nudge === undefined ? '–' : ' to ';
  return withUnit(
    rank(from) === rank(to) ? figureText(from) : `${figureText(from)}${between}${figureText(to)}`,
    units,
  );
}

/**
 * The feed's *thickness at least*, as its box holds it: to a hundredth, so the 3.25 they typed stays, and
 * one set in the other unit isn't rounded to a step the feed isn't held to: at least 8 cm leaves out a 3″
 * report.
 */
export const thicknessFloorShown = (cm: number | undefined, units: Units): number | null =>
  cm === undefined ? null : roundTo(units === 'metric' ? cm : cmToInches(cm), 2);

/**
 * And as it's kept: nothing, once the box is empty or says nothing thicker than no ice. Unrounded, as a
 * reading is: 3.25″ rounded up a hair would leave out the report that says 3 1/4.
 */
export const thicknessFloorCmOf = (typed: number | null, units: Units): number | undefined =>
  typed !== null && Number.isFinite(typed) && typed > 0
    ? units === 'metric'
      ? typed
      : inchesToCm(typed)
    : undefined;
