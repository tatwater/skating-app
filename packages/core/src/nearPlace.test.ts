import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { distanceToPolygonMeters, haversineMeters, type LatLng } from './geometry';
import { metersFromPlace, type NearPlace, nearestFirst } from './nearPlace';

/** A bay four miles long and a quarter of one wide, running north. */
const BAY: NearPlace = {
  lat: 44.03,
  lng: -72,
  bay: {
    type: 'Polygon',
    coordinates: [
      [
        [-72.002, 44],
        [-71.998, 44],
        [-71.998, 44.06],
        [-72.002, 44.06],
        [-72.002, 44],
      ],
    ],
  },
};
const at = (lat: number, lng = -72): LatLng => ({ lat, lng });
const self = (p: LatLng) => p;

describe('metersFromPlace', () => {
  it('is nothing for what’s in the bay or on its shore, and the way to its water for the rest', () => {
    expect(metersFromPlace(BAY, at(44.001))).toBe(0);
    // A launch a hundred meters back from the water is still that bay's.
    expect(metersFromPlace(BAY, at(44.03, -71.9968))).toBe(0);
    expect(metersFromPlace(BAY, at(44.07))).toBeGreaterThan(1000);
    const spot = at(44.03);
    expect(metersFromPlace(spot, at(44.04))).toBe(haversineMeters(spot, at(44.04)));
  });
});

describe('nearestFirst', () => {
  it('puts a bay’s own before the next bay’s, though the next one’s is nearer its middle', () => {
    const mouth = at(44.001);
    const next = at(44.03, -71.98);
    expect(nearestFirst([next, mouth], BAY, self)).toEqual([mouth, next]);
    expect(nearestFirst([mouth, next], { lat: BAY.lat, lng: BAY.lng }, self)).toEqual([
      next,
      mouth,
    ]);
  });

  it('is the order they came in with nowhere to go by', () => {
    expect(nearestFirst([at(45), at(44)], undefined, self)).toEqual([at(45), at(44)]);
  });

  it('keeps every one, its own first and then ever further from it (property)', () => {
    const spot = fc.record({
      lat: fc.double({ min: 43.9, max: 44.2, noNaN: true }),
      lng: fc.double({ min: -72.1, max: -71.9, noNaN: true }),
    });
    fc.assert(
      fc.property(fc.array(spot, { maxLength: 30 }), (spots) => {
        const sorted = nearestFirst(spots, BAY, self);
        expect(new Set(sorted)).toEqual(new Set(spots));
        expect(sorted).toHaveLength(spots.length);
        const off = sorted.map((p) => metersFromPlace(BAY, p));
        expect(off).toEqual([...off].sort((a, b) => a - b));
        const inside = (p: LatLng) =>
          BAY.bay !== undefined && distanceToPolygonMeters(p, BAY.bay) === 0;
        const firstOut = off.findIndex((m) => m > 0);
        if (firstOut !== -1) expect(sorted.slice(firstOut).some(inside)).toBe(false);
      }),
    );
  });
});
