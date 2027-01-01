import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  carryThicknessBoxes,
  ONE_NUMBER_EACH,
  rangeBackward,
  readThicknessEntry,
  thicknessAnswerTyped,
  thicknessBoxesIn,
  thicknessBoxesUnread,
  thicknessBoxText,
  thicknessEndTexts,
  thicknessFigureOf,
  thicknessInBoxes,
  thicknessRangeOf,
  thicknessTyped,
  thicknessUnitBeside,
  thicknessWaiting,
  thicknessWaitingWords,
  unreadThicknessWords,
} from './thicknessEntry';
import { formatThickness } from './thicknessShown';
import { cmToInches, inchesToCm, roundTo } from './units';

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
    // A decimal comma.
    ['3,5', 3.5],
    ['3,25 in', 3.25],
    ['3,', 3],
    [',5', 0.5],
    ['0,125', 0.125],
  ])('reads %s as %d inches', (text, want) => {
    expect(inches(text)).toBe(want);
  });

  it.each([
    // Could be five and a half, or one and a half with the space left out.
    '11/2',
    '21/2',
    '2/2',
    // A range the wrong way round: one end is a slip, and nothing says which.
    '4-3',
    '4 to 3',
    '3 - 1/2',
    '1–3/4',
    '1-1/2-3/4',
    // More ends than two, or a range and a floor at once.
    '3-4-5',
    '3--4',
    '3-4+',
    'at least 3-4',
    'at least 4+',
    'at least 4 or more',
    '4+ or more',
    '3 to 4 to 5',
    // Two units, or one end that isn't a thickness.
    '3 in - 9 cm',
    '3 into 4',
    '3-4 mm',
    '11/2-3',
    '3-1234',
    '-3-4',
    // Half way through typing one.
    '3-',
    '3 to',
    '3 to 4 1/',
    'at least',
    '+',
    'or more',
    '4 or mor',
    '3+1',
    '2 + 1/',
    '4 in + in',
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
    // A list, or a thousand of something, or a thousandth.
    '3, 5',
    '3,5,6',
    '3,5 4,5',
    '1,000',
    '3,125',
    '1.000,5',
    '3,1/2',
    ',',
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

  it.each([
    ['3-4', 3, 4],
    ['3–4', 3, 4],
    ['3—4', 3, 4],
    ['3 - 4', 3, 4],
    ['3 to 4', 3, 4],
    ['3 TO 4', 3, 4],
    ['3to4', 3, 4],
    ['3-4"', 3, 4],
    ['3"-4"', 3, 4],
    ['3" to 4', 3, 4],
    ['3 to 4 inches', 3, 4],
    ['3 in to 4 in', 3, 4],
    ['3–4″', 3, 4],
    ['3,5-4,5', 3.5, 4.5],
    ['3,5 to 4', 3.5, 4],
    ['3,5–4.5 in', 3.5, 4.5],
    ['3 1/2 - 4', 3.5, 4],
    ['3 1/2-4', 3.5, 4],
    ['3-1/2-4', 3.5, 4],
    ['3-3 1/2', 3, 3.5],
    ['3-3-1/2', 3, 3.5],
    ['3½-4½', 3.5, 4.5],
    ['1/2-3/4', 0.5, 0.75],
    ['0-2', 0, 2],
    ['2.5-3.75', 2.5, 3.75],
  ])('reads %s as a range from %d to %d inches', (text, low, high) => {
    expect(readThicknessEntry(text)).toMatchObject({
      kind: 'range',
      min: { inches: low, cm: inchesToCm(low) },
      max: { inches: high, cm: inchesToCm(high) },
    });
  });

  it.each([
    ['4+', 4],
    ['4 +', 4],
    ['4"+', 4],
    ['4+"', 4],
    ['4″+', 4],
    ['4+ in', 4],
    ['4 in+', 4],
    ['at least 4', 4],
    ['At least 4 inches', 4],
    ['at least 3-1/2', 3.5],
    ['4 or more', 4],
    ['4 in or more', 4],
    ['4 or more inches', 4],
    ['3 1/2+', 3.5],
  ])('reads %s as at least %d inches', (text, low) => {
    expect(readThicknessEntry(text)).toMatchObject({
      kind: 'range',
      min: { inches: low, cm: inchesToCm(low) },
    });
  });

  it('takes a unit on either end as both ends’, and centimeters as centimeters', () => {
    for (const text of ['8-10 cm', '8 cm to 10 cm', '8 cm - 10']) {
      expect(readThicknessEntry(text)).toMatchObject({
        kind: 'range',
        min: { cm: 8, inches: cmToInches(8) },
        max: { cm: 10, inches: cmToInches(10) },
      });
    }
    expect(readThicknessEntry('8+ cm')).toMatchObject({
      kind: 'range',
      min: { cm: 8, inches: cmToInches(8) },
    });
  });

  it('reads a range from a number to itself as the number', () => {
    expect(readThicknessEntry('3-3')).toEqual({
      kind: 'read',
      text: '3',
      unit: 'in',
      inches: 3,
      cm: inchesToCm(3),
      plain: false,
    });
  });

  it('reads nothing to a half as that, not as a half', () => {
    for (const text of ['0-1/2', '0-½', '0–1/2'])
      expect(readThicknessEntry(text)).toMatchObject({
        kind: 'range',
        min: { inches: 0 },
        max: { inches: 0.5 },
      });
    expect(inches('0 1/2')).toBe(0.5);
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
          text,
          unit: 'in',
          inches: Number(text),
          cm: inchesToCm(Number(text)),
          plain: true,
        });
      }),
    );
  });

  it('reads a decimal comma as the same number with a point, says so, and keeps the point', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 99_999 }).map((n) => (n / 100).toFixed(2)),
        fc.constantFrom('us' as const, 'metric' as const),
        fc.constantFrom('', ' cm', ' in'),
        (text, units, unit) => {
          const typed = `${text.replace('.', ',')}${unit}`;
          const [comma, point] = [typed, `${text}${unit}`].map((t) => readThicknessEntry(t, units));
          expect(comma).toEqual({ ...point, plain: false });
          expect(thicknessTyped(typed, true, units).says).toMatch(/^That’s /);
        },
      ),
    );
  });

  it('never guesses at a comma with three figures after it, alone or in a range', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 999 }),
        fc.integer({ min: 0, max: 999 }).map((n) => String(n).padStart(3, '0')),
        fc.constantFrom('us' as const, 'metric' as const),
        (whole, part, units) => {
          const typed = `${whole},${part}`;
          for (const text of [typed, `0-${typed}`, `${typed}-999`, `at least ${typed}`])
            expect(readThicknessEntry(text, units)).toEqual({ kind: 'unread' });
        },
      ),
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

  const typed = fc.oneof(
    fc.string(),
    fc
      .array(fc.constantFrom(...'0123456789./-+ ½¾"cmine'.split('')), { maxLength: 9 })
      .map((c) => c.join('')),
    fc
      .array(
        fc
          .constantFrom('3', '4', '12', '.5', '1/2', '½', '-', '–', ' to ', ' ', '+', 'at least ')
          .chain((bit) => fc.constantFrom(bit, bit, bit, ' or more', '"', ' cm')),
        { maxLength: 7 },
      )
      .map((c) => c.join('')),
  );

  it('reads back what a reading is written as', () => {
    const hundredths = fc.integer({ min: 0, max: 99_999 }).map((n) => n / 100);
    const same = (cm: number | undefined, inchesSaid: number) =>
      expect(roundTo(cmToInches(cm as number), 2)).toBe(inchesSaid);
    fc.assert(
      fc.property(hundredths, hundredths, (a, b) => {
        const [low, high] = [Math.min(a, b), Math.max(a, b)];
        const words = (r: object) => formatThickness(r) as string;
        const value = readThicknessEntry(words({ valueCm: inchesToCm(low) }));
        const floor = readThicknessEntry(words({ minCm: inchesToCm(low) }));
        const range = readThicknessEntry(
          words({ minCm: inchesToCm(low), maxCm: inchesToCm(high) }),
        );
        if (value.kind !== 'read' || floor.kind !== 'range') throw new Error('not read back');
        same(value.cm, low);
        same(floor.min.cm, low);
        expect(floor.max).toBeUndefined();
        if (low === high) {
          expect(range.kind).toBe('read');
          return;
        }
        if (range.kind !== 'range') throw new Error('not read back');
        same(range.min.cm, low);
        same(range.max?.cm, high);
      }),
    );
  });

  it('never reads a range upside down, nor an end that isn’t a size', () => {
    fc.assert(
      fc.property(typed, (text) => {
        const entry = readThicknessEntry(text);
        if (entry.kind !== 'range') return;
        expect(Number.isFinite(entry.min.cm)).toBe(true);
        expect(entry.min.cm).toBeGreaterThanOrEqual(0);
        if (entry.max === undefined) {
          expect(text).toMatch(/\+|at least|or more/);
        } else {
          expect(Number.isFinite(entry.max.cm)).toBe(true);
          expect(entry.max.cm).toBeGreaterThan(entry.min.cm);
        }
      }),
      { numRuns: 5000 },
    );
  });

  it('reads any text as a size it could spell, or not at all', () => {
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

describe('thicknessTyped', () => {
  it('says back what the text was taken to mean, and nothing for a plain number or no text', () => {
    expect(thicknessTyped('3 1/2', true)).toEqual({ unread: false, says: 'That’s 3 1/2″.' });
    // A fraction stays one, as the report shows it, and never a decimal nobody measured.
    expect(thicknessTyped('3/8', true).says).toBe('That’s 3/8″.');
    expect(thicknessTyped('3-4', true)).toEqual({ unread: false, says: 'That’s 3 to 4″.' });
    expect(thicknessTyped('4+', true)).toEqual({ unread: false, says: 'That’s at least 4″.' });
    for (const typed of ['3.5', '', '  ']) {
      expect(thicknessTyped(typed, true)).toEqual({ unread: false, says: null });
    }
  });

  it('says when it could not be read, and takes one number for either end of a range', () => {
    expect(thicknessTyped('4-3', true)).toEqual({
      unread: true,
      says: expect.stringContaining('smaller number first'),
    });
    expect(thicknessTyped('11/2', false)).toEqual({
      unread: true,
      says: unreadThicknessWords(false),
    });
    expect(thicknessTyped('3-4', false)).toEqual({ unread: true, says: ONE_NUMBER_EACH });
  });
});

describe('thicknessAnswerTyped', () => {
  const none = {
    mode: 'single',
    method: 'measured',
    value: '',
    min: '',
    max: '',
    pokes: '',
  } as const;
  it('is only what is typed in the boxes they are answering in', () => {
    const typed = (over: object) => thicknessAnswerTyped({ ...none, ...over });
    expect(typed({})).toBe(false);
    expect(typed({ value: ' ' })).toBe(false);
    expect(typed({ value: 'about 4' })).toBe(true);
    expect(typed({ mode: 'poke', value: '4' })).toBe(true);
    expect(typed({ mode: 'spot', value: '4', min: '3', max: '4' })).toBe(false);
    expect(typed({ mode: 'range', value: '4' })).toBe(false);
    expect(typed({ mode: 'range', min: '4' })).toBe(true);
    expect(typed({ mode: 'range', max: '4' })).toBe(true);
  });
});

describe('thicknessWaiting', () => {
  const none = {
    mode: 'single',
    method: 'measured',
    value: '',
    min: '',
    max: '',
    pokes: '',
  } as const;

  it('is what the boxes hold out of sight, and nothing that is on the report', () => {
    for (const mode of ['single', 'range', 'poke', 'spot'] as const)
      expect(thicknessWaiting({ ...none, mode })).toBe(false);
    expect(thicknessWaiting({ ...none, value: '4' })).toBe(false);
    expect(thicknessWaiting({ ...none, mode: 'range', value: '4' })).toBe(true);
    // Once either box is filled, the one box's own text is only what they say.
    expect(thicknessWaiting({ ...none, mode: 'range', value: '3-4', min: '3', max: '4' })).toBe(
      false,
    );
    expect(thicknessWaiting({ ...none, mode: 'spot', min: '3' })).toBe(true);
    expect(thicknessWaiting({ ...none, value: '4', pokes: '3' })).toBe(true);
    expect(thicknessWaiting({ ...none, mode: 'poke', value: '4', pokes: '3' })).toBe(true);
    expect(thicknessWaiting({ ...none, mode: 'poke', method: 'told', value: '4' })).toBe(true);
    expect(thicknessWaiting({ ...none, mode: 'poke', method: 'estimated', value: '4' })).toBe(
      false,
    );
  });

  it('is said while a thickness is what waits', () => {
    const said = (over: object) => thicknessWaitingWords({ ...none, ...over });
    expect(said({ mode: 'range', value: '3 1/2' })).toBe(
      'The 3 1/2″ you typed isn’t on your report now. It’s still here if you go back.',
    );
    expect(said({ mode: 'spot', value: '3-4', min: '3', max: '4' })).toMatch(/^The 3–4″ you typed/);
    expect(said({ mode: 'spot', value: '4+', min: '4' })).toMatch(
      /^The 4\+″ you typed|^The 4″\+ you/,
    );
    // In the unit it was typed in, whichever the box asks for.
    expect(said({ mode: 'spot', value: '8', units: 'metric' })).toMatch(/^The 8 cm you typed/);
    expect(said({ mode: 'spot', value: '8-10 cm' })).toMatch(/^The 8–10 cm you typed/);
    expect(said({ mode: 'spot', value: '3 in', units: 'metric' })).toMatch(/^The 3″ you typed/);
    // One nobody could read is out of sight too, and said to be, as they typed it.
    expect(said({ mode: 'spot', value: ' 4ish ' })).toBe(
      'The “4ish” you typed isn’t on your report now. It’s still here if you go back.',
    );
    expect(said({ mode: 'spot', value: 'somewhere between three and four' })).toBe(
      'What you typed isn’t on your report now. It’s still here if you go back.',
    );
    expect(said({ mode: 'spot', min: '6', max: '4ish' })).toMatch(/^The “6–4ish” you typed/);
    expect(said({ mode: 'spot', pokes: '3' })).toBeNull();
    expect(said({ mode: 'single', value: '4', pokes: '3' })).toBeNull();
    expect(said({ mode: 'poke', value: '4' })).toBeNull();
    expect(said({ mode: 'range' })).toBeNull();
  });
});

describe('thicknessBoxesUnread', () => {
  const boxes = { value: 'about 3', min: '3', max: '4' };
  it('asks only the boxes on screen', () => {
    expect(thicknessBoxesUnread('single', boxes)).toBe(true);
    expect(thicknessBoxesUnread('poke', boxes)).toBe(true);
    expect(thicknessBoxesUnread('spot', boxes)).toBe(false);
    expect(thicknessBoxesUnread('range', boxes)).toBe(false);
    expect(thicknessBoxesUnread('range', { ...boxes, max: '4ish' })).toBe(true);
    expect(thicknessBoxesUnread('single', { ...boxes, value: '3-4' })).toBe(false);
    expect(thicknessBoxesUnread('range', { ...boxes, min: '3-4' })).toBe(true);
  });

  it('holds a range that runs backward, in whatever it was typed, and nothing half typed', () => {
    expect(thicknessBoxesUnread('range', { value: '', min: '6 1/2', max: '4.5' })).toBe(true);
    expect(thicknessBoxesUnread('single', { value: '5', min: '6 1/2', max: '4.5' })).toBe(false);
    expect(rangeBackward({ min: '9 cm', max: '3' })).toBe(true);
    expect(rangeBackward({ min: '7 cm', max: '3' })).toBe(false);
    for (const [min, max] of [
      ['4.5', '4 1/2'],
      ['6', ''],
      ['', '4'],
      ['6', '4ish'],
    ] as const)
      expect(rangeBackward({ min, max })).toBe(false);
  });

  it('never lets a range be stored with its ends the wrong way around', () => {
    const inch = fc.integer({ min: 0, max: 400 }).map((n) => n / 4);
    fc.assert(
      fc.property(inch, inch, (a, b) => {
        expect(rangeBackward({ min: String(a), max: String(b) })).toBe(a > b);
      }),
    );
  });
});

describe('carryThicknessBoxes', () => {
  const one = (value: string) => carryThicknessBoxes({ value, min: '7', max: '8' }, 'one');
  const two = (min: string, max: string, value = '9') =>
    carryThicknessBoxes({ value, min, max }, 'two');

  it('takes what is typed along, and leaves nothing behind that was replaced or cleared', () => {
    expect(one('3-4')).toMatchObject({ min: '3', max: '4' });
    expect(one('4+')).toMatchObject({ min: '4', max: '' });
    expect(one('5')).toEqual({ value: '5', min: '', max: '' });
    expect(one('')).toEqual({ value: '', min: '', max: '' });
    expect(two('3', '4').value).toBe('3–4');
    expect(two('3 1/2', '').value).toBe('3 1/2+');
    expect(two('', '6').value).toBe('0–6');
    expect(two('', ' ', '').value).toBe('');
  });

  it('keeps one number to go back to while the two boxes are empty', () => {
    for (const value of ['4', '3 1/2', '9 cm']) {
      const range = one(value);
      expect(range).toEqual({ value, min: '', max: '' });
      expect(carryThicknessBoxes(range, 'two').value).toBe(value);
    }
  });

  it('takes text it can’t read along as text, never as half a range nobody typed', () => {
    expect(one('4-3')).toEqual({ value: '4-3', min: '4-3', max: '' });
    for (const [min, max] of [
      ['3-4', '5'],
      ['3', 'about 4'],
      ['x', ''],
    ] as const) {
      const { value } = two(min, max);
      expect(thicknessTyped(value, true).unread).toBe(true);
    }
    // Alone in one end it was a range all along, and in the one box it is read as it.
    expect(two('3-4', '').value).toBe('3-4');
  });
});

describe('a box that asks for centimeters', () => {
  it('takes a bare number as centimeters, and a unit as what it says', () => {
    expect(readThicknessEntry('8', 'metric')).toMatchObject({ kind: 'read', cm: 8, unit: 'cm' });
    expect(readThicknessEntry('8.5 cm', 'metric')).toMatchObject({ cm: 8.5, unit: 'cm' });
    expect(readThicknessEntry('3 1/4 in', 'metric')).toMatchObject({ inches: 3.25, unit: 'in' });
    expect(readThicknessEntry('8-10', 'metric')).toMatchObject({
      min: { cm: 8 },
      max: { cm: 10 },
      unit: 'cm',
    });
    expect(readThicknessEntry('8+', 'metric')).toMatchObject({ min: { cm: 8 }, unit: 'cm' });
    expect(readThicknessEntry('4+ in', 'metric')).toMatchObject({ min: { inches: 4 }, unit: 'in' });
  });

  it('says back what it took, in centimeters', () => {
    const says = (typed: string) => thicknessTyped(typed, true, 'metric').says;
    expect(says('8')).toBeNull();
    expect(says('8-10')).toBe('That’s 8 to 10 cm.');
    expect(says('8+')).toBe('That’s at least 8 cm.');
    expect(says('8 1/2')).toBe('That’s 8 1/2 cm.');
    // Typed in the other unit, it's what readers of this one will see.
    expect(says('3 1/4 in')).toBe('That’s 8 cm.');
    expect(says('3-4"')).toBe('That’s 8–10 cm.');
    expect(says('4"+')).toBe('That’s at least 10 cm.');
    expect(thicknessTyped('8 cm', true).says).toBe('That’s 3″.');
    expect(thicknessTyped('at least 8 cm', true).says).toBe('That’s at least 3″.');
    expect(thicknessTyped('at least 5.2 cm', true).says).toBe('That’s just over 2″ or more.');
  });

  it('asks again in centimeters', () => {
    expect(thicknessTyped('8ish', false, 'metric')).toEqual({
      unread: true,
      says: unreadThicknessWords(false, 'metric'),
    });
    expect(unreadThicknessWords(true, 'metric')).toMatch(/centimeters, like 8 or 8\.5.*like 8-10/);
    expect(unreadThicknessWords(true)).toMatch(/inches, like 3\.5 or 3 1\/2.*like 3-4/);
  });

  it('carries, waits and holds back as the inches do', () => {
    expect(carryThicknessBoxes({ value: '8-10', min: '', max: '' }, 'one', 'metric')).toMatchObject(
      { min: '8', max: '10' },
    );
    expect(carryThicknessBoxes({ value: '', min: '3 in', max: '10' }, 'two', 'metric').value).toBe(
      '7.62–10',
    );
    expect(rangeBackward({ min: '8', max: '3 in' }, 'metric')).toBe(true);
    expect(thicknessBoxesUnread('range', { value: '', min: '10', max: '8' }, 'metric')).toBe(true);
    expect(
      thicknessWaitingWords({
        mode: 'spot',
        method: 'measured',
        value: '8',
        min: '',
        max: '',
        pokes: '',
        units: 'metric',
      }),
    ).toMatch(/^The 8 cm you typed/);
    // As they typed it, in a box that asked for the other unit.
    expect(
      thicknessWaitingWords({
        mode: 'spot',
        method: 'measured',
        value: '8 cm',
        min: '',
        max: '',
        pokes: '',
      }),
    ).toMatch(/^The 8 cm you typed/);
  });
});

describe('thicknessRangeOf', () => {
  it('is what the two boxes say, with zero under a top alone', () => {
    expect(thicknessRangeOf({ min: '', max: '4' })).toEqual({
      minCm: 0,
      maxCm: inchesToCm(4),
      asTyped: { unit: 'in', low: '0', high: '4' },
    });
    expect(thicknessRangeOf({ min: '8', max: '' }, 'metric')).toEqual({
      minCm: 8,
      asTyped: { unit: 'cm', low: '8' },
    });
    expect(thicknessRangeOf({ min: '', max: 'x' })).toBeUndefined();
  });

  it('keeps two ends in two units as the centimeters they are', () => {
    expect(thicknessRangeOf({ min: '3', max: '10 cm' })).toEqual({
      minCm: inchesToCm(3),
      maxCm: 10,
    });
  });
});

describe('thicknessFigureOf', () => {
  it('is nothing where nothing was read', () => {
    expect(thicknessFigureOf({ kind: 'empty' })).toBeUndefined();
    expect(thicknessFigureOf({ kind: 'unread' })).toBeUndefined();
    expect(thicknessBoxText({})).toBe('');
    expect(thicknessEndTexts({ valueCm: 8 })).toEqual({ min: '', max: '' });
  });
});

describe('thicknessInBoxes', () => {
  const none = { value: '', min: '', max: '' };
  it('says what the boxes on screen say', () => {
    expect(thicknessInBoxes('single', { ...none, value: '8' }, 'metric')).toEqual({
      valueCm: 8,
      asTyped: { unit: 'cm', low: '8' },
    });
    expect(thicknessInBoxes('poke', { ...none, value: '3-4' }, 'us')).toMatchObject({
      asTyped: { unit: 'in', low: '3', high: '4' },
    });
    expect(thicknessInBoxes('range', { ...none, value: '9', max: '4' }, 'us')).toMatchObject({
      minCm: 0,
      maxCm: inchesToCm(4),
    });
    expect(thicknessInBoxes('single', none, 'us')).toBeUndefined();
    expect(thicknessInBoxes('range', { ...none, value: '9' }, 'us')).toBeUndefined();
    expect(thicknessInBoxes('spot', { ...none, value: '9' }, 'us')).toBeUndefined();
  });

  it('keeps an older row’s own centimeters behind a box nobody touched', () => {
    // 1.996″: a hair under two inches, shown to the hundredth as 2.
    const thin = { valueCm: 1.996 * 2.54 };
    const box = thicknessBoxText(thin);
    expect(box).toBe('2');
    expect(thicknessInBoxes('single', { ...none, value: box }, 'us', thin)).toEqual(thin);
    const range = { minCm: 1.996 * 2.54, maxCm: inchesToCm(3) };
    const ends = thicknessEndTexts(range);
    expect(thicknessInBoxes('range', { ...none, ...ends }, 'us', range)?.minCm).toBe(range.minCm);
    // The end that was corrected is as typed; the other isn't, so nothing says it was.
    expect(thicknessInBoxes('range', { ...none, ...ends, max: '4' }, 'us', range)).toEqual({
      minCm: range.minCm,
      maxCm: inchesToCm(4),
    });
    expect(thicknessInBoxes('range', { ...none, min: '1', max: ends.max }, 'us', range)).toEqual({
      minCm: inchesToCm(1),
      maxCm: inchesToCm(3),
      asTyped: { unit: 'in', low: '1', high: '3' },
    });
  });
});

describe('thicknessBoxesIn', () => {
  const boxes = { value: '3.5', min: '3 1/2', max: '10 cm', pokes: '2' };
  it('gives a bare number the unit it was typed in, and leaves the rest', () => {
    expect(thicknessBoxesIn(boxes, 'us', 'us')).toBe(boxes);
    expect(thicknessBoxesIn(boxes, 'us', 'metric')).toEqual({
      value: '3.5 in',
      min: '3 1/2 in',
      max: '10',
      pokes: '2',
    });
    expect(thicknessBoxesIn({ value: 'thin', min: '', max: '8+' }, 'metric', 'us')).toEqual({
      value: 'thin',
      min: '',
      max: '8+ cm',
    });
  });
});

describe('the unit beside what’s typed', () => {
  it('is there with a number in the box, and not where the text or the placeholder says one', () => {
    for (const typed of ['4', '3 1/2', '3-4', '3 to 4', 'at least 4', '4 or more', 'x']) {
      expect(thicknessUnitBeside(typed, 'us')).toBe('in');
      expect(thicknessUnitBeside(typed, 'metric')).toBe('cm');
    }
    for (const typed of [
      '',
      ' ',
      '4 in',
      '4in',
      '4"',
      '3″–4″',
      "4''",
      '4 inches',
      '8 cm',
      '8cm',
      '8 centimeters',
    ])
      expect(thicknessUnitBeside(typed, 'us')).toBeNull();
  });
});
