/**
 * **The shape rows kept true** (D359): the one writer, the drift repair's mend, the mend a computation
 * makes when it finds a row behind, and the backfill. (The search the rows were first cut for, over
 * the map's cells, went with the narrow, Ma213; the geo index's search reads them in `geoSearch.test`.)
 */

import { cellsCovering, indexLevelFor, NEIGHBOR_TESTED } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { SHAPES_PAGE_BYTES } from './bodyGeo';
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
    expect(await sync(body)).toBe('patched');
    // No score moves a row (the prominence the old search ranked by went with it, Ma213); a row still
    // holding one from before the narrow reads the same, and its backfill unsets it.
    const rescored: Doc<'waterBodies'> = { ...body, displayScore: 0.75 };
    expect(await sync(rescored)).toBe('same');
    await t.run(async (ctx) => {
      const [row] = await ctx.db
        .query('waterBodyShapes')
        .withIndex('by_body', (q) => q.eq('waterBodyId', body._id))
        .collect();
      await ctx.db.patch((row as Doc<'waterBodyShapes'>)._id, { prominence: 0.75 });
    });
    expect(await sync(body)).toBe('same');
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
      polygon: ring(-72, 44, 0.01, 0.01, 8) as never,
      bbox: { minLng: -72.01, maxLng: -71.99, minLat: 43.99, maxLat: 44.01 },
    });
    expect(sameShape(base, { ...base })).toBe(true);
    const moved: Partial<typeof base>[] = [
      { name: 'B' },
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
    expect(base).not.toHaveProperty('prominence');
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

describe('the mend a computation asks for', () => {
  // The geo search's own cases — a stamp moved between its reads, a tested candidate with no row —
  // are `geoSearch.test`'s.
  test('the read-only check fails on a row behind its body and leaves it there to be seen', async () => {
    const t = harness();
    const [a, b] = (await seed(t, [
      { at: [-72, 44], r: [0.01, 0.01], n: 32, zoom: 8, score: 1, standing: 'listed' },
      { at: [-72 + 0.0201, 44], r: [0.0101, 0.01], n: 32, zoom: 8, score: 0.5, standing: 'listed' },
    ])) as [Id<'waterBodies'>, Id<'waterBodies'>];
    const inStep = () =>
      t.run(async (ctx) => {
        const row = await shapeRowOf(ctx, a);
        const body = await ctx.db.get(a);
        return row !== null && body !== null && sameShape(shapeOfRow(row), shapeOf(body));
      });
    // In step, the check reads A as B's neighbor.
    const [fine] = await t.action(internal.bodyGeo.checkStored, { waterBodyIds: [b] });
    expect(fine?.status).toBe('not computed');
    // A's outline redrawn bare — its shape row and outline rows left behind together, as a writer that
    // skipped the one writer would leave them, so the two still agree with each other.
    await t.run((ctx) => ctx.db.patch(a, { polygon: ring(-72, 44, 0.01, 0.01, 33) }));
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
