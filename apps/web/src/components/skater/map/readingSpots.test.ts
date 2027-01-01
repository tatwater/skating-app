import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { boxAround, onReading, placeReadings, type ReadingModel, tagWords } from './readingSpots';

const reading = (letter: string, lng: number, lat: number, over: Partial<ReadingModel> = {}) => ({
  letter,
  text: '4″',
  said: '4″ (measured)',
  thin: false,
  lng,
  lat,
  ...over,
});
/** A degree is a pixel. */
const flat = ([x, y]: [number, number]) => ({ x, y });
const SIZE = { width: 400, height: 200 };

describe('a report’s readings on its map', () => {
  it('each has its own plate where there’s room', () => {
    const tags = placeReadings(flat, [reading('A', 100, 100), reading('B', 200, 100)]);
    expect(tags.map(({ id, x, y }) => [id, x, y])).toEqual([
      ['A', 100, 100],
      ['B', 200, 100],
    ]);
  });

  it('two on a spot share one, a row each, with the thin one first', () => {
    const [tag, ...rest] = placeReadings(flat, [
      reading('A', 100, 100),
      reading('B', 100, 100, { text: '1.5″', said: '1.5″ (measured)', thin: true }),
    ]);
    expect(rest).toEqual([]);
    expect(tag?.rows.map(({ letter }) => letter)).toEqual(['B', 'A']);
    expect(tag && tagWords(tag)).toBe(
      'Thickness reading B: 1.5″ (measured). Thickness reading A: 4″ (measured)',
    );
  });

  it('counts the ones a plate has no row for, and never a thin one before a thicker', () => {
    const many = 'ABCDEF'.split('').map((l) => reading(l, 50, 150, { thin: l === 'F' }));
    const [tag] = placeReadings(flat, many);
    expect(tag?.rows.map(({ letter }) => letter)).toEqual(['F', 'A', 'B']);
    expect(tag?.more).toBe(3);
    expect(tag && tagWords(tag)).toMatch(/3 more here$/);
  });

  it('goes to the side where it’s out from under what’s drawn over it, and above it where it may', () => {
    const at = [reading('A', 100, 100)];
    const side = (clearOf: { x: number; y: number }[], size?: typeof SIZE) =>
      placeReadings(
        flat,
        at,
        clearOf.map((m) => boxAround(m, 10)),
        size,
      )[0]?.side;
    expect(side([])).toBe('above');
    expect(side([{ x: 100, y: 80 }])).toBe('below');
    expect(
      side([
        { x: 100, y: 80 },
        { x: 100, y: 120 },
      ]),
    ).toBe('right');
    // Under something on every side, it still shows.
    expect(
      side(
        [80, 120].flatMap((n) => [
          { x: 100, y: n },
          { x: n, y: 100 },
        ]),
      ),
    ).toBe('above');
  });

  it('stays whole at a picture’s edges, even under a hazard there', () => {
    for (const [x, y] of [
      [3, 100],
      [398, 100],
      [200, 4],
      [200, 197],
    ] as const) {
      const clearOf = [boxAround({ x: 200, y: 30 }, 10)];
      const box = placeReadings(flat, [reading('A', x, y)], clearOf, SIZE)[0]?.box;
      expect(box && box.left >= 0 && box.right <= SIZE.width).toBe(true);
      expect(box && box.top >= 0 && box.bottom <= SIZE.height).toBe(true);
    }
  });

  it('loses none and puts no plate over another, however they lie', () => {
    const at = fc.record({
      x: fc.integer({ min: 0, max: 400 }),
      y: fc.integer({ min: 0, max: 200 }),
      thin: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(at, { maxLength: 12 }), (spots) => {
        const readings = spots.map(({ x, y, thin }, i) =>
          reading(String.fromCharCode(65 + i), x, y, { thin }),
        );
        const tags = placeReadings(flat, readings, [], SIZE);
        expect(tags.reduce((n, { rows, more }) => n + rows.length + more, 0)).toBe(spots.length);
        for (const a of tags)
          for (const b of tags)
            if (a !== b)
              expect(
                a.box.left < b.box.right &&
                  b.box.left < a.box.right &&
                  a.box.top < b.box.bottom &&
                  b.box.top < a.box.bottom,
              ).toBe(false);
        // Never a thicker one on a plate that has only counted a thin one.
        for (const { rows } of tags)
          expect(rows.map(({ thin }) => thin)).toEqual(
            rows.map(({ thin }) => thin).sort((a, b) => Number(b) - Number(a)),
          );
      }),
    );
  });

  it('a press is on one by its plate or near its spot', () => {
    const tags = placeReadings(flat, [reading('A', 100, 100)]);
    expect(onReading(tags, { x: 105, y: 80 }, 8)).toBe(true);
    expect(onReading(tags, { x: 104, y: 104 }, 8)).toBe(true);
    expect(onReading(tags, { x: 100, y: 120 }, 8)).toBe(false);
  });
});
