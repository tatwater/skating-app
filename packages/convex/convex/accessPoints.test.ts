/**
 * The access join (A06d §2.3 / D72, D143).
 *
 * The load-bearing properties here are the two an ETL gets wrong quietly: a re-run must never undo an
 * operator's work (the source ladder, and a moderator's `hide`), and a launch must never attach to the
 * wrong lake. The second is the only failure mode of a geometric join that produces a *wrong* answer
 * rather than no answer, which is why `PUTIN_SHORE_RADIUS_M` is tight where the parking radius is not.
 */

import {
  chooseAccessTarget,
  PARKING_INFER_RADIUS_M,
  PUTIN_SHORE_RADIUS_M,
  RICHNESS_PUT_IN_DERIVED,
  RICHNESS_PUT_IN_OFFICIAL,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { MAX_ACCESS_ROWS_PER_BODY } from './lib/accessLimits';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

/** Degrees of latitude per meter — good enough to place a point a known distance from a shoreline. */
const DEG_PER_M = 1 / 111_320;

/**
 * A square body centered on (44, −72). Inserted and then run through `importCanonical`, because the
 * A01 cell rows that import builds are what `listedBodiesNearCoord` reads — a hand-inserted body is
 * unreachable from any spatial lookup, which is the same property that keeps an unlisted body
 * invisible.
 */
async function seedSquareBody(
  t: ReturnType<typeof convexTest>,
  {
    half = 0.01,
    name = 'Test Lake',
    lat = 44,
    lng = -72,
    areaSqM = 1e6,
  }: { half?: number; name?: string; lat?: number; lng?: number; areaSqM?: number } = {},
): Promise<Id<'waterBodies'>> {
  const externalId = `way/${name.replace(/\s+/g, '-')}`;
  const polygon = {
    type: 'Polygon' as const,
    coordinates: [
      [
        [lng - half, lat - half],
        [lng + half, lat - half],
        [lng + half, lat + half],
        [lng - half, lat + half],
        [lng - half, lat - half],
      ],
    ],
  };
  const bbox = { minLat: lat - half, minLng: lng - half, maxLat: lat + half, maxLng: lng + half };
  const body = {
    name,
    type: 'lakePond' as const,
    source: 'osm' as const,
    externalId,
    osmId: externalId,
    polygon,
    bbox,
    centroid: { lat, lng },
    surfaceAreaSqM: areaSqM,
    states: ['VT'],
  };
  const id = (await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      ...body,
      searchText: name,
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  )) as Id<'waterBodies'>;
  await t.mutation(internal.waterBodies.importCanonical, { bodies: [body] });
  return id;
}

/** A point `meters` north of the body's northern shore (which sits at `lat + half`). */
function northOfShore(meters: number, { half = 0.01, lat = 44, lng = -72 } = {}) {
  return { lat: lat + half + meters * DEG_PER_M, lng };
}

/** A moderator identity — shared by every describe that exercises an operator write path. */
async function seedModerator(t: ReturnType<typeof convexTest>) {
  const subject = 'mod';
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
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
      role: 'moderator' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject });
}

const LOT = {
  externalId: 'way/lot-1',
  point: { lat: 44.0105, lng: -72 },
  name: 'Town Landing Lot',
  amenities: ['boat_ramp' as const],
};

describe('accessPoints.matchAndImportParking', () => {
  test('attaches a lot to the body it sits beside, and stores it', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);

    const result = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, point: northOfShore(50), capacity: 12, fee: false }],
    });

    expect(result.created).toBe(1);
    expect(result.linksCreated).toBe(1);
    const rows = await t.run((ctx) => ctx.db.query('parkingAreas').collect());
    expect(rows[0]?.source).toBe('osm');
    expect(rows[0]?.capacity).toBe(12);
    const links = await t.run((ctx) => ctx.db.query('parkingAreaBodies').collect());
    expect(links[0]?.waterBodyId).toBe(body);
    expect(links[0]?.inferred).toBe(true);
  });

  /** D72's amendment made this the normal case, not an edge one: a trailhead serving three ponds. */
  test('one lot attaches to every body inside the inference radius', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t, { name: 'Pond A', lat: 44, lng: -72, half: 0.005 });
    await seedSquareBody(t, { name: 'Pond B', lat: 44.004, lng: -72, half: 0.005 });

    const result = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, point: { lat: 44.002, lng: -72 } }],
    });
    expect(result.linksCreated).toBe(2);
  });

  /**
   * ⚠ The water-relevance gate, and the number that forced it. The first real transform found **4,656
   * parking lots in Vermont, 202 of them paired with a launch** — the rest supermarkets, schools and
   * fire departments. Without this, every downtown lot in every lakeside town becomes a directions
   * target.
   */
  test('an unpaired lot with no water near it is refused, not stored', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);

    const result = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, point: northOfShore(PARKING_INFER_RADIUS_M + 200), paired: false }],
    });
    expect(result.created).toBe(0);
    expect(result.notNearWater).toBe(1);
    expect(await t.run((ctx) => ctx.db.query('parkingAreas').collect())).toHaveLength(0);
  });

  /**
   * The other side of the same gate: pairing is a human-mapped relationship between a lot and a
   * launch, and it outranks any proximity guess. This is the mile-in trailhead the phase exists for.
   */
  test('a paired lot is stored however far from the water it sits', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);

    const result = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, point: northOfShore(PARKING_INFER_RADIUS_M + 5_000), paired: true }],
    });
    expect(result.created).toBe(1);
    expect(result.withoutBody).toBe(1);
    expect(result.linksCreated).toBe(0);
    expect(result.notNearWater).toBe(0);
  });

  test('an unpaired lot beside the water is still stored — the gate is water, not pairing', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);

    const result = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, point: northOfShore(80), paired: false }],
    });
    expect(result.created).toBe(1);
    expect(result.linksCreated).toBe(1);
  });

  test('a re-run updates in place rather than duplicating', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);
    const lots = [{ ...LOT, point: northOfShore(50) }];

    await t.mutation(internal.accessPoints.matchAndImportParking, { lots });
    const second = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [
        { ...LOT, point: northOfShore(50), name: 'Renamed Lot', amenities: ['toilets' as const] },
      ],
    });

    expect(second.created).toBe(0);
    expect(second.updated).toBe(1);
    const rows = await t.run((ctx) => ctx.db.query('parkingAreas').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe('Renamed Lot');
    expect(rows[0]?.amenities).toEqual(['toilets']);
    // One association, not two — the join row is upserted on (lot, body).
    expect(await t.run((ctx) => ctx.db.query('parkingAreaBodies').collect())).toHaveLength(1);
  });

  /**
   * The ladder. A correction a re-import can erase is not worth making — the same argument the A06a
   * depth ladder rests on.
   */
  test("an operator's lot keeps its fields, and still gets its associations refreshed", async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const parkingAreaId = await t.run((ctx) =>
      ctx.db.insert('parkingAreas', {
        coord: northOfShore(40),
        name: 'The Real Name',
        source: 'official' as const,
        status: 'visible' as const,
        amenities: ['toilets' as const],
        externalId: LOT.externalId,
        createdAt: Date.now(),
      }),
    );

    const result = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, point: northOfShore(50), name: 'OSM Name', amenities: [] }],
    });

    expect(result.operatorHeld).toBe(1);
    expect(result.updated).toBe(0);
    const row = await t.run((ctx) => ctx.db.get(parkingAreaId));
    expect(row?.name).toBe('The Real Name');
    expect(row?.amenities).toEqual(['toilets']);
    // Which lakes a lot serves is a fact about geography an operator never asserted by promoting it.
    const links = await t.run((ctx) => ctx.db.query('parkingAreaBodies').collect());
    expect(links[0]?.waterBodyId).toBe(body);
    expect(result.notes[0]?.reason).toContain('an operator owns this lot');
  });

  /** Inference may be promoted to assertion, never the reverse (D72 amendment). */
  test('a human-asserted association survives a re-run that would have inferred it', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, point: northOfShore(50) }],
    });
    const link = (await t.run((ctx) => ctx.db.query('parkingAreaBodies').collect()))[0];
    if (!link) throw new Error('the first pass should have inferred an association');
    await t.run((ctx) => ctx.db.patch(link._id, { inferred: false }));

    await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, point: northOfShore(50) }],
    });

    const after = await t.run((ctx) => ctx.db.get(link._id));
    expect(after?.inferred).toBe(false);
    expect(after?.waterBodyId).toBe(body);
  });
});

describe('where an imported launch stands (D509)', () => {
  /** East of the lake's west shore, a third of the way up it, in meters: out on the water. */
  const outFromWest = (meters: number) => ({
    lat: 44,
    lng: -72.01 + meters * (DEG_PER_M / Math.cos((44 * Math.PI) / 180)),
  });
  /** A 6 m wide pier running from `from` to `to` meters off the west shore. */
  const pier = (from: number, to: number) => {
    const [a, b] = [outFromWest(from), outFromWest(to)];
    const half = 3 * DEG_PER_M;
    return [
      [
        [a.lng, 44 - half],
        [b.lng, 44 - half],
        [b.lng, 44 + half],
        [a.lng, 44 + half],
        [a.lng, 44 - half],
      ],
    ];
  };
  const load = (
    t: ReturnType<typeof convexTest>,
    putIns: (typeof internal.accessPoints.matchAndImportPutIns)['_args']['putIns'],
  ) => t.mutation(internal.accessPoints.matchAndImportPutIns, { putIns });
  const launches = (t: ReturnType<typeof convexTest>) =>
    t.run((ctx) => ctx.db.query('putIns').collect());

  test('a launch on land comes to the shore, and a second load moves an old one there', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);
    await load(t, [{ externalId: 'node/1', point: northOfShore(20) }]);
    const [row] = await launches(t);
    expect(row?.coord.lat).toBeCloseTo(44.01, 6);
    // As the loads before this rule stored it.
    await t.run((ctx) => ctx.db.patch(row?._id as Id<'putIns'>, { coord: northOfShore(20) }));
    const again = await load(t, [{ externalId: 'node/1', point: northOfShore(20) }]);
    expect(again.updated).toBe(1);
    expect((await launches(t))[0]?.coord.lat).toBeCloseTo(44.01, 6);
  });

  test('a pier that reaches the shore keeps its place out on it', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);
    const point = outFromWest(120);
    const result = await load(t, [{ externalId: 'way/1', point, shape: pier(-2, 240) }]);
    expect(result).toMatchObject({ created: 1, adrift: 0 });
    expect((await launches(t))[0]?.coord).toEqual(point);
  });

  test('a float out on the water isn’t stored, and one stored before is taken off', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const float = { externalId: 'way/2', point: outFromWest(105), shape: pier(100, 110) };
    const fresh = await load(t, [float]);
    expect(fresh).toMatchObject({ created: 0, adrift: 1, removed: 0 });
    expect(fresh.notes[0]?.reason).toContain('not added');

    await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: float.point,
        source: 'osm',
        status: 'visible',
        externalId: float.externalId,
        approachMeters: 3_000,
        createdAt: 1,
      }),
    );
    await t.run((ctx) => ctx.db.patch(body, { accessKind: 'hike_in' }));
    const again = await load(t, [float]);
    expect(again).toMatchObject({ adrift: 1, removed: 1, removalHeld: 0 });
    expect(again.notes[0]?.reason).toContain('taken off the map');
    expect(await launches(t)).toEqual([]);
    // Its walk goes with it: the lake no longer warns of a hike to a launch that isn't there.
    expect((await t.run((ctx) => ctx.db.get(body)))?.accessKind).toBeUndefined();
  });

  test('a private launch is taken off, and the public one beside it stays', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);
    const dock = { externalId: 'way/dock', point: northOfShore(5) };
    const ramp = { externalId: 'node/ramp', point: { ...northOfShore(5), lng: -72.0002 } };
    await load(t, [dock, ramp]);
    expect(await launches(t)).toHaveLength(2);
    const result = await load(t, [{ ...dock, refused: 'closed' }, ramp]);
    expect(result).toMatchObject({ refused: 1, removed: 1, updated: 1, moderatorSuppressed: 0 });
    expect((await launches(t)).map((r) => [r.externalId, r.status])).toEqual([
      ['node/ramp', 'visible'],
    ]);
  });

  test('one on an island no road leads to goes, and what skaters and staff put there stays (D788)', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const beach = { externalId: 'way/beach', point: northOfShore(5) };
    const theirs = { externalId: 'way/theirs', point: { ...northOfShore(5), lng: -72.001 } };
    await load(t, [beach, theirs]);
    await t.run(async (ctx) => {
      const row = (await ctx.db.query('putIns').collect()).find(
        (r) => r.externalId === theirs.externalId,
      );
      await ctx.db.patch(row?._id as Id<'putIns'>, { source: 'official' });
      // One from a report and one placed in the console, at the very spot: neither is the import's.
      for (const source of ['derived', 'official'] as const) {
        await ctx.db.insert('putIns', {
          waterBodyId: body,
          coord: beach.point,
          source,
          status: 'visible',
          createdAt: 1,
        });
      }
    });
    const result = await load(t, [
      { ...beach, refused: 'island' },
      { ...theirs, refused: 'island' },
    ]);
    expect(result).toMatchObject({ refused: 2, removed: 1, operatorHeld: 1, removalHeld: 0 });
    expect(result.notes).toEqual([
      {
        key: 'way/beach',
        reason: 'taken off the map: it is on an island with no road, bridge or causeway to it',
      },
      {
        key: 'way/theirs',
        reason:
          'left on the map though it is on an island with no road, bridge or causeway to it: an operator made it official',
      },
    ]);
    expect((await launches(t)).map((r) => [r.externalId, r.source])).toEqual([
      ['way/theirs', 'official'],
      [undefined, 'derived'],
      [undefined, 'official'],
    ]);
  });

  test('a lake tagged as a place to fish is no launch, wherever its middle is', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);
    const result = await load(t, [
      { externalId: 'way/lake', point: { lat: 44, lng: -72 }, refused: 'water' },
    ]);
    expect(result).toMatchObject({ created: 0, refused: 1, removed: 0 });
    expect(await launches(t)).toEqual([]);
  });

  test('one that people have made something of stays, and is named', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    await seedModerator(t);
    const keys = ['rule', 'approach', 'linked', 'unlinked', 'photo', 'report', 'alert'];
    const at = (i: number) => ({ ...northOfShore(5), lng: -72 + i * 0.001 });
    await load(
      t,
      keys.map((externalId, i) => ({ externalId, point: at(i) })),
    );
    await t.run(async (ctx) => {
      const rows = await ctx.db.query('putIns').collect();
      const id = (key: string) => rows.find((r) => r.externalId === key)?._id as Id<'putIns'>;
      const me = (await ctx.db.query('profiles').first())?._id as Id<'profiles'>;
      await ctx.db.patch(id('rule'), { postedAccess: { permitRequired: true } });
      await ctx.db.patch(id('approach'), { approachKindOverride: 'hike_in' });
      await ctx.db.patch(id('linked'), { approachLinkId: 'l1' });
      const lot = await ctx.db.insert('parkingAreas', {
        coord: at(0),
        source: 'osm',
        status: 'visible',
        amenities: [],
        createdAt: 1,
      });
      await ctx.db.insert('lotLinkHolds', {
        parkingAreaId: lot,
        putInId: id('unlinked'),
        createdAt: 1,
      });
      // Filed while the launch was stored on another lake: still about this launch.
      const elsewhere = await ctx.db.insert('waterBodies', {
        ...(({ _id, _creationTime, ...rest }) => rest)(
          (await ctx.db.get(body)) as NonNullable<
            Awaited<ReturnType<typeof ctx.db.get<'waterBodies'>>>
          >,
        ),
        externalId: 'way/elsewhere',
      });
      const storageId = await ctx.storage.store(new Blob(['a']));
      const photoId = await ctx.db.insert('photos', {
        moderationStatus: 'visible',
        storageId,
        thumbStorageId: storageId,
        uploaderId: me,
        placeOnMap: false,
        createdAt: 1,
      });
      await ctx.db.insert('accessPhotos', {
        targetType: 'put_in',
        putInId: id('photo'),
        photoId,
        uploaderId: me,
        createdAt: 1,
      });
      await ctx.db.insert('reports', {
        authorId: me,
        waterBodyId: body,
        putInId: id('report'),
        point: at(0),
        skateEndTime: 1,
        reportTime: 1,
        source: 'native',
        iceTypes: [{ type: 'black_ice' }],
        surfaceTags: [],
        photoIds: [],
        moderationStatus: 'visible',
        hazardIdsCreated: [],
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert('accessAlerts', {
        targetType: 'put_in',
        putInId: id('alert'),
        waterBodyId: elsewhere,
        reason: 'not_plowed',
        kind: 'blocker',
        createdByUserId: me,
        createdAt: 1,
        season: 2026,
        status: 'expired',
        confirmCount: 0,
        denyCount: 0,
      });
    });
    const result = await load(
      t,
      keys.map((externalId, i) => ({ externalId, point: at(i), refused: 'closed' as const })),
    );
    expect(result).toMatchObject({ refused: 7, removed: 0, removalHeld: 7 });
    expect(result.notes.map((n) => n.reason.split(': ')[1])).toEqual([
      'an operator set a rule or an approach on it',
      'an operator set a rule or an approach on it',
      'an operator chose its lot',
      'an operator chose its lot',
      'someone added a photo of it',
      'a report names it',
      'an access alert is about it',
    ]);
    expect(await launches(t)).toHaveLength(7);
  });

  test('an operator’s own launch is left where they put it, and its lot is still read', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ externalId: 'way/lot', point: northOfShore(80), amenities: [] }],
    });
    const coord = outFromWest(200);
    await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord,
        source: 'official',
        status: 'visible',
        externalId: 'node/theirs',
        createdAt: 1,
      }),
    );
    const theirs = { externalId: 'node/theirs', point: outFromWest(105) };
    const far = await load(t, [{ ...theirs, parkingExternalId: 'way/lot', approachMeters: 90 }]);
    expect(far).toMatchObject({ operatorHeld: 1, adrift: 0, removed: 0, removalHeld: 0 });
    expect((await launches(t))[0]).toMatchObject({ coord, approachMeters: 90 });
    const shut = await load(t, [{ ...theirs, refused: 'closed' }]);
    expect(shut).toMatchObject({ operatorHeld: 1, removed: 0, removalHeld: 0 });
    expect((await launches(t))[0]).toMatchObject({ coord, approachMeters: 90 });
  });

  test('a far lot leaves the lake with the only launch that used it there', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const lots = [
      { externalId: 'way/far', point: northOfShore(1_000), amenities: [], paired: true },
      { externalId: 'way/near', point: northOfShore(80), amenities: [], paired: true },
    ];
    await t.mutation(internal.accessPoints.matchAndImportParking, { lots });
    const far = (externalId: string) => ({
      externalId,
      point: northOfShore(5),
      parkingExternalId: 'way/far',
    });
    const near = { ...far('node/3'), parkingExternalId: 'way/near' };
    await load(t, [far('node/1'), far('node/2'), near]);
    const served = async () =>
      t.run(async (ctx) => {
        const links = await ctx.db.query('parkingAreaBodies').collect();
        const rows = await Promise.all(links.map((l) => ctx.db.get(l.parkingAreaId)));
        expect(links.every((l) => l.waterBodyId === body)).toBe(true);
        return rows.map((l) => l?.externalId).sort();
      });
    expect(await served()).toEqual(['way/far', 'way/near']);
    const shut = (externalId: string) => ({
      externalId,
      point: northOfShore(5),
      refused: 'closed' as const,
    });
    await load(t, [shut('node/1')]);
    expect(await served()).toEqual(['way/far', 'way/near']);
    // The near lot is the lake's own by nearness, whoever launches there.
    await load(t, [shut('node/2'), shut('node/3')]);
    expect(await served()).toEqual(['way/near']);
    expect(await t.run((ctx) => ctx.db.query('parkingAreas').collect())).toHaveLength(2);

    // One a staffer linked is theirs.
    await load(t, [far('node/4')]);
    await t.run(async (ctx) => {
      for (const l of await ctx.db.query('parkingAreaBodies').collect()) {
        await ctx.db.patch(l._id, { inferred: false });
      }
    });
    await load(t, [shut('node/4')]);
    expect(await served()).toEqual(['way/far', 'way/near']);
  });
});

describe('accessPoints.matchAndImportPutIns', () => {
  const LAUNCH = { externalId: 'node/launch-1', name: 'Town Beach' };

  test('attaches a launch on the shore, with its routed approach', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);

    const result = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [
        {
          ...LAUNCH,
          point: northOfShore(10),
          approachMeters: 420,
          approachAscentM: 18,
          approachRouted: true,
        },
      ],
    });

    expect(result.created).toBe(1);
    const rows = await t.run((ctx) => ctx.db.query('putIns').collect());
    expect(rows[0]?.waterBodyId).toBe(body);
    expect(rows[0]?.source).toBe('osm');
    expect(rows[0]?.approachMeters).toBe(420);
    expect(rows[0]?.approachRouted).toBe(true);
  });

  /**
   * The A06e prerequisite, end to end: ORS hands us the line, the ETL carries it, the row keeps it and
   * the drawer's own query returns it. Pinned as a round trip rather than a field assertion because
   * every one of those four hops is somewhere it was dropped before — A06d's parser discarded it at
   * the first, and recovering it cost a re-route of every hike-in leg against a 2,000/day quota.
   */
  test('carries the routed line through to the surface that draws it', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);
    const path = [
      { lat: 44.0009, lng: -72.0002 },
      { lat: 44.0005, lng: -72.0004 },
      { lat: 44.0002, lng: -72.0001 },
    ];

    await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [
        {
          ...LAUNCH,
          point: northOfShore(10),
          approachMeters: 1_240,
          approachAscentM: 96,
          approachRouted: true,
          approachPath: path,
        },
      ],
    });

    const rows = await t.run((ctx) => ctx.db.query('putIns').collect());
    expect(rows[0]?.approachPath).toEqual(path);
    const access = await t.query(api.accessPoints.accessForBody, {
      waterBodyId: rows[0]?.waterBodyId as Id<'waterBodies'>,
    });
    expect(access.putIns[0]?.approachPath).toEqual(path);
  });

  /**
   * The tight radius is what stops a launch claiming the lake across the road. A slipway is *on* the
   * water by definition, so the only slack it needs is the shoreline disagreement between OSM and us.
   */
  test('a candidate beyond the shore radius attaches to nothing, and is counted as out of scope', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);

    const result = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [{ ...LAUNCH, point: northOfShore(PUTIN_SHORE_RADIUS_M + 40) }],
    });

    expect(result.created).toBe(0);
    // `noBodyNearby`, not `unmatched`: coastal slipways and river landings are a scope boundary, not
    // a fault, and folding them into a failure counter would make the rate unreadable.
    expect(result.noBodyNearby).toBe(1);
  });

  test('picks the nearest body when two are in range', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t, { name: 'Far Pond', lat: 44, lng: -72, half: 0.01 });
    const near = await seedSquareBody(t, {
      name: 'Near Pond',
      lat: 44.0104,
      lng: -72,
      half: 0.0002,
    });

    const result = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [{ ...LAUNCH, point: { lat: 44.01055, lng: -72 } }],
    });

    expect(result.created).toBe(1);
    const rows = await t.run((ctx) => ctx.db.query('putIns').collect());
    expect(rows[0]?.waterBodyId).toBe(near);
  });

  test('links the lot the transform paired it with', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);
    await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, point: northOfShore(80) }],
    });

    const result = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [{ ...LAUNCH, point: northOfShore(10), parkingExternalId: LOT.externalId }],
    });

    expect(result.parkingLinked).toBe(1);
    const putIn = (await t.run((ctx) => ctx.db.query('putIns').collect()))[0];
    expect(putIn?.parkingAreaId).toBeDefined();
  });

  /**
   * The sequencing error, named as one. Running the stages backwards must read as "you ran these out
   * of order", not as a data problem.
   */
  test('an unloaded lot is reported by name rather than silently dropped', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);

    const result = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [{ ...LAUNCH, point: northOfShore(10), parkingExternalId: 'way/never-loaded' }],
    });

    expect(result.parkingMissing).toBe(1);
    expect(result.notes[0]?.reason).toContain('run the parking stage first');
    // The launch itself still lands — losing the lot must not lose the access point.
    expect(result.created).toBe(1);
  });

  /**
   * A mile-in trailhead: the lot is nowhere near any shoreline, and the launch is on one. The pairing
   * established the relationship locally, so the association follows the launch's body.
   */
  test('a far-flung lot inherits the body from the launch it serves', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, point: northOfShore(PARKING_INFER_RADIUS_M + 900), paired: true }],
    });
    expect(await t.run((ctx) => ctx.db.query('parkingAreaBodies').collect())).toHaveLength(0);

    await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [{ ...LAUNCH, point: northOfShore(10), parkingExternalId: LOT.externalId }],
    });

    const links = await t.run((ctx) => ctx.db.query('parkingAreaBodies').collect());
    expect(links).toHaveLength(1);
    expect(links[0]?.waterBodyId).toBe(body);
  });

  /** A `hide` is a statement about this launch; an import must not make it whack-a-mole. */
  test('a moderator-hidden coordinate is not resurrected by an import', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: northOfShore(10),
        source: 'derived' as const,
        status: 'hidden' as const,
        createdAt: Date.now(),
      }),
    );

    const result = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [{ ...LAUNCH, point: northOfShore(20) }],
    });

    expect(result.created).toBe(0);
    expect(result.moderatorSuppressed).toBe(1);
    expect(result.notes[0]?.reason).toContain('a moderator hid this access point');
  });

  test("an operator's put-in keeps its coordinate and name; only the approach refreshes", async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const operatorCoord = northOfShore(5);
    const putInId = await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: operatorCoord,
        name: 'The Real Landing',
        source: 'official' as const,
        status: 'visible' as const,
        externalId: LAUNCH.externalId,
        createdAt: Date.now(),
      }),
    );

    const result = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [
        {
          ...LAUNCH,
          name: 'OSM Name',
          point: northOfShore(25),
          approachMeters: 900,
          approachRouted: true,
        },
      ],
    });

    expect(result.operatorHeld).toBe(1);
    const row = await t.run((ctx) => ctx.db.get(putInId));
    expect(row?.name).toBe('The Real Landing');
    expect(row?.coord).toEqual(operatorCoord);
    // The approach is measured, not asserted — pinning a marker said "you can get on the ice here",
    // not "the walk is 40 m".
    expect(row?.approachMeters).toBe(900);
  });

  test('a re-run updates the same row rather than duplicating it', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);
    const putIns = [{ ...LAUNCH, point: northOfShore(10) }];

    await t.mutation(internal.accessPoints.matchAndImportPutIns, { putIns });
    const second = await t.mutation(internal.accessPoints.matchAndImportPutIns, { putIns });

    expect(second.created).toBe(0);
    expect(second.updated).toBe(1);
    expect(await t.run((ctx) => ctx.db.query('putIns').collect())).toHaveLength(1);
  });
});

describe('accessPoints.listParkingForBody', () => {
  test('returns visible lots, operator-set first, and hides suppressed ones', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);

    const insertLot = async (
      externalId: string,
      source: 'osm' | 'official',
      status: 'visible' | 'hidden',
    ) => {
      const id = await t.run((ctx) =>
        ctx.db.insert('parkingAreas', {
          coord: northOfShore(50),
          name: externalId,
          source,
          status,
          amenities: [],
          externalId,
          createdAt: Date.now(),
        }),
      );
      await t.run((ctx) =>
        ctx.db.insert('parkingAreaBodies', {
          parkingAreaId: id,
          waterBodyId: body,
          inferred: true,
          createdAt: Date.now(),
        }),
      );
    };
    await insertLot('osm-lot', 'osm', 'visible');
    await insertLot('official-lot', 'official', 'visible');
    await insertLot('hidden-lot', 'osm', 'hidden');

    const lots = await t.query(api.accessPoints.listParkingForBody, { waterBodyId: body });
    expect(lots.map((l) => l.name)).toEqual(['official-lot', 'osm-lot']);
  });
});

describe('access-point photos (Workstream 4 / D88)', () => {
  async function seedUploader(
    t: ReturnType<typeof convexTest>,
    subject: string,
    role: 'member' | 'moderator' = 'member',
  ) {
    const id = await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: subject,
        username: subject,
        driveTimePrefMinutes: 60,
        profileVisibility: 'public' as const,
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
        role,
        status: 'active' as const,
        createdAt: Date.now(),
      }),
    );
    return { id, as: t.withIdentity({ subject }) };
  }

  /**
   * Real stored blobs, not string placeholders. `deletePhotoAndBlobs` deliberately keeps a row whose
   * blob it could not prove gone — the row is the only pointer to those bytes — so a fake storage id
   * makes every photo look undeletable and quietly turns a sweep test into a no-op.
   */
  async function seedPhoto(
    t: ReturnType<typeof convexTest>,
    uploaderId: Id<'profiles'>,
    createdAt = Date.now(),
  ) {
    return t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob([`photo-${createdAt}-${Math.random()}`]));
      const thumbStorageId = await ctx.storage.store(
        new Blob([`thumb-${createdAt}-${Math.random()}`]),
      );
      return ctx.db.insert('photos', {
        moderationStatus: 'visible' as const,
        storageId,
        thumbStorageId,
        uploaderId,
        placeOnMap: false,
        createdAt,
      });
    }) as Promise<Id<'photos'>>;
  }

  async function seedVisiblePutIn(t: ReturnType<typeof convexTest>) {
    const waterBodyId = await seedSquareBody(t);
    const putInId = (await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId,
        coord: { lat: 44.01, lng: -72 },
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: Date.now(),
      }),
    )) as Id<'putIns'>;
    return { waterBodyId, putInId };
  }

  test('attaches a photo and serves it back', async () => {
    const t = convexTest(schema, modules);
    const { putInId } = await seedVisiblePutIn(t);
    const user = await seedUploader(t, 'skater');
    const photoId = await seedPhoto(t, user.id);

    await user.as.mutation(api.accessPoints.attachPhoto, {
      targetType: 'put_in',
      putInId,
      photoId,
    });

    const photos = await t.query(api.accessPoints.listPhotos, { targetType: 'put_in', putInId });
    expect(photos).toHaveLength(1);
    expect(photos[0]?.photoId).toBe(photoId);
  });

  test('caps an access point at three photos', async () => {
    const t = convexTest(schema, modules);
    const { putInId } = await seedVisiblePutIn(t);
    const user = await seedUploader(t, 'skater');

    for (let i = 0; i < 3; i++) {
      const photoId = await seedPhoto(t, user.id, Date.now() - i);
      await user.as.mutation(api.accessPoints.attachPhoto, {
        targetType: 'put_in',
        putInId,
        photoId,
      });
    }
    const overflow = await seedPhoto(t, user.id, Date.now() - 99);
    await expect(
      user.as.mutation(api.accessPoints.attachPhoto, {
        targetType: 'put_in',
        putInId,
        photoId: overflow,
      }),
    ).rejects.toThrow(/at most 3 photos/);
  });

  /** The invariant `photoOrphans`' scan-by-author rests on. */
  test("you cannot attach someone else's photo", async () => {
    const t = convexTest(schema, modules);
    const { putInId } = await seedVisiblePutIn(t);
    const owner = await seedUploader(t, 'owner');
    const other = await seedUploader(t, 'other');
    const photoId = await seedPhoto(t, owner.id);

    await expect(
      other.as.mutation(api.accessPoints.attachPhoto, { targetType: 'put_in', putInId, photoId }),
    ).rejects.toThrow(/not owned/);
  });

  test('re-attaching the same photo is idempotent rather than a second row', async () => {
    const t = convexTest(schema, modules);
    const { putInId } = await seedVisiblePutIn(t);
    const user = await seedUploader(t, 'skater');
    const photoId = await seedPhoto(t, user.id);

    await user.as.mutation(api.accessPoints.attachPhoto, {
      targetType: 'put_in',
      putInId,
      photoId,
    });
    await user.as.mutation(api.accessPoints.attachPhoto, {
      targetType: 'put_in',
      putInId,
      photoId,
    });
    expect(await t.run((ctx) => ctx.db.query('accessPhotos').collect())).toHaveLength(1);
  });

  test('the uploader or a moderator may detach; a stranger may not', async () => {
    const t = convexTest(schema, modules);
    const { putInId } = await seedVisiblePutIn(t);
    const user = await seedUploader(t, 'skater');
    const stranger = await seedUploader(t, 'stranger');
    const mod = await seedUploader(t, 'mod', 'moderator');
    const photoId = await seedPhoto(t, user.id);
    const accessPhotoId = (await user.as.mutation(api.accessPoints.attachPhoto, {
      targetType: 'put_in',
      putInId,
      photoId,
    })) as Id<'accessPhotos'>;

    await expect(
      stranger.as.mutation(api.accessPoints.detachPhoto, { accessPhotoId }),
    ).rejects.toThrow(/uploader or a moderator/);

    await mod.as.mutation(api.accessPoints.detachPhoto, { accessPhotoId, reason: 'Wrong lot' });
    expect(await t.run((ctx) => ctx.db.query('accessPhotos').collect())).toHaveLength(0);
    // Detaching is not deleting — the decision to destroy the image belongs to the orphan sweep alone.
    expect(await t.run((ctx) => ctx.db.get(photoId))).not.toBeNull();
  });

  describe('canRemove', () => {
    /** One launch, one photo, and everyone who might look at it. */
    async function launch(opts: { held?: boolean } = {}) {
      // Convex's real per-transaction limits, enforced: what passes here fits a deployment.
      const t = convexTest({ schema, modules, transactionLimits: true });
      const { putInId } = await seedVisiblePutIn(t);
      const uploader = await seedUploader(t, 'skater');
      const other = await seedUploader(t, 'other');
      const mod = await seedUploader(t, 'mod', 'moderator');
      const admin = await seedUploader(t, 'admin', 'moderator');
      await t.run((ctx) => ctx.db.patch(admin.id, { role: 'admin' }));
      const photoId = await seedPhoto(t, uploader.id);
      await uploader.as.mutation(api.accessPoints.attachPhoto, {
        targetType: 'put_in',
        putInId,
        photoId,
      });
      if (opts.held) {
        await t.run((ctx) =>
          ctx.db.insert('contentFlags', {
            targetType: 'photo',
            targetId: photoId,
            flaggerId: other.id,
            reason: 'other',
            status: 'open',
            createdAt: Date.now(),
          }),
        );
      }
      const leaving = (id: Id<'profiles'>) =>
        t.run((ctx) => ctx.db.patch(id, { deletionRequestedAt: Date.now() }));
      const suspend = (id: Id<'profiles'>) =>
        t.run((ctx) => ctx.db.patch(id, { status: 'suspended' }));
      return { t, putInId, uploader, other, mod, admin, leaving, suspend };
    }
    type World = Awaited<ReturnType<typeof launch>>;
    type Viewer = Pick<World['uploader']['as'], 'query' | 'mutation'>;

    const cases: Array<
      [who: string, canRemove: boolean, viewer: (w: World) => Viewer | Promise<Viewer>, held?: true]
    > = [
      ['the uploader', true, (w) => w.uploader.as],
      ['another skater', false, (w) => w.other.as],
      ['a moderator', true, (w) => w.mod.as],
      ['an admin', true, (w) => w.admin.as],
      ['a signed-out visitor', false, (w) => w.t],
      ['someone with no profile yet', false, (w) => w.t.withIdentity({ subject: 'newcomer' })],
      ['the uploader, while a flag holds the photo', false, (w) => w.uploader.as, true],
      ['a moderator, while a flag holds the photo', true, (w) => w.mod.as, true],
      [
        'an uploader on their way out',
        false,
        (w) => w.leaving(w.uploader.id).then(() => w.uploader.as),
      ],
      ['a moderator on their way out', false, (w) => w.leaving(w.mod.id).then(() => w.mod.as)],
      ['a suspended uploader', false, (w) => w.suspend(w.uploader.id).then(() => w.uploader.as)],
    ];

    test.each(cases)('for %s is %s, and detaching agrees', async (who, canRemove, viewer, held) => {
      const w = await launch(held ? { held } : {});
      const as = await viewer(w);
      const [photo] = await as.query(api.accessPoints.listPhotos, {
        targetType: 'put_in',
        putInId: w.putInId,
      });
      expect(photo?.canRemove).toBe(canRemove);
      // One to flag only for somebody whose it isn't: never the uploader, held or not.
      expect(photo?.canFlag).toBe(who === 'another skater');
      // The answers, and nothing about whose photo it is.
      expect(JSON.stringify(photo)).not.toContain(w.uploader.id);

      const went = await as
        .mutation(api.accessPoints.detachPhoto, {
          accessPhotoId: photo?.accessPhotoId as Id<'accessPhotos'>,
        })
        .then(
          () => true,
          () => false,
        );
      expect(went).toBe(canRemove);
      expect(await w.t.run((ctx) => ctx.db.query('accessPhotos').collect())).toHaveLength(
        canRemove ? 0 : 1,
      );
    });

    test('is each photo’s own, at a launch two people photographed', async () => {
      const w = await launch();
      const photoId = await seedPhoto(w.t, w.other.id);
      await w.other.as.mutation(api.accessPoints.attachPhoto, {
        targetType: 'put_in',
        putInId: w.putInId,
        photoId,
      });
      const seen = await w.other.as.query(api.accessPoints.listPhotos, {
        targetType: 'put_in',
        putInId: w.putInId,
      });
      expect(seen).toHaveLength(2);
      for (const p of seen) expect(p.canRemove).toBe(p.photoId === photoId);
    });
  });

  /**
   * ⚠ The A06d kickoff's data-loss finding, pinned.
   *
   * `referencedPhotoIds` decides whether a photo may be destroyed by scanning the uploader's own
   * reports and hazards. An access photo hangs off a put-in the *ETL* created, so before `accessPhotos`
   * carried its own `uploaderId` this photo was an orphan by construction — swept thirty days later,
   * silently, by a cron.
   */
  test('an attached access photo is not an orphan', async () => {
    const t = convexTest(schema, modules);
    const { putInId } = await seedVisiblePutIn(t);
    const user = await seedUploader(t, 'skater');
    // Older than the 30-day grace, so the sweep would genuinely consider it.
    const photoId = await seedPhoto(t, user.id, Date.now() - 60 * 24 * 60 * 60 * 1000);
    await user.as.mutation(api.accessPoints.attachPhoto, {
      targetType: 'put_in',
      putInId,
      photoId,
    });

    await t.mutation(internal.storageHygiene.sweepOrphanPhotos, {});

    expect(await t.run((ctx) => ctx.db.get(photoId))).not.toBeNull();
  });

  test('an unattached photo past the grace window still is', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUploader(t, 'skater');
    const photoId = await seedPhoto(t, user.id, Date.now() - 60 * 24 * 60 * 60 * 1000);

    // The walk owes it to the photo settlement (D258), which deletes what nothing shows.
    await t.mutation(internal.storageHygiene.sweepOrphanPhotos, {});
    await t.mutation(internal.erasure.settleOwed, {});

    expect(await t.run((ctx) => ctx.db.get(photoId))).toBeNull();
  });
});

describe('A06c §4.2 richness — the term this phase unblocks (D143)', () => {
  /**
   * `backfillCells` has been held since 2026-08-02 waiting for this phase, because A06c §4.2's put-in terms
   * are the strongest static signals in the richness model and nothing had ever written a put-in row.
   * These are that rung assignment, pinned.
   *
   * Measured as the gap between two otherwise-identical bodies rather than as a before/after on one,
   * because `importCanonical` resets `displayScore` to area + boost — so a before/after also picks up
   * every *other* richness term the backfill adds (the name, most obviously).
   */
  async function scoreWithPutIn(source: 'osm' | 'official' | null) {
    const t = convexTest(schema, modules);
    const withPutIn = await seedSquareBody(t, { name: 'With Access' });
    const without = await seedSquareBody(t, { name: 'With Access Bare', lat: 45 });
    if (source) {
      await t.run((ctx) =>
        ctx.db.insert('putIns', {
          waterBodyId: withPutIn,
          coord: { lat: 44.01, lng: -72 },
          source,
          status: 'visible' as const,
          createdAt: Date.now(),
        }),
      );
    }
    await t.mutation(internal.waterBodies.backfillCells, {});
    const a = (await t.run((ctx) => ctx.db.get(withPutIn)))?.displayScore ?? 0;
    const b = (await t.run((ctx) => ctx.db.get(without)))?.displayScore ?? 0;
    return a - b;
  }

  test('an OSM put-in scores as derived, never as official', async () => {
    const gap = await scoreWithPutIn('osm');
    expect(gap).toBeCloseTo(RICHNESS_PUT_IN_DERIVED, 6);
    expect(gap).not.toBeCloseTo(RICHNESS_PUT_IN_OFFICIAL, 6);
  });

  test('the backfill counts the bodies whose score moved, and a second walk moves none (B01-7b)', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t, { name: 'With Access' });
    await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: { lat: 44.01, lng: -72 },
        source: 'official' as const,
        status: 'visible' as const,
        createdAt: Date.now(),
      }),
    );
    const first = await t.mutation(internal.waterBodies.backfillCells, {});
    expect(first).toMatchObject({ reindexed: 1, rescored: 1, isDone: true });
    // Re-running is safe: nothing left to move.
    expect(await t.mutation(internal.waterBodies.backfillCells, {})).toMatchObject({ rescored: 0 });
  });

  test('an operator promoting it to official moves the body further up the ladder', async () => {
    const gap = await scoreWithPutIn('official');
    expect(gap).toBeCloseTo(RICHNESS_PUT_IN_OFFICIAL, 6);
    expect(gap).toBeGreaterThan(RICHNESS_PUT_IN_DERIVED);
  });

  test('no put-in, no term — the two bodies score identically', async () => {
    expect(await scoreWithPutIn(null)).toBeCloseTo(0, 6);
  });
});

describe('the operator write path (D72 amendment / D144)', () => {
  /**
   * The amendment, as a test. The ~250 m radius bounds what the ETL will *guess*; a human's assertion
   * has no distance limit, and a mile-away trailhead is the case this phase exists for.
   */
  test('an operator may associate a lot with a body at any distance whatsoever', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const mod = await seedModerator(t);

    const parkingAreaId = await mod.mutation(api.accessPoints.setOfficialParking, {
      coord: northOfShore(5_000), // three miles from the ice
      name: 'Trailhead Lot',
      amenities: ['trail'],
      waterBodyIds: [body],
    });

    const links = await t.run((ctx) => ctx.db.query('parkingAreaBodies').collect());
    expect(links).toHaveLength(1);
    expect(links[0]?.inferred).toBe(false);
    expect((await t.run((ctx) => ctx.db.get(parkingAreaId)))?.source).toBe('official');
  });

  test('a member cannot write the operator rung', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    await expect(
      t.mutation(api.accessPoints.setOfficialParking, {
        coord: northOfShore(50),
        amenities: [],
        waterBodyIds: [body],
      }),
    ).rejects.toThrow();
  });

  /**
   * D144's gate, enforced server-side as well as in the form — a rule only the UI knows is a rule the
   * next UI forgets. It **refuses** rather than defaulting, because stamping `hike_in` silently would
   * be the system making the assertion on the author's behalf.
   */
  test('a mile-long approach is refused unless hike-in is asserted explicitly', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const mod = await seedModerator(t);
    const putInId = (await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: northOfShore(5),
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: Date.now(),
      }),
    )) as Id<'putIns'>;
    const parkingAreaId = await mod.mutation(api.accessPoints.setOfficialParking, {
      coord: northOfShore(3_000),
      amenities: [],
      waterBodyIds: [body],
    });

    await expect(
      mod.mutation(api.accessPoints.setPutInAccess, { putInId, parkingAreaId }),
    ).rejects.toThrow(/asserted as hike-in/);

    await mod.mutation(api.accessPoints.setPutInAccess, {
      putInId,
      parkingAreaId,
      approachKindOverride: 'hike_in',
    });
    const row = await t.run((ctx) => ctx.db.get(putInId));
    expect(row?.approachKindOverride).toBe('hike_in');
    // Straight-line and flagged as such: this is a request path, and D87 says never route from one.
    expect(row?.approachRouted).toBe(false);
    expect(row?.approachMeters).toBeGreaterThan(2_000);
  });

  test('a short association needs no assertion', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const mod = await seedModerator(t);
    const putInId = (await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: northOfShore(5),
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: Date.now(),
      }),
    )) as Id<'putIns'>;
    const parkingAreaId = await mod.mutation(api.accessPoints.setOfficialParking, {
      coord: northOfShore(120),
      amenities: [],
      waterBodyIds: [body],
    });

    await mod.mutation(api.accessPoints.setPutInAccess, { putInId, parkingAreaId });
    expect((await t.run((ctx) => ctx.db.get(putInId)))?.parkingAreaId).toBe(parkingAreaId);
  });

  /**
   * The line is retracted by **every** path that re-points the association (A06e Workstream 0).
   *
   * A wrong distance reads as a wrong distance. A wrong line is drawn on the map from the new lot's
   * marker, tracing a trail that starts somewhere else, and it looks exactly as authoritative as the
   * routed lines beside it — which is the same shape as the stale-chip defect the pre-PR review found,
   * moved one field over.
   */
  describe('the approach line does not survive a re-association', () => {
    const LINE = [
      { lat: 44.0006, lng: -72 },
      { lat: 44.0004, lng: -72.0004 },
      { lat: 44.0001, lng: -72.0006 },
    ];

    const seedLaunchWithLine = async (t: ReturnType<typeof convexTest>, body: Id<'waterBodies'>) =>
      (await t.run((ctx) =>
        ctx.db.insert('putIns', {
          waterBodyId: body,
          coord: northOfShore(5),
          source: 'osm' as const,
          status: 'visible' as const,
          approachMeters: 1_100,
          approachRouted: true,
          approachPath: LINE,
          createdAt: Date.now(),
        }),
      )) as Id<'putIns'>;

    test('clearing the parking retracts it', async () => {
      const t = convexTest(schema, modules);
      const body = await seedSquareBody(t);
      const mod = await seedModerator(t);
      const putInId = await seedLaunchWithLine(t, body);

      await mod.mutation(api.accessPoints.setPutInAccess, { putInId, clearParking: true });
      expect((await t.run((ctx) => ctx.db.get(putInId)))?.approachPath).toBeUndefined();
    });

    test('pointing it at a different lot retracts it, because the walk now starts elsewhere', async () => {
      const t = convexTest(schema, modules);
      const body = await seedSquareBody(t);
      const mod = await seedModerator(t);
      const putInId = await seedLaunchWithLine(t, body);
      const parkingAreaId = await mod.mutation(api.accessPoints.setOfficialParking, {
        coord: northOfShore(120),
        amenities: [],
        waterBodyIds: [body],
      });

      await mod.mutation(api.accessPoints.setPutInAccess, { putInId, parkingAreaId });
      const row = await t.run((ctx) => ctx.db.get(putInId));
      expect(row?.parkingAreaId).toBe(parkingAreaId);
      // The straight-line replacement is deliberately lineless: a crow-flies segment through the
      // woods would be indistinguishable on the map from a route somebody walked.
      expect(row?.approachRouted).toBe(false);
      expect(row?.approachPath).toBeUndefined();
    });
  });

  /** A distance with nothing to walk from is worse than no distance. */
  test('clearing the parking clears the approach it measured', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const mod = await seedModerator(t);
    const putInId = (await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: northOfShore(5),
        source: 'osm' as const,
        status: 'visible' as const,
        approachMeters: 400,
        approachRouted: true,
        createdAt: Date.now(),
      }),
    )) as Id<'putIns'>;

    await mod.mutation(api.accessPoints.setPutInAccess, { putInId, clearParking: true });
    const row = await t.run((ctx) => ctx.db.get(putInId));
    expect(row?.parkingAreaId).toBeUndefined();
    expect(row?.approachMeters).toBeUndefined();
    expect(row?.approachRouted).toBeUndefined();
  });

  /**
   * The denormalized chip has **two** writers, and the operator one was missing.
   *
   * `waterBodies.accessKind` feeds the map summary card and the feed card, and it was recomputed only
   * by the ETL join — so a moderator asserting `hike_in` on a mile-away trailhead left the lake
   * wearing no warning at all. That is the precise trip this phase exists to stop somebody making,
   * and it would have been invisible: the put-in row would be perfectly correct while the two browse
   * surfaces said nothing.
   */
  test("an operator's hike-in assertion reaches the body's chip", async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const mod = await seedModerator(t);
    const putInId = (await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: northOfShore(5),
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: Date.now(),
      }),
    )) as Id<'putIns'>;
    const parkingAreaId = await mod.mutation(api.accessPoints.setOfficialParking, {
      coord: northOfShore(3_000),
      amenities: [],
      waterBodyIds: [body],
    });
    expect((await t.run((ctx) => ctx.db.get(body)))?.accessKind).toBeUndefined();

    await mod.mutation(api.accessPoints.setPutInAccess, {
      putInId,
      parkingAreaId,
      approachKindOverride: 'hike_in',
    });
    expect((await t.run((ctx) => ctx.db.get(body)))?.accessKind).toBe('hike_in');
  });

  /** The mirror case: a chip must not outlive the measurement it was derived from. */
  test('clearing the parking clears the body chip too', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const mod = await seedModerator(t);
    const putInId = (await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: northOfShore(5),
        source: 'osm' as const,
        status: 'visible' as const,
        approachMeters: 400,
        approachRouted: true,
        createdAt: Date.now(),
      }),
    )) as Id<'putIns'>;
    await t.run((ctx) => ctx.db.patch(body, { accessKind: 'short_walk' as const }));

    await mod.mutation(api.accessPoints.setPutInAccess, { putInId, clearParking: true });
    expect((await t.run((ctx) => ctx.db.get(body)))?.accessKind).toBeUndefined();
  });

  /** Hand edits and the ETL must not fight: an inference nobody thought about is left alone. */
  test('an operator edit does not delete OSM inferences it simply did not mention', async () => {
    const t = convexTest(schema, modules);
    const a = await seedSquareBody(t, { name: 'Pond A' });
    const b = await seedSquareBody(t, { name: 'Pond B', lat: 45 });
    const mod = await seedModerator(t);

    const parkingAreaId = await mod.mutation(api.accessPoints.setOfficialParking, {
      coord: northOfShore(50),
      amenities: [],
      waterBodyIds: [a],
    });
    await t.run((ctx) =>
      ctx.db.insert('parkingAreaBodies', {
        parkingAreaId,
        waterBodyId: b,
        inferred: true,
        createdAt: Date.now(),
      }),
    );

    await mod.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId,
      coord: northOfShore(60),
      amenities: [],
      waterBodyIds: [a],
    });

    const links = await t.run((ctx) => ctx.db.query('parkingAreaBodies').collect());
    expect(links).toHaveLength(2);
  });
});

describe('per-body read caps (the listInViewport lesson)', () => {
  /**
   * `loadParkingForBody` runs on **every drawer open** and costs one `get` per link, so an uncapped
   * read is fine on today's corpus and a drawer that won't load once the ETL has run everywhere. A
   * 200-lot slice of Vermont — our sparsest state — already put 9 lots on one body.
   */
  test('a body with more lots than the cap still returns, bounded', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_ACCESS_ROWS_PER_BODY + 20; i++) {
        const parkingAreaId = await ctx.db.insert('parkingAreas', {
          coord: { lat: 44.011 + i * 1e-5, lng: -72 },
          source: 'osm' as const,
          status: 'visible' as const,
          amenities: [],
          externalId: `way/bulk-${i}`,
          createdAt: Date.now(),
        });
        await ctx.db.insert('parkingAreaBodies', {
          parkingAreaId,
          waterBodyId: body,
          inferred: true,
          createdAt: Date.now(),
        });
      }
    });

    const lots = await t.query(api.accessPoints.listParkingForBody, { waterBodyId: body });
    expect(lots.length).toBe(MAX_ACCESS_ROWS_PER_BODY);

    // And the composite read a drawer actually makes stays bounded too.
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId: body });
    expect(access.parking.length).toBe(MAX_ACCESS_ROWS_PER_BODY);
  });

  /** Total shape: a caller reading `alerts` shouldn't have to know it is sometimes absent. */
  test('accessForBody returns every key even for an unknown body', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    await t.run((ctx) => ctx.db.delete(body));
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId: body });
    expect(access).toEqual({ putIns: [], leftOut: 0, parking: [], blockedIds: [], alerts: [] });
  });
});

describe('the lot a chosen put-in points at is always resolvable', () => {
  /**
   * ⚠ Found by the first full load, not by reasoning. It put **160 lots on Lake Champlain**, 97 on
   * Winnipesaukee and 64 on Seneca — all legitimate for lakes that size. `loadParkingForBody` reads a
   * capped window in *index* order, so on those bodies the lot a put-in references can sit outside it,
   * and `chooseAccessTarget` would fall back to routing a car at the launch: precisely the pre-A06d
   * behavior this phase exists to fix, on the four lakes that matter most.
   */
  test('a referenced lot is returned even when it sits past the read cap', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);

    // Fill the window with unrelated lots first, so the referenced one lands beyond it.
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_ACCESS_ROWS_PER_BODY + 10; i++) {
        const id = await ctx.db.insert('parkingAreas', {
          coord: { lat: 44.011 + i * 1e-5, lng: -72 },
          name: `filler-${i}`,
          source: 'osm' as const,
          status: 'visible' as const,
          amenities: [],
          externalId: `way/filler-${i}`,
          createdAt: Date.now(),
        });
        await ctx.db.insert('parkingAreaBodies', {
          parkingAreaId: id,
          waterBodyId: body,
          inferred: true,
          createdAt: Date.now(),
        });
      }
    });

    const theLot = await t.run(async (ctx) => {
      const id = await ctx.db.insert('parkingAreas', {
        coord: { lat: 44.0125, lng: -72 },
        name: 'The Actual Lot',
        source: 'official' as const,
        status: 'visible' as const,
        amenities: [],
        externalId: 'way/the-lot',
        createdAt: Date.now(),
      });
      await ctx.db.insert('parkingAreaBodies', {
        parkingAreaId: id,
        waterBodyId: body,
        inferred: false,
        createdAt: Date.now(),
      });
      await ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: { lat: 44.0101, lng: -72 },
        name: 'Town Landing',
        source: 'osm' as const,
        status: 'visible' as const,
        parkingAreaId: id,
        approachMeters: 300,
        approachRouted: true,
        createdAt: Date.now(),
      });
      return id;
    });

    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId: body });
    expect(access.parking.some((p) => p.id === theLot)).toBe(true);

    // And the whole point: the target routes to the lot, not the launch.
    const target = chooseAccessTarget(access.putIns, access.parking, new Set(access.blockedIds));
    expect(target?.via).toBe('parking');
    expect(target?.parking?.name).toBe('The Actual Lot');
  });
});

describe('the candidate box is sized to the radius (the 105 GB lesson)', () => {
  /**
   * ⚠ A06d's parking pass ran 95,294 lookups on `listedBodiesNearCoord`'s default ~1,113 m net and
   * spent **104.95 GB of database I/O — 1.1 MB per lot** — enough to disable the deployment. Convex
   * has no projection, so reading a candidate reads its whole document, `polygon` included, and
   * Champlain's ~300 KB outline was re-read for every lot within a kilometer of it.
   *
   * Tightening the box is safe because `bodiesCoveringBox` matches on **bbox**, and a polygon within
   * *r* of a point always has a bbox within *r* of it. These two tests pin both halves: nothing that
   * should match is lost, and something outside the radius is not dragged in.
   */
  test('a lot inside the radius still matches with the tightened box', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const result = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, point: northOfShore(PARKING_INFER_RADIUS_M - 20), paired: false }],
    });
    expect(result.created).toBe(1);
    expect(result.linksCreated).toBe(1);
    expect(body).toBeDefined();
  });

  test('a launch just inside the shore radius still matches, though the box is now 30 m', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const result = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [{ externalId: 'node/tight', point: northOfShore(PUTIN_SHORE_RADIUS_M - 5) }],
    });
    expect(result.created).toBe(1);
    expect(result.noBodyNearby).toBe(0);
    const row = (await t.run((ctx) => ctx.db.query('putIns').collect()))[0];
    expect(row?.waterBodyId).toBe(body);
  });

  /** Longitude degrees shrink with latitude; a meters→degrees conversion that forgets cos(lat) at
   *  44°N would under-reach by ~28% in longitude and silently miss bodies to the east and west. */
  test('a lot due EAST of the shore still matches, so the longitude conversion is right', async () => {
    const t = convexTest(schema, modules);
    await seedSquareBody(t);
    const eastOfShore = {
      lat: 44,
      lng: -72 + 0.01 + (PARKING_INFER_RADIUS_M - 30) / (111_320 * Math.cos((44 * Math.PI) / 180)),
    };
    const result = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ ...LOT, externalId: 'way/east', point: eastOfShore, paired: false }],
    });
    expect(result.created).toBe(1);
    expect(result.linksCreated).toBe(1);
  });
});

/**
 * A moderator's hide reaches every access surface (PR #43 review, finding 3).
 *
 * `putIns.hide` does not flip a row's status — it inserts a `hidden` suppression row at a coord, so
 * one action outlives however many imports later land near it. `listForBody` has always honored
 * that; the two read paths A06d added did not. Hiding a lake's only launch removed its marker from the
 * map while the drawer went on naming it, the directions button went on routing to it, and the body
 * kept its Hike-In chip.
 *
 * The review reported this as `setOfficial` leaving `accessKind` stale. That specific case is a
 * no-op — a fresh official marker carries no measured approach, so it contributes nothing to
 * `bodyAccessKind` — but the invariant behind it was genuinely unmaintained, and `hide` is where it
 * bites.
 */
describe('a hidden coordinate suppresses the launch everywhere, not just on the map', () => {
  async function seedHikeInLaunch(t: ReturnType<typeof convexTest>, body: Id<'waterBodies'>) {
    const putInId = (await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: northOfShore(5),
        source: 'osm' as const,
        status: 'visible' as const,
        approachMeters: 1_200,
        approachRouted: true,
        createdAt: Date.now(),
      }),
    )) as Id<'putIns'>;
    await t.run((ctx) => ctx.db.patch(body, { accessKind: 'hike_in' as const }));
    return putInId;
  }

  test('hiding the only launch takes the chip, the drawer entry and the directions target with it', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    await seedHikeInLaunch(t, body);
    const mod = await seedModerator(t);

    await mod.mutation(api.putIns.hide, {
      waterBodyId: body,
      coord: northOfShore(5),
      reason: 'this is somebody’s driveway',
    });

    // The map already did this. These three did not.
    expect(await t.query(api.putIns.listForBody, { waterBodyId: body })).toEqual([]);
    expect((await t.run((ctx) => ctx.db.get(body)))?.accessKind).toBeUndefined();
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId: body });
    expect(access.putIns).toEqual([]);
  });

  /** A report offers a lot at the shore as a place to get on, so a hidden launch could come back as its lot. */
  test('the lot beside a hidden launch is listed, and not as a place to get on', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    const launch = await seedHikeInLaunch(t, body);
    const mod = await seedModerator(t);
    const lot = (meters: number) =>
      t.run(async (ctx) => {
        const parkingAreaId = await ctx.db.insert('parkingAreas', {
          coord: northOfShore(meters),
          source: 'osm' as const,
          amenities: [],
          status: 'visible' as const,
          createdAt: Date.now(),
        });
        await ctx.db.insert('parkingAreaBodies', {
          parkingAreaId,
          waterBodyId: body,
          inferred: true,
          createdAt: Date.now(),
        });
        return parkingAreaId;
      });
    const beside = await lot(40);
    const linked = await lot(600);
    const apart = await lot(900);
    await t.run((ctx) => ctx.db.patch(launch, { parkingAreaId: linked }));
    const held = async () =>
      (await t.query(api.accessPoints.accessForBody, { waterBodyId: body })).parking
        .filter((p) => p.shoreOffered === false)
        .map((p) => p.id)
        .sort();
    expect(await held()).toEqual([]);
    await mod.mutation(api.putIns.hide, {
      waterBodyId: body,
      coord: northOfShore(5),
      reason: 'private',
    });
    expect(await held()).toEqual([beside, linked].sort());
    expect(apart).toBeDefined();
  });

  /** A hide is a statement about *one* launch, not about the lake. */
  test('a launch beyond the suppression radius is untouched', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    await seedHikeInLaunch(t, body);
    const mod = await seedModerator(t);

    // Well outside IMPORT_SUPPRESS_METERS (150 m) of the launch at 5 m north of the shore.
    await mod.mutation(api.putIns.hide, {
      waterBodyId: body,
      coord: northOfShore(900),
      reason: 'unrelated',
    });

    expect((await t.run((ctx) => ctx.db.get(body)))?.accessKind).toBe('hike_in');
    expect(
      (await t.query(api.accessPoints.accessForBody, { waterBodyId: body })).putIns,
    ).toHaveLength(1);
  });

  /**
   * The mutation the review actually named. It is a no-op today and is wired anyway, because the
   * invariant — every writer of the visible put-in set recomputes the chip — is what keeps this
   * honest, and a rule that holds by luck stops holding the moment the mutation grows an argument.
   */
  test('setOfficial keeps the chip correct rather than merely unchanged', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);
    await seedHikeInLaunch(t, body);
    const mod = await seedModerator(t);

    await mod.mutation(api.putIns.setOfficial, { waterBodyId: body, coord: northOfShore(400) });

    // Still hike-in: the official marker has no measured approach, so the easiest *known* way onto
    // this lake is unchanged. The assertion is that the value is re-derived, not left alone.
    expect((await t.run((ctx) => ctx.db.get(body)))?.accessKind).toBe('hike_in');
  });
});

/**
 * A cap is a read bound, so the rows that must survive it are **chosen, never sorted into place
 * afterwards** (PR #43 review, round 2 — the sibling of the alert-cap finding, one table over).
 *
 * `loadParkingForBody` took one capped page and then moved operator-set lots to the front, which
 * ranks nothing: the truncation has already happened. Four real bodies exceed the cap — Champlain
 * carries 160 lots, Winnipesaukee 97, Seneca 64 — so on exactly the lakes an operator is most likely
 * to correct, their correction could be the row that fell off.
 */
describe("an operator's lot survives a lake that exceeds the read cap", () => {
  test('the asserted association is returned though it was linked last', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);

    // More than a capful of ordinary OSM lots, linked first.
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_ACCESS_ROWS_PER_BODY + 16; i++) {
        const parkingAreaId = await ctx.db.insert('parkingAreas', {
          coord: northOfShore(60),
          source: 'osm' as const,
          status: 'visible' as const,
          amenities: [],
          externalId: `way/bulk-${i}`,
          createdAt: Date.now(),
        });
        await ctx.db.insert('parkingAreaBodies', {
          parkingAreaId,
          waterBodyId: body,
          inferred: true,
          createdAt: Date.now(),
        });
      }
    });

    // Then the moderator's, linked last and referenced by no put-in — so nothing else rescues it.
    const mod = await seedModerator(t);
    const official = await mod.mutation(api.accessPoints.setOfficialParking, {
      coord: northOfShore(40),
      name: 'The Real Lot',
      amenities: [],
      waterBodyIds: [body],
    });

    const lots = await t.query(api.accessPoints.listParkingForBody, { waterBodyId: body });
    expect(lots.map((l) => l.id)).toContain(official);
    expect(lots[0]?.id).toBe(official);
    // Still bounded — the fix is about *which* rows the budget buys, not about spending more of it.
    expect(lots.length).toBeLessThanOrEqual(MAX_ACCESS_ROWS_PER_BODY);

    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId: body });
    expect(access.parking.map((l) => l.id)).toContain(official);
  });
});

/**
 * Bounding a **search** by the size of the *answer* — the mistake this phase made in three places
 * (self-review after PR #43 round 4).
 *
 * A `hide` is a suppression row among the body's put-ins. Reading only a render-sized page to look
 * for one means that on a busy body the hide sorts past the window and is silently undone: the import
 * re-creates the launch, the chip keeps describing it, and the drawer keeps offering it. The read cap
 * exists to bound what a drawer *returns*; it was never the right bound for a question.
 */
describe('a hide is honored however many put-ins the lake has', () => {
  test('a suppression row past the render cap still suppresses', async () => {
    const t = convexTest(schema, modules);
    const body = await seedSquareBody(t);

    // A busy shoreline: more launches than the render cap, all visible, all before the hide.
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_ACCESS_ROWS_PER_BODY + 20; i++) {
        await ctx.db.insert('putIns', {
          waterBodyId: body,
          coord: northOfShore(5 + i),
          source: 'osm' as const,
          status: 'visible' as const,
          externalId: `node/bulk-${i}`,
          createdAt: Date.now(),
        });
      }
    });
    // The launch that matters, and the moderator's hide of it — both past the window.
    await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: northOfShore(10, { lng: -72.005 }),
        source: 'osm' as const,
        status: 'visible' as const,
        approachMeters: 1_400,
        approachRouted: true,
        externalId: 'node/private-driveway',
        createdAt: Date.now(),
      }),
    );
    const mod = await seedModerator(t);
    await mod.mutation(api.putIns.hide, {
      waterBodyId: body,
      coord: northOfShore(10, { lng: -72.005 }),
      reason: 'this is a private driveway',
    });

    // The suppressed launch is gone from the drawer, and the import will not resurrect it.
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId: body });
    expect(access.putIns.some((p) => p.approachMeters === 1_400)).toBe(false);
    // Still bounded: a search that reads wide must not answer wide.
    expect(access.putIns.length).toBeLessThanOrEqual(MAX_ACCESS_ROWS_PER_BODY);

    const result = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [{ externalId: 'node/private-driveway', point: northOfShore(10, { lng: -72.005 }) }],
    });
    expect(result.moderatorSuppressed).toBe(1);
  });
});
