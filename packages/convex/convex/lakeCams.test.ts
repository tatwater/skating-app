import {
  LIMITS,
  type LookFailure,
  MAX_LAKE_CAMS,
  MAX_LAKE_CAMS_PER_BODY,
  MIN_CHECK_EVERY_MS,
  ROAD_FEED_EVERY_MS,
  SEARCH_WAIT_MS,
  VIDEO_TRUST_MS,
  YOUTUBE_KEEP_MS,
  YOUTUBE_SEARCHES_A_DAY,
  YOUTUBE_SEARCHES_WITH_STAFF,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  camRoomRefusal,
  checksOf,
  claimSearch,
  claimVisit,
  dropPicture,
  keepPicture,
  settleSearch,
  stateOf,
} from './lib/lakeCams/rows';
import { syncMapRowOfBody } from './lib/mapRows';
import { profileFor } from './limits.testing';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const NOW = Date.UTC(2027, 0, 1, 17);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

const PIN = { lat: 44.5, lng: -73 };
const VIDEO_ID = 'jB4Iwn2GJS4';
const CHANNEL_ID = `UC${'a'.repeat(22)}`;
const RAW_ADDRESS = 'http://10-raw.example/cam.jpg';

const lake = (t: T) =>
  t.run(async (ctx) => {
    const id = await ctx.db.insert('waterBodies', {
      name: 'Lake Morey',
      searchText: 'Lake Morey',
      type: 'lakePond',
      source: 'osm',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [-73.1, 44.4],
            [-72.9, 44.4],
            [-72.9, 44.6],
            [-73.1, 44.6],
            [-73.1, 44.4],
          ],
        ],
      },
      bbox: { minLat: 44.4, minLng: -73.1, maxLat: 44.6, maxLng: -72.9 },
      centroid: PIN,
      dedupStatus: 'clean',
      createdAt: NOW,
    });
    await syncMapRowOfBody(ctx, (await ctx.db.get(id)) as Doc<'waterBodies'>);
    return id;
  });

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
      createdAt: NOW,
    }),
  );

type Row = Omit<Doc<'lakeCams'>, '_id' | '_creationTime'>;
const STILL: Row['source'] = { kind: 'still', from: 'address', url: RAW_ADDRESS };
const YOUTUBE: Row['source'] = { kind: 'youtube', channelId: CHANNEL_ID, matchWords: ['secret'] };
/** A picture camera that may be shown, its pin and direction published. */
const camera = (waterBodyId: Id<'waterBodies'>, extra: Partial<Row> = {}): Row => ({
  waterBodyId,
  name: 'The resort',
  source: STILL,
  pageUrl: 'https://resort.example/webcam',
  permission: { basis: 'none_found_against', lookedAt: NOW },
  pin: { point: PIN, placed: { from: 'published' } },
  direction: { bearingDeg: 90, placed: { from: 'published' } },
  width: { widthDeg: 60, placed: { from: 'published' } },
  createdAt: NOW,
  updatedAt: NOW,
  ...extra,
});
const add = (t: T, row: Row) => t.run((ctx) => ctx.db.insert('lakeCams', row));
const file = (t: T, text = 'a picture') => t.run((ctx) => ctx.storage.store(new Blob([text])));
const fileIsThere = (t: T, id: Id<'_storage'>) =>
  t.run(async (ctx) => (await ctx.storage.getUrl(id)) !== null);
const put = async (t: T, cameraId: Id<'lakeCams'>, changedAt = NOW - HOUR) => {
  const fileId = await file(t);
  expect(await t.run((ctx) => keepPicture(ctx, cameraId, { fileId, changedAt }))).toBe(true);
  return fileId;
};
const list = (t: T, waterBodyId: Id<'waterBodies'>) =>
  t.query(api.lakeCams.listForBody, { waterBodyId });
const marks = (t: T) => t.query(api.lakeCams.listMarks, {});

describe('a lake’s cameras, as a skater reads them', () => {
  test('a picture with its age, a live video, and a link', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const still = await add(t, camera(waterBodyId, { name: 'A', credit: 'The resort' }));
    await put(t, still, NOW - 7 * HOUR);
    const live = await add(t, camera(waterBodyId, { name: 'B', source: YOUTUBE }));
    await t.run((ctx) =>
      ctx.db.insert('lakeCamStates', {
        cameraId: live,
        video: { videoId: VIDEO_ID, title: 'secret title', fetchedAt: NOW },
        confirmedAt: NOW,
      }),
    );
    await add(t, camera(waterBodyId, { name: 'C', source: { kind: 'link' } }));
    const { cams, servedAt } = await list(t, waterBodyId);
    expect(servedAt).toBeGreaterThanOrEqual(NOW);
    expect(cams.map((c) => c.shows)).toEqual([
      { as: 'picture', url: expect.any(String), changedAt: NOW - 7 * HOUR, age: 'last' },
      { as: 'video', videoId: VIDEO_ID, confirmedAt: NOW },
      { as: 'link', url: 'https://resort.example/webcam' },
    ]);
    expect(cams[0]).toMatchObject({ credit: 'The resort', kind: 'still', pin: PIN, place: null });
  });

  test('one that can only ever be a link says so, on or off', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const who = await staff(t);
    const ownerNo = { how: 'asked' as const, at: NOW, recordedByUserId: who };
    await add(t, camera(waterBodyId, { name: 'A' }));
    await add(t, camera(waterBodyId, { name: 'B', ownerNo }));
    const saidOff = { at: NOW, byUserId: who };
    await add(t, camera(waterBodyId, { name: 'C', ownerNo, saidOff }));
    const { cams } = await list(t, waterBodyId);
    const facts = cams.map((c) => [c.name, c.onlyALink, c.shows.as]).sort();
    expect(facts).toEqual([
      ['A', false, 'off'],
      ['B', true, 'link'],
      ['C', true, 'off'],
    ]);
  });

  test('one is said to be checked only where we do look at it', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const saidOff = { at: NOW };
    const shut = { ...STILL, robotsDisallowed: true } as Row['source'];
    await add(t, camera(waterBodyId, { name: 'A' }));
    await add(t, camera(waterBodyId, { name: 'B', source: YOUTUBE }));
    await add(t, camera(waterBodyId, { name: 'C', source: { ...YOUTUBE, matchWords: [] } }));
    await add(t, camera(waterBodyId, { name: 'D', source: shut, saidOff }));
    await add(t, camera(waterBodyId, { name: 'E', source: { kind: 'link' }, saidOff }));
    const { cams } = await list(t, waterBodyId);
    expect(cams.map((c) => [c.name, c.checked, c.shows.as]).sort()).toEqual([
      ['A', true, 'off'],
      ['B', true, 'off'],
      ['C', false, 'off'],
      ['D', false, 'off'],
      ['E', false, 'off'],
    ]);
  });

  test('carry no staff field, no “no” and no raw address', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const who = await staff(t);
    const by = { from: 'person' as const, byUserId: who, at: 77_777 };
    await add(
      t,
      camera(waterBodyId, {
        ownerNo: { how: 'asked', at: 88_888, recordedByUserId: who, note: 'secret note' },
        addedByUserId: who,
        sourceKey: 'secret key',
        pageKey: 'secret page key',
        checkEveryMs: 99_999,
        pin: { point: PIN, placed: by },
        direction: { bearingDeg: 90, placed: by },
        width: { widthDeg: 60, placed: by },
        key: 'secret launch key',
        notes: 'secret notes',
        toConfirm: 'secret question',
        noDirection: 'secret reason',
        weakView: true,
        expectedEveryMs: 66_666,
      }),
    );
    await add(t, camera(waterBodyId, { source: YOUTUBE }));
    const listed = await list(t, waterBodyId);
    const marked = await marks(t);
    expect(listed.cams).toHaveLength(2);
    expect(marked).toHaveLength(2);
    const sent = JSON.stringify([listed, marked]);
    for (const not of [
      ...['secret', who, CHANNEL_ID, '10-raw', 'asked', 'ownerNo', 'placed', 'permission'],
      ...['77777', '88888', '99999', '66666', 'sourceKey', 'lookedAt', 'weakView', 'privateHome'],
    ]) {
      expect(sent, not).not.toContain(not);
    }
    expect(Object.keys(listed.cams[0] ?? {}).sort()).toEqual(
      [
        ...[
          '_id',
          'checked',
          'credit',
          'facing',
          'gotAt',
          'kind',
          'name',
          'onlyALink',
          'ownerName',
          'pageUrl',
          'pin',
          'place',
        ],
        ...['shows', 'waterBodyId'],
      ].sort(),
    );
  });

  test('never show a guess: on the lake’s page with no mark, and no wedge from a guessed direction', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const guess = { from: 'guess' as const };
    await add(t, camera(waterBodyId, { name: 'A', pin: { point: PIN, placed: guess } }));
    await add(
      t,
      camera(waterBodyId, {
        name: 'B',
        direction: { bearingDeg: 12, placed: guess },
      }),
    );
    await add(t, camera(waterBodyId, { name: 'C', width: { widthDeg: 60, placed: guess } }));
    await add(t, camera(waterBodyId, { name: 'D', pin: undefined }));
    await add(t, camera(waterBodyId, { name: 'E at a home', privateHome: true }));
    await add(t, camera(waterBodyId, { name: 'F' }));
    const wedge = { bearingDeg: 90, widthDeg: 60 };
    const { cams } = await list(t, waterBodyId);
    expect(cams.map((c) => [c.name, c.pin, c.facing])).toEqual([
      ['A', null, null],
      ['B', PIN, null],
      ['C', PIN, null],
      ['D', null, null],
      ['E at a home', null, null],
      ['F', PIN, wedge],
    ]);
    expect((await marks(t)).map((m) => [m.name, m.facing])).toEqual([
      ['B', null],
      ['C', null],
      ['F', wedge],
    ]);
  });

  test('a taken-down camera is a link, though its picture and file are still on the row', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const id = await add(t, camera(waterBodyId, { onSince: NOW }));
    await put(t, id);
    const who = await staff(t);
    await t.run((ctx) =>
      ctx.db.patch(id, { ownerNo: { how: 'asked', at: NOW, recordedByUserId: who } }),
    );
    expect((await list(t, waterBodyId)).cams[0]?.shows).toEqual({
      as: 'link',
      url: 'https://resort.example/webcam',
    });
    expect((await marks(t))[0]?.mark).toBe('link');
  });

  test('a hidden camera, one on no lake and one on a removed lake are nowhere', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const who = await staff(t);
    await add(
      t,
      camera(waterBodyId, { hidden: { reason: 'shows_a_home', at: NOW, byUserId: who } }),
    );
    await add(t, camera(waterBodyId, { waterBodyId: undefined }));
    expect((await list(t, waterBodyId)).cams).toEqual([]);
    expect(await marks(t)).toEqual([]);

    const gone = await lake(t);
    const kept = await add(t, camera(gone));
    expect(await marks(t)).toHaveLength(1);
    await t.run(async (ctx) => {
      await ctx.db.patch(gone, { removedAt: NOW, removedByUserId: who });
      await syncMapRowOfBody(ctx, (await ctx.db.get(gone)) as Doc<'waterBodies'>);
    });
    expect((await list(t, gone)).cams).toEqual([]);
    expect(await marks(t)).toEqual([]);
    // The row waits with its lake, for when that's put back.
    expect(await t.run((ctx) => ctx.db.get(kept))).toMatchObject({ waterBodyId: gone });
  });

  test('dark ones stay, last, with when they were seen; an old video id isn’t played', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    await add(t, camera(waterBodyId, { name: 'A never seen' }));
    const stale = await add(t, camera(waterBodyId, { name: 'B ended', source: YOUTUBE }));
    const erase = await add(t, camera(waterBodyId, { name: 'C overdue', source: YOUTUBE }));
    await t.run(async (ctx) => {
      const seen = NOW - VIDEO_TRUST_MS;
      const video = { videoId: VIDEO_ID, fetchedAt: seen };
      await ctx.db.insert('lakeCamStates', { cameraId: stale, video, confirmedAt: seen });
      await ctx.db.insert('lakeCamStates', {
        cameraId: erase,
        video: { ...video, fetchedAt: NOW - YOUTUBE_KEEP_MS },
        confirmedAt: NOW,
      });
    });
    await add(t, camera(waterBodyId, { name: 'Z link', source: { kind: 'link' } }));
    expect((await list(t, waterBodyId)).cams.map((c) => [c.name, c.shows])).toEqual([
      ['Z link', { as: 'link', url: 'https://resort.example/webcam' }],
      ['A never seen', { as: 'off', lastSeenAt: null }],
      ['B ended', { as: 'off', lastSeenAt: NOW - VIDEO_TRUST_MS }],
      ['C overdue', { as: 'off', lastSeenAt: NOW }],
    ]);
  });

  test('a picture three days old isn’t sent', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    await put(t, await add(t, camera(waterBodyId)), NOW - 3 * DAY);
    expect((await list(t, waterBodyId)).cams[0]?.shows).toEqual({
      as: 'off',
      lastSeenAt: NOW - 3 * DAY,
    });
  });
});

describe('the map’s marks', () => {
  test('every one there is, wherever it stands, on or off by the row', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    await add(t, camera(waterBodyId, { name: 'on', onSince: NOW }));
    await add(t, camera(waterBodyId, { name: 'off' }));
    await add(
      t,
      camera(waterBodyId, {
        name: 'elsewhere',
        pin: { point: { lat: 10, lng: 10 }, placed: { from: 'published' } },
      }),
    );
    expect((await marks(t)).map((m) => [m.name, m.mark])).toEqual([
      ['on', 'on'],
      ['off', 'off'],
      ['elsewhere', 'off'],
    ]);
  });
});

describe('opens', () => {
  const opens = (t: T) => t.run((ctx) => ctx.db.query('lakeCamOpens').collect());

  test('are a count by UTC day, with nobody in it', async () => {
    const t = harness();
    const cameraId = await add(t, camera(await lake(t)));
    await profileFor(t, 'somebody');
    const me = t.withIdentity({ subject: 'somebody' });
    await me.mutation(api.lakeCams.countOpen, { cameraId });
    await me.mutation(api.lakeCams.countOpen, { cameraId });
    vi.setSystemTime(NOW + DAY);
    await me.mutation(api.lakeCams.countOpen, { cameraId });
    const rows = await opens(t);
    expect(rows.map(({ _id, _creationTime, ...row }) => row)).toEqual([
      { cameraId, day: Date.UTC(2027, 0, 1), count: 2 },
      { cameraId, day: Date.UTC(2027, 0, 2), count: 1 },
    ]);
  });

  test('a signed-out caller, a hidden camera and a missing one count nothing, without a word', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const cameraId = await add(t, camera(waterBodyId));
    const who = await staff(t);
    const hidden = await add(
      t,
      camera(waterBodyId, { hidden: { reason: 'gone_for_good', at: NOW, byUserId: who } }),
    );
    const missing = await add(t, camera(waterBodyId));
    await t.run((ctx) => ctx.db.delete(missing));
    await t.mutation(api.lakeCams.countOpen, { cameraId });
    await t.withIdentity({ subject: 'no profile' }).mutation(api.lakeCams.countOpen, { cameraId });
    await profileFor(t, 'somebody');
    const me = t.withIdentity({ subject: 'somebody' });
    await me.mutation(api.lakeCams.countOpen, { cameraId: hidden });
    await me.mutation(api.lakeCams.countOpen, { cameraId: missing });
    expect(await opens(t)).toEqual([]);
  });

  test('a script’s opens stop counting, over all cameras together, and nobody else’s do', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const cams = [await add(t, camera(waterBodyId)), await add(t, camera(waterBodyId))];
    for (const who of ['script', 'skater']) await profileFor(t, who);
    const script = t.withIdentity({ subject: 'script' });
    const total = async () => (await opens(t)).reduce((n, { count }) => n + count, 0);
    const { max, windowMs } = LIMITS.cameraOpen;
    for (let i = 0; i < 2 * max; i++) {
      const cameraId = cams[i % 2] as Id<'lakeCams'>;
      expect(await script.mutation(api.lakeCams.countOpen, { cameraId })).toBeNull();
    }
    // The first of each camera's day is free.
    expect(await total()).toBe(max + 2);
    const cameraId = cams[0] as Id<'lakeCams'>;
    await t.withIdentity({ subject: 'skater' }).mutation(api.lakeCams.countOpen, { cameraId });
    expect(await total()).toBe(max + 3);
    vi.setSystemTime(NOW + windowMs);
    await script.mutation(api.lakeCams.countOpen, { cameraId });
    expect(await total()).toBe(max + 4);
  });

  test('leave nothing that says which camera somebody opened, and go with the other limits', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const [one, two] = [await add(t, camera(waterBodyId)), await add(t, camera(waterBodyId))];
    const profileId = await profileFor(t, 'somebody');
    const me = t.withIdentity({ subject: 'somebody' });
    const limits = () => t.run((ctx) => ctx.db.query('personLimits').collect());
    // The open that makes a camera's row, which has a time, leaves none of the person's beside it.
    await me.mutation(api.lakeCams.countOpen, { cameraId: one });
    await me.mutation(api.lakeCams.countOpen, { cameraId: two });
    expect(await limits()).toEqual([]);
    vi.setSystemTime(NOW + 123_456);
    await me.mutation(api.lakeCams.countOpen, { cameraId: one });
    const { windowMs } = LIMITS.cameraOpen;
    const window = Math.floor((NOW + 123_456) / windowMs) * windowMs;
    expect((await limits()).map(({ _id, _creationTime, ...row }) => row)).toEqual([
      { profileId, action: 'cameraOpen', stamps: [window], expiresAt: window + windowMs },
    ]);
    vi.setSystemTime(NOW + 2 * windowMs);
    await t.mutation(internal.limits.pruneExpiredPage, { now: Date.now() });
    expect(await limits()).toEqual([]);
  });
});

describe('the kept picture', () => {
  test('a new one replaces the last, whose file is deleted where no day is kept', async () => {
    const t = harness();
    const id = await add(t, camera(await lake(t), { newestOnly: true }));
    const first = await put(t, id);
    const second = await put(t, id, NOW);
    expect(await fileIsThere(t, first)).toBe(false);
    expect(await fileIsThere(t, second)).toBe(true);
    expect(await t.run((ctx) => stateOf(ctx, id))).toMatchObject({
      pictureFileId: second,
      changedAt: NOW,
    });
  });

  test('one fetched while its camera was taken down is deleted, not kept', async () => {
    const t = harness();
    const id = await add(t, camera(await lake(t)));
    const fileId = await file(t);
    const who = await staff(t);
    await t.run((ctx) =>
      ctx.db.patch(id, { ownerNo: { how: 'asked', at: NOW, recordedByUserId: who } }),
    );
    expect(await t.run((ctx) => keepPicture(ctx, id, { fileId, changedAt: NOW }))).toBe(false);
    expect(await fileIsThere(t, fileId)).toBe(false);
    expect(await t.run((ctx) => stateOf(ctx, id))).toBeNull();
  });

  test('a takedown deletes the file and what YouTube told us, and keeps when it was last seen', async () => {
    const t = harness();
    const id = await add(t, camera(await lake(t), { onSince: NOW }));
    expect(await t.run((ctx) => dropPicture(ctx, id))).toBe(true);
    // The map may not go on saying it's on.
    expect((await marks(t))[0]?.mark).toBe('off');
    const fileId = await put(t, id, NOW - HOUR);
    await t.run(async (ctx) => {
      const state = await stateOf(ctx, id);
      if (state === null) throw new Error('no state');
      await ctx.db.patch(state._id, {
        video: { videoId: VIDEO_ID, fetchedAt: NOW },
      });
    });
    expect(await t.run((ctx) => dropPicture(ctx, id))).toBe(true);
    expect(await fileIsThere(t, fileId)).toBe(false);
    const state = await t.run((ctx) => stateOf(ctx, id));
    const { _id, _creationTime, ...left } = state as Doc<'lakeCamStates'>;
    expect(left).toEqual({ cameraId: id, lastSeenAt: NOW - HOUR });
  });

  test('a file storage won’t delete is owed: nobody is served it, and the next try takes it', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const id = await add(t, camera(waterBodyId));
    const stuck = await put(t, id);
    const refusing = (ctx: Parameters<typeof dropPicture>[0]) =>
      ({
        ...ctx,
        db: ctx.db,
        storage: {
          ...ctx.storage,
          delete: () => Promise.reject(new Error('storage is down')),
        },
      }) as typeof ctx;
    expect(await t.run((ctx) => dropPicture(refusing(ctx), id))).toBe(false);
    expect(await t.run((ctx) => stateOf(ctx, id))).toMatchObject({ filesOwed: [stuck] });
    expect((await list(t, waterBodyId)).cams[0]?.shows).toMatchObject({ as: 'off' });
    expect(await t.run((ctx) => dropPicture(ctx, id))).toBe(true);
    expect(await fileIsThere(t, stuck)).toBe(false);
    expect((await t.run((ctx) => stateOf(ctx, id)))?.filesOwed).toBeUndefined();

    // A picture we may not keep and can't delete fails the write, rather than being lost track of.
    const who = await staff(t);
    const orphan = await file(t);
    await t.run((ctx) =>
      ctx.db.patch(id, { ownerNo: { how: 'asked', at: NOW, recordedByUserId: who } }),
    );
    await expect(
      t.run((ctx) => keepPicture(refusing(ctx), id, { fileId: orphan })),
    ).rejects.toThrow(/could not be deleted/);
  });
});

describe('a visit to an owner', () => {
  test('is one an interval, whoever asks, by the camera’s own interval', async () => {
    const t = harness();
    const id = await add(t, camera(await lake(t), { checkEveryMs: MIN_CHECK_EVERY_MS }));
    const claim = (now: number) => t.run((ctx) => claimVisit(ctx, id, now, 'staff'));
    const next = NOW + MIN_CHECK_EVERY_MS;
    expect(await claim(NOW)).toEqual({ go: true, cameraIds: [id], at: NOW });
    expect(await claim(next - 1)).toEqual({ go: false, nextAt: next });
    expect(await claim(next)).toEqual({ go: true, cameraIds: [id], at: next });
    expect(await claim(next)).toMatchObject({ go: false });
  });

  test('is never made for a camera we may not show', async () => {
    const t = harness();
    const who = await staff(t);
    const id = await add(
      t,
      camera(await lake(t), { ownerNo: { how: 'terms', at: NOW, recordedByUserId: who } }),
    );
    expect(await t.run((ctx) => claimVisit(ctx, id, NOW, 'staff'))).toEqual({
      go: false,
      nextAt: null,
    });
    const robots = await add(
      t,
      camera(await lake(t), { source: { ...STILL, robotsDisallowed: true } as Row['source'] }),
    );
    expect(await t.run((ctx) => claimVisit(ctx, robots, NOW, 'staff'))).toEqual({
      go: false,
      nextAt: null,
    });
    await t.run((ctx) => ctx.db.delete(id));
    expect(await t.run((ctx) => claimVisit(ctx, id, NOW, 'staff'))).toEqual({
      go: false,
      nextAt: null,
    });
  });
});

describe('a road feed', () => {
  test('is one visit for all of its cameras we may show, whichever is asked for', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const who = await staff(t);
    const road = (id: string, extra: Partial<Row> = {}) =>
      add(
        t,
        camera(waterBodyId, {
          source: { kind: 'still', from: 'vermont_roads', netId: 'Vermont', id },
          ...extra,
        }),
      );
    const a = await road('US-2');
    const b = await road('VT-78');
    await road('VT-14', { ownerNo: { how: 'asked', at: NOW, recordedByUserId: who } });
    await add(t, camera(waterBodyId));
    const claim = (id: Id<'lakeCams'>, now: number) =>
      t.run((ctx) => claimVisit(ctx, id, now, 'staff'));
    expect(await claim(a, NOW)).toEqual({ go: true, cameraIds: [a, b], at: NOW });
    expect(await claim(b, NOW + 1)).toEqual({ go: false, nextAt: NOW + ROAD_FEED_EVERY_MS });
    // Slowed by the longest run of noes, unless any of its cameras gets a picture.
    const noes = (id: Id<'lakeCams'>, turnedAway: number, why?: LookFailure) =>
      t.run(async (ctx) => {
        const row = (await checksOf(ctx, id)) as Doc<'lakeCamChecks'>;
        const look = why === undefined ? { at: NOW, ok: true } : { at: NOW, ok: false, why };
        await ctx.db.patch(row._id, { turnedAway, recent: [look] });
      });
    const next = async (who: 'schedule' | 'staff') => {
      const visit = await t.run((ctx) => claimVisit(ctx, a, NOW + 1, who));
      return visit.go ? null : visit.nextAt;
    };
    await noes(a, 3, 'turned_away');
    await noes(b, 0);
    expect(await next('schedule')).toBe(NOW + ROAD_FEED_EVERY_MS);
    for (const [times, why] of [
      [1, 'turned_away'],
      [0, 'feed_says_off'],
      [0, 'timed_out'],
    ] as const) {
      await noes(b, times, why);
      expect(await next('schedule'), why).toBe(NOW + 8 * ROAD_FEED_EVERY_MS);
    }
    expect(await next('staff')).toBe(NOW + ROAD_FEED_EVERY_MS);
    // One added since was never visited, but its feed was.
    const c = await road('VT-127');
    // Nor has its server told it anything, so the feed is left alone as long as before.
    expect(await next('schedule')).toBe(NOW + 8 * ROAD_FEED_EVERY_MS);
    expect(await claim(c, NOW + 1)).toMatchObject({ go: false });
    expect(await claim(c, NOW + ROAD_FEED_EVERY_MS)).toEqual({
      go: true,
      cameraIds: [a, b, c],
      at: NOW + ROAD_FEED_EVERY_MS,
    });
    // Nor does taking down the ones it was visited for let the next one in early.
    await t.run(async (ctx) => {
      for (const id of [a, b, c]) await ctx.db.patch(id, { ownerNo: { how: 'asked', at: NOW } });
    });
    const d = await road('US-7');
    const last = NOW + ROAD_FEED_EVERY_MS;
    expect(await claim(d, last + 1)).toEqual({ go: false, nextAt: last + ROAD_FEED_EVERY_MS });
    expect(await claim(d, last + ROAD_FEED_EVERY_MS)).toMatchObject({ go: true, cameraIds: [d] });
  });
});

describe('a YouTube search', () => {
  type Why = Parameters<typeof claimSearch>[2];
  const claim = (t: T, channelId: string, now: number, why: Why = 'schedule') =>
    t.run((ctx) => claimSearch(ctx, channelId, why, now));

  test('waits longer each time a channel stays dark, and starts over once it’s settled', async () => {
    const t = harness();
    expect(await claim(t, 'a', NOW)).toEqual({ go: true });
    expect(await claim(t, 'a', NOW + 1)).toEqual({ go: false, nextAt: NOW + SEARCH_WAIT_MS });
    expect(await claim(t, 'b', NOW + 1)).toEqual({ go: true });
    const second = NOW + SEARCH_WAIT_MS;
    expect(await claim(t, 'a', second)).toEqual({ go: true });
    const third = second + 2 * SEARCH_WAIT_MS;
    expect(await claim(t, 'a', third - 1)).toEqual({ go: false, nextAt: third });
    await t.run((ctx) => settleSearch(ctx, 'a'));
    // Settled, and still never twice in an hour.
    expect(await claim(t, 'a', second + 1)).toMatchObject({ go: false });
    expect(await claim(t, 'a', second + SEARCH_WAIT_MS)).toEqual({ go: true });
    await t.run((ctx) => settleSearch(ctx, 'never searched'));
  });

  test('for a camera newly down or a press skips the steps and leaves them be, but for the hour', async () => {
    const t = harness();
    const second = NOW + SEARCH_WAIT_MS;
    const third = second + 2 * SEARCH_WAIT_MS;
    await claim(t, 'a', NOW);
    expect(await claim(t, 'a', NOW + 1, 'newly_down')).toMatchObject({ go: false });
    await claim(t, 'a', second);
    expect(await claim(t, 'a', second + SEARCH_WAIT_MS)).toEqual({ go: false, nextAt: third });
    expect(await claim(t, 'a', second + SEARCH_WAIT_MS, 'newly_down')).toEqual({ go: true });
    expect(await claim(t, 'a', second + SEARCH_WAIT_MS + 1, 'staff')).toMatchObject({ go: false });
    expect(await claim(t, 'a', third)).toEqual({ go: true });
    expect(await claim(t, 'a', third + SEARCH_WAIT_MS)).toEqual({
      go: false,
      nextAt: third + 4 * SEARCH_WAIT_MS,
    });
  });

  test('stops at the budget all channels share, in any 24 hours, with some kept for staff', async () => {
    const t = harness();
    for (let i = 0; i < YOUTUBE_SEARCHES_A_DAY; i++) {
      expect(await claim(t, `c${i}`, NOW + i)).toEqual({ go: true });
    }
    const later = NOW + HOUR;
    expect(await claim(t, 'more', later)).toEqual({ go: false, nextAt: NOW + DAY });
    expect(await claim(t, 'more', later, 'newly_down')).toMatchObject({ go: false });
    for (let i = YOUTUBE_SEARCHES_A_DAY; i < YOUTUBE_SEARCHES_WITH_STAFF; i++) {
      expect(await claim(t, `c${i}`, later, 'staff')).toEqual({ go: true });
    }
    expect(await claim(t, 'more', later, 'staff')).toEqual({ go: false, nextAt: NOW + DAY });
    // Staff used 20 of a hundred, so the schedule waits for 21 of its own to lapse.
    expect(await claim(t, 'more', later)).toEqual({ go: false, nextAt: NOW + 20 + DAY });
    expect(await claim(t, 'more', NOW + 20 + DAY)).toEqual({ go: true });
  });
});

test('an old link to a lake merged into another reads the cameras of the one it’s part of', async () => {
  const t = harness();
  const kept = await lake(t);
  const old = await lake(t);
  await add(t, camera(kept));
  await t.run(async (ctx) => {
    await ctx.db.patch(old, { mergedIntoId: kept, dedupStatus: 'merged' });
    await syncMapRowOfBody(ctx, (await ctx.db.get(old)) as Doc<'waterBodies'>);
  });
  expect((await list(t, old)).cams).toMatchObject([{ waterBodyId: kept }]);
  await t.run((ctx) => ctx.db.delete(old));
  expect((await list(t, old)).cams).toEqual([]);
});

test('a picture its site won’t let a machine fetch is a link on the page and the map', async () => {
  const t = harness();
  const waterBodyId = await lake(t);
  await add(
    t,
    camera(waterBodyId, { source: { ...STILL, robotsDisallowed: true } as Row['source'] }),
  );
  expect((await list(t, waterBodyId)).cams[0]?.shows).toMatchObject({ as: 'link' });
  expect((await marks(t))[0]?.mark).toBe('link');
});

describe('room for a camera', () => {
  test(`${MAX_LAKE_CAMS_PER_BODY} to a lake, staff-only ones too, and moving one within it is free`, async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const refusal = (moving?: Id<'lakeCams'>) =>
      t.run((ctx) => camRoomRefusal(ctx, waterBodyId, moving));
    const one = await add(t, camera(waterBodyId));
    for (let i = 2; i < MAX_LAKE_CAMS_PER_BODY; i++) await add(t, camera(waterBodyId));
    expect(await refusal()).toBeNull();
    await add(t, camera(waterBodyId));
    expect(await refusal()).toMatch(/This lake already has 24/);
    expect(await refusal(one)).toBeNull();
    expect(await t.run((ctx) => camRoomRefusal(ctx, undefined))).toBeNull();
  });

  test(`${MAX_LAKE_CAMS} in all, those on no lake too`, async () => {
    const t = harness();
    await t.run(async (ctx) => {
      const row = { name: 'x', source: { kind: 'link' as const }, createdAt: 0, updatedAt: 0 };
      for (let i = 0; i < MAX_LAKE_CAMS; i++) await ctx.db.insert('lakeCams', row);
    });
    expect(await t.run((ctx) => camRoomRefusal(ctx, undefined))).toMatch(/already 500 cameras/);
  });
});
