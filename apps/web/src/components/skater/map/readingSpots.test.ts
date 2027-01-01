import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  type Box,
  boxAround,
  onReading,
  placeReadings,
  type ReadingModel,
  tagWords,
} from './readingSpots';

const reading = (letter: string, lng: number, lat: number, over: Partial<ReadingModel> = {}) => ({
  letter,
  text: '4″',
  said: '4″ (measured)',
  thin: false,
  inches: 4,
  lng,
  lat,
  ...over,
});
/** A degree is a pixel. */
const flat = ([x, y]: [number, number]) => ({ x, y });
const SIZE = { width: 400, height: 200 };
const meet = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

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

  it('lists the lowest of several that are all over the line, and counts only higher ones', () => {
    const [tag] = placeReadings(
      flat,
      [7, 6, 5, 4, 2.25].map((inches, i) => reading('ABCDE'[i] as string, 50, 150, { inches })),
    );
    expect(tag?.rows.map(({ inches }) => inches)).toEqual([2.25, 4, 5]);
    expect(tag).toMatchObject({ more: 2, moreThin: 0 });
  });

  it('says when one it only counts is thin', () => {
    const at = [2, 1.5, 1, 1.75, 1.25, 5].map((inches, i) =>
      reading('ABCDEF'[i] as string, 50, 150, { inches, thin: inches <= 2 }),
    );
    const [tag] = placeReadings(flat, at);
    expect(tag?.rows.map(({ inches }) => inches)).toEqual([1, 1.25, 1.5]);
    expect(tag).toMatchObject({ more: 3, moreThin: 2 });
    expect(tag && tagWords(tag)).toMatch(/\. 3 more here, 2 of them thin$/);
    // Its line has the room.
    const wide = (t: typeof tag) => (t ? t.box.right - t.box.left : 0);
    expect(wide(tag)).toBeGreaterThan(wide(placeReadings(flat, at.slice(0, 3))[0]));
  });

  it('has the thinnest first of several thin ones, as the warning does', () => {
    const [tag] = placeReadings(flat, [
      reading('A', 100, 100, { inches: 6 }),
      reading('B', 100, 100, { thin: true, inches: null }),
      reading('C', 100, 100, { thin: true, inches: 2 }),
      reading('D', 100, 100, { thin: true, inches: 1 }),
      reading('E', 100, 100, { inches: 3 }),
    ]);
    expect(tag?.rows.map(({ letter }) => letter)).toEqual(['D', 'C', 'B']);
  });

  it('goes where it’s out from under what’s drawn over it, as near as it can, and above where it may', () => {
    const at = (...clearOf: [number, number][]) => {
      const [tag] = placeReadings(flat, [reading('A', 100, 100)], {
        clearOf: clearOf.map(([x, y]) => boxAround({ x, y }, 10)),
      });
      return tag && { x: Math.round(tag.at.x), y: Math.round(tag.at.y) };
    };
    const above = at() as { x: number; y: number };
    expect(above.x).toBe(0);
    expect(above.y).toBeLessThan(0);
    const below = at([100, 80]) as { x: number; y: number };
    expect(below.x).toBe(0);
    expect(below.y).toBeGreaterThan(0);
    const right = at([100, 80], [100, 120]) as { x: number; y: number };
    expect(right.y).toBe(0);
    expect(right.x).toBeGreaterThan(0);
    // Under something on every side near it, it goes farther, on a longer stem.
    const far = at([100, 80], [100, 120], [80, 100], [120, 100], [80, 80], [120, 80]);
    expect(Math.hypot(far?.x ?? 0, far?.y ?? 0)).toBeGreaterThan(right.x);
  });

  it('leaves a photo and another reading’s spot to be seen where there’s room', () => {
    const [tag] = placeReadings(flat, [reading('A', 100, 100), reading('B', 100, 125)], {
      avoid: [boxAround({ x: 100, y: 78 }, 10)],
    });
    expect(tag?.at.y).toBe(0);
    // Nor does its stem go through one, on the way to a plate that's past it.
    const over = { x: 100, y: 88 };
    const hazards = [70, 130].map((x) => boxAround({ x, y: 100 }, 10));
    const [past] = placeReadings(flat, [reading('A', 100, 100)], {
      clearOf: hazards,
      avoid: [boxAround(over, 3)],
    });
    expect(past?.at.y).toBeGreaterThan(0);
  });

  it('shares the nearest’s plate before its own is far off, unless it’s thin', () => {
    // Nothing for a long way round B but hazards.
    const clearOf: Box[] = [];
    for (let x = 100; x <= 300; x += 18)
      for (let y = 0; y <= 200; y += 18) clearOf.push(boxAround({ x, y }, 10));
    const tags = (thin: boolean) =>
      placeReadings(flat, [reading('A', 90, 100), reading('B', 200, 100, { thin })], {
        clearOf,
        size: SIZE,
      });
    expect(tags(false).map(({ rows }) => rows.length)).toEqual([2]);
    expect(tags(true).map(({ rows }) => rows.length)).toEqual([1, 1]);
    const box = tags(true).find(({ id }) => id === 'B')?.box;
    expect(box && (box.right < 90 || box.left > 308)).toBe(true);
  });

  it('never counts a second thin one into the first’s plate, however far its own has to be', () => {
    const clearOf: Box[] = [];
    for (let x = 100; x <= 300; x += 18)
      for (let y = 0; y <= 200; y += 18) clearOf.push(boxAround({ x, y }, 10));
    const plates = (thin: boolean) =>
      placeReadings(
        flat,
        [
          reading('A', 90, 100, { thin: true, inches: 1 }),
          reading('B', 200, 100, { thin, inches: 2 }),
        ],
        { clearOf, size: SIZE },
      ).map(({ rows }) => rows.map(({ letter }) => letter));
    expect(plates(true)).toEqual([['A'], ['B']]);
    expect(plates(false)).toEqual([['A', 'B']]);
  });

  it('stays whole at a picture’s edges, even under a hazard there', () => {
    for (const [x, y] of [
      [3, 100],
      [398, 100],
      [200, 4],
      [200, 197],
    ] as const) {
      const clearOf = [boxAround({ x: 200, y: 30 }, 10)];
      const box = placeReadings(flat, [reading('A', x, y)], { clearOf, size: SIZE })[0]?.box;
      expect(box && box.left >= 0 && box.right <= SIZE.width).toBe(true);
      expect(box && box.top >= 0 && box.bottom <= SIZE.height).toBe(true);
    }
  });

  it('loses none, and puts no plate over another or under a hazard, however they lie', () => {
    const at = fc.record({
      x: fc.integer({ min: 0, max: 400 }),
      y: fc.integer({ min: 0, max: 200 }),
      thin: fc.boolean(),
    });
    fc.assert(
      fc.property(
        fc.array(at, { maxLength: 12 }),
        fc.array(at, { maxLength: 8 }),
        (spots, over) => {
          const clearOf = over.map((h) => boxAround(h, 10));
          const readings = spots.map(({ x, y, thin }, i) =>
            reading(String.fromCharCode(65 + i), x, y, { thin }),
          );
          const tags = placeReadings(flat, readings, { clearOf, size: SIZE });
          expect(tags.reduce((n, { rows, more }) => n + rows.length + more, 0)).toBe(spots.length);
          for (const { box } of tags) {
            for (const other of [...tags.map((t) => t.box), ...clearOf])
              if (other !== box) expect(meet(other, box)).toBe(false);
            expect(box.left >= 0 && box.top >= 0).toBe(true);
            expect(box.right <= SIZE.width && box.bottom <= SIZE.height).toBe(true);
          }
          // Never a thicker one on a plate that has only counted a thin one.
          expect(
            tags.reduce((n, t) => n + t.moreThin + t.rows.filter((r) => r.thin).length, 0),
          ).toBe(spots.filter(({ thin }) => thin).length);
          for (const { rows } of tags)
            expect(rows.map(({ thin }) => thin)).toEqual(
              rows.map(({ thin }) => thin).sort((a, b) => Number(b) - Number(a)),
            );
        },
      ),
    );
  });

  it('a press is on one by its plate or near its spot', () => {
    const tags = placeReadings(flat, [reading('A', 100, 100)]);
    expect(onReading(tags, { x: 105, y: 80 }, 8)).toBe(true);
    expect(onReading(tags, { x: 104, y: 104 }, 8)).toBe(true);
    expect(onReading(tags, { x: 100, y: 120 }, 8)).toBe(false);
  });
});
