import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { haversineMeters, pointInPolygon } from './geometry';
import { hazardCenterPoint } from './hazardGeometry';

const ring = (pts: [number, number][]): Polygon => ({
  type: 'Polygon',
  coordinates: [[...pts, pts[0] as [number, number]]],
});

describe('hazardCenterPoint (Co43)', () => {
  it('a point is its own center', () => {
    expect(hazardCenterPoint({ type: 'Point', coordinates: [-72.1, 43.65] })).toEqual({
      lat: 43.65,
      lng: -72.1,
    });
  });

  it('a line is the point halfway along it, on the line, not its box center', () => {
    // An L: 1 km east, then 1 km north. Halfway is the corner; the box center is off the line.
    const east = 1_000 / (111_320 * Math.cos((43.65 * Math.PI) / 180));
    const north = 1_000 / 110_574;
    const at = hazardCenterPoint({
      type: 'LineString',
      coordinates: [
        [-72.1, 43.65],
        [-72.1 + east, 43.65],
        [-72.1 + east, 43.65 + north],
      ],
    });
    expect(at).not.toBeNull();
    expect(
      haversineMeters(at as { lat: number; lng: number }, { lat: 43.65, lng: -72.1 + east }),
    ).toBeLessThan(10);
  });

  it('a line of one usable vertex is that vertex', () => {
    expect(hazardCenterPoint({ type: 'LineString', coordinates: [[-72.1, 43.65]] })).toEqual({
      lat: 43.65,
      lng: -72.1,
    });
  });

  it('an area is inside what was drawn, even a crescent whose centroid is not', () => {
    // A C-shape: its centroid sits in the open mouth, outside the drawing.
    const crescent = ring([
      [0, 0],
      [3, 0],
      [3, 1],
      [1, 1],
      [1, 2],
      [3, 2],
      [3, 3],
      [0, 3],
    ]);
    const at = hazardCenterPoint(crescent);
    expect(at).not.toBeNull();
    expect(pointInPolygon(at as { lat: number; lng: number }, crescent)).toBe(true);
  });

  it('a square is its middle', () => {
    expect(
      hazardCenterPoint(
        ring([
          [0, 0],
          [2, 0],
          [2, 2],
          [0, 2],
        ]),
      ),
    ).toEqual({ lat: 1, lng: 1 });
  });

  it('nothing usable is no point, never a guess', () => {
    expect(hazardCenterPoint(null)).toBeNull();
    expect(hazardCenterPoint({ type: 'Point', coordinates: [Number.NaN, 1] })).toBeNull();
    expect(hazardCenterPoint({ type: 'Point', coordinates: [200, 1] })).toBeNull();
    expect(hazardCenterPoint({ type: 'LineString', coordinates: [] })).toBeNull();
    expect(hazardCenterPoint({ type: 'LineString', coordinates: [[0, 0], 'x'] })).toBeNull();
    expect(hazardCenterPoint({ type: 'LineString', coordinates: 'x' })).toBeNull();
    expect(hazardCenterPoint({ type: 'GeometryCollection', geometries: [] })).toBeNull();
    expect(hazardCenterPoint({ type: 'Polygon', coordinates: [[[0, 0]]] })).toBeNull();
  });

  it('a line’s center is always on one of its legs (property)', () => {
    const pos = fc.tuple(
      fc.double({ min: -72.2, max: -72.0, noNaN: true }),
      fc.double({ min: 43.6, max: 43.7, noNaN: true }),
    );
    fc.assert(
      fc.property(fc.array(pos, { minLength: 2, maxLength: 12 }), (coords) => {
        const at = hazardCenterPoint({ type: 'LineString', coordinates: coords });
        expect(at).not.toBeNull();
        const p = at as { lat: number; lng: number };
        // On some leg: the two pieces of that leg add up to it.
        const onALeg = coords.slice(1).some((b, i) => {
          const a = coords[i] as [number, number];
          const A = { lng: a[0], lat: a[1] };
          const B = { lng: b[0], lat: b[1] };
          return (
            Math.abs(haversineMeters(A, p) + haversineMeters(p, B) - haversineMeters(A, B)) < 0.5
          );
        });
        expect(onALeg).toBe(true);
      }),
    );
  });

  it('an area’s center is always inside it (property)', () => {
    // Star-shaped rings around a center: simple polygons of any concavity.
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0.2, max: 1, noNaN: true }), { minLength: 3, maxLength: 16 }),
        (radii) => {
          const pts = radii.map((r, i): [number, number] => {
            const a = (2 * Math.PI * i) / radii.length;
            return [-72.1 + r * 0.01 * Math.cos(a), 43.65 + r * 0.01 * Math.sin(a)];
          });
          const shape = ring(pts);
          const at = hazardCenterPoint(shape);
          expect(at).not.toBeNull();
          expect(pointInPolygon(at as { lat: number; lng: number }, shape)).toBe(true);
        },
      ),
    );
  });
});
