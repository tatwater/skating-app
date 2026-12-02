/**
 * **The geo index's one writer** (`lib/geoCells.ts` `syncGeoCells`): a body's `waterBodyGeoCells` rows
 * made to say its box — the cells `geoCellsFor` names at its size rung, each carrying the box — or none
 * for `null`; written through the shape writer on every path that moves a box or a listing; and mended
 * by the drift repair when a row is wrong. The backfill and the audit are `geoIndexBackfill.test.ts`'s.
 */

import { type BBox, geoCellsFor } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { syncWaterBodyCells } from './lib/cellIndex';
import { GEO_ROWS_TAKE, planGeoCells, syncGeoCells, wouldSyncGeoCells } from './lib/geoCells';
import schema from './schema';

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

const rect = (b: BBox): Polygon => ({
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
});

const around = (lng: number, lat: number, r: number): BBox => ({
  minLng: lng - r,
  maxLng: lng + r,
  minLat: lat - r,
  maxLat: lat + r,
});

/**
 * A listed body inserted bare — no cells, so the suite's audit passes over it (a fixture's own write)
 * and the writer can be driven with any box.
 */
const bareBody = (ctx: MutationCtx, bbox: BBox) =>
  ctx.db.insert('waterBodies', {
    name: 'Bare Pond',
    searchText: 'bare pond',
    type: 'lakePond',
    source: 'osm',
    polygon: rect(bbox),
    bbox,
    centroid: { lat: (bbox.minLat + bbox.maxLat) / 2, lng: (bbox.minLng + bbox.maxLng) / 2 },
    states: ['VT'],
    dedupStatus: 'clean',
    createdAt: NOW,
    minVisibleZoom: 10,
  });

/** A body as a write path makes one: inserted, then cell-synced (which runs the shape writer). */
async function seedBody(t: T, bbox: BBox, name = 'Pond'): Promise<Id<'waterBodies'>> {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert('waterBodies', {
      name,
      searchText: name.toLowerCase(),
      type: 'lakePond',
      source: 'osm',
      polygon: rect(bbox),
      bbox,
      centroid: { lat: (bbox.minLat + bbox.maxLat) / 2, lng: (bbox.minLng + bbox.maxLng) / 2 },
      states: ['VT'],
      dedupStatus: 'clean',
      createdAt: NOW,
      minVisibleZoom: 10,
    });
    await resync(ctx, id);
    return id;
  });
}

/** Re-cell a body as it now stands — the cell sync every body write path ends in. */
async function resync(ctx: MutationCtx, id: Id<'waterBodies'>): Promise<void> {
  const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
  await syncWaterBodyCells(ctx, id, {
    bbox: body.bbox,
    minVisibleZoom: body.minVisibleZoom ?? 10,
    listed: body.reviewStatus !== 'rejected' && body.removedAt === undefined,
    shape: body,
  });
}

const key = (c: { z: number; x: number; y: number }) => `${c.z}/${c.x}/${c.y}`;

const rowsOf = (ctx: MutationCtx, id: Id<'waterBodies'>) =>
  ctx.db
    .query('waterBodyGeoCells')
    .withIndex('by_body', (q) => q.eq('waterBodyId', id))
    .collect();

/** Whether a body's rows are exactly `geoCellsFor(bbox)`, one each, each carrying `bbox` (none: `null`). */
function rowsSay(rows: Doc<'waterBodyGeoCells'>[], bbox: BBox | null): boolean {
  const want = (bbox === null ? [] : geoCellsFor(bbox)).map(key).sort();
  const got = rows.map(key).sort();
  if (want.join(' ') !== got.join(' ')) return false;
  return (
    bbox === null ||
    rows.every(
      (r) =>
        r.bbox.minLat === bbox.minLat &&
        r.bbox.minLng === bbox.minLng &&
        r.bbox.maxLat === bbox.maxLat &&
        r.bbox.maxLng === bbox.maxLng,
    )
  );
}

describe('the writer', () => {
  test('inserts a body’s cells with its box, then writes nothing when they agree', async () => {
    const t = harness();
    const box = around(-72.3, 44.2, 0.004);
    await t.run(async (ctx) => {
      const id = await bareBody(ctx, box);
      const n = geoCellsFor(box).length;
      expect(await wouldSyncGeoCells(ctx, id, box)).toEqual({
        inserted: n,
        deleted: 0,
        patched: 0,
      });
      expect(await syncGeoCells(ctx, id, box)).toEqual({ inserted: n, deleted: 0, patched: 0 });
      expect(rowsSay(await rowsOf(ctx, id), box)).toBe(true);
      // Idempotent, a box with its keys in another order included.
      const reordered = {
        maxLng: box.maxLng,
        minLat: box.minLat,
        minLng: box.minLng,
        maxLat: box.maxLat,
      };
      expect(await syncGeoCells(ctx, id, reordered)).toEqual({
        inserted: 0,
        deleted: 0,
        patched: 0,
      });
      expect(await wouldSyncGeoCells(ctx, id, box)).toEqual({
        inserted: 0,
        deleted: 0,
        patched: 0,
      });
    });
  });

  test('a box moved within the same cells patches the box on each row and nothing else', async () => {
    const t = harness();
    // Well inside one z16 cell (0.0055°): a small nudge keeps the rung and the cell.
    const box = around(-72.30275, 44.20275, 0.0004);
    const moved = { ...box, maxLng: box.maxLng + 0.0001 };
    await t.run(async (ctx) => {
      const id = await bareBody(ctx, box);
      await syncGeoCells(ctx, id, box);
      const before = await rowsOf(ctx, id);
      expect(geoCellsFor(moved).map(key)).toEqual(geoCellsFor(box).map(key));
      expect(await wouldSyncGeoCells(ctx, id, moved)).toEqual({
        inserted: 0,
        deleted: 0,
        patched: before.length,
      });
      expect(await syncGeoCells(ctx, id, moved)).toEqual({
        inserted: 0,
        deleted: 0,
        patched: before.length,
      });
      const after = await rowsOf(ctx, id);
      expect(after.map((r) => r._id)).toEqual(before.map((r) => r._id));
      expect(rowsSay(after, moved)).toBe(true);
    });
  });

  test('a move across cells deletes the gone and inserts the new; a rung change too', async () => {
    const t = harness();
    const box = around(-72.3, 44.2, 0.0004);
    const far = around(-71.6, 43.9, 0.0004);
    const big = around(-71.6, 43.9, 0.05);
    await t.run(async (ctx) => {
      const id = await bareBody(ctx, box);
      await syncGeoCells(ctx, id, box);
      const n = geoCellsFor(box).length;
      const m = geoCellsFor(far).length;
      expect(await syncGeoCells(ctx, id, far)).toEqual({ inserted: m, deleted: n, patched: 0 });
      expect(rowsSay(await rowsOf(ctx, id), far)).toBe(true);
      // A rung change: the same center, a box a hundred times wider.
      expect(geoCellsFor(big)[0]?.z).toBeLessThan(geoCellsFor(far)[0]?.z ?? 0);
      const did = await syncGeoCells(ctx, id, big);
      expect(did.deleted).toBe(m);
      expect(did.inserted).toBe(geoCellsFor(big).length);
      expect(rowsSay(await rowsOf(ctx, id), big)).toBe(true);
    });
  });

  test('a box filed under more cells than a sync reads back is refused, and nothing is written', async () => {
    const t = harness();
    const box = around(-72.3, 44.2, 0.004);
    // A broken outline's box: a stray vertex near the equator makes it ~45° × 75° (z6, > 64 cells).
    const wild: BBox = { minLng: -75, maxLng: -0.5, minLat: 0.5, maxLat: 45 };
    expect(geoCellsFor(wild).length).toBeGreaterThan(GEO_ROWS_TAKE);
    await t.run(async (ctx) => {
      const id = await bareBody(ctx, box);
      await syncGeoCells(ctx, id, box);
      await expect(syncGeoCells(ctx, id, wild)).rejects.toThrow(/refused rather than filed/);
      await expect(wouldSyncGeoCells(ctx, id, wild)).rejects.toThrow(/refused rather than filed/);
      expect(rowsSay(await rowsOf(ctx, id), box)).toBe(true);
    });
  });

  test('null removes every row; the box again brings them back', async () => {
    const t = harness();
    const box = around(-72.3, 44.2, 0.004);
    await t.run(async (ctx) => {
      const id = await bareBody(ctx, box);
      await syncGeoCells(ctx, id, box);
      const n = (await rowsOf(ctx, id)).length;
      expect(await wouldSyncGeoCells(ctx, id, null)).toEqual({
        inserted: 0,
        deleted: n,
        patched: 0,
      });
      expect(await syncGeoCells(ctx, id, null)).toEqual({ inserted: 0, deleted: n, patched: 0 });
      expect(await rowsOf(ctx, id)).toEqual([]);
      expect(await syncGeoCells(ctx, id, null)).toEqual({ inserted: 0, deleted: 0, patched: 0 });
      await syncGeoCells(ctx, id, box);
      expect(rowsSay(await rowsOf(ctx, id), box)).toBe(true);
    });
  });

  test('a second row for one cell (never written so) is folded into one', async () => {
    const t = harness();
    const box = around(-72.3, 44.2, 0.0004);
    await t.run(async (ctx) => {
      const id = await bareBody(ctx, box);
      await syncGeoCells(ctx, id, box);
      const [first] = await rowsOf(ctx, id);
      if (!first) throw new Error('no row');
      await ctx.db.insert('waterBodyGeoCells', {
        waterBodyId: id,
        z: first.z,
        x: first.x,
        y: first.y,
        bbox: first.bbox,
      });
      expect(await wouldSyncGeoCells(ctx, id, box)).toEqual({
        inserted: 0,
        deleted: 1,
        patched: 0,
      });
      expect(await syncGeoCells(ctx, id, box)).toEqual({ inserted: 0, deleted: 1, patched: 0 });
      const rows = await rowsOf(ctx, id);
      expect(rowsSay(rows, box)).toBe(true);
      expect(rows.map((r) => r._id)).toContain(first._id);
    });
  });

  test('the plan folds a duplicate before it diffs, and patches only kept rows', () => {
    const box = around(-72.3, 44.2, 0.0004);
    const [cell] = geoCellsFor(box);
    if (!cell) throw new Error('no cell');
    const row = (id: string, c: { z: number; x: number; y: number }, b: BBox) =>
      ({ _id: id, _creationTime: 0, waterBodyId: 'b', ...c, bbox: b }) as Doc<'waterBodyGeoCells'>;
    const stale = { ...box, minLat: box.minLat - 1e-9 };
    const plan = planGeoCells(
      [row('a', cell, stale), row('b', cell, stale), row('c', { ...cell, x: cell.x + 5 }, box)],
      box,
    );
    expect(plan.remove.map((r) => r._id).sort()).toEqual(['b', 'c']);
    expect(plan.patch.map((r) => r._id)).toEqual(['a']);
    expect(plan.insert).toEqual(geoCellsFor(box).filter((c) => key(c) !== key(cell)));
  });
});

describe('the stored rows are always the last box’s cells (fast-check)', () => {
  // Boxes from a pond to a Champlain, nudges inside a cell, jumps across the state, and listing flips.
  const boxArb = fc
    .record({
      lng: fc.double({ min: -73.5, max: -71.5, noNaN: true }),
      lat: fc.double({ min: 42.8, max: 45, noNaN: true }),
      w: fc.oneof(
        fc.double({ min: 1e-5, max: 0.003, noNaN: true }),
        fc.double({ min: 0.003, max: 0.2, noNaN: true }),
        fc.double({ min: 0.2, max: 3, noNaN: true }),
      ),
      h: fc.double({ min: 1e-5, max: 0.2, noNaN: true }),
    })
    .map(({ lng, lat, w, h }) => ({ minLng: lng, maxLng: lng + w, minLat: lat, maxLat: lat + h }));
  const op = fc.oneof(
    { weight: 3, arbitrary: boxArb.map((box) => ({ kind: 'box' as const, box })) },
    {
      weight: 3,
      arbitrary: fc
        .tuple(
          fc.double({ min: -1e-6, max: 1e-6, noNaN: true }),
          fc.double({ min: -1e-6, max: 1e-6, noNaN: true }),
        )
        .map(([dx, dy]) => ({ kind: 'nudge' as const, dx, dy })),
    },
    { weight: 1, arbitrary: fc.constant({ kind: 'unlist' as const }) },
    { weight: 1, arbitrary: fc.constant({ kind: 'relist' as const }) },
  );

  test('for any body and any sequence of moves and listing flips', async () => {
    const t = harness();
    await fc.assert(
      fc.asyncProperty(boxArb, fc.array(op, { minLength: 1, maxLength: 8 }), async (start, ops) => {
        await t.run(async (ctx) => {
          const id = await bareBody(ctx, start);
          let box = start;
          let listed = true;
          for (const o of ops) {
            if (o.kind === 'box') box = o.box;
            else if (o.kind === 'nudge')
              box = {
                ...box,
                maxLng: box.maxLng + Math.abs(o.dx),
                maxLat: box.maxLat + Math.abs(o.dy),
              };
            else listed = o.kind === 'relist';
            const want = listed ? box : null;
            const would = await wouldSyncGeoCells(ctx, id, want);
            expect(await syncGeoCells(ctx, id, want)).toEqual(would);
            expect(rowsSay(await rowsOf(ctx, id), want)).toBe(true);
            expect(await wouldSyncGeoCells(ctx, id, want)).toEqual({
              inserted: 0,
              deleted: 0,
              patched: 0,
            });
          }
          // Out of the way of the next run: none of its rows left behind.
          await syncGeoCells(ctx, id, null);
          await ctx.db.delete(id);
        });
      }),
      { numRuns: 60 },
    );
  }, 300_000);
});

describe('every write path reaches the writer through the shape writer', () => {
  test('a body created, moved, rejected and restored keeps its rows with it', async () => {
    const t = harness();
    const box = around(-72.3, 44.2, 0.004);
    const id = await seedBody(t, box);
    const rows = () => t.run((ctx) => rowsOf(ctx, id));
    expect(rowsSay(await rows(), box)).toBe(true);
    const moved = around(-72.1, 44.4, 0.02);
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { bbox: moved, polygon: rect(moved) });
      await resync(ctx, id);
    });
    expect(rowsSay(await rows(), moved)).toBe(true);
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { reviewStatus: 'rejected' });
      await resync(ctx, id);
    });
    expect(await rows()).toEqual([]);
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { reviewStatus: undefined });
      await resync(ctx, id);
    });
    expect(rowsSay(await rows(), moved)).toBe(true);
  });
});

describe('the drift repair mends a geo row from the body it reads anyway', () => {
  test('a row with a stale box, a missing row and a stray row for an unlisted body', async () => {
    const t = harness();
    const [boxed, missing, unlisted] = [
      await seedBody(t, around(-72.3, 44.2, 0.004), 'Boxed'),
      await seedBody(t, around(-72.0, 44.2, 0.004), 'Missing'),
      await seedBody(t, around(-71.7, 44.2, 0.004), 'Unlisted'),
    ];
    await t.run(async (ctx) => {
      // Every facts row checked long ago, so the repair reads each body.
      for (const r of await ctx.db.query('bodyGeoFacts').collect()) {
        await ctx.db.patch(r._id, { checkedAt: 1, computedAt: 1 });
      }
      const [a] = await rowsOf(ctx, boxed);
      if (a) await ctx.db.patch(a._id, { bbox: { ...a.bbox, maxLat: a.bbox.maxLat + 0.5 } });
      for (const r of await rowsOf(ctx, missing)) await ctx.db.delete(r._id);
      await ctx.db.patch(unlisted, { reviewStatus: 'rejected' });
      await resync(ctx, unlisted);
      const body = (await ctx.db.get(unlisted)) as Doc<'waterBodies'>;
      for (const c of geoCellsFor(body.bbox)) {
        await ctx.db.insert('waterBodyGeoCells', { waterBodyId: unlisted, ...c, bbox: body.bbox });
      }
    });
    await t.mutation(internal.bodyGeo.repairDrift, {});
    const after = await t.run(async (ctx) => ({
      boxed: rowsSay(
        await rowsOf(ctx, boxed),
        ((await ctx.db.get(boxed)) as Doc<'waterBodies'>).bbox,
      ),
      missing: rowsSay(
        await rowsOf(ctx, missing),
        ((await ctx.db.get(missing)) as Doc<'waterBodies'>).bbox,
      ),
      unlisted: (await rowsOf(ctx, unlisted)).length,
    }));
    expect(after).toEqual({ boxed: true, missing: true, unlisted: 0 });
  });
});
