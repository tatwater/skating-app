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

/** How far a box is from a spot. */
const from = (box: Box, { x, y }: { x: number; y: number }) =>
  Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));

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

  it('has the letters of the ones a plate has no row for, and never a thin one among them before a thicker', () => {
    const many = 'ABCDEF'.split('').map((l) => reading(l, 50, 150, { thin: l === 'F' }));
    const [tag] = placeReadings(flat, many);
    expect(tag?.rows.map(({ letter }) => letter)).toEqual(['F', 'A', 'B']);
    expect(tag?.more).toEqual(['C', 'D', 'E']);
    expect(tag && tagWords(tag)).toMatch(/3 more here, C, D, E$/);
  });

  it('lists the lowest of several that are all over the line, and has the letters alone of only higher ones', () => {
    const [tag] = placeReadings(
      flat,
      [7, 6, 5, 4, 2.25].map((inches, i) => reading('ABCDE'[i] as string, 50, 150, { inches })),
    );
    expect(tag?.rows.map(({ inches }) => inches)).toEqual([2.25, 4, 5]);
    expect(tag).toMatchObject({ more: ['B', 'A'], moreThin: 0 });
  });

  it('says when one it has only the letter of is thin', () => {
    const at = [2, 1.5, 1, 1.75, 1.25, 5].map((inches, i) =>
      reading('ABCDEF'[i] as string, 50, 150, { inches, thin: inches <= 2 }),
    );
    const [tag] = placeReadings(flat, at);
    expect(tag?.rows.map(({ inches }) => inches)).toEqual([1, 1.25, 1.5]);
    expect(tag).toMatchObject({ more: ['D', 'A', 'F'], moreThin: 2 });
    expect(tag && tagWords(tag)).toMatch(/\. 3 more here, D, A, F, 2 of them thin$/);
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

  /** Nothing for a long way round B but hazards. */
  const walled = () => {
    const clearOf: Box[] = [];
    for (let x = 100; x <= 300; x += 18)
      for (let y = 0; y <= 200; y += 18)
        if (Math.max(Math.abs(x - 200), Math.abs(y - 100)) > 19)
          clearOf.push(boxAround({ x, y }, 10));
    return clearOf;
  };

  it('has its letter on its spot before its plate is far off, and never another’s plate', () => {
    const [a, b, ...rest] = placeReadings(flat, [reading('A', 90, 100), reading('B', 200, 100)], {
      clearOf: walled(),
      size: SIZE,
    });
    expect(rest).toEqual([]);
    expect(a?.rows.map(({ letter }) => letter)).toEqual(['A']);
    expect(a?.lettered).toBeUndefined();
    expect(b).toMatchObject({ id: 'B', x: 200, y: 100, at: { x: 0, y: 0 }, lettered: true });
    // Its figure is there to be heard, and its dot to be pressed.
    expect(b && tagWords(b)).toBe('Thickness reading B: 4″ (measured)');
    expect(onReading(b ? [b] : [], { x: 203, y: 100 }, 0)).toBe(true);
  });

  it('has its letter out from under a hazard on its spot, on a stem, where its plate has no room', () => {
    const on = [...walled(), boxAround({ x: 200, y: 100 }, 10)];
    const tags = placeReadings(flat, [reading('A', 90, 100), reading('B', 200, 100)], {
      clearOf: on,
      size: SIZE,
    });
    expect(tags.map(({ id, lettered }) => [id, lettered])).toEqual([
      ['A', undefined],
      ['B', true],
    ]);
    const b = tags[1];
    expect(b).toMatchObject({ x: 200, y: 100 });
    expect(b?.at).not.toEqual({ x: 0, y: 0 });
    for (const hazard of on) expect(b && meet(b.box, hazard)).toBe(false);
  });

  it('puts letters that would cover one another together, between their spots, and no others', () => {
    const near = [
      reading('T', 20, 20, { thin: true, inches: 1 }),
      reading('A', 194, 100, { inches: 5 }),
      reading('B', 206, 100, { inches: 4 }),
    ];
    const [, both, ...rest] = placeReadings(flat, near, { clearOf: walled(), size: SIZE });
    expect(rest).toEqual([]);
    expect(both).toMatchObject({ lettered: true, x: 200, y: 100, at: { x: 0, y: 0 } });
    expect(both?.rows.map(({ letter }) => letter)).toEqual(['B', 'A']);
    // Farther apart, and with a wall between each and room for a figure, each has its own.
    const walls = walled().map(({ left, right, top, bottom }) => ({ left, right, top, bottom }));
    const apart = placeReadings(
      flat,
      [
        reading('T', 20, 20, { thin: true, inches: 1 }),
        reading('A', 191, 92),
        reading('B', 209, 108),
      ],
      { clearOf: walls, size: SIZE },
    );
    expect(apart.slice(1).map(({ rows, lettered }) => [rows.length, lettered])).toEqual([
      [1, true],
      [1, true],
    ]);
  });

  it('puts the letters of several at one hole together', () => {
    const two = [
      reading('A', 20, 20, { inches: 3 }),
      reading('B', 200, 100),
      reading('C', 201, 100),
    ];
    const [, both] = placeReadings(flat, two, { clearOf: walled(), size: SIZE });
    expect(both).toMatchObject({ lettered: true, more: [] });
    expect(both?.rows.map(({ letter }) => letter)).toEqual(['B', 'C']);
  });

  it('has a thin one’s figure farther off, where that’s still nearest its own spot', () => {
    const tags = (spots: ReadingModel[]) =>
      placeReadings(flat, spots, { clearOf: walled(), size: SIZE });
    const thin = reading('B', 200, 100, { thin: true, inches: 1 });
    // The thinnest always.
    const [first] = tags([reading('A', 90, 100), thin]);
    expect(first).toMatchObject({ id: 'B' });
    expect(first?.lettered).toBeUndefined();
    expect(first && (first.box.right < 90 || first.box.left > 308)).toBe(true);
    // And a second, until it would be read as another's.
    const second = (...others: ReadingModel[]) =>
      tags([reading('D', 20, 20, { thin: true, inches: 0.5 }), thin, ...others]).find(
        ({ id }) => id === 'B',
      )?.lettered;
    expect(second()).toBeUndefined();
    expect(second(reading('E', 330, 100), reading('F', 70, 100))).toBe(true);
  });

  it('gives the thinnest its plate even beside another’s spot, which then has a letter and no figure', () => {
    const around = [0, 45, 90, 135, 180, 225, 270, 315].map((deg, i) =>
      reading(
        'BCDEFGHI'[i] as string,
        200 + 12 * Math.cos((deg * Math.PI) / 180),
        100 + 12 * Math.sin((deg * Math.PI) / 180),
      ),
    );
    const [first, ...rest] = placeReadings(flat, [
      reading('A', 200, 100, { thin: true, inches: 1 }),
      ...around,
    ]);
    expect(first).toMatchObject({ id: 'A' });
    expect(first?.lettered).toBeUndefined();
    const nearer = around.filter(
      (r) => first && from(first.box, flat([r.lng, r.lat])) <= from(first.box, first),
    );
    expect(nearer.length).toBeGreaterThan(0);
    for (const { letter } of nearer)
      expect(rest.find(({ rows }) => rows.some((r) => r.letter === letter))?.lettered).toBe(true);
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

  it('puts no plate nearer another’s spot, and each figure and letter where it can be seen, however they lie', () => {
    const at = (width: number, height: number) =>
      fc.record({
        x: fc.integer({ min: 0, max: width }),
        y: fc.integer({ min: 0, max: height }),
        inches: fc.integer({ min: 1, max: 8 }),
      });
    // Anywhere, and as close together as on a lake drawn small.
    const layout = fc.constantFrom([400, 200], [70, 135], [30, 30]).chain(([w = 0, h = 0]) =>
      fc.record({
        spots: fc.array(at(w, h), { minLength: 1, maxLength: 12 }),
        over: fc.array(at(w, h), { maxLength: 8 }),
      }),
    );
    fc.assert(
      fc.property(layout, ({ spots, over }) => {
        const moved = (v: { x: number; y: number }) => ({ x: v.x + 20, y: v.y + 10 });
        const size = { width: 440, height: 220 };
        const clearOf = over.map((h) => boxAround(moved(h), 10));
        const readings = spots.map((spot, i) =>
          reading(String.fromCharCode(65 + i), moved(spot).x, moved(spot).y, {
            thin: spot.inches <= 2,
            inches: spot.inches,
          }),
        );
        const tags = placeReadings(flat, readings, { clearOf, size });
        const plates = tags.filter(({ lettered }) => !lettered).map(({ box }) => box);
        for (const box of plates) {
          for (const other of [...plates, ...clearOf])
            if (other !== box) expect(meet(other, box)).toBe(false);
          expect(box.left >= 0 && box.top >= 0).toBe(true);
          expect(box.right <= size.width && box.bottom <= size.height).toBe(true);
        }

        // And so can every letter that's alone: it isn't only drawn.
        for (const { lettered, box } of tags) {
          if (!lettered) continue;
          for (const other of [...tags.map((tag) => tag.box), ...clearOf])
            if (other !== box) expect(meet(other, box)).toBe(false);
          expect(box.left >= 0 && box.top >= 0).toBe(true);
          expect(box.right <= size.width && box.bottom <= size.height).toBe(true);
        }

        // The thinnest has its figure, on a plate, whatever else there's room for.
        const [first, ...rest] = tags;
        expect(first?.lettered).toBeUndefined();
        expect(first?.rows[0]?.inches).toBe(Math.min(...spots.map(({ inches }) => inches)));

        // None is lost: each letter is once on the map, with its figure or without.
        const letters = tags.flatMap(({ rows, more }) => [
          ...rows.map(({ letter }) => letter),
          ...more,
        ]);
        expect(letters.sort()).toEqual(readings.map(({ letter }) => letter));
        const hole = (tag: (typeof tags)[number]) =>
          readings.filter((r) => Math.hypot(r.lng - tag.x, r.lat - tag.y) < 6);
        const nearerThanOwn = (tag: (typeof tags)[number]) =>
          readings.filter(
            (r) =>
              !tag.rows.includes(r) &&
              !(tag.more.length > 0 && hole(tag).includes(r)) &&
              from(tag.box, flat([r.lng, r.lat])) <= from(tag.box, tag),
          );
        for (const tag of rest) if (!tag.lettered) expect(nearerThanOwn(tag)).toEqual([]);
        // Where it can't keep to that, what it's beside has no figure for it to be taken for.
        const figured = rest.flatMap(({ rows, lettered }) => (lettered ? [] : rows));
        for (const near of first ? nearerThanOwn(first) : []) expect(figured).not.toContain(near);

        for (const { rows } of tags)
          expect(rows.map(({ inches }) => inches)).toEqual(
            rows.map(({ inches }) => inches).sort((a, b) => (a ?? 0) - (b ?? 0)),
          );
      }),
      { numRuns: 400 },
    );
  });

  it('a press is on one by its plate or near its spot', () => {
    const tags = placeReadings(flat, [reading('A', 100, 100)]);
    expect(onReading(tags, { x: 105, y: 80 }, 8)).toBe(true);
    expect(onReading(tags, { x: 104, y: 104 }, 8)).toBe(true);
    expect(onReading(tags, { x: 100, y: 120 }, 8)).toBe(false);
  });
});
