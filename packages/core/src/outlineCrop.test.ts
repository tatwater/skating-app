/**
 * **The B07 cuts in a sighting pin's cost change no answer.** Each is held to the code path it
 * replaced, kept here as it was, on outlines with islands, narrow necks, concave bays and several
 * parts, on large lakes whose wedges must be simplified to the vertex cap, and on the real fixtures:
 *
 * - **One wedge** (`sectorPolygon`): the same polygon, to the byte, as the nine `sectorPolygons`
 *   clipped against the whole outline, and so the same pin shape.
 * - **The crop** (`shoreNear`): `clipFootprintToBody` gives, byte for byte, what the clip against
 *   the whole outline gave, for footprints on the water, across the shore and wholly off it — the
 *   buffered wedges a sighting pins among them.
 */
import area from '@turf/area';
import { feature, featureCollection } from '@turf/helpers';
import intersect from '@turf/intersect';
import truncate from '@turf/truncate';
import fc from 'fast-check';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { describe, expect, it } from 'vitest';
import outlines from './fixtures/outlines.json';
import { clipFootprintToBody, HAZARD_DEFAULT_BUFFER_M, hazardFootprint } from './hazardGeometry';
import { PARTITION_SECTORS, type PartitionSector } from './lakeParts';
import { paddedBoxOf, shoreNear } from './outlineCrop';
import { sectorFrame, sectorPolygon, sectorPolygons } from './sectorGeometry';
import { fitToVertexCap, sightingHazardShape } from './sightingHazards';

/** `clipFootprintToBody` as it was before the crop: the whole outline, every time. */
function clipBefore(
  footprint: Polygon | MultiPolygon,
  body: Polygon | MultiPolygon,
): Polygon | MultiPolygon | null {
  try {
    const fp = truncate(feature(footprint), { precision: 9 });
    const clipped = intersect(featureCollection([fp, truncate(feature(body), { precision: 9 })]));
    if (!clipped) return null;
    const clippedArea = area(clipped);
    if (clippedArea <= 0) return null;
    if (clippedArea >= area(fp) * (1 - 0.005)) return null;
    return clipped.geometry;
  } catch {
    return null;
  }
}

/**
 * The suite runs each property briefly; `B07_PROOF_RUNS=long` runs it as the B07 build did, at
 * 400 lakes' nine wedges, 20,000 footprints and 600 buffered wedges.
 */
const LONG = process.env.B07_PROOF_RUNS === 'long';

const LNG = -72.3;
const LAT = 44.2;
const COS = Math.cos((LAT * Math.PI) / 180);

/** A closed ring round (x, y) of `n` points at radius `r(θ)` degrees of latitude, counterclockwise. */
function ringAround(x: number, y: number, radius: (a: number) => number, n: number): Position[] {
  const pts: Position[] = [];
  for (let k = 0; k < n; k++) {
    const a = (2 * Math.PI * k) / n;
    pts.push([x + (radius(a) * Math.cos(a)) / COS, y + radius(a) * Math.sin(a)]);
  }
  pts.push(pts[0] as Position);
  return pts;
}

const wobbly = (seed: number, depth: number) => (a: number) =>
  0.01 * (1 + depth * Math.sin(3 * a + seed) * 0.5 + 0.05 * Math.sin(17 * a + 2 * seed));

/** A lake with islands: a wobbly shore and up to six round holes well inside it. */
const islandLake = fc
  .record({
    n: fc.integer({ min: 12, max: 600 }),
    seed: fc.double({ min: 0, max: 6, noNaN: true }),
    depth: fc.double({ min: 0, max: 0.6, noNaN: true }),
    islands: fc.array(
      fc.record({
        a: fc.double({ min: 0, max: 6.28, noNaN: true }),
        d: fc.double({ min: 0, max: 0.003, noNaN: true }),
        r: fc.double({ min: 0.0002, max: 0.0008, noNaN: true }),
      }),
      { maxLength: 6 },
    ),
  })
  .map(({ n, seed, depth, islands }): Polygon => {
    // Islands that would overlap one another are left out: an outline never has them.
    const placed: { x: number; y: number; r: number }[] = [];
    for (const { a, d, r } of islands) {
      const x = d * Math.cos(a);
      const y = d * Math.sin(a);
      if (placed.every((p) => Math.hypot(p.x - x, p.y - y) > p.r + r + 0.0001))
        placed.push({ x, y, r });
    }
    const holes = placed.map(({ x, y, r }) =>
      ringAround(LNG + x / COS, LAT + y, () => r, 24).reverse(),
    );
    return {
      type: 'Polygon',
      coordinates: [ringAround(LNG, LAT, wobbly(seed, depth), n), ...holes],
    };
  });

/** Two round basins joined by a channel `w` wide: the narrow neck. */
const neckLake = fc.double({ min: 0.00005, max: 0.002, noNaN: true }).map((w): Polygon => {
  const left = ringAround(LNG - 0.012 / COS, LAT, () => 0.006, 60).slice(0, -1);
  const right = ringAround(LNG + 0.012 / COS, LAT, () => 0.006, 60).slice(0, -1);
  // Each basin opened where the channel meets it, then the channel's two banks.
  const keepL = left.filter(
    ([x, y]) => !((x as number) > LNG - 0.0065 / COS && Math.abs((y as number) - LAT) < w),
  );
  const keepR = right.filter(
    ([x, y]) => !((x as number) < LNG + 0.0065 / COS && Math.abs((y as number) - LAT) < w),
  );
  const ring: Position[] = [
    [LNG - 0.006 / COS, LAT - w],
    [LNG + 0.006 / COS, LAT - w],
    ...keepR
      .filter(([, y]) => (y as number) < LAT)
      .sort((p, q) => (p[0] as number) - (q[0] as number)),
    ...keepR
      .filter(([, y]) => (y as number) >= LAT)
      .sort((p, q) => (q[0] as number) - (p[0] as number)),
    [LNG + 0.006 / COS, LAT + w],
    [LNG - 0.006 / COS, LAT + w],
    ...keepL
      .filter(([, y]) => (y as number) >= LAT)
      .sort((p, q) => (q[0] as number) - (p[0] as number)),
    ...keepL
      .filter(([, y]) => (y as number) < LAT)
      .sort((p, q) => (p[0] as number) - (q[0] as number)),
  ];
  ring.push(ring[0] as Position);
  return { type: 'Polygon', coordinates: [ring] };
});

/** A comb: a long shore with `teeth` deep bays cut into it. */
const combLake = fc
  .record({
    teeth: fc.integer({ min: 1, max: 12 }),
    deep: fc.double({ min: 0.2, max: 0.95, noNaN: true }),
  })
  .map(({ teeth, deep }): Polygon => {
    const w = 0.02 / COS;
    const h = 0.01;
    const step = w / (2 * teeth + 1);
    const top: Position[] = [];
    for (let t = 0; t < teeth; t++) {
      const x0 = LNG - w / 2 + step * (2 * t + 1);
      top.push(
        [x0, LAT + h / 2],
        [x0, LAT + h / 2 - deep * h],
        [x0 + step, LAT + h / 2 - deep * h],
        [x0 + step, LAT + h / 2],
      );
    }
    const ring: Position[] = [
      [LNG - w / 2, LAT - h / 2],
      [LNG + w / 2, LAT - h / 2],
      [LNG + w / 2, LAT + h / 2],
      ...top.reverse(),
      [LNG - w / 2, LAT + h / 2],
    ];
    ring.push(ring[0] as Position);
    return { type: 'Polygon', coordinates: [ring] };
  });

/** Two separate lakes in one outline. */
const twoLakes = fc.tuple(islandLake, islandLake).map(
  ([a, b]): MultiPolygon => ({
    type: 'MultiPolygon',
    coordinates: [
      a.coordinates,
      b.coordinates.map((ring) => ring.map(([x, y]) => [(x as number) + 0.03 / COS, y as number])),
    ],
  }),
);

const fixtures = Object.values(outlines as Record<string, { polygon: Polygon | MultiPolygon }>).map(
  (f) => f.polygon,
);
const fixtureLake = fc.constantFrom(...fixtures);

const anyOutline = fc.oneof(islandLake, neckLake, combLake, twoLakes, fixtureLake);

/**
 * A large lake — a shore of thousands of points wobbling at several scales, with islands — whose
 * wedges carry more than the vertex cap and are simplified before they are pinned.
 */
const bigLake = fc
  .record({
    n: fc.integer({ min: 4200, max: 6000 }),
    seed: fc.double({ min: 0, max: 6, noNaN: true }),
    fine: fc.double({ min: 0.002, max: 0.03, noNaN: true }),
    islands: fc.integer({ min: 0, max: 8 }),
  })
  .map(({ n, seed, fine, islands }): Polygon => {
    const shore = ringAround(
      LNG,
      LAT,
      (a) =>
        0.05 *
        (1 +
          0.15 * Math.sin(3 * a + seed) +
          0.02 * Math.sin(17 * a) +
          fine * Math.sin(301 * a + seed)),
      n,
    );
    const holes: Position[][] = [];
    for (let i = 0; i < islands; i++) {
      const a = (2 * Math.PI * i) / islands + seed;
      holes.push(
        ringAround(
          LNG + (0.03 * Math.cos(a)) / COS,
          LAT + 0.03 * Math.sin(a),
          () => 0.002,
          200,
        ).reverse(),
      );
    }
    return { type: 'Polygon', coordinates: [shore, ...holes] };
  });

function boxOf(geom: Polygon | MultiPolygon) {
  return paddedBoxOf(geom, 0);
}

/**
 * A footprint about the outline: mostly on a shore point (any ring — an island's too) and across
 * it, else anywhere in or near the outline's box — on the water, off it, or round an island.
 */
function footprintNear(geom: Polygon | MultiPolygon) {
  const b = boxOf(geom);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  const shore = (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates).flat(2);
  return fc
    .record({
      onShore: fc.boolean(),
      k: fc.nat({ max: shore.length - 1 }),
      u: fc.double({ min: -0.2, max: 1.2, noNaN: true }),
      v: fc.double({ min: -0.2, max: 1.2, noNaN: true }),
      kind: fc.constantFrom('circle', 'drawn', 'big'),
      size: fc.double({ min: 5, max: 800, noNaN: true }),
      n: fc.integer({ min: 4, max: 60 }),
    })
    .map(({ onShore, k, u, v, kind, size, n }): Polygon | MultiPolygon => {
      const [sx, sy] = shore[k] as Position;
      const r = (kind === 'big' ? size * 5 : size) / 111_000;
      const x = onShore ? (sx as number) + ((u - 0.5) * r) / COS : b.minX + u * w;
      const y = onShore ? (sy as number) + (v - 0.5) * r : b.minY + v * h;
      if (kind === 'circle')
        return hazardFootprint({
          geometryKind: 'point_radius',
          geometry: { type: 'Point', coordinates: [x, y] },
          radiusMeters: size,
        });
      return {
        type: 'Polygon',
        coordinates: [ringAround(x, y, (a) => r * (0.7 + 0.3 * Math.sin(5 * a)), n)],
      };
    });
}

/** Every ring without its closing point: a ring whose last point doesn't repeat its first. */
const openRings = (outline: Polygon | MultiPolygon): Polygon | MultiPolygon =>
  outline.type === 'Polygon'
    ? { type: 'Polygon', coordinates: outline.coordinates.map((ring) => ring.slice(0, -1)) }
    : {
        type: 'MultiPolygon',
        coordinates: outline.coordinates.map((rings) => rings.map((ring) => ring.slice(0, -1))),
      };

const unclosed = anyOutline.map(openRings);

/** A lake with an island touching its shore at one point: the island's vertex is a shore vertex. */
const touchingIsland = fc
  .record({
    n: fc.integer({ min: 24, max: 400 }),
    seed: fc.double({ min: 0, max: 6, noNaN: true }),
    k: fc.nat({ max: 1000 }),
    r: fc.double({ min: 0.0005, max: 0.002, noNaN: true }),
  })
  .map(({ n, seed, k, r }): Polygon => {
    const shore = ringAround(LNG, LAT, wobbly(seed, 0.3), n);
    const at = k % n;
    const [vx, vy] = shore[at] as [number, number];
    // The island's center inside the shore along the line from the lake's middle to the vertex.
    const dx = (vx - LNG) * COS;
    const dy = vy - LAT;
    const len = Math.hypot(dx, dy);
    const cx = LNG + (dx * (len - r)) / len / COS;
    const cy = LAT + (dy * (len - r)) / len;
    const a0 = Math.atan2(dy, dx);
    const island: Position[] = [[vx, vy]];
    for (let j = 1; j < 16; j++) {
      const a = a0 + (2 * Math.PI * j) / 16;
      island.push([cx + (r * Math.cos(a)) / COS, cy + r * Math.sin(a)]);
    }
    island.push([vx, vy]);
    return { type: 'Polygon', coordinates: [shore, island.reverse()] };
  })
  // Only an island wholly on the water but for its one point: a real outline never has one that
  // crosses its shore (each point and each edge's middle inside the shore, the touch apart).
  .filter((lake) => {
    const [shore, island] = lake.coordinates as [Position[], Position[]];
    const outer: Polygon = { type: 'Polygon', coordinates: [shore] };
    for (let i = 0; i + 1 < island.length; i++) {
      const [ax, ay] = island[i] as [number, number];
      const [bx, by] = island[i + 1] as [number, number];
      if (i > 0 && !insideOutline([ax, ay], outer)) return false;
      if (!insideOutline([(ax + bx) / 2, (ay + by) / 2], outer)) return false;
    }
    return true;
  });

const unclosedTouching = touchingIsland.map(openRings);

/** A footprint with a corner exactly on a shore vertex. */
function vertexFootprint(geom: Polygon | MultiPolygon) {
  const shore = (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates).flat(2);
  return fc
    .record({
      k: fc.nat({ max: shore.length - 1 }),
      a: fc.double({ min: 0, max: 6.28, noNaN: true }),
      size: fc.double({ min: 5, max: 400, noNaN: true }),
    })
    .map(({ k, a, size }): Polygon => {
      const [x, y] = shore[k] as [number, number];
      const r = size / 111_000;
      return {
        type: 'Polygon',
        coordinates: [
          [
            [x, y],
            [x + (r * Math.cos(a)) / COS, y + r * Math.sin(a)],
            [x + (r * Math.cos(a + 1)) / COS, y + r * Math.sin(a + 1)],
            [x, y],
          ],
        ],
      };
    });
}

/** A box with a side, or a corner, exactly on a shore vertex. */
function vertexBox(geom: Polygon | MultiPolygon) {
  const shore = (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates).flat(2);
  return fc
    .record({
      k: fc.nat({ max: shore.length - 1 }),
      how: fc.constantFrom('minX', 'maxX', 'minY', 'maxY', 'corner'),
      w: fc.double({ min: 0.00005, max: 0.004, noNaN: true }),
      h: fc.double({ min: 0.00005, max: 0.004, noNaN: true }),
      t: fc.double({ min: 0, max: 1, noNaN: true }),
    })
    .map(({ k, how, w, h, t }) => {
      const [x, y] = shore[k] as [number, number];
      if (how === 'minX') return { minX: x, maxX: x + w, minY: y - t * h, maxY: y + (1 - t) * h };
      if (how === 'maxX') return { minX: x - w, maxX: x, minY: y - t * h, maxY: y + (1 - t) * h };
      if (how === 'minY') return { minX: x - t * w, maxX: x + (1 - t) * w, minY: y, maxY: y + h };
      if (how === 'maxY') return { minX: x - t * w, maxX: x + (1 - t) * w, minY: y - h, maxY: y };
      return { minX: x, maxX: x + w, minY: y, maxY: y + h };
    });
}

/** Is `p` inside the outline (even-odd over every ring, each taken as closed)? */
function insideOutline(p: Position, geom: Polygon | MultiPolygon): boolean {
  const [px, py] = p as [number, number];
  let inside = false;
  for (const rings of geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates)
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i] as [number, number];
        const [xj, yj] = ring[j] as [number, number];
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
      }
  return inside;
}

const caseOf = anyOutline.chain((outline) =>
  fc.tuple(fc.constant(outline), footprintNear(outline)),
);

describe('one wedge, not nine (B07)', () => {
  it('is the polygon the nine gave for every sector, and so the same pin (property)', () => {
    fc.assert(
      fc.property(fc.oneof(anyOutline, bigLake), (outline) => {
        const frame = sectorFrame(outline);
        if (!frame) return;
        const nine = sectorPolygons(frame, outline);
        for (const sector of PARTITION_SECTORS) {
          const one = sectorPolygon(frame, outline, sector);
          expect(JSON.stringify(one)).toBe(JSON.stringify(nine[sector]));
          const before = nine[sector] ? fitToVertexCap(nine[sector]) : null;
          // Every side with water on it is on the map (D3).
          expect(before === null).toBe(nine[sector] === null);
          const pin = sightingHazardShape({ type: 'open', where: { sector } }, { outline });
          expect(JSON.stringify(pin?.shape.geometry ?? null)).toBe(JSON.stringify(before));
        }
      }),
      { numRuns: LONG ? 400 : 6 },
    );
  }, 3_600_000);
});

describe('the crop changes no clip (B07)', () => {
  it('gives, byte for byte, what the whole outline gave (property)', () => {
    const seen = { off: 0, cropped: 0, whole: 0, clipped: 0 };
    fc.assert(
      fc.property(caseOf, ([outline, footprint]) => {
        seen[shoreNear(outline, paddedBoxOf(footprint)).kind]++;
        const before = clipBefore(footprint, outline);
        if (before !== null) seen.clipped++;
        expect(JSON.stringify(clipFootprintToBody(footprint, outline))).toBe(
          JSON.stringify(before),
        );
      }),
      { numRuns: LONG ? 20_000 : 1000 },
    );
    if (LONG) console.log(seen);
    // The property means something only if it ran every way: most cases cropped, many clipped, and
    // the whole-outline fallback rare (26 in a 20,000-case run).
    const runs = LONG ? 20_000 : 1000;
    expect(seen.cropped).toBeGreaterThan(runs * 0.4);
    expect(seen.off).toBeGreaterThan(runs * 0.15);
    expect(seen.clipped).toBeGreaterThan(runs * 0.3);
    expect(seen.whole).toBeLessThan(runs * 0.02);
  }, 3_600_000);

  it("clips a sighting's buffered wedge as the whole outline did (property)", () => {
    let clipped = 0;
    fc.assert(
      fc.property(
        fc.oneof(anyOutline, bigLake),
        fc.constantFrom<PartitionSector>(...PARTITION_SECTORS),
        (outline, sector) => {
          const pin = sightingHazardShape({ type: 'open', where: { sector } }, { outline });
          if (!pin) return;
          // As create files it: the shape grown by the type's default buffer (`toShape`).
          const footprint = hazardFootprint({
            ...pin.shape,
            bufferMeters: HAZARD_DEFAULT_BUFFER_M.open_water,
          });
          const before = clipBefore(footprint, outline);
          if (before !== null) clipped++;
          expect(JSON.stringify(clipFootprintToBody(footprint, outline))).toBe(
            JSON.stringify(before),
          );
        },
      ),
      { numRuns: LONG ? 600 : 20 },
    );
    expect(clipped).toBeGreaterThan(LONG ? 300 : 5);
  }, 3_600_000);

  it('is right for a ring whose last point does not repeat its first, for an island touching the shore, and at exact vertex touches (property)', () => {
    const seen = { off: 0, cropped: 0, whole: 0 };
    fc.assert(
      fc.property(
        fc
          .oneof(unclosed, touchingIsland, unclosedTouching)
          .chain((outline) =>
            fc.tuple(
              fc.constant(outline),
              fc.oneof(footprintNear(outline), vertexFootprint(outline)),
            ),
          ),
        ([outline, footprint]) => {
          seen[shoreNear(outline, paddedBoxOf(footprint)).kind]++;
          expect(JSON.stringify(clipFootprintToBody(footprint, outline))).toBe(
            JSON.stringify(clipBefore(footprint, outline)),
          );
        },
      ),
      { numRuns: LONG ? 4000 : 300 },
    );
    expect(seen.cropped).toBeGreaterThan(LONG ? 1000 : 60);
  }, 3_600_000);

  it('agrees with the whole outline at every point of a box whose side or corner lands on a shore vertex (property)', () => {
    let checked = 0;
    fc.assert(
      fc.property(
        fc
          .oneof(anyOutline, unclosed, touchingIsland, unclosedTouching)
          .chain((outline) => fc.tuple(fc.constant(outline), vertexBox(outline))),
        fc.array(
          // Strictly inside the box: a point on the shore itself is on neither side.
          fc.tuple(
            fc.double({ min: 1e-6, max: 1 - 1e-6, noNaN: true }),
            fc.double({ min: 1e-6, max: 1 - 1e-6, noNaN: true }),
          ),
          {
            minLength: 40,
            maxLength: 40,
          },
        ),
        ([outline, box], samples) => {
          const near = shoreNear(outline, box);
          if (near.kind === 'whole') return;
          for (const [u, v] of samples) {
            const p: Position = [
              box.minX + u * (box.maxX - box.minX),
              box.minY + v * (box.maxY - box.minY),
            ];
            const truth = insideOutline(p, outline);
            expect(near.kind === 'off' ? false : insideOutline(p, near.outline)).toBe(truth);
            checked++;
          }
        },
      ),
      { numRuns: LONG ? 4000 : 300 },
    );
    expect(checked).toBeGreaterThan(LONG ? 100_000 : 8000);
  }, 3_600_000);

  it("walks the closing edge of a ring whose last point doesn't repeat its first", () => {
    const ring = ringAround(LNG, LAT, () => 0.01, 400).slice(0, -1);
    const lake: Polygon = { type: 'Polygon', coordinates: [ring] };
    const [ax, ay] = ring.at(-1) as [number, number];
    const [bx, by] = ring[0] as [number, number];
    const across = hazardFootprint({
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [(ax + bx) / 2, (ay + by) / 2] },
      radiusMeters: 60,
    });
    const clipped = clipFootprintToBody(across, lake);
    expect(clipped).not.toBeNull();
    expect(JSON.stringify(clipped)).toBe(JSON.stringify(clipBefore(across, lake)));
  });

  it('crops a ragged shore running along the footprint, and changes no clip by it (property)', () => {
    // In and out of the footprint's own box at every tooth, which no detour gets round.
    const m = 1 / 111_195;
    const at = (east: number, north: number): Position => [LNG + (east * m) / COS, LAT + north * m];
    const seen = { off: 0, cropped: 0, whole: 0 };
    fc.assert(
      fc.property(
        fc.record({
          gap: fc.integer({ min: 5, max: 40 }),
          tooth: fc.integer({ min: 1, max: 20 }),
          off: fc.integer({ min: 0, max: 60 }),
          buffer: fc.integer({ min: 5, max: 40 }),
          long: fc.integer({ min: 0, max: 900 }),
        }),
        ({ gap, tooth, off, buffer, long }) => {
          const shore = Array.from({ length: Math.ceil(4000 / gap) }, (_, i) =>
            at(tooth * Math.sin(i * 1.7), 4000 - i * gap),
          );
          const lake: Polygon = {
            type: 'Polygon',
            coordinates: [[...shore, at(3000, -100), at(3000, 4000), shore[0] as Position]],
          };
          const footprint = hazardFootprint(
            long === 0
              ? {
                  geometryKind: 'point_radius',
                  geometry: { type: 'Point', coordinates: at(off, 2000) },
                  radiusMeters: buffer,
                }
              : {
                  geometryKind: 'line',
                  geometry: {
                    type: 'LineString',
                    coordinates: [at(off, 2000 - long), at(off + 3, 2000), at(off, 2000 + long)],
                  },
                  bufferMeters: buffer,
                },
          );
          seen[shoreNear(lake, paddedBoxOf(footprint)).kind]++;
          expect(clipFootprintToBody(footprint, lake)).toEqual(clipBefore(footprint, lake));
        },
      ),
      { numRuns: LONG ? 5_000 : 60 },
    );
    expect(seen.whole).toBe(0);
    expect(seen.cropped).toBeGreaterThan(0);
  });

  it('crops a shore the footprint crosses, and leaves alone a footprint no shore reaches', () => {
    const lake: Polygon = {
      type: 'Polygon',
      coordinates: [ringAround(LNG, LAT, () => 0.01, 4000)],
    };
    const shore = lake.coordinates[0]?.[1000] as Position;
    const across = hazardFootprint({
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: shore },
      radiusMeters: 60,
    });
    const near = shoreNear(lake, paddedBoxOf(across));
    expect(near.kind).toBe('cropped');
    if (near.kind === 'cropped') expect(near.outline.coordinates.flat(1).length).toBeLessThan(100);
    expect(clipFootprintToBody(across, lake)).not.toBeNull();
    const middle = hazardFootprint({
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [LNG, LAT] },
      radiusMeters: 60,
    });
    const open = shoreNear(lake, paddedBoxOf(middle));
    expect(open.kind).toBe('cropped');
    if (open.kind === 'cropped') expect(open.outline.coordinates.flat(1)).toHaveLength(5);
    const ashore = hazardFootprint({
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [LNG + 0.05, LAT] },
      radiusMeters: 60,
    });
    expect(shoreNear(lake, paddedBoxOf(ashore))).toEqual({ kind: 'off' });
  });
});
