import fc from 'fast-check';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { describe, expect, it } from 'vitest';
import { segmentsIntersect } from './geometry';
import { COARSE_OUTLINE_TOLERANCE_M } from './mapTiles';
import { coarseOutline, coarseRing, outlinePositions, ringsCross } from './outlineLod';

type Geom = Polygon | MultiPolygon;

const rings = (g: Geom): Position[][] =>
  g.type === 'Polygon' ? g.coordinates : g.coordinates.flat();

/** Crossing edge pairs, by brute force — the oracle for the sweep. */
function crossings(rs: Position[][]): number {
  const edges: { a: [number, number]; b: [number, number]; r: number; i: number; last: number }[] =
    [];
  rs.forEach((ring, r) => {
    for (let i = 0; i + 1 < ring.length; i++) {
      edges.push({
        a: ring[i] as [number, number],
        b: ring[i + 1] as [number, number],
        r,
        i,
        last: ring.length - 2,
      });
    }
  });
  let n = 0;
  for (let p = 0; p < edges.length; p++) {
    for (let q = p + 1; q < edges.length; q++) {
      const e = edges[p] as (typeof edges)[number];
      const f = edges[q] as (typeof edges)[number];
      if (e.r === f.r && (Math.abs(e.i - f.i) <= 1 || Math.abs(e.i - f.i) === e.last)) continue;
      if (segmentsIntersect(e.a, e.b, f.a, f.b)) n++;
    }
  }
  return n;
}

/**
 * A wobbly lake: a star-shaped ring around a center (simple by construction when the radii are
 * positive), with islands inside it and the odd noisy point that can make the source itself cross.
 */
const lake = fc
  .record({
    lng: fc.double({ min: -75, max: -68, noNaN: true }),
    lat: fc.double({ min: 41, max: 47, noNaN: true }),
    size: fc.double({ min: 0.0002, max: 0.2, noNaN: true }),
    radii: fc.array(fc.double({ min: 0.2, max: 1, noNaN: true }), { minLength: 3, maxLength: 160 }),
    islands: fc.array(
      fc.record({
        dx: fc.double({ min: -0.4, max: 0.4, noNaN: true }),
        dy: fc.double({ min: -0.4, max: 0.4, noNaN: true }),
        r: fc.double({ min: 0.001, max: 0.12, noNaN: true }),
        n: fc.integer({ min: 3, max: 12 }),
      }),
      { maxLength: 6 },
    ),
    noise: fc.array(fc.nat(), { maxLength: 2 }),
    multi: fc.boolean(),
  })
  .map(({ lng, lat, size, radii, islands, noise, multi }): Geom => {
    const ring = (cx: number, cy: number, rs: number[], scale: number): Position[] => {
      const pts = rs.map((r, i) => {
        const t = (2 * Math.PI * i) / rs.length;
        return [cx + Math.cos(t) * r * scale, cy + Math.sin(t) * r * scale] as Position;
      });
      return [...pts, pts[0] as Position];
    };
    const outer = ring(lng, lat, radii, size);
    // A noisy vertex swapped with a far one makes the source cross itself (a bowtie), sometimes.
    for (const k of noise) {
      const i = k % (outer.length - 1);
      const j = (i + Math.floor(outer.length / 2)) % (outer.length - 1);
      const a = outer[i] as Position;
      outer[i] = outer[j] as Position;
      outer[j] = a;
      outer[outer.length - 1] = outer[0] as Position;
    }
    const holes = islands.map((s) =>
      ring(
        lng + s.dx * size,
        lat + s.dy * size,
        Array.from({ length: s.n }, () => 1),
        s.r * size,
      ),
    );
    const poly = [outer, ...holes];
    return multi
      ? {
          type: 'MultiPolygon',
          coordinates: [poly, [ring(lng + 3 * size, lat, [1, 1, 1, 1], size / 4)]],
        }
      : { type: 'Polygon', coordinates: poly };
  });

describe('coarseOutline', () => {
  it('never crosses itself more than the source, keeps every ring, and empties none', () => {
    fc.assert(
      fc.property(lake, fc.double({ min: 1, max: 2000, noNaN: true }), (geom, tol) => {
        const out = coarseOutline(geom, tol);
        const src = rings(geom);
        const got = rings(out);
        expect(crossings(got)).toBeLessThanOrEqual(crossings(src));
        expect(got).toHaveLength(src.length);
        got.forEach((r, i) => {
          const before = src[i] as Position[];
          expect(r.length).toBeGreaterThanOrEqual(Math.min(4, before.length));
          expect(r.length).toBeLessThanOrEqual(before.length);
          // Closed, as it came.
          expect(r[0]).toEqual(r[r.length - 1]);
        });
        expect(out.type).toBe(geom.type);
        expect(outlinePositions(out)).toBeLessThanOrEqual(outlinePositions(geom));
      }),
      { numRuns: 400 },
    );
  });

  it('agrees with a brute-force crossing count', () => {
    fc.assert(
      fc.property(lake, (geom) => {
        expect(ringsCross(rings(geom))).toBe(crossings(rings(geom)) > 0);
      }),
      { numRuns: 300 },
    );
  });

  it('simplifies a detailed shore and returns a crossing source whole', () => {
    const n = 400;
    const shore: Position[] = Array.from({ length: n }, (_, i) => {
      const t = (2 * Math.PI * i) / n;
      const r = 0.05 * (1 + 0.0005 * Math.sin(37 * t));
      return [-73 + Math.cos(t) * r, 44 + Math.sin(t) * r];
    });
    shore.push(shore[0] as Position);
    const geom: Polygon = { type: 'Polygon', coordinates: [shore] };
    const out = coarseOutline(geom, COARSE_OUTLINE_TOLERANCE_M);
    expect(outlinePositions(out)).toBeLessThan(n / 2);

    const bowtie: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [1, 1],
          [1, 0],
          [0, 1],
          [0, 0],
        ],
      ],
    };
    expect(ringsCross(rings(coarseOutline(bowtie, 1e9)))).toBe(false);
    expect(ringsCross(rings(bowtie))).toBe(true);
  });
});

describe('coarseRing', () => {
  it('keeps three corners of a ring smaller than the tolerance', () => {
    const ring: Position[] = [
      [0, 0],
      [0.00001, 0],
      [0.00001, 0.00001],
      [0.000005, 0.000012],
      [0, 0.00001],
      [0, 0],
    ];
    const out = coarseRing(ring, 1000);
    expect(out).toHaveLength(4);
    expect(out[0]).toEqual(out[3]);
    expect(new Set(out.slice(0, 3).map((p) => p.join())).size).toBe(3);
    expect(coarseRing(ring.slice(0, 3).concat([ring[0] as Position]), 1000)).toHaveLength(4);
  });

  it('keeps corners that enclose something when the sampling crowds one straight bank', () => {
    // A pond narrower than the tolerance: its straight south bank sampled densely, its north shore
    // by two points — three corners picked by position alone all land on the bank.
    const bank = Array.from({ length: 10 }, (_, i): Position => [i * 0.00002, 0]);
    const ring: Position[] = [...bank, [0.00018, 0.00008], [0, 0.00008], [0, 0]];
    const out = coarseRing(ring, 25);
    expect(out).toHaveLength(4);
    const [a, b, c] = out as [[number, number], [number, number], [number, number]];
    const twiceArea = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    expect(twiceArea).toBeGreaterThan(0);
  });

  it('keeps a ring with no area anywhere as it is', () => {
    const line: Position[] = [
      [0, 0],
      [0.00001, 0],
      [0.00002, 0],
      [0.00003, 0],
      [0, 0],
    ];
    expect(coarseRing(line, 25)).toEqual(line);
  });
});
