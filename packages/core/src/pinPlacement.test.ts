import fc from 'fast-check';
import type { MultiPolygon, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { OPERATOR_PUT_IN_SNAP_MAX_M, PUTIN_SHORE_RADIUS_M } from './access';
import {
  distanceToPolygonMeters,
  distanceToShorelineMeters,
  haversineMeters,
  pointInPolygon,
} from './geometry';
import {
  clipFootprintToBody,
  type HazardShape,
  hazardBbox,
  hazardFootprint,
  meetsBody,
} from './hazardGeometry';
import { hazardDraftToFeatureCollection } from './hazardLayer';
import {
  hazardOnWater,
  heldByLake,
  importedLaunchOnLake,
  putInOnShore,
  shapeReaches,
  spotOnWater,
} from './pinPlacement';

const LAT = 43.6;
const LNG = -72.1;
const PER_LAT = 111_195;
const PER_LNG = PER_LAT * Math.cos((LAT * Math.PI) / 180);
/** Meters east and north of the lake's southwest corner. */
const at = (east: number, north: number) => ({
  lat: LAT + north / PER_LAT,
  lng: LNG + east / PER_LNG,
});
const pos = (east: number, north: number) => {
  const { lat, lng } = at(east, north);
  return [lng, lat];
};
const box = (w: number, s: number, e: number, n: number) => [
  pos(w, s),
  pos(e, s),
  pos(e, n),
  pos(w, n),
  pos(w, s),
];
/** A lake a kilometer square, with an island 200 m square in the middle of it. */
const LAKE: Polygon = {
  type: 'Polygon',
  coordinates: [box(0, 0, 1000, 1000), box(400, 400, 600, 600).reverse()],
};
const spot = (east: number, north: number, radiusMeters = 50): HazardShape => ({
  geometryKind: 'point_radius',
  geometry: { type: 'Point', coordinates: pos(east, north) },
  radiusMeters,
});
const middleOf = (shape: HazardShape) => {
  const [lng = 0, lat = 0] = shape.geometry.coordinates as number[];
  return { lat, lng };
};

describe('a hazard on its lake', () => {
  it('stays where it was put when that’s on the water', () => {
    const shape = spot(200, 200);
    expect(hazardOnWater(shape, LAKE)).toBe(shape);
  });

  it('is brought to the shore when only its edge reaches the water', () => {
    const moved = hazardOnWater(spot(-30, 500), LAKE);
    expect(moved?.radiusMeters).toBe(50);
    expect(haversineMeters(middleOf(moved as HazardShape), at(0, 500))).toBeLessThan(0.5);
  });

  it('is nothing on land, on an island, or on the next lake', () => {
    expect(hazardOnWater(spot(-60, 500), LAKE)).toBeNull();
    expect(hazardOnWater(spot(500, 500), LAKE)).toBeNull();
    expect(hazardOnWater(spot(5000, 500), LAKE)).toBeNull();
    // An island's shore is a shore.
    expect(hazardOnWater(spot(420, 500), LAKE)).not.toBeNull();
  });

  it('answers a tap the same way', () => {
    expect(spotOnWater(at(200, 200), 50, LAKE)).toEqual(at(200, 200));
    expect(haversineMeters(spotOnWater(at(-30, 500), 50, LAKE) as never, at(0, 500))).toBeLessThan(
      0.5,
    );
    expect(spotOnWater(at(-60, 500), 50, LAKE)).toBeNull();
  });

  it('is stored as it’s shown, whatever is drawn and wherever', () => {
    // The two answers worked out at once are the two worked out apart.
    const meters = fc.integer({ min: -300, max: 1300 });
    const place = fc.tuple(meters, meters);
    const size = fc.integer({ min: 5, max: 150 });
    const drawn: fc.Arbitrary<HazardShape> = fc.oneof(
      fc.tuple(place, size).map(([[e, n], r]) => spot(e, n, r)),
      fc
        .tuple(fc.uniqueArray(place, { minLength: 2, maxLength: 5, selector: String }), size)
        .map(([points, bufferMeters]) => ({
          geometryKind: 'line' as const,
          geometry: { type: 'LineString' as const, coordinates: points.map(([e, n]) => pos(e, n)) },
          bufferMeters,
        })),
      fc.tuple(place, size, size).map(([[e, n], w, h]) => ({
        geometryKind: 'polygon' as const,
        geometry: { type: 'Polygon' as const, coordinates: [box(e, n, e + w, n + h)] },
        bufferMeters: 0,
      })),
    );
    fc.assert(
      fc.property(drawn, (shape) => {
        const held = hazardOnWater(shape, LAKE);
        // The box is the one round what's shown, to a float's width.
        const shown = held && hazardBbox(held, clipFootprintToBody(hazardFootprint(held), LAKE));
        const near = (n: number) => expect.closeTo(n, 9);
        const box = shown && {
          minLat: near(shown.minLat),
          maxLat: near(shown.maxLat),
          minLng: near(shown.minLng),
          maxLng: near(shown.maxLng),
        };
        expect(heldByLake(shape, LAKE)).toEqual(
          held && {
            shape: held,
            bbox: box,
            clippedFootprint: clipFootprintToBody(hazardFootprint(held), LAKE),
          },
        );
      }),
    );
  });

  it('reads a lake in two parts', () => {
    const two: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [[box(0, 0, 100, 100)], [box(300, 0, 400, 100)]],
    };
    expect(hazardOnWater(spot(350, 50), two)).not.toBeNull();
    expect(hazardOnWater(spot(200, 50, 20), two)).toBeNull();
  });

  it('keeps a line or an area as drawn while any of it is on the water', () => {
    const line = (...points: number[][]): HazardShape => ({
      geometryKind: 'line',
      geometry: { type: 'LineString', coordinates: points },
      bufferMeters: 10,
    });
    const over = line(pos(-200, 300), pos(200, 300));
    expect(hazardOnWater(over, LAKE)).toBe(over);
    // From one shore to the other, with neither end on the water.
    const across = line(pos(-50, 300), pos(1050, 300));
    expect(hazardOnWater(across, LAKE)).toBe(across);
    expect(hazardOnWater(line(pos(-200, 300), pos(-50, 300)), LAKE)).toBeNull();

    const area = (ring: number[][]): HazardShape => ({
      geometryKind: 'polygon',
      geometry: { type: 'Polygon', coordinates: [ring] },
      bufferMeters: 0,
    });
    const cove = area(box(-100, -100, 100, 100));
    expect(hazardOnWater(cove, LAKE)).toBe(cove);
    // Round the whole lake: none of its corners are on the water, and all of the water is in it.
    const round = area(box(-100, -100, 1100, 1100));
    expect(hazardOnWater(round, LAKE)).toBe(round);
    expect(hazardOnWater(area(box(420, 420, 580, 580)), LAKE)).toBeNull();
    expect(hazardOnWater(area(box(-300, 0, -100, 100)), LAKE)).toBeNull();
  });

  it('an area is on the water exactly when it covers some, whichever of them has a corner in the other', () => {
    const edge = fc.integer({ min: -4, max: 14 }).map((n) => n * 100);
    fc.assert(
      fc.property(edge, edge, fc.integer({ min: 1, max: 9 }), (w, s, tenths) => {
        const [e, n] = [w + tenths * 100, s + 100];
        // How much of a span lies over another's, in meters.
        const over = (a: number, b: number, from: number, to: number) =>
          Math.max(0, Math.min(b, to) - Math.max(a, from));
        const water =
          over(w, e, 0, 1000) * over(s, n, 0, 1000) - over(w, e, 400, 600) * over(s, n, 400, 600);
        const covers = meetsBody({ type: 'Polygon', coordinates: [box(w, s, e, n)] }, LAKE);
        expect(covers).toBe(water > 0);
      }),
      { numRuns: 500 },
    );
  });

  it('is kept as it is by an outline that can’t be measured', () => {
    const none = { type: 'Polygon', coordinates: [] } as Polygon;
    const bad = { type: 'Polygon', coordinates: null } as unknown as Polygon;
    const shape = spot(200, 200);
    expect(hazardOnWater(shape, none)).toBe(shape);
    expect(meetsBody(hazardFootprint(shape), bad)).toBe(true);
  });

  it('is on the water or refused, wherever it’s drawn, and never loses water it covered', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -300, max: 1300, noNaN: true }),
        fc.double({ min: -300, max: 1300, noNaN: true }),
        fc.double({ min: 5, max: 200, noNaN: true }),
        (east, north, radius) => {
          const shape = spot(east, north, radius);
          const held = hazardOnWater(shape, LAKE);
          const off = distanceToPolygonMeters(at(east, north), LAKE);
          if (held === null) {
            expect(off).toBeGreaterThan(radius);
            return;
          }
          expect(off).toBeLessThanOrEqual(radius);
          expect(distanceToPolygonMeters(middleOf(held), LAKE)).toBeLessThan(0.01);
          expect(haversineMeters(middleOf(held), at(east, north))).toBeLessThanOrEqual(
            radius * 1.01 + 0.01,
          );
        },
      ),
    );
  });

  it('shows nothing on land once it’s trimmed', () => {
    const held = hazardOnWater(spot(-30, 500), LAKE) as HazardShape;
    const shown = clipFootprintToBody(hazardFootprint(held), LAKE);
    expect(shown).not.toBeNull();
    expect(pointInPolygon(at(-20, 500), shown as Polygon)).toBe(false);
    expect(pointInPolygon(at(20, 500), shown as Polygon)).toBe(true);
  });
});

describe('a hazard being drawn', () => {
  const drawn = (coord: { lat: number; lng: number }, outline?: Polygon) => {
    const { features } = hazardDraftToFeatureCollection(
      { geometryKind: 'point_radius', coord, radiusMeters: 50 },
      'open_water',
      outline,
    );
    const [lng = 0, lat = 0] =
      features[1]?.geometry.type === 'Point' ? features[1].geometry.coordinates : [];
    return { ground: features[0]?.geometry as Polygon, middle: { lat, lng } };
  };

  it('is shown where it will be filed: from the bank, with its middle on the shore', () => {
    const { ground, middle } = drawn(at(-30, 500), LAKE);
    expect(haversineMeters(middle, at(0, 500))).toBeLessThan(0.5);
    expect(pointInPolygon(at(-20, 500), ground)).toBe(false);
    expect(pointInPolygon(at(40, 500), ground)).toBe(true);
  });

  it('is shown where it was put when it’s off the lake, or the outline isn’t here', () => {
    for (const { ground, middle } of [drawn(at(-300, 500), LAKE), drawn(at(-300, 500))]) {
      expect(haversineMeters(middle, at(-300, 500))).toBeLessThan(0.5);
      expect(pointInPolygon(at(-300, 500), ground)).toBe(true);
    }
  });

  it('keeps the dots of a line where they were tapped', () => {
    const vertices = [at(-100, 200), at(100, 200)];
    const { features } = hazardDraftToFeatureCollection(
      { geometryKind: 'line', vertices, bufferMeters: 10 },
      'open_water',
      LAKE,
    );
    expect(features.slice(1).map((f) => f.geometry)).toEqual(
      vertices.map((v) => ({ type: 'Point', coordinates: [v.lng, v.lat] })),
    );
    expect(pointInPolygon(at(-50, 200), features[0]?.geometry as Polygon)).toBe(false);
  });
});

describe('a put-in on its shore', () => {
  it('is the nearest shore, from the water or from land', () => {
    expect(haversineMeters(putInOnShore(at(100, 480), LAKE) as never, at(0, 480))).toBeLessThan(
      0.5,
    );
    expect(haversineMeters(putInOnShore(at(-80, 480), LAKE) as never, at(0, 480))).toBeLessThan(
      0.5,
    );
    expect(haversineMeters(putInOnShore(at(390, 500), LAKE) as never, at(400, 500))).toBeLessThan(
      0.5,
    );
  });

  it('one already there isn’t moved by a hair', () => {
    const there = putInOnShore(at(100, 480), LAKE) as { lat: number; lng: number };
    expect(putInOnShore(there, LAKE)).toBe(there);
  });

  it('is nothing well away from the lake', () => {
    expect(putInOnShore(at(-(OPERATOR_PUT_IN_SNAP_MAX_M + 20), 480), LAKE)).toBeNull();
  });

  it('is kept as it is by an outline with no shore to it', () => {
    const coord = at(10, 10);
    expect(putInOnShore(coord, { type: 'Polygon', coordinates: [] })).toBe(coord);
  });

  it('is on the shore wherever it’s tapped', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -400, max: 1400, noNaN: true }),
        fc.double({ min: -400, max: 1400, noNaN: true }),
        (east, north) => {
          const shore = putInOnShore(at(east, north), LAKE);
          if (shore === null) {
            expect(distanceToPolygonMeters(at(east, north), LAKE)).toBeGreaterThan(
              OPERATOR_PUT_IN_SNAP_MAX_M,
            );
            return;
          }
          expect(distanceToShorelineMeters(shore, LAKE)).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});

describe('a launch from a map we import', () => {
  const drawn = (w: number, s: number, e: number, n: number): Polygon => ({
    type: 'Polygon',
    coordinates: [box(w, s, e, n)],
  });
  const off = (got: { lat: number; lng: number } | null, east: number, north: number) =>
    haversineMeters(got as never, at(east, north));

  it('comes to the shore from the middle of a beach', () => {
    expect(
      off(importedLaunchOnLake(at(-28, 300), LAKE, drawn(-56, 250, 0, 350)), 0, 300),
    ).toBeLessThan(0.5);
  });

  it('stays out on a pier people walk down, however long', () => {
    const coord = at(120, 300);
    expect(importedLaunchOnLake(coord, LAKE, drawn(-5, 297, 245, 303))).toBe(coord);
    // Only its wide end drawn, the walkway to it left out; and one out from an island.
    expect(importedLaunchOnLake(coord, LAKE, drawn(PUTIN_SHORE_RADIUS_M - 1, 297, 245, 303))).toBe(
      coord,
    );
    const fromIsland = at(350, 500);
    expect(importedLaunchOnLake(fromIsland, LAKE, drawn(300, 497, 405, 503))).toBe(fromIsland);
  });

  it('sees a pier whose side, not its corner, meets a point of the shore', () => {
    // The lake narrows to a spit whose tip is 4 m from the middle of a long dock's side, and
    // 50 m from its corners.
    const spit: Polygon = {
      type: 'Polygon',
      coordinates: [
        [pos(0, 0), pos(1000, 0), pos(1000, 1000), pos(500, 504), pos(0, 1000), pos(0, 0)],
      ],
    };
    const coord = at(500, 480);
    expect(importedLaunchOnLake(coord, spit, drawn(450, 460, 550, 500))).toBe(coord);
  });

  it('sees a beach drawn all the way round its pond', () => {
    const pond: Polygon = { type: 'Polygon', coordinates: [box(0, 0, 120, 120)] };
    const middle = at(60, 60);
    expect(importedLaunchOnLake(middle, pond, drawn(-45, -45, 165, 165))).toBe(middle);
  });

  it('is nothing on a float no one can walk to', () => {
    expect(importedLaunchOnLake(at(105, 300), LAKE, drawn(100, 297, 110, 303))).toBeNull();
    expect(
      importedLaunchOnLake(at(40, 300), LAKE, drawn(PUTIN_SHORE_RADIUS_M + 2, 297, 48, 303)),
    ).toBeNull();
  });

  it('comes in from a dot on the water when the shore is close, and is nothing when it isn’t', () => {
    expect(off(importedLaunchOnLake(at(PUTIN_SHORE_RADIUS_M - 5, 300), LAKE), 0, 300)).toBeLessThan(
      0.5,
    );
    expect(importedLaunchOnLake(at(PUTIN_SHORE_RADIUS_M + 5, 300), LAKE)).toBeNull();
  });

  it('isn’t moved when it’s on the shore already, or the lake has none', () => {
    const there = at(0.5, 300);
    expect(importedLaunchOnLake(there, LAKE)).toBe(there);
    expect(importedLaunchOnLake(there, { type: 'Polygon', coordinates: [] })).toBe(there);
  });

  it('is on the shore, where its shape stands, or nowhere', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -60, max: 1060, noNaN: true }),
        fc.double({ min: -60, max: 1060, noNaN: true }),
        fc.option(fc.double({ min: 1, max: 80, noNaN: true })),
        (east, north, half) => {
          const coord = at(east, north);
          const shape =
            half === null ? undefined : drawn(east - half, north - half, east + half, north + half);
          const got = importedLaunchOnLake(coord, LAKE, shape);
          if (got === null) expect(pointInPolygon(coord, LAKE)).toBe(true);
          else if (got !== coord) {
            expect(distanceToShorelineMeters(got, LAKE)).toBeLessThanOrEqual(1);
          } else if (shape === undefined) {
            expect(distanceToShorelineMeters(coord, LAKE)).toBeLessThanOrEqual(1);
          }
        },
      ),
    );
  });
});

describe('shapeReaches', () => {
  it('measures between the nearest edges, not the corners or the middles', () => {
    const wall: Polygon = { type: 'Polygon', coordinates: [box(0, 0, 10, 2_000)] };
    const island: Polygon = { type: 'Polygon', coordinates: [box(50, 900, 150, 1_000)] };
    expect(shapeReaches(island, wall, 41)).toBe(true);
    expect(shapeReaches(island, wall, 39)).toBe(false);
    expect(shapeReaches(wall, island, 41)).toBe(true);
  });
});
