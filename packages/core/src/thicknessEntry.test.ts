import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readThicknessEntry } from './thicknessEntry';
import { inchesToCm } from './units';

const inches = (text: string) => {
  const entry = readThicknessEntry(text);
  return entry.kind === 'read' ? entry.inches : entry.kind;
};

describe('readThicknessEntry', () => {
  it.each([
    ['3 1/2', 3.5],
    ['2 1/2', 2.5],
    ['2-1/2', 2.5],
    ['2 and 1/2', 2.5],
    ['2 + 1/2', 2.5],
    ['3/4', 0.75],
    ['3 / 4', 0.75],
    ['2½', 2.5],
    ['2 ½', 2.5],
    ['2-½', 2.5],
    ['½', 0.5],
    ['1⁄2', 0.5],
    ['3 5/16"', 3.3125],
    ['12 7/8 inches', 12.875],
    ['  3.5 in ', 3.5],
    ['3.5″', 3.5],
    ["3''", 3],
  ])('reads %s as %d inches', (text, want) => {
    expect(inches(text)).toBe(want);
  });

  it.each([
    // Could be five and a half, or one and a half with the space left out.
    '11/2',
    '21/2',
    '2/2',
    // A range has its own two boxes.
    '3-4',
    '3–4',
    '3 to 4',
    '1/2-3/4',
    '3 - 1/2',
    // Half way through typing one.
    '3 1',
    '3 1/',
    '3 1/1',
    '3 0/4',
    '1/0',
    '1/7',
    // Not a thickness at all.
    '-3',
    '+3',
    '1e3',
    '0x10',
    'Infinity',
    'NaN',
    '3,5',
    '3.5 1/2',
    '3 1/2 1/2',
    '3.5.1',
    '.',
    '/',
    'in',
    'cm',
    'three',
    'about 3',
    '3 ft',
    "3'",
    '3 mm',
    '3 in cm',
    '1234',
    '٣',
  ])('does not guess at %s', (text) => {
    expect(readThicknessEntry(text)).toEqual({ kind: 'unread' });
  });

  it('has nothing to say about an empty box', () => {
    expect(readThicknessEntry('')).toEqual({ kind: 'empty' });
    expect(readThicknessEntry('  ')).toEqual({ kind: 'empty' });
  });

  it('takes centimeters as centimeters, never as inches', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 99_999 }),
        fc.constantFrom('cm', ' cm', ' cm.', ' centimeters', ' centimetres', 'CM'),
        (hundredths, unit) => {
          const cm = hundredths / 100;
          const entry = readThicknessEntry(`${cm}${unit}`);
          if (entry.kind !== 'read') throw new Error('not read');
          expect(entry.cm).toBe(cm);
          expect(entry.inches).toBeCloseTo(cm / 2.54, 9);
          expect(entry.plain).toBe(false);
        },
      ),
    );
  });

  it('leaves a decimal exactly what it always was', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 999_999 }), (thousandths) => {
        const text = String(thousandths / 1000);
        expect(readThicknessEntry(text)).toEqual({
          kind: 'read',
          inches: Number(text),
          cm: inchesToCm(Number(text)),
          plain: true,
        });
      }),
    );
  });

  it('never turns a fraction into another size', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 60 }),
        fc.constantFrom(2, 4, 8, 16, 32, 64),
        fc.nat(),
        fc.constantFrom(' ', '-', '  ', ' and '),
        fc.constantFrom('', '"', ' in', ' inches', '″'),
        (whole, bottom, seed, between, unit) => {
          const top = 1 + (seed % (bottom - 1));
          const text = `${whole === 0 ? '' : `${whole}${between}`}${top}/${bottom}${unit}`;
          // Powers of two divide exactly, so the sum is the size typed to the last bit.
          expect(inches(text)).toBe(whole + top / bottom);
        },
      ),
    );
  });

  it('reads any text as a size it could spell, or not at all', () => {
    const typed = fc.oneof(
      fc.string(),
      fc
        .array(fc.constantFrom(...'0123456789./-+ ½¾"cmine'.split('')), { maxLength: 9 })
        .map((c) => c.join('')),
    );
    fc.assert(
      fc.property(typed, (text) => {
        const entry = readThicknessEntry(text);
        if (entry.kind !== 'read') return;
        expect(Number.isFinite(entry.cm)).toBe(true);
        expect(entry.cm).toBeGreaterThanOrEqual(0);
        // The whole number it starts with is the whole number it means.
        const figure = /cm|cent/i.test(text) ? entry.cm : entry.inches;
        const lead = /^\s*(\d+)(?!\d*\s*[/⁄])/.exec(text);
        expect(Math.floor(figure)).toBe(lead ? Number(lead[1]) : 0);
      }),
      { numRuns: 2000 },
    );
  });
});
