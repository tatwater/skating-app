/**
 * **The mark walker** (`geoWalk.ts`): paged, idempotent, resumable and held by one run; a walk from
 * before the narrow moved onto the geo index; the geo index's walk marking exactly the bodies whose box
 * meets the walked box; and the hardening — a failing page halved down to one column, parked at the third
 * failure there, overtaken by later walks, un-parked by the daily retry, cleared by a page that goes
 * through — with the drift repair's kick leaving a parked walk alone.
 */

import { bboxIntersects, GEO_LADDER } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import {
  atSmallest,
  doubled,
  halved,
  MIN_PAGE_SCALE,
  scaled,
  WALK_CELL_ROWS,
  WALK_COLUMNS,
} from './geoWalk';
import type { ShapeSource } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import { syncGeoCells } from './lib/geoCells';
import type { MarkBox } from './lib/geoMarks';
import * as recurringWork from './lib/recurringWork';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);
let clock = NOW;
/** Time moves on before every write, as it does between real transactions. */
const tick = (ms = 1_000) => {
  clock += ms;
  vi.setSystemTime(clock);
};

beforeEach(() => {
  // Every timer faked: a scheduled run runs only when a test walks it.
  vi.useFakeTimers();
  clock = NOW;
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function ellipse(cx: number, cy: number, rx: number, ry: number, n = 16): Polygon {
  const ring: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    ring.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  ring.push(ring[0] as number[]);
  return { type: 'Polygon', coordinates: [ring] };
}

type Box = { minLat: number; minLng: number; maxLat: number; maxLng: number };

/** A body's own document, listed, as the import writes one — no index or facts row yet. */
async function insertBody(ctx: MutationCtx, name: string, bbox: Box): Promise<Id<'waterBodies'>> {
  const cx = (bbox.minLng + bbox.maxLng) / 2;
  const cy = (bbox.minLat + bbox.maxLat) / 2;
  return ctx.db.insert('waterBodies', {
    name,
    searchText: name,
    type: 'lakePond',
    source: 'osm',
    polygon: ellipse(cx, cy, (bbox.maxLng - bbox.minLng) / 2, (bbox.maxLat - bbox.minLat) / 2),
    bbox,
    centroid: { lat: cy, lng: cx },
    states: ['VT'],
    dedupStatus: 'clean',
    createdAt: NOW,
    minVisibleZoom: 12,
    displayScore: 1,
  });
}

/** A listed body indexed as the import leaves it (map cells, shape, map and geo rows). */
async function seedBody(t: T, name: string, at: [number, number], r: number) {
  tick();
  return t.run(async (ctx) => {
    const bbox = { minLng: at[0] - r, maxLng: at[0] + r, minLat: at[1] - r, maxLat: at[1] + r };
    const id = await insertBody(ctx, name, bbox);
    await syncWaterBodyCells(ctx, id, {
      bbox,
      minVisibleZoom: 12,
      listed: true,
      shape: (await ctx.db.get(id)) as ShapeSource,
    });
    return id;
  });
}

const facts = (t: T, id: Id<'waterBodies'>) =>
  t.run((ctx) =>
    ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', id))
      .first(),
  );
const queueRows = (t: T) => t.run((ctx) => ctx.db.query('bodyGeoMarkQueue').collect());
const failures = (t: T) =>
  t.run((ctx) =>
    ctx.db
      .query('jobFailures')
      .withIndex('by_job_key', (q) => q.eq('job', 'geoMarks'))
      .collect(),
  );

/** Every scheduled run to its end (the walker's chain, its retries after a pause). */
async function walk(t: T) {
  tick();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

/** The bodies' facts settled: none stale, the queue empty (a seed's own marks walked and cleared). */
async function settle(t: T) {
  await walk(t);
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('bodyGeoFacts').collect()) {
      await ctx.db.patch(row._id, { staleAt: undefined });
    }
  });
  expect(await queueRows(t)).toEqual([]);
}

async function staleOf(t: T, ids: Id<'waterBodies'>[]): Promise<Id<'waterBodies'>[]> {
  const out: Id<'waterBodies'>[] = [];
  for (const id of ids) if ((await facts(t, id))?.staleAt !== undefined) out.push(id);
  return out;
}

/** Queue one change's box, as a writer does (an insert; no run scheduled). */
const queueBox = (t: T, box: MarkBox) =>
  t.run((ctx) =>
    ctx.db.insert('bodyGeoMarkQueue', {
      stage: 'queued',
      at: clock,
      all: [box],
      namesakes: [],
      pins: [],
      pinCounties: [],
    }),
  );

/** Drive the walk a page at a time, by one run, until nothing is left. */
async function pageThrough(t: T, chain: string, limit = 2_000): Promise<number> {
  for (let pages = 1; pages <= limit; pages++) {
    tick(10);
    const r = await t.mutation(internal.geoWalk.walkPage, { chain });
    if (r.state === 'idle') return pages;
  }
  throw new Error('the walk never ended');
}

/** Every page of a walk whose row `fails(key)` throws a `RangeError`, its class carried across. */
function failWalk(fails: (key: string) => boolean) {
  const real = recurringWork.asItem;
  return vi.spyOn(recurringWork, 'asItem').mockImplementation(async (key, work) =>
    fails(key)
      ? real(key, async () => {
          throw new RangeError('a page that always throws');
        })
      : real(key, work),
  );
}

// ── The page's size ───────────────────────────────────────────────────────────────────────────

describe('the page’s size', () => {
  test('halving reaches one column and stops there; doubling returns to a full page', () => {
    let s = 1;
    let halvings = 0;
    while (!atSmallest(s)) {
      s = halved(s);
      halvings++;
    }
    expect(halvings).toBe(8);
    expect(s).toBe(MIN_PAGE_SCALE);
    expect(halved(s)).toBe(MIN_PAGE_SCALE);
    expect(scaled(WALK_COLUMNS, s)).toBe(1);
    expect(scaled(WALK_CELL_ROWS, s)).toBe(1);
    expect(scaled(WALK_COLUMNS, 1)).toBe(WALK_COLUMNS);
    for (let k = 0; k < 8; k++) s = doubled(s);
    expect(s).toBe(1);
    expect(doubled(1)).toBe(1);
  });

  test('at the smallest page one page reads one column; a slow page halves the next and the half sticks', async () => {
    const t = harness();
    await seedBody(t, 'A', [-72, 44], 0.005);
    await settle(t);
    // Wide enough for many columns at every rung.
    await queueBox(t, { minLng: -73, maxLng: -71, minLat: 43.5, maxLat: 44.5 });
    tick();
    expect((await t.mutation(internal.geoWalk.walkPage, { chain: 'c' })).state).toBe('folded');
    const [row] = await queueRows(t);
    // Past the namesakes and pins (none), into the boxes, at the smallest page.
    await t.run((ctx) =>
      ctx.db.patch((row as Doc<'bodyGeoMarkQueue'>)._id, {
        pageScale: MIN_PAGE_SCALE,
        step: { phase: 'boxes', index: 0, z: 10, i: 0 },
      }),
    );
    // One column at the smallest page; each page that goes through doubles the next.
    let i = 0;
    for (let k = 1; k <= 3; k++) {
      const scale = MIN_PAGE_SCALE * 2 ** (k - 1);
      tick();
      await t.mutation(internal.geoWalk.walkPage, { chain: 'c' });
      i += scaled(WALK_COLUMNS, scale);
      const [now] = await queueRows(t);
      expect(now?.step).toMatchObject({ phase: 'boxes', z: 10, i });
      expect(now?.pageScale).toBe(scale * 2);
    }
    expect(i).toBe(1 + 1 + 3);
    const before = (await queueRows(t))[0]?.pageScale as number;
    tick();
    await t.mutation(internal.geoWalk.walkPage, { chain: 'c', slow: true });
    expect((await queueRows(t))[0]?.pageScale).toBe(before / 2);
  });
});

// ── The walk ─────────────────────────────────────────────────────────────────────────────────

describe('the walk', () => {
  /** Eleven degrees wide: more cell columns at the finest rungs than one page reads. */
  const wide: MarkBox = { minLng: -77.5, maxLng: -66.5, minLat: 43.5, maxLat: 44.5 };

  test('a box past one page walks in pages, and every body in it is marked once', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-71.6, 44.4], 0.005);
    const b = await seedBody(t, 'B', [-72.4, 43.6], 0.005);
    const out = await seedBody(t, 'Out', [-72, 45.5], 0.005);
    await settle(t);
    await queueBox(t, wide);
    const pages = await pageThrough(t, 'test');
    expect(pages).toBeGreaterThan(3);
    expect((await staleOf(t, [a, b, out])).sort()).toEqual([a, b].sort());
  });

  test('a walk rewound to its start marks nothing it already marked (idempotent), and resumes', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-71.6, 44.4], 0.005);
    const b = await seedBody(t, 'B', [-72.4, 43.6], 0.005);
    await settle(t);
    await queueBox(t, wide);
    let marked = 0;
    let rewound = false;
    for (let k = 0; k < 2_000; k++) {
      tick(10);
      const r = await t.mutation(internal.geoWalk.walkPage, { chain: 'test' });
      marked += r.marked;
      if (r.state === 'idle') break;
      const [row] = await queueRows(t);
      // Halfway through the boxes, as if the walk's place were lost: back to the first cell.
      if (!rewound && row?.step?.phase === 'boxes' && (row.step.i ?? 0) > 0 && marked > 0) {
        rewound = true;
        await t.run((ctx) => ctx.db.patch(row._id, { step: { phase: 'boxes', index: 0 } }));
      }
    }
    expect(rewound).toBe(true);
    expect(marked).toBe(2);
    expect((await staleOf(t, [a, b])).sort()).toEqual([a, b].sort());
  });

  test('one run holds the walk: a second stops; a lapsed lease is taken over; the drift kicks it', async () => {
    const t = harness();
    await seedBody(t, 'A', [-71.6, 44.4], 0.005);
    await settle(t);
    await queueBox(t, wide);
    tick();
    expect(await t.mutation(internal.geoWalk.walkPage, { chain: 'one' })).toMatchObject({
      state: 'folded',
    });
    expect(await t.mutation(internal.geoWalk.walkPage, { chain: 'two' })).toMatchObject({
      state: 'held',
    });
    expect(await t.action(internal.geoWalk.drainMarks, { chain: 'two' })).toMatchObject({
      state: 'held',
    });
    // 'one' dies; past its lease, 'two' walks on.
    tick(10 * 60_000);
    expect(await t.mutation(internal.geoWalk.walkPage, { chain: 'two' })).toMatchObject({
      state: 'walking',
    });
    expect(await t.mutation(internal.geoWalk.walkPage, { chain: 'one' })).toMatchObject({
      state: 'held',
    });
    // The drift repair kicks a walk no run holds.
    tick(10 * 60_000);
    expect(await t.mutation(internal.bodyGeo.repairDrift, {})).toMatchObject({ marksKicked: true });
    await walk(t);
    expect(await queueRows(t)).toEqual([]);
  });

  test('many queued changes fold into one walk, walked by one page, each body marked once', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-72.05, 44.05], 0.005);
    await settle(t);
    for (let k = 0; k < 5; k++) {
      await t.mutation(internal.adminAreas.importCanonical, {
        areas: [
          {
            externalId: `tiger/50001000${k}0`,
            name: `T${k}`,
            level: 'town',
            state: 'VT',
            polygon: {
              type: 'Polygon',
              coordinates: [
                [
                  [-72.1, 44.0],
                  [-72.0, 44.0],
                  [-72.0, 44.1],
                  [-72.1, 44.1],
                  [-72.1, 44.0],
                ],
              ],
            },
            bbox: { minLng: -72.1, minLat: 44.0, maxLng: -72.0, maxLat: 44.1 },
            centroid: { lat: 44.05, lng: -72.05 },
          },
        ],
      });
    }
    expect(await queueRows(t)).toHaveLength(5);
    tick();
    expect(await t.mutation(internal.geoWalk.walkPage, { chain: 'c' })).toMatchObject({
      state: 'folded',
      marked: 0,
    });
    // Each name's towns read, each key's pins, and the one merged box walked: one page.
    expect(await t.mutation(internal.geoWalk.walkPage, { chain: 'c' })).toMatchObject({
      state: 'walked',
      marked: 1,
    });
    expect(await queueRows(t)).toEqual([]);
    expect((await facts(t, a))?.staleAt).toBeDefined();
  });

  test('a column holding more rows than one read is paged on its own', async () => {
    const t = harness();
    const watched = await seedBody(t, 'Watched', [-72.0001, 44.0001], 0.00002);
    await settle(t);
    // Rows beyond one read in the watched body's own cell (rows alone: the walker finds bodies by
    // them, and the body is examined once a box) — a bare fixture write of its index rows.
    (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true;
    await t.run(async (ctx) => {
      const cell = (await ctx.db
        .query('waterBodyGeoCells')
        .withIndex('by_body', (q) => q.eq('waterBodyId', watched))
        .first()) as Doc<'waterBodyGeoCells'>;
      for (let k = 0; k < WALK_CELL_ROWS + 5; k++) {
        const { _id, _creationTime, ...row } = cell;
        await ctx.db.insert('waterBodyGeoCells', row);
      }
    });
    await queueBox(t, { minLng: -72.0002, maxLng: -72, minLat: 44, maxLat: 44.0002 });
    await pageThrough(t, 'p');
    expect((await facts(t, watched))?.staleAt).toBeDefined();
  });
});

// ── Which index a walk reads ─────────────────────────────────────────────────────────────────

describe('the pins', () => {
  test('a body pinning two towns of one changed county is marked once, with one facts row', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-72, 44], 0.005);
    await settle(t);
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('bodyGeoFacts').collect()) await ctx.db.delete(r._id);
      await ctx.db.insert('bodyGeoPins', { waterBodyId: a, key: 'tiger/5000712345' });
      await ctx.db.insert('bodyGeoPins', { waterBodyId: a, key: 'tiger/5000767890' });
      await ctx.db.insert('bodyGeoMarkQueue', {
        stage: 'queued',
        at: clock,
        all: [],
        namesakes: [],
        pins: [],
        pinCounties: ['tiger/50007'],
      });
    });
    await t.action(internal.geoWalk.drainMarks, {});
    const rows = await t.run((ctx) =>
      ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', a))
        .collect(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.staleAt).toBeDefined();
  });
});

describe('which index a walk reads', () => {
  /** A body filed in the geo index only (no map cells): only a walk over the geo index finds it. */
  const ghostAt = (t: T, name: string, bbox: Box) =>
    t.run(async (ctx) => {
      const id = await insertBody(ctx, name, bbox);
      await syncGeoCells(ctx, id, bbox);
      return id;
    });

  test('a walk folded over the map’s cells before the narrow is walked over the geo index, its capped boxes as every body’s, from its first box', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-71.6, 44.4], 0.005);
    await settle(t);
    tick();
    const ghost = await ghostAt(t, 'Ghost', {
      minLng: -71.601,
      maxLng: -71.599,
      minLat: 44.38,
      maxLat: 44.382,
    });
    // In a capped box only: the old walk marked it only if its search was capped; it is not.
    const capped = await ghostAt(t, 'Capped', {
      minLng: -70.501,
      maxLng: -70.499,
      minLat: 44.5,
      maxLat: 44.502,
    });
    await t.run((ctx) =>
      ctx.db.insert('bodyGeoMarkQueue', {
        stage: 'active',
        at: clock,
        all: [{ minLng: -72, maxLng: -71, minLat: 44, maxLat: 45 }],
        capped: [{ minLng: -70.6, maxLng: -70.4, minLat: 44.4, maxLat: 44.6 }],
        namesakes: [],
        pins: [],
        pinCounties: [],
        seenAt: clock,
        // Partway through its boxes on the map's ladder: a rung past the ghosts' own.
        step: { phase: 'boxes', index: 0, z: 13, i: 2 },
        source: 'cells',
      }),
    );
    tick();
    await t.mutation(internal.geoWalk.walkPage, { chain: 'c' });
    const [row] = await queueRows(t);
    expect(row?.source).toBe('geo');
    expect(row).not.toHaveProperty('capped');
    await pageThrough(t, 'c');
    expect((await staleOf(t, [a, ghost, capped])).sort()).toEqual([a, ghost, capped].sort());
    expect(await queueRows(t)).toEqual([]);
  });

  test('a walk with no source (folded before the index had one) is walked over the geo index', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-71.6, 44.4], 0.005);
    await settle(t);
    tick();
    const ghost = await ghostAt(t, 'Ghost', {
      minLng: -71.601,
      maxLng: -71.599,
      minLat: 44.38,
      maxLat: 44.382,
    });
    await t.run((ctx) =>
      ctx.db.insert('bodyGeoMarkQueue', {
        stage: 'active',
        at: clock,
        all: [{ minLng: -72, maxLng: -71, minLat: 44, maxLat: 45 }],
        namesakes: [],
        pins: [],
        pinCounties: [],
        seenAt: clock,
        step: { phase: 'boxes', index: 0 },
      }),
    );
    await pageThrough(t, 'c');
    expect((await staleOf(t, [a, ghost])).sort()).toEqual([a, ghost].sort());
  });

  test('a queued row’s capped boxes fold into the walk’s own, and the walk is the geo index’s', async () => {
    const t = harness();
    await settle(t);
    tick();
    const ghost = await ghostAt(t, 'Ghost', {
      minLng: -70.501,
      maxLng: -70.499,
      minLat: 44.5,
      maxLat: 44.502,
    });
    const box = { minLng: -70.6, maxLng: -70.4, minLat: 44.4, maxLat: 44.6 };
    await t.run((ctx) =>
      ctx.db.insert('bodyGeoMarkQueue', {
        stage: 'queued',
        at: clock,
        all: [],
        capped: [box],
        namesakes: [],
        pins: [],
        pinCounties: [],
      }),
    );
    tick();
    expect((await t.mutation(internal.geoWalk.walkPage, { chain: 'c' })).state).toBe('folded');
    const [row] = await queueRows(t);
    expect(row).toMatchObject({ stage: 'active', source: 'geo', all: [box] });
    expect(row).not.toHaveProperty('capped');
    await pageThrough(t, 'c');
    expect(await staleOf(t, [ghost])).toEqual([ghost]);
  });

  test('a geo walk marks exactly the bodies whose box meets the walked box (any boxes)', async () => {
    // Bodies of every size from a pond to a large lake, scattered over a few degrees; a walked box
    // anywhere among them. A body missed is a stale answer that reads current.
    const coord = (lo: number, hi: number) => fc.double({ min: lo, max: hi, noNaN: true });
    const size = fc.constantFrom(0.0002, 0.001, 0.004, 0.02, 0.1, 0.4, 1.5);
    const boxArb = fc
      .record({ x: coord(-74, -70), y: coord(42.5, 45.5), w: size, h: size })
      .map(({ x, y, w, h }) => ({ minLng: x, minLat: y, maxLng: x + w, maxLat: y + h }));
    await fc.assert(
      fc.asyncProperty(
        fc.array(boxArb, { minLength: 1, maxLength: 12 }),
        boxArb,
        fc.boolean(),
        async (boxes, walked, skipFirst) => {
          const t = harness();
          const ids = await t.run(async (ctx) => {
            const out: Id<'waterBodies'>[] = [];
            for (const [k, b] of boxes.entries()) {
              const id = await insertBody(ctx, `B${k}`, b);
              // Its geo rows alone, by their writer: only a geo walk can find it.
              await syncGeoCells(ctx, id, b);
              out.push(id);
            }
            return out;
          });
          const skip = skipFirst ? ids[0] : undefined;
          await queueBox(t, { ...walked, ...(skip !== undefined ? { skip } : {}) });
          await t.action(internal.geoWalk.drainMarks, { chain: 'p' });
          const want = ids.filter(
            (id, k) => id !== skip && bboxIntersects(boxes[k] as Box, walked),
          );
          expect((await staleOf(t, ids)).sort()).toEqual(want.sort());
          expect(await queueRows(t)).toEqual([]);
        },
      ),
      { numRuns: 30 },
    );
  }, 300_000);

  test('the geo walk reads every rung of the geo ladder, past the map’s finest', () => {
    expect(GEO_LADDER.maxZ).toBeGreaterThan(14);
  });
});

// ── A page that fails ────────────────────────────────────────────────────────────────────────

describe('a page that fails', () => {
  /**
   * A walk over A, every page of it failing while `failing.which` says so (`'all'`, or one row's id);
   * B lies far off, for a later change.
   */
  async function failingWalk() {
    const t = harness();
    const a = await seedBody(t, 'A', [-72, 44], 0.005);
    const b = await seedBody(t, 'B', [-70, 43], 0.005);
    await settle(t);
    const failing: { which: string | null } = { which: 'all' };
    failWalk((key) => failing.which === 'all' || failing.which === key);
    await queueBox(t, { minLng: -72.1, maxLng: -71.9, minLat: 43.9, maxLat: 44.1 });
    return { t, a, b, failing };
  }

  /** The failing walk run to its park, by its own pauses. */
  async function parkedWalk() {
    const w = await failingWalk();
    await w.t.action(internal.geoWalk.drainMarks, {});
    await walk(w.t);
    const parked = (await queueRows(w.t))[0] as Doc<'bodyGeoMarkQueue'>;
    expect(parked).toMatchObject({ stage: 'parked', attempts: 3 });
    // From here only the parked walk's own pages fail.
    w.failing.which = parked._id;
    return { ...w, parked };
  }

  test('halves the page down to one column, then counts: retrying, retrying, parked at the third', async () => {
    const { t, a } = await failingWalk();
    const outcomes: string[] = [];
    const scales: number[] = [];
    for (let k = 0; k < 11; k++) {
      tick(31_000);
      outcomes.push((await t.action(internal.geoWalk.drainMarks, { chain: 'c' })).state);
      const [row] = await queueRows(t);
      scales.push(row?.pageScale ?? 1);
    }
    expect(outcomes).toEqual([...Array(8).fill('halved'), 'failed', 'failed', 'parked']);
    expect(scales.slice(0, 8)).toEqual([...Array(8).keys()].map((k) => 2 ** -(k + 1)));
    const [row] = await queueRows(t);
    expect(row).toMatchObject({ stage: 'parked', attempts: 3, errorClass: 'RangeError' });
    expect(row?.chain).toBeUndefined();
    const [mirror] = await failures(t);
    expect(mirror).toMatchObject({ key: row?._id, attempts: 3, errorClass: 'RangeError' });
    expect(mirror?.parkedAt).toBeDefined();
    // Nothing of the walk's was marked: every page rolled back.
    expect(await staleOf(t, [a])).toEqual([]);
  });

  test('a run keeps going by itself to the park, and the drift never kicks a parked walk', async () => {
    const { t } = await parkedWalk();
    tick(10 * 60_000);
    expect(await t.mutation(internal.bodyGeo.repairDrift, {})).toMatchObject({
      marksKicked: false,
    });
  });

  test('a later walk overtakes the parked one; the daily retry un-parks it, and its walk clears it', async () => {
    const { t, a, b, failing, parked } = await parkedWalk();
    // A change near B, queued behind the parked walk: walked around it.
    tick();
    await queueBox(t, { minLng: -70.1, maxLng: -69.9, minLat: 42.9, maxLat: 43.1 });
    await t.action(internal.geoWalk.drainMarks, {});
    expect(await staleOf(t, [a, b])).toEqual([b]);
    expect((await queueRows(t)).map((r) => [r._id, r.stage])).toEqual([[parked._id, 'parked']]);
    // The daily retry while the page still fails: tried once at the smallest page, parked again,
    // its retry noted.
    tick(86_400_000);
    expect(await t.mutation(internal.geoWalk.retryParkedWalks, {})).toEqual({ unparked: 1 });
    expect((await queueRows(t))[0]).toMatchObject({
      stage: 'active',
      pageScale: MIN_PAGE_SCALE,
      retriedAt: clock,
    });
    await walk(t);
    const again = (await queueRows(t))[0];
    expect(again).toMatchObject({ stage: 'parked', attempts: 4 });
    expect(again?.retriedAt).toBeDefined();
    expect((await failures(t))[0]?.attempts).toBe(4);
    expect((await failures(t))[0]?.retriedAt).toBeDefined();
    expect(await staleOf(t, [a])).toEqual([]);
    // Fixed: the next day's retry walks it to the end; its mirror goes with it.
    failing.which = null;
    tick(86_400_000);
    expect(await t.mutation(internal.geoWalk.retryParkedWalks, {})).toEqual({ unparked: 1 });
    await walk(t);
    expect(await queueRows(t)).toEqual([]);
    expect(await failures(t)).toEqual([]);
    expect((await staleOf(t, [a, b])).sort()).toEqual([a, b].sort());
  });

  test('a run that took over a lapsed walk records its first failure, and adopts the walk', async () => {
    const { t } = await failingWalk();
    // 'dead' folds the walk and dies; its lease lapses.
    expect(await t.mutation(internal.geoWalk.walkPage, { chain: 'dead' })).toMatchObject({
      state: 'folded',
    });
    tick(10 * 60_000);
    // 'next' takes it over; its first page throws, and rolls back the takeover with it.
    expect((await t.action(internal.geoWalk.drainMarks, { chain: 'next' })).state).toBe('halved');
    const [row] = await queueRows(t);
    expect(row).toMatchObject({ stage: 'active', pageScale: 0.5, chain: 'next' });
    // A walk another run holds under a live lease is still not this run's to record.
    expect(
      await t.mutation(internal.geoWalk.recordWalkFailure, { chain: 'other', errorClass: 'Error' }),
    ).toBe('gone');
  });

  test('the daily retry takes the walk parked longest, so one that always fails never starves another', async () => {
    const { t, failing, parked } = await parkedWalk();
    // A second walk, near B, parks too.
    failing.which = 'all';
    tick();
    await queueBox(t, { minLng: -70.1, maxLng: -69.9, minLat: 42.9, maxLat: 43.1 });
    await t.action(internal.geoWalk.drainMarks, {});
    await walk(t);
    const rows = await queueRows(t);
    expect(rows.map((r) => r.stage)).toEqual(['parked', 'parked']);
    const second = rows.find((r) => r._id !== parked._id) as Doc<'bodyGeoMarkQueue'>;
    // Day one: the first (parked first) is tried, fails, and is parked again — now the later one.
    tick(86_400_000);
    await t.mutation(internal.geoWalk.retryParkedWalks, {});
    expect((await queueRows(t)).find((r) => r.stage === 'active')?._id).toBe(parked._id);
    await walk(t);
    // Day two: the other one, not the first again.
    tick(86_400_000);
    await t.mutation(internal.geoWalk.retryParkedWalks, {});
    expect((await queueRows(t)).find((r) => r.stage === 'active')?._id).toBe(second._id);
  });

  test('a later walk passing a parked one never hides a mark it owes', async () => {
    const { t, a, failing, parked } = await parkedWalk();
    // A later change whose box also holds A: the later walk marks A first, after the parked walk's
    // change committed.
    tick();
    await queueBox(t, { minLng: -72.05, maxLng: -71.95, minLat: 43.95, maxLat: 44.05 });
    await t.action(internal.geoWalk.drainMarks, {});
    const markedLater = (await facts(t, a))?.staleAt as number;
    expect(markedLater).toBeGreaterThan(parked.seenAt as number);
    // Left stale, the parked walk's retry has nothing to add for A: the later mark sits past its
    // change. Recomputed meanwhile (its mark cleared), the retry marks A again — its change is judged
    // against its own `seenAt`, so an answer that read the old inputs never reads current.
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', a))
        .first();
      if (row) await ctx.db.patch(row._id, { staleAt: undefined });
    });
    failing.which = null;
    tick(86_400_000);
    await t.mutation(internal.geoWalk.retryParkedWalks, {});
    await walk(t);
    expect((await facts(t, a))?.staleAt).toBeGreaterThan(markedLater);
    expect(await queueRows(t)).toEqual([]);
  });

  test('a page that goes through clears the count and its mirror', async () => {
    const { t, failing } = await failingWalk();
    // Ten failures: eight halvings, then two counted at the smallest page.
    for (let k = 0; k < 10; k++) {
      tick(31_000);
      await t.action(internal.geoWalk.drainMarks, { chain: 'c' });
    }
    expect((await queueRows(t))[0]).toMatchObject({ stage: 'active', attempts: 2 });
    expect(await failures(t)).toHaveLength(1);
    failing.which = null;
    tick(31_000);
    expect(await t.mutation(internal.geoWalk.walkPage, { chain: 'c' })).toMatchObject({
      state: 'walking',
    });
    const [row] = await queueRows(t);
    expect(row?.attempts).toBeUndefined();
    expect(row?.errorClass).toBeUndefined();
    expect(row?.pageScale).toBe(MIN_PAGE_SCALE * 2);
    expect(await failures(t)).toEqual([]);
  });

  test('the daily retry waits while another walk is active, and does nothing with none parked', async () => {
    const { t, parked } = await parkedWalk();
    tick();
    await queueBox(t, { minLng: -70.1, maxLng: -69.9, minLat: 42.9, maxLat: 43.1 });
    tick();
    await t.mutation(internal.geoWalk.walkPage, { chain: 'other' });
    expect(await t.mutation(internal.geoWalk.retryParkedWalks, {})).toEqual({ unparked: 0 });
    expect((await t.run((ctx) => ctx.db.get(parked._id)))?.stage).toBe('parked');
    await pageThrough(t, 'other');
    await t.run((ctx) => ctx.db.delete(parked._id));
    expect(await t.mutation(internal.geoWalk.retryParkedWalks, {})).toEqual({ unparked: 0 });
  });
});

// ── The drift's kick ─────────────────────────────────────────────────────────────────────────

describe('the drift repair’s kick', () => {
  test('kicks queued work and a lapsed walk; never a held walk, nor a parked one alone', async () => {
    const t = harness();
    await seedBody(t, 'A', [-72, 44], 0.005);
    await settle(t);
    const kicked = async () => {
      tick();
      return (await t.mutation(internal.bodyGeo.repairDrift, {})).marksKicked;
    };
    expect(await kicked()).toBe(false);
    await queueBox(t, { minLng: -72.1, maxLng: -71.9, minLat: 43.9, maxLat: 44.1 });
    expect(await kicked()).toBe(true);
    tick();
    await t.mutation(internal.geoWalk.walkPage, { chain: 'c' });
    expect(await kicked()).toBe(false);
    tick(10 * 60_000);
    expect(await kicked()).toBe(true);
    // Parked, with nothing queued: no kick.
    await t.run(async (ctx) => {
      const [row] = await ctx.db.query('bodyGeoMarkQueue').collect();
      if (row) {
        await ctx.db.patch(row._id, { stage: 'parked', chain: undefined, chainUntil: undefined });
      }
    });
    expect(await kicked()).toBe(false);
    // Parked with work queued behind it: kicked, for the queued work.
    await queueBox(t, { minLng: -72.1, maxLng: -71.9, minLat: 43.9, maxLat: 44.1 });
    expect(await kicked()).toBe(true);
  });
});

// ── Beside an import ─────────────────────────────────────────────────────────────────────────

describe('beside an import', () => {
  test('rewriting a listed body as it was reads no facts row and no queue row (what the walker writes)', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-72, 44], 0.005);
    await settle(t);
    const tables: string[] = [];
    await t.run(async (ctx) => {
      // Every table the re-sync reads, recorded through its reader.
      const db = new Proxy(ctx.db, {
        get(target, prop) {
          if (prop === 'query') {
            return (table: string) => {
              tables.push(table);
              return target.query(table as never);
            };
          }
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const body = (await ctx.db.get(a)) as Doc<'waterBodies'>;
      await syncWaterBodyCells({ ...ctx, db } as MutationCtx, a, {
        bbox: body.bbox,
        minVisibleZoom: 12,
        listed: true,
        shape: body,
      });
    });
    expect(tables).toContain('waterBodyCells');
    expect(tables).not.toContain('bodyGeoFacts');
    expect(tables).not.toContain('bodyGeoMarkQueue');
    expect(await queueRows(t)).toEqual([]);
  });

  test('a new body still gets its first computation, and so does one listed again', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-72, 44], 0.005);
    expect((await facts(t, a))?.staleAt).toBeDefined();
    await settle(t);
    await t.run(async (ctx) => {
      const body = (await ctx.db.get(a)) as Doc<'waterBodies'>;
      const sync = (listed: boolean) =>
        syncWaterBodyCells(ctx, a, { bbox: body.bbox, minVisibleZoom: 12, listed, shape: body });
      await sync(false);
      const row = await ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', a))
        .first();
      if (row) await ctx.db.delete(row._id);
      await sync(true);
    });
    expect((await facts(t, a))?.staleAt).toBeDefined();
  });
});
