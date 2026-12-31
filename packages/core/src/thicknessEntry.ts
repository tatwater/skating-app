import {
  asTypedOf,
  formatThickness,
  readFigure,
  type ThicknessAsTyped,
  type ThicknessFigure,
  type ThicknessUnit,
  thicknessTypedUnit,
  thicknessUnitOf,
} from './thicknessShown';
import type { ThicknessMethod } from './types';
import { cmToInches, inchesToCm, roundTo, type Units } from './units';

/**
 * **What a person typed for a thickness, as a number or a range.** A tape measure is read in
 * fractions, so `3 1/2`, `3-1/2`, `3½` and `3/4` are as much a number here as `3.5` is, with or
 * without the inch mark. A number with no unit is in the unit the box asks for, which is the one its
 * reader picked, and one with a unit is in that. Several spots are told as a range, `3-4` or `3 to 4`,
 * and a floor as `4+`, `at least 4` or `4 or more`.
 *
 * It reads only what can be meant one way. Anything else is `unread` rather than guessed at, since a
 * thickness that came out different from the one typed is worse than none (D3): `11/2` is as likely a
 * dropped space as five and a half, `4-3` is a slip in one end or the other, and an exponent or a sign
 * is a slip. `3,5` is 3.5, and said back; `3, 5` is a list, and `3,125` is either of two numbers a thousand
 * times apart. More than three figures before the point isn't lake ice in inches or in centimeters.
 */
export type ThicknessEntry =
  | { kind: 'empty' }
  | {
      kind: 'read';
      cm: number;
      inches: number;
      /** The number as it was typed, with nothing else in it. */
      text: string;
      unit: ThicknessUnit;
      /** Typed as the plain number it is, so there is nothing to say back. */
      plain: boolean;
    }
  /** Two ends, or the lower one alone: *at least*. */
  | { kind: 'range'; min: ThicknessEnd; max?: ThicknessEnd; unit: ThicknessUnit }
  | { kind: 'unread' };

export interface ThicknessEnd {
  cm: number;
  inches: number;
  text: string;
}

const UNIT = /\s*(?:(in\.?|inch(?:es)?|"|″|”|'')|(cm\.?|centimet(?:er|re)s?))$/i;

/** A figure and the unit written after it, if one was. */
interface Measure {
  figure: number;
  text: string;
  decimal: boolean;
  unit?: ThicknessUnit;
}
function measureIn(text: string): Measure | null {
  const unit = UNIT.exec(text);
  const read = readFigure(unit ? text.slice(0, unit.index) : text);
  if (read === null) return null;
  return {
    figure: read.n,
    text: read.text,
    decimal: read.decimal,
    ...(unit === null ? {} : { unit: unit[2] !== undefined ? 'cm' : 'in' }),
  };
}

const endOf = ({ figure, text }: Measure, unit: ThicknessUnit): ThicknessEnd =>
  unit === 'cm'
    ? { cm: figure, inches: cmToInches(figure), text }
    : { cm: inchesToCm(figure), inches: figure, text };

/** What stands between the two ends of a range. */
const BETWEEN = /[-–—]|to/gi;

/**
 * Two ends, whichever hyphen parts them: `3-3-1/2` is three to three and a half. A mark or a unit
 * after either end is both ends', and two that differ are no range anyone meant.
 */
function rangeIn(text: string, asked: ThicknessUnit): ThicknessEntry | null {
  const found: ThicknessEntry[] = [];
  for (const between of text.matchAll(BETWEEN)) {
    const before = text.slice(0, between.index);
    // The *to* in *into* is no range's.
    if (/^to$/i.test(between[0]) && /[a-z]$/i.test(before)) continue;
    const low = measureIn(before.trim());
    const high = measureIn(text.slice(between.index + between[0].length).trim());
    if (low === null || high === null) continue;
    if (low.unit !== undefined && high.unit !== undefined && low.unit !== high.unit) continue;
    if (low.figure > high.figure) continue;
    const unit = low.unit ?? high.unit ?? asked;
    const [min, max] = [endOf(low, unit), endOf(high, unit)];
    // From three to three is three.
    found.push(
      low.figure === high.figure
        ? { kind: 'read', ...min, unit, plain: false }
        : { kind: 'range', min, max, unit },
    );
  }
  return found.length === 1 ? (found[0] as ThicknessEntry) : null;
}

const AT_LEAST = /^at\s+least\s+(.+)$/i;
/** `4+`, `4 or more`, with the unit before it or after: `4 in or more`, `4+ in`. */
const OR_MORE = /^(.+?)(?:\s*\+|\s+or\s+more)\s*([a-z."″”']*)$/i;

/** A floor with nothing over it, said once: `at least 4+` is a slip. */
function floorIn(text: string, asked: ThicknessUnit): ThicknessEntry | null {
  const more = OR_MORE.exec(text);
  const said = AT_LEAST.exec(text)?.[1] ?? (more && `${more[1]} ${more[2]}`.trim());
  const measure = said ? measureIn(said) : null;
  if (!measure) return null;
  const unit = measure.unit ?? asked;
  return { kind: 'range', min: endOf(measure, unit), unit };
}

/** What was typed, in a box that asks for `units`. */
export function readThicknessEntry(typed: string, units: Units = 'us'): ThicknessEntry {
  const text = typed.trim();
  const asked = thicknessUnitOf(units);
  if (text === '') return { kind: 'empty' };
  // A number first: `3-1/2` is three and a half, not three to a half, and `2 + 1/2` is no floor.
  const measure = measureIn(text);
  if (measure !== null) {
    const unit = measure.unit ?? asked;
    return {
      kind: 'read',
      ...endOf(measure, unit),
      unit,
      plain: measure.unit === undefined && measure.decimal,
    };
  }
  return floorIn(text, asked) ?? rangeIn(text, asked) ?? { kind: 'unread' };
}

/**
 * What the one box says, as a reading holds it: the centimeters every rule reads, and beside them the
 * figure as it was typed, for whoever reads in that unit. `undefined` when it says no thickness.
 */
export function thicknessFigureOf(entry: ThicknessEntry): ThicknessFigure | undefined {
  if (entry.kind === 'read')
    return { valueCm: entry.cm, asTyped: { unit: entry.unit, low: entry.text } };
  if (entry.kind !== 'range') return undefined;
  return {
    minCm: entry.min.cm,
    ...(entry.max ? { maxCm: entry.max.cm } : {}),
    asTyped: {
      unit: entry.unit,
      low: entry.min.text,
      ...(entry.max ? { high: entry.max.text } : {}),
    },
  };
}

/**
 * What the two boxes of a range say between them. *At most* alone is a range from zero: a top with no
 * floor is refused as no range. Two ends in two units are kept as the centimeters they are.
 */
export function thicknessRangeOf(
  { min, max }: Pick<ThicknessBoxes, 'min' | 'max'>,
  units: Units = 'us',
): ThicknessFigure | undefined {
  const [low, high] = [readThicknessEntry(min, units), readThicknessEntry(max, units)];
  const lo = low.kind === 'read' ? low : undefined;
  const hi = high.kind === 'read' ? high : undefined;
  const unit = (lo ?? hi)?.unit;
  if (unit === undefined) return undefined;
  return {
    minCm: lo?.cm ?? 0,
    ...(hi ? { maxCm: hi.cm } : {}),
    ...(hi === undefined || hi.unit === unit
      ? { asTyped: { unit, low: lo?.text ?? '0', ...(hi ? { high: hi.text } : {}) } }
      : {}),
  };
}

/**
 * What the boxes `mode` shows say, once they can all be read ({@link thicknessBoxesUnread}). A box still
 * holding what it opened on is the reading's own figure (`opened`), to the last decimal: an older row is
 * shown to the hundredth, and 1.996″ must not become 2″ because its other end was corrected.
 */
export function thicknessInBoxes(
  mode: ThicknessMode,
  { value, min, max }: ThicknessBoxes,
  units: Units,
  opened: ThicknessFigure = {},
): ThicknessFigure | undefined {
  if (mode === 'spot') return undefined;
  if (mode !== 'range')
    return value !== '' && value === thicknessBoxText(opened, units)
      ? figureAlone(opened)
      : thicknessFigureOf(readThicknessEntry(value, units));
  const range = thicknessRangeOf({ min, max }, units);
  if (range === undefined) return undefined;
  const ends = thicknessEndTexts(opened, units);
  return figureAlone({
    ...range,
    ...(min !== '' && min === ends.min ? { minCm: opened.minCm as number } : {}),
    ...(max !== '' && max === ends.max ? { maxCm: opened.maxCm as number } : {}),
  });
}

/** The figure and nothing else of the reading it came in, said as typed only where that's still true. */
function figureAlone(figure: ThicknessFigure): ThicknessFigure {
  const { valueCm, minCm, maxCm } = figure;
  const asTyped = asTypedOf(figure);
  return {
    ...(valueCm !== undefined ? { valueCm } : {}),
    ...(minCm !== undefined ? { minCm } : {}),
    ...(maxCm !== undefined ? { maxCm } : {}),
    ...(asTyped !== undefined ? { asTyped } : {}),
  };
}

/** What a thickness box asks for, spelled out and short. */
export const THICKNESS_BOX_UNIT: Record<Units, { name: string; short: string }> = {
  us: { name: 'inches', short: 'in' },
  metric: { name: 'centimeters', short: 'cm' },
};

const NAMES_UNIT = /in(?:\b|ch)|cm|centi|["″”]|''/i;

/**
 * The unit to set beside what's typed: a placeholder says it only until the first digit, and then nothing
 * would. `null` for an empty box, whose placeholder still does, and for text with a unit of its own.
 */
export const thicknessUnitBeside = (typed: string, units: Units): string | null =>
  typed.trim() === '' || NAMES_UNIT.test(typed) ? null : THICKNESS_BOX_UNIT[units].short;

const UNREAD = 'We couldn’t read that as a thickness, so it isn’t on your report yet.';
const UNREAD_TRY: Record<Units, { one: string; range: string }> = {
  us: {
    one: 'Try inches, like 3.5 or 3 1/2.',
    range: 'For a range, put the smaller number first, like 3-4.',
  },
  metric: {
    one: 'Try centimeters, like 8 or 8.5.',
    range: 'For a range, put the smaller number first, like 8-10.',
  },
};
/** A range typed into one of the two boxes that are one already. */
export const ONE_NUMBER_EACH = 'One number in each box, please: this one isn’t on your report yet.';

/** What the box says of text it can't read. */
export const unreadThicknessWords = (ranges: boolean, units: Units = 'us'): string => {
  const { one, range } = UNREAD_TRY[units];
  return [UNREAD, one, ...(ranges ? [range] : [])].join(' ');
};

/** What the box took the text to mean, in its own unit, when that isn't the text itself. */
function saidBack(entry: ThicknessEntry, units: Units): string | null {
  if (entry.kind === 'empty' || entry.kind === 'unread') return null;
  if (entry.kind === 'read' && entry.plain) return null;
  // Typed in the other unit, it's what readers of this one will see.
  if (entry.unit !== thicknessUnitOf(units)) {
    const shown = formatThickness(thicknessFigureOf(entry) as ThicknessFigure, units) as string;
    // `3″+` in a sentence; *just over 2″ or more* is one already.
    return `That’s ${/\+/.test(shown) ? `at least ${shown.replace('+', '')}` : shown}.`;
  }
  // As its readers will see it (`thicknessAsTyped`): 3/8 isn't 0.38 to anyone who drilled it.
  const n = (end: ThicknessEnd) => end.text;
  const mark = units === 'metric' ? ' cm' : '″';
  if (entry.kind === 'read') return `That’s ${n(entry)}${mark}.`;
  return entry.max
    ? `That’s ${n(entry.min)} to ${n(entry.max)}${mark}.`
    : `That’s at least ${n(entry.min)}${mark}.`;
}

/**
 * What a thickness box says about the text in it: that it can't be read, or what it was taken to mean
 * when that isn't the text itself. `ranges` is the one box for the figure, where a range or a floor may
 * be typed; the two ends of a range are a number each.
 */
export function thicknessTyped(
  typed: string,
  ranges: boolean,
  units: Units = 'us',
): { unread: boolean; says: string | null } {
  const entry = readThicknessEntry(typed, units);
  if (entry.kind === 'range' && !ranges) return { unread: true, says: ONE_NUMBER_EACH };
  if (entry.kind === 'unread') return { unread: true, says: unreadThicknessWords(ranges, units) };
  return { unread: false, says: saidBack(entry, units) };
}

/** A figure's ends as text, and the unit after them where it isn't the box's own. */
function boxFigure(figure: ThicknessFigure, units: Units) {
  const unit = thicknessTypedUnit(figure);
  const typed: ThicknessAsTyped | undefined = asTypedOf(figure);
  const text = (cm: number) => String(roundTo(unit === 'cm' ? cm : cmToInches(cm), 2));
  const low = figure.valueCm ?? figure.minCm;
  return {
    low: low === undefined ? '' : (typed?.low ?? text(low)),
    high: figure.maxCm === undefined ? '' : (typed?.high ?? text(figure.maxCm)),
    after: unit === thicknessUnitOf(units) ? '' : ` ${unit}`,
  };
}

/**
 * A thickness as the one box holds it: `4`, `3–4`, `4+`, and `8 cm` in a box that asks for inches. It's
 * what was typed and never a conversion of it, so {@link readThicknessEntry} takes each back to the same
 * centimeters, whichever unit it's opened in.
 */
export function thicknessBoxText(figure: ThicknessFigure, units: Units = 'us'): string {
  const { low, high, after } = boxFigure(figure, units);
  if (low === '') return '';
  if (figure.valueCm !== undefined) return `${low}${after}`;
  return high === '' ? `${low}+${after}` : `${low}–${high}${after}`;
}

/** A range's two ends as its two boxes hold them, as {@link thicknessBoxText} holds one. */
export function thicknessEndTexts(
  figure: ThicknessFigure,
  units: Units = 'us',
): Pick<ThicknessBoxes, 'min' | 'max'> {
  if (figure.valueCm !== undefined) return { min: '', max: '' };
  const { low, high, after } = boxFigure(figure, units);
  return { min: low && `${low}${after}`, max: high && `${high}${after}` };
}

/** What the boxes hold: the one for a number or a range, and the two ends' own. */
export interface ThicknessBoxes {
  value: string;
  min: string;
  max: string;
}

/**
 * Boxes typed in one unit, in ones that ask for the other: a draft from before its author changed their
 * units, or finished on a phone set the other way. A number with no unit gets the one it was typed in, so
 * `3.5` never turns from inches into centimeters. Text that can't be read has no number to protect.
 */
export function thicknessBoxesIn<B extends ThicknessBoxes>(boxes: B, was: Units, now: Units): B {
  if (was === now) return boxes;
  const said = (box: string) => {
    const entry = readThicknessEntry(box, was);
    if (entry.kind === 'empty' || entry.kind === 'unread') return box;
    return thicknessBoxText(thicknessFigureOf(entry) as ThicknessFigure, now);
  };
  return { ...boxes, value: said(boxes.value), min: said(boxes.min), max: said(boxes.max) };
}

/**
 * The boxes once their author goes from one way of entering it to the other, so what they typed goes
 * along and nothing they had replaced or cleared comes back. Text that can't be read goes as it was
 * typed, still to be put right: read as blank, it would leave half a range nobody typed.
 *
 * One number is neither end of a range, so it waits in `value` while the two boxes are empty and is there
 * to go back to. Typing in either box replaces it: the caller drops `value` then.
 */
export function carryThicknessBoxes(
  { value, min, max }: ThicknessBoxes,
  from: 'one' | 'two',
  units: Units = 'us',
): ThicknessBoxes {
  if (from === 'one') {
    const entry = readThicknessEntry(value, units);
    if (entry.kind === 'unread') return { value, min: value, max: '' };
    if (entry.kind !== 'range') return { value, min: '', max: '' };
    return { value, ...thicknessEndTexts(thicknessFigureOf(entry) as ThicknessFigure, units) };
  }
  if ([min, max].some((end) => thicknessTyped(end, false, units).unread)) {
    const typed = [min, max].map((end) => end.trim()).filter((end) => end !== '');
    return { value: typed.join('–'), min, max };
  }
  const range = thicknessRangeOf({ min, max }, units);
  return { value: range === undefined ? value : thicknessBoxText(range, units), min, max };
}

/** How a reading is being entered: one box, two, a poke count with a guess, or no figure at all. */
export type ThicknessMode = 'single' | 'range' | 'poke' | 'spot';

/** A reading's boxes, in full: which are shown, and what each holds. */
export interface TypedBoxes extends ThicknessBoxes {
  mode: ThicknessMode;
  /** What the number is; while *Pokes* is open, what it was before. */
  method: ThicknessMethod;
  pokes: string;
  /** The units the boxes asked for as they were typed in. Absent on a draft from before there was a choice: US. */
  units?: Units;
}

const filled = (box: string) => box.trim() !== '';

/**
 * Do the boxes hold something the reading they make doesn't, with nothing wrong in it: a number behind
 * *A range* left empty or *No number*, a count behind a figure, that the number under *Pokes* was
 * measured, or somebody else's? Kept with a draft, or going back would find it gone.
 */
export function thicknessWaiting({ mode, method, value, min, max, pokes }: TypedBoxes): boolean {
  if (mode === 'poke') return (method === 'measured' || method === 'told') && filled(value);
  if (filled(pokes)) return true;
  if (mode === 'spot') return [value, min, max].some(filled);
  return mode === 'range' && filled(value) && !filled(min) && !filled(max);
}

/**
 * Is there a thickness in the boxes they're answering in? One left behind *No number* or an empty range
 * is only waiting there, and isn't their answer.
 */
export function thicknessAnswerTyped({ mode, value, min, max }: TypedBoxes): boolean {
  if (mode === 'spot') return false;
  return mode === 'range' ? filled(min) || filled(max) : filled(value);
}

/** Longer than this and what they typed isn't said back whole. */
const QUOTED_MAX_CHARS = 24;

/** What's waiting, as it's named: the thickness it reads as, else the text as they typed it. */
function waitingThickness(typed: string, units?: Units): string {
  const figure = thicknessFigureOf(readThicknessEntry(typed, units));
  if (figure !== undefined) {
    // In the unit they typed it in, whichever the box asked for: it's their own number.
    const typedIn = thicknessTypedUnit(figure) === 'cm' ? 'metric' : 'us';
    return `The ${formatThickness(figure, typedIn)} you typed`;
  }
  const text = typed.trim();
  return text.length > QUOTED_MAX_CHARS ? 'What you typed' : `The “${text}” you typed`;
}

/**
 * Said while a thickness they typed is out of sight and off the report, one nobody could read
 * included; `null` when none is.
 */
export function thicknessWaitingWords(boxes: TypedBoxes): string | null {
  if (boxes.mode !== 'spot' && boxes.mode !== 'range') return null;
  if (!thicknessWaiting({ ...boxes, pokes: '' })) return null;
  // The one box has it whichever way it was typed; a sheet kept before it did has the two ends.
  const typed = filled(boxes.value)
    ? boxes.value
    : [boxes.min, boxes.max]
        .map((end) => end.trim())
        .filter(filled)
        .join('–');
  return `${waitingThickness(typed, boxes.units)} isn’t on your report now. It’s still here if you go back.`;
}

/** What the two boxes say, between them, when the range in them runs backward. */
export const RANGE_BACKWARD =
  'The smaller number goes first, so this range isn’t on your report yet.';

/**
 * Do the two ends run backward, `6 1/2` to `4.5`? One of them is a slip, and there's no telling which,
 * so it's asked about rather than turned around (D3), as `4-3` is in the one box.
 */
export function rangeBackward(
  { min, max }: Pick<ThicknessBoxes, 'min' | 'max'>,
  units: Units = 'us',
): boolean {
  const [low, high] = [readThicknessEntry(min, units), readThicknessEntry(max, units)];
  return low.kind === 'read' && high.kind === 'read' && low.cm > high.cm;
}

/** Do the boxes that `mode` shows hold something that isn't a thickness, or a range that runs backward? */
export function thicknessBoxesUnread(
  mode: ThicknessMode,
  { value, min, max }: ThicknessBoxes,
  units: Units = 'us',
): boolean {
  if (mode === 'spot') return false;
  if (mode === 'range')
    return (
      rangeBackward({ min, max }, units) ||
      [min, max].some((end) => thicknessTyped(end, false, units).unread)
    );
  return thicknessTyped(value, true, units).unread;
}
