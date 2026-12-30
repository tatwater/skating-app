import {
  AUTOMERGE_MIN_FOOTPRINT_IOU,
  DELETED_DISPLAY_NAME,
  seasonEndMs,
  seasonOf,
  seasonStartMs,
} from '@skating/core';
import { type ConvexError, getDocumentSize } from 'convex/values';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { foldTogether } from './hazardFold.testing';
import { MERGE_COUNT_CAP, MERGE_PAGE_SIZE } from './hazardMerges';
import { UNMERGE_APART, UNMERGE_GONE } from './hazards';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

type T = ReturnType<typeof convexTest>;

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

async function seedUser(t: T, subject: string, role: 'member' | 'moderator' | 'admin' = 'member') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedBody(t: T, name = 'Shelburne Pond') {
  const id = await rawBody(t, name);
  // Listed, as every body is: its library row carries the name the list reads.
  await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: id });
  return id;
}

async function rawBody(t: T, name: string) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [1, 0],
            [0, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  );
}

/** A point `m` meters east of the pond's middle. */
const eastOf = (m: number) => ({
  type: 'Point' as const,
  coordinates: [0.5 + m / 111_320, 0.5],
});

function createArgs(waterBodyId: Id<'waterBodies'>, overrides = {}) {
  return {
    waterBodyId,
    type: 'open_water' as const,
    geometryKind: 'point_radius' as const,
    geometry: eastOf(0),
    radiusMeters: 40,
    ...overrides,
  };
}

/** Two skaters' pins drawn nearly on top of each other, the second folded into the first. */
async function seedMerge(t: T, waterBodyId: Id<'waterBodies'>, at = 0) {
  const alex = await seedUser(t, `alex${at}`);
  const sam = await seedUser(t, `sam${at}`);
  const kept = await alex.as.mutation(
    api.hazards.create,
    createArgs(waterBodyId, { geometry: eastOf(at) }),
  );
  await foldTogether(
    t,
    kept,
    await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(at + 5) }),
    ),
  );
  const folded = await t.run(async (ctx) => {
    const all = await ctx.db.query('hazards').collect();
    return all.find((h) => h.mergedIntoHazardId === kept)?._id as Id<'hazards'>;
  });
  const row = await t.run(async (ctx) =>
    (await ctx.db.query('moderationActions').collect()).find(
      (r) => r.action === 'merge_hazards' && r.targetId === folded,
    ),
  );
  return { kept, folded, alex, sam, actionId: row?._id as Id<'moderationActions'> };
}

const SEASON = seasonOf(Date.now());

async function page(
  as: ReturnType<T['withIdentity']>,
  state: 'all' | 'merged' | 'unmerged' = 'all',
  season = SEASON,
  cursor: string | null = null,
) {
  return as.query(api.hazardMerges.listPage, { season, state, cursor });
}

describe('hazardMerges.listPage', () => {
  test('a season’s automatic merges, each with its lake, its two pins and the overlap judged', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t, 'Mascoma Lake');
    const { kept, folded, actionId } = await seedMerge(t, lake);
    // A pair folded before kinds were kept apart: each row still says the kind its skater chose.
    await t.run((ctx) => ctx.db.patch(folded, { type: 'thin_ice' }));

    const got = await page(mod.as);
    expect(got.isDone).toBe(true);
    expect(got.rows).toHaveLength(1);
    const row = got.rows[0];
    expect(row?.actionId).toBe(actionId);
    expect(row?.lake).toEqual({ id: lake, name: 'Mascoma Lake' });
    expect(row?.kept).toMatchObject({ hazardId: kept, type: 'open_water', confirms: 0 });
    expect(row?.folded).toMatchObject({ hazardId: folded, type: 'thin_ice' });
    expect(row?.kept?.by).toMatchObject({ name: 'alex0', handle: 'alex0', deleted: false });
    expect(row?.overlap).toBeGreaterThanOrEqual(AUTOMERGE_MIN_FOOTPRINT_IOU);
    expect(row?.state).toEqual({ kind: 'merged' });
    expect(row?.season).toBe(SEASON);
    // The pin just drawn set it off: here the second, folded in.
    expect(row?.triggeredBy).toBe('folded');
    await t.run(async (ctx) => {
      const r = await ctx.db.get(actionId);
      await ctx.db.patch(actionId, { metadata: { ...(r?.metadata as object), triggerId: kept } });
    });
    expect((await page(mod.as)).rows[0]?.triggeredBy).toBe('kept');
    await t.run(async (ctx) => {
      const r = await ctx.db.get(actionId);
      const { triggerId: _, ...rest } = (r?.metadata ?? {}) as { triggerId?: string };
      await ctx.db.patch(actionId, { metadata: rest });
    });
    expect((await page(mod.as)).rows[0]?.triggeredBy).toBeNull();
  });

  test('newest first, a page at a time, through every row', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const ids: string[] = [];
    for (let i = 0; i < MERGE_PAGE_SIZE + 2; i++) {
      ids.push((await seedMerge(t, lake, i * 500)).actionId);
    }
    const first = await page(mod.as);
    expect(first.rows).toHaveLength(MERGE_PAGE_SIZE);
    expect(first.isDone).toBe(false);
    const second = await page(mod.as, 'all', SEASON, first.continueCursor);
    expect(second.isDone).toBe(true);
    const all = [...first.rows, ...second.rows].map((r) => r.actionId);
    expect(all).toEqual([...ids].reverse());
  });

  test('the state filter: still merged, or unmerged with who, when and why', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'Sarah Berman', 'moderator');
    const lake = await seedBody(t);
    const a = await seedMerge(t, lake, 0);
    const b = await seedMerge(t, lake, 1000);
    await mod.as.mutation(api.hazards.unmerge, {
      hazardId: b.folded,
      survivorId: b.kept,
      reason: 'Two soft spots side by side, not one',
    });

    const merged = await page(mod.as, 'merged');
    expect(merged.rows.map((r) => r.actionId)).toEqual([a.actionId]);
    const unmerged = await page(mod.as, 'unmerged');
    expect(unmerged.rows.map((r) => r.actionId)).toEqual([b.actionId]);
    expect(unmerged.rows[0]?.state).toMatchObject({
      kind: 'unmerged',
      by: { name: 'Sarah Berman' },
      at: expect.any(Number),
      reason: 'Two soft spots side by side, not one',
    });
    expect((await page(mod.as, 'all')).rows).toHaveLength(2);
    // Whoever unmerged it comes with their photo.
    await t.run((ctx) => ctx.db.patch(mod.id, { profileImageUrl: 'https://img.test/sarah' }));
    expect((await page(mod.as, 'unmerged')).rows[0]?.state).toMatchObject({
      by: { profileImageUrl: 'https://img.test/sarah' },
    });
  });

  test('another season’s merges, and a person’s merge, are not this season’s list', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const { kept, folded } = await seedMerge(t, lake);
    // The same pair, recorded a season back, and once as a person's merge (an undo's re-merge).
    await t.run(async (ctx) => {
      const lastSeason = seasonStartMs(SEASON - 1) + 1000;
      await ctx.db.insert('moderationActions', {
        action: 'merge_hazards',
        targetType: 'hazard',
        targetId: folded,
        reason: 'old',
        metadata: { survivorId: kept, automatic: true },
        createdAt: lastSeason,
      });
      await ctx.db.insert('moderationActions', {
        actorId: mod.id,
        action: 'merge_hazards',
        targetType: 'hazard',
        targetId: folded,
        reason: 'by hand',
        metadata: { survivorId: kept, automatic: false },
        createdAt: Date.now(),
      });
    });
    expect((await page(mod.as)).rows).toHaveLength(1);
    const last = await page(mod.as, 'all', SEASON - 1);
    expect(last.rows).toHaveLength(1);
    expect(last.rows[0]?.season).toBe(SEASON - 1);
    // An older row: no overlap, no lake recorded — its lake read from its pins.
    expect(last.rows[0]?.overlap).toBeNull();
    expect(last.rows[0]?.lake?.id).toBe(lake);
    // A season no read would browse is this one.
    expect((await page(mod.as, 'all', Number.NaN)).rows).toHaveLength(1);
  });

  test('a folded pin erased since: nothing to unmerge, and the press says so', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const { kept, folded, actionId } = await seedMerge(t, lake);
    await t.run((ctx) => ctx.db.delete(folded));

    const row = (await page(mod.as)).rows[0];
    expect(row?.folded).toBeNull();
    expect(row?.state).toEqual({ kind: 'erased' });
    // Read as still merged: it was never unmerged.
    expect((await page(mod.as, 'merged')).rows).toHaveLength(1);
    expect(row?.lake?.id).toBe(lake);
    await expect(
      mod.as.mutation(api.hazards.unmerge, { hazardId: folded, survivorId: kept, reason: 'x' }),
    ).rejects.toThrow(UNMERGE_GONE);
    expect(await mod.as.query(api.hazardMerges.item, { actionId })).toMatchObject({
      state: { kind: 'erased' },
    });
  });

  test('both pins erased and no lake recorded: the row stands with no lake', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const { kept, folded, actionId } = await seedMerge(t, lake);
    await t.run(async (ctx) => {
      await ctx.db.patch(actionId, { metadata: { survivorId: kept, automatic: true } });
      await ctx.db.delete(folded);
      await ctx.db.delete(kept);
    });
    const row = (await page(mod.as)).rows[0];
    expect(row).toMatchObject({ lake: null, kept: null, folded: null, overlap: null });
  });

  test('a skater who deleted their account reads as the tombstone, with no handle', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const { sam } = await seedMerge(t, lake);
    await t.run((ctx) => ctx.db.patch(sam.id, { deletionRequestedAt: Date.now() }));
    const row = (await page(mod.as)).rows[0];
    expect(row?.folded?.by).toEqual({
      name: DELETED_DISPLAY_NAME,
      handle: null,
      deleted: true,
    });
  });

  test('unmerged by no one on record: the pair apart, its unmerge not found', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const { folded } = await seedMerge(t, lake);
    await t.run((ctx) => ctx.db.patch(folded, { mergedIntoHazardId: undefined }));
    expect((await page(mod.as)).rows[0]?.state).toEqual({
      kind: 'unmerged',
      by: null,
      at: null,
      reason: null,
    });
  });

  test('a viewer without the Corpus reads nothing', async () => {
    const t = convexTest(schema, modules);
    const skater = await seedUser(t, 'skater');
    await expect(page(skater.as)).rejects.toThrow();
    await expect(
      skater.as.query(api.hazardMerges.seasonCount, { season: SEASON }),
    ).rejects.toThrow();
  });
});

describe('hazardMerges.listPage — the winter’s edges, the lake, and its weight', () => {
  test('a winter holds a merge at its first instant and its last, never the next one’s first', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const { kept, folded } = await seedMerge(t, lake);
    const winter = SEASON - 2;
    const at = [seasonStartMs(winter), seasonEndMs(winter) - 1, seasonEndMs(winter)];
    const ids = await t.run(async (ctx) => {
      const out: string[] = [];
      for (const createdAt of at) {
        out.push(
          await ctx.db.insert('moderationActions', {
            action: 'merge_hazards',
            targetType: 'hazard',
            targetId: folded,
            reason: 'auto',
            metadata: { survivorId: kept, automatic: true },
            createdAt,
          }),
        );
      }
      return out;
    });
    const rows = (await page(mod.as, 'all', winter)).rows;
    expect(rows.map((r) => r.actionId)).toEqual([ids[1], ids[0]]);
    expect(rows.every((r) => r.season === winter)).toBe(true);
    const next = (await page(mod.as, 'all', winter + 1)).rows;
    expect(next.map((r) => r.actionId)).toEqual([ids[2]]);
    expect(next[0]?.season).toBe(winter + 1);
    expect(await mod.as.query(api.hazardMerges.seasonCount, { season: winter })).toEqual({
      count: 2,
      capped: false,
    });
    expect(await mod.as.query(api.hazardMerges.seasonCount, { season: winter + 1 })).toEqual({
      count: 1,
      capped: false,
    });
  });

  test('the lake is where the pins are now: a refile moves the row with them, as the map', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const first = await seedBody(t, 'Mascoma Lake');
    const second = await seedBody(t, 'Crystal Lake');
    const { kept, folded, actionId } = await seedMerge(t, first);
    await t.run(async (ctx) => {
      await ctx.db.patch(kept, { waterBodyId: second });
      await ctx.db.patch(folded, { waterBodyId: second });
    });
    expect((await page(mod.as)).rows[0]?.lake).toEqual({ id: second, name: 'Crystal Lake' });
    expect((await mod.as.query(api.hazardMerges.shapes, { actionId }))?.lakeId).toBe(second);
  });

  test('both pins erased: the row’s own lake, followed through a body merge since', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const first = await seedBody(t, 'Mascoma Lake');
    const second = await seedBody(t, 'Crystal Lake');
    const { kept, folded } = await seedMerge(t, first);
    await t.run(async (ctx) => {
      await ctx.db.delete(folded);
      await ctx.db.delete(kept);
      await ctx.db.patch(first, { mergedIntoId: second });
    });
    // The merged-away body is no longer listed: its library rows go with it.
    await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: first });
    expect((await page(mod.as)).rows[0]?.lake).toEqual({ id: second, name: 'Crystal Lake' });
  });

  test('a lake no longer listed is named as none, never read whole for its name', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t, 'Mascoma Lake');
    await seedMerge(t, lake);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('bodyLibraryRows').collect())
        await ctx.db.delete(row._id);
    });
    expect((await page(mod.as)).rows[0]?.lake).toEqual({ id: lake, name: null });
  });

  test('heavy pins: each page stops at what its budget reads, and the chain reads every row once', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const merges: Awaited<ReturnType<typeof seedMerge>>[] = [];
    for (let i = 0; i < MERGE_PAGE_SIZE + 2; i++) merges.push(await seedMerge(t, lake, i * 500));
    // Each pin's stored union near the document limit: six rings of 7,500 points.
    const ring = (k: number) =>
      Array.from({ length: 7_500 }, (_, j) => [0.4 + k * 1e-3 + j * 1e-8, 0.5 + j * 1e-8]);
    const heavy = {
      type: 'MultiPolygon' as const,
      coordinates: [0, 1, 2, 3, 4, 5].map((k) => [[...ring(k), ring(k)[0] as number[]]]),
    };
    for (const m of merges) {
      for (const id of [m.kept, m.folded]) {
        await t.run((ctx) => ctx.db.patch(id, { clippedFootprint: heavy }));
      }
    }
    const weight = await t.run(async (ctx) =>
      getDocumentSize((await ctx.db.get(merges[0]?.kept as Id<'hazards'>)) as never),
    );
    expect(weight).toBeGreaterThan(850_000);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    for (;;) {
      const got = await page(mod.as, 'all', SEASON, cursor);
      pages++;
      expect(got.rows.length).toBeGreaterThan(0);
      expect(got.rows.length).toBeLessThan(MERGE_PAGE_SIZE);
      seen.push(...got.rows.map((r) => r.actionId));
      if (got.isDone) break;
      cursor = got.continueCursor;
    }
    expect(seen).toEqual(merges.map((m) => m.actionId).reverse());
    expect(pages).toBeGreaterThan(2);

    // Pinned to an end past what it can read, the first page says split, after its last row.
    const last = merges[0]?.actionId as Id<'moderationActions'>;
    const end = await t.run(async (ctx) => {
      const row = await ctx.db.get(last);
      return JSON.stringify({ key: row?.createdAt, ct: row?._creationTime });
    });
    const pinned = await mod.as.query(api.hazardMerges.listPage, {
      season: SEASON,
      state: 'all',
      cursor: null,
      endCursor: end,
    });
    expect(pinned).toMatchObject({ pageStatus: 'SplitRequired', continueCursor: end });
    expect(typeof pinned.splitCursor).toBe('string');
    expect(pinned.rows.length).toBeLessThan(MERGE_PAGE_SIZE);
  });

  test('a pinned page that holds every row up to its end keeps that end', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const a = await seedMerge(t, lake, 0);
    await seedMerge(t, lake, 1000);
    const first = await page(mod.as);
    expect(first.isDone).toBe(true);
    const end = await t.run(async (ctx) => {
      const row = await ctx.db.get(a.actionId);
      return JSON.stringify({ key: row?.createdAt, ct: row?._creationTime });
    });
    const pinned = await mod.as.query(api.hazardMerges.listPage, {
      season: SEASON,
      state: 'all',
      cursor: null,
      endCursor: end,
    });
    expect(pinned.rows).toHaveLength(2);
    expect(pinned).toMatchObject({ isDone: false, continueCursor: end });
    expect(pinned.pageStatus).toBeUndefined();
    await expect(
      mod.as.query(api.hazardMerges.listPage, { season: SEASON, state: 'all', cursor: 'junk' }),
    ).rejects.toThrow();
  });
});

describe('hazardMerges.seasonCount', () => {
  test('counts the season’s automatic merges only', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    await seedMerge(t, lake, 0);
    await seedMerge(t, lake, 1000);
    expect(await mod.as.query(api.hazardMerges.seasonCount, { season: SEASON })).toEqual({
      count: 2,
      capped: false,
    });
    expect(await mod.as.query(api.hazardMerges.seasonCount, { season: SEASON - 1 })).toEqual({
      count: 0,
      capped: false,
    });
  });

  test('past its cap it is a floor, said capped — never a number shown as whole', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const start = seasonStartMs(SEASON - 1);
    await t.run(async (ctx) => {
      for (let i = 0; i <= MERGE_COUNT_CAP; i++) {
        await ctx.db.insert('moderationActions', {
          action: 'merge_hazards',
          targetType: 'hazard',
          targetId: `h${i}`,
          reason: 'auto',
          metadata: { survivorId: `s${i}`, automatic: true },
          createdAt: start + i,
        });
      }
    });
    expect(await mod.as.query(api.hazardMerges.seasonCount, { season: SEASON - 1 })).toEqual({
      count: MERGE_COUNT_CAP,
      capped: true,
    });
  });
});

describe('hazardMerges.item and shapes', () => {
  test('one merge read whole; an id that names no automatic merge is none', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const { actionId, kept, folded } = await seedMerge(t, lake);
    expect(await mod.as.query(api.hazardMerges.item, { actionId })).toMatchObject({
      actionId,
      state: { kind: 'merged' },
    });
    expect(await mod.as.query(api.hazardMerges.item, { actionId: 'junk' })).toBeNull();
    expect(await mod.as.query(api.hazardMerges.shapes, { actionId: 'junk' })).toBeNull();

    const shapes = await mod.as.query(api.hazardMerges.shapes, { actionId });
    expect(shapes?.lakeId).toBe(lake);
    expect(shapes?.kept?.drawn?.type).toBe('Polygon');
    expect(shapes?.folded?.drawn?.type).toBe('Polygon');
    // While merged, the kept pin's map outline is the union: wider than its own drawing.
    const span = (g: { coordinates: unknown } | null | undefined) =>
      Math.max(...(JSON.stringify(g?.coordinates).match(/-?\d+\.\d+/g) ?? []).map(Number));
    expect(span(shapes?.kept?.shown)).toBeGreaterThan(span(shapes?.kept?.drawn));

    await t.run((ctx) => ctx.db.delete(folded));
    const after = await mod.as.query(api.hazardMerges.shapes, { actionId });
    expect(after?.folded).toBeNull();
    expect(after?.lakeId).toBe(lake);
    await t.run((ctx) => ctx.db.delete(kept));
    expect((await mod.as.query(api.hazardMerges.shapes, { actionId }))?.lakeId).toBeNull();
  });
});

/** A town boundary from a box ([west, south, east, north]), as the boundary import takes it. */
function townRow(
  externalId: string,
  name: string,
  state: string,
  [west, south, east, north]: [number, number, number, number],
) {
  return {
    externalId,
    name,
    level: 'town' as const,
    state,
    polygon: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [west, south],
          [east, south],
          [east, north],
          [west, north],
          [west, south],
        ],
      ],
    },
    bbox: { minLat: south, minLng: west, maxLat: north, maxLng: east },
    centroid: { lat: (south + north) / 2, lng: (west + east) / 2 },
  };
}

describe('hazardMerges.item — the town the hazard is in (Co43)', () => {
  // The kept pin is drawn at 0.5° east; the folded one 5 m east of it, across a town line between.
  const LINE = 0.5 + 2.5 / 111_320;

  test('the town that holds the kept pin’s own point, never the lake’s', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t, 'Mascoma Lake');
    await t.mutation(internal.adminAreas.importCanonical, {
      areas: [
        townRow('relation/enfield', 'Enfield', 'NH', [0.4, 0.4, LINE, 0.6]),
        townRow('relation/lebanon', 'Lebanon', 'NH', [LINE, 0.4, 0.6, 0.6]),
        // The lake's own box center is here: a body's town is not the hazard's.
        townRow('relation/canaan', 'Canaan', 'NH', [0, 0, 0.4, 0.4]),
      ],
    });
    const { actionId, kept } = await seedMerge(t, lake);
    expect(await mod.as.query(api.hazardMerges.item, { actionId })).toMatchObject({
      town: { name: 'Enfield', state: 'NH' },
    });
    // The kept pin erased: the folded pin's point, across the line.
    await t.run((ctx) => ctx.db.delete(kept));
    expect((await mod.as.query(api.hazardMerges.item, { actionId }))?.town).toEqual({
      name: 'Lebanon',
      state: 'NH',
    });
  });

  test('a line’s town is at the middle of the line, not the end it starts from', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    await t.mutation(internal.adminAreas.importCanonical, {
      areas: [
        townRow('relation/west', 'Westshore', 'VT', [0, 0, 0.5, 1]),
        townRow('relation/east', 'Eastshore', 'VT', [0.5, 0, 1, 1]),
      ],
    });
    const { actionId, kept } = await seedMerge(t, lake);
    // Redrawn as a line from the west town far into the east one: its middle is in the east.
    await t.run((ctx) =>
      ctx.db.patch(kept, {
        geometryKind: 'line',
        geometry: {
          type: 'LineString',
          coordinates: [
            [0.49, 0.5],
            [0.7, 0.5],
          ],
        },
      }),
    );
    expect((await mod.as.query(api.hazardMerges.item, { actionId }))?.town).toEqual({
      name: 'Eastshore',
      state: 'VT',
    });
  });

  test('no town holds the point, or no pin is left: the town is left out', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const { actionId, kept, folded } = await seedMerge(t, lake);
    expect((await mod.as.query(api.hazardMerges.item, { actionId }))?.town).toBeNull();
    await t.mutation(internal.adminAreas.importCanonical, {
      areas: [townRow('relation/far', 'Faraway', 'ME', [5, 5, 6, 6])],
    });
    expect((await mod.as.query(api.hazardMerges.item, { actionId }))?.town).toBeNull();
    await t.run(async (ctx) => {
      await ctx.db.delete(kept);
      await ctx.db.delete(folded);
    });
    expect((await mod.as.query(api.hazardMerges.item, { actionId }))?.town).toBeNull();
  });

  test('a town near the document limit is read whole, within the budget', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    // A town boundary near the document limit: its box, and six small islands of 7,500 points each.
    const island = (k: number) => {
      const ring = Array.from({ length: 7_500 }, (_, j) => {
        const a = (2 * Math.PI * j) / 7_500;
        return [0.42 + k * 0.004 + 0.001 * Math.cos(a), 0.42 + 0.001 * Math.sin(a)];
      });
      return [[...ring, ring[0] as number[]]];
    };
    const heavyTown = townRow('relation/big', 'Bigtown', 'NH', [0.4, 0.4, 0.6, 0.6]);
    const traced = {
      type: 'MultiPolygon' as const,
      coordinates: [heavyTown.polygon.coordinates, ...[0, 1, 2, 3, 4, 5].map(island)],
    };
    await t.mutation(internal.adminAreas.importCanonical, {
      areas: [{ ...heavyTown, polygon: traced }],
    });
    const weight = await t.run(async (ctx) =>
      getDocumentSize((await ctx.db.query('adminAreas').first()) as never),
    );
    expect(weight).toBeGreaterThan(700_000);
    const { actionId } = await seedMerge(t, lake);
    const got = await mod.as.query(api.hazardMerges.item, { actionId });
    expect(got?.town).toEqual({ name: 'Bigtown', state: 'NH' });
  });
});

describe('Unmerge from the list, and its Undo', () => {
  test('a second press on a pair already apart is refused, naming who', async () => {
    const t = convexTest(schema, modules);
    const sarah = await seedUser(t, 'Sarah', 'moderator');
    const matt = await seedUser(t, 'Matt', 'admin');
    const lake = await seedBody(t);
    const { kept, folded } = await seedMerge(t, lake);
    await sarah.as.mutation(api.hazards.unmerge, {
      hazardId: folded,
      survivorId: kept,
      reason: 'two',
    });
    await expect(
      matt.as.mutation(api.hazards.unmerge, { hazardId: folded, survivorId: kept, reason: 'x' }),
    ).rejects.toThrow(`${UNMERGE_APART} Sarah unmerged them.`);
    // Without the merge named (the Body console's press), the same refusal.
    await expect(
      matt.as.mutation(api.hazards.unmerge, { hazardId: folded, reason: 'x' }),
    ).rejects.toThrow(`${UNMERGE_APART} Sarah unmerged them.`);
  });

  test('a pin folded into another since is never taken out of a merge nobody looked at', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const { kept, folded } = await seedMerge(t, lake);
    const other = await seedMerge(t, lake, 2000);
    await t.run((ctx) => ctx.db.patch(folded, { mergedIntoHazardId: other.kept }));
    await expect(
      mod.as.mutation(api.hazards.unmerge, { hazardId: folded, survivorId: kept, reason: 'x' }),
    ).rejects.toThrow(UNMERGE_APART);
    expect((await t.run((ctx) => ctx.db.get(folded)))?.mergedIntoHazardId).toBe(other.kept);
  });

  test('Undo merges the pair again: the row reads merged, and the re-merge is no automatic merge', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const { kept, folded, actionId } = await seedMerge(t, lake);
    const answer = await mod.as.mutation(api.hazards.unmerge, {
      hazardId: folded,
      survivorId: kept,
      reason: 'two',
    });
    // Merging again folds a pin away from skaters' sight, so its Undo asks why (the existing rule).
    expect(answer).toMatchObject({ hazardId: folded, undoable: true, undoNeedsReason: true });
    expect((await mod.as.query(api.hazardMerges.item, { actionId }))?.state.kind).toBe('unmerged');
    await mod.as.mutation(api.undo.run, {
      actionId: answer.actionId,
      reason: 'one ridge after all',
    });
    expect((await mod.as.query(api.hazardMerges.item, { actionId }))?.state).toEqual({
      kind: 'merged',
    });
    // The re-merge is the operator's: the season still holds one automatic merge.
    expect((await page(mod.as)).rows.map((r) => r.actionId)).toEqual([actionId]);
    expect((await mod.as.query(api.hazardMerges.seasonCount, { season: SEASON })).count).toBe(1);
  });

  test('a kept pin erased: the folded pin can still be unmerged, named by the merge it was in', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const { kept, folded, actionId } = await seedMerge(t, lake);
    await t.run((ctx) => ctx.db.delete(kept));
    const row = (await page(mod.as)).rows[0];
    expect(row).toMatchObject({ kept: null, keptId: kept, state: { kind: 'merged' } });
    await mod.as.mutation(api.hazards.unmerge, { hazardId: folded, survivorId: kept, reason: 'x' });
    expect((await mod.as.query(api.hazardMerges.item, { actionId }))?.state.kind).toBe('unmerged');
  });

  test('a press with no merge for the pin at all is refused as apart, no one named', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const lake = await seedBody(t);
    const alex = await seedUser(t, 'alex');
    const lone = await alex.as.mutation(api.hazards.create, createArgs(lake));
    await expect(
      mod.as.mutation(api.hazards.unmerge, { hazardId: lone, reason: 'x' }),
    ).rejects.toSatisfy(
      (e: unknown) =>
        (e as ConvexError<{ code: string; message: string }>).data.code === 'overtaken' &&
        (e as ConvexError<{ code: string; message: string }>).data.message === UNMERGE_APART,
    );
  });
});
