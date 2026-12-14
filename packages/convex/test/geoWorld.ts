/**
 * **A dev-shaped world for the neighbor index's proofs** (`geoNeighborWorld.test.ts`, and the marks
 * property in `bodyGeoMarks.test.ts`): bodies placed as the real corpus places them, scored as the
 * real scorer scores them, and indexed by the real writers — and the brute-force answer every listed
 * body's neighbor search must store, computed with no index at all.
 *
 * **Why a world of its own.** The equality property (stored = a fresh recompute) passed while 83% of
 * dev's searches were capped and real neighbors were dropped: the stored answer and the recompute
 * dropped them the same way, and the world never reached the coarse rungs where prominent lakes pile
 * up on the map's index. This world does: prominent lakes spread over one z6 cell, a mid-prominence
 * lake with a low-prominence pond on its shore under them (Webster Lake and Giles Pond), a long lake
 * with more ponds on its shore than a search tests, pond clusters, and a background drawn from the
 * corpus's own size and shape histograms, a quarter of it active.
 *
 * **The histograms** are the ETL corpus's bodies whose box centers lie in the z6 cell
 * −73.125…−67.5, 39.375…45 (10,492 of its 21,665): boxes only, no names and no outlines.
 */

import {
  type BBox,
  bboxIntersects,
  minVisibleZoomFor,
  NEIGHBOR_TESTED,
  rankNeighbors,
  displayScore as scoreOf,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../convex/_generated/dataModel';
import type { MutationCtx } from '../convex/_generated/server';
import { paddedBox, touches } from '../convex/lib/bodyGeo';
import type { ShapeSource } from '../convex/lib/bodyShapes';
import { syncWaterBodyCells } from '../convex/lib/cellIndex';
import { isListed } from '../convex/lib/listing';

/** Meters in a degree of latitude, and of longitude at the world's latitude (44° N). */
export const LAT_M = 111_195;
export const LNG_M = LAT_M * Math.cos((44 * Math.PI) / 180);

/** The z6 cell the world sits in, as dev's crowded one does (MA, NH, VT, southern Maine). */
export const Z6_CELL: BBox = { minLng: -73.125, maxLng: -67.5, minLat: 39.375, maxLat: 45 };

/** log10 of a body's box area in m², at half steps, and how many corpus bodies in the cell have it. */
export const LOG_AREA_HISTOGRAM: readonly (readonly [number, number])[] = [
  [3.5, 4],
  [4, 457],
  [4.5, 2005],
  [5, 3930],
  [5.5, 2230],
  [6, 1114],
  [6.5, 478],
  [7, 194],
  [7.5, 48],
  [8, 24],
  [8.5, 6],
  [9, 2],
];
/** log2 of a box's width over its height (in meters), rounded, and how many corpus bodies have it. */
export const LOG2_ASPECT_HISTOGRAM: readonly (readonly [number, number])[] = [
  [-4, 1],
  [-3, 17],
  [-2, 411],
  [-1, 3136],
  [0, 5285],
  [1, 1541],
  [2, 99],
  [3, 2],
];
/** The share of dev's listed bodies that are active (the rest dormant, filed at their size rung). */
export const ACTIVE_SHARE = 0.25;

/** One body of a world, before it is written. */
export interface WorldBody {
  name: string;
  polygon: Polygon;
  bbox: BBox;
  /** Its display score (what the scorer gives its area, plus anything a test adds). */
  score: number;
  active: boolean;
}

/** A small seeded generator (mulberry32): the same world for the same seed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function drawFrom(hist: readonly (readonly [number, number])[], r: () => number): number {
  const total = hist.reduce((n, [, c]) => n + c, 0);
  let at = r() * total;
  for (const [v, c] of hist) {
    at -= c;
    if (at < 0) return v;
  }
  return (hist.at(-1) as readonly [number, number])[0];
}

/** An ellipse of `n` points, radii in degrees. */
export function ellipse(cx: number, cy: number, rx: number, ry: number, n = 24): Polygon {
  const ring: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    ring.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  ring.push(ring[0] as number[]);
  return { type: 'Polygon', coordinates: [ring] };
}

/** A rectangle's outline. */
export function rectangle(b: BBox): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [b.minLng, b.minLat],
        [b.maxLng, b.minLat],
        [b.maxLng, b.maxLat],
        [b.minLng, b.maxLat],
        [b.minLng, b.minLat],
      ],
    ],
  };
}

/** The box of an outline's points (every ring), as the import stores it. */
export function boxOfPolygon(p: Polygon): BBox {
  const pts = p.coordinates.flat();
  const xs = pts.map((q) => q[0] as number);
  const ys = pts.map((q) => q[1] as number);
  return {
    minLng: Math.min(...xs),
    maxLng: Math.max(...xs),
    minLat: Math.min(...ys),
    maxLat: Math.max(...ys),
  };
}

/** An ellipse body `wM` × `hM` meters across, centered at (`cx`, `cy`). */
function ellipseBody(
  name: string,
  cx: number,
  cy: number,
  wM: number,
  hM: number,
  active: boolean,
  score?: number,
): WorldBody {
  const polygon = ellipse(cx, cy, wM / 2 / LNG_M, hM / 2 / LAT_M);
  const area = (Math.PI * wM * hM) / 4;
  return {
    name,
    polygon,
    bbox: boxOfPolygon(polygon),
    score: score ?? scoreOf({ surfaceAreaSqM: area }),
    active,
  };
}

/** A rectangle body (a long lake's straight shore). */
function rectBody(name: string, b: BBox, active: boolean, score?: number): WorldBody {
  const polygon = rectangle(b);
  const area = (b.maxLng - b.minLng) * LNG_M * (b.maxLat - b.minLat) * LAT_M;
  return { name, polygon, bbox: b, score: score ?? scoreOf({ surfaceAreaSqM: area }), active };
}

/** What a world holds by role, as indexes into its bodies. */
export interface WorldRoles {
  /** Prominent lakes spread over the z6 cell, active at the widest rungs. */
  far: number[];
  /** Webster Lake: mid-prominence, under the crowded cell. */
  hub: number;
  /** Giles Pond: low-prominence, on the hub's north shore (about 22 m off). */
  pond: number;
  /** A long lake with more ponds within reach of its shore than a search tests. */
  longLake: number;
  shorePonds: number[];
  /**
   * A round lake with ponds on its shore (fewer than T) and ponds in its box's corners, inside its box
   * but hundreds of meters from its water: the prune's case. Its survivors are its shore ponds alone.
   */
  roundLake: number;
  roundShore: number[];
  roundCorners: number[];
  /** Pond clusters, each in one z14 cell. */
  clusters: number[][];
  /** Drawn from the corpus's histograms. */
  background: number[];
}

/** How big a world to make. */
export interface WorldScale {
  far: number;
  shorePonds: number;
  /** Ponds on the round lake's shore (none: no round lake), and ponds in its box's corners. */
  roundShore: number;
  roundCorners: number;
  clusters: readonly number[];
  background: number;
}

/** The unit-test scale: a few hundred bodies. */
export const UNIT_SCALE: WorldScale = {
  far: 18,
  shorePonds: NEIGHBOR_TESTED + 8,
  roundShore: NEIGHBOR_TESTED - 2,
  roundCorners: 10,
  clusters: [24, 40],
  background: 150,
};

/** The property's scale: the crowded coarse cell and the Webster pair, little else. */
export const PROPERTY_SCALE: WorldScale = {
  far: 16,
  shorePonds: 0,
  roundShore: 0,
  roundCorners: 0,
  clusters: [8],
  background: 6,
};

/**
 * **A dev-shaped world** (see the module comment): `scale` says how many of each part, `seed` where
 * the random parts fall. Every body is listed; `active` says its standing.
 */
export function devShapedWorld(
  seed = 1,
  scale: WorldScale = UNIT_SCALE,
): { bodies: WorldBody[]; roles: WorldRoles } {
  const r = rng(seed);
  const bodies: WorldBody[] = [];
  const add = (b: WorldBody) => bodies.push(b) - 1;
  // Prominent lakes, a few degrees apart over the z6 cell: active, scored past the widest rung.
  const far: number[] = [];
  for (let k = 0; k < scale.far; k++) {
    far.push(
      add(
        ellipseBody(
          `Far ${k}`,
          -72.9 + (k % 9) * 0.55,
          40 + Math.floor(k / 9) * 2.1 + (k % 3) * 0.5,
          1_600,
          1_800,
          true,
          1 + k / 100,
        ),
      ),
    );
  }
  // Webster Lake (mid-prominence, z9) and Giles Pond on its north shore (z14, low prominence).
  const hub = add(ellipseBody('Hub', -72, 44.1, 2 * 0.01 * LNG_M, 2 * 0.008 * LAT_M, true, 0.6));
  const pondBody = ellipseBody('Pond', -72, 44.1086, 2 * 0.0005 * LNG_M, 2 * 0.0004 * LAT_M, true);
  const pond = add({ ...pondBody, score: 0.05 });
  // The long lake, its north shore straight, ponds 5–25 m off it and 40 m apart.
  const shoreLat = 43.9;
  const west = -71.7;
  const n = scale.shorePonds;
  const longLake =
    n === 0
      ? -1
      : add(
          rectBody(
            'Long Lake',
            {
              minLng: west - 0.001,
              maxLng: west + n * 0.0005 + 0.001,
              minLat: shoreLat - 0.006,
              maxLat: shoreLat,
            },
            true,
          ),
        );
  const shorePonds: number[] = [];
  for (let k = 0; k < n; k++) {
    const gap = 5 + r() * 20;
    const minLat = shoreLat + gap / LAT_M;
    const minLng = west + k * 0.0005;
    shorePonds.push(
      add(
        rectBody(
          `Shore ${k}`,
          { minLng, maxLng: minLng + 0.0002, minLat, maxLat: minLat + 0.00015 },
          r() < ACTIVE_SHARE,
        ),
      ),
    );
  }
  // The round lake (2 km by 1.6 km), away from the rest: ponds 5–20 m off its shore, all around it,
  // and ponds toward its box's corners, 60 m apart — inside its box, 170–400 m from its water.
  const rcx = -71.3;
  const rcy = 44.4;
  const rx = 1_000 / LNG_M;
  const ry = 800 / LAT_M;
  const roundLake =
    scale.roundShore === 0 ? -1 : add(ellipseBody('Round Lake', rcx, rcy, 2_000, 1_600, true));
  const roundShore: number[] = [];
  for (let k = 0; k < scale.roundShore; k++) {
    const a = (2 * Math.PI * k) / scale.roundShore;
    const gap = 5 + r() * 15;
    // Along the outward ray: past the shore by the gap and the pond's own half-width (10 m).
    const sx = rcx + Math.cos(a) * (rx + (gap + 10) / LNG_M);
    const sy = rcy + Math.sin(a) * (ry + (gap + 10) / LAT_M);
    roundShore.push(add(ellipseBody(`Round shore ${k}`, sx, sy, 20, 20, r() < ACTIVE_SHARE)));
  }
  const roundCorners: number[] = [];
  for (let k = 0; k < scale.roundCorners; k++) {
    const qx = k % 2 === 0 ? 1 : -1;
    const qy = k % 4 < 2 ? 1 : -1;
    const f = 0.84 + (k >> 2) * 0.06;
    roundCorners.push(
      add(
        ellipseBody(`Round corner ${k}`, rcx + qx * rx * f, rcy + qy * ry * f, 20, 20, r() < 0.5),
      ),
    );
  }
  // Pond clusters, each inside one z14 cell (about 1.8 km by 2.4 km here).
  const clusters: number[][] = [];
  for (const [c, size] of scale.clusters.entries()) {
    const x0 = -71.98 + c * 0.05;
    const y0 = 44.2;
    const ids: number[] = [];
    for (let k = 0; k < size; k++) {
      const w = 20 + r() * 120;
      const h = w * (0.6 + r() * 0.8);
      ids.push(
        add(
          ellipseBody(
            `Cluster ${c}.${k}`,
            x0 + r() * 0.018,
            y0 + r() * 0.018,
            w,
            h,
            r() < ACTIVE_SHARE,
          ),
        ),
      );
    }
    clusters.push(ids);
  }
  // The background: sizes and shapes from the corpus's histograms, over a quarter degree.
  const background: number[] = [];
  for (let k = 0; k < scale.background; k++) {
    const logArea = drawFrom(LOG_AREA_HISTOGRAM, r) + (r() - 0.5) * 0.5;
    const aspect = 2 ** (drawFrom(LOG2_ASPECT_HISTOGRAM, r) + (r() - 0.5));
    // An ellipse's area is π/4 of its box's.
    const boxArea = Math.min(10 ** logArea, 4e7);
    const h = Math.sqrt(boxArea / aspect);
    const w = boxArea / h;
    background.push(
      add(
        ellipseBody(
          `Background ${k}`,
          -71.9 + r() * 0.3,
          43.95 + r() * 0.2,
          w,
          h,
          r() < ACTIVE_SHARE,
        ),
      ),
    );
  }
  return {
    bodies,
    roles: {
      far,
      hub,
      pond,
      longLake,
      shorePonds,
      roundLake,
      roundShore,
      roundCorners,
      clusters,
      background,
    },
  };
}

/** A world body's fields as the import and the scorer leave them. */
export function bodyFields(b: WorldBody, now: number) {
  const zoom = minVisibleZoomFor(b.score, b.active);
  return {
    name: b.name,
    searchText: b.name,
    type: 'lakePond' as const,
    source: 'osm' as const,
    polygon: b.polygon,
    bbox: b.bbox,
    centroid: {
      lat: (b.bbox.minLat + b.bbox.maxLat) / 2,
      lng: (b.bbox.minLng + b.bbox.maxLng) / 2,
    },
    states: ['VT'],
    dedupStatus: 'clean' as const,
    createdAt: now,
    displayScore: b.score,
    minVisibleZoom: zoom,
    ...(b.active ? {} : { dormant: { since: now, reason: 'inactive' as const } }),
  };
}

/**
 * Write `bodies` as the import leaves them — the body, then the cell writer (map cells, shape, map and
 * outline rows, the geo index) — `chunk` to a transaction.
 */
export async function writeWorld(
  run: <R>(fn: (ctx: MutationCtx) => Promise<R>) => Promise<R>,
  bodies: readonly WorldBody[],
  now: number,
  chunk = 40,
): Promise<Id<'waterBodies'>[]> {
  const ids: Id<'waterBodies'>[] = [];
  for (let i = 0; i < bodies.length; i += chunk) {
    ids.push(
      ...(await run(async (ctx) => {
        const out: Id<'waterBodies'>[] = [];
        for (const b of bodies.slice(i, i + chunk)) {
          const fields = bodyFields(b, now);
          const id = await ctx.db.insert('waterBodies', fields);
          await syncWaterBodyCells(ctx, id, {
            bbox: fields.bbox,
            minVisibleZoom: fields.minVisibleZoom,
            listed: true,
            shape: (await ctx.db.get(id)) as ShapeSource,
          });
          out.push(id);
        }
        return out;
      })),
    );
  }
  return ids;
}

/** A listed body as the oracle reads it: its id, box and outline. */
export interface OracleBody {
  id: string;
  bbox: BBox;
  polygon: Polygon | MultiPolygon;
}

/** The listed bodies of a world as they now stand, for the oracle. */
export function oracleBodies(bodies: readonly (Doc<'waterBodies'> | null)[]): OracleBody[] {
  return bodies
    .filter((b): b is Doc<'waterBodies'> => b !== null && isListed(b))
    .map((b) => ({ id: b._id, bbox: b.bbox, polygon: b.polygon as unknown as Polygon }));
}

/** What a body's neighbor search must store, from no index at all. */
export interface BruteAnswer {
  /** The neighbors, in the order the search stores them (nearest first, ties by id). */
  neighbors: string[];
  capped: boolean;
  /** Candidates (box meets the padded box) and survivors of the prune. */
  candidates: number;
  survivors: number;
  /** Every listed body that touches it, tested or not. */
  touching: string[];
}

/**
 * **The brute-force answer** for every listed body: its candidates are every other listed body whose
 * box meets its padded box (a body whose box doesn't is farther than the touching test's 30 m — the
 * pad covers 30 m below 48.2° N, and the world lies at 39–45°), ranked by core's `rankNeighbors` with
 * `tested` (T), each tested one kept when `touches` says so; and every candidate that touches it,
 * tested or not, for the completeness half. Every body small enough to test whole.
 */
export function bruteForce(
  bodies: readonly OracleBody[],
  tested: number = NEIGHBOR_TESTED,
): Map<string, BruteAnswer> {
  const out = new Map<string, BruteAnswer>();
  const byId = new Map(bodies.map((b) => [b.id, b]));
  for (const b of bodies) {
    const padded = paddedBox(b.bbox);
    const near = bodies.filter((c) => c.id !== b.id && bboxIntersects(c.bbox, padded));
    const rank = rankNeighbors(near, b.id, padded, b.polygon, tested);
    const touchesB = (c: OracleBody) => touches(b.polygon as never, c.polygon as never, true);
    out.set(b.id, {
      neighbors: rank.tested.filter((c) => touchesB(byId.get(c.id) as OracleBody)).map((c) => c.id),
      capped: rank.capped,
      candidates: rank.candidates,
      survivors: rank.survivors,
      touching: near.filter(touchesB).map((c) => c.id),
    });
  }
  return out;
}

/** The share of bodies a search over `answers` stores capped at each T (survivors past it). */
export function cappedShareAt(
  answers: ReadonlyMap<string, BruteAnswer>,
  ts: readonly number[],
): Record<number, number> {
  const all = [...answers.values()];
  return Object.fromEntries(
    ts.map((t) => [
      t,
      all.length === 0 ? 0 : all.filter((a) => a.survivors > t).length / all.length,
    ]),
  );
}

/** `n` round ponds of 20 to 60 m, scattered over `area` by a seeded draw. */
export function pondsOver(area: BBox, n: number, seed: number): WorldBody[] {
  const draw = rng(seed);
  return Array.from({ length: n }, (_, k) => {
    const d = 20 + draw() * 40;
    const polygon = ellipse(
      area.minLng + draw() * (area.maxLng - area.minLng),
      area.minLat + draw() * (area.maxLat - area.minLat),
      d / 2 / LNG_M,
      d / 2 / LAT_M,
      8,
    );
    return { name: `P${k}`, polygon, bbox: boxOfPolygon(polygon), score: draw(), active: false };
  });
}
