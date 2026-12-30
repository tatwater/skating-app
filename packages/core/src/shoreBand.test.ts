import fc from 'fast-check';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { describe, expect, it } from 'vitest';
import { distanceToPolygonMeters, haversineMeters, type LatLng } from './geometry';
import { draftToShape, HAZARD_BUFFER_STEPS_M, switchDraftKind } from './hazardDraft';
import {
  HAZARD_DEFAULT_BUFFER_M,
  HAZARD_MAX_VERTICES,
  hazardFootprint,
  isValidHazardShape,
  polygonShape,
} from './hazardGeometry';
import {
  deriveShoreBand,
  offersShoreBand,
  SHORE_BAND_MAX_TAP_DISTANCE_M,
  SHORE_BAND_MIN_LENGTH_M,
  SHORE_BAND_TYPES,
  shoreBandDraft,
  shoreBandRefusalText,
  shorePointNear,
} from './shoreBand';
import { HAZARD_TYPES } from './types';

const CENTER: LatLng = { lat: 44.4759, lng: -73.2121 }; // Burlington, VT

/**
 * A closed ring of `n` vertices on a circle of `radiusDeg` around `center`.
 *
 * A circle stands in for a shoreline well enough for the properties under test: the arithmetic here
 * is about walking a ring, not about the shape of any particular lake.
 */
function circleRing(n: number, radiusDeg: number, center: LatLng = CENTER): Position[] {
  const ring: Position[] = Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    return [center.lng + radiusDeg * Math.cos(a), center.lat + radiusDeg * Math.sin(a)];
  });
  return [...ring, ring[0] as Position];
}

function ringPoint(ring: Position[], i: number): LatLng {
  const [lng = 0, lat = 0] = ring[i] as Position;
  return { lat, lng };
}

/** A lake with an island in it — two rings, which is where "refuse rather than guess" earns its keep. */
const OUTER = circleRing(64, 0.02);
const ISLAND = circleRing(16, 0.003);
const LAKE_WITH_ISLAND: Polygon = { type: 'Polygon', coordinates: [OUTER, ISLAND] };
const SIMPLE_LAKE: Polygon = { type: 'Polygon', coordinates: [OUTER] };

const EAST = circleRing(48, 0.01, { lat: 44.4759, lng: -73.15 });
const TWO_LOBES: MultiPolygon = {
  type: 'MultiPolygon',
  coordinates: [[OUTER], [EAST]],
};

describe('deriveShoreBand', () => {
  it('turns two taps near the shore into a storable polygon', () => {
    const result = deriveShoreBand(SIMPLE_LAKE, ringPoint(OUTER, 4), ringPoint(OUTER, 10), {
      halfWidthMeters: 10,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The whole point of Decision 3: what comes out is an ordinary polygon draft, and nothing
    // downstream can tell it was snapped.
    expect(isValidHazardShape(polygonShape(result.band.vertices, 10))).toBe(true);
    expect(result.band.arcLengthMeters).toBeGreaterThan(0);
  });

  it('takes the shorter way round by default', () => {
    // Vertices 4 and 10 of a 64-gon: six steps one way, fifty-eight the other.
    const result = deriveShoreBand(SIMPLE_LAKE, ringPoint(OUTER, 4), ringPoint(OUTER, 10), {
      halfWidthMeters: 10,
    });
    expect(result.ok && result.band.arc).toHaveLength(7);
  });

  it('takes the long way round when asked, and the two arcs partition the ring', () => {
    const opts = { halfWidthMeters: 10 };
    const short = deriveShoreBand(SIMPLE_LAKE, ringPoint(OUTER, 4), ringPoint(OUTER, 10), opts);
    const long = deriveShoreBand(SIMPLE_LAKE, ringPoint(OUTER, 4), ringPoint(OUTER, 10), {
      ...opts,
      theOtherWay: true,
    });
    expect(short.ok && long.ok).toBe(true);
    if (!short.ok || !long.ok) return;
    expect(long.band.theOtherWay).toBe(true);
    // Together the two arcs walk every vertex, and share exactly the two the skater tapped.
    expect(short.band.arc.length + long.band.arc.length).toBe(64 + 2);
    expect(long.band.arcLengthMeters).toBeGreaterThan(short.band.arcLengthMeters);
  });

  // The A02 clip-refusal spirit: there is no arc along "the boundary" between an island's shore and
  // the mainland's, only a shape we would have to invent.
  it('refuses two taps that land on different rings of one polygon', () => {
    const result = deriveShoreBand(LAKE_WITH_ISLAND, ringPoint(OUTER, 4), ringPoint(ISLAND, 2), {
      halfWidthMeters: 10,
    });
    expect(result).toEqual({ ok: false, reason: 'different_rings' });
  });

  it('refuses two taps on different parts of a MultiPolygon, and accepts two on one part', () => {
    expect(
      deriveShoreBand(TWO_LOBES, ringPoint(OUTER, 4), ringPoint(EAST, 4), { halfWidthMeters: 10 }),
    ).toEqual({ ok: false, reason: 'different_rings' });
    expect(
      deriveShoreBand(TWO_LOBES, ringPoint(EAST, 2), ringPoint(EAST, 8), { halfWidthMeters: 10 })
        .ok,
    ).toBe(true);
  });

  it('happily snaps along an island’s own shore', () => {
    // Refusing *mixed* rings must not become refusing the inner ring — an island's shoreline is a
    // shoreline, and thin ice along it is exactly the hazard this affordance is for.
    const result = deriveShoreBand(LAKE_WITH_ISLAND, ringPoint(ISLAND, 1), ringPoint(ISLAND, 5), {
      halfWidthMeters: 10,
    });
    expect(result.ok).toBe(true);
  });

  it('refuses a tap that isn’t near any shore', () => {
    // Without the bound, a tap in the middle of the lake snaps silently to whichever shore happens
    // to be nearest and hands back a band nowhere near what was pointed at.
    const result = deriveShoreBand(SIMPLE_LAKE, CENTER, ringPoint(OUTER, 4), {
      halfWidthMeters: 10,
    });
    expect(result).toEqual({ ok: false, reason: 'tap_off_shore' });
  });

  it('accepts a sloppy tap within the tolerance', () => {
    const near = ringPoint(OUTER, 4);
    // ~0.001° of latitude is ~111 m — well inside the tolerance, well outside "precise".
    const sloppy = { lat: near.lat + 0.001, lng: near.lng };
    expect(SHORE_BAND_MAX_TAP_DISTANCE_M).toBeGreaterThan(111);
    expect(
      deriveShoreBand(SIMPLE_LAKE, sloppy, ringPoint(OUTER, 12), { halfWidthMeters: 10 }).ok,
    ).toBe(true);
  });

  it('refuses two ends at the same spot on the shore', () => {
    const p = ringPoint(OUTER, 4);
    expect(deriveShoreBand(SIMPLE_LAKE, p, p, { halfWidthMeters: 10 })).toEqual({
      ok: false,
      reason: 'degenerate_arc',
    });
  });

  it('refuses a body with no usable boundary rather than throwing', () => {
    expect(
      deriveShoreBand({ type: 'Polygon', coordinates: [] }, CENTER, CENTER, {
        halfWidthMeters: 10,
      }),
    ).toEqual({ ok: false, reason: 'no_boundary' });
  });

  // The reason `simplifyPath` exists here: a real shoreline is arbitrarily detailed, and detail is
  // exactly what a fuzzy hazard footprint must not claim to have — nor pay the vertex cap for.
  it('simplifies a dense shoreline until the band fits under the vertex cap', () => {
    const dense: Polygon = { type: 'Polygon', coordinates: [circleRing(4000, 0.05)] };
    const ring = dense.coordinates[0] as Position[];
    const result = deriveShoreBand(dense, ringPoint(ring, 0), ringPoint(ring, 3000), {
      halfWidthMeters: 15,
      theOtherWay: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.band.arc.length).toBeGreaterThan(HAZARD_MAX_VERTICES);
    expect(result.band.vertices.length).toBeLessThan(HAZARD_MAX_VERTICES);
    expect(isValidHazardShape(polygonShape(result.band.vertices, 15))).toBe(true);
  });

  it('either refuses or produces a storable shape — never a throw, never an invalid one (property)', () => {
    const arbTap: fc.Arbitrary<LatLng> = fc.record({
      lat: fc.double({ min: CENTER.lat - 0.03, max: CENTER.lat + 0.03, noNaN: true }),
      lng: fc.double({ min: CENTER.lng - 0.03, max: CENTER.lng + 0.03, noNaN: true }),
    });
    fc.assert(
      fc.property(
        arbTap,
        arbTap,
        fc.constantFrom(2, 4, 8, 15, 25, 40, 60),
        fc.boolean(),
        (a, b, halfWidthMeters, theOtherWay) => {
          const result = deriveShoreBand(LAKE_WITH_ISLAND, a, b, {
            halfWidthMeters,
            theOtherWay,
          });
          if (!result.ok) return;
          expect(isValidHazardShape(polygonShape(result.band.vertices, halfWidthMeters))).toBe(
            true,
          );
        },
      ),
    );
  });
});

/**
 * What's posted and drawn, against what was marked. The type's margin used to go on top of the
 * half-width: 33 ft past each end and 33 ft further out than the form's words.
 */
describe('a stretch of shore is drawn where it was marked, and as far out as it says', () => {
  const COS = Math.cos((CENTER.lat * Math.PI) / 180);
  const at = (x: number, y: number): LatLng => ({
    lat: CENTER.lat + y / 111_320,
    lng: CENTER.lng + x / 111_320 / COS,
  });
  const back = ([lng = 0, lat = 0]: Position): [number, number] => [
    (lng - CENTER.lng) * 111_320 * COS,
    (lat - CENTER.lat) * 111_320,
  ];
  const position = (p: LatLng): Position => [p.lng, p.lat];
  /** What the app draws and the server stores, in meters about the lake's middle. */
  const footprint = (body: Polygon, a: LatLng, b: LatLng, halfWidthMeters: number) => {
    const result = deriveShoreBand(body, a, b, { halfWidthMeters });
    if (!result.ok) throw new Error(result.reason);
    const shape = draftToShape(shoreBandDraft(result.band.vertices));
    if (shape === null) throw new Error('not a shape that can be posted');
    const drawn = hazardFootprint(shape);
    if (drawn.type !== 'Polygon') throw new Error('in pieces');
    return drawn.coordinates.flat().map(back);
  };
  const halfWidths = fc.constantFrom(...HAZARD_BUFFER_STEPS_M);

  it('on a straight shore, end to end and no further (property)', () => {
    /** 6 km of straight south shore. */
    const corners = [at(-3000, 0), at(3000, 0), at(3000, 2000), at(-3000, 2000), at(-3000, 0)];
    const lake: Polygon = { type: 'Polygon', coordinates: [corners.map(position)] };
    fc.assert(
      fc.property(
        fc.double({ min: -1500, max: 0, noNaN: true }),
        fc.double({ min: SHORE_BAND_MIN_LENGTH_M + 0.5, max: 2500, noNaN: true }),
        halfWidths,
        fc.boolean(),
        (from, length, halfWidth, backward) => {
          const ends = [at(from, 0), at(from + length, 0)] as const;
          const [a, b] = backward ? [ends[1], ends[0]] : ends;
          const drawn = footprint(lake, a, b, halfWidth);
          const [xs, ys] = [drawn.map(([x]) => x), drawn.map(([, y]) => y)];
          // A tenth of a meter, or a hundredth of the width where that's more.
          const close = Math.max(0.1, halfWidth / 100, length / 1000);
          expect(Math.abs(Math.min(...xs) - from)).toBeLessThan(close);
          expect(Math.abs(Math.max(...xs) - (from + length))).toBeLessThan(close);
          expect(Math.abs(Math.max(...ys) - halfWidth)).toBeLessThan(close);
          expect(Math.abs(Math.min(...ys) + halfWidth)).toBeLessThan(close);
        },
      ),
      { numRuns: 60 },
    );
  }, 60_000);

  it('on a round one too, whichever way it bends (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 300, max: 2500 }),
        fc.double({ min: 0, max: 6, noNaN: true }),
        fc.double({ min: 8, max: 600, noNaN: true }),
        halfWidths,
        (radius, start, length, halfWidth) => {
          fc.pre(halfWidth < radius / 4);
          const on = (angle: number) => at(radius * Math.cos(angle), radius * Math.sin(angle));
          const ring = Array.from({ length: 720 }, (_, i) => on((i * Math.PI) / 360));
          const lake: Polygon = {
            type: 'Polygon',
            coordinates: [[...ring, ring[0] as LatLng].map(position)],
          };
          const sweep = length / radius;
          const drawn = footprint(lake, on(start), on(start + sweep), halfWidth);
          // Each end is cut straight across a shore that bends, so a corner of it stands this far off.
          // The rest is the outline's own edges, and what dropping some of its points moves the band by.
          const close = 0.5 + halfWidth / 8 + halfWidth ** 2 / (2 * (radius - halfWidth));
          for (const [x, y] of drawn) {
            const from = Math.hypot(x, y);
            const past = Math.atan2(y, x) - start - sweep / 2;
            const along = Math.atan2(Math.sin(past), Math.cos(past));
            expect(Math.abs(from - radius)).toBeLessThan(halfWidth + close);
            expect((Math.abs(along) - sweep / 2) * from).toBeLessThan(close);
          }
          expect(Math.min(...drawn.map(([x, y]) => Math.hypot(x, y)))).toBeLessThan(
            radius - halfWidth + close,
          );
        },
      ),
      { numRuns: 60 },
    );
  }, 60_000);

  it('a line made of it again has a width to be posted with', () => {
    const line = switchDraftKind(shoreBandDraft([at(0, 0), at(50, 0)]), 'line', 'thin_ice');
    expect(line).toMatchObject({ bufferMeters: HAZARD_DEFAULT_BUFFER_M.thin_ice });
    expect(draftToShape(line)).not.toBeNull();
  });
});

/**
 * The refusal a skater is most likely to hit, and the two escapes its copy has to name.
 *
 * Decision 4's "go the other way" exists for the small pond where the band you mean is most of the
 * perimeter. Two ends short of meeting no longer close the ring by themselves (each stops where it was
 * marked), but a shore that nearly touches itself still does: a pond with a neck narrower than the
 * band is wide. So the wording matters: narrowing keeps the two ends they picked.
 */
describe('a band that closes on itself (the near-full-perimeter case)', () => {
  // ~100 m radius, so the perimeter is ~630 m — a real pond, not a pathological one.
  const POND_RING = circleRing(40, 0.0009);
  const POND: Polygon = { type: 'Polygon', coordinates: [POND_RING] };

  it('goes nearly all the way round a pond, and stops at both ends', () => {
    // Ends ~31 m apart the short way round. Round ends sealed that gap at this width.
    const around = deriveShoreBand(POND, ringPoint(POND_RING, 0), ringPoint(POND_RING, 38), {
      halfWidthMeters: 25,
      theOtherWay: true,
    });
    expect(around.ok).toBe(true);
    if (!around.ok) return;
    expect(isValidHazardShape(polygonShape(around.band.vertices, 25))).toBe(true);
  });

  it('refuses one that seals a neck, and is rescued by narrowing rather than re-picking', () => {
    const cos = Math.cos((CENTER.lat * Math.PI) / 180);
    const at = (x: number, y: number): Position => [
      CENTER.lng + x / 111_320 / cos,
      CENTER.lat + y / 111_320,
    ];
    // Two basins, 200 m each, joined by a neck 40 m wide.
    const corners: [number, number][] = [
      [0, 0],
      [200, 0],
      [200, 200],
      [120, 200],
      [120, 260],
      [200, 260],
      [200, 460],
      [0, 460],
      [0, 260],
      [80, 260],
      [80, 200],
      [0, 200],
      [0, 0],
    ];
    const pond: Polygon = { type: 'Polygon', coordinates: [corners.map(([x, y]) => at(x, y))] };
    const [ax, ay] = at(20, 460) as [number, number];
    const [bx, by] = at(180, 460) as [number, number];
    const ends = [
      { lng: ax, lat: ay },
      { lng: bx, lat: by },
    ] as const;
    const wide = deriveShoreBand(pond, ...ends, { halfWidthMeters: 25, theOtherWay: true });
    expect(wide).toEqual({ ok: false, reason: 'unusable_band' });

    // Same two ends, one press of −. This is why the width stepper must stay on the band while a
    // refusal is on screen — on both clients.
    const narrow = deriveShoreBand(pond, ...ends, { halfWidthMeters: 15, theOtherWay: true });
    expect(narrow.ok).toBe(true);
    if (!narrow.ok) return;
    expect(isValidHazardShape(polygonShape(narrow.band.vertices, 15))).toBe(true);
  });

  it('names narrowing in its refusal text, not only a shorter stretch', () => {
    const text = shoreBandRefusalText('unusable_band');
    expect(text).toMatch(/narrower/i);
    expect(text).toMatch(/more shore between them/i);
  });
});

describe('the band starts and ends where it was marked', () => {
  /** Meters along the shore of `SIMPLE_LAKE`'s ring from corner 4, on its edge toward corner 5. */
  const from = ringPoint(OUTER, 4);
  const to = ringPoint(OUTER, 5);
  const EDGE_M = haversineMeters(from, to);
  const onEdge = (meters: number): LatLng => ({
    lat: from.lat + ((to.lat - from.lat) * meters) / EDGE_M,
    lng: from.lng + ((to.lng - from.lng) * meters) / EDGE_M,
  });
  const band = (body: Polygon | MultiPolygon, a: LatLng, b: LatLng, halfWidthMeters = 25) => {
    const result = deriveShoreBand(body, a, b, { halfWidthMeters });
    if (!result.ok) throw new Error(result.reason);
    return result.band;
  };

  it('takes a short stretch between two corners of the outline', () => {
    // The outline's corners here are ~190 m apart, and that used to be the shortest there was.
    expect(EDGE_M).toBeGreaterThan(150);
    const { arc, arcLengthMeters } = band(SIMPLE_LAKE, onEdge(40), onEdge(60));
    expect(arcLengthMeters).toBeCloseTo(20, 1);
    expect(arc).toHaveLength(2);
  });

  it('refuses one shorter than a boat, from either direction', () => {
    const near = [onEdge(40), onEdge(40 + SHORE_BAND_MIN_LENGTH_M - 1)] as const;
    for (const [a, b] of [near, [near[1], near[0]] as const]) {
      expect(deriveShoreBand(SIMPLE_LAKE, a, b, { halfWidthMeters: 25 })).toEqual({
        ok: false,
        reason: 'degenerate_arc',
      });
    }
  });

  it('ends square at both ends, however short', () => {
    for (const [start, stop] of [
      [40, 60],
      [20, 170],
    ] as const) {
      const { vertices } = band(SIMPLE_LAKE, onEdge(start), onEdge(stop));
      const along = vertices.map((v) => {
        const cos = Math.cos((from.lat * Math.PI) / 180);
        const [ex, ey] = [(to.lng - from.lng) * cos, to.lat - from.lat];
        const [vx, vy] = [(v.lng - from.lng) * cos, v.lat - from.lat];
        return ((vx * ex + vy * ey) / (ex * ex + ey * ey)) * EDGE_M;
      });
      // It ran a whole half-width, 25 m, past each.
      expect(Math.min(...along)).toBeGreaterThan(start - 1);
      expect(Math.max(...along)).toBeLessThan(stop + 1);
    }
  });

  it('keeps all of the marked shore, its full width between the ends (D3, property)', () => {
    /** A shore that wanders in and out, as real ones do. */
    const wandering = fc
      .array(fc.double({ min: 0.75, max: 1.25, noNaN: true }), { minLength: 24, maxLength: 90 })
      .map((radii): Polygon => {
        const ring = radii.map((r, i): Position => {
          const a = (2 * Math.PI * i) / radii.length;
          return [CENTER.lng + 0.01 * r * Math.cos(a), CENTER.lat + 0.01 * r * Math.sin(a)];
        });
        return { type: 'Polygon', coordinates: [[...ring, ring[0] as Position]] };
      });
    fc.assert(
      fc.property(
        wandering,
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0.01, max: 0.4, noNaN: true }),
        fc.constantFrom(8, 25, 60),
        (body, start, reach, halfWidthMeters) => {
          const ring = body.coordinates[0] as Position[];
          const n = ring.length - 1;
          const at = (share: number): LatLng => {
            const x = (((share % 1) + 1) % 1) * n;
            const a = ringPoint(ring, Math.floor(x));
            const b = ringPoint(ring, Math.floor(x) + 1);
            const t = x - Math.floor(x);
            return { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) };
          };
          const result = deriveShoreBand(body, at(start), at(start + reach), { halfWidthMeters });
          if (!result.ok) return;
          const { arc, vertices } = result.band;
          const drawn = polygonShape(vertices, 0).geometry as Polygon;
          const cos = Math.cos((CENTER.lat * Math.PI) / 180);
          arc.slice(0, -1).forEach((p, i) => {
            const q = arc[i + 1] as LatLng;
            // The middle of each edge of the marked shore is in the band.
            const mid = { lat: (p.lat + q.lat) / 2, lng: (p.lng + q.lng) / 2 };
            expect(distanceToPolygonMeters(mid, drawn)).toBeLessThan(1);
            // So is the water beside it, once a half-width in from both ends.
            const clear = [arc[0], arc[arc.length - 1]].every(
              (end) => haversineMeters(end as LatLng, mid) > 2 * halfWidthMeters,
            );
            if (!clear) return;
            for (const side of [0.95, -0.95]) {
              const [dx, dy] = [(q.lng - p.lng) * cos, q.lat - p.lat];
              const length = Math.hypot(dx, dy) || 1;
              const out = (side * halfWidthMeters) / 111_320;
              const beside = {
                lat: mid.lat + (out * dx) / length,
                lng: mid.lng - (out * dy) / length / cos,
              };
              expect(distanceToPolygonMeters(beside, drawn)).toBeLessThan(1);
            }
          });
        },
      ),
      { numRuns: 60 },
    );
  }, 60_000);

  it('leaves an end round where the shore doubles back past it', () => {
    // A spit: the shore heads east for 60 m, then back west past where it started.
    const M = 1 / 111_320;
    const cos = Math.cos((CENTER.lat * Math.PI) / 180);
    const at = (x: number, y: number): Position => [CENTER.lng + (x * M) / cos, CENTER.lat + y * M];
    const spit: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          at(0, 0),
          at(12, 0),
          at(12, 8),
          at(-15, 8),
          at(-15, 400),
          at(600, 400),
          at(600, -300),
          at(0, -300),
          at(0, 0),
        ],
      ],
    };
    const [sx, sy] = at(0, 0) as [number, number];
    const [ex, ey] = at(-15, 300) as [number, number];
    const { arc, vertices } = band(spit, { lng: sx, lat: sy }, { lng: ex, lat: ey });
    const drawn = polygonShape(vertices, 0).geometry as Polygon;
    for (const p of arc) expect(distanceToPolygonMeters(p, drawn)).toBeLessThan(1);
  });
});

describe('SHORE_BAND_TYPES', () => {
  it('names only real hazard types', () => {
    // The correction this phase opened with: the plan named `thin_ice_shore` and `ice_edge`, which
    // are descriptions in research §4 and not values in the vocabulary.
    for (const type of SHORE_BAND_TYPES) {
      expect(HAZARD_TYPES as readonly string[]).toContain(type);
    }
  });

  it('offers the affordance to the shore-shaped types and nothing else', () => {
    expect(offersShoreBand('thin_ice')).toBe(true);
    expect(offersShoreBand('open_water')).toBe(true);
    // A ridge is linear, but it is not *shore*-shaped — snapping one to a shoreline would be
    // offering the wrong geometry, confidently.
    expect(offersShoreBand('pressure_ridge')).toBe(false);
    expect(offersShoreBand('drilled_hole')).toBe(false);
  });
});

describe('shorePointNear', () => {
  it('is on the shore itself, wherever near it the tap was', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 63 }),
        fc.double({ min: -90, max: 90, noNaN: true }),
        (i, offMeters) => {
          const on = ringPoint(OUTER, i);
          const tap = { lat: on.lat + offMeters / 111_320, lng: on.lng };
          const at = shorePointNear(LAKE_WITH_ISLAND, tap);
          expect(at).not.toBeNull();
          const shore = at as LatLng;
          // On the ring to within the projection's rounding, and no further off than where it began.
          expect(haversineMeters(shore, tap)).toBeLessThanOrEqual(Math.abs(offMeters) + 1);
          expect(shorePointNear(LAKE_WITH_ISLAND, shore)?.lat).toBeCloseTo(shore.lat, 6);
        },
      ),
    );
  });

  it('is an island’s shore as much as the lake’s, and nowhere far from any', () => {
    expect(shorePointNear(LAKE_WITH_ISLAND, ringPoint(ISLAND, 3))).toEqual({
      lat: expect.closeTo(ringPoint(ISLAND, 3).lat, 7),
      lng: expect.closeTo(ringPoint(ISLAND, 3).lng, 7),
    });
    expect(shorePointNear(SIMPLE_LAKE, CENTER)).toBeNull();
    expect(shorePointNear({ type: 'Polygon', coordinates: [] }, CENTER)).toBeNull();
  });
});
