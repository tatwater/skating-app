import fc from 'fast-check';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { describe, expect, it } from 'vitest';
import {
  GEO_LADDER,
  geoCellsFor,
  geoColumnCount,
  geoColumns,
  geoLevel,
  NEIGHBOR_TESTED,
  PRUNE_SLACK_METERS,
  rectNearOutline,
  rectOutlineMeters,
} from './geoIndex';
import {
  type BBox,
  bboxIntersects,
  destinationPoint,
  distanceToPolygonMeters,
  type LatLng,
  polygonBBox,
  TOUCH_METERS,
} from './geometry';
import { cellSizeDeg } from './spatialCells';

/** An arbitrary box in and around the Northeast corpus, from a point to a few degrees. */
const arbBox = fc
  .record({
    lat: fc.double({ min: 38, max: 48, noNaN: true }),
    lng: fc.double({ min: -80, max: -66, noNaN: true }),
    h: fc.oneof(
      fc.double({ min: 0, max: 0.02, noNaN: true }),
      fc.double({ min: 0, max: 3, noNaN: true }),
    ),
    w: fc.oneof(
      fc.double({ min: 0, max: 0.02, noNaN: true }),
      fc.double({ min: 0, max: 3, noNaN: true }),
    ),
  })
  .map(
    ({ lat, lng, h, w }): BBox => ({ minLat: lat, maxLat: lat + h, minLng: lng, maxLng: lng + w }),
  );

describe('the geo index cells', () => {
  it('files a body at its size rung only, inside the ladder', () => {
    expect(geoLevel({ minLat: 44, maxLat: 44, minLng: -72, maxLng: -72 })).toBe(GEO_LADDER.maxZ);
    expect(geoLevel({ minLat: 44, maxLat: 44.004, minLng: -72, maxLng: -72.004 + 0.008 })).toBe(16);
    expect(geoLevel({ minLat: 40, maxLat: 50, minLng: -80, maxLng: -70 })).toBe(GEO_LADDER.minZ);
    expect(geoLevel({ minLat: 44, maxLat: 44.02, minLng: -72, maxLng: -71.99 })).toBe(14);
  });

  it('never files a body under more than four cells below the coarsest rung (theorem 2)', () => {
    fc.assert(
      fc.property(arbBox, (box) => {
        const cells = geoCellsFor(box);
        expect(cells.length).toBeGreaterThan(0);
        if (geoLevel(box) > GEO_LADDER.minZ) expect(cells.length).toBeLessThanOrEqual(4);
        for (const c of cells) expect(c.z).toBe(geoLevel(box));
      }),
    );
  });

  it('finds every body whose box meets the query box (theorem 1, completeness)', () => {
    fc.assert(
      fc.property(
        arbBox,
        arbBox,
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (body, size, fy, fx) => {
          // A query box holding a point of the body's box (so the two meet), of an unrelated size.
          const lat = body.minLat + fy * (body.maxLat - body.minLat);
          const lng = body.minLng + fx * (body.maxLng - body.minLng);
          const h = size.maxLat - size.minLat;
          const w = size.maxLng - size.minLng;
          const query = {
            minLat: lat - fy * h,
            maxLat: lat + (1 - fy) * h,
            minLng: lng - fx * w,
            maxLng: lng + (1 - fx) * w,
          };
          expect(bboxIntersects(body, query)).toBe(true);
          const columns = geoColumns(query);
          const filed = geoCellsFor(body);
          const found = filed.some((c) =>
            columns.some(
              (col) => col.z === c.z && col.x === c.x && c.y >= col.minY && c.y <= col.maxY,
            ),
          );
          expect(found).toBe(true);
        },
      ),
    );
  });

  it('plans one range per column per rung, coarsest first, and counts them without building', () => {
    const box: BBox = { minLat: 44.0, maxLat: 45.6, minLng: -73.4, maxLng: -73.0 };
    const cols = geoColumns(box);
    expect(geoColumnCount(box)).toBe(cols.length);
    expect(cols[0]?.z).toBe(GEO_LADDER.minZ);
    expect(cols.at(-1)?.z).toBe(GEO_LADDER.maxZ);
    // Champlain-sized: about 150 ranges, far under Convex's 4,096 a function.
    expect(cols.length).toBeGreaterThan(100);
    expect(cols.length).toBeLessThan(200);
    const z16 = cols.filter((c) => c.z === 16);
    expect(z16.length).toBe(
      Math.floor((box.maxLng + 180) / cellSizeDeg(16)) -
        Math.floor((box.minLng + 180) / cellSizeDeg(16)) +
        1,
    );
    expect(new Set(cols.map((c) => `${c.z}/${c.x}`)).size).toBe(cols.length);
    expect(geoColumns(box, { minZ: 10, maxZ: 10 }).every((c) => c.z === 10)).toBe(true);
  });

  it('names T once', () => {
    expect(NEIGHBOR_TESTED).toBe(32);
  });
});

// ── The prune ───────────────────────────────────────────────────────────────────────────────

const square = (c: LatLng, halfMeters: number): Polygon => {
  const n = destinationPoint(c, 0, halfMeters).lat - c.lat;
  const e = destinationPoint(c, 90, halfMeters).lng - c.lng;
  return {
    type: 'Polygon',
    coordinates: [
      [
        [c.lng - e, c.lat - n],
        [c.lng + e, c.lat - n],
        [c.lng + e, c.lat + n],
        [c.lng - e, c.lat + n],
        [c.lng - e, c.lat - n],
      ],
    ],
  };
};

/** A box of one point. */
const at = (p: LatLng): BBox => ({ minLat: p.lat, maxLat: p.lat, minLng: p.lng, maxLng: p.lng });

describe('rectOutlineMeters / rectNearOutline', () => {
  const center = { lat: 44.5, lng: -72.5 };
  const pond = square(center, 100);

  it('is 0 for a box crossing the shore, holding the pond, or inside the water', () => {
    const edge = destinationPoint(center, 90, 100);
    expect(rectOutlineMeters(at(edge), pond)).toBe(0);
    expect(rectOutlineMeters(polygonBBox(square(center, 500)), pond)).toBe(0);
    expect(rectOutlineMeters(at(center), pond)).toBe(0);
  });

  it('measures the gap across open ground, and keeps exactly what the touching test can reach', () => {
    const near = destinationPoint(center, 90, 129); // 29 m off the east shore
    const far = destinationPoint(center, 90, 131); // 31 m off
    expect(rectOutlineMeters(at(near), pond)).toBeCloseTo(29, 0);
    expect(rectNearOutline(at(near), pond)).toBe(true);
    expect(rectNearOutline(at(far), pond)).toBe(false);
    expect(rectNearOutline(at(far), pond, 40)).toBe(true);
  });

  it('honors an island: a box on it is as far from the water as its shore', () => {
    const lake: Polygon = {
      type: 'Polygon',
      coordinates: [
        square(center, 2000).coordinates[0] as Position[],
        (square(center, 500).coordinates[0] as Position[]).slice().reverse(),
      ],
    };
    // In the middle of a 1 km island: about 500 m from the water.
    expect(rectOutlineMeters(at(center), lake)).toBeGreaterThan(450);
    expect(rectNearOutline(at(center), lake)).toBe(false);
    // On the island 20 m from its shore: near.
    expect(rectNearOutline(at(destinationPoint(center, 0, 480)), lake)).toBe(true);
  });

  it('reads every polygon of a multipolygon, and nothing of an empty one', () => {
    const other = destinationPoint(center, 180, 5000);
    const multi: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [pond.coordinates, square(other, 50).coordinates],
    };
    expect(rectNearOutline(at(destinationPoint(other, 270, 70)), multi)).toBe(true);
    expect(rectOutlineMeters(at(center), { type: 'MultiPolygon', coordinates: [] })).toBe(
      Number.POSITIVE_INFINITY,
    );
    // A one-position ring (never written so) is a point.
    expect(
      rectOutlineMeters(at(destinationPoint(center, 0, 10)), {
        type: 'Polygon',
        coordinates: [[[center.lng, center.lat]]],
      }),
    ).toBeCloseTo(10, 0);
  });

  it('measures east–west with the narrowest latitude a point of the box can have (a tall box)', () => {
    // A box two degrees tall; a pond just past 30 m − 0.5 east of its north-east corner, as the
    // touching test measures from that corner. Scaled by the box's middle latitude, the gap would read
    // about 3% wider — past 30 m — and the pond would be dropped.
    const box: BBox = { minLat: 59, maxLat: 61, minLng: 10, maxLng: 10.5 };
    const corner = { lat: 61, lng: 10.5 };
    const west = destinationPoint(corner, 90, 29.5);
    const ne = destinationPoint(west, 90, 200);
    const pondEast: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [west.lng, 60.999],
          [ne.lng, 60.999],
          [ne.lng, 61.001],
          [west.lng, 61.001],
          [west.lng, 60.999],
        ],
      ],
    };
    expect(distanceToPolygonMeters(corner, pondEast)).toBeLessThanOrEqual(TOUCH_METERS);
    expect(rectNearOutline(box, pondEast)).toBe(true);
  });

  it('widens the latitudes by the reach: a body north of the box is measured at its own latitude', () => {
    // Far north, with a long reach so the widening is visible: a body vertex 20.08 km north-east (by the box's scale) of a
    // point box measures within 20 km of it from its own latitude (about 19.95 km), where a degree of longitude is
    // narrower than at the box's.
    const q = { lat: 80, lng: 20 };
    const s = destinationPoint(q, 45, 20_080);
    const body: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [s.lng, s.lat],
          [s.lng + 0.5, s.lat],
          [s.lng + 0.5, s.lat + 0.1],
          [s.lng, s.lat],
        ],
      ],
    };
    const qPoly: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [q.lng, q.lat],
          [q.lng, q.lat],
        ],
      ],
    };
    expect(distanceToPolygonMeters(s, qPoly)).toBeLessThanOrEqual(20_000);
    expect(rectNearOutline(at(q), body, 20_000)).toBe(true);
  });

  it('meets a shore that crosses the box with no vertex inside it', () => {
    const box = polygonBBox(square(destinationPoint(center, 90, 100), 10));
    // The box straddles the east shore; the shore's two vertices are 100 m away north and south.
    expect(rectOutlineMeters(box, pond)).toBe(0);
  });
});

// ── The safety property: the prune never drops a pair the touching test accepts ─────────────

/** A star-shaped ring around `c`: `radii` meters at even bearings, closed. Not always simple. */
function star(c: LatLng, radii: readonly number[], turn: number): Position[] {
  const ring = radii.map((r, k) => {
    const p = destinationPoint(c, turn + (360 * k) / radii.length, r);
    return [p.lng, p.lat];
  });
  return [...ring, ring[0] as Position];
}

const arbBody = fc
  .record({
    lat: fc.double({ min: -65, max: 70, noNaN: true }),
    lng: fc.double({ min: -170, max: 170, noNaN: true }),
    radii: fc.array(fc.double({ min: 20, max: 5000, noNaN: true }), {
      minLength: 3,
      maxLength: 24,
    }),
    turn: fc.double({ min: 0, max: 360, noNaN: true }),
    island: fc.option(fc.double({ min: 0.05, max: 0.3, noNaN: true }), { nil: undefined }),
  })
  .map(({ lat, lng, radii, turn, island }): Polygon => {
    const c = { lat, lng };
    const outer = star(c, radii, turn);
    if (island === undefined) return { type: 'Polygon', coordinates: [outer] };
    const r = Math.min(...radii) * island;
    return { type: 'Polygon', coordinates: [outer, star(c, [r, r, r, r, r, r], turn).reverse()] };
  });

/** A point near the body's shore: a point of one of its edges, moved up to 80 m any way. */
function nearShore(geom: Polygon, pick: number, t: number, bearing: number, off: number): LatLng {
  const ring = geom.coordinates[pick % geom.coordinates.length] as Position[];
  const i = Math.floor(t * (ring.length - 1)) % (ring.length - 1);
  const a = ring[i] as Position;
  const b = ring[i + 1] as Position;
  const f = t * (ring.length - 1) - Math.floor(t * (ring.length - 1));
  const on = {
    lng: (a[0] as number) + f * ((b[0] as number) - (a[0] as number)),
    lat: (a[1] as number) + f * ((b[1] as number) - (a[1] as number)),
  };
  return destinationPoint(on, bearing, off);
}

/** A box holding `p`, reaching up to `reach` meters past it each way (often 0: a box of the point). */
function boxAround(p: LatLng, n: number, s: number, e: number, w: number): BBox {
  return {
    maxLat: destinationPoint(p, 0, n).lat,
    minLat: destinationPoint(p, 180, s).lat,
    maxLng: destinationPoint(p, 90, e).lng,
    minLng: destinationPoint(p, 270, w).lng,
  };
}

const arbReach = fc.oneof(fc.constant(0), fc.double({ min: 0, max: 3000, noNaN: true }));
const arbProbe = fc.record({
  pick: fc.nat(),
  t: fc.double({ min: 0, max: 0.999, noNaN: true }),
  bearing: fc.double({ min: 0, max: 360, noNaN: true }),
  off: fc.oneof(
    fc.double({ min: 0, max: 80, noNaN: true }),
    fc.double({ min: 25, max: 35, noNaN: true }),
  ),
  n: arbReach,
  s: arbReach,
  e: arbReach,
  w: arbReach,
});

describe('the prune is sound (D3-adjacent: it may never drop a body within 30 m)', () => {
  it('direction 1: a point of the candidate (inside its box) within 30 m of the body keeps the box', () => {
    fc.assert(
      fc.property(arbBody, arbProbe, (body, { pick, t, bearing, off, n, s, e, w }) => {
        const p = nearShore(body, pick, t, bearing, off);
        if (distanceToPolygonMeters(p, body) > TOUCH_METERS) return;
        expect(rectNearOutline(boxAround(p, n, s, e, w), body)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it('direction 2: a point of the body within 30 m of the candidate (inside its box) keeps the box', () => {
    fc.assert(
      fc.property(arbBody, arbProbe, (body, { pick, t, bearing, off, n, s, e, w }) => {
        // `s` is a point of the body (a vertex or a point of an edge), `q` a point of the candidate.
        const sPoint = nearShore(body, pick, t, 0, 0);
        const q = destinationPoint(sPoint, bearing, off);
        // The touching test measures `s` against the candidate's outline: here a point at `q`.
        const candidate: Polygon = {
          type: 'Polygon',
          coordinates: [
            [
              [q.lng, q.lat],
              [q.lng, q.lat],
            ],
          ],
        };
        if (distanceToPolygonMeters(sPoint, candidate) > TOUCH_METERS) return;
        expect(rectNearOutline(boxAround(q, n, s, e, w), body)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it('is tight: a box past 30 m and its slack is dropped wherever the body is', () => {
    fc.assert(
      fc.property(arbBody, arbProbe, (body, { pick, t, bearing, off, n, s, e, w }) => {
        const p = nearShore(body, pick, t, bearing, off);
        const box = boxAround(p, n, s, e, w);
        const d = rectOutlineMeters(box, body);
        expect(rectNearOutline(box, body)).toBe(d <= TOUCH_METERS + PRUNE_SLACK_METERS);
        // Never more than any one point of the box measures (its own point `p` included).
        expect(d).toBeLessThanOrEqual(distanceToPolygonMeters(p, body) + PRUNE_SLACK_METERS);
      }),
      { numRuns: 1000 },
    );
  });
});
