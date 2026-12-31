import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { drawnExtent, pathMeters, widestMeters } from './drawnSize';
import { haversineMeters, type LatLng } from './geometry';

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

  it('of what was stored: across a spot or an area, along a line', () => {
    const position = (p: LatLng) => [p.lng, p.lat];
    const square = [at(0, 0), at(300, 0), at(300, 400), at(0, 400), at(0, 0)].map(position);
    expect(
      drawnExtent({
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72, 43] },
        radiusMeters: 6,
      }),
    ).toBe(12);
    expect(
      drawnExtent({
        geometryKind: 'line',
        geometry: { type: 'LineString', coordinates: [at(0, 0), at(300, 0)].map(position) },
      }),
    ).toBeCloseTo(300, -1);
    expect(
      drawnExtent({
        geometryKind: 'polygon',
        geometry: { type: 'Polygon', coordinates: [square] },
      }),
    ).toBeCloseTo(500, -1);
    expect(
      drawnExtent({
        geometryKind: 'polygon',
        geometry: { type: 'MultiPolygon', coordinates: [[square]] },
      }),
    ).toBeCloseTo(500, -1);
    expect(
      drawnExtent({
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72, 43] },
      }),
    ).toBeUndefined();
  });
});
