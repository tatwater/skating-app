/**
 * What a launch is called, everywhere the server says it (D756): the lake's list, the map's marks, a
 * report's page and its card read one rule over one set of rows, so they all have to come out the same.
 */

import {
  destinationPoint,
  groupFindings,
  type LatLng,
  launchesToList,
  launchesToOffer,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { LAUNCH_NAMES_READ, launchNameOf, launchNamesRead } from './lib/putInNames';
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

/** A gate somebody found locked at a launch. */
const seedGate = (
  t: T,
  waterBodyId: Id<'waterBodies'>,
  putInId: Id<'putIns'>,
  over: Partial<Doc<'accessAlerts'>> = {},
) => seedFinding(t, waterBodyId, { putInId }, over);

const seedFinding = (
  t: T,
  waterBodyId: Id<'waterBodies'>,
  at: { putInId: Id<'putIns'> } | { parkingAreaId: Id<'parkingAreas'> },
  over: Partial<Doc<'accessAlerts'>> = {},
) =>
  t.run(async (ctx) =>
    ctx.db.insert('accessAlerts', {
      targetType: 'putInId' in at ? 'put_in' : 'parking_area',
      ...at,
      waterBodyId,
      reason: 'gate_locked',
      kind: 'blocker',
      season: 2026,
      confirmCount: 0,
      denyCount: 0,
      status: 'active',
      createdByUserId: await ctx.db.insert('profiles', profile(`finder ${Object.values(at)[0]}`)),
      createdAt: T0,
      expiresAt: Date.now() + 86_400_000,
      ...over,
    }),
  );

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
    await seedGate(t, lake, dock);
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
      // Its launches, and where a moderator has hidden any.
      expect(reads).toBe(2);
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

/** Along the south shore, in steps of 60 m: two steps are one place, and three are two. */
const along = (step: number) => from(90, step * 60, from(180, 5_560));
const REACH = 2;

interface Shore {
  launches: {
    step: number;
    name: string | undefined;
    source: 'official' | 'osm' | 'derived';
    lot: number | undefined;
    inBay: boolean;
    rule: boolean;
    /** What its report found there: a locked gate, and ice at the lot it's walked to from. */
    gate: boolean;
    icyLot: boolean;
  }[];
  lots: { step: number; name: string | undefined; onLake: boolean }[];
  /** Where reports say they got on: on the map, kept off it by their author, or hidden with the report. */
  spots: { step: number; who: 'shown' | 'kept' | 'hidden' }[];
  /** Where a moderator has hidden whatever launch is there. */
  hides: number[];
  /** Where one has, and has put it back. */
  putBack?: number[];
}

const stepArb = fc.integer({ min: -10, max: 10 });
const nameArb = (...names: string[]) =>
  fc.option(fc.constantFrom(...names), { nil: undefined, freq: 1 });
const shoreArb: fc.Arbitrary<Shore> = fc.record({
  launches: fc.array(
    fc.record({
      step: stepArb,
      name: nameArb('Town Docks', 'State Ramp'),
      source: fc.constantFrom('official' as const, 'osm' as const, 'derived' as const),
      lot: fc.option(fc.nat({ max: 2 }), { nil: undefined }),
      inBay: fc.boolean(),
      rule: fc.boolean(),
      gate: fc.boolean(),
      icyLot: fc.boolean(),
    }),
    { minLength: 1, maxLength: 6 },
  ),
  lots: fc.array(
    fc.record({ step: stepArb, name: nameArb('Fishing Access', 'Lot B'), onLake: fc.boolean() }),
    { minLength: 3, maxLength: 3 },
  ),
  spots: fc.array(
    fc.record({
      step: stepArb,
      who: fc.constantFrom('shown' as const, 'kept' as const, 'hidden' as const),
    }),
    { maxLength: 4 },
  ),
  hides: fc.array(stepArb, { minLength: 1, maxLength: 2 }),
});

const isHidden = (shore: Shore, step: number) =>
  shore.hides.some((at) => Math.abs(at - step) <= REACH);

/** Each hidden through the console's own write, then put back: from its receipt, or later from its row. */
async function hideAndPutBack(t: T, waterBodyId: Id<'waterBodies'>, steps: number[]) {
  await t.run((ctx) => ctx.db.insert('profiles', { ...profile('mod'), role: 'moderator' }));
  const mod = t.withIdentity({ subject: 'mod' });
  const hidden = [];
  for (const step of steps) {
    if (steps.slice(0, steps.indexOf(step)).some((at) => Math.abs(at - step) <= REACH)) continue;
    const spot = { waterBodyId, coord: along(step), reason: 'Private land' };
    hidden.push(await mod.mutation(api.putIns.hide, spot));
  }
  expect((await mod.query(api.putIns.forStaff, { waterBodyId })).hidden).toHaveLength(
    hidden.length,
  );
  for (const [i, { putInId, actionId }] of hidden.entries())
    await (i % 2 === 0
      ? mod.mutation(api.undo.run, { actionId })
      : mod.mutation(api.putIns.unhide, { putInId }));
}

/**
 * Everything one lake tells somebody who is neither staff nor an author, with each row by its number. Without
 * what's hidden, a report that got on at a hidden launch names none.
 */
async function toldOf(shore: Shore, withHidden: boolean) {
  const t = convexTest(schema, modules);
  await t.run((ctx) => ctx.db.insert('profiles', profile(READER.subject)));
  const lake = await seedLake(t);
  const bay = await seedBay(t, lake, 'Alton Bay', along(0));
  await seedLandmark(t, lake, 'Doe Point', along(-7));
  const label = new Map<string, string>([[lake, 'lake']]);
  const lots: Id<'parkingAreas'>[] = [];
  for (const [i, { step, name, onLake }] of shore.lots.entries()) {
    const id = await seedLot(t, lake, along(step), name);
    lots.push(id);
    label.set(id, `lot ${i}`);
    if (onLake) continue;
    // One the lake knows only through the launch that's walked to from it.
    await t.run(async (ctx) => {
      for (const link of await ctx.db.query('parkingAreaBodies').collect())
        if (link.parkingAreaId === id) await ctx.db.delete(link._id);
    });
  }
  const launches: { id: Id<'putIns'> | null; hidden: boolean; reportId: Id<'reports'> }[] = [];
  for (const [i, launch] of shore.launches.entries()) {
    const { step, name, source, inBay, rule, gate, icyLot } = launch;
    const lot = launch.lot === undefined ? undefined : lots[launch.lot];
    const hidden = isHidden(shore, step);
    const id =
      hidden && !withHidden
        ? null
        : await seedLaunch(t, lake, along(step), {
            source,
            ...(name !== undefined ? { name } : {}),
            ...(lot !== undefined ? { parkingAreaId: lot, approachMeters: 90 + i } : {}),
            ...(inBay ? { subAreaId: bay } : {}),
            ...(rule ? { postedAccess: { note: `Rule ${i}` } } : {}),
          });
    if (id !== null) label.set(id, `launch ${i}`);
    const reportId = await seedReport(
      t,
      lake,
      `got on at ${i}`,
      id === null ? {} : { putInId: id },
    );
    label.set(reportId, `report ${i}`);
    launches.push({ id, hidden, reportId });
    if (gate && id !== null) {
      const found = await seedFinding(t, lake, { putInId: id }, { reportId, note: `Gate ${i}` });
      label.set(found, `gate ${i}`);
    }
    if (icyLot && lot !== undefined) {
      // Its report's one line goes with the launch: nobody else is told it while a place the report names is hidden.
      const said = id === null ? {} : { note: `Lot ${i}` };
      const over = { reportId, ...said, reason: 'icy_lot', kind: 'condition' } as const;
      label.set(await seedFinding(t, lake, { parkingAreaId: lot }, over), `ice ${i}`);
    }
  }
  for (const [i, { step, who }] of shore.spots.entries()) {
    // A spot where a moderator has hidden what's there is off the map for everybody: `putIns.test.ts`.
    if (isHidden(shore, step) || (who !== 'shown' && !withHidden)) continue;
    await seedReport(t, lake, `spot ${i}`, {
      point: along(step),
      pointPlaced: true,
      ...(who === 'kept' ? { showPutIn: false } : {}),
      ...(who === 'hidden' ? { moderationStatus: 'hidden' } : {}),
    });
  }
  if (shore.putBack !== undefined) await hideAndPutBack(t, lake, shore.putBack);
  if (withHidden)
    for (const at of shore.hides)
      await seedLaunch(t, lake, along(at), { status: 'hidden', source: 'derived' });

  const as = t.withIdentity(READER);
  const answers = [
    await access(t, lake),
    await access(t, lake, bay),
    await as.query(api.accessPoints.accessForBody, { waterBodyId: lake }),
  ];
  const cards = await as.query(api.reports.listCardsByWaterBody, {
    waterBodyId: lake,
    paginationOpts: { numItems: 20, cursor: null },
  });
  const ofEach = [];
  for (const { id, reportId } of launches)
    ofEach.push({
      name: await t.run(async (ctx) => {
        const row = id === null ? null : await ctx.db.get(id);
        return (row && (await launchNameOf(ctx, row, MIDDLE))) ?? null;
      }),
      report: await as.query(api.accessAlerts.forReport, { reportId }),
      card: cards.page.find((c) => c.reportId === reportId)?.putInName,
    });
  const told = {
    marks: await marks(t, lake),
    pages: answers.map((answer) => ({
      putIns: answer.putIns,
      // Whether a report offers a lot as a place to get on does turn on what's hidden beside it (D745).
      parking: answer.parking.map(({ shoreOffered: _, ...lot }) => lot),
      alerts: answer.alerts.map(({ expiresAt: _, ...alert }) => alert),
      // The phone lists every one of them, by where it is.
      onPhone: groupFindings(answer.alerts).map(({ note, findings }) => [
        note,
        ...findings.map((a) => answer.putIns.find((p) => p.id === a.putInId)?.name ?? 'elsewhere'),
      ]),
      blockedIds: answer.blockedIds,
      listed: launchesToList(answer.putIns).length,
      offered: launchesToOffer(answer.putIns, undefined).length,
    })),
    alone: (await t.query(api.accessAlerts.listForBody, { waterBodyId: lake })).map((a) => a.id),
    ofEach,
  };
  return JSON.parse(
    JSON.stringify(told, (_, value) =>
      typeof value === 'string' ? (label.get(value) ?? value) : value,
    ),
  );
}

describe('names and groups are made from what a reader may see', () => {
  test('whatever is hidden, everybody is told what they would be if it had never been there (property)', async () => {
    await fc.assert(
      fc.asyncProperty(shoreArb, async (shore) => {
        expect(await toldOf(shore, true)).toEqual(await toldOf(shore, false));
      }),
      { numRuns: 40 },
    );
  }, 120_000);

  test('whatever is hidden and put back, everybody is told what they were before (property)', async () => {
    const all = fc.tuple(shoreArb, fc.uniqueArray(stepArb, { minLength: 1, maxLength: 3 }));
    await fc.assert(
      fc.asyncProperty(all, async ([one, putBack]) => {
        const shore = { ...one, hides: [] };
        expect(await toldOf({ ...shore, putBack }, true)).toEqual(await toldOf(shore, true));
      }),
      { numRuns: 30 },
    );
  }, 120_000);

  test('a launch a moderator hid has no name on a report, its card or anywhere a name is asked for', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const docks = await seedLaunch(t, lake, along(0), { name: 'Town Docks' });
    const ramp = await seedLaunch(t, lake, along(10), { name: 'State Ramp' });
    const reportId = await seedReport(t, lake, 'author', { putInId: docks });
    await seedGate(t, lake, docks, { reportId });
    const as = t.withIdentity(READER);
    const read = async () => ({
      report: await as.query(api.accessAlerts.forReport, { reportId }),
      card: (
        await as.query(api.reports.listCardsByWaterBody, {
          waterBodyId: lake,
          paginationOpts: { numItems: 5, cursor: null },
        })
      ).page[0]?.putInName,
      // Past what one query reads to name launches, too.
      asked: await t.run(async (ctx) => {
        const row = await ctx.db.get(docks);
        const full = { ...launchNamesRead(), rows: LAUNCH_NAMES_READ };
        return [
          (row && (await launchNameOf(ctx, row, MIDDLE))) ?? null,
          (row && (await launchNameOf(ctx, row, MIDDLE, full))) ?? null,
        ];
      }),
    });
    expect(await read()).toMatchObject({
      report: { places: [{ name: 'Town Docks' }], gotOnAt: { name: 'Town Docks' } },
      card: 'Town Docks',
      asked: ['Town Docks', 'Town Docks'],
    });
    await t.run((ctx) => ctx.db.insert('profiles', { ...profile('mod'), role: 'moderator' }));
    await t
      .withIdentity({ subject: 'mod' })
      .mutation(api.putIns.hide, { waterBodyId: lake, coord: along(1), reason: 'Private land' });
    const after = await read();
    expect(after.report).toBeNull();
    expect(after.card).toBeUndefined();
    expect(after.asked).toEqual([null, null]);
    expect((await access(t, lake)).putIns.map(({ id, name }) => [id, name])).toEqual([
      [ramp, 'State Ramp'],
    ]);
  });

  test('a lot isn’t named for a hidden launch’s bay, or told apart from a lot only it was walked to from', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const bay = await seedBay(t, lake, 'Alton Bay', along(0));
    const first = await seedLot(t, lake, along(8));
    const second = await seedLot(t, lake, from(0, 5_560));
    const only = await seedLot(t, lake, along(9), 'Fishing Access');
    await t.run(async (ctx) => {
      for (const link of await ctx.db.query('parkingAreaBodies').collect())
        if (link.parkingAreaId === only) await ctx.db.delete(link._id);
      await ctx.db.patch(only, { name: 'North side parking' });
    });
    await seedLaunch(t, lake, along(0), { parkingAreaId: first, subAreaId: bay });
    await seedLaunch(t, lake, along(1), { parkingAreaId: only });
    const lots = async () =>
      new Map((await access(t, lake)).parking.map(({ id, called }) => [id, called]));
    expect((await lots()).get(first)).toBe('Alton Bay parking');
    await seedLaunch(t, lake, along(0), { status: 'hidden', source: 'derived' });
    expect(await lots()).toEqual(
      new Map([
        [first, 'South side parking'],
        [second, 'North side parking'],
      ]),
    );
  });
});

describe('launches the import takes off (D788)', () => {
  const south = from(180, 5_500);
  const east = from(90, 5_500);
  /**
   * Two the next import refuses: one with a name, which the bare ones along the shore are counted from, and
   * one with a lot, which stands for the two docks beside it.
   */
  const named = { externalId: 'way/named', name: 'Island Landing', coord: south };
  const stands = { externalId: 'way/stands', coord: east };
  const staying = [
    ...[700, 1_400, 2_100].map((m) => ({ externalId: `way/west${m}`, coord: from(270, m, south) })),
    ...[60, 120].map((m) => ({ externalId: `way/dock${m}`, coord: from(0, m, east) })),
  ];

  /** Everything the lake, the map and the cards say of its launches, by which launch it is. */
  async function said(t: T, lake: Id<'waterBodies'>) {
    const keys = new Map(
      await t.run(async (ctx) =>
        (await ctx.db.query('putIns').collect()).map(
          (r) => [r._id as string, r.externalId] as const,
        ),
      ),
    );
    const { putIns } = await access(t, lake);
    const { page } = await t.withIdentity(READER).query(api.reports.listCardsByWaterBody, {
      waterBodyId: lake,
      paginationOpts: { numItems: 20, cursor: null },
    });
    return {
      list: new Map(
        putIns.map((p) => [
          keys.get(p.id),
          [p.name, p.launchesHere, p.sameAs === undefined ? undefined : keys.get(p.sameAs)],
        ]),
      ),
      map: new Map((await marks(t, lake)).map((m) => [keys.get(m.id as string), m.called])),
      cards: page.map((c) => c.putInName).sort(),
    };
  }

  async function lakeWith(
    launches: readonly { externalId: string; name?: string; coord: LatLng }[],
  ) {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const lot = await seedLot(t, lake, from(90, 60, east));
    for (const { coord, ...launch } of launches) {
      const putInId = await seedLaunch(t, lake, coord, {
        ...launch,
        ...(launch.externalId === stands.externalId ? { parkingAreaId: lot } : {}),
      });
      if (staying.some((s) => s.externalId === launch.externalId))
        await seedReport(t, lake, `at ${launch.externalId}`, { putInId, point: coord });
    }
    return { t, lake };
  }

  test('those that stay are named and grouped as if the others had never been there', async () => {
    const { t, lake } = await lakeWith([named, stands, ...staying]);
    const before = await said(t, lake);
    expect(before.list.get('way/west700')?.[0]).toBe('South side launch, by Island Landing');
    expect(before.list.get('way/west1400')?.[0]).toBe('Second launch west of Island Landing');
    expect(before.list.get('way/dock60')?.slice(1)).toEqual([3, 'way/stands']);

    const result = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [named, stands].map(({ externalId, coord }) => ({
        externalId,
        point: coord,
        refused: 'island' as const,
      })),
    });
    expect(result).toMatchObject({ refused: 2, removed: 2, removalHeld: 0 });

    const after = await said(t, lake);
    const never = await lakeWith(staying);
    expect(after).toEqual(await said(never.t, never.lake));
    expect([...after.list.keys()].sort()).toEqual(staying.map((s) => s.externalId).sort());
    expect(JSON.stringify([[...after.list], [...after.map], after.cards])).not.toMatch(
      /Island Landing|way\/stands/,
    );
    expect(after.list.get('way/dock60')?.[1]).toBe(2);
    expect(after.cards).toHaveLength(staying.length);
  });
});

describe('every launch and lot has a name of its own, and the answer says what it leaves out', () => {
  /** All round the lake, one place to get on from the next. */
  const round = (i: number) => from(i * 4.5, 5_000);
  const MOST = 64;

  interface BigShore {
    launches: {
      name: string | undefined;
      lot: boolean;
      docks: number;
      source: 'official' | 'osm' | 'derived';
    }[];
    lots: number[];
    places: { at: number; kind: 'point' | 'island' }[];
    hides: number[];
  }
  const bigShoreArb: fc.Arbitrary<BigShore> = fc.record({
    launches: fc.array(
      fc.record({
        name: fc.option(fc.constantFrom('Town Docks', 'State Ramp'), { nil: undefined, freq: 1 }),
        lot: fc.boolean(),
        docks: fc.nat({ max: 2 }),
        source: fc.constantFrom('official' as const, 'osm' as const, 'derived' as const),
      }),
      { minLength: MOST - 2, maxLength: 80 },
    ),
    lots: fc.array(fc.nat({ max: 79 }), { maxLength: 6 }),
    places: fc.array(
      fc.record({
        at: fc.nat({ max: 79 }),
        kind: fc.constantFrom('point' as const, 'island' as const),
      }),
      { maxLength: 4 },
    ),
    hides: fc.uniqueArray(fc.nat({ max: 79 }), { minLength: 1, maxLength: 12 }),
  });

  async function toldOnABigLake(shore: BigShore, withHidden: boolean) {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const label = new Map<string, string>([[lake, 'lake']]);
    for (const [i, { at, kind }] of shore.places.entries())
      await t.run((ctx) =>
        ctx.db.insert('bodyLandmarks', {
          waterBodyId: lake,
          name: `Point ${'ABCD'[i]}`,
          kind,
          point: from(at * 4.5, 4_400),
          source: 'osm',
          externalIds: [],
          aliases: [],
          createdAt: T0,
          updatedAt: T0,
        }),
      );
    for (const [i, at] of shore.lots.entries())
      label.set(await seedLot(t, lake, from(200, 20 * i, round(at))), `lot ${i}`);
    for (const [i, { name, lot, docks, source }] of shore.launches.entries()) {
      if (shore.hides.includes(i) && !withHidden) continue;
      const parkingAreaId = lot ? await seedLot(t, lake, from(0, 90, round(i))) : undefined;
      // Its lot is on the lake whether or not the launch is, and only the launch is hidden here.
      if (parkingAreaId !== undefined) {
        label.set(parkingAreaId, `lot of ${i}`);
        if (shore.hides.includes(i))
          await t.run(async (ctx) => {
            for (const link of await ctx.db.query('parkingAreaBodies').collect())
              if (link.parkingAreaId === parkingAreaId) await ctx.db.delete(link._id);
          });
      }
      for (let dock = 0; dock <= docks; dock++)
        label.set(
          await seedLaunch(t, lake, from(90, dock * 20, round(i)), {
            source: dock === 0 ? source : 'osm',
            ...(name !== undefined && dock === 0 ? { name } : {}),
            ...(parkingAreaId !== undefined && dock === docks ? { parkingAreaId } : {}),
          }),
          `launch ${i}.${dock}`,
        );
    }
    if (withHidden)
      for (const at of shore.hides)
        await seedLaunch(t, lake, round(at), { status: 'hidden', source: 'derived' });
    const { putIns, leftOut, parking } = await access(t, lake);
    return JSON.parse(
      JSON.stringify(
        {
          putIns,
          leftOut,
          parking: parking.map(({ shoreOffered: _, ...lot }) => lot),
          marks: await marks(t, lake),
        },
        (_, value) => (typeof value === 'string' ? (label.get(value) ?? value) : value),
      ),
    );
  }

  test('no two places share a name, and none of it turns on what’s hidden (property)', async () => {
    await fc.assert(
      fc.asyncProperty(bigShoreArb, async (shore) => {
        const told = await toldOnABigLake(shore, true);
        expect(told).toEqual(await toldOnABigLake(shore, false));
        type Row = { name: string; called: string; sameAs?: string };
        const unique = (names: string[]) =>
          expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(names.length);
        unique(told.marks.map((m: Row) => m.called));
        unique(told.putIns.filter((p: Row) => p.sameAs === undefined).map((p: Row) => p.name));
        unique(told.parking.map((lot: Row) => lot.called));
        // Every place is either listed or counted as left out, and the map marks them all.
        const listed = told.putIns.filter((p: Row) => p.sameAs === undefined).length;
        expect(listed + told.leftOut).toBe(told.marks.length);
        expect(listed).toBeLessThanOrEqual(MOST);
      }),
      { numRuns: 25 },
    );
  }, 300_000);

  test('the ones it holds are those with names and lots, and the rest are counted', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    for (let i = 0; i < 70; i++) await seedLaunch(t, lake, round(i));
    const lot = await seedLot(t, lake, from(0, 90, round(70)));
    const late = [
      await seedLaunch(t, lake, round(71), { parkingAreaId: lot }),
      await seedLaunch(t, lake, round(72), { name: 'Town Docks' }),
      await seedLaunch(t, lake, round(73), { source: 'official' }),
    ];
    const { putIns, leftOut } = await access(t, lake);
    expect(putIns.slice(0, 3).map((p) => p.id)).toEqual(late.reverse());
    expect(putIns).toHaveLength(MOST);
    expect(leftOut).toBe(73 - MOST);
    // A gate found locked at one of them moves none: the list is the reader's, and they're reading it.
    await seedGate(t, lake, late[1] as Id<'putIns'>);
    const after = await access(t, lake);
    expect(after.putIns.map((p) => p.id)).toEqual(putIns.map((p) => p.id));
    expect(after.leftOut).toBe(leftOut);
  });

  test('hidden and put back, a lake past what the list holds has the same list and the same count', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    for (let i = 0; i < 70; i++) await seedLaunch(t, lake, round(i));
    await seedLaunch(t, lake, round(71), { name: 'Town Docks' });
    await t.run((ctx) => ctx.db.insert('profiles', { ...profile('mod'), role: 'moderator' }));
    const mod = t.withIdentity({ subject: 'mod' });
    const before = await access(t, lake);
    const spot = { waterBodyId: lake, coord: round(71), reason: 'Private land' };
    const { actionId } = await mod.mutation(api.putIns.hide, spot);
    const during = await access(t, lake);
    expect(during.leftOut).toBe(before.leftOut - 1);
    expect(JSON.stringify(during)).not.toContain('Town Docks');
    await mod.mutation(api.undo.run, { actionId });
    expect(await access(t, lake)).toEqual(before);
  });

  test('one staff posted a rule at is never left out, since the rule is read and taken down there', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    for (let i = 0; i < 70; i++) await seedLaunch(t, lake, round(i), { name: `Dock ${i}` });
    const posted = await seedLaunch(t, lake, round(71), { postedAccess: { note: 'No dogs' } });
    const walked = await seedLaunch(t, lake, round(72), { approachKindOverride: 'hike_in' });
    const { putIns } = await access(t, lake);
    expect(putIns.slice(0, 2).map((p) => p.id)).toEqual([posted, walked]);
  });

  test('docks in a bay are one place there, though the one that stands for them is outside it', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const bay = await seedBay(t, lake, 'Alton Bay', round(0));
    await seedLaunch(t, lake, round(0), { name: 'Town Docks' });
    const inside = [
      await seedLaunch(t, lake, from(90, 30, round(0)), { subAreaId: bay }),
      await seedLaunch(t, lake, from(90, 60, round(0)), { subAreaId: bay }),
    ];
    const { putIns, leftOut } = await access(t, lake, bay);
    expect(putIns.map((p) => [p.id, p.sameAs, p.launchesHere])).toEqual([
      [inside[0], undefined, 3],
      [inside[1], inside[0], 3],
    ]);
    expect(leftOut).toBe(0);
  });

  test('a place says how many launches it is, and a dock with a card of its own says it’s one', async () => {
    const t = convexTest(schema, modules);
    const lake = await seedLake(t);
    const docks = await seedLaunch(t, lake, round(0), { name: 'Town Docks' });
    const own = await seedLaunch(t, lake, from(90, 30, round(0)), {
      postedAccess: { note: 'Members only' },
    });
    await seedLaunch(t, lake, from(90, 60, round(0)));
    const alone = await seedLaunch(t, lake, round(9));
    // One a moderator hid beside another is none of them.
    await seedLaunch(t, lake, round(20));
    await seedLaunch(t, lake, from(90, 130, round(20)));
    await seedLaunch(t, lake, from(270, 100, round(20)), { status: 'hidden', source: 'derived' });
    const { putIns, leftOut } = await access(t, lake);
    const row = (id: Id<'putIns'>) => putIns.find((p) => p.id === id);
    expect(row(docks)).toMatchObject({ launchesHere: 3 });
    expect(row(own)).toMatchObject({ launchesHere: 3, sameAs: docks, ownThings: true });
    expect(row(alone)).not.toHaveProperty('launchesHere');
    expect(putIns.filter((p) => 'launchesHere' in p)).toHaveLength(3);
    expect(leftOut).toBe(0);
  });
});
