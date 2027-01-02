/**
 * What a launch is called, everywhere the server says it (D756): the lake's list, the map's marks, a
 * report's page and its card read one rule over one set of rows, so they all have to come out the same.
 */

import { destinationPoint, type LatLng } from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { launchNameOf } from './lib/putInNames';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
type T = ReturnType<typeof convexTest>;

const T0 = Date.UTC(2027, 0, 5, 15);
const READER = { subject: 'reader' };
const MIDDLE = { lat: 44, lng: -72 };
const from = (bearing: number, meters: number, at: LatLng = MIDDLE) =>
  destinationPoint(at, bearing, meters);

const square = ({ lat, lng }: LatLng, half: number) => ({
  polygon: {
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
  },
  bbox: { minLat: lat - half, minLng: lng - half, maxLat: lat + half, maxLng: lng + half },
  centroid: { lat, lng },
});

/** A lake five and a half kilometers from its middle to each shore. */
const seedLake = (t: T) =>
  t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      ...square(MIDDLE, 0.05),
      name: 'Big Lake',
      type: 'lakePond',
      source: 'osm',
      externalId: 'way/big',
      interiorPoint: MIDDLE,
      surfaceAreaSqM: 8e7,
      states: ['NH'],
      searchText: 'Big Lake',
      dedupStatus: 'clean',
      createdAt: T0,
    }),
  );

const seedBay = (t: T, waterBodyId: Id<'waterBodies'>, name: string, at: LatLng, sqM = 1e6) =>
  t.run(async (ctx) =>
    ctx.db.insert('waterBodySubAreas', {
      ...square(at, 0.01),
      waterBodyId,
      name,
      searchText: name,
      surfaceAreaSqM: sqM,
      displayScore: 0,
      minVisibleZoom: 10,
      createdByUserId: await ctx.db.insert('profiles', profile(name)),
      createdAt: T0,
      updatedAt: T0,
    }),
  );

const seedLandmark = (t: T, waterBodyId: Id<'waterBodies'>, name: string, point: LatLng) =>
  t.run((ctx) =>
    ctx.db.insert('bodyLandmarks', {
      waterBodyId,
      name,
      kind: 'point',
      point,
      source: 'osm',
      externalIds: [],
      aliases: [],
      createdAt: T0,
      updatedAt: T0,
    }),
  );

const seedLaunch = (
  t: T,
  waterBodyId: Id<'waterBodies'>,
  coord: LatLng,
  over: Partial<Doc<'putIns'>> = {},
) =>
  t.run((ctx) =>
    ctx.db.insert('putIns', {
      waterBodyId,
      coord,
      source: 'osm',
      status: 'visible',
      createdAt: T0,
      ...over,
    }),
  );

const seedLot = (t: T, waterBodyId: Id<'waterBodies'>, coord: LatLng, name?: string) =>
  t.run(async (ctx) => {
    const id = await ctx.db.insert('parkingAreas', {
      coord,
      source: 'osm',
      status: 'visible',
      amenities: [],
      ...(name !== undefined ? { name } : {}),
      createdAt: T0,
    });
    await ctx.db.insert('parkingAreaBodies', {
      parkingAreaId: id,
      waterBodyId,
      inferred: true,
      createdAt: T0,
    });
    return id;
  });

const profile = (subject: string) => ({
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
  role: 'member' as const,
  status: 'active' as const,
  createdAt: T0,
});

const access = (t: T, waterBodyId: Id<'waterBodies'>, subAreaId?: Id<'waterBodySubAreas'>) =>
  t.query(api.accessPoints.accessForBody, { waterBodyId, ...(subAreaId ? { subAreaId } : {}) });
const marks = (t: T, waterBodyId: Id<'waterBodies'>) =>
  t.query(api.putIns.listForBody, { waterBodyId });

async function seedReport(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  author: string,
  over: Partial<Doc<'reports'>>,
) {
  return t.run(async (ctx) =>
    ctx.db.insert('reports', {
      authorId: await ctx.db.insert('profiles', profile(author)),
      waterBodyId,
      point: MIDDLE,
      skateEndTime: T0,
      reportTime: T0,
      source: 'native',
      iceTypes: [],
      surfaceTags: [],
      photoIds: [],
      hazardIdsCreated: [],
      moderationStatus: 'visible',
      createdAt: T0,
      updatedAt: T0,
      ...over,
    }),
  );
}

describe('a launch is called one thing everywhere (D756)', () => {
  test('the list, the map, the report’s page and its card, told apart in the same words', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const south = from(180, 5_500);
    const bay = await seedBay(t, lake, 'Alton Bay', south);
    await seedLandmark(t, lake, 'Mount Major', from(270, 300, from(270, 500, south)));
    const lot = await seedLot(t, lake, from(90, 560, south), 'Fishing Access');
    const inBay = { subAreaId: bay };
    const west = await seedLaunch(t, lake, from(270, 500, south), inBay);
    const east = await seedLaunch(t, lake, from(90, 500, south), { ...inBay, parkingAreaId: lot });
    const middle = await seedLaunch(t, lake, from(0, 400, south), inBay);
    const want = new Map([
      [west, 'Alton Bay launch, by Mount Major'],
      [east, 'Alton Bay launch, by Fishing Access'],
      [middle, 'Alton Bay launch, north'],
    ]);

    const listed = (await access(t, lake)).putIns;
    expect(new Map(listed.map((p) => [p.id, p.name]))).toEqual(want);
    expect(new Map((await marks(t, lake)).map((m) => [m.id, m.called]))).toEqual(want);
    // In the bay's own view too, where the others on the lake aren't listed.
    expect(new Map((await access(t, lake, bay)).putIns.map((p) => [p.id, p.name]))).toEqual(want);

    const reportId = await seedReport(t, lake, 'author', {
      putInId: west,
      point: from(270, 500, south),
    });
    const as = t.withIdentity(READER);
    expect(await as.query(api.accessAlerts.forReport, { reportId })).toMatchObject({
      gotOnAt: { name: want.get(west) },
    });
    const { page } = await as.query(api.reports.listCardsByWaterBody, {
      waterBodyId: lake,
      paginationOpts: { numItems: 5, cursor: null },
    });
    expect(page[0]?.putInName).toBe(want.get(west));
  });

  test('a big lake’s main part names nothing, and its town does, on a lake in more than one', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const broad = await seedBay(t, lake, 'Broad Lake', MIDDLE, 1.5e8);
    const north = from(0, 5_500);
    await seedLaunch(t, lake, north, { subAreaId: broad });
    const name = async () => (await access(t, lake)).putIns[0]?.name;
    expect(await name()).toBe('North side launch');
    const facts = async (towns: [string, LatLng][]) =>
      t.run(async (ctx) => {
        const townEntries = [];
        for (const [town, at] of towns)
          townEntries.push({
            name: town,
            state: 'NH',
            id: await ctx.db.insert('adminAreas', {
              ...square(at, 0.04),
              name: town,
              level: 'town',
              state: 'NH',
              externalId: `tiger/${town}`,
              createdAt: T0,
            }),
          });
        await ctx.db.insert('bodyGeoFacts', { waterBodyId: lake, townEntries });
      });
    await facts([['Moultonborough', north]]);
    expect(await name()).toBe('North side launch');
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('bodyGeoFacts').collect()) await ctx.db.delete(row._id);
    });
    await facts([
      ['Alton', from(180, 5_500)],
      ['Moultonborough', north],
    ]);
    expect(await name()).toBe('Moultonborough launch');
    expect((await marks(t, lake))[0]?.called).toBe('Moultonborough launch');
  });

  test('a marina’s docks are one launch, and one with a photo of its own keeps its place', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const south = from(180, 5_500);
    const docks: Id<'putIns'>[] = [];
    for (let i = 0; i < 5; i++) docks.push(await seedLaunch(t, lake, from(90, i * 20, south)));
    const lot = await seedLot(t, lake, from(180, 60, south));
    const withLot = await seedLaunch(t, lake, from(90, 110, south), {
      parkingAreaId: lot,
      approachMeters: 60,
    });
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['x']));
      const uploaderId = await ctx.db.insert('profiles', profile('photographer'));
      const photoId = await ctx.db.insert('photos', {
        storageId,
        thumbStorageId: storageId,
        uploaderId,
        placeOnMap: false,
        moderationStatus: 'visible',
        createdAt: T0,
      });
      await ctx.db.insert('accessPhotos', {
        targetType: 'put_in',
        putInId: docks[2] as Id<'putIns'>,
        photoId,
        uploaderId,
        createdAt: T0,
      });
    });
    const hidden = docks[3] as Id<'putIns'>;
    await t.run(async (ctx) => {
      const photo = await ctx.db.query('photos').first();
      if (photo === null) throw new Error('no photo');
      const { _id, _creationTime, ...rest } = photo;
      const photoId = await ctx.db.insert('photos', { ...rest, moderationStatus: 'hidden' });
      await ctx.db.insert('accessPhotos', {
        targetType: 'put_in',
        putInId: hidden,
        photoId,
        uploaderId: photo.uploaderId,
        createdAt: T0,
      });
    });
    const { putIns, parking } = await access(t, lake);
    expect(putIns[0]).toMatchObject({ id: withLot, name: 'South side launch' });
    expect(putIns).toHaveLength(6);
    for (const p of putIns.slice(1))
      expect(p).toMatchObject({ sameAs: withLot, name: 'South side launch' });
    expect(putIns.filter((p) => p.ownThings).map((p) => p.id)).toEqual([docks[2]]);
    expect(parking[0]?.called).toBe('Parking lot');
    // The map marks the one place, the same dock the list does.
    expect((await marks(t, lake)).map((m) => m.id)).toEqual([withLot]);
  });

  test('the one that stands for the others has their lot and their walk, where it has none', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const south = from(180, 5_500);
    const named = await seedLaunch(t, lake, south, { name: 'Town Docks' });
    const lot = await seedLot(t, lake, from(180, 60, south));
    const approachPath = [from(180, 60, south), from(90, 30, south)];
    await seedLaunch(t, lake, from(90, 30, south), {
      parkingAreaId: lot,
      approachMeters: 60,
      approachPath,
    });
    expect((await access(t, lake)).putIns[0]).toMatchObject({
      id: named,
      name: 'Town Docks',
      parkingAreaId: lot,
      approachMeters: 60,
      // The console edits the row, and the row has none.
      lotFromBeside: true,
    });
    // The map draws the walk the page describes.
    expect(await marks(t, lake)).toMatchObject([{ id: named, approachPath }]);
    // One staff said is a hike in keeps that, and no dock's shorter walk.
    await t.run((ctx) => ctx.db.patch(named, { approachKindOverride: 'hike_in' }));
    const hike = (await access(t, lake)).putIns[0];
    expect(hike).toMatchObject({ id: named, approachKindOverride: 'hike_in' });
    expect(hike?.parkingAreaId).toBeUndefined();
    expect((await marks(t, lake))[0]?.approachPath).toBeUndefined();
  });

  test('a gate locked at one of the docks is locked at the one that stands for them', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const south = from(180, 5_500);
    const named = await seedLaunch(t, lake, south, { name: 'Town Docks' });
    const dock = await seedLaunch(t, lake, from(90, 30, south));
    await t.run(async (ctx) => {
      await ctx.db.insert('accessAlerts', {
        targetType: 'put_in',
        putInId: dock,
        waterBodyId: lake,
        reason: 'gate_locked',
        kind: 'blocker',
        season: 2026,
        confirmCount: 0,
        denyCount: 0,
        status: 'active',
        createdByUserId: await ctx.db.insert('profiles', profile('finder')),
        createdAt: Date.now(),
        expiresAt: Date.now() + 86_400_000,
      });
    });
    const answer = await access(t, lake);
    expect(answer.blockedIds.sort()).toEqual([dock, named].sort());
    expect(answer.alerts).toMatchObject([{ putInId: dock, shownAt: named }]);
    expect(answer.putIns.some((p) => p.ownThings)).toBe(false);
    // With a rule of its own it has a place of its own, and what's found there is found there alone.
    await t.run((ctx) => ctx.db.patch(dock, { postedAccess: { note: 'Members only' } }));
    const apart = await access(t, lake);
    expect(apart.blockedIds).toEqual([dock]);
    expect(apart.alerts[0]?.shownAt).toBeUndefined();
  });

  test('a spot from reports is called apart from the launches, and by its own bay', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const south = from(180, 5_560);
    await seedLaunch(t, lake, from(90, 1_000, south));
    await seedLandmark(t, lake, 'Doe Point', from(270, 300, south));
    await seedReport(t, lake, 'one', { point: south, pointPlaced: true });
    const spot = async () => (await marks(t, lake)).find((m) => m.cluster)?.called;
    expect(await spot()).toBe('South side launch, by Doe Point');
    await seedBay(t, lake, 'Alton Bay', south);
    expect(await spot()).toBe('Alton Bay launch');
  });

  test('the lots are told apart the same way', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const south = from(180, 5_600);
    const bay = await seedBay(t, lake, 'Alton Bay', south);
    const inBay = await seedLot(t, lake, south);
    await seedLaunch(t, lake, from(0, 50, south), { subAreaId: bay, parkingAreaId: inBay });
    await seedLot(t, lake, from(0, 5_600));
    await seedLot(t, lake, from(90, 5_600), 'Church lot');
    const { parking } = await access(t, lake);
    expect(parking.map(({ name, called }) => [name, called])).toEqual([
      [undefined, 'Alton Bay parking'],
      [undefined, 'North side parking'],
      ['Church lot', 'Church lot'],
    ]);
    // A report says which of the two was full, by the name the lake's page has.
    const reportId = await seedReport(t, lake, 'parker', { parkingAreaId: inBay });
    const reader = t.withIdentity(READER);
    const seen = () => reader.query(api.accessAlerts.forReport, { reportId });
    expect((await seen())?.parkedAt?.name).toBe('Alton Bay parking');
    await t.run(async (ctx) => {
      const author = (await ctx.db.get(reportId))?.authorId as Id<'profiles'>;
      await ctx.db.insert('accessAlerts', {
        targetType: 'parking_area',
        parkingAreaId: inBay,
        waterBodyId: lake,
        reportId,
        reason: 'lot_full',
        kind: 'blocker',
        season: 2026,
        confirmCount: 0,
        denyCount: 0,
        status: 'active',
        createdByUserId: author,
        createdAt: Date.now(),
        expiresAt: Date.now() + 86_400_000,
      });
    });
    expect((await seen())?.places).toEqual([{ name: 'Alton Bay parking', reasons: ['lot_full'] }]);
    // The bay's page has the one of them, by the same name.
    const inTheBay = await access(t, lake, bay);
    expect(inTheBay.parking.map((lot) => lot.called)).toEqual(['Alton Bay parking']);
  });

  test('a lot named “Parking lot” and one with no name aren’t called the same', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    await seedLot(t, lake, from(180, 5_600), 'Parking Lot');
    await seedLot(t, lake, from(0, 5_600));
    const called = (await access(t, lake)).parking.map((lot) => lot.called.toLowerCase());
    expect(new Set(called).size).toBe(2);
  });

  test('one query that names two launches of a lake reads the lake once', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const ids = [
      await seedLaunch(t, lake, from(180, 5_500)),
      await seedLaunch(t, lake, from(0, 5_500)),
    ];
    await t.run(async (ctx) => {
      let reads = 0;
      const query = ctx.db.query.bind(ctx.db);
      ctx.db.query = ((table: 'putIns') => {
        if (table === 'putIns') reads++;
        return query(table);
      }) as typeof ctx.db.query;
      const names: (string | undefined)[] = [];
      for (const id of ids) {
        const row = await ctx.db.get(id);
        if (row !== null) names.push(await launchNameOf(ctx, row, MIDDLE));
      }
      expect(names).toEqual(['South side launch', 'North side launch']);
      expect(reads).toBe(1);
    });
  });

  test('a lake with no interior point still says which side each is on', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    await t.run((ctx) => ctx.db.patch(lake, { interiorPoint: undefined }));
    const south = await seedLaunch(t, lake, from(180, 5_500));
    await seedLaunch(t, lake, from(0, 5_500));
    const names = ['South side launch', 'North side launch'];
    expect((await access(t, lake)).putIns.map((p) => p.name)).toEqual(names);
    expect((await marks(t, lake)).map((m) => m.called)).toEqual(names);
    await t.run(async (ctx) => {
      const row = await ctx.db.get(south);
      expect(row && (await launchNameOf(ctx, row, undefined))).toBe('South side launch');
    });
  });

  test('a launch a moderator hid names nothing and stands for nothing', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const south = from(180, 5_500);
    await seedLaunch(t, lake, south, { name: 'Town Docks', status: 'hidden' });
    await seedLaunch(t, lake, from(90, 20, south));
    const beside = await seedLaunch(t, lake, from(90, 400, south));
    const { putIns } = await access(t, lake);
    expect(putIns.map(({ id, name }) => [id, name])).toEqual([[beside, 'South side launch']]);
  });

  test('a lake with more launches than an answer holds lists one of each place first', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    await t.run(async (ctx) => {
      const launch = (coord: LatLng) =>
        ctx.db.insert('putIns', {
          waterBodyId: lake,
          coord,
          source: 'osm',
          status: 'visible',
          createdAt: T0,
        });
      for (let i = 0; i < 200; i++) await launch(from(180, 5_500 + (i % 3)));
      for (let i = 0; i < 30; i++) await launch(from(i * 12, 5_000));
    });
    const { putIns } = await access(t, lake);
    expect(putIns.filter((p) => p.sameAs === undefined)).toHaveLength(31);
    expect((await marks(t, lake)).every((m) => m.called !== undefined)).toBe(true);
  });
});
