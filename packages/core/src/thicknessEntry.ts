import type { ThicknessReadingInput } from './report';
import { formatThicknessCm } from './reportView';
import type { ThicknessMethod } from './types';
import { cmToInches, inchesToCm, roundTo } from './units';

/**
 * **What a person typed for a thickness, as a number or a range.** A tape measure is read in
 * fractions, so `3 1/2`, `3-1/2`, `3½` and `3/4` are as much a number here as `3.5` is, with or
 * without the inch mark; `9 cm` is taken as centimeters and stored as them. Several spots are told as
 * a range, `3-4` or `3 to 4`, and a floor as `4+`, `at least 4` or `4 or more`.
 *
 * It reads only what can be meant one way. Anything else is `unread` rather than guessed at, since a
 * thickness that came out different from the one typed is worse than none (D3): `11/2` is as likely a
 * dropped space as five and a half, `4-3` is a slip in one end or the other, `3,5` could be either,
 * and an exponent or a sign is a slip. More than three figures before the point isn't lake ice in
 * inches or in centimeters.
 */
export type ThicknessEntry =
  | { kind: 'empty' }
  | {
      kind: 'read';
      cm: number;
      inches: number;
      /** Typed as the plain number it is, so there is nothing to say back. */
      plain: boolean;
    }
  /** Two ends, or the lower one alone: *at least*. */
  | { kind: 'range'; min: ThicknessEnd; max?: ThicknessEnd }
  | { kind: 'unread' };

export interface ThicknessEnd {
  cm: number;
  inches: number;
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

const UNIT = /\s*(?:(in\.?|inch(?:es)?|"|″|”|'')|(cm\.?|centimet(?:er|re)s?))$/i;
const DECIMAL = /^(?:\d{1,3}(?:\.\d*)?|\.\d+)$/;
/** A whole number then a space, a hyphen, a plus or *and*; or no whole number at all. */
const FRACTION = /^(?:(\d{1,3})(?:\s+and\s+|\s*\+\s*|\s+|-))?(\d{1,2})\s?[/⁄]\s?(\d{1,2})$/i;
const GLYPH = /^(?:(\d{1,3})(?:\s+and\s+|\s*\+\s*|\s*|-))?([¼½¾⅓⅔⅛⅜⅝⅞])$/i;

/** The bare number in the text, or `null` when it isn't one. */
function figureIn(text: string): number | null {
  if (DECIMAL.test(text)) return Number(text);
  // Nobody writes a half as zero and a half: `0-1/2` is nothing to a half.
  if (/^0+-/.test(text)) return null;
  const glyph = GLYPH.exec(text);
  if (glyph) return Number(glyph[1] ?? 0) + (GLYPHS[glyph[2] as string] as number);
  const fraction = FRACTION.exec(text);
  if (!fraction) return null;
  const [top, bottom] = [Number(fraction[2]), Number(fraction[3])];
  if (top === 0 || top >= bottom || !DENOMINATORS.has(bottom)) return null;
  return Number(fraction[1] ?? 0) + top / bottom;
}

type Unit = 'in' | 'cm';

/** A figure and the unit written after it, if one was. */
function measureIn(text: string): { figure: number; unit?: Unit } | null {
  const unit = UNIT.exec(text);
  const figure = figureIn(unit ? text.slice(0, unit.index) : text);
  if (figure === null) return null;
  return unit === null ? { figure } : { figure, unit: unit[2] !== undefined ? 'cm' : 'in' };
}

/** A figure with no unit is inches, which is what the box asks for. */
const endOf = (figure: number, unit: Unit = 'in'): ThicknessEnd =>
  unit === 'cm'
    ? { cm: figure, inches: cmToInches(figure) }
    : { cm: inchesToCm(figure), inches: figure };

/** What stands between the two ends of a range. */
const BETWEEN = /[-–—]|to/gi;

/**
 * Two ends, whichever hyphen parts them: `3-3-1/2` is three to three and a half. A mark or a unit
 * after either end is both ends', and two that differ are no range anyone meant.
 */
function rangeIn(text: string): ThicknessEntry | null {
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
    const unit = low.unit ?? high.unit;
    const [min, max] = [endOf(low.figure, unit), endOf(high.figure, unit)];
    // From three to three is three.
    found.push(
      low.figure === high.figure
        ? { kind: 'read', ...min, plain: false }
        : { kind: 'range', min, max },
    );
  }
  return found.length === 1 ? (found[0] as ThicknessEntry) : null;
}

const AT_LEAST = /^at\s+least\s+(.+)$/i;
/** `4+`, `4 or more`, with the unit before it or after: `4 in or more`, `4+ in`. */
const OR_MORE = /^(.+?)(?:\s*\+|\s+or\s+more)\s*([a-z."″”']*)$/i;

/** A floor with nothing over it, said once: `at least 4+` is a slip. */
function floorIn(text: string): ThicknessEntry | null {
  const more = OR_MORE.exec(text);
  const said = AT_LEAST.exec(text)?.[1] ?? (more && `${more[1]} ${more[2]}`.trim());
  const measure = said ? measureIn(said) : null;
  return measure && { kind: 'range', min: endOf(measure.figure, measure.unit) };
}

export function readThicknessEntry(typed: string): ThicknessEntry {
  const text = typed.trim();
  if (text === '') return { kind: 'empty' };
  // A number first: `3-1/2` is three and a half, not three to a half, and `2 + 1/2` is no floor.
  const measure = measureIn(text);
  if (measure !== null) {
    return {
      kind: 'read',
      ...endOf(measure.figure, measure.unit),
      plain: measure.unit === undefined && DECIMAL.test(text),
    };
  }
  return floorIn(text) ?? rangeIn(text) ?? { kind: 'unread' };
}

export const UNREAD_THICKNESS =
  'We couldn’t read that as a thickness, so it isn’t on your report yet. Try inches, like 3.5 or 3 1/2.';
const UNREAD_RANGE = ' For a range, put the smaller number first, like 3-4.';
/** A range typed into one of the two boxes that are one already. */
export const ONE_NUMBER_EACH = 'One number in each box, please: this one isn’t on your report yet.';

/** What the box took the text to mean, when that isn't the text itself. */
function saidBack(entry: ThicknessEntry): string | null {
  if (entry.kind === 'read') return entry.plain ? null : `That’s ${roundTo(entry.inches, 2)}″.`;
  if (entry.kind !== 'range') return null;
  const low = roundTo(entry.min.inches, 2);
  return entry.max
    ? `That’s ${low} to ${roundTo(entry.max.inches, 2)}″.`
    : `That’s at least ${low}″.`;
}

/**
 * What a thickness box says about the text in it: that it can't be read, or what it was taken to mean
 * when that isn't the text itself. `ranges` is the one box for the figure, where a range or a floor may
 * be typed; the two ends of a range are a number each.
 */
export function thicknessTyped(
  typed: string,
  ranges: boolean,
): { unread: boolean; says: string | null } {
  const entry = readThicknessEntry(typed);
  if (entry.kind === 'range' && !ranges) return { unread: true, says: ONE_NUMBER_EACH };
  if (entry.kind === 'unread')
    return { unread: true, says: ranges ? `${UNREAD_THICKNESS}${UNREAD_RANGE}` : UNREAD_THICKNESS };
  return { unread: false, says: saidBack(entry) };
}

/** A thickness as the one box holds it: `4`, `3–4`, `4+`. {@link readThicknessEntry} takes each back. */
export const thicknessBoxText = (
  figure: Pick<ThicknessReadingInput, 'valueCm' | 'minCm' | 'maxCm'>,
): string => (formatThicknessCm({ method: 'measured', ...figure }, 2) ?? '').replace('″', '');

/** What the boxes hold: the one for a number or a range, and the two ends' own. */
export interface ThicknessBoxes {
  value: string;
  min: string;
  max: string;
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
): ThicknessBoxes {
  if (from === 'one') {
    const entry = readThicknessEntry(value);
    if (entry.kind === 'unread') return { value, min: value, max: '' };
    if (entry.kind !== 'range') return { value, min: '', max: '' };
    const end = (e: ThicknessEnd | undefined) => (e ? String(roundTo(e.inches, 2)) : '');
    return { value, min: end(entry.min), max: end(entry.max) };
  }
  if ([min, max].some((end) => thicknessTyped(end, false).unread)) {
    const typed = [min, max].map((end) => end.trim()).filter((end) => end !== '');
    return { value: typed.join('–'), min, max };
  }
  const [low, high] = [min, max].map(readThicknessEntry);
  if (low?.kind !== 'read' && high?.kind !== 'read') return { value, min, max };
  // *At most* alone is a range from zero.
  const both = {
    minCm: low?.kind === 'read' ? low.cm : 0,
    ...(high?.kind === 'read' ? { maxCm: high.cm } : {}),
  };
  return { value: thicknessBoxText(both), min, max };
}

/** How a reading is being entered: one box, two, a poke count with a guess, or no figure at all. */
export type ThicknessMode = 'single' | 'range' | 'poke' | 'spot';

/** A reading's boxes, in full: which are shown, and what each holds. */
export interface TypedBoxes extends ThicknessBoxes {
  mode: ThicknessMode;
  /** What the number is; while *Pokes* is open, what it was before. */
  method: ThicknessMethod;
  pokes: string;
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

/** Longer than this and what they typed isn't said back whole. */
const QUOTED_MAX_CHARS = 24;

/** What's waiting, as it's named: the thickness it reads as, else the text as they typed it. */
function waitingThickness(typed: string): string {
  const entry = readThicknessEntry(typed);
  if (entry.kind === 'read' || entry.kind === 'range') {
    const figure =
      entry.kind === 'read'
        ? { valueCm: entry.cm }
        : { minCm: entry.min.cm, ...(entry.max ? { maxCm: entry.max.cm } : {}) };
    return `The ${formatThicknessCm({ method: 'measured', ...figure }, 2)} you typed`;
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
  return `${waitingThickness(typed)} isn’t on your report now. It’s still here if you go back.`;
}

/** What the two boxes say, between them, when the range in them runs backward. */
export const RANGE_BACKWARD =
  'The smaller number goes first, so this range isn’t on your report yet.';

/**
 * Do the two ends run backward, `6 1/2` to `4.5`? One of them is a slip, and there's no telling which,
 * so it's asked about rather than turned around (D3), as `4-3` is in the one box.
 */
export function rangeBackward({ min, max }: Pick<ThicknessBoxes, 'min' | 'max'>): boolean {
  const [low, high] = [readThicknessEntry(min), readThicknessEntry(max)];
  return low.kind === 'read' && high.kind === 'read' && low.cm > high.cm;
}

/** Do the boxes that `mode` shows hold something that isn't a thickness, or a range that runs backward? */
export function thicknessBoxesUnread(
  mode: ThicknessMode,
  { value, min, max }: ThicknessBoxes,
): boolean {
  if (mode === 'spot') return false;
  if (mode === 'range')
    return (
      rangeBackward({ min, max }) || [min, max].some((end) => thicknessTyped(end, false).unread)
    );
  return thicknessTyped(value, true).unread;
}
