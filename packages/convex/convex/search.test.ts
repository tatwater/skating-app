import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { PLACES_RULE } from './lib/bodyGeo';
import { syncMapRowOfBody } from './lib/mapRows';
import schema from './schema';
import { HIT_OUTLINE_OWN_MAX_POINTS, HIT_OUTLINES_MAX, RECENTS_MAX } from './search';

/** A signed-in caller with no profile: what an anonymous read meant before reads were gated (B07-2). */
const READER = { subject: 'reader' };

const modules = import.meta.glob('./**/*.*s');

type T = ReturnType<typeof convexTest>;
const NOW = Date.now();

const SQUARE = {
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
};

async function seedUser(t: T, subject: string, extra: Partial<Doc<'profiles'>> = {}) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} name`,
      username: subject,
      profileImageUrl: `https://img/${subject}`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: {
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
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: NOW,
      ...extra,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedBody(t: T, name: string, extra: Partial<Doc<'waterBodies'>> = {}) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      source: 'osm',
      name,
      searchText: name,
      type: 'lakePond',
      polygon: SQUARE,
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      states: ['NH'],
      dedupStatus: 'clean',
      createdAt: NOW,
      ...extra,
    }),
  );
}

async function seedBay(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  createdByUserId: Id<'profiles'>,
  extra: Partial<Doc<'waterBodySubAreas'>> = {},
) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodySubAreas', {
      waterBodyId,
      name: 'The Narrows',
      searchText: 'The Narrows',
      polygon: SQUARE,
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      surfaceAreaSqM: 40_000,
      displayScore: 1,
      minVisibleZoom: 10,
      createdByUserId,
      createdAt: NOW,
      updatedAt: NOW,
      ...extra,
    }),
  );
}

describe('search.resolveRecents (B03 §11)', () => {
  test('resolves lakes, bays and skaters in pick order, with outlines and avatars', async () => {
    const t = convexTest(schema, modules);
    const ada = await seedUser(t, 'ada');
    const lake = await seedBody(t, 'Mascoma Lake');
    const bay = await seedBay(t, lake, ada.id);
    const rows = await t.withIdentity(READER).query(api.search.resolveRecents, {
      picks: [
        { kind: 'skater', id: 'ADA' },
        { kind: 'water_body', id: lake },
        { kind: 'sub_area', id: bay },
      ],
    });
    expect(rows[0]).toEqual({
      kind: 'skater',
      id: 'ADA',
      username: 'ada',
      displayName: 'ada name',
      profileImageUrl: 'https://img/ada',
      trustClass: 'new',
    });
    expect(rows[1]).toMatchObject({
      kind: 'water_body',
      waterBodyId: lake,
      name: 'Mascoma Lake',
      type: 'lakePond',
      states: ['NH'],
      // Its places aren't worked out, and its area was never measured.
      towns: [],
      counties: [],
      outline: { bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 } },
    });
    expect(rows[1]).not.toHaveProperty('surfaceAreaSqM');
    expect(rows[1] && 'outline' in rows[1] && rows[1].outline?.rings[0]?.length).toBeGreaterThan(3);
    expect(rows[2]).toMatchObject({
      kind: 'sub_area',
      waterBodyId: lake,
      name: 'The Narrows',
      parentName: 'Mascoma Lake',
    });
  });

  test('a merged lake resolves to its survivor; a dormant one is marked inactive', async () => {
    const t = convexTest(schema, modules);
    const survivor = await seedBody(t, 'Survivor');
    const loser = await seedBody(t, 'Loser', { mergedIntoId: survivor, dedupStatus: 'merged' });
    const dormant = await seedBody(t, 'Sleepy', { dormant: { since: NOW, reason: 'inactive' } });
    const rows = await t.withIdentity(READER).query(api.search.resolveRecents, {
      picks: [
        { kind: 'water_body', id: loser },
        { kind: 'water_body', id: dormant },
      ],
    });
    expect(rows[0]).toMatchObject({ waterBodyId: survivor, name: 'Survivor' });
    expect(rows[1]).toMatchObject({ name: 'Sleepy', inactive: true });
  });

  test('a lake says where it is and how big, as its search hit does', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedBody(t, 'Long Pond', { surfaceAreaSqM: 2_893_000 });
    await t.run((ctx) =>
      ctx.db.insert('bodyGeoFacts', {
        waterBodyId: lake,
        computedAt: NOW,
        placesRule: PLACES_RULE,
        towns: ['Lincoln'],
        counties: ['Penobscot County'],
      }),
    );
    const rows = await t.withIdentity(READER).query(api.search.resolveRecents, {
      picks: [{ kind: 'water_body', id: lake }],
    });
    expect(rows[0]).toMatchObject({
      towns: ['Lincoln'],
      counties: ['Penobscot County'],
      surfaceAreaSqM: 2_893_000,
    });
  });

  test('anything that no longer resolves is null in its place', async () => {
    const t = convexTest(schema, modules);
    const viewer = await seedUser(t, 'viewer');
    const blocker = await seedUser(t, 'blocker');
    await seedUser(t, 'ghost', { deletionRequestedAt: NOW });
    const removed = await seedBody(t, 'Gone', { removedAt: NOW });
    const lake = await seedBody(t, 'Lake');
    const deadBay = await seedBay(t, lake, viewer.id, { removedAt: NOW });
    await t.run((ctx) =>
      ctx.db.insert('blocks', { blockerId: blocker.id, blockedId: viewer.id, createdAt: NOW }),
    );
    const rows = await viewer.as.query(api.search.resolveRecents, {
      picks: [
        { kind: 'water_body', id: removed },
        { kind: 'water_body', id: 'not-an-id' },
        { kind: 'sub_area', id: deadBay },
        { kind: 'sub_area', id: 'nope' },
        { kind: 'skater', id: 'blocker' },
        { kind: 'skater', id: 'ghost' },
      ],
    });
    expect(rows).toEqual([null, null, null, null, null, null]);
    expect(
      await t
        .withIdentity(READER)
        .query(api.search.resolveRecents, { picks: [{ kind: 'skater', id: '  ' }] }),
    ).toEqual([null]);
  });

  test('a private profile is a name and an avatar, marked private (D13)', async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, 'quiet', { profileVisibility: 'private' });
    const [row] = await t.withIdentity(READER).query(api.search.resolveRecents, {
      picks: [{ kind: 'skater', id: 'quiet' }],
    });
    expect(row).toMatchObject({ kind: 'skater', username: 'quiet', private: true });
  });

  test('refuses more than the Recent group holds', async () => {
    const t = convexTest(schema, modules);
    const picks = Array.from({ length: RECENTS_MAX + 1 }, () => ({
      kind: 'skater' as const,
      id: 'x',
    }));
    await expect(
      t.withIdentity(READER).query(api.search.resolveRecents, { picks }),
    ).rejects.toThrow(/At most/);
  });
});

/** A lake as a deployment holds it: with the map row and the two outline rows its writes keep. */
async function seedMappedBody(t: T, name: string, extra: Partial<Doc<'waterBodies'>> = {}) {
  const id = await seedBody(t, name, extra);
  await t.run(async (ctx) => {
    const body = await ctx.db.get(id);
    if (body) await syncMapRowOfBody(ctx, body);
  });
  return id;
}

/** A square of `side` degrees at the origin: a shape a test tells from {@link SQUARE} by its box. */
const squareOf = (side: number) => ({
  type: 'Polygon' as const,
  coordinates: [
    [
      [0, 0],
      [0, side],
      [side, side],
      [side, 0],
      [0, 0],
    ],
  ],
});

const UNIT_BOX = { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 };

describe('search.hitOutlines (D576)', () => {
  test('answers lakes and bays in the order asked, without sign-in', async () => {
    const t = convexTest(schema, modules);
    const ada = await seedUser(t, 'ada');
    const lake = await seedMappedBody(t, 'Mascoma Lake');
    // Each a shape of its own size, so an answer in another order is told from this one.
    const sleepy = await seedMappedBody(t, 'Sleepy', {
      polygon: squareOf(2),
      dormant: { since: NOW, reason: 'inactive' },
    });
    const bay = await seedBay(t, lake, ada.id, { polygon: squareOf(3) });
    const outlines = await t.query(api.search.hitOutlines, {
      hits: [
        { kind: 'sub_area', id: bay },
        { kind: 'water_body', id: sleepy },
        { kind: 'water_body', id: lake },
      ],
    });
    expect(outlines.map((outline) => outline?.bbox.maxLat)).toEqual([3, 2, 1]);
    expect(outlines[0]?.rings).toEqual([squareOf(3).coordinates[0]]);
    expect(outlines[1]?.rings).toEqual([squareOf(2).coordinates[0]]);
    expect(outlines[2]).toEqual({ rings: [SQUARE.coordinates[0]], bbox: UNIT_BOX });
    // Asked the other way round, answered the other way round.
    const back = await t.query(api.search.hitOutlines, {
      hits: [
        { kind: 'water_body', id: lake },
        { kind: 'water_body', id: sleepy },
        { kind: 'sub_area', id: bay },
      ],
    });
    expect(back.map((outline) => outline?.bbox.maxLat)).toEqual([1, 2, 3]);
  });

  test('has nothing for a lake or a bay a search would not find', async () => {
    const t = convexTest(schema, modules);
    const ada = await seedUser(t, 'ada');
    const lake = await seedMappedBody(t, 'Mascoma Lake');
    const survivor = await seedMappedBody(t, 'Survivor');
    const merged = await seedMappedBody(t, 'Loser', {
      mergedIntoId: survivor,
      dedupStatus: 'merged',
    });
    const removed = await seedMappedBody(t, 'Gone', { removedAt: NOW });
    const sleepy = await seedMappedBody(t, 'Sleepy', {
      dormant: { since: NOW, reason: 'inactive' },
    });
    const deadBay = await seedBay(t, lake, ada.id, { removedAt: NOW });
    const sleepyBay = await seedBay(t, sleepy, ada.id);
    const goneBay = await seedBay(t, lake, ada.id);
    await t.run((ctx) => ctx.db.delete(goneBay));
    expect(
      await t.query(api.search.hitOutlines, {
        hits: [
          { kind: 'water_body', id: merged },
          { kind: 'water_body', id: removed },
          { kind: 'sub_area', id: deadBay },
          { kind: 'sub_area', id: sleepyBay },
          { kind: 'sub_area', id: goneBay },
        ],
      }),
    ).toEqual([null, null, null, null, null]);
  });

  test('a lake with no outline row, or a shape that is no area, draws nothing', async () => {
    const t = convexTest(schema, modules);
    const ada = await seedUser(t, 'ada');
    const lake = await seedMappedBody(t, 'Mascoma Lake');
    const bay = await seedBay(t, lake, ada.id, {
      polygon: { type: 'Point', coordinates: [0, 0] } as never,
    });
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('waterBodyOutlines').collect()) {
        await ctx.db.delete(row._id);
      }
    });
    expect(
      await t.query(api.search.hitOutlines, {
        hits: [
          { kind: 'water_body', id: lake },
          { kind: 'sub_area', id: bay },
        ],
      }),
    ).toEqual([null, null]);
  });

  test('a lake stored as a point has its rows and no shape', async () => {
    const t = convexTest(schema, modules);
    // A point the schema allows: its map row stands and its outline rows hold no rings.
    const dot = await seedMappedBody(t, 'Dot Pond', {
      polygon: { type: 'Point', coordinates: [0.5, 0.5] } as never,
    });
    const rows = await t.run(async (ctx) => ({
      map: await ctx.db.query('waterBodyMapRows').collect(),
      outlines: await ctx.db.query('waterBodyOutlines').collect(),
    }));
    expect(rows.map.map((row) => [row.standing, row.fullVertices])).toEqual([['active', 0]]);
    expect(rows.outlines).toHaveLength(2);
    expect(
      await t.query(api.search.hitOutlines, { hits: [{ kind: 'water_body', id: dot }] }),
    ).toEqual([null]);
  });

  test('a long outline is cut from its coarse row, and a short one from the lake’s own', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedMappedBody(t, 'Mascoma Lake');
    // The two rows made to differ, so the answer says which was read.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('waterBodyOutlines').collect()) {
        await ctx.db.patch(row._id, { polygon: squareOf(row.lod === 'coarse' ? 2 : 3) });
      }
    });
    const sideWith = async (fullVertices: number) => {
      await t.run(async (ctx) => {
        const row = await ctx.db.query('waterBodyMapRows').first();
        if (row) await ctx.db.patch(row._id, { fullVertices });
      });
      const [outline] = await t.query(api.search.hitOutlines, {
        hits: [{ kind: 'water_body', id: lake }],
      });
      return outline?.bbox.maxLat;
    };
    expect(await sideWith(HIT_OUTLINE_OWN_MAX_POINTS)).toBe(3);
    expect(await sideWith(HIT_OUTLINE_OWN_MAX_POINTS + 1)).toBe(2);
  });

  test('refuses more than the plate shows', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedMappedBody(t, 'Mascoma Lake');
    const hits = Array.from({ length: HIT_OUTLINES_MAX + 1 }, () => ({
      kind: 'water_body' as const,
      id: lake,
    }));
    await expect(t.query(api.search.hitOutlines, { hits })).rejects.toThrow(/At most/);
    expect(
      await t.query(api.search.hitOutlines, { hits: hits.slice(0, HIT_OUTLINES_MAX) }),
    ).toHaveLength(HIT_OUTLINES_MAX);
  });
});

describe('search hits carry what exists on the row (B03 §11)', () => {
  test('lake and bay hits carry their area; skater hits their report count', async () => {
    const t = convexTest(schema, modules);
    const ada = await seedUser(t, 'ada', { reportCount: 212 });
    const lake = await seedBody(t, 'Mascoma Lake', { surfaceAreaSqM: 4_625_000 });
    await seedBay(t, lake, ada.id, { name: 'Mascoma Narrows', searchText: 'Mascoma Narrows' });
    const hits = await t.query(api.waterBodies.searchByName, { query: 'Mascoma' });
    expect(hits.find((h) => h.kind === 'body')?.surfaceAreaSqM).toBe(4_625_000);
    expect(hits.find((h) => h.kind === 'subArea')?.surfaceAreaSqM).toBe(40_000);
    const people = await t
      .withIdentity(READER)
      .query(api.profiles.searchProfiles, { query: 'ada' });
    expect(people[0]?.reportCount).toBe(212);
  });
});
