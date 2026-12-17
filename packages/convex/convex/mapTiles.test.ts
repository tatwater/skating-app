/**
 * **The skater map's tiles, outlines and favorites** (B01-3x, D381–D384), against the read they replace.
 *
 * `mapTile` must hand each tile exactly the bodies the old viewport read (`bodiesCoveringBox`, which
 * `listInViewport` ran) hands that tile's box at that zoom — the same bodies, in the same order, each
 * cut by the one rule — rows present or missing (before the backfill), bodies unlisted, removed or
 * dormant, giants across many cells, ties in rank, the limit's edge. Then: a viewport's tiles together
 * hold every body the viewport read held; the outlines; one outline by stamp; the favorites; the
 * writer; the backfill; and what a tile reads once backfilled — map rows, never a body, so a body's
 * `summary` patch (every report, hazard, confirmation) cannot re-run it.
 */

import {
  type MapTileKey,
  mapRowFieldsOf,
  mapTileKeys,
  mapTileScanBox,
  OUTLINE_TILE_MAX_VERTICES,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { bodiesCoveringBox } from '../test/oldNearRead';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { syncWaterBodyCells } from './lib/cellIndex';
import {
  mapRowFor,
  mapRowOf,
  mapRowOfRow,
  outlineRowFor,
  syncWaterBodyMapRow,
  wouldSyncWaterBodyMapRow,
} from './lib/mapRows';
import schema from './schema';
import { MAP_TILE_LIMIT, mapRowsCoveringBox } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.UTC(2026, 11, 1);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** A closed polygon of `n` points around a center. */
function ring(cx: number, cy: number, rx: number, ry: number, n: number): Polygon {
  const pts: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  pts.push(pts[0] as number[]);
  return { type: 'Polygon', coordinates: [pts] };
}

type Spec = {
  at: [number, number];
  r: [number, number];
  n: number;
  zoom: number;
  standing?: 'listed' | 'unlisted';
  removed?: boolean;
  dormant?: boolean;
  /** A listed body whose map row and outlines the backfill hasn't written yet. */
  rowless?: boolean;
  name?: string;
};

/** Bodies as a write path leaves them, each as its spec says. */
async function seed(t: T, specs: readonly Spec[]): Promise<Id<'waterBodies'>[]> {
  return t.run(async (ctx) => {
    const ids: Id<'waterBodies'>[] = [];
    for (const [k, s] of specs.entries()) {
      const bbox = {
        minLng: s.at[0] - s.r[0],
        maxLng: s.at[0] + s.r[0],
        minLat: s.at[1] - s.r[1],
        maxLat: s.at[1] + s.r[1],
      };
      const id = await ctx.db.insert('waterBodies', {
        name: s.name ?? `Pond ${k}`,
        searchText: `Pond ${k}`,
        type: 'lakePond',
        source: 'osm',
        polygon: ring(s.at[0], s.at[1], s.r[0], s.r[1], s.n),
        bbox,
        centroid: { lat: s.at[1], lng: s.at[0] },
        surfaceAreaSqM: 1000 * (k + 1),
        states: ['VT'],
        dedupStatus: 'clean',
        createdAt: 0,
        minVisibleZoom: s.zoom,
        ...(s.standing === 'unlisted' ? { reviewStatus: 'rejected' as const } : {}),
        ...(s.removed ? { removedAt: 1, removalReason: 'landowner_request' as const } : {}),
        ...(s.dormant
          ? { dormant: { since: 1, reason: 'moderator' as const, note: 'A private note' } }
          : {}),
      });
      const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
      await syncWaterBodyCells(ctx, id, {
        bbox,
        minVisibleZoom: s.zoom,
        listed: s.standing !== 'unlisted',
        shape: body,
      });
      ids.push(id);
    }
    return ids;
  });
}

/** Map rows and outlines removed, as before the backfill (the audit is told: a fixture's own drift). */
async function dropRows(t: T, ids: readonly Id<'waterBodies'>[]) {
  (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true;
  await t.run(async (ctx) => {
    for (const id of ids) {
      const row = await mapRowFor(ctx, id);
      if (row !== null) await ctx.db.delete(row._id);
      for (const lod of ['coarse', 'full'] as const) {
        const o = await outlineRowFor(ctx, id, lod);
        if (o !== null) await ctx.db.delete(o._id);
      }
    }
  });
}

/** A corpus around Burlington: ponds, a few giants spanning many cells, some unlisted or rowless. */
const corpus = fc.array(
  fc.record({
    at: fc.tuple(
      fc.double({ min: -73.4, max: -72.9, noNaN: true }),
      fc.double({ min: 44.3, max: 44.7, noNaN: true }),
    ),
    giant: fc.boolean(),
    zoom: fc.integer({ min: 6, max: 16 }),
    standing: fc.constantFrom('listed', 'listed', 'listed', 'unlisted') as fc.Arbitrary<
      'listed' | 'unlisted'
    >,
    removed: fc.boolean(),
    rowless: fc.boolean(),
  }),
  { minLength: 1, maxLength: 24 },
);

describe('mapTile', () => {
  test('hands each tile exactly the old viewport read of its box, cut by the one rule', async () => {
    await fc.assert(
      fc.asyncProperty(
        corpus,
        fc.integer({ min: 6, max: 16 }),
        fc.double({ min: -73.4, max: -72.9, noNaN: true }),
        fc.double({ min: 44.3, max: 44.7, noNaN: true }),
        async (specs, zoom, lng, lat) => {
          const t = harness();
          const ids = await seed(
            t,
            specs.map((s) => ({
              at: s.at,
              r: s.giant ? [0.3, 0.2] : [0.002, 0.0015],
              n: s.giant ? 40 : 8,
              zoom: s.zoom,
              standing: s.standing,
              removed: s.removed,
            })),
          );
          await dropRows(
            t,
            ids.filter((_, i) => specs[i]?.rowless),
          );
          const [key] = mapTileKeys(
            { minLng: lng, maxLng: lng, minLat: lat, maxLat: lat },
            zoom,
          ) as [MapTileKey];
          const got = await t.query(api.mapTiles.mapTile, { tile: key });
          const want = await t.run(async (ctx) => {
            const { byId } = await bodiesCoveringBox(ctx, mapTileScanBox(key), {
              zoom: key.zoom,
              limit: MAP_TILE_LIMIT,
            });
            return [...byId.values()].map((b) => ({ id: b._id, ...mapRowOf(b) }));
          });
          expect(got.rows.map((r) => r.id)).toEqual(want.map((r) => r.id));
          for (const [i, row] of got.rows.entries()) {
            expect(row).toEqual(JSON.parse(JSON.stringify(want[i])));
          }
        },
      ),
      { numRuns: 25 },
    );
  }, 120_000);

  test("a viewport's tiles hold every body the viewport read held", async () => {
    const t = harness();
    const specs: Spec[] = Array.from({ length: 30 }, (_, k) => ({
      at: [-73.3 + (k % 6) * 0.07, 44.35 + Math.floor(k / 6) * 0.07],
      r: [0.004, 0.003],
      n: 8,
      zoom: 8 + (k % 7),
    }));
    specs.push({ at: [-73.15, 44.5], r: [0.25, 0.2], n: 60, zoom: 6, name: 'Champlain' });
    await seed(t, specs);
    for (const zoom of [8, 10, 12, 14]) {
      const viewport = { minLng: -73.32, maxLng: -72.95, minLat: 44.33, maxLat: 44.66 };
      const keys = mapTileKeys(viewport, zoom);
      const held = new Set<string>();
      for (const tile of keys) {
        for (const row of (await t.query(api.mapTiles.mapTile, { tile })).rows) held.add(row.id);
      }
      // The retired `listInViewport`'s walk over the viewport itself (signed out: no favorites).
      const old = await t.run(async (ctx) => [
        ...(await bodiesCoveringBox(ctx, viewport, { zoom, limit: MAP_TILE_LIMIT })).byId.keys(),
      ]);
      expect(old.length).toBeGreaterThan(0);
      for (const id of old) expect(held.has(id)).toBe(true);
    }
  });

  test('needs no sign-in, says nothing a signed-out visitor could not see, and refuses a bad key', async () => {
    const t = harness();
    await seed(t, [
      { at: [-73.2, 44.5], r: [0.01, 0.01], n: 8, zoom: 8, removed: true },
      { at: [-73.1, 44.5], r: [0.01, 0.01], n: 8, zoom: 8, dormant: true },
      { at: [-73.0, 44.5], r: [0.01, 0.01], n: 8, zoom: 8, standing: 'unlisted' },
    ]);
    const rows = [];
    for (const tile of mapTileKeys(
      { minLng: -73.2, maxLng: -73.0, minLat: 44.5, maxLat: 44.5 },
      8,
    )) {
      rows.push(...(await t.query(api.mapTiles.mapTile, { tile })).rows);
    }
    expect(rows.map((r) => r.standing).sort()).toEqual(['dormant', 'removed']);
    const text = JSON.stringify(rows);
    for (const secret of ['landowner', 'A private note', 'moderator', 'rejected', 'reviewStatus']) {
      expect(text).not.toContain(secret);
    }
    await expect(t.query(api.mapTiles.mapTile, { tile: { zoom: 5, x: 0, y: 0 } })).rejects.toThrow(
      /not a map tile/,
    );
    await expect(
      t.query(api.mapTiles.mapTile, { tile: { zoom: 10, x: 9999, y: 0 } }),
    ).rejects.toThrow(/not a map tile/);
  });

  test('once backfilled, a tile reads map rows and never a body', async () => {
    const t = harness();
    await seed(
      t,
      Array.from({ length: 12 }, (_, k) => ({
        at: [-73.2 + k * 0.01, 44.5] as [number, number],
        r: [0.002, 0.002] as [number, number],
        n: 8,
        zoom: 10,
      })),
    );
    const tiles = mapTileKeys({ minLng: -73.2, maxLng: -73.09, minLat: 44.5, maxLat: 44.5 }, 12);
    await t.run(async (ctx) => {
      const read: string[] = [];
      const get = ctx.db.get.bind(ctx.db);
      (ctx.db as { get: unknown }).get = async (...args: Parameters<typeof get>) => {
        read.push(String(args[0]));
        return get(...args);
      };
      const rows = [];
      for (const tile of tiles) {
        const box = mapTileScanBox(tile);
        rows.push(
          ...(await mapRowsCoveringBox(ctx, box, { zoom: 12, limit: MAP_TILE_LIMIT })).rows,
        );
      }
      expect(new Set(rows.map((r) => r.id)).size).toBe(12);
      expect(rows.every((r) => r.body === null)).toBe(true);
      expect(read).toEqual([]);
    });
  });
});

describe('mapOutlines', () => {
  test('coarse to z10, full from z11, a giant left to be fetched alone', async () => {
    const t = harness();
    const [pond, giant] = (await seed(t, [
      { at: [-73.2, 44.5], r: [0.01, 0.01], n: 60, zoom: 8 },
      { at: [-73.1, 44.5], r: [0.2, 0.2], n: OUTLINE_TILE_MAX_VERTICES + 10, zoom: 6 },
    ])) as [Id<'waterBodies'>, Id<'waterBodies'>];
    const point = { minLng: -73.2, maxLng: -73.2, minLat: 44.5, maxLat: 44.5 };
    const [coarseTile] = mapTileKeys(point, 10);
    const coarse = await t.query(api.mapTiles.mapOutlines, { tile: coarseTile as MapTileKey });
    expect(coarse.lod).toBe('coarse');
    const [fullTile] = mapTileKeys(point, 12);
    const full = await t.query(api.mapTiles.mapOutlines, { tile: fullTile as MapTileKey });
    expect(full.lod).toBe('full');
    const bodies = await t.run(async (ctx) => [await ctx.db.get(pond), await ctx.db.get(giant)]);
    const fullPond = full.outlines.find((o) => o.id === pond);
    expect(fullPond?.polygon).toEqual(bodies[0]?.polygon);
    expect(fullPond?.stamp).toBe(mapRowOf(bodies[0] as Doc<'waterBodies'>).stamp);
    // A ring of 60 at 1 km radius simplifies at 25 m: fewer points, every one the source's.
    const coarsePond = coarse.outlines.find((o) => o.id === pond);
    const coarseRing = ((coarsePond as { polygon: Polygon }).polygon.coordinates[0] ??
      []) as number[][];
    expect(coarseRing.length).toBeLessThan(61);
    // The giant is named, not carried, at the level it is too big for.
    expect(full.alone.map((a) => a.id)).toContain(giant);
    expect(full.outlines.map((o) => o.id)).not.toContain(giant);
  });

  test('before the backfill, cut from the body, the same as after', async () => {
    const t = harness();
    const [id] = await seed(t, [{ at: [-73.2, 44.5], r: [0.01, 0.01], n: 60, zoom: 8 }]);
    const [tile] = mapTileKeys({ minLng: -73.2, maxLng: -73.2, minLat: 44.5, maxLat: 44.5 }, 9);
    const after = await t.query(api.mapTiles.mapOutlines, { tile: tile as MapTileKey });
    await dropRows(t, [id as Id<'waterBodies'>]);
    const before = await t.query(api.mapTiles.mapOutlines, { tile: tile as MapTileKey });
    expect(before).toEqual(after);
  });
});

describe('outline', () => {
  test('ok under its stamp, moved under an old one, gone once unlisted', async () => {
    const t = harness();
    const [id] = (await seed(t, [{ at: [-73.2, 44.5], r: [0.01, 0.01], n: 12, zoom: 8 }])) as [
      Id<'waterBodies'>,
    ];
    const body = (await t.run((ctx) => ctx.db.get(id))) as Doc<'waterBodies'>;
    const { stamp } = mapRowOf(body);
    const ok = await t.query(api.mapTiles.outline, { id, stamp, lod: 'full' });
    expect(ok).toEqual({ status: 'ok', stamp, polygon: body.polygon });
    const moved = await t.query(api.mapTiles.outline, { id, stamp: 'old', lod: 'coarse' });
    expect(moved).toEqual({ status: 'moved', stamp });
    // Before the backfill, from the body.
    await dropRows(t, [id]);
    expect(await t.query(api.mapTiles.outline, { id, stamp, lod: 'full' })).toEqual(ok);
    expect(await t.query(api.mapTiles.outline, { id, stamp: 'old', lod: 'full' })).toEqual(moved);
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { reviewStatus: 'rejected' });
      await syncWaterBodyCells(ctx, id, {
        bbox: body.bbox,
        minVisibleZoom: 8,
        listed: false,
        shape: { ...body, reviewStatus: 'rejected' },
      });
    });
    expect(await t.query(api.mapTiles.outline, { id, stamp, lod: 'full' })).toEqual({
      status: 'gone',
    });
  });
});

describe('the writer', () => {
  test('inserts, leaves alone, patches without touching the outlines, rewrites them on a new stamp, deletes', async () => {
    const t = harness();
    const [id] = (await seed(t, [{ at: [-73.2, 44.5], r: [0.01, 0.01], n: 12, zoom: 8 }])) as [
      Id<'waterBodies'>,
    ];
    await t.run(async (ctx) => {
      const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
      const outlines = async () =>
        Promise.all((['coarse', 'full'] as const).map((lod) => outlineRowFor(ctx, id, lod)));
      const first = await outlines();
      expect(await syncWaterBodyMapRow(ctx, id, body)).toEqual({ did: 'same', outlines: false });
      expect(await wouldSyncWaterBodyMapRow(ctx, id, body)).toEqual({
        did: 'same',
        outlines: false,
      });

      const reclassed = { ...body, type: 'reservoir' as const };
      expect(await wouldSyncWaterBodyMapRow(ctx, id, reclassed)).toEqual({
        did: 'patched',
        outlines: false,
      });
      expect(await syncWaterBodyMapRow(ctx, id, reclassed)).toEqual({
        did: 'patched',
        outlines: false,
      });
      const kept = await outlines();
      expect(kept.map((o) => o?._id)).toEqual(first.map((o) => o?._id));
      expect(kept.map((o) => o?._creationTime)).toEqual(first.map((o) => o?._creationTime));

      const redrawn = { ...reclassed, polygon: ring(-73.2, 44.5, 0.011, 0.01, 14) as never };
      expect(await wouldSyncWaterBodyMapRow(ctx, id, redrawn)).toEqual({
        did: 'patched',
        outlines: true,
      });
      expect(await syncWaterBodyMapRow(ctx, id, redrawn)).toEqual({
        did: 'patched',
        outlines: true,
      });
      const after = await outlines();
      const row = (await mapRowFor(ctx, id)) as Doc<'waterBodyMapRows'>;
      expect(after.every((o) => o?.stamp === row.stamp)).toBe(true);
      expect(after[1]?.polygon).toEqual(redrawn.polygon);
      expect(mapRowOfRow(row)).toEqual(
        JSON.parse(JSON.stringify(mapRowFieldsOf(redrawn, { ...mapRowOf(redrawn) }))),
      );

      expect(await wouldSyncWaterBodyMapRow(ctx, id, null)).toEqual({
        did: 'deleted',
        outlines: true,
      });
      expect(await syncWaterBodyMapRow(ctx, id, null)).toEqual({ did: 'deleted', outlines: true });
      expect(await mapRowFor(ctx, id)).toBeNull();
      expect((await outlines()).every((o) => o === null)).toBe(true);
      expect(await syncWaterBodyMapRow(ctx, id, null)).toEqual({ did: 'same', outlines: false });
      // Put back as the body still is, so the audit finds it true.
      await syncWaterBodyMapRow(ctx, id, body);
    });
  });

  test('folds a second row and a second outline into one', async () => {
    const t = harness();
    const [id] = (await seed(t, [{ at: [-73.2, 44.5], r: [0.01, 0.01], n: 12, zoom: 8 }])) as [
      Id<'waterBodies'>,
    ];
    await t.run(async (ctx) => {
      const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
      const row = (await mapRowFor(ctx, id)) as Doc<'waterBodyMapRows'>;
      const { _id, _creationTime, ...copy } = row;
      await ctx.db.insert('waterBodyMapRows', copy);
      expect(await syncWaterBodyMapRow(ctx, id, body)).toEqual({ did: 'patched', outlines: false });
      const rows = await ctx.db
        .query('waterBodyMapRows')
        .withIndex('by_body', (q) => q.eq('waterBodyId', id))
        .collect();
      expect(rows).toHaveLength(1);
      const o = (await outlineRowFor(ctx, id, 'full')) as Doc<'waterBodyOutlines'>;
      const { _id: oid, _creationTime: oc, ...ocopy } = o;
      await ctx.db.insert('waterBodyOutlines', { ...ocopy, stamp: 'stale' });
      await ctx.db.patch(row._id, { stamp: 'stale' });
      expect((await syncWaterBodyMapRow(ctx, id, body)).outlines).toBe(true);
      const fulls = await ctx.db
        .query('waterBodyOutlines')
        .withIndex('by_body_lod', (q) => q.eq('waterBodyId', id).eq('lod', 'full'))
        .collect();
      expect(fulls).toHaveLength(1);
    });
  });
});

const NOTIF_PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: false,
  greatReportNearby: false,
  moderatorDecision: false,
  supportEmailReceived: false,
};

describe('the favorites', () => {
  async function viewer(t: T, favorites: Id<'waterBodies'>[], who = 'fav') {
    const subject = `user|${who}`;
    await t.run(async (ctx) => {
      const profileId = await ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: who,
        username: who,
        driveTimePrefMinutes: 60,
        profileVisibility: 'public' as const,
        notificationPrefs: NOTIF_PREFS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'member' as const,
        status: 'active' as const,
        createdAt: 0,
      });
      for (const waterBodyId of favorites) {
        await ctx.db.insert('waterBodyFavorites', { userId: profileId, waterBodyId, createdAt: 0 });
      }
    });
    return t.withIdentity({ subject });
  }

  test('pinned at every zoom, a dormant one kept, a removed one not, a merged one followed', async () => {
    const t = harness();
    const [pinned, dormant, removed, survivor, loser] = (await seed(t, [
      { at: [-73.2, 44.5], r: [0.001, 0.001], n: 8, zoom: 14 },
      { at: [-73.1, 44.5], r: [0.001, 0.001], n: 8, zoom: 16, dormant: true },
      { at: [-73.0, 44.5], r: [0.001, 0.001], n: 8, zoom: 16, removed: true },
      { at: [-72.9, 44.5], r: [0.001, 0.001], n: 8, zoom: 12 },
      { at: [-72.9, 44.5], r: [0.001, 0.001], n: 8, zoom: 12 },
    ])) as Id<'waterBodies'>[];
    await t.run(async (ctx) => {
      const body = (await ctx.db.get(loser as Id<'waterBodies'>)) as Doc<'waterBodies'>;
      await ctx.db.patch(body._id, {
        dedupStatus: 'merged',
        mergedIntoId: survivor as Id<'waterBodies'>,
      });
      await syncWaterBodyCells(ctx, body._id, {
        bbox: body.bbox,
        minVisibleZoom: 12,
        listed: false,
        shape: { ...body, dedupStatus: 'merged' },
      });
    });
    const asViewer = await viewer(t, [
      pinned,
      dormant,
      removed,
      loser,
      survivor,
    ] as Id<'waterBodies'>[]);
    const rows = await asViewer.query(api.waterBodyFavorites.mapRowsForUser, {});
    expect(rows.map((r) => r.id).sort()).toEqual([pinned, dormant, survivor].sort());
    expect(await t.query(api.waterBodyFavorites.mapRowsForUser, {})).toEqual([]);
  });
  test('a bay favorite counts only while the bay is listed, as the favorites list has it', async () => {
    const t = harness();
    const [withLiveBay, withDelistedBay] = (await seed(t, [
      { at: [-73.2, 44.5], r: [0.01, 0.01], n: 8, zoom: 12 },
      { at: [-73.1, 44.5], r: [0.01, 0.01], n: 8, zoom: 12 },
    ])) as Id<'waterBodies'>[];
    const asViewer = await viewer(t, []);
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query('profiles')
        .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', 'user|fav'))
        .unique();
      if (!profile) throw new Error('no viewer');
      for (const [waterBodyId, removedAt] of [
        [withLiveBay, undefined],
        [withDelistedBay, 5],
      ] as const) {
        const body = (await ctx.db.get(waterBodyId as Id<'waterBodies'>)) as Doc<'waterBodies'>;
        const subAreaId = await ctx.db.insert('waterBodySubAreas', {
          waterBodyId: body._id,
          name: 'A Bay',
          searchText: 'A Bay',
          polygon: body.polygon,
          bbox: body.bbox,
          centroid: body.centroid,
          surfaceAreaSqM: 1000,
          displayScore: 0,
          minVisibleZoom: 10,
          createdByUserId: profile._id,
          createdAt: 0,
          updatedAt: 0,
          ...(removedAt === undefined ? {} : { removedAt }),
        });
        await ctx.db.insert('waterBodyFavorites', {
          userId: profile._id,
          waterBodyId: body._id,
          subAreaId,
          createdAt: 0,
        });
      }
    });
    const rows = await asViewer.query(api.waterBodyFavorites.mapRowsForUser, {});
    expect(rows.map((r) => r.id)).toEqual([withLiveBay]);
    const listed = await asViewer.query(api.waterBodyFavorites.listForUser, {});
    expect(listed.map((f) => f.waterBodyId)).toEqual([withLiveBay]);
  });

  test("a viewer's rows are their own favorites, never another person's", async () => {
    const t = harness();
    const [mine, theirs] = (await seed(t, [
      { at: [-73.2, 44.5], r: [0.001, 0.001], n: 8, zoom: 12 },
      { at: [-73.1, 44.5], r: [0.001, 0.001], n: 8, zoom: 12 },
    ])) as Id<'waterBodies'>[];
    const asMe = await viewer(t, [mine as Id<'waterBodies'>], 'me');
    const asThem = await viewer(t, [theirs as Id<'waterBodies'>], 'them');
    expect((await asMe.query(api.waterBodyFavorites.mapRowsForUser, {})).map((r) => r.id)).toEqual([
      mine,
    ]);
    expect(
      (await asThem.query(api.waterBodyFavorites.mapRowsForUser, {})).map((r) => r.id),
    ).toEqual([theirs]);
  });
});

describe('tileReadStats', () => {
  test("counts a tile's bodies and reads, and the bodies still read whole", async () => {
    const t = harness();
    await seed(
      t,
      Array.from({ length: 4 }, (_, k) => ({
        at: [-73.2 + k * 0.01, 44.5] as [number, number],
        r: [0.002, 0.002] as [number, number],
        n: 8,
        zoom: 10,
      })),
    );
    const [tile] = mapTileKeys({ minLng: -73.2, maxLng: -73.17, minLat: 44.5, maxLat: 44.5 }, 12);
    const stats = await t.query(internal.mapTiles.tileReadStats, { tile: tile as MapTileKey });
    const rows = (await t.query(api.mapTiles.mapTile, { tile: tile as MapTileKey })).rows;
    expect(stats.bodies).toBe(rows.length);
    expect(stats.bodies).toBeGreaterThan(0);
    expect(stats.approxDocumentReads).toBe(stats.cellRowsRead + stats.bodies);
    expect(stats.truncated).toBe(false);
  });
});

describe('the backfill', () => {
  test('dry, real, then a no-op re-run, paged', async () => {
    const t = harness();
    const ids = await seed(
      t,
      Array.from({ length: 5 }, (_, k) => ({
        at: [-73.2 + k * 0.01, 44.5] as [number, number],
        r: [0.002, 0.002] as [number, number],
        n: 8,
        zoom: 10,
      })),
    );
    await seed(t, [{ at: [-73, 44.5], r: [0.002, 0.002], n: 8, zoom: 10, standing: 'unlisted' }]);
    await dropRows(t, ids.slice(0, 3));
    const run = async (dryRun: boolean) => {
      await t.mutation(internal.bodyGeo.backfillMapRows, { dryRun, pageSize: 2 });
      await t.finishAllScheduledFunctions(() => {});
      const log = logSpy.mock.calls
        .map((c) => String(c[0]))
        .filter((l) => l.startsWith('backfillMapRows'));
      return log[log.length - 1] as string;
    };
    const logSpy = vi.spyOn(console, 'log');
    expect(await run(true)).toMatch(
      /backfillMapRows \(dry run\): examined 6, inserted 3, patched 0, deleted 0, same 3, outlines 3/,
    );
    expect(
      await t.run(async (ctx) => (await ctx.db.query('waterBodyMapRows').collect()).length),
    ).toBe(2);
    expect(await run(false)).toMatch(
      /backfillMapRows: examined 6, inserted 3, patched 0, deleted 0, same 3, outlines 3, bytesRead \d+, bytesWritten \d+/,
    );
    expect(await run(false)).toMatch(/inserted 0, patched 0, deleted 0, same 6, outlines 0/);
    (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = false;
    logSpy.mockRestore();
  });
});
