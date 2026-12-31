import fc from 'fast-check';
import type { MultiPolygon, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { destinationPoint, distanceToPolygonMeters, type LatLng, pointInPolygon } from './geometry';
import { HAZARD_MAX_VERTICES, type HazardShape, hazardFootprint } from './hazardGeometry';
import { MERGE_CHAIN_MAX_HOPS, MERGE_GROUP_MAX, mergedOutline } from './hazardMerge';
import { CONVEX_ARRAY_LIMIT } from './polygonStorage';

const ORIGIN: LatLng = { lat: 44.5, lng: -72.5 };

describe('the outline of hazards folded into one', () => {
  const place = (east: number, north: number): [number, number] => {
    const at = destinationPoint(destinationPoint(ORIGIN, 90, east), 0, north);
    return [at.lng, at.lat];
  };
  const spot = (east: number, north = 0, radiusMeters = 40): HazardShape => ({
    geometryKind: 'point_radius',
    geometry: { type: 'Point', coordinates: place(east, north) },
    radiusMeters,
  });
  const line = (...points: [number, number][]): HazardShape => ({
    geometryKind: 'line',
    geometry: { type: 'LineString', coordinates: points.map(([e, n]) => place(e, n)) },
    bufferMeters: 15,
  });
  /** Open water a kilometer each way, but for a shore this far east. */
  const lake = (shore = 1000): Polygon => ({
    type: 'Polygon',
    coordinates: [
      [
        place(-1000, -1000),
        place(shore, -1000),
        place(shore, 1000),
        place(-1000, 1000),
        place(-1000, -1000),
      ],
    ],
  });
  const corners = (outline: Polygon | MultiPolygon) =>
    outline.type === 'Polygon' ? outline.coordinates.flat() : outline.coordinates.flat(2);
  /** How far outside the outline any corner of a drawing is: of the ones on `water`, or of them all. */
  const outside = (shape: HazardShape, outline: Polygon | MultiPolygon, water: Polygon | null) =>
    Math.max(
      0,
      ...corners(hazardFootprint(shape))
        .map(([lng = 0, lat = 0]) => ({ lat, lng }))
        .filter((corner) => water === null || pointInPolygon(corner, water))
        .map((corner) => distanceToPolygonMeters(corner, outline)),
    );

  it('has every drawing in it, and stops at the shore', () => {
    const shapes = [spot(0), spot(500), spot(990)];
    const outline = mergedOutline(shapes, lake());
    expect(outline?.type).toBe('MultiPolygon');
    for (const shape of shapes)
      expect(outside(shape, outline as MultiPolygon, lake())).toBeLessThan(0.05);
    const east = Math.max(...corners(outline as MultiPolygon).map(([lng = 0]) => lng));
    expect(east).toBeCloseTo(place(1000, 0)[0], 7);
    // With no outline to cut it to, or nothing to cut, it's the drawings together.
    expect(mergedOutline([spot(0)], null)).toEqual(hazardFootprint(spot(0)));
    expect(mergedOutline([spot(0), spot(20)], lake())?.type).toBe('Polygon');
  });

  it('keeps one that’s nowhere on the lake, as it’s drawn by itself', () => {
    const [ashore, across] = [spot(1500), line([400, 0], [1100, 0])];
    const outline = mergedOutline([across, ashore], lake()) as MultiPolygon;
    expect(outside(ashore, outline, null)).toBeLessThan(0.05);
    expect(outside(across, outline, lake())).toBeLessThan(0.05);
    expect(outside(across, outline, null)).toBeGreaterThan(50);
    // One whose corners all miss the water, though it lies across it, isn't taken for ashore.
    const point: Polygon = {
      type: 'Polygon',
      coordinates: [
        [place(-5, -1000), place(5, -1000), place(5, 1000), place(-5, 1000), place(-5, -1000)],
      ],
    };
    const over = mergedOutline([line([-300, 0], [300, 0]), spot(0, 500)], point) as MultiPolygon;
    expect(outside(line([-300, 0], [300, 0]), over, null)).toBeGreaterThan(200);
  });

  it('isn’t made of too many, too much, or something that can’t be drawn', () => {
    const many = Array.from({ length: MERGE_GROUP_MAX }, (_, i) => spot(i * 10));
    expect(mergedOutline(many, lake())).not.toBeNull();
    expect(mergedOutline([...many, spot(0)], lake())).toBeNull();
    const ragged = (north: number, points: number) =>
      line(
        ...Array.from({ length: points }, (_, i): [number, number] => [
          i * 9 - 990,
          north + 30 * Math.sin(i * 1.3 + north),
        ]),
      );
    const [one, two, three] = [ragged(0, 80), ragged(100, 80), ragged(200, 80)];
    expect(mergedOutline([one, two], lake(5000))).not.toBeNull();
    expect(mergedOutline([one, two, three], lake(5000))).toBeNull();
    const longest = ragged(0, HAZARD_MAX_VERTICES);
    expect(mergedOutline([longest, spot(0)], lake(5000))).toBeNull();
    const broken = { ...spot(0), geometry: { type: 'Point', coordinates: [] } } as never;
    expect(mergedOutline([spot(0), broken], lake())).toBeNull();
  });

  it('isn’t kept with more corners than a row can hold', () => {
    // A mark over the whole of a lake with a corner every few centimeters.
    const ragged: Polygon = {
      type: 'Polygon',
      coordinates: [
        Array.from({ length: CONVEX_ARRAY_LIMIT + 101 }, (_, i) => {
          const turn =
            (2 * Math.PI * (i % (CONVEX_ARRAY_LIMIT + 100))) / (CONVEX_ARRAY_LIMIT + 100);
          const out = i % 2 === 0 ? 100 : 95;
          return place(out * Math.cos(turn), out * Math.sin(turn));
        }),
      ],
    };
    expect(mergedOutline([spot(0, 0, 300), spot(20, 0, 300)], ragged)).toBeNull();
  });

  it('a lookup goes as far as a chain can be long', () => {
    expect(MERGE_CHAIN_MAX_HOPS).toBeGreaterThanOrEqual(MERGE_GROUP_MAX - 1);
  });

  it('never leaves any of a drawing out, wherever they are and wherever the shore is', () => {
    const meters = fc.double({ min: -900, max: 900, noNaN: true });
    const drawing = fc.oneof(
      fc.tuple(meters, meters, fc.integer({ min: 5, max: 300 })).map(([e, n, r]) => spot(e, n, r)),
      fc
        .array(fc.tuple(meters, meters), { minLength: 2, maxLength: 5 })
        .filter((points) => new Set(points.map(String)).size === points.length)
        .map((points) => line(...points)),
    );
    fc.assert(
      fc.property(
        fc.array(drawing, { minLength: 1, maxLength: 7 }),
        fc.integer({ min: -500, max: 1000 }),
        (shapes, shore) => {
          const outline = mergedOutline(shapes, lake(shore));
          // The clipper can fail; then nothing is folded, which is tested where it's asked.
          if (outline === null) return;
          for (const shape of shapes)
            expect(outside(shape, outline, lake(shore))).toBeLessThan(0.05);
        },
      ),
      { numRuns: 150 },
    );
  });
});
