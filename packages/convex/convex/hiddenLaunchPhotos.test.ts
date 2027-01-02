/**
 * **A photo near a hidden launch keeps its spot for its author and staff alone** (D746), at every place
 * the server hands a report's photos out. The distance and the "who placed it" rule are
 * `packages/core/src/photo.ts`'s, held there by properties of their own; this is who gets what.
 */
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const T0 = Date.UTC(2026, 11, 2, 12);
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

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

type Coord = { lat: number; lng: number };
const LAUNCH: Coord = { lat: 44.5, lng: -72.5 };
/** Meters east and north of the launch, near enough at this size. */
const from = (east: number, north = 0): Coord => ({
  lat: LAUNCH.lat + north / 111_195,
  lng: LAUNCH.lng + east / (111_195 * Math.cos((LAUNCH.lat * Math.PI) / 180)),
});
const TRACK_END = from(3_000);

async function person(t: T, subject: string, role: Doc<'profiles'>['role'] = 'member') {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      username: subject,
      displayName: `${subject} Test-Person`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: T0 - 86_400_000,
    }),
  );
}

async function world() {
  const t = harness();
  const author = await person(t, 'author');
  await person(t, 'skater');
  await person(t, 'mod', 'moderator');
  await person(t, 'admin', 'admin');
  const waterBodyId = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Lake Morey',
      searchText: 'Lake Morey',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-72.6, 44.4],
            [-72.4, 44.4],
            [-72.4, 44.6],
            [-72.6, 44.6],
            [-72.6, 44.4],
          ],
        ],
      },
      bbox: { minLat: 44.4, minLng: -72.6, maxLat: 44.6, maxLng: -72.4 },
      centroid: LAUNCH,
      dedupStatus: 'clean' as const,
      createdAt: T0,
    }),
  );
  return { t, author, waterBodyId };
}
type World = Awaited<ReturnType<typeof world>>;

interface Spot {
  coord?: Coord;
  placedByHand?: boolean;
}

const addPhoto = (w: World, { coord, placedByHand }: Spot) =>
  w.t.run(async (ctx) =>
    ctx.db.insert('photos', {
      moderationStatus: 'visible' as const,
      storageId: await ctx.storage.store(new Blob(['full'])),
      thumbStorageId: await ctx.storage.store(new Blob(['thumb'])),
      uploaderId: w.author,
      placeOnMap: coord !== undefined,
      ...(coord !== undefined ? { coord } : {}),
      ...(placedByHand ? { placedByHand: true } : {}),
      createdAt: T0,
    }),
  );

async function addReport(
  w: World,
  spots: readonly Spot[],
  over: Partial<Doc<'reports'>> & { track?: boolean } = {},
) {
  const { track, ...fields } = over;
  const photoIds = await Promise.all(spots.map((s) => addPhoto(w, s)));
  const reportId = await w.t.run(async (ctx) => {
    const activityId = track
      ? await ctx.db.insert('gpsActivities', {
          userId: w.author,
          provider: 'native' as const,
          providerActivityId: 'skate',
          sportType: 'IceSkate',
          startTime: T0,
          detectedAt: T0,
          promptState: 'converted' as const,
          path: {
            type: 'LineString' as const,
            coordinates: [LAUNCH, from(1_500, 900), TRACK_END].map((p) => [p.lng, p.lat]),
          },
        })
      : undefined;
    return ctx.db.insert('reports', {
      authorId: w.author,
      waterBodyId: w.waterBodyId,
      point: LAUNCH,
      pointPlaced: true,
      showPutIn: false,
      skateEndTime: T0,
      reportTime: T0,
      source: 'native' as const,
      iceTypes: [],
      surfaceTags: [],
      photoIds,
      moderationStatus: 'visible' as const,
      hazardIdsCreated: [],
      createdAt: T0,
      updatedAt: T0,
      ...(activityId !== undefined ? { activityId } : {}),
      ...fields,
    });
  });
  return { reportId, photoIds };
}

const see = (w: World, subject: string, reportId: Id<'reports'>) =>
  w.t.withIdentity({ subject }).query(api.photos.getUrls, { reportId });

const OTHERS = ['skater', 'no-profile'];
const PRIVILEGED = ['author', 'mod', 'admin'];

describe('a report that hides where its author got on', () => {
  test('a photo the app placed near the launch comes without its spot, as if it was never placed', async () => {
    const w = await world();
    const { reportId, photoIds } = await addReport(w, [
      { coord: from(100) },
      { coord: from(400) },
      { coord: from(100), placedByHand: true },
      {},
    ]);
    for (const subject of OTHERS) {
      const [near, far, byHand, never] = await see(w, subject, reportId);
      expect(near?.photoId).toBe(photoIds[0]);
      expect(near?.url).toEqual(expect.any(String));
      expect(far).toMatchObject({ coord: from(400), placeOnMap: true });
      expect(byHand).toMatchObject({ coord: from(100), placeOnMap: true });
      // Nothing tells the one kept back from the one that never had a spot.
      const shape = (p: typeof near) => ({ ...p, photoId: 0, url: 0, thumbUrl: 0 });
      expect(shape(near)).toEqual(shape(never));
      expect(near).not.toHaveProperty('coord');
    }
    for (const subject of PRIVILEGED) {
      const [near] = await see(w, subject, reportId);
      expect(near).toMatchObject({ coord: from(100), placeOnMap: true });
    }
  });

  test('both ends of its track count, the launch being the lake’s default or not', async () => {
    const w = await world();
    const near = { lat: TRACK_END.lat, lng: TRACK_END.lng - 0.001 };
    const { reportId } = await addReport(w, [{ coord: near }, { coord: from(50) }], {
      track: true,
      pointPlaced: undefined,
    });
    const got = await see(w, 'skater', reportId);
    expect(got.map((p) => p.placeOnMap)).toEqual([false, false]);
  });

  test('the launch it was matched to counts as well as where the track began along the shore', async () => {
    const w = await world();
    const putInId = await w.t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: w.waterBodyId,
        coord: from(-120),
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: T0,
      }),
    );
    const spots = [{ coord: from(-160) }, { coord: from(-300) }];
    for (const pointPlaced of [true, undefined]) {
      const { reportId } = await addReport(w, spots, { putInId, pointPlaced });
      const got = await see(w, 'skater', reportId);
      expect(got.map((p) => p.placeOnMap)).toEqual([false, true]);
    }
  });

  test('a track gone with nobody having checked the photos near it: only a picked spot is shown', async () => {
    const w = await world();
    const spots = [
      { coord: TRACK_END },
      { coord: from(1_000) },
      { coord: TRACK_END, placedByHand: true },
    ];
    const { reportId } = await addReport(w, spots, { source: 'activity' });
    expect((await see(w, 'skater', reportId)).map((p) => p.placeOnMap)).toEqual([
      false,
      false,
      true,
    ]);
    expect((await see(w, 'mod', reportId)).map((p) => p.placeOnMap)).toEqual([true, true, true]);
    // Checked as the track went (`accountDeletion`), what's left is shown, and nobody is told of it.
    const checked = await addReport(w, spots, {
      source: 'activity',
      trackPhotosChecked: true,
      pointPlaced: undefined,
    });
    expect((await see(w, 'skater', checked.reportId)).every((p) => p.placeOnMap)).toBe(true);
    const reader = w.t.withIdentity({ subject: 'skater' });
    const served = await reader.query(api.reports.get, { reportId: checked.reportId });
    expect(served?.showPutIn).toBe(false);
    expect(served).not.toHaveProperty('trackPhotosChecked');
    // With the launch shown there was nothing to cover, and every photo stays where it was (D485).
    const open = await addReport(w, spots, { source: 'activity', showPutIn: undefined });
    expect((await see(w, 'skater', open.reportId)).every((p) => p.placeOnMap)).toBe(true);
  });

  test('a watch skate kept without its points has no track to have lost: the launch is gone by', async () => {
    const w = await world();
    const spots = [{ coord: from(100) }, { coord: from(400) }];
    const pathless = () =>
      w.t.run((ctx) =>
        ctx.db.insert('gpsActivities', {
          userId: w.author,
          provider: 'garmin' as const,
          providerActivityId: 'passed near',
          sportType: 'IceSkate',
          startTime: T0,
          detectedAt: T0,
          promptState: 'converted' as const,
        }),
      );
    const shown = async (over: Partial<Doc<'reports'>>) => {
      const { reportId } = await addReport(w, spots, { source: 'activity', ...over });
      return (await see(w, 'skater', reportId)).map((p) => p.placeOnMap);
    };
    const activityId = await pathless();
    expect(await shown({ activityId })).toEqual([false, true]);
    // With no launch picked either there's nothing to go by.
    expect(await shown({ activityId, pointPlaced: undefined })).toEqual([false, false]);
    // The row itself gone is a track gone, whatever it had.
    await w.t.run((ctx) => ctx.db.delete(activityId));
    expect(await shown({ activityId })).toEqual([false, false]);
  });

  const addLot = (w: World, coord: Coord, status: 'visible' | 'hidden' = 'visible') =>
    w.t.run((ctx) =>
      ctx.db.insert('parkingAreas', {
        coord,
        source: 'osm' as const,
        status,
        amenities: [],
        createdAt: T0,
      }),
    );

  test('the lot they parked at counts as the launch does, listed or taken off; alone, it isn’t where they got on', async () => {
    const w = await world();
    const lot = from(-500);
    const spots = [
      { coord: from(-560) },
      { coord: from(-700) },
      { coord: lot, placedByHand: true },
    ];
    for (const status of ['visible', 'hidden'] as const) {
      const parkingAreaId = await addLot(w, lot, status);
      for (const [over, shown] of [
        [{}, [false, true, true]],
        [{ pointPlaced: undefined, track: true }, [false, true, true]],
        [{ pointPlaced: undefined }, [false, false, true]],
      ] as const) {
        const { reportId } = await addReport(w, spots, { parkingAreaId, ...over });
        const got = await see(w, 'skater', reportId);
        expect(got.map((p) => p.placeOnMap)).toEqual(shown);
        expect((await see(w, 'author', reportId)).every((p) => p.placeOnMap)).toBe(true);
      }
    }
  });

  test('with no launch, lot or track there is nothing to measure from: only a picked spot is shown', async () => {
    const w = await world();
    // `point` is the lake's own default, near the first photo and a mile from the second.
    const spots = [
      { coord: from(50) },
      { coord: from(1_600) },
      { coord: from(50), placedByHand: true },
    ];
    const { reportId } = await addReport(w, spots, { pointPlaced: undefined });
    for (const subject of OTHERS) {
      const got = await see(w, subject, reportId);
      expect(got.map((p) => p.placeOnMap)).toEqual([false, false, true]);
    }
    expect((await see(w, 'mod', reportId)).every((p) => p.placeOnMap)).toBe(true);
  });

  test('a launch or a lot deleted since leaves nobody able to tell, so no spot comes out', async () => {
    const w = await world();
    const parkingAreaId = await addLot(w, from(-500));
    const putInId = await w.t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: w.waterBodyId,
        coord: from(-500),
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: T0,
      }),
    );
    const near = [{ coord: from(-540) }];
    const reports = [
      await addReport(w, near, { parkingAreaId }),
      await addReport(w, near, { putInId }),
    ];
    const shown = () =>
      Promise.all(reports.map(async (r) => (await see(w, 'skater', r.reportId))[0]?.placeOnMap));
    expect(await shown()).toEqual([false, false]);
    await w.t.run(async (ctx) => {
      await ctx.db.delete(parkingAreaId);
      await ctx.db.delete(putInId);
    });
    expect(await shown()).toEqual([false, false]);
  });

  test('a report that shows its launch keeps every spot', async () => {
    const w = await world();
    for (const showPutIn of [true, undefined]) {
      const { reportId } = await addReport(w, [{ coord: from(10) }], { showPutIn });
      expect((await see(w, 'skater', reportId))[0]).toMatchObject({ coord: from(10) });
    }
  });

  test('property: nothing the app placed within 150 m gets out with its spot; the author and staff get all', async () => {
    const meters = fc.integer({ min: -600, max: 600 });
    const spot = fc.record({
      east: meters,
      north: meters,
      atEnd: fc.boolean(),
      placedByHand: fc.boolean(),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(spot, { minLength: 1, maxLength: 8 }), async (drawn) => {
        const w = await world();
        const spots = drawn.map((d) => ({
          coord: from(d.east + (d.atEnd ? 3_000 : 0), d.north),
          placedByHand: d.placedByHand,
        }));
        const { reportId } = await addReport(w, spots, { track: true });
        for (const subject of OTHERS) {
          const got = await see(w, subject, reportId);
          drawn.forEach((d, i) => {
            const away = Math.hypot(d.east, d.north);
            if (Math.abs(away - 150) < 2) return; // the two ways of measuring may differ here
            const shown = d.placedByHand || away > 150;
            expect(got[i]?.placeOnMap).toBe(shown);
            expect(got[i]?.coord).toEqual(shown ? spots[i]?.coord : undefined);
          });
        }
        for (const subject of PRIVILEGED) {
          const got = await see(w, subject, reportId);
          expect(got.map((p) => p.coord)).toEqual(spots.map((s) => s.coord));
        }
      }),
      { numRuns: 12 },
    );
  });
});

describe('an edit that leaves the launch hidden', () => {
  const EDIT = {
    skateEndTime: T0,
    iceTypes: [{ type: 'black_ice' as const }],
    surfaceTags: [],
  };
  const lotAt = (w: World, coord: Coord) =>
    w.t.run(async (ctx) => {
      const parkingAreaId = await ctx.db.insert('parkingAreas', {
        coord,
        source: 'osm' as const,
        status: 'visible' as const,
        amenities: [],
        createdAt: T0,
      });
      await ctx.db.insert('parkingAreaBodies', {
        parkingAreaId,
        waterBodyId: w.waterBodyId,
        inferred: false,
        createdAt: T0,
      });
      return parkingAreaId;
    });
  const launchAt = (w: World, coord: Coord) =>
    w.t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: w.waterBodyId,
        coord,
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: T0,
      }),
    );
  /** As the form sends it: where they got on, the lot and the switch each time, `null` for one taken off. */
  const edit = (
    w: World,
    reportId: Id<'reports'>,
    { launch, lot, ...over }: Named & { showPutIn?: false; photoIds?: Id<'photos'>[] },
  ) =>
    w.t.withIdentity({ subject: 'author' }).mutation(api.reports.update, {
      reportId,
      ...EDIT,
      point: launch?.coord ?? null,
      ...(launch ? { putInId: launch.id } : {}),
      parkingAreaId: lot?.id ?? null,
      ...over,
    });
  interface Named {
    launch?: { id: Id<'putIns'>; coord: Coord };
    lot?: { id: Id<'parkingAreas'>; coord: Coord };
  }
  const shown = async (w: World, subject: string, reportId: Id<'reports'>) =>
    (await see(w, subject, reportId)).map((p) => p.placeOnMap);
  const hide = { showPutIn: false } as const;

  test('the launch taken off, or the lot changed: a photo near the old one stays without its spot', async () => {
    const w = await world();
    const [near, other] = [LAUNCH, from(1_200)];
    const launches = [
      { id: await launchAt(w, near), coord: near },
      { id: await launchAt(w, other), coord: other },
    ] as const;
    const lots = [
      { id: await lotAt(w, near), coord: near },
      { id: await lotAt(w, other), coord: other },
    ] as const;
    const spots = [
      { coord: from(50) },
      { coord: from(600) },
      { coord: from(50), placedByHand: true },
    ];
    const held = [false, true, true];
    for (const [over, was, now] of [
      // Swapped for another on the list, with a lot beside it or not.
      [{}, { launch: launches[0] }, { launch: launches[1] }],
      [{}, { launch: launches[0], lot: lots[1] }, { launch: launches[1], lot: lots[1] }],
      // The lot taken off, or swapped.
      [{}, { launch: launches[1], lot: lots[0] }, { launch: launches[1] }],
      [{}, { launch: launches[1], lot: lots[0] }, { launch: launches[1], lot: lots[1] }],
    ] as const) {
      const { reportId, photoIds } = await addReport(w, spots, {
        ...over,
        point: was.launch.coord,
        putInId: was.launch.id,
        ...('lot' in was ? { parkingAreaId: was.lot.id } : {}),
      });
      expect(await shown(w, 'skater', reportId)).toEqual(held);
      await edit(w, reportId, { ...now, ...hide });
      expect(await shown(w, 'skater', reportId)).toEqual(held);
      // Its own place stays on it, for its author and staff, and for everybody once the launch is shown.
      for (const subject of PRIVILEGED)
        expect((await see(w, subject, reportId))[0]).toMatchObject({ coord: from(50) });
      const rows = await w.t.run((ctx) => Promise.all(photoIds.map((id) => ctx.db.get(id))));
      expect(rows.map((p) => p?.keptBack)).toEqual([true, undefined, undefined]);
      await edit(w, reportId, now);
      expect(await shown(w, 'skater', reportId)).toEqual([true, true, true]);
      await edit(w, reportId, { ...now, ...hide });
      expect(await shown(w, 'skater', reportId)).toEqual(held);
    }
  });

  test('the launch taken off a recorded skate, where the track says where they got on', async () => {
    const w = await world();
    const at = from(500, 900);
    const { reportId } = await addReport(
      w,
      [{ coord: from(540, 900) }, { coord: from(1_500, 900) }],
      { track: true, putInId: await launchAt(w, at), point: at },
    );
    expect(await shown(w, 'skater', reportId)).toEqual([false, true]);
    await edit(w, reportId, hide);
    expect(await shown(w, 'skater', reportId)).toEqual([false, true]);
  });

  test('taken off and another given later: a photo near the first still has no spot, and one far from both does', async () => {
    const w = await world();
    const launch = { id: await launchAt(w, from(1_200)), coord: from(1_200) };
    const { reportId } = await addReport(w, [{ coord: from(50) }, { coord: from(600) }], {
      parkingAreaId: await lotAt(w, from(-900)),
    });
    expect(await shown(w, 'skater', reportId)).toEqual([false, true]);
    await edit(w, reportId, hide);
    expect(await shown(w, 'skater', reportId)).toEqual([false, false]);
    await edit(w, reportId, { launch, ...hide });
    expect(await shown(w, 'skater', reportId)).toEqual([false, true]);
  });

  test('saying where they got on for the first time puts a photo far from there on the map', async () => {
    const w = await world();
    const launch = { id: await launchAt(w, LAUNCH), coord: LAUNCH };
    const { reportId } = await addReport(w, [{ coord: from(50) }, { coord: from(600) }], {
      pointPlaced: undefined,
    });
    expect(await shown(w, 'skater', reportId)).toEqual([false, false]);
    await edit(w, reportId, { launch, ...hide });
    expect(await shown(w, 'skater', reportId)).toEqual([false, true]);
  });

  test('a photo the edit leaves out is looked at too: added again, it still has no spot', async () => {
    const w = await world();
    const launch = { id: await launchAt(w, from(1_200)), coord: from(1_200) };
    const { reportId, photoIds } = await addReport(w, [{ coord: from(50) }, { coord: from(600) }]);
    await edit(w, reportId, { launch, photoIds: photoIds.slice(1), ...hide });
    await edit(w, reportId, { launch, photoIds, ...hide });
    expect(await shown(w, 'skater', reportId)).toEqual([false, true]);
  });

  test('a photo left out in one edit and added again after the launch has changed has no spot', async () => {
    const w = await world();
    const first = { id: await launchAt(w, LAUNCH), coord: LAUNCH };
    const second = { id: await launchAt(w, from(1_200)), coord: from(1_200) };
    const { reportId, photoIds } = await addReport(
      w,
      [{ coord: from(50) }, { coord: from(50), placedByHand: true }, { coord: from(600) }],
      { putInId: first.id },
    );
    await edit(w, reportId, { launch: first, photoIds: [], ...hide });
    await edit(w, reportId, { launch: second, photoIds: [], ...hide });
    await edit(w, reportId, { launch: second, photoIds, ...hide });
    expect(await shown(w, 'skater', reportId)).toEqual([false, true, true]);
    expect((await see(w, 'author', reportId))[0]).toMatchObject({ coord: from(50) });
  });

  test('what it named is gone and comes off: nobody can tell what was near it, so no spot comes out', async () => {
    const w = await world();
    const launch = { id: await launchAt(w, from(1_200)), coord: from(1_200) };
    const lot = { id: await lotAt(w, LAUNCH), coord: LAUNCH };
    const { reportId } = await addReport(w, [{ coord: from(50) }, { coord: from(600) }], {
      point: launch.coord,
      putInId: launch.id,
      parkingAreaId: lot.id,
    });
    await w.t.run((ctx) => ctx.db.delete(lot.id));
    expect(await shown(w, 'skater', reportId)).toEqual([false, false]);
    await edit(w, reportId, { launch, ...hide });
    expect(await shown(w, 'skater', reportId)).toEqual([false, false]);
  });

  test('property: no edit gives others a spot they weren’t sent, and one near any place ever named never comes out', async () => {
    const SITES = [0, 400, 800, 1_200].map((east) => from(east));
    const site = fc.option(fc.integer({ min: 0, max: SITES.length - 1 }), { nil: undefined });
    const step = fc.record({ launch: site, lot: site });
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: -300, max: 1_500 }), { minLength: 1, maxLength: 6 }),
        fc.boolean(),
        fc.array(step, { minLength: 2, maxLength: 6 }),
        async (easts, track, steps) => {
          const w = await world();
          const launches: NonNullable<Named['launch']>[] = [];
          const lots: NonNullable<Named['lot']>[] = [];
          for (const coord of SITES) {
            launches.push({ id: await launchAt(w, coord), coord });
            lots.push({ id: await lotAt(w, coord), coord });
          }
          const [first, ...rest] = steps.map(({ launch, lot }) => ({
            launch: launch === undefined ? undefined : launches[launch],
            lot: lot === undefined ? undefined : lots[lot],
          }));
          const { reportId } = await addReport(
            w,
            easts.map((east) => ({ coord: from(east) })),
            {
              track,
              point: first?.launch?.coord ?? LAUNCH,
              pointPlaced: first?.launch ? true : undefined,
              putInId: first?.launch?.id,
              parkingAreaId: first?.lot?.id,
            },
          );
          const named: Coord[] = track ? [LAUNCH, TRACK_END] : [];
          let before: { launch?: unknown } = {};
          let had: boolean[] | undefined;
          for (const now of [first, ...rest]) {
            if (now === undefined) return;
            if (had !== undefined) await edit(w, reportId, { ...now, ...hide });
            named.push(...[now.launch?.coord, now.lot?.coord].filter((c) => c !== undefined));
            const got = await shown(w, 'skater', reportId);
            easts.forEach((east, i) => {
              const { lng } = from(east);
              const away = named.map((c) => Math.abs(c.lng - lng) / (from(1).lng - LAUNCH.lng));
              if (away.some((m) => m < 149)) expect(got[i]).toBe(false);
              // Told where they got on, the only thing an edit does to a photo is take its spot away.
              if (had !== undefined && (track || before.launch !== undefined))
                expect(!got[i] || had[i]).toBe(true);
              // A lot by itself isn't where they got on.
              if (!track && now.launch === undefined) expect(got[i]).toBe(false);
              // And it's never more than it has to be.
              if ((track || now.launch !== undefined) && away.every((m) => m > 151))
                expect(got[i]).toBe(true);
            });
            had = got;
            before = now;
          }
        },
      ),
      { numRuns: 25 },
    );
  }, 60_000);
});

/** The line is read on its own way out, so it's checked where the photo is: one can't give the other away. */
describe('a hidden launch with a line about it, and a photo held back near it', () => {
  test('a reader gets neither from the report, its photos, its findings, Latest or a search', async () => {
    const w = await world();
    const line = 'I parked at the pull-off north of the bridge.';
    // On the shore, as a launch is, with the photo taken 100 m out from it.
    const shore = { lat: 44.4, lng: -72.5123 };
    const taken = { lat: 44.4009, lng: -72.5123 };
    const author = w.t.withIdentity({ subject: 'author' });
    const photoId = await addPhoto(w, { coord: taken });
    const reportId = await author.mutation(api.reports.create, {
      waterBodyId: w.waterBodyId,
      skateEndTime: T0 - 3_600_000,
      suitability: 'experienced_only',
      surfaceTags: ['glass'],
      iceTypes: ['black_ice'],
      point: shore,
      showPutIn: false,
      gettingOnNote: line,
      notes: 'Glass to the island.',
      photoIds: [photoId],
    });
    const paginationOpts = { numItems: 20, cursor: null };
    const reads = (subject: string) => {
      const who = w.t.withIdentity({ subject });
      return Promise.all([
        who.query(api.reports.get, { reportId }),
        who.query(api.accessAlerts.forReport, { reportId }),
        who.query(api.photos.getUrls, { reportId }),
        who.query(api.reports.listByWaterBody, { waterBodyId: w.waterBodyId, paginationOpts }),
        who.query(api.reports.listCardsByWaterBody, { waterBodyId: w.waterBodyId, paginationOpts }),
      ]);
    };
    for (const subject of OTHERS) {
      const got = await reads(subject);
      expect(got[2]).toMatchObject([{ photoId, placeOnMap: false }]);
      expect(JSON.stringify(got)).not.toMatch(/pull-off|bridge/);
      expect(JSON.stringify(got)).not.toContain('72.5123');
    }
    const [report, found, photos] = await reads('mod');
    expect(report?.gettingOnNote).toBe(line);
    expect(found?.notes).toEqual([line]);
    expect(photos).toMatchObject([{ coord: taken }]);
    // The words of Latest's search: its notes are there to find, and its line isn't.
    const [post] = await w.t.run((ctx) => ctx.db.query('posts').collect());
    expect(post?.searchText).toContain('island');
    expect(post?.searchText).not.toContain('pull-off');
  });
});

describe('a hidden launch, and a spot of the ice that didn’t hold', () => {
  test('a reader has the spot with its place, and the photo beside it without one', async () => {
    const w = await world();
    // On the shore, as a launch is.
    const shore = { lat: 44.4, lng: -72.5123 };
    const taken = { lat: 44.4009, lng: -72.5123 };
    const photoId = await addPhoto(w, { coord: taken });
    const where = { point: { coord: { lat: 44.4006, lng: -72.512 }, radiusMeters: 25 } };
    const reportId = await w.t.withIdentity({ subject: 'author' }).mutation(api.reports.create, {
      waterBodyId: w.waterBodyId,
      skateEndTime: T0 - 3_600_000,
      suitability: 'experienced_only',
      surfaceTags: ['glass'],
      iceTypes: ['black_ice'],
      point: shore,
      showPutIn: false,
      iceThickness: { readings: [{ method: 'told', supportable: false, where }] },
      photoIds: [photoId],
    });
    const { iceThickness } = (await w.t.run((ctx) => ctx.db.get(reportId))) ?? {};
    expect(iceThickness?.readings).toMatchObject([{ supportable: false, where }]);
    for (const subject of OTHERS) {
      const got = await w.t.withIdentity({ subject }).query(api.reports.get, { reportId });
      expect(got?.iceThickness).toEqual(iceThickness);
      const [photo] = await see(w, subject, reportId);
      expect(photo).toMatchObject({ photoId, placeOnMap: false });
      expect(photo).not.toHaveProperty('coord');
    }
    for (const subject of PRIVILEGED)
      expect(await see(w, subject, reportId)).toMatchObject([{ coord: taken, placeOnMap: true }]);
  });
});

describe('who placed it, from the phone or the browser to the row', () => {
  const upload = async (w: World, sent: Spot & { placeOnMap: boolean }) => {
    const as = w.t.withIdentity({ subject: 'author' });
    await as.mutation(api.photos.generateUploadUrl, {});
    await as.mutation(api.photos.generateUploadUrl, {});
    const [storageId, thumbStorageId] = await w.t.run((ctx) =>
      Promise.all([ctx.storage.store(new Blob(['full'])), ctx.storage.store(new Blob(['thumb']))]),
    );
    const id = await as.mutation(api.photos.create, { storageId, thumbStorageId, ...sent });
    return w.t.run((ctx) => ctx.db.get(id));
  };

  test('kept only when it was sent, and only beside a spot', async () => {
    const w = await world();
    const coord = from(50);
    expect(await upload(w, { placeOnMap: true, coord, placedByHand: true })).toMatchObject({
      coord,
      placedByHand: true,
    });
    for (const sent of [
      { placeOnMap: true, coord },
      { placeOnMap: true, coord, placedByHand: false },
      { placeOnMap: true, placedByHand: true },
      { placeOnMap: false, coord, placedByHand: true },
    ]) {
      expect(await upload(w, sent)).not.toHaveProperty('placedByHand');
    }
  });

  test('hiding the launch in an edit takes the spot off for others, and marks nothing', async () => {
    const w = await world();
    const { reportId, photoIds } = await addReport(w, [{ coord: from(50) }], {
      showPutIn: undefined,
    });
    const edit = (showPutIn?: false) =>
      w.t.withIdentity({ subject: 'author' }).mutation(api.reports.update, {
        reportId,
        point: LAUNCH,
        photoIds,
        skateEndTime: T0,
        iceTypes: [{ type: 'black_ice' as const }],
        surfaceTags: [],
        ...(showPutIn === false ? { showPutIn } : {}),
      });
    await edit(false);
    expect((await see(w, 'skater', reportId))[0]?.placeOnMap).toBe(false);
    expect((await see(w, 'author', reportId))[0]).toMatchObject({ coord: from(50) });
    // The row is as it was: shown again, it's back.
    const row = await w.t.run((ctx) => ctx.db.get(photoIds[0] as Id<'photos'>));
    expect(row).toMatchObject({ coord: from(50), placeOnMap: true });
    expect(row).not.toHaveProperty('placedByHand');
    await edit();
    expect((await see(w, 'skater', reportId))[0]).toMatchObject({ coord: from(50) });
  });
});

describe('the same photo on something with a place of its own', () => {
  test('a launch taken off in an edit is nothing to measure from, whichever way the app said so', async () => {
    const w = await world();
    const as = w.t.withIdentity({ subject: 'author' });
    const edit = { skateEndTime: T0, iceTypes: [{ type: 'black_ice' as const }] };
    // The launch they picked by mistake, a mile from where they were.
    const wrong = from(-1_600);
    const putInId = await w.t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: w.waterBodyId,
        coord: wrong,
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: T0,
      }),
    );
    const spots = [{ coord: from(50) }, { coord: from(50), placedByHand: true }];
    const shown = async (reportId: Id<'reports'>) =>
      (await see(w, 'skater', reportId)).map((p) => p.placeOnMap);
    for (const [over, how] of [
      [{ putInId }, { point: null }],
      [{}, { point: null }],
      // An app from before `null` leaves both out.
      [{ putInId }, {}],
    ] as const) {
      const { reportId } = await addReport(w, spots, { point: wrong, ...over });
      expect(await shown(reportId)).toEqual([true, true]);
      await as.mutation(api.reports.update, { reportId, showPutIn: false, ...edit, ...how });
      const report = await w.t.run((ctx) => ctx.db.get(reportId));
      expect(report).not.toHaveProperty('pointPlaced');
      expect(report).not.toHaveProperty('putInId');
      expect(report?.point).toEqual(LAUNCH); // the lake's own default again, as one never given
      expect(await shown(reportId)).toEqual([false, true]);
    }
    // One that says nothing of it keeps what it has.
    const { reportId } = await addReport(w, spots, { point: wrong });
    await as.mutation(api.reports.update, { reportId, showPutIn: false, ...edit });
    expect(await w.t.run((ctx) => ctx.db.get(reportId))).toMatchObject({
      point: wrong,
      pointPlaced: true,
    });
  });

  test('a hazard or a launch never hands out its photo’s spot; the hazard’s own place is unchanged', async () => {
    const w = await world();
    // One photo on a report and its hazard both is one row. Here: a spot the report holds back, one it
    // shows, one picked by hand, and a photo that never had any.
    const { reportId, photoIds } = await addReport(w, [
      { coord: from(50) },
      { coord: from(900) },
      { coord: from(50), placedByHand: true },
      {},
    ]);
    const photoId = photoIds[0] as Id<'photos'>;
    expect((await see(w, 'skater', reportId)).map((p) => p.placeOnMap)).toEqual([
      false,
      true,
      true,
      false,
    ]);
    const { hazardId, putInId } = await w.t.run(async (ctx) => {
      const putInId = await ctx.db.insert('putIns', {
        waterBodyId: w.waterBodyId,
        coord: LAUNCH,
        source: 'derived' as const,
        status: 'visible' as const,
        createdAt: T0,
      });
      await ctx.db.insert('accessPhotos', {
        targetType: 'put_in' as const,
        putInId,
        photoId,
        uploaderId: w.author,
        createdAt: T0,
      });
      const hazardId = await ctx.db.insert('hazards', {
        waterBodyId: w.waterBodyId,
        type: 'open_water' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point' as const, coordinates: [LAUNCH.lng, LAUNCH.lat] },
        radiusMeters: 40,
        bbox: { minLat: 44.49, minLng: -72.51, maxLat: 44.51, maxLng: -72.49 },
        status: 'active' as const,
        moderationStatus: 'visible' as const,
        healingState: 'none' as const,
        confirmCount: 0,
        goneCount: 0,
        snowHidden: false,
        photoIds,
        createdByUserId: w.author,
        createdAt: T0,
        firstReportedAt: T0,
        lastConfirmedAt: T0,
      });
      return { hazardId, putInId };
    });
    const skater = w.t.withIdentity({ subject: 'skater' });
    const onHazard = await skater.query(api.photos.getHazardUrls, { hazardId });
    const onLaunch = await skater.query(api.accessPoints.listPhotos, {
      targetType: 'put_in',
      putInId,
    });
    expect(onHazard.map((p) => p.photoId)).toEqual(photoIds);
    // All four alike, so nothing there says which one the report held back.
    const shapes = onHazard.map((p) => JSON.stringify({ ...p, photoId: 0, url: 0, thumbUrl: 0 }));
    expect(new Set(shapes).size).toBe(1);
    for (const photo of [...onHazard, ...onLaunch]) {
      expect(photo?.url).toEqual(expect.any(String));
      expect(photo?.placeOnMap).toBe(false);
      expect(photo).not.toHaveProperty('coord');
    }
    const hazard = await skater.query(api.hazards.get, { hazardId });
    expect(JSON.stringify(hazard)).toContain(String(LAUNCH.lng));
  });
});
