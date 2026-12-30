import { haversineMeters, type LatLng } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { aboutDistance, aboutFeet, pathMeters, widestMeters } from './drawnSize';

const at = (east: number, north: number): LatLng => ({
  lat: 43.6 + north / 111_320,
  lng: -72.1 + east / (111_320 * Math.cos((43.6 * Math.PI) / 180)),
});
const points = fc.array(
  fc
    .tuple(fc.integer({ min: -2000, max: 2000 }), fc.integer({ min: -2000, max: 2000 }))
    .map(([e, n]) => at(e, n)),
  { maxLength: 40 },
);

describe('how big a drawing is', () => {
  it('a line is as long as the way along it, not from end to end', () => {
    expect(pathMeters([at(0, 0), at(300, 0), at(300, 400)])).toBeCloseTo(700, -1);
    expect(pathMeters([at(0, 0)])).toBe(0);
    expect(pathMeters([])).toBe(0);
  });

  it('an area is as wide as its two furthest corners are apart', () => {
    expect(widestMeters([at(0, 0), at(300, 0), at(300, 400), at(0, 400)])).toBeCloseTo(500, -1);
    expect(widestMeters([])).toBe(0);
    fc.assert(
      fc.property(points, (ps) => {
        const all = ps.flatMap((a) => ps.map((b) => haversineMeters(a, b)));
        const furthest = Math.max(0, ...all);
        // Never said smaller than it is, but for the flat map's rounding.
        expect(widestMeters(ps)).toBeGreaterThanOrEqual(furthest * 0.999);
        expect(widestMeters(ps)).toBeLessThanOrEqual(furthest + 1e-6);
      }),
    );
  });

  it('is never longer from end to end than along itself', () => {
    fc.assert(
      fc.property(points, (ps) => {
        const [first, last] = [ps[0], ps.at(-1)];
        if (first === undefined || last === undefined) return;
        expect(pathMeters(ps)).toBeGreaterThanOrEqual(haversineMeters(first, last) - 1e-6);
      }),
    );
  });
});

describe('the words for it', () => {
  it('feet rounded as they’re said, then miles', () => {
    expect(aboutFeet(2)).toBe('7');
    expect(aboutFeet(25)).toBe('80');
    expect(aboutFeet(40)).toBe('130');
    expect(aboutFeet(400)).toBe('1,300');
    expect(aboutDistance(80)).toBe('260 ft');
    expect(aboutDistance(366)).toBe('1,200 ft');
    expect(aboutDistance(804)).toBe('2,650 ft');
    expect(aboutDistance(1000)).toBe('0.6 miles');
    expect(aboutDistance(1609)).toBe('1 mile');
    expect(aboutDistance(3218)).toBe('2 miles');
  });
});
