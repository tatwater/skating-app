/**
 * A body is found by a moderator's alias in every search a skater can run (B01-3h): one builder
 * (`bodySearchTextFor`) behind `waterBodies.searchText`, rebuilt by every writer of a name, and the
 * hit saying which other name matched. A removed or rejected body is found by no name; a merged-away
 * duplicate's names find its survivor. Plus the repair pass, and the search read's cost.
 */

import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { patchBody } from '../test/bodyFixtures';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { PLACES_RULE } from './lib/bodyGeo';
import schema from './schema';
import { MAX_MODERATOR_ALIAS_CHARS, MAX_MODERATOR_ALIASES, searchByNameImpl } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.now();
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
const square = (x: number, side = 0.02) => ({
  type: 'Polygon' as const,
  coordinates: [
    [
      [x, 44],
      [x + side, 44],
      [x + side, 44 + side],
      [x, 44 + side],
      [x, 44],
    ],
  ],
});

let seq = 0;
async function moderator(t: T) {
  const n = seq++;
  const subject = `search-${n}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `Sam ${n}`,
      username: `sam-${n}`,
      dateOfBirth: Date.UTC(1990, 0, 1),
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: NOTIF_PREFS,
      reputationPoints: 0,
      role: 'admin',
      status: 'active',
      createdAt: NOW,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function imported(
  t: T,
  externalId: string,
  name: string,
  x = -72,
  polygon: unknown = square(x),
  nameClaims?: { source: string; value: string }[],
): Promise<Id<'waterBodies'>> {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm',
        states: ['VT'],
        externalId,
        osmId: externalId,
        name,
        type: 'lakePond',
        polygon: polygon as never,
        bbox: { minLat: 44, minLng: x, maxLat: 44.02, maxLng: x + 0.02 },
        centroid: { lat: 44.01, lng: x + 0.01 },
        surfaceAreaSqM: 40_000,
        ...(nameClaims !== undefined ? { nameClaims: nameClaims as never } : {}),
      },
    ],
  });
  const body = (await t.run((ctx) => ctx.db.query('waterBodies').collect())).find(
    (b) => b.externalId === externalId,
  );
  if (!body) throw new Error('not imported');
  return body._id;
}

const search = (t: T, query: string, limit?: number) =>
  t.query(api.waterBodies.searchByName, { query, ...(limit !== undefined ? { limit } : {}) });
const lastAction = (t: T, action: Doc<'moderationActions'>['action']) =>
  t.run(async (ctx) => {
    const rows = await ctx.db.query('moderationActions').order('desc').collect();
    return rows.find((r) => r.action === action) as Doc<'moderationActions'>;
  });

describe('a moderator’s alias in skater search', () => {
  test('found by the alias, saying which matched; gone again with the undo, back with its undo', async () => {
    const t = harness();
    const mod = await moderator(t);
    const id = await imported(t, 'way/1', 'Mirror Lake');
    expect(await search(t, 'Glass Pond')).toEqual([]);
    await mod.as.mutation(api.waterBodies.setAliases, { waterBodyId: id, aliases: ['Glass Pond'] });
    const [hit] = await search(t, 'Glass Pond');
    expect(hit).toMatchObject({
      waterBodyId: id,
      name: 'Mirror Lake',
      aliases: ['Glass Pond'],
      matchedAlias: 'Glass Pond',
    });
    // The shown name matching says no alias matched.
    expect((await search(t, 'Mirror'))[0]?.matchedAlias).toBeUndefined();
    const set = await lastAction(t, 'set_aliases');
    await mod.as.mutation(api.undo.run, { actionId: set._id });
    expect(await search(t, 'Glass Pond')).toEqual([]);
    await mod.as.mutation(api.undo.run, { actionId: (await lastAction(t, 'set_aliases'))._id });
    expect((await search(t, 'Glass Pond'))[0]?.waterBodyId).toBe(id);
  });

  test('survives a re-import, a name override and its clear — the console’s library finds it the same', async () => {
    const t = harness();
    const mod = await moderator(t);
    const claims = [
      { source: 'osm', value: 'Mirror Lake' },
      { source: 'nhd', value: 'Mirror Pond' },
    ];
    const id = await imported(t, 'way/1', 'Mirror Lake', -72, square(-72), claims);
    await mod.as.mutation(api.waterBodies.setAliases, { waterBodyId: id, aliases: ['Glass Pond'] });
    await imported(t, 'way/1', 'Mirror Lake', -72, square(-72), claims);
    expect((await search(t, 'Glass Pond'))[0]?.waterBodyId).toBe(id);
    await mod.as.mutation(api.waterBodies.setWaterBodyName, {
      waterBodyId: id,
      name: 'Mirror Pond',
    });
    expect((await search(t, 'Glass Pond'))[0]?.waterBodyId).toBe(id);
    await mod.as.mutation(api.waterBodies.setWaterBodyName, { waterBodyId: id, name: null });
    expect((await search(t, 'Glass Pond'))[0]?.waterBodyId).toBe(id);
    const found = await mod.as.query(api.bodies.listPage, {
      lane: 'all',
      q: 'glass',
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(found.page.map((r) => r.id)).toEqual([id]);
  });

  test('a removed or rejected body is found by no name; a merged-away duplicate’s alias finds its survivor', async () => {
    const t = harness();
    const mod = await moderator(t);
    const removed = await imported(t, 'way/1', 'Upper Pond', -72);
    const rejected = await imported(t, 'way/2', 'Middle Pond', -71.9);
    const loser = await imported(t, 'way/3', 'Lower Pond', -71.8);
    const survivor = await imported(t, 'way/4', 'Long Lake', -71.7);
    for (const [waterBodyId, alias] of [
      [removed, 'Hemlock Cove'],
      [rejected, 'Birch Hollow'],
      [loser, 'Cedar Narrows'],
    ] as const) {
      await mod.as.mutation(api.waterBodies.setAliases, { waterBodyId, aliases: [alias] });
    }
    await t.run(async (ctx) => {
      await patchBody(ctx, removed, { removedAt: NOW, removalReason: 'junk' });
      await ctx.db.patch(rejected, { reviewStatus: 'rejected' });
    });
    await mod.as.mutation(api.waterBodies.merge, { survivorId: survivor, loserId: loser });
    expect(await search(t, 'Hemlock Cove')).toEqual([]);
    expect(await search(t, 'Birch Hollow')).toEqual([]);
    const viaLoser = await search(t, 'Cedar Narrows');
    expect(viaLoser).toHaveLength(1);
    expect(viaLoser[0]).toMatchObject({ waterBodyId: survivor, matchedAlias: 'Cedar Narrows' });
    // The duplicate's own name finds the survivor once, never twice.
    const both = await search(t, 'Pond');
    expect(both.filter((h) => h.waterBodyId === survivor)).toHaveLength(1);
    expect(both.map((h) => h.waterBodyId)).not.toContain(loser);
  });

  test('a duplicate merged into a body merged away since finds the last survivor; one already found takes its names', async () => {
    const t = harness();
    const mod = await moderator(t);
    const first = await imported(t, 'way/1', 'Spruce Hollow', -72);
    const middle = await imported(t, 'way/2', 'Fir Pond', -71.9);
    const last = await imported(t, 'way/3', 'Spruce Lake', -71.8);
    await mod.as.mutation(api.waterBodies.merge, { survivorId: middle, loserId: first });
    await mod.as.mutation(api.waterBodies.merge, { survivorId: last, loserId: middle });
    // Two hops: the first duplicate's survivor was merged away since.
    const viaChain = await search(t, 'Spruce Hollow');
    expect(viaChain.map((h) => h.waterBodyId)).toEqual([last]);
    expect(viaChain[0]).toMatchObject({ matchedAlias: 'Spruce Hollow' });
    // The survivor hit by its own name and through its duplicates: one hit, carrying their names.
    const spruce = await search(t, 'Spruce Lake');
    expect(spruce.filter((h) => h.waterBodyId === last)).toHaveLength(1);
    expect(spruce.find((h) => h.waterBodyId === last)?.aliases).toEqual(
      expect.arrayContaining(['Spruce Hollow']),
    );
  });
});

describe('the towns and counties a lake is in, for telling two of one name apart', () => {
  /** The lake's towns and counties as its geometry facts hold them, whatever its import queued. */
  const inTowns = (
    t: T,
    id: Id<'waterBodies'>,
    names: string[],
    placesRule = PLACES_RULE,
    counties: string[] = [],
  ) =>
    t.run(async (ctx) => {
      const townEntries = await Promise.all(
        names.map(async (name, i) => ({
          name,
          state: 'VT',
          id: await ctx.db.insert('adminAreas', {
            level: 'town',
            state: 'VT',
            name,
            externalId: `tiger/${id}-${i}`,
            polygon: square(-72),
            centroid: { lat: 44.01, lng: -71.99 },
            createdAt: NOW,
            bbox: { minLat: 44, minLng: -72, maxLat: 44.02, maxLng: -71.98 },
          }),
        })),
      );
      const facts = {
        computedAt: NOW,
        placesRule,
        towns: [...new Set(names)],
        townEntries,
        counties,
      };
      const row = await ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', id))
        .first();
      if (row) await ctx.db.patch(row._id, facts);
      else await ctx.db.insert('bodyGeoFacts', { waterBodyId: id, ...facts });
    });

  test('a search says them when asked, and is as it was when not', async () => {
    const t = harness();
    const one = await imported(t, 'way/1', 'Long Pond', -72);
    const two = await imported(t, 'way/2', 'Long Pond', -71);
    const three = await imported(t, 'way/3', 'Long Pond', -70);
    await inTowns(t, one, ['Greensboro'], PLACES_RULE, ['Orleans County']);
    // A name two of its towns share is said once.
    await inTowns(t, two, ['Clinton', 'Clinton', 'Westmore'], PLACES_RULE, [
      'Orleans County',
      'Essex County',
    ]);
    const hits = await t.query(api.waterBodies.searchByName, { query: 'Long Pond', towns: true });
    expect(new Map(hits.map((h) => [h.waterBodyId, [h.towns, h.counties]]))).toEqual(
      new Map([
        [one, [['Greensboro'], ['Orleans County']]],
        [
          two,
          [
            ['Clinton', 'Westmore'],
            ['Orleans County', 'Essex County'],
          ],
        ],
        // Not worked out yet: none, and it is found all the same.
        [three, [[], []]],
      ]),
    );
    for (const hit of await search(t, 'Long Pond')) {
      expect(hit).not.toHaveProperty('towns');
      expect(hit).not.toHaveProperty('counties');
    }
  });

  test('one lake’s, following a merge; none for an unlisted one or for towns by the old rule', async () => {
    const t = harness();
    const mod = await moderator(t);
    const of = (waterBodyId: Id<'waterBodies'>) =>
      t.query(api.waterBodies.placeOf, { waterBodyId });
    const none = { towns: [], counties: [] };
    const kept = await imported(t, 'way/1', 'Cedar Pond', -72);
    const gone = await imported(t, 'way/2', 'Cedar Pond', -71);
    await inTowns(t, kept, ['Greensboro', 'Westmore'], PLACES_RULE, ['Orleans County']);
    const place = { towns: ['Greensboro', 'Westmore'], counties: ['Orleans County'] };
    expect(await of(kept)).toEqual(place);
    expect(await of(gone)).toEqual(none);
    await mod.as.mutation(api.waterBodies.merge, { survivorId: kept, loserId: gone });
    expect(await of(gone)).toEqual(place);
    // A tab open since before the counties still asks for the towns alone.
    expect(await t.query(api.waterBodies.townsOf, { waterBodyId: gone })).toEqual(place.towns);
    await inTowns(t, kept, ['Greensboro'], 1, ['Orleans County']);
    expect(await of(kept)).toEqual(none);
    await inTowns(t, kept, ['Greensboro']);
    await t.run((ctx) => patchBody(ctx, kept, { reviewStatus: 'rejected' }));
    expect(await of(kept)).toEqual(none);
  });
});

describe('a lake typed with where it is', () => {
  /** A lake in a state and its towns, its library row as a refresh writes it. */
  async function lake(
    t: T,
    key: string,
    name: string,
    states: string[],
    towns: string[],
    opts: { dormant?: boolean; areaSqM?: number; counties?: string[] } = {},
  ) {
    const id = await imported(t, `way/${key}`, name, -72 + Number(key) * 0.05);
    await t.run(async (ctx) => {
      await patchBody(ctx, id, {
        states,
        surfaceAreaSqM: opts.areaSqM ?? 40_000,
        ...(opts.dormant ? { dormant: { since: NOW, reason: 'inactive' as const } } : {}),
      });
      const row = await ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', id))
        .first();
      const facts = {
        computedAt: NOW,
        placesRule: PLACES_RULE,
        towns,
        townStates: [],
        ...(opts.counties ? { counties: opts.counties } : {}),
      };
      if (row) await ctx.db.patch(row._id, facts);
      else await ctx.db.insert('bodyGeoFacts', { waterBodyId: id, ...facts });
    });
    await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: id, now: NOW });
    return id;
  }
  const ids = async (t: T, query: string, limit?: number) =>
    (await search(t, query, limit)).map((h) => h.waterBodyId);

  test('its state or its town narrows a common name to the one meant', async () => {
    const t = harness();
    const newLondon = await lake(t, '1', 'Pleasant Lake', ['NH'], ['New London']);
    const deerfield = await lake(t, '2', 'Pleasant Lake', ['NH'], ['Deerfield']);
    const maine = await lake(t, '3', 'Pleasant Lake', ['ME'], ['Otisfield'], { areaSqM: 9e6 });
    await lake(t, '4', 'Pleasant Pond', ['VT'], ['Barton'], { areaSqM: 8e6 });
    for (const typed of ['Pleasant Lake NH', 'pleasant lake, new hampshire', 'NH Pleasant Lake']) {
      expect(new Set(await ids(t, typed))).toEqual(new Set([newLondon, deerfield]));
    }
    for (const typed of ['Pleasant Lake New London', 'pleasant new lon', 'Pleasant Lake London NH'])
      expect(await ids(t, typed)).toEqual([newLondon]);
    // The name alone is as it was: the larger first.
    expect((await ids(t, 'Pleasant Lake')).slice(0, 1)).toEqual([maine]);
    expect(await ids(t, 'Pleasant Lake')).toHaveLength(4);
    // Anyone can send a search: one far past any name is read as far as a name could go, and no more.
    const started = performance.now();
    const pages = `Pleasant Lake NH${' '.repeat(120)}${'la '.repeat(50_000)}`;
    expect((await ids(t, pages)).sort()).toEqual([newLondon, deerfield].sort());
    await ids(t, 'la '.repeat(50_000));
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  test('a town alone finds its lakes, before one only named for it; a state alone finds none', async () => {
    const t = harness();
    const morey = await lake(t, '1', 'Lake Morey', ['VT'], ['Fairlee'], { areaSqM: 9e6 });
    const fairlee = await lake(t, '2', 'Lake Fairlee', ['VT'], ['Thetford'], { areaSqM: 9e7 });
    await lake(t, '3', 'Halls Pond', ['VT'], ['Newbury']);
    expect(await ids(t, 'Fairlee')).toEqual([morey, fairlee]);
    // Half typed, the name leads.
    expect(await ids(t, 'Fairl')).toEqual([fairlee, morey]);
    expect(await ids(t, 'Thetford VT')).toEqual([fairlee]);
    expect(await ids(t, 'Vermont')).toEqual([]);
  });

  test('by a name it also goes by, saying which', async () => {
    const t = harness();
    const mod = await moderator(t);
    const id = await lake(t, '1', 'Mirror Lake', ['NH'], ['Tuftonboro']);
    await mod.as.mutation(api.waterBodies.setAliases, { waterBodyId: id, aliases: ['Glass Pond'] });
    expect((await search(t, 'Glass Pond Tuftonboro'))[0]).toMatchObject({
      waterBodyId: id,
      matchedAlias: 'Glass Pond',
    });
  });

  test('a place half typed never comes before the lake whose name it starts', async () => {
    const t = harness();
    const pond = await lake(t, '1', 'Long Pond', ['NH'], ['Lempster']);
    const elsewhere = await lake(t, '2', 'Long Lake', ['ME'], ['Portland'], { areaSqM: 9e6 });
    expect(await ids(t, 'Long Po')).toEqual([pond, elsewhere]);
    expect((await ids(t, 'Long P'))[0]).toBe(pond);
  });

  describe('with its county', () => {
    /** Long Ponds in Maine by town and county, and a larger pond of another name in one of them. */
    async function longs(t: T) {
      const pond = (
        key: string,
        town: string,
        county: string,
        areaSqM: number,
        name = 'Long Pond',
      ) => lake(t, key, name, ['ME'], [town], { counties: [`${county} County`], areaSqM });
      return {
        belgrade: await pond('1', 'Belgrade', 'Kennebec', 9_000_000),
        windsor: await pond('2', 'Windsor', 'Kennebec', 50_000),
        denmark: await pond('3', 'Denmark', 'Oxford', 800_000),
        oxford: await pond('4', 'Oxford', 'Oxford', 30_000),
        lincoln: await pond('5', 'Lincoln', 'Penobscot', 700_000),
        great: await pond('6', 'Rome', 'Kennebec', 90_000_000, 'Great Pond'),
      };
    }
    const rowsOf = (t: T, waterBodyId: Id<'waterBodies'>) =>
      t.run(async (ctx) =>
        (await ctx.db.query('bodyLibraryRows').collect()).filter(
          (row) => row.waterBodyId === waterBodyId,
        ),
      );

    test('the county narrows a common name to the ones there, typed any way round', async () => {
      const t = harness();
      const at = await longs(t);
      for (const typed of [
        'Long Pond Kennebec',
        'long pond kennebec county',
        'Kennebec County Long Pond',
        'long pond, kennebec me',
        'Long Pond Kenne',
      ])
        expect(await ids(t, typed)).toEqual([at.belgrade, at.windsor]);
      // The pond in the town of that name, then the pond in the county of it, though it is larger.
      expect(await ids(t, 'Long Pond Oxford')).toEqual([at.oxford, at.denmark]);
      // A county is a place beside a name, and no search of its own: it holds hundreds of lakes.
      expect(await ids(t, 'Kennebec')).toEqual([]);
      expect(await ids(t, 'Kennebec County')).toEqual([]);
      // A town alone is as it was.
      expect(await ids(t, 'Oxford')).toEqual([at.oxford]);
      // Nor is a county with its state a search: this pond has the state's letters in its name.
      const summer = await lake(t, '7', 'Summer Pond', ['ME'], ['Augusta'], {
        counties: ['Kennebec County'],
      });
      expect(await ids(t, 'Kennebec ME')).toEqual([]);
      expect(await ids(t, 'Kennebec Summer')).toEqual([summer]);
      // Typed with no space between, it is still a name and a county.
      expect(await ids(t, 'long-pond,kennebec')).toEqual([at.belgrade, at.windsor]);
    });

    test('the row keeps its counties out of the text a town is found by', async () => {
      const t = harness();
      const at = await longs(t);
      for (const row of await rowsOf(t, at.belgrade)) {
        expect(row.counties).toEqual(['Kennebec County']);
        expect(row.countyText).toBe('Long Pond Kennebec');
        expect(row.placeText).not.toMatch(/Kennebec/);
      }
      // No county on file: an empty list, and nothing for the county read to find.
      const none = await lake(t, '9', 'Spec Pond', ['NH'], ['Goshen']);
      for (const row of await rowsOf(t, none)) {
        expect(row.counties).toEqual([]);
        expect(row.countyText).toBeUndefined();
      }
    });

    test('a row from before its counties were on it isn’t hidden by a county typed, and is by a town', async () => {
      const t = harness();
      const at = await longs(t);
      await t.run(async (ctx) => {
        for (const row of await ctx.db.query('bodyLibraryRows').collect())
          if (row.waterBodyId === at.windsor || row.waterBodyId === at.lincoln)
            await ctx.db.patch(row._id, { counties: undefined, countyText: undefined });
      });
      // Under the one proven to be there: either may be in that county.
      expect(await ids(t, 'Long Pond Kennebec')).toEqual([at.belgrade, at.lincoln, at.windsor]);
      // Their towns are known, and neither is in Denmark.
      expect(await ids(t, 'Long Pond Denmark')).toEqual([at.denmark]);
      // The pond in the town of Oxford is found by its town, and is in Oxford County too: the ones
      // with no counties yet may be in that county, and stay under it and the pond known to be.
      expect(await ids(t, 'Long Pond Oxford')).toEqual([
        at.oxford,
        at.denmark,
        at.lincoln,
        at.windsor,
      ]);
    });
  });

  test('a dormant one is found by its state, and kept when its towns aren’t known', async () => {
    const t = harness();
    const live = await lake(t, '1', 'Round Pond', ['NH'], ['Barrington']);
    const dormant = await lake(t, '2', 'Round Pond', ['NH'], ['Lyman'], { dormant: true });
    expect(await ids(t, 'Round Pond NH')).toEqual([live, dormant]);
    expect(await ids(t, 'Round Pond Barrington')).toEqual([live]);
    expect(await ids(t, 'Round Pond Lyman')).toEqual([dormant]);
    expect(await ids(t, 'Lyman')).toEqual([dormant]);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('bodyLibraryRows').collect())
        if (row.waterBodyId === dormant)
          await ctx.db.patch(row._id, { towns: undefined, placeText: undefined });
    });
    expect(await ids(t, 'Round Pond Barrington')).toEqual([live, dormant]);
  });

  test('a row from before towns were on it is found by its name, and by its state', async () => {
    const t = harness();
    const id = await lake(t, '1', 'Spec Pond', ['NH'], ['Goshen']);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('bodyLibraryRows').collect())
        await ctx.db.patch(row._id, { towns: undefined, placeText: undefined });
    });
    expect(await ids(t, 'Spec Pond NH')).toEqual([id]);
    expect(await ids(t, 'Goshen')).toEqual([]);
  });

  test('until a row has its towns, a town typed for another lake of the name doesn’t hide it', async () => {
    const t = harness();
    const nh = await lake(t, '1', 'Long Pond', ['NH'], ['Plymouth']);
    const vt = await lake(t, '2', 'Long Pond', ['VT'], ['Plymouth']);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('bodyLibraryRows').collect())
        if (row.waterBodyId === vt)
          await ctx.db.patch(row._id, { towns: undefined, placeText: undefined });
    });
    expect(await ids(t, 'Long Pond Plymouth')).toEqual([nh, vt]);
    // Its state it does have.
    expect(await ids(t, 'Long Pond NH')).toEqual([nh]);
  });

  describe('one of many of its name', () => {
    const MIRRORS: [string, string][] = [
      ['NY', 'Elba'],
      ['MA', 'Harvard'],
      ['NH', 'Whitefield'],
      ['VT', 'Calais'],
      ['VT', 'Woodstock'],
      ['NH', 'Woodstock'],
      ['NH', 'New London'],
    ];
    /** Mirror Lakes in several towns and states, the wanted ones among the smallest, and strangers. */
    async function mirrors(t: T) {
      const at = new Map<string, Id<'waterBodies'>>();
      for (const [i, [state, town]] of MIRRORS.entries()) {
        const areaSqM = 900_000 - i * 100_000;
        at.set(
          `${town} ${state}`,
          await lake(t, `${i}`, 'Mirror Lake', [state], [town], { areaSqM }),
        );
      }
      const strangers = [
        await lake(t, '20', 'Broad Lake', ['NY'], ['Webb'], { areaSqM: 9e7 }),
        await lake(t, '21', 'Woodstock Pond', ['ME'], ['Rumford'], { areaSqM: 9e7 }),
      ];
      const inTown = await lake(t, '22', 'Shadow Pond', ['VT'], ['Calais'], { areaSqM: 5_000 });
      return { at: (key: string) => at.get(key) as Id<'waterBodies'>, strangers, inTown };
    }
    const forget = (t: T, waterBodyId: Id<'waterBodies'>, towns?: string[]) =>
      t.run(async (ctx) => {
        for (const row of await ctx.db.query('bodyLibraryRows').collect())
          if (row.waterBodyId === waterBodyId)
            await ctx.db.patch(
              row._id,
              towns === undefined ? { towns, placeText: undefined } : { towns },
            );
      });

    test('its town picks it out, whichever is typed first and however many words the town has', async () => {
      const t = harness();
      const { at, inTown } = await mirrors(t);
      for (const typed of ['Mirror Lake Calais', 'Calais Mirror Lake', 'mirror lake, calais vt'])
        expect(await ids(t, typed, 6)).toEqual([at('Calais VT')]);
      expect(await ids(t, 'Mirror Lake Woodstock', 6)).toEqual([
        at('Woodstock VT'),
        at('Woodstock NH'),
      ]);
      expect(await ids(t, 'Mirror Lake Woodstock NH', 6)).toEqual([at('Woodstock NH')]);
      for (const typed of ['Mirror Lake New London', 'New London Mirror Lake'])
        expect(await ids(t, typed, 6)).toEqual([at('New London NH')]);
      // The town alone: every lake in it, the larger first.
      expect(await ids(t, 'Calais', 6)).toEqual([at('Calais VT'), inTown]);
      expect(await ids(t, 'Mirror Lake NH', 6)).toEqual(
        ['Whitefield NH', 'Woodstock NH', 'New London NH'].map(at),
      );
    });

    test('one whose towns aren’t known yet comes under a proven match, and before the ones elsewhere', async () => {
      const t = harness();
      const { at, strangers } = await mirrors(t);
      await forget(t, at('Woodstock NH'));
      expect(await ids(t, 'Mirror Lake Woodstock', 6)).toEqual([
        at('Woodstock VT'),
        at('Woodstock NH'),
      ]);
      // A row written before its lake's towns were worked out holds an empty list: not known either.
      await forget(t, at('Woodstock VT'), []);
      const hits = await ids(t, 'Mirror Lake Woodstock', 20);
      expect(hits.slice(0, 2)).toEqual([at('Woodstock VT'), at('Woodstock NH')]);
      expect(hits).toHaveLength(MIRRORS.length);
      for (const stranger of strangers) expect(hits).not.toContain(stranger);
    });

    test('is reached past more lakes of its name than a read holds, in as many reads as it says', async () => {
      const t = harness();
      const wilmington = await lake(t, '9', 'Silver Lake', ['MA'], ['Wilmington'], {
        counties: ['Middlesex County'],
      });
      await t.run(async (ctx) => {
        // Its rows alone, ninety times: they are what a read counts, and as many bodies would be slow.
        const rows = await ctx.db.query('bodyLibraryRows').collect();
        const row = rows.find((r) => r.waterBodyId === wilmington && r.scope === '*');
        if (!row) throw new Error('no row');
        const { _id, _creationTime, ...fields } = row;
        for (let i = 0; i < 90; i++) await ctx.db.insert('bodyLibraryRows', fields);
      });
      const wanted = await lake(t, '1', 'Silver Lake', ['VT'], ['Barnard'], { areaSqM: 1_000 });
      const other = await lake(t, '2', 'Lake Ninevah', ['VT'], ['Mount Holly'], { areaSqM: 1_000 });
      for (const typed of ['Silver Lake Barnard', 'Barnard Silver Lake', 'Silver Lake Barnard VT'])
        expect((await ids(t, typed, 6))[0]).toBe(wanted);
      expect((await ids(t, 'Lake Ninevah Mount Holly', 6))[0]).toBe(other);
      const read = await t.run(async (ctx) => {
        const before = (await ctx.meta.getTransactionMetrics()).documentsRead.used;
        await searchByNameImpl(ctx, { query: 'Silver Lake Barnard', limit: 7 });
        return (await ctx.meta.getTransactionMetrics()).documentsRead.used - before;
      });
      // Bodies, library rows by name, by place and by county, the bodies they name, survivors, bays
      // and parents.
      expect(read).toBeLessThanOrEqual(4 * 7 + 64 + 4 * 32 + 7 + 8 + 2 * 4 * 7);
    });
  });
});

describe('a town typed where most lakes are dormant', () => {
  /** A lake with its library row, as a refresh would leave them; dormant unless told otherwise. */
  async function lake(
    t: T,
    name: string,
    state: string,
    towns: string[],
    {
      active = false,
      areaSqM = 40_000,
      counties = [],
    }: { active?: boolean; areaSqM?: number; counties?: string[] } = {},
  ) {
    const n = seq++;
    const id = await imported(t, `way/d${n}`, name, -72 + n * 0.03);
    await t.run(async (ctx) => {
      await patchBody(ctx, id, {
        states: [state],
        surfaceAreaSqM: areaSqM,
        ...(active ? {} : { dormant: { since: NOW, reason: 'inactive' as const } }),
      });
      const facts = { computedAt: NOW, placesRule: PLACES_RULE, towns, townStates: [], counties };
      const row = await ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', id))
        .first();
      if (row) await ctx.db.patch(row._id, facts);
      else await ctx.db.insert('bodyGeoFacts', { waterBodyId: id, ...facts });
    });
    await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: id, now: NOW });
    return id;
  }
  /** A lake's rows over and over: what a read counts, without as many outlines. */
  const crowd = (t: T, waterBodyId: Id<'waterBodies'>, times: number) =>
    t.run(async (ctx) => {
      const rows = (await ctx.db.query('bodyLibraryRows').collect()).filter(
        (r) => r.waterBodyId === waterBodyId,
      );
      for (const { _id, _creationTime, ...fields } of rows)
        for (let i = 0; i < times; i++) await ctx.db.insert('bodyLibraryRows', fields);
    });
  const ids = async (t: T, query: string, limit = 7) =>
    (await search(t, query, limit)).map((h) => h.waterBodyId);

  test('the lake of a name in a town comes first, past more of its name than any read holds', async () => {
    const t = harness();
    const rockport = await lake(t, 'Mirror Lake', 'ME', ['Rockport'], { areaSqM: 9e5 });
    await crowd(t, rockport, 90);
    const more = [
      ['MA', 'Wrentham', 'Norfolk'],
      ['NY', 'Esopus'],
      ['ME', 'Newfield'],
      ['NH', 'Canaan', 'Orange'],
    ] as const;
    for (const [state, ...towns] of more)
      await lake(t, 'Mirror Lake', state, [...towns], { areaSqM: 8e5 });
    // Twelve more, so a page of the names' own index can't be what finds it.
    for (let i = 0; i < 12; i++) await lake(t, 'Mirror Lake', 'NY', [`Elsewhere ${i}`]);
    const calais = await lake(t, 'Mirror Lake', 'VT', ['Calais'], { active: true });
    const nh = await lake(t, 'Mirror Lake', 'NH', ['Woodstock'], { areaSqM: 1_000 });
    const vt = await lake(t, 'Mirror Lake', 'VT', ['Bridgewater', 'Woodstock'], { areaSqM: 500 });
    const woodbury = await lake(t, 'Mirror Lake', 'VT', ['Woodstockton'], { areaSqM: 9e6 });
    const upper = await lake(t, 'Upper Mirror Lake', 'NH', ['Woodstock'], { areaSqM: 9e6 });
    for (const typed of ['Mirror Lake Woodstock', 'Woodstock Mirror Lake', 'mirror woodstock'])
      expect((await ids(t, typed)).slice(0, 2), typed).toEqual(
        typed === 'mirror woodstock' ? [upper, nh] : [nh, vt],
      );
    // A town that only starts with it comes after every lake that is there.
    expect(await ids(t, 'Mirror Lake Woodstock')).toEqual([nh, vt, upper, woodbury]);
    expect(await ids(t, 'Mirror Lake Woodstock NH')).toEqual([nh, upper]);
    expect(await ids(t, 'Mirror Lake Bridgewater')).toEqual([vt]);
    expect(await ids(t, 'Mirror Lake Calais')).toEqual([calais]);
    expect(await ids(t, 'Mirror Lake Orange')).toHaveLength(1);
  });

  test('a town alone: its lakes, whatever their standing, before lakes only named like it', async () => {
    const t = harness();
    // Every New York lake's text has the word, so a read of all the places is full of them.
    const webb = await lake(t, 'Big Moose Lake', 'NY', ['Webb']);
    await crowd(t, webb, 90);
    const marlborough = await lake(t, 'York Lake', 'MA', ['New Marlborough'], {
      active: true,
      areaSqM: 1e5,
    });
    const homer = await lake(t, 'Upper Little York Lake', 'NY', ['Homer'], { areaSqM: 9e6 });
    const berlin = await lake(t, 'York Pond', 'NH', ['Berlin']);
    const yorkPond = await lake(t, 'York Pond', 'ME', ['Eliot', 'York'], { areaSqM: 9e4 });
    const folly = await lake(t, 'Folly Pond', 'ME', ['York'], { areaSqM: 8e4 });
    const boulter = await lake(t, 'Boulter Pond', 'ME', ['York'], { active: true });
    expect(await ids(t, 'York')).toEqual([yorkPond, boulter, folly, marlborough, homer, berlin]);
    expect(await ids(t, 'York ME')).toEqual([yorkPond, boulter, folly]);
    expect((await ids(t, 'York', 3)).slice(0, 2)).toEqual([yorkPond, boulter]);
    // The name again with its town, though the town's word is in the name.
    expect((await ids(t, 'York Pond York'))[0]).toBe(yorkPond);
    // The state's name is no town: what's left is lakes with the word in their own names.
    for (const there of [folly, boulter]) expect(await ids(t, 'New York')).not.toContain(there);
  });

  test('a county typed with a name finds a dormant lake there, and a county alone finds none', async () => {
    const t = harness();
    const at = (county: string) => ({ counties: [`${county} County`] });
    // Larger ones of the name elsewhere, more than a page of the names' own index holds.
    for (let i = 0; i < 12; i++)
      await lake(t, 'Long Pond', 'NH', [`Elsewhere ${i}`], { areaSqM: 9e5, ...at('Coos') });
    const windsor = await lake(t, 'Long Pond', 'ME', ['Windsor'], at('Kennebec'));
    const denmark = await lake(t, 'Long Pond', 'ME', ['Denmark'], {
      active: true,
      ...at('Oxford'),
    });
    const town = await lake(t, 'Long Pond', 'ME', ['Oxford'], at('Oxford'));
    const other = await lake(t, 'Thompson Lake', 'ME', ['Oxford'], at('Oxford'));
    expect(await ids(t, 'Long Pond Kennebec', 2)).toEqual([windsor]);
    expect(await ids(t, 'Kennebec County Long Pond', 2)).toEqual([windsor]);
    // The county's live one, then the dormant one in the town of that name.
    expect(await ids(t, 'Long Pond Oxford')).toEqual([denmark, town]);
    // Alone, a town is its lakes and a county is nothing.
    expect(await ids(t, 'Oxford')).toEqual([town, other]);
    for (const typed of ['Kennebec', 'Kennebec County', 'Kennebec ME', 'Oxford County'])
      expect(await ids(t, typed), typed).toEqual([]);
  });

  test('a county typed reaches a dormant lake there past more of its name than a read of the places holds', async () => {
    const t = harness();
    const at = (county: string) => ({ counties: [`${county} County`] });
    // A read of the places for these words comes back full of this one pond's rows. It has no county
    // on file, so the counties' text holds none of them.
    const lempster = await lake(t, 'Long Pond', 'NH', ['Lempster'], { areaSqM: 9e5 });
    await crowd(t, lempster, 90);
    // And a page of the names' own index is full of these.
    for (let i = 0; i < 12; i++)
      await lake(t, 'Long Pond', 'NY', [`Elsewhere ${i}`], { areaSqM: 8e5, ...at('Essex') });
    const windsor = await lake(t, 'Long Pond', 'ME', ['Windsor'], at('Kennebec'));
    const belgrade = await lake(t, 'Long Pond', 'ME', ['Belgrade'], {
      active: true,
      ...at('Kennebec'),
    });
    for (const typed of [
      'Long Pond Kennebec',
      'Kennebec County Long Pond',
      'long pond kennebec me',
    ])
      expect(await ids(t, typed, 2), typed).toEqual([belgrade, windsor]);
    // A county alone is still no search, with a read of its own or not.
    expect(await ids(t, 'Kennebec')).toEqual([]);
  });

  test('a short word finds the name written in full, and the other way round', async () => {
    const t = harness();
    const fort = await lake(t, 'Fort Pond', 'MA', ['Littleton']);
    const kent = await lake(t, 'Ft. Kent Pond', 'ME', ['Fort Kent'], { active: true });
    const mount = await lake(t, 'Mount Hope', 'MA', ['Dighton']);
    const regis = await lake(t, 'Saint Regis', 'NY', ['Brighton']);
    const inTown = await lake(t, 'Stiles Pond', 'VT', ['St. Johnsbury']);
    // Typed with nothing else in common, so no other word is what finds it.
    expect((await ids(t, 'Ft')).sort()).toEqual([fort, kent].sort());
    expect((await ids(t, 'Fort')).sort()).toEqual([fort, kent].sort());
    expect(await ids(t, 'Mt.')).toEqual([mount]);
    expect(await ids(t, 'St.')).toContain(regis);
    expect(await ids(t, 'Saint')).toEqual(expect.arrayContaining([regis, inTown]));
    // Typed whole, the lake is first whichever way it's written, and there once.
    expect((await ids(t, 'Ft Pond'))[0]).toBe(fort);
    expect((await ids(t, 'Ft. Pond')).filter((id) => id === fort)).toHaveLength(1);
    expect((await ids(t, 'Fort Kent Pond'))[0]).toBe(kent);
  });

  test('a lake typed whole is first, though it’s dormant and active ones start like it', async () => {
    const t = harness();
    const active = [];
    for (const town of ['Rangeley', 'Brassua'])
      active.push(
        await lake(t, 'Mountain Pond', 'ME', [town], { active: true, areaSqM: 3_000_000 }),
      );
    const mountainy = await lake(t, 'Mountainy Pond', 'ME', ['Dedham'], { areaSqM: 2_940_000 });
    // OpenStreetMap's name for it, which the others go by.
    await t.run((ctx) => patchBody(ctx, mountainy, { moderatorAliases: ['Mountain Pond'] }));
    await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: mountainy, now: NOW });
    expect(await ids(t, 'Mountainy Pond')).toEqual([mountainy, ...active]);
    expect((await ids(t, 'Mountain Pond')).slice(0, 2).sort()).toEqual([...active].sort());
  });

  test('a lake somebody took down isn’t found by its town', async () => {
    const t = harness();
    const gone = await lake(t, 'Hidden Pond', 'VT', ['Granby']);
    await t.run((ctx) => patchBody(ctx, gone, { reviewStatus: 'rejected' }));
    await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: gone, now: NOW });
    expect(await ids(t, 'Granby')).toEqual([]);
    expect(await ids(t, 'Hidden Pond Granby')).toEqual([]);
  });

  test('its worst case reads no more than it says', async () => {
    const t = harness();
    const long = await lake(t, 'Long Pond', 'ME', ['York'], { areaSqM: 9e5 });
    await crowd(t, long, 200);
    const live = await lake(t, 'Long Pond', 'NH', ['Lempster'], { active: true });
    await crowd(t, live, 200);
    for (let i = 0; i < 40; i++) await lake(t, 'Long Pond', 'NY', ['York']);
    const cost = (query: string, limit: number) =>
      t.run(async (ctx) => {
        const before = await ctx.meta.getTransactionMetrics();
        await searchByNameImpl(ctx, { query, limit });
        const after = await ctx.meta.getTransactionMetrics();
        return {
          docs: after.documentsRead.used - before.documentsRead.used,
          bytes: after.bytesRead.used - before.bytesRead.used,
        };
      });
    // The last three ask for a short word and for it in full, in the same reads.
    for (const limit of [7, 20])
      for (const query of [
        'Long Pond York',
        'York',
        'Long Pond',
        'Ft Pond',
        'Mt Long Pond York',
        'St. Long Pond St. York Mt. Ft.',
      ]) {
        const { docs, bytes } = await cost(query, limit);
        console.log(`search "${query}" for ${limit}: ${docs} documents, ${bytes} bytes`);
        // Bodies, rows by name, rows by place, a state's word, every lake's by county, bodies picked,
        // survivors, the rest, bays.
        const bound = 4 * limit + 64 + 6 * 32 + 4 * 32 + 32 + limit + 8 + 5 * limit + 8 * limit;
        expect(docs).toBeLessThanOrEqual(bound);
      }
  });
});

describe('the repair pass (backfillSearchText)', () => {
  test('dry by default, writes only stale bodies, chains to the end and logs where it is', async () => {
    const t = harness();
    const ids: Id<'waterBodies'>[] = [];
    for (let i = 0; i < 5; i++) ids.push(await imported(t, `way/${i}`, `Pond ${i}`, -72 + i * 0.1));
    // Two bodies a rule change left one rule behind: aliases with no text for them.
    await t.run(async (ctx) => {
      await ctx.db.patch(ids[1] as Id<'waterBodies'>, { moderatorAliases: ['Hidden One'] });
      await ctx.db.patch(ids[3] as Id<'waterBodies'>, { moderatorAliases: ['Hidden Three'] });
    });
    const dry = await t.mutation(internal.waterBodies.backfillSearchText, {});
    expect(dry).toMatchObject({ applied: false, written: 2, alreadyCorrect: 3, failed: [] });
    expect(await search(t, 'Hidden One')).toEqual([]);
    const first = await t.mutation(internal.waterBodies.backfillSearchText, {
      apply: true,
      batchSize: 2,
      chain: true,
    });
    expect(first).toMatchObject({ scanned: 2, isDone: false, stopped: false });
    await t.finishAllScheduledFunctions(() => undefined);
    expect((await search(t, 'Hidden One'))[0]?.waterBodyId).toBe(ids[1]);
    expect((await search(t, 'Hidden Three'))[0]?.waterBodyId).toBe(ids[3]);
    const again = await t.mutation(internal.waterBodies.backfillSearchText, { apply: true });
    expect(again).toMatchObject({ written: 0, alreadyCorrect: 5, isDone: true });
  });
});

describe('the search read’s cost (B01-3h, measured)', () => {
  test('the worst case: a full page, every alias at its bound, every hit a merged duplicate', async () => {
    const t = harness();
    const mod = await moderator(t);
    // A heavy outline (1,000 vertices) on every body, so a page's bytes are its outlines.
    const ring = Array.from({ length: 1_000 }, (_, i) => {
      const a = (2 * Math.PI * i) / 1_000;
      return [-72 + 0.01 * Math.cos(a), 44 + 0.01 * Math.sin(a)];
    });
    const heavy = { type: 'Polygon' as const, coordinates: [[...ring, ring[0]]] };
    const bytesOf = (query: string) =>
      t.run(async (ctx) => {
        const before = (await ctx.meta.getTransactionMetrics()).bytesRead.used;
        const hits = await searchByNameImpl(ctx, { query, limit: 2 });
        const after = (await ctx.meta.getTransactionMetrics()).bytesRead.used;
        return { bytes: after - before, hits: hits.length };
      });
    const ids: Id<'waterBodies'>[] = [];
    for (let i = 0; i < 8; i++)
      ids.push(await imported(t, `way/${i}`, `Twin Pond ${i}`, -72, heavy));
    const base = await bytesOf('Twin Pond');
    // After: every alias a body may carry, at its longest, on every body; half the corpus merged.
    const long = (i: number, j: number) => `Twin ${i} ${j} `.padEnd(MAX_MODERATOR_ALIAS_CHARS, 'x');
    // Set on the four duplicates only: a merge carries a loser's aliases to its survivor (and
    // refuses a union past the cap), so after the merges every body — tombstone and survivor —
    // holds the full list.
    for (const [i, id] of ids.slice(0, 4).entries()) {
      await mod.as.mutation(api.waterBodies.setAliases, {
        waterBodyId: id,
        aliases: Array.from({ length: MAX_MODERATOR_ALIASES }, (_, j) => long(i, j)),
      });
    }
    for (let i = 0; i < 4; i++) {
      await mod.as.mutation(api.waterBodies.merge, {
        survivorId: ids[4 + i] as Id<'waterBodies'>,
        loserId: ids[i] as Id<'waterBodies'>,
      });
    }
    const worst = await bytesOf('Twin Pond');
    // Recorded for the PR: the reads are the same page plus at most eight survivors.
    console.log(`search bytes read: before ${base.bytes}, worst case after ${worst.bytes}`);
    expect(base.hits).toBe(2);
    expect(worst.hits).toBeGreaterThan(0);
    // Bounded: the page the index returns (four times the limit) plus the survivor reads, and the
    // four live lakes' library rows, read by name and by place, each carrying a full list of aliases.
    expect(worst.bytes).toBeLessThan(base.bytes * (1 + 4 / 8) * 1.1 + 2 * 4 * 8_000);
  });
});
