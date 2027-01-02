import { nearestFirst } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PIN_HANDFUL, pinsNamed, pinsShown, settlePins } from './pinList';
import type { SheetAccessPoint, SheetBody } from './useSheetBody';

const at = (lat: number, lng = -71.4) => ({ lat, lng });
const lot = (id: string, lat: number, name = 'Parking'): SheetAccessPoint => ({
  id,
  coord: at(lat),
  name,
  kind: 'parking',
});
const place = (name: string, kind: string, lat: number, aliases: string[] = []) => ({
  _id: name,
  name,
  kind,
  point: at(lat),
  aliases,
  prominence: 1,
});
const LAKE = {
  landmarks: [
    place('Wolfeboro', 'settlement', 43.6, ['Wolfeborough']),
    place('Doe Point', 'point', 43.7),
  ],
  bays: [
    {
      id: 'bay',
      name: 'Alton Bay',
      bbox: { minLat: 43.4, maxLat: 43.45, minLng: -71.5, maxLng: -71.3 },
    },
  ],
  frame: null,
} as unknown as SheetBody;

const PINS = [
  lot('doe-1', 43.7, 'Doe Point parking, south'),
  lot('doe-2', 43.7005, 'Doe Point parking, north'),
  lot('alton', 43.42),
  lot('wolfe', 43.55, 'State lot'),
];
const found = (search: string) => pinsNamed(PINS, LAKE, search).map((p) => p.id);

describe('pinsNamed', () => {
  it('finds one by its name, its bay, a town, or a place near it', () => {
    expect(found('state')).toEqual(['wolfe']);
    expect(found('doe point')).toEqual(['doe-1', 'doe-2']);
    expect(found('Alton')).toEqual(['alton']);
    // Four miles from the middle of town is still the town’s, however its name is spelled.
    expect(found('wolfeborough')).toEqual(['wolfe']);
    expect(found('nowhere')).toEqual([]);
    expect(found('  ')).toEqual(PINS.map((p) => p.id));
  });
});

describe('pinsShown', () => {
  const some = fc.uniqueArray(fc.string({ minLength: 1 }), { minLength: 1, maxLength: 40 });
  it('always has the one that’s chosen, and choosing moves none that was there (property)', () => {
    fc.assert(
      fc.property(some, fc.nat(), fc.integer({ min: 1, max: 12 }), (ids, pick, count) => {
        const pins = ids.map((id) => ({ id }));
        const chosen = ids[pick % ids.length] as string;
        const before = pinsShown(pins, count, undefined, pins);
        const after = pinsShown(pins, count, chosen, pins);
        expect(after.map((p) => p.id)).toContain(chosen);
        expect(after.slice(0, before.length)).toEqual(before);
        expect(after.length).toBeLessThanOrEqual(count + 1);
      }),
    );
  });
});

describe('settlePins', () => {
  const place = fc.record({
    lat: fc.double({ min: 43, max: 44, noNaN: true }),
    lng: fc.constant(-71),
  });
  it('never moves or drops one that’s on the screen, wherever they say they were next (property)', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.record({ id: fc.string({ minLength: 1 }), coord: place }), {
          selector: (p) => p.id,
          minLength: 1,
          maxLength: 40,
        }),
        fc.array(fc.option(place, { nil: undefined }), { minLength: 1, maxLength: 6 }),
        (pins, nears) => {
          let shown: string[] = [];
          for (const near of nears) {
            const { ordered, count } = settlePins(pins, near, shown);
            const now = ordered.slice(0, count).map((p) => p.id);
            expect(now.slice(0, shown.length)).toEqual(shown);
            for (const p of nearestFirst(pins, near, (q) => q.coord).slice(0, PIN_HANDFUL))
              expect(now).toContain(p.id);
            expect(new Set(ordered.map((p) => p.id)).size).toBe(pins.length);
            shown = now;
          }
        },
      ),
    );
  });
});
