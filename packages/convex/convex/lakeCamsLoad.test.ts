import { MAX_CAMERA_NAME_CHARS, MAX_LAKE_CAMS_PER_BODY } from '@skating/core';
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { LOAD_BATCH } from './lakeCamsLoad';
import { deleteCamera, keepPicture } from './lib/lakeCams/rows';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const PIN = { lat: 44.5, lng: -73 };

const lake = (t: T) =>
  t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Lake Morey',
      searchText: 'Lake Morey',
      type: 'lakePond',
      source: 'osm',
      polygon: { type: 'Polygon', coordinates: [] },
      bbox: { minLat: 44, minLng: -74, maxLat: 45, maxLng: -72 },
      centroid: PIN,
      dedupStatus: 'clean',
      createdAt: 0,
    }),
  );
const staff = (t: T) =>
  t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'staff',
      displayName: 'Staff Person',
      username: 'staff',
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
      dateOfBirth: 0,
      reputationPoints: 0,
      role: 'admin',
      status: 'active',
      createdAt: 0,
    }),
  );

type Loaded = (typeof internal.lakeCamsLoad.addMissing)['_args']['cameras'][number];
const still = (waterBodyId: Id<'waterBodies'>, extra: Partial<Loaded> = {}): Loaded => ({
  key: 'morey',
  waterBodyId,
  name: ' The resort ',
  source: { kind: 'still', from: 'address', url: 'https://resort.example/cam.jpg' },
  pageUrl: 'https://resort.example/webcam',
  permission: { basis: 'none_found_against', evidence: 'Looked, found none.', lookedAt: 1 },
  pin: { point: PIN, placed: { from: 'published', publisher: 'usgs' } },
  direction: { bearingDeg: -90, placed: { from: 'guess', confidence: 'low', note: 'The hills.' } },
  width: { widthDeg: 1, placed: { from: 'guess' } },
  ...extra,
});
const load = (t: T, ...cameras: Loaded[]) =>
  t.mutation(internal.lakeCamsLoad.addMissing, { cameras });
const all = (t: T) => t.run((ctx) => ctx.db.query('lakeCams').collect());

test('a camera goes in tidied, with each part of its place saying who says so', async () => {
  const t = harness();
  const waterBodyId = await lake(t);
  expect(await load(t, still(waterBodyId))).toEqual([{ key: 'morey', did: 'added' }]);
  expect(await all(t)).toMatchObject([
    {
      key: 'morey',
      name: 'The resort',
      sourceKey: 'resort.example/cam.jpg',
      pageKey: 'resort.example/webcam',
      pin: { point: PIN, placed: { from: 'published', publisher: 'usgs' } },
      direction: { bearingDeg: 270, placed: { from: 'guess', confidence: 'low' } },
      width: { widthDeg: 10, placed: { from: 'guess' } },
    },
  ]);
});

test('a second load writes nothing: not a moved pin, not an owner’s no, by key or by source', async () => {
  const t = harness();
  const waterBodyId = await lake(t);
  const who = await staff(t);
  await load(t, still(waterBodyId));
  const [row] = await all(t);
  if (row === undefined) throw new Error('no camera');
  await t.run((ctx) =>
    ctx.db.patch(row._id, {
      name: 'Renamed',
      pin: {
        point: { lat: 44.6, lng: -73.1 },
        placed: { from: 'person', byUserId: who, at: 5 },
      },
      ownerNo: { how: 'asked', at: 5, recordedByUserId: who },
    }),
  );
  const before = await all(t);
  expect(
    await load(
      t,
      still(waterBodyId),
      still(waterBodyId, {
        key: 'another key',
        source: { kind: 'still', from: 'address', url: 'http://www.resort.example/cam.jpg' },
      }),
    ),
  ).toEqual([
    { key: 'morey', did: 'there' },
    { key: 'another key', did: 'there' },
  ]);
  expect(await all(t)).toEqual(before);
});

test('one staff deleted never comes back, by its key or its source, and takes its rows with it', async () => {
  const t = harness();
  const waterBodyId = await lake(t);
  const who = await staff(t);
  await load(t, still(waterBodyId));
  const [row] = await all(t);
  if (row === undefined) throw new Error('no camera');
  const fileId = await t.run(async (ctx) => {
    const file = await ctx.storage.store(new Blob(['x']));
    await keepPicture(ctx, row._id, { fileId: file, changedAt: 1 });
    await ctx.db.insert('lakeCamOpens', { cameraId: row._id, day: 0, count: 3 });
    await ctx.db.insert('lakeCamTroubles', { cameraId: row._id, trouble: 'dark', startedAt: 1 });
    return file;
  });
  await t.run((ctx) => deleteCamera(ctx, row._id, who, 9));
  await t.run((ctx) => deleteCamera(ctx, row._id, who, 9));
  await t.run(async (ctx) => {
    expect(await ctx.storage.getUrl(fileId)).toBeNull();
    for (const table of ['lakeCamStates', 'lakeCamOpens', 'lakeCamTroubles'] as const) {
      expect(await ctx.db.query(table).collect(), table).toEqual([]);
    }
  });
  expect(
    (await load(t, still(waterBodyId), still(waterBodyId, { key: 'another' }))).map((c) => c.did),
  ).toEqual(['gone', 'gone']);
  expect(await all(t)).toEqual([]);
  expect((await t.query(internal.lakeCamsLoad.listGone, {})).gone).toEqual([
    { key: 'morey', sourceKey: 'resort.example/cam.jpg', cameraName: 'The resort' },
  ]);
});

test('a dark link, a camera that stopped, and one kept for staff', async () => {
  const t = harness();
  const waterBodyId = await lake(t);
  const link = { source: { kind: 'link' as const }, pin: undefined };
  await load(
    t,
    still(waterBodyId, {
      ...link,
      key: 'a',
      off: true,
      lastSeenOn: '2020-05-05',
      noLink: 'Warned.',
    }),
    // Two cameras on one page are two cameras.
    still(waterBodyId, { ...link, key: 'b', off: true }),
    still(waterBodyId, {
      ...link,
      key: 'c',
      waterBodyId: undefined,
      hidden: { reason: 'no_lake_in_view', at: 1, note: 'A street.' },
    }),
  );
  const rows = await all(t);
  expect(rows.map((r) => [r.key, r.saidOff !== undefined, r.hidden?.reason])).toEqual([
    ['a', true, undefined],
    ['b', true, undefined],
    ['c', false, 'no_lake_in_view'],
  ]);
  expect(await t.run((ctx) => ctx.db.query('lakeCamStates').collect())).toMatchObject([
    { cameraId: rows[0]?._id, lastSeenAt: Date.UTC(2020, 4, 5, 12) },
  ]);
});

test('what can’t go in is refused by name, and stops nothing else', async () => {
  const t = harness();
  const waterBodyId = await lake(t);
  const gone = await lake(t);
  await t.run((ctx) => ctx.db.delete(gone));
  const source = (s: Loaded['source']) => ({ source: s });
  const bad: Partial<Loaded>[] = [
    { name: ' ' },
    { name: 'x'.repeat(MAX_CAMERA_NAME_CHARS + 1) },
    { pageUrl: 'not an address' },
    { permission: { basis: 'written_terms', evidence: 'x'.repeat(501), lookedAt: 1 } },
    source({ kind: 'still', from: 'address', url: 'ftp://a.com/b.jpg' }),
    source({ kind: 'still', from: 'usgs', cameraId: ' ' }),
    source({ kind: 'youtube', channelId: 'jB4Iwn2GJS4', matchWords: [] }),
    source({ kind: 'youtube', channelId: `UC${'a'.repeat(22)}`, matchWords: ['x'.repeat(501)] }),
    { direction: { bearingDeg: Number.NaN, placed: { from: 'guess' } } },
    { pin: { point: { lat: 91, lng: 0 }, placed: { from: 'guess' } } },
    { lastSeenOn: 'May 5' },
    { waterBodyId: gone },
    { waterBodyId: undefined },
  ];
  const did = await load(
    t,
    ...bad.map((extra, i) => still(waterBodyId, { key: `bad ${i}`, ...extra })),
    still(waterBodyId, { key: 'good', place: ' ' }),
  );
  expect(did.map((c) => c.did)).toEqual([...bad.map(() => 'refused'), 'added']);
  for (const c of did.slice(0, -1)) expect(c.why, c.key).toMatch(/\.$/);
  expect(await all(t)).toHaveLength(1);
});

test('a batch has a cap, a lake has its room, and the list comes a page at a time', async () => {
  const t = harness();
  const waterBodyId = await lake(t);
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      still(waterBodyId, { key: `k${i}`, source: { kind: 'link' } }),
    );
  await expect(load(t, ...many(LOAD_BATCH + 1))).rejects.toThrow(/At most 50/);
  const did = await load(t, ...many(LOAD_BATCH));
  expect(did.filter((c) => c.did === 'added')).toHaveLength(MAX_LAKE_CAMS_PER_BODY);
  expect(did.at(-1)).toMatchObject({
    did: 'refused',
    why: expect.stringMatching(/already has 24/),
  });
  const page = await t.query(internal.lakeCamsLoad.listCameras, {});
  expect(page).toMatchObject({ isDone: true });
  expect(page.cameras).toHaveLength(MAX_LAKE_CAMS_PER_BODY);
  expect(page.cameras[0]).toEqual({ key: 'k0', source: { kind: 'link' }, name: 'The resort' });
  const next = await t.query(internal.lakeCamsLoad.listCameras, { cursor: page.cursor });
  expect(next.cameras).toEqual([]);
});
