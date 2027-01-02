import fc from 'fast-check';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { describe, expect, it } from 'vitest';
import {
  bboxIntersects,
  destinationPoint,
  type LatLng,
  polygonBBox,
  polygonUnion,
  surfaceAreaSqM,
} from './geometry';
import {
  clipFootprintToBody,
  defaultShapeForType,
  distanceToHazard,
  HAZARD_DEFAULT_BUFFER_M,
  HAZARD_DEFAULT_GEOMETRY_KIND,
  HAZARD_DEFAULT_RADIUS_M,
  HAZARD_MAX_SIZE_M,
  HAZARD_MAX_VERTICES,
  HAZARD_MIN_AREA_SQ_M,
  type HazardShape,
  hazardBbox,
  hazardFootprint,
  isFlatArea,
  isValidHazardShape,
  lineShape,
  meetsBody,
  pointRadiusShape,
  polygonShape,
  spotBBox,
  storableShape,
  touchesBay,
} from './hazardGeometry';
import { HAZARD_TYPES } from './types';

const CENTER: LatLng = { lat: 44.4759, lng: -73.2121 }; // Burlington, VT

const arbNearbyCoord: fc.Arbitrary<LatLng> = fc.record({
  lat: fc.double({ min: 44.4, max: 44.55, noNaN: true }),
  lng: fc.double({ min: -73.3, max: -73.1, noNaN: true }),
});

describe('per-type defaults', () => {
  it('define a geometry kind, radius and buffer for every hazard type', () => {
    for (const type of HAZARD_TYPES) {
      expect(HAZARD_DEFAULT_GEOMETRY_KIND[type], type).toBeDefined();
      expect(HAZARD_DEFAULT_RADIUS_M[type], type).toBeGreaterThan(0);
      expect(HAZARD_DEFAULT_BUFFER_M[type], type).toBeGreaterThan(0);
    }
  });

  it('routes exactly the genuinely linear hazards to the polyline primitive (D51)', () => {
    const linear = HAZARD_TYPES.filter((t) => HAZARD_DEFAULT_GEOMETRY_KIND[t] === 'line');
    expect([...linear].sort()).toEqual(['ice_heave', 'pressure_ridge', 'wet_crack']);
  });

  it('never defaults to freeform polygon — it is opt-in advanced only (D51)', () => {
    for (const type of HAZARD_TYPES) {
      expect(HAZARD_DEFAULT_GEOMETRY_KIND[type]).not.toBe('polygon');
    }
  });

  // A folded ridge is loose plates meters wide; a tectonic crack is a hairline. Drawing them with the
  // same uncertainty band would misrepresent both (research §2/§4).
  it('buffers a pressure ridge far wider than a wet crack', () => {
    expect(HAZARD_DEFAULT_BUFFER_M.pressure_ridge).toBeGreaterThan(
      HAZARD_DEFAULT_BUFFER_M.wet_crack * 2,
    );
  });

  it('sizes a thaw-rotten zone larger than a drilled hole', () => {
    expect(HAZARD_DEFAULT_RADIUS_M.thawed_rotten).toBeGreaterThan(
      HAZARD_DEFAULT_RADIUS_M.drilled_hole * 5,
    );
  });
});

describe('defaultShapeForType', () => {
  // The two-tap guarantee: picking a type must always yield something valid and submittable, even for
  // types that ultimately want a polyline (one GPS fix can't make a line).
  it('yields an immediately valid shape for every type', () => {
    for (const type of HAZARD_TYPES) {
      const shape = defaultShapeForType(type, CENTER);
      expect(isValidHazardShape(shape), type).toBe(true);
      expect(shape.geometryKind, type).toBe('point_radius');
    }
  });

  it('places the pin at the given coordinate', () => {
    const shape = defaultShapeForType('open_water', CENTER);
    expect(shape.geometry).toEqual({ type: 'Point', coordinates: [CENTER.lng, CENTER.lat] });
  });
});

describe('distanceToHazard', () => {
  it('is 0 at the center of a point+radius hazard', () => {
    expect(distanceToHazard(CENTER, pointRadiusShape(CENTER, 50))).toBe(0);
  });

  it('is 0 anywhere inside the radius, and positive outside it', () => {
    const shape = pointRadiusShape(CENTER, 100);
    // ~0.0005° latitude ≈ 55 m — inside.
    expect(distanceToHazard({ lat: CENTER.lat + 0.0005, lng: CENTER.lng }, shape)).toBe(0);
    // ~0.005° latitude ≈ 555 m — outside.
    expect(distanceToHazard({ lat: CENTER.lat + 0.005, lng: CENTER.lng }, shape)).toBeGreaterThan(
      0,
    );
  });

  it('subtracts exactly the radius from the center distance', () => {
    const far = { lat: CENTER.lat + 0.01, lng: CENTER.lng };
    const bare = distanceToHazard(far, pointRadiusShape(CENTER, 0.0001));
    const withRadius = distanceToHazard(far, pointRadiusShape(CENTER, 200));
    expect(bare - withRadius).toBeCloseTo(200, 0);
  });

  it('never returns a negative distance (property)', () => {
    fc.assert(
      fc.property(arbNearbyCoord, fc.integer({ min: 1, max: 500 }), (coord, radius) => {
        expect(distanceToHazard(coord, pointRadiusShape(CENTER, radius))).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  // Growing the hazard can only bring it closer to you, never push it away.
  it('is monotonically non-increasing in radius (property)', () => {
    fc.assert(
      fc.property(
        arbNearbyCoord,
        fc.integer({ min: 1, max: 400 }),
        fc.integer({ min: 1, max: 400 }),
        (coord, r1, r2) => {
          const [small, large] = r1 <= r2 ? [r1, r2] : [r2, r1];
          expect(distanceToHazard(coord, pointRadiusShape(CENTER, large))).toBeLessThanOrEqual(
            distanceToHazard(coord, pointRadiusShape(CENTER, small)),
          );
        },
      ),
    );
  });

  it('measures to a buffered line, reaching 0 on the line itself', () => {
    const line = lineShape(
      [
        { lat: 44.47, lng: -73.22 },
        { lat: 44.48, lng: -73.2 },
      ],
      20,
    );
    expect(distanceToHazard({ lat: 44.475, lng: -73.21 }, line)).toBe(0);
    expect(distanceToHazard({ lat: 44.6, lng: -73.21 }, line)).toBeGreaterThan(0);
  });
});

describe('hazardFootprint / hazardBbox', () => {
  it('grows a point into a polygon that contains its own center', () => {
    const bbox = hazardBbox(pointRadiusShape(CENTER, 100));
    expect(bbox.minLat).toBeLessThan(CENTER.lat);
    expect(bbox.maxLat).toBeGreaterThan(CENTER.lat);
    expect(bbox.minLng).toBeLessThan(CENTER.lng);
    expect(bbox.maxLng).toBeGreaterThan(CENTER.lng);
  });

  it('knows the box round a spot without drawing its circle (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -75, max: 75, noNaN: true }),
        fc.double({ min: -175, max: 175, noNaN: true }),
        fc.double({ min: 1, max: HAZARD_MAX_SIZE_M, noNaN: true }),
        (lat, lng, radius) => {
          const spot = pointRadiusShape({ lat, lng }, radius);
          const drawn = polygonBBox(hazardFootprint(spot));
          const known = spotBBox(spot);
          for (const side of ['minLat', 'maxLat', 'minLng', 'maxLng'] as const)
            expect(known?.[side]).toBeCloseTo(drawn[side], 9);
        },
      ),
    );
    expect(spotBBox(lineShape([CENTER, { ...CENTER, lat: 44.48 }], 5))).toBeNull();
    expect(spotBBox(pointRadiusShape(CENTER, 0))).toBeNull();
  });

  it('produces a bbox that grows with the radius (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 10, max: 200 }),
        fc.integer({ min: 10, max: 200 }),
        (r1, r2) => {
          const [small, large] = r1 <= r2 ? [r1, r2] : [r2, r1];
          const inner = hazardBbox(pointRadiusShape(CENTER, small));
          const outer = hazardBbox(pointRadiusShape(CENTER, large));
          expect(outer.maxLat).toBeGreaterThanOrEqual(inner.maxLat);
          expect(outer.minLat).toBeLessThanOrEqual(inner.minLat);
        },
      ),
    );
  });

  // The bbox is the prefilter for the footprint; if a point inside the footprint fell outside the
  // bbox, proximity queries would silently miss real hazards.
  it('always contains the footprint it indexes', () => {
    const shape = pointRadiusShape(CENTER, 150);
    const bbox = hazardBbox(shape);
    const pointBox = {
      minLat: CENTER.lat,
      maxLat: CENTER.lat,
      minLng: CENTER.lng,
      maxLng: CENTER.lng,
    };
    expect(bboxIntersects(bbox, pointBox)).toBe(true);
  });

  it('returns an unbuffered polygon as its own footprint', () => {
    const ring = [
      [-73.22, 44.47],
      [-73.2, 44.48],
      [-73.21, 44.46],
      [-73.22, 44.47],
    ];
    const geometry = { type: 'Polygon' as const, coordinates: [ring] };
    expect(hazardFootprint({ geometryKind: 'polygon', geometry })).toEqual(geometry);
  });

  it('grows a line by its uncertainty buffer', () => {
    const line = lineShape(
      [
        { lat: 44.47, lng: -73.22 },
        { lat: 44.48, lng: -73.2 },
      ],
      25,
    );
    const footprint = hazardFootprint(line);
    expect(footprint.type === 'Polygon' || footprint.type === 'MultiPolygon').toBe(true);
    expect(hazardBbox(line).maxLat).toBeGreaterThan(44.48);
  });

  it('never produces a degenerate zero-area footprint', () => {
    const bbox = hazardBbox({
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [CENTER.lng, CENTER.lat] },
      radiusMeters: 0,
    });
    expect(bbox.maxLat).toBeGreaterThan(bbox.minLat);
    expect(bbox.maxLng).toBeGreaterThan(bbox.minLng);
  });
});

describe('isValidHazardShape', () => {
  it('accepts a well-formed point+radius', () => {
    expect(isValidHazardShape(pointRadiusShape(CENTER, 30))).toBe(true);
  });

  it('rejects a point+radius with no positive radius', () => {
    expect(isValidHazardShape(pointRadiusShape(CENTER, 0))).toBe(false);
    expect(
      isValidHazardShape({
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [CENTER.lng, CENTER.lat] },
      }),
    ).toBe(false);
  });

  it('accepts a two-vertex line with distinct points', () => {
    expect(
      isValidHazardShape(
        lineShape(
          [
            { lat: 44.47, lng: -73.22 },
            { lat: 44.48, lng: -73.2 },
          ],
          15,
        ),
      ),
    ).toBe(true);
  });

  // Turf's buffer throws on a zero-length line, so an on-ice double-tap in one spot must be rejected
  // before it can become a row that crashes the renderer.
  it('rejects a line whose vertices are all identical', () => {
    expect(isValidHazardShape(lineShape([CENTER, CENTER, CENTER], 15))).toBe(false);
  });

  it('rejects a single-vertex line', () => {
    expect(isValidHazardShape(lineShape([CENTER], 15))).toBe(false);
  });

  it('rejects an unclosed / too-small polygon ring', () => {
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-73.22, 44.47],
              [-73.2, 44.48],
            ],
          ],
        },
      }),
    ).toBe(false);
  });

  it('accepts a single-part MultiPolygon and refuses one with no parts at all', () => {
    const ring = [
      [-73.22, 44.47],
      [-73.2, 44.48],
      [-73.21, 44.46],
      [-73.22, 44.47],
    ];
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: { type: 'MultiPolygon', coordinates: [[ring]] },
      }),
    ).toBe(true);
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: { type: 'MultiPolygon', coordinates: [] },
      }),
    ).toBe(false);
  });

  it('rejects a geometry whose kind disagrees with its type', () => {
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: { type: 'Point', coordinates: [-73.21, 44.47] },
      }),
    ).toBe(false);
    expect(
      isValidHazardShape({
        geometryKind: 'line',
        geometry: { type: 'Point', coordinates: [-73.21, 44.47] },
      }),
    ).toBe(false);
  });

  it('accepts a closed triangular ring', () => {
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-73.22, 44.47],
              [-73.2, 44.48],
              [-73.21, 44.46],
              [-73.22, 44.47],
            ],
          ],
        },
      }),
    ).toBe(true);
  });

  // A line is stored as a band, so a zero/absent buffer has no area to render or measure — and letting
  // it through was the bug that returned a LineString-as-Polygon and threw in the proximity watcher,
  // silencing every alert on the lake.
  it('requires a positive bufferMeters on a line', () => {
    const verts = [
      { lat: 44.47, lng: -73.22 },
      { lat: 44.48, lng: -73.2 },
    ];
    expect(isValidHazardShape(lineShape(verts, 0))).toBe(false);
    expect(
      isValidHazardShape({ geometryKind: 'line', geometry: lineShape(verts, 5).geometry }),
    ).toBe(false);
    expect(isValidHazardShape(lineShape(verts, 5))).toBe(true);
  });

  it('rejects sizes past the absolute ceiling and non-finite sizes', () => {
    expect(isValidHazardShape(pointRadiusShape(CENTER, HAZARD_MAX_SIZE_M + 1))).toBe(false);
    expect(isValidHazardShape(pointRadiusShape(CENTER, HAZARD_MAX_SIZE_M))).toBe(true);
    expect(isValidHazardShape(pointRadiusShape(CENTER, Number.POSITIVE_INFINITY))).toBe(false);
    expect(isValidHazardShape(pointRadiusShape(CENTER, Number.NaN))).toBe(false);
  });

  it('rejects out-of-range coordinates', () => {
    expect(isValidHazardShape(pointRadiusShape({ lat: 91, lng: 0 }, 30))).toBe(false);
    expect(isValidHazardShape(pointRadiusShape({ lat: 0, lng: 200 }, 30))).toBe(false);
  });

  it('rejects a polyline with more vertices than the cap', () => {
    const many = Array.from({ length: HAZARD_MAX_VERTICES + 1 }, (_, i) => ({
      lat: 44.47 + i * 1e-5,
      lng: -73.22 + i * 1e-5,
    }));
    expect(isValidHazardShape(lineShape(many, 10))).toBe(false);
  });

  const triangle: [number, number][] = [
    [-73.22, 44.47],
    [-73.2, 44.48],
    [-73.21, 44.46],
    [-73.22, 44.47],
  ];

  it('rejects a polygon with an out-of-range buffer but accepts a valid one', () => {
    const geometry = { type: 'Polygon' as const, coordinates: [triangle] };
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry,
        bufferMeters: HAZARD_MAX_SIZE_M + 1,
      }),
    ).toBe(false);
    expect(isValidHazardShape({ geometryKind: 'polygon', geometry, bufferMeters: 10 })).toBe(true);
  });

  it('rejects a polygon with an out-of-range coordinate', () => {
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-73.22, 44.47],
              [-73.2, 44.48],
              [-73.21, 999],
              [-73.22, 44.47],
            ],
          ],
        },
      }),
    ).toBe(false);
  });

  it('rejects a polygon ring past the vertex cap', () => {
    const ring = Array.from({ length: HAZARD_MAX_VERTICES + 2 }, (_, i) => [
      -73.22 + i * 1e-5,
      44.47 + i * 1e-5,
    ]);
    ring.push(ring[0] as number[]);
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: { type: 'Polygon', coordinates: [ring as [number, number][]] },
      }),
    ).toBe(false);
  });
});

describe('hazardFootprint never yields a non-areal geometry', () => {
  // The invariant that keeps a hazard from existing "in the database and nowhere else": whatever the
  // inputs, the footprint the renderer draws and the proximity evaluator measures is always a Polygon
  // or MultiPolygon — never a raw Point or LineString that `distanceToPolygonMeters` would throw on.
  it('always returns a polygonal footprint for every geometry kind', () => {
    const line = lineShape(
      [
        { lat: 44.47, lng: -73.22 },
        { lat: 44.48, lng: -73.2 },
      ],
      12,
    );
    for (const shape of [pointRadiusShape(CENTER, 30), line]) {
      const footprint = hazardFootprint(shape);
      expect(['Polygon', 'MultiPolygon']).toContain(footprint.type);
    }
    // And a distance query against any of them is finite, not a throw.
    expect(Number.isFinite(distanceToHazard(CENTER, line))).toBe(true);
  });
});

describe('clipFootprintToBody (Phase 09b)', () => {
  // A body occupying the western half-plane: water is west of the shoreline at lng 0, land is east.
  const WEST_BODY: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-0.01, -0.01],
        [0, -0.01],
        [0, 0.01],
        [-0.01, 0.01],
        [-0.01, -0.01],
      ],
    ],
  };
  const SHORELINE = { lat: 0, lng: 0 }; // hazard dropped right on the shoreline
  const shorelineFootprint = hazardFootprint(pointRadiusShape(SHORELINE, 50));

  it('returns null when the footprint is wholly inside the body (nothing to clip)', () => {
    const bigBody: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
          [-1, -1],
        ],
      ],
    };
    const footprint = hazardFootprint(pointRadiusShape({ lat: 0, lng: 0 }, 50));
    expect(clipFootprintToBody(footprint, bigBody)).toBeNull();
  });

  it('clips a shoreline circle down to the water side only', () => {
    const clipped = clipFootprintToBody(shorelineFootprint, WEST_BODY);
    expect(clipped).not.toBeNull();
    // A circle centered on a straight shoreline loses ~half its area to land.
    expect(surfaceAreaSqM(clipped as Polygon | MultiPolygon)).toBeLessThan(
      surfaceAreaSqM(shorelineFootprint) * 0.7,
    );
  });

  it('never clips to empty — a disjoint body leaves the footprint whole (D3: never vanish a hazard)', () => {
    const farBody: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [1, 1],
          [2, 1],
          [2, 2],
          [1, 2],
          [1, 1],
        ],
      ],
    };
    expect(clipFootprintToBody(shorelineFootprint, farBody)).toBeNull();
  });

  it('the clip is what keeps a coord on land from reading as "inside" the hazard', () => {
    const clipped = clipFootprintToBody(shorelineFootprint, WEST_BODY);
    const shape = pointRadiusShape(SHORELINE, 50);
    const onLand = { lat: 0, lng: 0.0002 }; // ~22 m east of the shoreline — dry land, inside the raw circle
    // Unclipped, the raw circle swallows the land point: distance 0 = "you're in it".
    expect(distanceToHazard(onLand, shape)).toBe(0);
    // Clipped to the water, that same land point is outside the danger, so it reads as a real distance.
    expect(distanceToHazard(onLand, shape, clipped)).toBeGreaterThan(0);
    // A point on the water side stays inside under both.
    const onWater = { lat: 0, lng: -0.0002 };
    expect(distanceToHazard(onWater, shape, clipped)).toBe(0);
  });

  it('derives a tighter bbox from the clipped footprint', () => {
    const clipped = clipFootprintToBody(shorelineFootprint, WEST_BODY);
    const shape = pointRadiusShape(SHORELINE, 50);
    // The land (eastern) edge of the bbox is pulled back to the shoreline instead of bulging past it.
    expect(hazardBbox(shape, clipped).maxLng).toBeLessThanOrEqual(hazardBbox(shape).maxLng);
    expect(hazardBbox(shape, clipped).maxLng).toBeCloseTo(0, 4);
  });
});

describe('polygonShape + the hardened polygon gate (A05b)', () => {
  /** Four corners of a small square near Burlington, as draft vertices. */
  const SQUARE: LatLng[] = [
    { lat: 44.47, lng: -73.22 },
    { lat: 44.47, lng: -73.21 },
    { lat: 44.48, lng: -73.21 },
    { lat: 44.48, lng: -73.22 },
  ];

  it('closes the ring, so what leaves the draft is spec-valid GeoJSON', () => {
    const shape = polygonShape(SQUARE, 10);
    const ring = (shape.geometry as Polygon).coordinates[0] as number[][];
    expect(ring).toHaveLength(SQUARE.length + 1);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(isValidHazardShape(shape)).toBe(true);
  });

  it('holds the half-drawn states rather than throwing on them', () => {
    // A ring is tapped out one corner at a time, so "two corners so far" is normal — it must be
    // representable and then refused by the gate, exactly as a one-vertex line is.
    for (const n of [0, 1, 2]) {
      const shape = polygonShape(SQUARE.slice(0, n), 10);
      expect(isValidHazardShape(shape)).toBe(false);
    }
    expect(isValidHazardShape(polygonShape(SQUARE.slice(0, 3), 10))).toBe(true);
  });

  it('refuses a self-intersecting ring', () => {
    const bowtie: LatLng[] = [
      { lat: 44.47, lng: -73.22 },
      { lat: 44.48, lng: -73.21 },
      { lat: 44.47, lng: -73.21 },
      { lat: 44.48, lng: -73.22 },
    ];
    expect(isValidHazardShape(polygonShape(bowtie, 10))).toBe(false);
  });

  it('refuses an unclosed ring', () => {
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: {
          type: 'Polygon',
          coordinates: [SQUARE.map((v) => [v.lng, v.lat])],
        },
        bufferMeters: 10,
      }),
    ).toBe(false);
  });

  // The four cases the pre-A05b gate let through: it read `coordinates[0]` and nothing else, so
  // anything past the first ring of the first part was unvalidated. Unreachable until a client could
  // author a polygon, which is what this phase changed.
  it('validates every ring, not just the first', () => {
    const outer = [...SQUARE.map((v) => [v.lng, v.lat]), [SQUARE[0]?.lng, SQUARE[0]?.lat]];
    const badHole = [
      [Number.NaN, 44.475],
      [-73.214, 44.475],
      [-73.214, 44.476],
      [Number.NaN, 44.475],
    ];
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: { type: 'Polygon', coordinates: [outer, badHole] as number[][][] },
        bufferMeters: 10,
      }),
    ).toBe(false);
  });

  it('validates every part of a MultiPolygon, not just the first', () => {
    const good = (polygonShape(SQUARE, 10).geometry as Polygon).coordinates;
    const bad = [
      [
        [-73.2, 999],
        [-73.19, 999],
        [-73.19, 44.48],
        [-73.2, 999],
      ],
    ];
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: { type: 'MultiPolygon', coordinates: [good, bad] as number[][][][] },
        bufferMeters: 10,
      }),
    ).toBe(false);
  });

  it('caps vertices across the whole geometry, not per ring', () => {
    // The cost this bounds is buffering the row on every GPS fix in the on-ice watcher, and forty
    // holes of forty vertices each costs what one 1,600-vertex ring does.
    const smallRing = (offset: number): number[][] => {
      const r = Array.from({ length: 60 }, (_, i) => {
        const a = (2 * Math.PI * i) / 60;
        return [-73.22 + offset + 0.0005 * Math.cos(a), 44.475 + 0.0005 * Math.sin(a)];
      });
      return [...r, r[0] as number[]];
    };
    const parts = Array.from({ length: 10 }, (_, i) => [smallRing(i * 0.002)]);
    const total = parts.reduce((n, p) => n + (p[0]?.length ?? 0), 0);
    expect(total).toBeGreaterThan(HAZARD_MAX_VERTICES);
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: { type: 'MultiPolygon', coordinates: parts as number[][][][] },
        bufferMeters: 10,
      }),
    ).toBe(false);
  });

  it('refuses an empty geometry rather than treating "no rings" as valid', () => {
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: { type: 'Polygon', coordinates: [] },
        bufferMeters: 10,
      }),
    ).toBe(false);
    expect(
      isValidHazardShape({
        geometryKind: 'polygon',
        geometry: { type: 'MultiPolygon', coordinates: [] },
        bufferMeters: 10,
      }),
    ).toBe(false);
  });

  describe('an area with no size', () => {
    /** Corners anywhere the app draws, up to a large lake apart. */
    const near = (at: LatLng) =>
      fc.record({
        lat: fc.double({ min: -0.05, max: 0.05, noNaN: true }).map((d) => at.lat + d),
        lng: fc.double({ min: -0.05, max: 0.05, noNaN: true }).map((d) => at.lng + d),
      });
    const at = fc.record({
      lat: fc.double({ min: 40, max: 48, noNaN: true }),
      lng: fc.double({ min: -80, max: -66, noNaN: true }),
    });
    const pair = at.chain((a) => near(a).map((b) => [a, b] as const));

    it('refuses fewer than three corners, however often each was tapped', () => {
      fc.assert(
        fc.property(
          pair,
          fc.array(fc.boolean(), { minLength: 3, maxLength: 12 }),
          fc.double({ min: 0, max: 60, noNaN: true }),
          ([a, b], taps, buffer) => {
            const shape = polygonShape(
              taps.map((first) => (first ? a : b)),
              buffer,
            );
            expect(isValidHazardShape(shape)).toBe(false);
          },
        ),
      );
    });

    it('refuses corners in a line, however long the line', () => {
      fc.assert(
        fc.property(pair, fc.double({ min: 0.01, max: 0.99, noNaN: true }), ([a, b], t) => {
          const between = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
          expect(isValidHazardShape(polygonShape([a, between, b], 10))).toBe(false);
        }),
      );
    });

    it('is a square meter, whatever the latitude and wherever the drawing began', () => {
      const side = fc.oneof(
        fc.double({ min: 0.9, max: 1.1, noNaN: true }),
        fc.double({ min: 0.2, max: 60, noNaN: true }),
      );
      fc.assert(
        fc.property(at, side, fc.nat(3), (a, side, k) => {
          fc.pre(Math.abs(side - 1) > 0.01);
          const dLat = side / 111_320;
          const dLng = dLat / Math.cos((a.lat * Math.PI) / 180);
          const box = [
            a,
            { lat: a.lat, lng: a.lng + dLng },
            { lat: a.lat + dLat, lng: a.lng + dLng },
            { lat: a.lat + dLat, lng: a.lng },
          ];
          const ring = [...box.slice(k), ...box.slice(0, k)];
          expect(isValidHazardShape(polygonShape(ring, 10))).toBe(side > 1);
          expect(isValidHazardShape(polygonShape([...ring].reverse(), 10))).toBe(side > 1);
        }),
      );
      expect(HAZARD_MIN_AREA_SQ_M).toBe(1);
    });

    it('keeps an area with a sliver beside it, and refuses one that is all slivers', () => {
      const real = (polygonShape(SQUARE, 10).geometry as Polygon).coordinates;
      const [a, b] = SQUARE as [LatLng, LatLng];
      const sliver = (polygonShape([a, b, b], 10).geometry as Polygon).coordinates;
      const multi = (coordinates: Position[][][]) =>
        ({ geometryKind: 'polygon', geometry: { type: 'MultiPolygon', coordinates } }) as const;
      expect(isValidHazardShape(multi([sliver, real]))).toBe(true);
      expect(isValidHazardShape(multi([sliver, sliver]))).toBe(false);
      expect(storableShape(multi([sliver, sliver]))).toBeNull();
    });

    it('is told apart from what is broken some other way', () => {
      const [a, b, c, d] = SQUARE as [LatLng, LatLng, LatLng, LatLng];
      expect(isFlatArea(polygonShape([a, b, b], 10))).toBe(true);
      expect(isFlatArea(polygonShape(SQUARE, 10))).toBe(false);
      expect(isFlatArea(polygonShape([a, c, b, d], 10))).toBe(false); // a bowtie
      expect(isFlatArea(polygonShape([a, b], 10))).toBe(false); // half drawn
      expect(isFlatArea(polygonShape([{ lat: Number.NaN, lng: 0 }, b, b], 10))).toBe(false);
      expect(isFlatArea(lineShape([a, b], 10))).toBe(false);
      expect(isFlatArea(pointRadiusShape(a, 10))).toBe(false);
    });

    it('already saved on a phone, still warns about the same water', () => {
      fc.assert(
        fc.property(
          pair,
          fc.constantFrom(2, 10, 60),
          fc.double({ min: 0, max: 1, noNaN: true }),
          fc.nat(360),
          fc.double({ min: 0, max: 300, noNaN: true }),
          ([a, b], buffer, t, bearing, off) => {
            const drawn = polygonShape([a, b, b], buffer);
            const kept = storableShape(drawn);
            if (kept === null) throw new Error('lost');
            expect(isValidHazardShape(kept)).toBe(true);
            // A spot anywhere about what was drawn is as far from the one as from the other.
            const rad = (bearing * Math.PI) / 180;
            const spot = {
              lat: a.lat + (b.lat - a.lat) * t + (off * Math.cos(rad)) / 111_320,
              lng: a.lng + (b.lng - a.lng) * t + (off * Math.sin(rad)) / 111_320,
            };
            expect(distanceToHazard(spot, kept)).toBeCloseTo(distanceToHazard(spot, drawn), 0);
          },
        ),
      );
    });

    it('already saved with every corner on one spot, is that spot', () => {
      const [a, b] = SQUARE as [LatLng, LatLng];
      expect(storableShape(polygonShape([a, a, a], 15))).toEqual(pointRadiusShape(a, 15));
      // No margin saved with it: the least a footprint is ever drawn at.
      expect(storableShape(polygonShape([a, b, b], 0))).toMatchObject({
        geometryKind: 'line',
        bufferMeters: 1,
      });
    });

    it('leaves a good shape alone, and makes nothing of a broken one', () => {
      const good = polygonShape(SQUARE, 10);
      expect(storableShape(good)).toBe(good);
      expect(storableShape(polygonShape(SQUARE.slice(0, 2), 10))).toBeNull();
      expect(storableShape(lineShape([], 10))).toBeNull();
    });
  });

  it('buffers a polygon outward by its halo, so the footprint contains the drawn ring', () => {
    const shape = polygonShape(SQUARE, 25);
    expect(surfaceAreaSqM(hazardFootprint(shape))).toBeGreaterThan(
      surfaceAreaSqM(shape.geometry as Polygon),
    );
  });

  it('draws the ring itself when the halo is zero', () => {
    const shape = polygonShape(SQUARE, 0);
    expect(hazardFootprint(shape)).toBe(shape.geometry);
  });
});

describe('touchesBay', () => {
  /** A bay north of a straight mouth at 44.5, with an island in it. */
  const BAY: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-73.02, 44.5],
        [-72.98, 44.5],
        [-72.985, 44.52],
        [-73, 44.53],
        [-73.015, 44.52],
        [-73.02, 44.5],
      ],
      [
        [-73.002, 44.509],
        [-73.002, 44.511],
        [-72.998, 44.511],
        [-72.998, 44.509],
        [-73.002, 44.509],
      ],
    ],
  };
  const bay = { polygon: BAY, bbox: polygonBBox(BAY) };
  const asked = (shape: HazardShape, clippedFootprint?: Polygon | MultiPolygon) =>
    touchesBay(
      {
        shape,
        bbox: hazardBbox(shape, clippedFootprint),
        ...(clippedFootprint ? { clippedFootprint } : {}),
      },
      bay,
    );
  const at = (lat: number, lng: number): LatLng => ({ lat, lng });

  it('has a ridge across the mouth, whichever side of it most of the ridge is on', () => {
    expect(asked(lineShape([at(44.48, -73), at(44.501, -73)], 15))).toBe(true);
    expect(asked(lineShape([at(44.499, -73), at(44.52, -73.01)], 15))).toBe(true);
  });

  it('has one that only crosses a corner, with no place somebody put down inside', () => {
    expect(asked(lineShape([at(44.499, -72.983), at(44.506, -72.979)], 5))).toBe(true);
  });

  it('has a spot whose edge comes over the mouth, and not one that stops short of it', () => {
    const south = destinationPoint(at(44.5, -73), 180, 50);
    expect(asked(pointRadiusShape(south, 60))).toBe(true);
    expect(asked(pointRadiusShape(south, 40))).toBe(false);
  });

  it('has a line whose width alone comes over the mouth', () => {
    const along = [200, 100].map((m) =>
      destinationPoint(destinationPoint(at(44.5, -73), 180, 20), 90, m),
    );
    expect(asked(lineShape(along, 30))).toBe(true);
    expect(asked(lineShape(along, 10))).toBe(false);
  });

  it('has an area drawn right round the bay, and not one drawn on its island', () => {
    const round = [at(44.49, -73.03), at(44.49, -72.97), at(44.54, -72.97), at(44.54, -73.03)];
    expect(asked(polygonShape(round, 0))).toBe(true);
    const ashore = [at(44.5095, -73.001), at(44.5095, -72.999), at(44.5105, -73)];
    expect(asked(polygonShape(ashore, 0))).toBe(false);
  });

  it('leaves out a hazard past the bay’s shore, whose box is over the bay’s', () => {
    const past = lineShape([at(44.505, -72.96), at(44.525, -72.975), at(44.535, -72.995)], 15);
    expect(bboxIntersects(hazardBbox(past), bay.bbox)).toBe(true);
    expect(asked(past)).toBe(false);
  });

  it('has a pin that another’s drawing was folded into, when that one is in the bay', () => {
    const own = pointRadiusShape(at(44.498, -73), 30);
    const folded = pointRadiusShape(at(44.502, -73), 30);
    const both = polygonUnion([hazardFootprint(own), hazardFootprint(folded)]);
    expect(asked(own)).toBe(false);
    expect(asked(own, both as MultiPolygon)).toBe(true);
  });

  it('has a hazard that can’t be measured, and never throws (D3)', () => {
    const broken = { type: 'Polygon', coordinates: [[null]] } as unknown as Polygon;
    const spot = pointRadiusShape(at(44.51, -73.01), 30);
    expect(
      touchesBay({ shape: spot, bbox: hazardBbox(spot) }, { polygon: broken, bbox: bay.bbox }),
    ).toBe(true);
  });

  it('agrees with laying what’s drawn of it over the bay (property)', () => {
    const near: fc.Arbitrary<LatLng> = fc.record({
      lat: fc.double({ min: 44.49, max: 44.54, noNaN: true }),
      lng: fc.double({ min: -73.03, max: -72.97, noNaN: true }),
    });
    const width = fc.integer({ min: 2, max: 400 });
    const drawn = fc.oneof(
      fc.tuple(near, width).map(([spot, radius]) => pointRadiusShape(spot, radius)),
      fc
        .tuple(fc.array(near, { minLength: 2, maxLength: 6 }), width)
        .map(([places, buffer]) => lineShape(places, buffer)),
      fc
        .tuple(fc.tuple(near, near, near), fc.constantFrom(0, 20))
        .map(([places, buffer]) => polygonShape(places, buffer))
        .filter(isValidHazardShape),
    );
    fc.assert(
      fc.property(drawn, (shape) => {
        // The circles a footprint is grown from are drawn with corners, so its edge falls a little inside
        // the width it's for. What only the last of the width reaches may go either way, in the bay's favor.
        if (meetsBody(hazardFootprint(shape), BAY)) expect(asked(shape)).toBe(true);
        else expect(asked(slimmer(shape))).toBe(false);
      }),
      { numRuns: 300 },
    );
  });

  /** The same drawing at nine tenths of its width. */
  const slimmer = (shape: HazardShape): HazardShape => ({
    ...shape,
    ...(shape.radiusMeters !== undefined ? { radiusMeters: shape.radiusMeters * 0.9 } : {}),
    ...(shape.bufferMeters !== undefined ? { bufferMeters: shape.bufferMeters * 0.9 } : {}),
  });
});
