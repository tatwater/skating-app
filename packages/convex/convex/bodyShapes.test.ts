/**
 * **The neighbor search from shape rows, and the rows kept true** (D359). `bodyGeo.candidates` used to
 * read each ranked body whole — outline included — to learn its box; it now reads the body's
 * `waterBodyShapes` row, and reads the body whole only where no row exists yet. Checked here against
 * the old search (`bodiesCoveringBox`, which every other caller still uses), kept as the reference:
 * the same candidates, in the same order, with the same summaries, for any corpus — rows present or
 * missing, bodies unlisted, ties in rank, giants across many cells, the limit's edge. Then the one
 * writer, the drift repair's mend, the mend a computation makes when it finds a row behind, and the
 * backfill.
 */

import { cellsCovering, indexLevelFor, NEIGHBOR_TESTED } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { bodiesCoveringBox } from '../test/oldNearRead';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { candidateOf, SHAPES_PAGE_BYTES } from './bodyGeo';
import { markGeoStale } from './lib/bodyGeo';
import {
  sameShape,
  shapeOf,
  shapeOfRow,
  shapeRowOf,
  syncWaterBodyShape,
  wouldSyncWaterBodyShape,
} from './lib/bodyShapes';
import { syncWaterBodyCells, WATER_BODY_LADDER } from './lib/cellIndex';
import schema from './schema';
import { bodyShapesCoveringBox } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
type Box = { minLat: number; minLng: number; maxLat: number; maxLng: number };

const NOW = Date.UTC(2026, 10, 29);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** Rows one tile's cover reads, as `candidates` asks. */
const TILE_LIMIT = 13;

/** A closed polygon of `n` points around a center, with `rings - 1` smaller rings inside it. */
function ring(cx: number, cy: number, rx: number, ry: number, n: number, rings = 1): Polygon {
  const loop = (f: number) => {
    const pts: number[][] = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      pts.push([cx + f * rx * Math.cos(a), cy + f * ry * Math.sin(a)]);
    }
    pts.push(pts[0] as number[]);
    return pts;
  };
  return {
    type: 'Polygon',
    coordinates: Array.from({ length: rings }, (_, k) => loop(1 / (k + 1))),
  };
}

/** How one seeded body stands. */
type Spec = {
  at: [number, number];
  r: [number, number];
  n: number;
  zoom: number;
  score?: number;
  /** `listed`: indexed and rowed as a write leaves it. `unlisted`: rejected, no cells, no row.
   *  `drift`: rejected, yet cell rows left behind (the old search's defense-in-depth case). */
  standing: 'listed' | 'unlisted' | 'drift';
  /** A listed body whose shape row the backfill hasn't written yet. */
  rowless?: boolean;
  removed?: boolean;
  rings?: number;
};

const boxOf = (s: Spec): Box => ({
  minLng: s.at[0] - s.r[0],
  maxLng: s.at[0] + s.r[0],
  minLat: s.at[1] - s.r[1],
  maxLat: s.at[1] + s.r[1],
});

/** Bodies as the corpus holds them, each as its spec says. */
async function seed(t: T, specs: readonly Spec[]): Promise<Id<'waterBodies'>[]> {
  return t.run(async (ctx) => {
    const ids: Id<'waterBodies'>[] = [];
    for (const [k, s] of specs.entries()) {
      const bbox = boxOf(s);
      const id = await ctx.db.insert('waterBodies', {
        name: `Pond ${k}`,
        searchText: `Pond ${k}`,
        type: 'lakePond',
        source: 'osm',
        polygon: ring(s.at[0], s.at[1], s.r[0], s.r[1], s.n, s.rings),
        bbox,
        centroid: { lat: s.at[1], lng: s.at[0] },
        states: ['VT'],
        dedupStatus: 'clean',
        createdAt: 0,
        minVisibleZoom: s.zoom,
        ...(s.score !== undefined ? { displayScore: s.score } : {}),
        ...(s.standing !== 'listed' ? { reviewStatus: 'rejected' as const } : {}),
        ...(s.removed ? { removedAt: 1 } : {}),
      });
      const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
      await syncWaterBodyCells(ctx, id, {
        bbox,
        minVisibleZoom: s.zoom,
        listed: s.standing === 'listed',
        shape: body,
      });
      if (s.standing === 'drift') {
        for (const cell of cellsCovering(bbox, indexLevelFor(bbox, WATER_BODY_LADDER, s.zoom))) {
          await ctx.db.insert('waterBodyCells', {
            waterBodyId: id,
            ...cell,
            minVisibleZoom: s.zoom,
          });
        }
      }
      if (s.rowless) await syncWaterBodyShape(ctx, id, null);
      ids.push(id);
    }
    return ids;
  });
}

/** The old search's answer, summarized as `candidates` summarizes: the reference. */
async function reference(t: T, box: Box, skip: readonly Id<'waterBodies'>[]) {
  return t.run(async (ctx) => {
    const near = await bodiesCoveringBox(ctx, box, { limit: TILE_LIMIT });
    const known = new Set<string>(skip);
    return {
      truncated: near.truncated,
      bodies: [...near.byId.values()]
        .filter((b) => !known.has(b._id))
        .map((b) => candidateOf({ id: b._id, listed: true, ...shapeOf(b) })),
    };
  });
}

/** The new search, as the action calls it. */
const candidates = (t: T, box: Box, skip: readonly Id<'waterBodies'>[]) =>
  t.query(internal.bodyGeo.candidates, { box, skip: [...skip] });

const offAudit = () => {
  (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true;
};

describe('the same candidates as the whole-body search', () => {
  // Bodies crowd a tenth of a degree, so a tile often holds more than the limit: zooms and scores come
  // from short lists, so ranks tie; a few are giants spanning many cells, whose boxes meet a tile's
  // cells without meeting the tile.
  const spec = fc.record({
    at: fc.tuple(
      fc.double({ min: -72.05, max: -71.95, noNaN: true }),
      fc.double({ min: 43.95, max: 44.05, noNaN: true }),
    ),
    r: fc.oneof(
      {
        weight: 5,
        arbitrary: fc.tuple(
          fc.double({ min: 0.0005, max: 0.01, noNaN: true }),
          fc.double({ min: 0.0005, max: 0.01, noNaN: true }),
        ),
      },
      {
        weight: 1,
        arbitrary: fc.tuple(
          fc.double({ min: 0.05, max: 0.3, noNaN: true }),
          fc.double({ min: 0.05, max: 0.3, noNaN: true }),
        ),
      },
    ),
    n: fc.integer({ min: 4, max: 40 }),
    zoom: fc.constantFrom(6, 8, 10, 12, 14, 16),
    score: fc.option(fc.constantFrom(0, 0.25, 0.5, 1), { nil: undefined }),
    standing: fc.constantFrom<Spec['standing']>('listed', 'listed', 'listed', 'unlisted', 'drift'),
    rowless: fc.boolean(),
    removed: fc.boolean(),
  });
  const tile = fc
    .tuple(
      fc.double({ min: -72.06, max: -71.94, noNaN: true }),
      fc.double({ min: 43.94, max: 44.06, noNaN: true }),
      fc.double({ min: 0.001, max: 0.04, noNaN: true }),
      fc.double({ min: 0.001, max: 0.04, noNaN: true }),
    )
    .map(([lng, lat, w, h]) => ({ minLng: lng, maxLng: lng + w, minLat: lat, maxLat: lat + h }));

  test('any corpus, any tile, any skip: the same bodies in the same order, summarized the same', async () => {
    // Rows missing on purpose: the corpus before the backfill reaches it.
    offAudit();
    await fc.assert(
      fc.asyncProperty(
        fc.array(spec, { minLength: 1, maxLength: 36 }),
        fc.array(tile, { minLength: 1, maxLength: 4 }),
        fc.array(fc.nat(), { maxLength: 6 }),
        async (specs, tiles, skipAt) => {
          const t = harness();
          const ids = await seed(t, specs);
          const skip = skipAt.map((k) => ids[k % ids.length] as Id<'waterBodies'>);
          for (const box of tiles) {
            expect(await candidates(t, box, skip)).toEqual(await reference(t, box, skip));
          }
        },
      ),
      { numRuns: 40 },
    );
  });

  test('the edges, each named', async () => {
    offAudit();
    const t = harness();
    const at = (lng: number, lat: number): [number, number] => [lng, lat];
    const ids = await seed(t, [
      // Fifteen equal ranks in one tile: the limit's edge, ties broken by id.
      ...Array.from({ length: 15 }, (_, k) => ({
        at: at(-72 + k * 0.0004, 44),
        r: [0.0001, 0.0001] as [number, number],
        n: 6,
        zoom: 12,
        score: 0.5,
        standing: 'listed' as const,
        rowless: k % 4 === 0,
      })),
      // A giant across many cells whose box meets the tile, and one whose box misses it.
      { at: at(-71.9, 44.1), r: [0.2, 0.2], n: 2_000, zoom: 6, score: 1, standing: 'listed' },
      { at: at(-71.6, 44.3), r: [0.29, 0.29], n: 2_000, zoom: 6, score: 1, standing: 'listed' },
      // Unlisted: one cleanly, one with cell rows left behind; and a removed body, which lists.
      { at: at(-72.001, 44), r: [0.0002, 0.0002], n: 6, zoom: 8, standing: 'unlisted' },
      { at: at(-72.002, 44), r: [0.0002, 0.0002], n: 6, zoom: 8, standing: 'drift' },
      {
        at: at(-72.003, 44),
        r: [0.0002, 0.0002],
        n: 6,
        zoom: 8,
        standing: 'listed',
        removed: true,
      },
    ]);
    const box = { minLng: -72.0035, maxLng: -71.993, minLat: 43.999, maxLat: 44.001 };
    for (const skip of [[], [ids[0] as Id<'waterBodies'>, ids[15] as Id<'waterBodies'>]]) {
      const now = await candidates(t, box, skip);
      expect(now).toEqual(await reference(t, box, skip));
      expect(now.truncated).toBe(true);
    }
    const all = await candidates(t, box, []);
    expect(all.bodies).toHaveLength(TILE_LIMIT);
    expect(all.bodies.map((b) => b.id)).toContain(ids[15]);
    expect(all.bodies.map((b) => b.id)).not.toContain(ids[16]);
    expect(all.bodies.map((b) => b.id)).not.toContain(ids[17]);
    expect(all.bodies.map((b) => b.id)).not.toContain(ids[18]);
    expect(all.bodies.map((b) => b.id)).toContain(ids[19]);
    // A whole-enough giant is `whole`; its ring is the kept one.
    expect(all.bodies.find((b) => b.id === ids[15])).toMatchObject({ whole: true });
  });

  test('a row read in place of the body: none of the body is read where a row exists', async () => {
    offAudit();
    const t = harness();
    const specs: Spec[] = Array.from({ length: 6 }, (_, k) => ({
      at: [-72 + k * 0.001, 44],
      r: [0.0004, 0.0004],
      n: 8,
      zoom: 10,
      standing: 'listed',
      rowless: k < 2,
    }));
    await seed(t, specs);
    const box = { minLng: -72.01, maxLng: -71.99, minLat: 43.99, maxLat: 44.01 };
    const got = await t.run((ctx) => bodyShapesCoveringBox(ctx, box, { limit: TILE_LIMIT }));
    expect(got.shapes).toHaveLength(6);
    expect(got.fromBodies).toBe(2);
  });

  test('a body gone under a cell row left behind is no candidate, as before', async () => {
    offAudit();
    const t = harness();
    const [gone] = await seed(t, [
      { at: [-72, 44], r: [0.001, 0.001], n: 8, zoom: 10, standing: 'listed', rowless: true },
    ]);
    await t.run((ctx) => ctx.db.delete(gone as Id<'waterBodies'>));
    const box = { minLng: -72.01, maxLng: -71.99, minLat: 43.99, maxLat: 44.01 };
    expect(await candidates(t, box, [])).toEqual(await reference(t, box, []));
    expect((await candidates(t, box, [])).bodies).toEqual([]);
  });
});

describe('the one writer', () => {
  test('inserts, leaves alone, patches, removes, and folds two rows into one', async () => {
    const t = harness();
    const [id] = await seed(t, [
      { at: [-72, 44], r: [0.001, 0.001], n: 8, zoom: 10, standing: 'listed', rowless: true },
    ]);
    const body = (await t.run((ctx) => ctx.db.get(id as Id<'waterBodies'>))) as Doc<'waterBodies'>;
    // The writer, its answer first checked against its dry-run twin's on the same rows.
    const sync = (b: Parameters<typeof syncWaterBodyShape>[2]) =>
      t.run(async (ctx) => {
        const would = await wouldSyncWaterBodyShape(ctx, body._id, b);
        const did = await syncWaterBodyShape(ctx, body._id, b);
        expect(would).toBe(did);
        return did;
      });
    const rows = () =>
      t.run((ctx) =>
        ctx.db
          .query('waterBodyShapes')
          .withIndex('by_body', (q) => q.eq('waterBodyId', body._id))
          .collect(),
      );
    expect(await sync(body)).toBe('inserted');
    expect(await sync(body)).toBe('same');
    expect(await sync({ ...body, name: 'Renamed' })).toBe('patched');
    expect((await rows())[0]?.name).toBe('Renamed');
    expect(await sync({ ...body, displayScore: 0.75 })).toBe('patched');
    expect((await rows())[0]).toMatchObject({ name: 'Pond 0', prominence: 0.75 });
    expect(await sync(null)).toBe('deleted');
    expect(await rows()).toEqual([]);
    expect(await sync(null)).toBe('same');
    // Two rows (never written so) fold to one, kept true.
    await t.run(async (ctx) => {
      await ctx.db.insert('waterBodyShapes', { waterBodyId: body._id, ...shapeOf(body) });
      await ctx.db.insert('waterBodyShapes', { waterBodyId: body._id, ...shapeOf(body) });
    });
    expect(await sync(body)).toBe('patched');
    expect(await rows()).toHaveLength(1);
    await t.run(async (ctx) => {
      await ctx.db.insert('waterBodyShapes', { waterBodyId: body._id, ...shapeOf(body) });
    });
    expect(await sync(null)).toBe('deleted');
    expect(await rows()).toEqual([]);
    await t.run(async (ctx) => {
      await ctx.db.insert('waterBodyShapes', { waterBodyId: body._id, ...shapeOf(body) });
      await ctx.db.insert('waterBodyShapes', { waterBodyId: body._id, ...shapeOf(body) });
    });
    // Folding a pair to nothing still says it deleted.
    expect(await sync(null)).toBe('deleted');
    await t.run(async (ctx) => {
      await ctx.db.insert('waterBodyShapes', { waterBodyId: body._id, ...shapeOf(body) });
      await syncWaterBodyCells(ctx, body._id, {
        bbox: body.bbox,
        minVisibleZoom: 10,
        listed: true,
        shape: body,
      });
    });
    expect(await rows()).toHaveLength(1);
  });

  test('a shape compares field by field: every field moves it', () => {
    const base = shapeOf({
      name: 'A',
      displayScore: 0.5,
      polygon: ring(-72, 44, 0.01, 0.01, 8) as never,
      bbox: { minLng: -72.01, maxLng: -71.99, minLat: 43.99, maxLat: 44.01 },
    });
    expect(sameShape(base, { ...base })).toBe(true);
    const moved: Partial<typeof base>[] = [
      { name: 'B' },
      { prominence: 0.6 },
      { bbox: { ...base.bbox, minLat: 43.98 } },
      { bbox: { ...base.bbox, minLng: -72.02 } },
      { bbox: { ...base.bbox, maxLat: 44.02 } },
      { bbox: { ...base.bbox, maxLng: -71.98 } },
      { stamp: 'other' },
      { vertexCount: 10 },
      { ring: base.ring.slice(1) },
      { ring: base.ring.map((p, i) => (i === 2 ? [p[0] as number, (p[1] as number) + 1e-9] : p)) },
      { ring: base.ring.map((p, i) => (i === 2 ? [p[0] as number] : p)) },
    ];
    for (const m of moved) expect(sameShape(base, { ...base, ...m })).toBe(false);
    const unscored = { name: 'A', polygon: ring(0, 0, 1, 1, 4) as never, bbox: base.bbox };
    expect(shapeOf(unscored).prominence).toBe(0);
  });
});

describe('the drift repair mends a row from the body it reads anyway', () => {
  test('a missing row, a row behind and a row for an unlisted body, each mended once', async () => {
    const t = harness();
    // The fourth body's row is right and stays so: three mended of four checked.
    const [missing, behind, unlisted] = await seed(
      t,
      Array.from({ length: 4 }, (_, k) => ({
        at: [-72 + k * 0.05, 44] as [number, number],
        r: [0.001, 0.001] as [number, number],
        n: 8,
        zoom: 10,
        standing: 'listed' as const,
      })),
    );
    await t.run(async (ctx) => {
      // Every body's facts row (the cell index made it), checked once so the repair reads the body.
      for (const r of await ctx.db.query('bodyGeoFacts').collect()) {
        await ctx.db.patch(r._id, { checkedAt: 1, computedAt: 1 });
      }
      await syncWaterBodyShape(ctx, missing as Id<'waterBodies'>, null);
      const row = await shapeRowOf(ctx, behind as Id<'waterBodies'>);
      if (row) await ctx.db.patch(row._id, { name: 'Stale Name' });
      // Unlisted as the reject unlists it — its cells gone — but its row left behind.
      const body = (await ctx.db.get(unlisted as Id<'waterBodies'>)) as Doc<'waterBodies'>;
      await ctx.db.patch(body._id, { reviewStatus: 'rejected' });
      await syncWaterBodyCells(ctx, body._id, {
        bbox: body.bbox,
        minVisibleZoom: 10,
        listed: false,
        shape: body,
      });
      await ctx.db.insert('waterBodyShapes', { waterBodyId: body._id, ...shapeOf(body) });
    });
    const first = await t.mutation(internal.bodyGeo.repairDrift, {});
    expect(first).toMatchObject({ checked: 4, shapesMended: 3, failed: 0 });
    const rows = await t.run(async (ctx) => ({
      missing: await shapeRowOf(ctx, missing as Id<'waterBodies'>),
      behind: await shapeRowOf(ctx, behind as Id<'waterBodies'>),
      unlisted: await shapeRowOf(ctx, unlisted as Id<'waterBodies'>),
      body: await ctx.db.get(missing as Id<'waterBodies'>),
    }));
    expect(rows.unlisted).toBeNull();
    expect(rows.behind?.name).toBe('Pond 1');
    expect(
      rows.missing && sameShape(shapeOfRow(rows.missing), shapeOf(rows.body as Doc<'waterBodies'>)),
    ).toBe(true);
    // A second lap over the same rows finds nothing to mend.
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('bodyGeoFacts').collect())
        await ctx.db.patch(r._id, { checkedAt: 1 });
    });
    expect(await t.mutation(internal.bodyGeo.repairDrift, {})).toMatchObject({ shapesMended: 0 });
  });
});

describe('a computation that finds a row behind its body mends it', () => {
  test('the attempt fails as a moved candidate always did; the next one reads the body as it is', async () => {
    const t = harness();
    const [a, b] = await seed(t, [
      { at: [-72, 44], r: [0.01, 0.01], n: 32, zoom: 8, score: 1, standing: 'listed' },
      { at: [-72 + 0.0201, 44], r: [0.0101, 0.01], n: 32, zoom: 8, score: 0.5, standing: 'listed' },
    ]);
    const ids = [a, b] as Id<'waterBodies'>[];
    await t.run((ctx) => markGeoStale(ctx, ids));
    await t.action(internal.bodyGeo.computeDue, {});
    // A's outline redrawn bare — its row left behind, as a writer that missed the shape would leave it.
    await t.run(async (ctx) => {
      await ctx.db.patch(ids[0] as Id<'waterBodies'>, { polygon: ring(-72, 44, 0.01, 0.01, 33) });
      await markGeoStale(ctx, [ids[1] as Id<'waterBodies'>]);
    });
    vi.setSystemTime(NOW + 1_000);
    const failed = await t.action(internal.bodyGeo.computeDue, {});
    expect(failed.failed).toBe(1);
    const mended = await t.run(async (ctx) => {
      const row = await shapeRowOf(ctx, ids[0] as Id<'waterBodies'>);
      const body = await ctx.db.get(ids[0] as Id<'waterBodies'>);
      return row !== null && body !== null && sameShape(shapeOfRow(row), shapeOf(body));
    });
    expect(mended).toBe(true);
    vi.setSystemTime(NOW + 10 * 60_000);
    await t.run((ctx) => markGeoStale(ctx, [ids[1] as Id<'waterBodies'>]));
    const next = await t.action(internal.bodyGeo.computeDue, {});
    expect(next.failed).toBe(0);
    const facts = await t.run((ctx) =>
      ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', ids[1] as Id<'waterBodies'>))
        .first(),
    );
    expect(facts?.neighbors?.map((n) => n.waterBodyId)).toEqual([ids[0]]);
  });

  test('the read-only check fails on a row behind its body and leaves it there to be seen', async () => {
    const t = harness();
    const [a, b] = (await seed(t, [
      { at: [-72, 44], r: [0.01, 0.01], n: 32, zoom: 8, score: 1, standing: 'listed' },
      { at: [-72 + 0.0201, 44], r: [0.0101, 0.01], n: 32, zoom: 8, score: 0.5, standing: 'listed' },
    ])) as [Id<'waterBodies'>, Id<'waterBodies'>];
    // A's outline redrawn bare — its row left behind, as a writer that missed the shape would leave it.
    await t.run((ctx) => ctx.db.patch(a, { polygon: ring(-72, 44, 0.01, 0.01, 33) }));
    const inStep = () =>
      t.run(async (ctx) => {
        const row = await shapeRowOf(ctx, a);
        const body = await ctx.db.get(a);
        return row !== null && body !== null && sameShape(shapeOfRow(row), shapeOf(body));
      });
    await expect(t.action(internal.bodyGeo.checkStored, { waterBodyIds: [b] })).rejects.toThrow(
      /a candidate moved/,
    );
    expect(await inStep()).toBe(false);
    // Put right for the suite's audit, as the drift repair would.
    await t.mutation(internal.bodyGeo.mendShapes, { waterBodyIds: [a] });
    expect(await inStep()).toBe(true);
  });

  test('mendShapes takes at most the candidates one computation tests', async () => {
    const t = harness();
    const ids = await seed(
      t,
      Array.from({ length: NEIGHBOR_TESTED + 2 }, (_, k) => ({
        at: [-72 + k * 0.01, 44] as [number, number],
        r: [0.001, 0.001] as [number, number],
        n: 6,
        zoom: 10,
        standing: 'listed' as const,
        rowless: true,
      })),
    );
    // The geo index's search tests up to `NEIGHBOR_TESTED` (the map's cells', twelve).
    expect(await t.mutation(internal.bodyGeo.mendShapes, { waterBodyIds: ids })).toEqual({
      mended: NEIGHBOR_TESTED,
    });
    expect(
      await t.mutation(internal.bodyGeo.mendShapes, { waterBodyIds: ids.slice(NEIGHBOR_TESTED) }),
    ).toEqual({
      mended: 2,
    });
  });
});

describe('the backfill', () => {
  const bodies = (k: number): Spec[] =>
    Array.from({ length: k }, (_, i) => ({
      at: [-72 + i * 0.01, 44] as [number, number],
      r: [0.001, 0.001] as [number, number],
      n: 6,
      zoom: 10,
      standing: 'listed' as const,
      rowless: true,
    }));

  test('dry, then real, then a no-op; an unlisted body’s row removed; the tally adds up', async () => {
    const t = harness();
    const ids = await seed(t, [
      ...bodies(4),
      { at: [-71, 44], r: [0.001, 0.001], n: 6, zoom: 10, standing: 'unlisted' },
    ]);
    const unlisted = ids[4] as Id<'waterBodies'>;
    await t.run(async (ctx) => {
      // One row already right, one behind, one left on the unlisted body.
      const right = (await ctx.db.get(ids[0] as Id<'waterBodies'>)) as Doc<'waterBodies'>;
      await syncWaterBodyShape(ctx, right._id, right);
      const behind = (await ctx.db.get(ids[1] as Id<'waterBodies'>)) as Doc<'waterBodies'>;
      await ctx.db.insert('waterBodyShapes', {
        waterBodyId: behind._id,
        ...shapeOf({ ...behind, name: 'Old' }),
      });
      const gone = (await ctx.db.get(unlisted)) as Doc<'waterBodies'>;
      await ctx.db.insert('waterBodyShapes', { waterBodyId: unlisted, ...shapeOf(gone) });
    });
    const count = () =>
      t.run(async (ctx) => (await ctx.db.query('waterBodyShapes').collect()).length);
    const expected = { examined: 5, inserted: 2, patched: 1, deleted: 1, same: 1, isDone: true };
    expect(await t.mutation(internal.bodyGeo.backfillShapes, { dryRun: true })).toEqual(expected);
    expect(await count()).toBe(3);
    expect(await t.mutation(internal.bodyGeo.backfillShapes, {})).toEqual(expected);
    expect(await count()).toBe(4);
    expect(await t.mutation(internal.bodyGeo.backfillShapes, {})).toEqual({
      examined: 5,
      inserted: 0,
      patched: 0,
      deleted: 0,
      same: 5,
      isDone: true,
    });
  });

  test('pages chain to the end, the tally riding along; a fractional or wild page size is clamped', async () => {
    const t = harness();
    const ids = await seed(t, bodies(5));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const first = await t.mutation(internal.bodyGeo.backfillShapes, { pageSize: 2.7 });
    expect(first).toMatchObject({ examined: 2, inserted: 2, isDone: false });
    await t.finishAllScheduledFunctions(() => {});
    expect(log).toHaveBeenCalledWith(
      'backfillShapes: examined 5, inserted 5, patched 0, deleted 0, same 0',
    );
    log.mockClear();
    await t.mutation(internal.bodyGeo.backfillShapes, { dryRun: true, pageSize: Number.NaN });
    expect(log).toHaveBeenCalledWith(
      'backfillShapes (dry run): examined 5, inserted 0, patched 0, deleted 0, same 5',
    );
    log.mockRestore();
    const rows = await t.run(async (ctx) => {
      const out: boolean[] = [];
      for (const id of ids) {
        const row = await shapeRowOf(ctx, id);
        const body = await ctx.db.get(id);
        out.push(row !== null && body !== null && sameShape(shapeOfRow(row), shapeOf(body)));
      }
      return out;
    });
    expect(rows).toEqual([true, true, true, true, true]);
  });

  test('a page stops at its byte budget, so a page of giants stays inside a mutation', async () => {
    const t = harness();
    // Each about a megabyte of outline: six rings of 8,000 points (a document holds at most 1 MiB).
    const giant = (k: number): Spec => ({
      at: [-72 + k, 44],
      r: [0.4, 0.4],
      n: 8_000,
      rings: 6,
      zoom: 6,
      standing: 'listed',
      rowless: true,
    });
    await seed(t, [giant(0)]);
    await seed(t, [giant(1)]);
    await seed(t, [giant(2)]);
    await seed(t, [giant(3)]);
    await seed(t, [giant(4)]);
    await seed(t, [giant(5)]);
    const first = await t.mutation(internal.bodyGeo.backfillShapes, {});
    expect(first.isDone).toBe(false);
    expect(first.examined).toBeLessThan(6);
    expect(first.examined).toBeGreaterThanOrEqual(1);
    expect(SHAPES_PAGE_BYTES).toBe(4 * 1024 * 1024);
    await t.finishAllScheduledFunctions(() => {});
    expect(
      await t.run(async (ctx) => (await ctx.db.query('waterBodyShapes').collect()).length),
    ).toBe(6);
  });
});
