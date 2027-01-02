import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { photoNumbers, photoPinWide } from '@/components/kit/map-marks';

import { type Box, boxAround } from '../map/readingSpots';
import { type PhotoSpot, photoGroups, placePhotos } from './photoSpots';

const size = { width: 390, height: 168 };
const place = (
  photos: PhotoSpot[],
  around: { clearOf?: Box[]; dots?: { x: number; y: number }[] } = {},
) => placePhotos(photoGroups(photos), { clearOf: [], dots: [], size, ...around });
const hazard = (x: number, y: number) => boxAround({ x, y }, 10);
/** A pin's number, as it's drawn. */
const numberOf = ({ label, x, y, at }: ReturnType<typeof place>[number]): Box => {
  const half = photoPinWide(label) / 2 - 2;
  return {
    left: x + at.x - half,
    right: x + at.x + half,
    top: y + at.y - 6,
    bottom: y + at.y + 6,
  };
};
const meet = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe('the numbers on a pin', () => {
  it.each([
    [[4], '4'],
    [[12], '12'],
    [[3, 2], '2, 3'],
    [[1, 2, 3], '1–3'],
    [[1, 2, 3, 5], '1–3, 5'],
    [[1, 3, 5, 7], '1, 3, 5, 7'],
    [[1, 3, 5, 12], '1, 3, 5 +1'],
    [[1, 3, 5, 7, 9], '1, 3, 5 +2'],
    [[1, 3, 5, 7, 8, 9], '1, 3, 5 +3'],
  ])('%j is %s', (numbers, said) => {
    expect(photoNumbers(numbers)).toBe(said);
  });

  it('says how many there are, whatever they are, on a pin that stays short', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 1, max: 40 }), { minLength: 1 }), (numbers) => {
        const [list = '', more = '0'] = photoNumbers(numbers).split(' +');
        const listed = list.split(', ').flatMap((part) => {
          const [from = 0, to = from] = part.split('–').map(Number);
          return Array.from({ length: to - from + 1 }, (_, i) => from + i);
        });
        expect(listed).toEqual([...numbers].sort((a, b) => a - b).slice(0, listed.length));
        expect(listed.length + Number(more)).toBe(numbers.length);
        expect(photoPinWide(photoNumbers(numbers))).toBeLessThan(80);
      }),
    );
  });
});

describe('a picture’s photos', () => {
  it('are each on their spot, the first on top, where nothing is over them', () => {
    const photos = [
      { n: 1, x: 100, y: 80 },
      { n: 2, x: 115, y: 80 },
      { n: 3, x: 200, y: 80 },
    ];
    expect(place(photos).map(({ label, x, y, at }) => [label, x, y, at])).toEqual([
      ['3', 200, 80, { x: 0, y: 0 }],
      ['2', 115, 80, { x: 0, y: 0 }],
      ['1', 100, 80, { x: 0, y: 0 }],
    ]);
  });

  it('one under a hazard has its number beside it, and its spot where it was', () => {
    const [pin] = place([{ n: 1, x: 100, y: 80 }], { clearOf: [hazard(102, 81)] });
    expect(pin).toMatchObject({ label: '1', x: 100, y: 80, photos: [{ n: 1, x: 100, y: 80 }] });
    expect(Math.hypot(pin?.at.x ?? 0, pin?.at.y ?? 0)).toBeGreaterThan(14);
    expect(Math.hypot(pin?.at.x ?? 0, pin?.at.y ?? 0)).toBeLessThan(32);
  });

  it('one on a reading’s own spot has too: that’s drawn over it', () => {
    const [pin] = place([{ n: 1, x: 100, y: 80 }], { dots: [{ x: 100, y: 80 }] });
    expect(pin?.at).not.toEqual({ x: 0, y: 0 });
  });

  it('two that would hide each other share a pin with both numbers, over both spots', () => {
    const photos = [
      { n: 3, x: 108, y: 84 },
      { n: 2, x: 100, y: 80 },
    ];
    expect(place(photos)).toEqual([
      { photos: [photos[1], photos[0]], label: '2, 3', x: 104, y: 82, at: { x: 0, y: 0 } },
    ]);
  });

  it('one is never put off its spot by another that has to move', () => {
    const pins = place(
      [
        { n: 1, x: 100, y: 80 },
        { n: 2, x: 100, y: 58 },
      ],
      { clearOf: [hazard(100, 84)] },
    );
    const at = (label: string) => pins.find((pin) => pin.label === label)?.at;
    expect(at('2')).toEqual({ x: 0, y: 0 });
    expect(at('1')).not.toEqual({ x: 0, y: 0 });
  });

  it('one with no clear place anywhere near is on its spot, under what’s there', () => {
    const all = { left: 0, top: 0, right: 390, bottom: 168 };
    const pins = place([{ n: 1, x: 100, y: 80 }], { clearOf: [all] });
    expect(pins.map(({ at }) => at)).toEqual([{ x: 0, y: 0 }]);
  });

  it('can all be read, each told of once and at its own spot, wherever a few hazards are', () => {
    const spot = fc.record({
      x: fc.double({ min: 0, max: size.width, noNaN: true }),
      y: fc.double({ min: 0, max: size.height, noNaN: true }),
    });
    fc.assert(
      fc.property(
        fc.array(spot, { maxLength: 5 }),
        fc.array(spot, { maxLength: 3 }),
        fc.array(spot, { maxLength: 2 }),
        (spots, hazards, dots) => {
          const photos = spots.map((at, i) => ({ n: i + 1, ...at }));
          const clearOf = hazards.map(({ x, y }) => hazard(x, y));
          const pins = place(photos, { clearOf, dots });
          expect(pins.flatMap((pin) => pin.photos).sort((a, b) => a.n - b.n)).toEqual(photos);
          const boxes = pins.map(numberOf);
          boxes.forEach((box, i) => {
            for (const mark of [...clearOf, ...dots.map((dot) => boxAround(dot, 4.5))])
              expect(meet(mark, box)).toBe(false);
            for (const other of boxes.slice(i + 1)) expect(meet(other, box)).toBe(false);
            expect(box.left >= 0 && box.right <= size.width).toBe(true);
            expect(box.top >= 0 && box.bottom <= size.height).toBe(true);
          });
        },
      ),
      { numRuns: 300 },
    );
  });
});
