import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { thicknessBandReading } from './reportSheet';
import {
  readThicknessEntry,
  thicknessBoxText,
  thicknessEndTexts,
  thicknessFigureOf,
  thicknessRangeOf,
} from './thicknessEntry';
import {
  asTypedOf,
  convertedRange,
  convertedThickness,
  formatThickness,
  THIN_ICE_CM_SHOWN,
  THIN_ICE_INCHES,
  type ThicknessFigure,
  thicknessFloorCmOf,
  thicknessFloorShown,
  thicknessInches,
  thicknessTypedUnit,
} from './thicknessShown';
import { thinIceOf } from './thinIce';
import { cmToInches, inchesToCm, UNITS, type Units } from './units';

/** What somebody typed in a box, as the report keeps it. */
const typed = (text: string, units: Units): ThicknessFigure => {
  const figure = thicknessFigureOf(readThicknessEntry(text, units));
  if (!figure) throw new Error(`not read: ${text}`);
  return figure;
};
const other = (units: Units): Units => (units === 'us' ? 'metric' : 'us');
const lineIn = (units: Units) => (units === 'us' ? THIN_ICE_INCHES : THIN_ICE_CM_SHOWN);

describe('a thickness typed in centimeters, read in inches', () => {
  it.each([
    // The founder's own six.
    ['4', '1.5″'],
    ['4.8', '1.75″'],
    ['5', '1.75″'],
    ['6', '2.25″'],
    ['7', '3″'],
    ['10', '4″'],
    // Just past the line, where a quarter inch down would be the line itself.
    ['5.1', 'just over 2″'],
    ['5.5', 'just over 2″'],
    ['5.8', '2.25″'],
    ['6.3', '2.25″'],
    ['6.4', '2.5″'],
    ['1', '0.25″'],
    ['0.5', 'under 0.25″'],
    ['0', '0″'],
    ['8-10', '3–4″'],
    ['4-5', '1.5–1.75″'],
    ['5-8', '1.75–3″'],
    // Two ends on one step are still two ends.
    ['10-10.5', '3.5–4″'],
    ['4-4.1', '1.25–1.5″'],
    ['5.1-5.2', 'just over 2 to 2.25″'],
    ['6-6.3', '2.25–2.5″'],
    ['0-0.4', 'under 0.25″'],
    ['0.2-0.4', 'under 0.25″'],
    ['0.4-1', 'under 0.25 to 0.25″'],
    ['8+', '3″+'],
    ['5.2+', 'just over 2″ or more'],
    ['0.2+', '0″+'],
  ])('%s cm is %s', (text, said) => {
    expect(formatThickness(typed(text, 'metric'), 'us')).toBe(said);
  });

  it('pulls a range that ends under the line apart downward, never up onto it', () => {
    // One end in each unit: 4 cm to 1 3/4″.
    expect(formatThickness({ minCm: 4, maxCm: inchesToCm(1.75) }, 'metric')).toBe('3–4 cm');
  });
});

describe('a thickness typed in inches, read in centimeters', () => {
  it.each([
    ['1', '3 cm'],
    ['1.5', '4 cm'],
    ['1 3/4', '4 cm'],
    ['1.9', '4 cm'],
    ['2', '5 cm'],
    ['2 1/8', 'just over 5 cm'],
    ['2.25', '6 cm'],
    ['3', '8 cm'],
    ['3 1/4', '8 cm'],
    ['4', '10 cm'],
    ['6', '15 cm'],
    ['1/8', 'under 1 cm'],
    ['0-2', '0–5 cm'],
    ['3-4', '8–10 cm'],
    ['3-3 1/8', '7–8 cm'],
    ['3 15/16-4', '9–10 cm'],
    ['2-2 1/8', '5 to just over 5 cm'],
    ['2 1/4-2 3/8', '6–7 cm'],
    ['1/4-3/8', '1–2 cm'],
    ['4+', '10+ cm'],
  ])('%s″ is %s', (text, said) => {
    expect(formatThickness(typed(text, 'us'), 'metric')).toBe(said);
  });

  it('says a quick band as its button does', () => {
    expect(formatThickness(thicknessBandReading('under_2'), 'metric')).toBe('0–5 cm');
    expect(formatThickness(thicknessBandReading('2_3'), 'metric')).toBe('5–8 cm');
    expect(formatThickness(thicknessBandReading('6_plus'), 'metric')).toBe('15+ cm');
  });
});

describe('the founder’s other way below 2.5″', () => {
  it('goes to the nearest quarter inch, and still never onto the line', () => {
    expect(convertedThickness(4.4, 'us', 'nearest')).toEqual({ n: 1.75 });
    expect(convertedThickness(4.4, 'us', 'thinner')).toEqual({ n: 1.5 });
    expect(convertedThickness(5, 'us', 'nearest')).toEqual({ n: 1.75 });
    expect(convertedThickness(5.2, 'us', 'nearest')).toEqual({ n: 2, nudge: 'over' });
  });
});

describe('the 2″ line', () => {
  const cm = fc.integer({ min: 0, max: 60_000 }).map((n) => n / 1000);
  const rounds = fc.constantFrom('thinner' as const, 'nearest' as const);
  const units = fc.constantFrom(...UNITS);

  it('is never crossed by what is shown', () => {
    fc.assert(
      fc.property(cm, units, rounds, (stored, shownIn, way) => {
        const { n, nudge } = convertedThickness(stored, shownIn, way);
        const inches = thicknessInches(stored);
        const line = lineIn(shownIn);
        if (inches < THIN_ICE_INCHES) expect(n).toBeLessThan(line);
        else if (inches === THIN_ICE_INCHES) expect({ n, nudge }).toEqual({ n: line });
        else expect(n > line || (n === line && nudge === 'over')).toBe(true);
      }),
      { numRuns: 5000 },
    );
  });

  it('is on the same side of the warning as the words', () => {
    fc.assert(
      fc.property(cm, units, (stored, shownIn) => {
        const warned = thinIceOf({ readings: [{ method: 'measured', valueCm: stored }] }) !== null;
        const { n, nudge } = convertedThickness(stored, shownIn);
        expect(warned).toBe(n < lineIn(shownIn) || (n === lineIn(shownIn) && nudge === undefined));
      }),
      { numRuns: 5000 },
    );
  });

  it('never shows more ice than was stored below 2.5″, but for less than a step', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 6349 }), (thousandths) => {
        const stored = thousandths / 1000;
        const { n, nudge } = convertedThickness(stored, 'us');
        if (nudge === 'under') expect(thicknessInches(stored)).toBeLessThan(n);
        else expect(n).toBeLessThanOrEqual(thicknessInches(stored));
      }),
      { numRuns: 5000 },
    );
  });

  it('keeps a range’s two ends two, and in order', () => {
    const rank = ({ n, nudge }: { n: number; nudge?: string }) =>
      n + (nudge === 'over' ? 0.01 : nudge ? -0.01 : 0);
    fc.assert(
      fc.property(cm, cm, units, rounds, (a, b, shownIn, way) => {
        const [min, max] = [Math.min(a, b), Math.max(a, b)];
        const [low, high] = convertedRange(min, max, shownIn, way);
        expect(rank(low)).toBeLessThanOrEqual(rank(high));
        // Less than one step to less than one step is the one range said as one thing.
        if (min < max && high.nudge !== 'under') expect(rank(low)).toBeLessThan(rank(high));
        // Nor does pulling them apart carry an end over the line.
        const line = lineIn(shownIn);
        if (thicknessInches(max) < THIN_ICE_INCHES) expect(high.n).toBeLessThan(line);
        if (thicknessInches(min) < THIN_ICE_INCHES) expect(low.n).toBeLessThan(line);
        // A range wholly over it carries no warning, so it never starts on it.
        if (thicknessInches(min) > THIN_ICE_INCHES) expect(rank(low)).toBeGreaterThan(line);
      }),
      { numRuns: 5000 },
    );
  });
});

describe('what was typed', () => {
  const decimal = fc
    .tuple(fc.integer({ min: 0, max: 120 }), fc.constantFrom('', '.5', '.25', '.8', '.05', '.125'))
    .map(([n, part]) => `${n}${part}`);
  const fraction = fc
    .tuple(
      fc.integer({ min: 0, max: 40 }),
      fc.constantFrom('1/2', '1/4', '3/4', '5/16', '7/8', '1/3', '½', '¾', '⅛'),
    )
    .map(([n, part]) => (n === 0 ? part : /\d/.test(part) ? `${n} ${part}` : `${n}${part}`));
  const size = fc.oneof(decimal, fraction);
  const units = fc.constantFrom(...UNITS);
  const mark = (text: string, u: Units) => (u === 'us' ? `${text}″` : `${text} cm`);
  const sizeOf = (text: string) => {
    const entry = readThicknessEntry(text);
    return entry.kind === 'read' ? entry.inches : Number.NaN;
  };

  it('is shown back exactly, in the unit it was typed in', () => {
    fc.assert(
      fc.property(size, units, (text, u) => {
        const figure = typed(text, u);
        expect(formatThickness(figure, u)).toBe(mark(text, u));
        // And after everything has read it in the other unit, which changes nothing that is kept.
        formatThickness(figure, other(u));
        expect(formatThickness({ ...figure }, u)).toBe(mark(text, u));
      }),
    );
  });

  it('is shown back exactly as a range, from the one box or the two', () => {
    fc.assert(
      fc.property(size, size, units, (a, b, u) => {
        fc.pre(sizeOf(a) !== sizeOf(b));
        const [low, high] = sizeOf(a) < sizeOf(b) ? [a, b] : [b, a];
        const range = thicknessRangeOf({ min: low, max: high }, u) as ThicknessFigure;
        expect(formatThickness(range, u)).toBe(mark(`${low}–${high}`, u));
        expect(formatThickness(typed(`${low} to ${high}`, u), u)).toBe(mark(`${low}–${high}`, u));
      }),
    );
  });

  it('comes back the same out of the box it is opened in, whichever unit that asks for', () => {
    fc.assert(
      fc.property(size, size, units, units, (a, b, u, opened) => {
        const one = typed(a, u);
        expect(
          thicknessFigureOf(readThicknessEntry(thicknessBoxText(one, opened), opened)),
        ).toEqual(one);
        fc.pre(sizeOf(a) < sizeOf(b));
        const range = thicknessRangeOf({ min: a, max: b }, u) as ThicknessFigure;
        expect(
          thicknessFigureOf(readThicknessEntry(thicknessBoxText(range, opened), opened)),
        ).toEqual(range);
        expect(thicknessRangeOf(thicknessEndTexts(range, opened), opened)).toEqual(range);
      }),
    );
  });

  it('is spelled our way and kept as a fraction or a decimal, as it came', () => {
    expect(formatThickness(typed('3-1/4', 'us'))).toBe('3 1/4″');
    expect(formatThickness(typed('3 and 1/4 inches', 'metric'))).toBe('3 1/4″');
    expect(formatThickness(typed('3½', 'us'))).toBe('3½″');
    expect(formatThickness(typed('.5', 'us'))).toBe('0.5″');
    expect(formatThickness(typed('3.50', 'us'))).toBe('3.50″');
    expect(formatThickness(typed('3-4', 'us'))).toBe('3–4″');
    expect(formatThickness(typed('8 cm', 'us'), 'metric')).toBe('8 cm');
  });

  it('is dropped where it says another number than the one kept, or is no size at all', () => {
    const cm = inchesToCm(3.25);
    const low = '3 1/4';
    expect(asTypedOf({ valueCm: cm, asTyped: { unit: 'in', low } })).toEqual({ unit: 'in', low });
    expect(asTypedOf({ valueCm: 10, asTyped: { unit: 'in', low } })).toBeUndefined();
    expect(asTypedOf({ valueCm: cm, asTyped: { unit: 'cm', low } })).toBeUndefined();
    expect(asTypedOf({ valueCm: cm, asTyped: { unit: 'in', low: 'thick' } })).toBeUndefined();
    expect(asTypedOf({ valueCm: cm, asTyped: { unit: 'in', low, high: '4' } })).toBeUndefined();
    expect(asTypedOf({ minCm: cm, asTyped: { unit: 'in', low } })).toEqual({ unit: 'in', low });
    expect(asTypedOf({ minCm: cm, maxCm: 20, asTyped: { unit: 'in', low } })).toBeUndefined();
    expect(asTypedOf({ asTyped: { unit: 'in', low } })).toBeUndefined();
    // The right number at any length is no reason to keep, or show, a thousand zeros.
    expect(asTypedOf({ valueCm: 3, asTyped: { unit: 'cm', low: '3.00' } })).toBeDefined();
    expect(
      asTypedOf({ valueCm: 3, asTyped: { unit: 'cm', low: `3.${'0'.repeat(1000)}` } }),
    ).toBeUndefined();
    // Whatever a client sends, it's never thrown on.
    for (const asTyped of [
      { unit: 'ft', low },
      { unit: 'in', low: 3 },
      { unit: 'in', low, high: 4 },
    ])
      expect(asTypedOf({ valueCm: cm, asTyped } as unknown as ThicknessFigure)).toBeUndefined();
  });
});

describe('a reading from before what was typed was kept', () => {
  it('is inches where it is a size in inches', () => {
    for (const inches of [0, 0.5, 1.5, 3.25, 4.1, 3 + 5 / 16, 3 + 1 / 3])
      expect(thicknessTypedUnit({ valueCm: inchesToCm(inches) })).toBe('in');
    expect(formatThickness({ valueCm: inchesToCm(3.25) })).toBe('3.25″');
    expect(formatThickness({ minCm: 0, maxCm: inchesToCm(2) })).toBe('0–2″');
  });

  it('is centimeters where it can be nothing else', () => {
    expect(thicknessTypedUnit({ valueCm: 8 })).toBe('cm');
    expect(formatThickness({ valueCm: 8 }, 'metric')).toBe('8 cm');
    expect(formatThickness({ valueCm: 8 })).toBe('3″');
    expect(formatThickness({ minCm: 8, maxCm: 10 }, 'metric')).toBe('8–10 cm');
  });

  it('is inches where nothing tells', () => {
    expect(thicknessTypedUnit({ valueCm: 8.123456 })).toBe('in');
    expect(formatThickness({ valueCm: 8.123456 })).toBe('3.2″');
    // Three inches to eight centimeters, from two boxes that each said their own.
    expect(formatThickness({ minCm: inchesToCm(3), maxCm: 8 })).toBe('3–3.5″');
  });

  it('has nothing to say without a figure', () => {
    expect(formatThickness({})).toBeNull();
    expect(formatThickness({}, 'metric')).toBeNull();
    expect(cmToInches(5.08)).toBeCloseTo(THIN_ICE_INCHES);
  });
});

describe('the feed’s thickness floor', () => {
  it('is the number typed, back in the box it was typed in', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 600 }), fc.constantFrom(...UNITS), (tenths, units) => {
        const typed = tenths / 10;
        expect(thicknessFloorShown(thicknessFloorCmOf(typed, units), units)).toBe(typed);
      }),
    );
  });

  it('takes a report of exactly what was typed', () => {
    for (let quarters = 1; quarters < 80; quarters++) {
      const inches = quarters / 4;
      expect(thicknessFloorCmOf(inches, 'us')).toBeLessThanOrEqual(inchesToCm(inches));
      expect(thicknessFloorShown(thicknessFloorCmOf(inches, 'us'), 'us')).toBe(inches);
    }
  });

  it('is said to a hundredth in the other unit, and is none for an empty box', () => {
    expect(thicknessFloorShown(8, 'us')).toBe(3.15);
    expect(thicknessFloorShown(undefined, 'metric')).toBeNull();
    expect(thicknessFloorCmOf(3.5, 'us')).toBe(8.89);
    for (const none of [null, 0, -1, Number.NaN])
      expect(thicknessFloorCmOf(none, 'metric')).toBeUndefined();
  });
});
