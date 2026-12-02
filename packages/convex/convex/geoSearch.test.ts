/**
 * **The neighbor search over its own index** (the geo index, behind its gate): the candidate read pages
 * and never truncates, the prune never drops a body the touching test could find, the survivors are
 * tested nearest first with ties by id, `capped` means more than T came within reach, and nothing
 * about a body's score, standing or zoom moves an answer. With the gate closed, today's answers.
 */

import {
  type BBox,
  destinationPoint,
  type LatLng,
  NEIGHBOR_TESTED,
  polygonBBox,
  rectNearOutline,
  TOUCH_METERS,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon, Position } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { ActionCtx } from './_generated/server';
import { GEO_COLUMN_ROWS, readGeoCandidates } from './bodyGeo';
import { markGeoStale, paddedBox, touches } from './lib/bodyGeo';
import type { ShapeSource } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import { MARKS_RULE, MARKS_RULE_GEO, neighborPad } from './lib/geoMarks';
import schema from './schema';
import { bodyShapesCoveringBox } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** Meters of latitude in a degree. */
const LAT_M = 111_195;

function ellipse(cx: number, cy: number, rx: number, ry: number, n = 24): Polygon {
  const ring: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    ring.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  ring.push(ring[0] as number[]);
  return { type: 'Polygon', coordinates: [ring] };
}
function rectangle(b: BBox): Polygon {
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

type Spec = { name: string; polygon: Polygon; zoom?: number; score?: number };

/** Bodies as the corpus holds them: cells, shape, map and outline rows by the writers. */
async function seed(t: T, specs: readonly Spec[]): Promise<Id<'waterBodies'>[]> {
  return t.run(async (ctx) => {
    const ids: Id<'waterBodies'>[] = [];
    for (const s of specs) {
      const bbox = polygonBBox(s.polygon);
      const id = await ctx.db.insert('waterBodies', {
        name: s.name,
        searchText: s.name,
        type: 'lakePond',
        source: 'osm',
        polygon: s.polygon,
        bbox,
        centroid: { lat: (bbox.minLat + bbox.maxLat) / 2, lng: (bbox.minLng + bbox.maxLng) / 2 },
        states: ['VT'],
        dedupStatus: 'clean',
        createdAt: NOW,
        minVisibleZoom: s.zoom ?? 12,
        displayScore: s.score ?? 1,
      });
      await syncWaterBodyCells(ctx, id, {
        bbox,
        minVisibleZoom: s.zoom ?? 12,
        listed: true,
        shape: (await ctx.db.get(id)) as ShapeSource,
      });
      ids.push(id);
    }
    return ids;
  });
}

const openGate = (t: T, ready = true) => t.mutation(internal.geoIndex.setGeoIndexReady, { ready });
/** The harness as an action's `runQuery`, for the read the action chains. */
const runnerOf = (t: T) => ({ runQuery: t.query.bind(t) as unknown as ActionCtx['runQuery'] });

/** Recompute every stale body, run after run, until none is due. */
async function computeAll(t: T): Promise<void> {
  for (let k = 0; k < 20; k++) {
    const run = await t.action(internal.bodyGeo.computeDue, {});
    expect(run.failed).toBe(0);
    if (run.done) return;
  }
  throw new Error('still due after twenty runs');
}
async function recomputeAll(t: T, ids: readonly Id<'waterBodies'>[]): Promise<void> {
  await t.run((ctx) => markGeoStale(ctx, [...ids]));
  await computeAll(t);
}
const factsOf = (t: T, id: Id<'waterBodies'>) =>
  t.run((ctx) =>
    ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', id))
      .first(),
  );
const answerOf = async (t: T, id: Id<'waterBodies'>) => {
  const row = (await factsOf(t, id)) as Doc<'bodyGeoFacts'>;
  return { neighbors: row.neighbors, neighborsCapped: row.neighborsCapped, marksV: row.marksV };
};
const neighborIds = async (t: T, id: Id<'waterBodies'>) =>
  ((await factsOf(t, id))?.neighbors ?? []).map((n) => n.waterBodyId as string);

// ── Webster Lake and Giles Pond ─────────────────────────────────────────────────────────────

/**
 * A mid-prominence lake and a small pond touching its north shore, under one z6 cell
 * (−73.125…−67.5, 39.375…45) crowded with sixteen prominent lakes far away — filed there by their
 * zoom on the map's index, so a pond's search over it reads sixteen rows first and stops at fourteen.
 */
async function webster(t: T) {
  const far = Array.from({ length: 16 }, (_, k) => ({
    name: `Far ${k}`,
    polygon: ellipse(-72.9 + k * 0.3, 40 + (k % 4) * 0.5, 0.01, 0.008),
    zoom: 6,
    score: 900 - k,
  }));
  const ids = await seed(t, [
    ...far,
    { name: 'Hub Lake', polygon: ellipse(-72, 44.1, 0.01, 0.008), zoom: 6, score: 50 },
    { name: 'Pond', polygon: ellipse(-72, 44.1086, 0.0005, 0.0004), zoom: 14, score: 1 },
  ]);
  return { ids, hub: ids[16] as Id<'waterBodies'>, pond: ids[17] as Id<'waterBodies'> };
}

describe('the geo search finds what the map’s cells dropped', () => {
  test('the pond beside the lake: capped and missed over the cells, found and uncapped over the geo index; the gate closed again gives the old answer byte for byte', async () => {
    const t = harness();
    const { ids, hub, pond } = await webster(t);
    await computeAll(t);
    const closed = await answerOf(t, pond);
    expect(closed.neighborsCapped).toBe(true);
    expect(closed.neighbors?.map((n) => n.waterBodyId)).not.toContain(hub);
    expect(closed.marksV).toBe(MARKS_RULE);

    await openGate(t);
    await recomputeAll(t, ids);
    const open = await answerOf(t, pond);
    expect(open.neighborsCapped).toBe(false);
    expect(open.neighbors?.map((n) => n.waterBodyId)).toEqual([hub]);
    expect(open.marksV).toBe(MARKS_RULE_GEO);
    expect(await neighborIds(t, hub)).toEqual([pond]);
    expect((await answerOf(t, hub)).neighborsCapped).toBe(false);

    await openGate(t, false);
    await recomputeAll(t, ids);
    for (const id of ids) {
      const again = await answerOf(t, id);
      if (id === pond) expect(JSON.stringify(again)).toBe(JSON.stringify(closed));
      expect(again.marksV).toBe(MARKS_RULE);
    }
  });

  test('an answer computed under the rule the gate no longer names is kept stale, either way', async () => {
    const t = harness();
    const { pond } = await webster(t);
    await computeAll(t);
    await openGate(t);
    const body = await t.run((ctx) => ctx.db.get(pond));
    const { outlineStamp } = await import('./lib/bodyGeo');
    const base = {
      waterBodyId: pond,
      stamp: outlineStamp(body as Doc<'waterBodies'>),
      staleAt: null,
      neighbors: [],
      neighborsCapped: false,
      towns: [],
      counties: [],
      states: [],
      areasAt: 0,
    };
    // Over the cells, landing after the switch: kept stale.
    await t.mutation(internal.bodyGeo.store, base);
    expect((await factsOf(t, pond))?.staleAt).toBeGreaterThanOrEqual(NOW);
    let staleAt = (await factsOf(t, pond))?.staleAt ?? null;
    await t.mutation(internal.bodyGeo.store, { ...base, staleAt, marksV: MARKS_RULE_GEO });
    expect((await factsOf(t, pond))?.staleAt).toBeUndefined();
    // Over the geo index, landing after the gate was closed again: kept stale too; the cells' answer
    // then stores current.
    await openGate(t, false);
    await t.mutation(internal.bodyGeo.store, { ...base, marksV: MARKS_RULE_GEO });
    expect((await factsOf(t, pond))?.staleAt).toBeGreaterThanOrEqual(NOW);
    staleAt = (await factsOf(t, pond))?.staleAt ?? null;
    await t.mutation(internal.bodyGeo.store, { ...base, staleAt });
    expect((await factsOf(t, pond))?.staleAt).toBeUndefined();
  });

  test('a score, boost, standing or zoom change leaves every geo answer as it was', async () => {
    const t = harness();
    const { ids } = await crowd(t, { gaps: (k) => 29 - k * 0.8 });
    const { ids: w } = await webster(t);
    const all = [...ids, ...w];
    await openGate(t);
    await computeAll(t);
    const before = await Promise.all(all.map((id) => answerOf(t, id)));
    // Every body's score turned over, its zoom moved across the ladder, its shape row's prominence
    // with it (the cell writer rewrites the shape row): the map's index moves, the geo index doesn't.
    await t.run(async (ctx) => {
      for (const [k, id] of all.entries()) {
        const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
        const zoom = 6 + ((k * 5) % 9);
        await ctx.db.patch(id, {
          displayScore: 1_000 - (body.displayScore ?? 0),
          minVisibleZoom: zoom,
        });
        await syncWaterBodyCells(ctx, id, {
          bbox: body.bbox,
          minVisibleZoom: zoom,
          listed: true,
          shape: (await ctx.db.get(id)) as ShapeSource,
        });
      }
    });
    await recomputeAll(t, all);
    expect(await Promise.all(all.map((id) => answerOf(t, id)))).toEqual(before);
  });
});

// ── The tested set: nearest first, ties by id, capped past T ────────────────────────────────

const LAKE_LAT = 44.2;

/**
 * A long lake and `n` square ponds along its north shore, pond `k` `gaps(k)` meters off it and scored
 * `score(k)` — a lake with more bodies within 30 m than one search tests, when `n` passes T.
 */
async function crowd(
  t: T,
  {
    n = NEIGHBOR_TESTED + 1,
    gaps,
    score = (k: number) => 500 - k,
  }: { n?: number; gaps: (k: number) => number; score?: (k: number) => number },
) {
  const west = -72.3;
  const lake = {
    minLng: west - 0.001,
    maxLng: west + n * 0.0005 + 0.001,
    minLat: LAKE_LAT - 0.005,
    maxLat: LAKE_LAT,
  };
  const ponds = Array.from({ length: n }, (_, k) => {
    const minLat = LAKE_LAT + gaps(k) / LAT_M;
    const minLng = west + k * 0.0005;
    return {
      name: `Pond ${k}`,
      polygon: rectangle({ minLng, maxLng: minLng + 0.0002, minLat, maxLat: minLat + 0.0002 }),
      score: score(k),
      zoom: 13,
    };
  });
  const ids = await seed(t, [
    { name: 'Long Lake', polygon: rectangle(lake), zoom: 8, score: 100 },
    ...ponds,
  ]);
  return { lake: ids[0] as Id<'waterBodies'>, ponds: ids.slice(1), ids };
}

describe('the tested set', () => {
  test('nearest first: the farthest of T + 1 touching ponds is the one left untested, however it scores', async () => {
    const t = harness();
    // Pond 0 is the farthest (29 m) and the most prominent: a search ranked by score tests it.
    const { lake, ponds } = await crowd(t, {
      gaps: (k) => 29 - k * 0.8,
      score: (k) => (k === 0 ? 10_000 : k),
    });
    await openGate(t);
    await computeAll(t);
    const got = await answerOf(t, lake);
    expect(got.neighborsCapped).toBe(true);
    expect(got.neighbors?.map((n) => n.waterBodyId).sort()).toEqual(
      ponds.slice(1).map(String).sort(),
    );
  });

  test('ties by id: T + 1 ponds at one distance, the one with the last id left untested', async () => {
    const t = harness();
    const { lake, ponds } = await crowd(t, { gaps: () => 5 });
    await openGate(t);
    await computeAll(t);
    const got = await answerOf(t, lake);
    expect(got.neighborsCapped).toBe(true);
    const sorted = ponds.map(String).sort();
    expect(got.neighbors?.map((n) => n.waterBodyId).sort()).toEqual(
      sorted.slice(0, NEIGHBOR_TESTED),
    );
  });

  test('capped exactly past T: T survivors uncapped and every one tested', async () => {
    const t = harness();
    const { lake, ponds } = await crowd(t, { n: NEIGHBOR_TESTED, gaps: () => 5 });
    await openGate(t);
    await computeAll(t);
    const got = await answerOf(t, lake);
    expect(got.neighborsCapped).toBe(false);
    expect(got.neighbors?.map((n) => n.waterBodyId).sort()).toEqual(ponds.map(String).sort());
  });

  test('survivors count, not candidates: bodies whose box meets the padded box but stand past 30 m cap nothing', async () => {
    const t = harness();
    // T ponds within reach, and more whose boxes meet the lake's padded box but stand 35 m off.
    const { lake, ponds } = await crowd(t, {
      n: NEIGHBOR_TESTED + 6,
      gaps: (k) => (k < NEIGHBOR_TESTED ? 10 : 35),
    });
    await openGate(t);
    await computeAll(t);
    const got = await answerOf(t, lake);
    expect(got.neighborsCapped).toBe(false);
    expect(got.neighbors).toHaveLength(NEIGHBOR_TESTED);
    expect(got.neighbors?.map((n) => n.waterBodyId)).not.toContain(ponds[NEIGHBOR_TESTED]);
  });
});

// ── The candidate read: paged, never truncated ──────────────────────────────────────────────

describe('the geo candidate read', () => {
  test('a column holding more rows than one read is paged across calls, and the search still finds its neighbor', async () => {
    const t = harness();
    const { hub, pond } = await webster(t);
    // More bodies than one column read takes, all in the pond's z16 column and its rows, none near it:
    // geo rows inserted straight into the pond's own cell (their boxes lie far off, so none survives).
    const pondCell = (
      await t.run((ctx) =>
        ctx.db
          .query('waterBodyGeoCells')
          .withIndex('by_body', (q) => q.eq('waterBodyId', pond))
          .collect(),
      )
    )[0] as Doc<'waterBodyGeoCells'>;
    const extra = GEO_COLUMN_ROWS + 40;
    await t.run(async (ctx) => {
      for (let k = 0; k < extra; k++) {
        const id = await ctx.db.insert('waterBodies', {
          name: `Ghost ${k}`,
          searchText: `Ghost ${k}`,
          type: 'lakePond',
          source: 'osm',
          polygon: rectangle({ minLng: 10, maxLng: 10.001, minLat: 10, maxLat: 10.001 }),
          bbox: { minLng: 10, maxLng: 10.001, minLat: 10, maxLat: 10.001 },
          centroid: { lat: 10, lng: 10 },
          states: ['VT'],
          dedupStatus: 'clean',
          createdAt: NOW,
          minVisibleZoom: 14,
        });
        await ctx.db.insert('waterBodyGeoCells', {
          waterBodyId: id,
          z: pondCell.z,
          x: pondCell.x,
          y: pondCell.y,
          bbox: { minLng: 10, maxLng: 10.001, minLat: 10, maxLat: 10.001 },
        });
      }
    });
    const pondBox = (await t.run((ctx) => ctx.db.get(pond)))?.bbox as BBox;
    const runner = runnerOf(t);
    const read = await readGeoCandidates(runner, paddedBox(pondBox));
    expect(read.found.size).toBe(extra + 2);
    expect(read.found.has(hub)).toBe(true);
    expect(read.calls).toBeGreaterThanOrEqual(3);
    await openGate(t);
    await recomputeAll(t, [pond]);
    expect(await neighborIds(t, pond)).toEqual([hub]);
    expect((await answerOf(t, pond)).neighborsCapped).toBe(false);
  });

  test('chained at any column take, the read finds exactly every listed body whose box meets the box', async () => {
    const t = harness();
    const { ids } = await crowd(t, { n: 12, gaps: (k) => k * 7 });
    const { ids: w } = await webster(t);
    const runner = runnerOf(t);
    const bodies = await t.run(async (ctx) =>
      Promise.all([...ids, ...w].map(async (id) => ctx.db.get(id) as Promise<Doc<'waterBodies'>>)),
    );
    for (const box of [
      paddedBox(bodies[0]?.bbox as BBox),
      { minLng: -72.31, maxLng: -72.29, minLat: 44.19, maxLat: 44.21 },
      { minLng: -73, maxLng: -71.9, minLat: 39.5, maxLat: 44.2 },
    ]) {
      const want = bodies
        .filter(
          (b) =>
            b.bbox.minLng <= box.maxLng &&
            b.bbox.maxLng >= box.minLng &&
            b.bbox.minLat <= box.maxLat &&
            b.bbox.maxLat >= box.minLat,
        )
        .map((b) => b._id as string)
        .sort();
      for (const columnRows of [1, 2, 5, undefined]) {
        const read = await readGeoCandidates(runner, box, { columnRows });
        const meet = [...read.found.values()]
          .filter(
            (f) =>
              f.bbox.minLng <= box.maxLng &&
              f.bbox.maxLng >= box.minLng &&
              f.bbox.minLat <= box.maxLat &&
              f.bbox.maxLat >= box.minLat,
          )
          .map((f) => f.waterBodyId as string)
          .sort();
        expect(meet).toEqual(want);
      }
    }
  });
});

// ── A moved candidate fails the attempt ─────────────────────────────────────────────────────

describe('a candidate that moves mid-computation', () => {
  test('a stamp moved between the shape read and the outline read fails the attempt and mends the row', async () => {
    const t = harness();
    const { hub, pond } = await webster(t);
    await openGate(t);
    await computeAll(t);
    // The pond's shape row says another outline than its outline rows: what the hub's search sees when
    // the pond is reshaped between its two reads.
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('waterBodyShapes')
        .withIndex('by_body', (q) => q.eq('waterBodyId', pond))
        .first();
      await ctx.db.patch((row as Doc<'waterBodyShapes'>)._id, { stamp: 'moved' });
    });
    await t.run((ctx) => markGeoStale(ctx, [hub]));
    const run = await t.action(internal.bodyGeo.computeDue, {});
    expect(run.failed).toBe(1);
    expect((await factsOf(t, hub))?.attempts).toBe(1);
    const shape = await t.run((ctx) =>
      ctx.db
        .query('waterBodyShapes')
        .withIndex('by_body', (q) => q.eq('waterBodyId', pond))
        .first(),
    );
    expect(shape?.stamp).not.toBe('moved');
    expect((await t.action(internal.bodyGeo.computeDue, {})).failed).toBe(0);
    expect(await neighborIds(t, hub)).toEqual([pond]);
  });

  test('the outline read: its own outline row only, and nothing for a moved stamp or a missing row', async () => {
    const t = harness();
    const [id] = await seed(t, [{ name: 'One', polygon: ellipse(-72, 44.3, 0.01, 0.01) }]);
    const row = (await t.run((ctx) =>
      ctx.db
        .query('waterBodyOutlines')
        .withIndex('by_body_lod', (q) =>
          q.eq('waterBodyId', id as Id<'waterBodies'>).eq('lod', 'full'),
        )
        .first(),
    )) as Doc<'waterBodyOutlines'>;
    const read = (stamp: string) =>
      t.query(internal.bodyGeo.testedOutline, { waterBodyId: id as Id<'waterBodies'>, stamp });
    expect(await read(row.stamp)).toEqual(row.polygon);
    expect(await read(`${row.stamp}x`)).toBeNull();
    await t.run((ctx) => ctx.db.delete(row._id));
    expect(await read(row.stamp)).toBeNull();
    const { _id, _creationTime, ...rest } = row;
    await t.run((ctx) => ctx.db.insert('waterBodyOutlines', rest));
  });

  test('a tested candidate with no shape row fails the attempt', async () => {
    const t = harness();
    const { hub, pond } = await webster(t);
    await openGate(t);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('waterBodyShapes')
        .withIndex('by_body', (q) => q.eq('waterBodyId', pond))
        .first();
      await ctx.db.delete((row as Doc<'waterBodyShapes'>)._id);
    });
    await t.run((ctx) => markGeoStale(ctx, [hub]));
    const first = await t.action(internal.bodyGeo.computeDue, {});
    expect(first.failed).toBeGreaterThanOrEqual(1);
    // Mended: the next attempt goes through.
    await t.run((ctx) => markGeoStale(ctx, [hub]));
    await computeAll(t);
    expect(await neighborIds(t, hub)).toEqual([pond]);
  });
});

// ── The prune never drops a touch (D3-adjacent: safety-sensitive) ───────────────────────────

/** A star-shaped ring around `c`: `radii` meters at even bearings, closed. */
function star(c: LatLng, radii: readonly number[], turn: number): Position[] {
  const ring = radii.map((r, k) => {
    const p = destinationPoint(c, turn + (360 * k) / radii.length, r);
    return [p.lng, p.lat];
  });
  return [...ring, ring[0] as Position];
}

const arbStar = (min: number, max: number) =>
  fc.record({
    radii: fc.array(fc.double({ min, max, noNaN: true }), { minLength: 3, maxLength: 40 }),
    turn: fc.double({ min: 0, max: 360, noNaN: true }),
  });

describe('the prune at the touching test', () => {
  test('a candidate whose box the prune rejects never touches the body, sampled either way', () => {
    let near = 0;
    let band = 0;
    let touching = 0;
    fc.assert(
      fc.property(
        fc.double({ min: 38, max: 48, noNaN: true }),
        fc.double({ min: -80, max: -66, noNaN: true }),
        arbStar(30, 4_000),
        arbStar(2, 400),
        fc.nat(),
        fc.double({ min: 0, max: 0.999, noNaN: true }),
        fc.double({ min: 0, max: 360, noNaN: true }),
        fc.oneof(
          fc.double({ min: 20, max: 40, noNaN: true }),
          fc.double({ min: 0, max: 2_000, noNaN: true }),
        ),
        (lat, lng, body, other, pick, t, bearing, off) => {
          const B: Polygon = {
            type: 'Polygon',
            coordinates: [star({ lat, lng }, body.radii, body.turn)],
          };
          // A point of B's shore (a vertex or a point of an edge), and `q` `off` meters from it.
          const ring = B.coordinates[0] as Position[];
          const i = (pick + Math.floor(t * (ring.length - 1))) % (ring.length - 1);
          const a = ring[i] as Position;
          const z = ring[i + 1] as Position;
          const f = t * (ring.length - 1) - Math.floor(t * (ring.length - 1));
          const on = {
            lng: (a[0] as number) + f * ((z[0] as number) - (a[0] as number)),
            lat: (a[1] as number) + f * ((z[1] as number) - (a[1] as number)),
          };
          const q = destinationPoint(on, bearing, off);
          // C's first vertex at `q` (always one of its samples), its body away from B.
          const r0 = other.radii[0] as number;
          const c = destinationPoint(q, bearing, r0);
          const C: Polygon = {
            type: 'Polygon',
            coordinates: [star(c, other.radii, (bearing + 180) % 360)],
          };
          const kept = rectNearOutline(polygonBBox(C), B);
          if (kept) near++;
          for (const whole of [true, false]) {
            const hit = touches(B, C, whole);
            if (hit) touching++;
            if (hit && off > 25) band++;
            if (!kept) expect(hit).toBe(false);
          }
        },
      ),
      { numRuns: 4_000 },
    );
    // The property ran where it bites: many pairs kept, many touching, many touching from 25–30 m.
    expect(near).toBeGreaterThan(1_000);
    expect(touching).toBeGreaterThan(1_000);
    expect(band).toBeGreaterThan(100);
  });

  test('the search’s padding is the marks’ (D364’s reach rests on it), 30 m clear up to 48.2° N', () => {
    // Both pad longitude by 1.5 × the latitude pad: 1.5 × cos(lat) ≥ 1 holds to acos(2/3) ≈ 48.19°,
    // so the pad covers 30 m east–west up to there (the corpus tops out near 47.5°). Neither changes
    // alone: a box padded one way and marked the other could miss a search.
    fc.assert(
      fc.property(
        fc.double({ min: 38, max: 48.1, noNaN: true }),
        fc.double({ min: -80, max: -66, noNaN: true }),
        fc.double({ min: 0, max: 0.5, noNaN: true }),
        fc.double({ min: 0, max: 0.5, noNaN: true }),
        (lat, lng, h, w) => {
          const box = { minLat: lat, maxLat: lat + h, minLng: lng, maxLng: lng + w };
          expect(paddedBox(box)).toEqual(neighborPad(box));
          const p = paddedBox(box);
          // 30 m east of the box's east edge, at its most northern latitude, lies inside the pad.
          const east = destinationPoint(
            { lat: Math.min(box.maxLat, 48.19), lng: box.maxLng },
            90,
            TOUCH_METERS,
          );
          expect(east.lng).toBeLessThanOrEqual(p.maxLng);
        },
      ),
      { numRuns: 500 },
    );
    expect(Math.acos(2 / 3) * (180 / Math.PI)).toBeCloseTo(48.19, 2);
  });
});

// ── What a recompute reads ──────────────────────────────────────────────────────────────────

describe('bytes a candidate read takes on each path', () => {
  test('a pond in the crowded cell, and a Champlain-sized lake among ponds', {
    timeout: 300_000,
  }, async () => {
    const t = harness();
    const { pond } = await webster(t);
    // Champlain's size: about 1.6° by 0.4°, an 8,000-vertex shore, and ponds through its box.
    const champlain = ellipse(-73.3, 44.5, 0.2, 0.8, 8_000);
    const ponds = Array.from({ length: 120 }, (_, k) => ({
      name: `Basin ${k}`,
      polygon: ellipse(-73.48 + (k % 12) * 0.03, 43.75 + Math.floor(k / 12) * 0.15, 0.002, 0.0015),
      zoom: 12 + (k % 3),
    }));
    const [big] = await seed(t, [
      { name: 'Champlain', polygon: champlain, zoom: 6, score: 999 },
      ...ponds,
    ]);
    const runner = runnerOf(t);
    const measure = async (id: Id<'waterBodies'>) => {
      const body = (await t.run((ctx) => ctx.db.get(id))) as Doc<'waterBodies'>;
      const padded = paddedBox(body.bbox);
      const { coverTiles } = await import('./lib/bodyGeo');
      const { tiles } = coverTiles(padded);
      let cells = 0;
      for (const tile of tiles) {
        cells += await t.run(async (ctx) => {
          await bodyShapesCoveringBox(ctx, tile, { limit: 13 });
          return (await ctx.meta.getTransactionMetrics()).bytesRead.used;
        });
      }
      const geo = await readGeoCandidates(runner, padded);
      return { cells, geo: geo.bytes, tiles: tiles.length, geoCalls: geo.calls };
    };
    const p = await measure(pond);
    const c = await measure(big as Id<'waterBodies'>);
    console.info(
      `candidate read bytes — pond: ${JSON.stringify(p)}; Champlain-sized: ${JSON.stringify(c)}`,
    );
    expect(p.geo).toBeLessThan(p.cells);
    expect(c.geo).toBeLessThan(c.cells);
  });
});
