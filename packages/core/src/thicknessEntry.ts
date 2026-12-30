import { cmToInches, inchesToCm } from './units';

/**
 * **What a person typed for a thickness, as a number.** A tape measure is read in fractions, so
 * `3 1/2`, `3-1/2`, `3½` and `3/4` are as much a number here as `3.5` is, with or without the inch
 * mark; `9 cm` is taken as centimeters and stored as them.
 *
 * It reads only what can be meant one way. Anything else is `unread` rather than guessed at, since a
 * thickness that came out different from the one typed is worse than none (D3): `11/2` is as likely a
 * dropped space as five and a half, `3-4` is a range, `3,5` could be either, and an exponent or a sign
 * is a slip. More than three figures before the point isn't lake ice in inches or in centimeters.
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
  | { kind: 'unread' };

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
  const glyph = GLYPH.exec(text);
  if (glyph) return Number(glyph[1] ?? 0) + (GLYPHS[glyph[2] as string] as number);
  const fraction = FRACTION.exec(text);
  if (!fraction) return null;
  const [top, bottom] = [Number(fraction[2]), Number(fraction[3])];
  if (top === 0 || top >= bottom || !DENOMINATORS.has(bottom)) return null;
  return Number(fraction[1] ?? 0) + top / bottom;
}

export function readThicknessEntry(typed: string): ThicknessEntry {
  const text = typed.trim();
  if (text === '') return { kind: 'empty' };
  const unit = UNIT.exec(text);
  const figure = figureIn(unit ? text.slice(0, unit.index) : text);
  if (figure === null) return { kind: 'unread' };
  const inCm = unit?.[2] !== undefined;
  return {
    kind: 'read',
    cm: inCm ? figure : inchesToCm(figure),
    inches: inCm ? cmToInches(figure) : figure,
    plain: unit === null && DECIMAL.test(text),
  };
}
