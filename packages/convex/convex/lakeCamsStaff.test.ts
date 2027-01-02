/**
 * Staff's side of lake cams (B10): who may, what each write refuses, records and undoes, and the two
 * lists. The rules that matter most have a `describe` of their own, each name saying the rule.
 */

import {
  DARK_FOR_STAFF_MS,
  MAX_CHECK_EVERY_MS,
  MAX_LAKE_CAMS,
  MAX_LAKE_CAMS_PER_BODY,
  MIN_CHECK_EVERY_MS,
  ROAD_FEED_EVERY_MS,
} from '@skating/core';
import { defineSchema, type FunctionArgs } from 'convex/server';
import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { patchBody } from '../test/bodyFixtures';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { type StaffCamList, list as staffList } from './lakeCamsStaff';
import { refreshBodyLibrary } from './lib/bodyLibrary';
import { keepPicture, stateOf } from './lib/lakeCams/rows';
import { removeCamera, takeCameraDown } from './lib/lakeCams/staffWrites';
import { syncMapRowOfBody } from './lib/mapRows';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const NOW = Date.UTC(2027, 0, 1, 17);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MIDNIGHT = Date.UTC(2027, 0, 1);
/** About now: the harness's clock moves a little as it writes. */
const JUST_NOW = expect.closeTo(NOW, -3);

const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
type Cam = Id<'lakeCams'>;
type Body = Id<'waterBodies'>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

const PIN = { lat: 44.5, lng: -73 };
const PAGE = 'https://resort.example/webcam';
const CHANNEL_ID = `UC${'a'.repeat(22)}`;
type Row = Omit<Doc<'lakeCams'>, '_id' | '_creationTime'>;
const STILL: Row['source'] = { kind: 'still', from: 'address', url: 'http://raw.example/cam.jpg' };
const OTHER_STILL: Row['source'] = { kind: 'still', from: 'address', url: 'http://raw.example/2' };
const YOUTUBE: Row['source'] = { kind: 'youtube', channelId: CHANNEL_ID, matchWords: ['marina'] };
const LINK: Row['source'] = { kind: 'link' };
const ALLOWED = { basis: 'none_found_against' as const, lookedAt: NOW - DAY };
const guess = (confidence?: 'low' | 'medium' | 'high') => ({
  from: 'guess' as const,
  ...(confidence ? { confidence } : {}),
});

const lake = (t: T, name = 'Lake Morey') =>
  t.run(async (ctx) => {
    const ring = [
      [-73.1, 44.4],
      [-72.9, 44.4],
      [-72.9, 44.6],
      [-73.1, 44.6],
      [-73.1, 44.4],
    ];
    const id = await ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      polygon: { type: 'Polygon', coordinates: [ring] },
      bbox: { minLat: 44.4, minLng: -73.1, maxLat: 44.6, maxLng: -72.9 },
      centroid: PIN,
      dedupStatus: 'clean',
      createdAt: NOW,
    });
    await syncMapRowOfBody(ctx, (await ctx.db.get(id)) as Doc<'waterBodies'>);
    return id;
  });

const person = (
  t: T,
  clerkUserId: string,
  role: Doc<'profiles'>['role'],
  extra: Partial<Doc<'profiles'>> = {},
) =>
  t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId,
      displayName: `${clerkUserId} person`,
      username: clerkUserId,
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
      role,
      status: 'active',
      createdAt: NOW,
      ...extra,
    }),
  );

/** A deployment with a lake and a moderator, and the moderator's client. */
async function start() {
  const t = harness();
  const body = await lake(t);
  const mod = await person(t, 'mod', 'moderator');
  return { t, body, mod, as: t.withIdentity({ subject: 'mod' }) };
}
type As = Awaited<ReturnType<typeof start>>['as'];

const camera = (waterBodyId: Body | undefined, extra: Partial<Row> = {}): Row => ({
  ...(waterBodyId ? { waterBodyId } : {}),
  name: 'The resort',
  source: STILL,
  sourceKey: 'still:resort',
  pageUrl: PAGE,
  pageKey: 'resort.example/webcam',
  permission: ALLOWED,
  createdAt: NOW - 40 * DAY,
  updatedAt: NOW,
  ...extra,
});
const put = (t: T, row: Row) => t.run((ctx) => ctx.db.insert('lakeCams', row));
const read = (t: T, id: Cam) => t.run((ctx) => ctx.db.get(id)) as Promise<Doc<'lakeCams'>>;
const state = (t: T, id: Cam) => t.run((ctx) => stateOf(ctx, id));
const picture = async (t: T, id: Cam, changedAt = NOW - HOUR) => {
  const fileId = await t.run((ctx) => ctx.storage.store(new Blob(['a picture'])));
  expect(await t.run((ctx) => keepPicture(ctx, id, { fileId, changedAt }))).toBe(true);
  return fileId;
};
const fileIsThere = (t: T, id: Id<'_storage'>) =>
  t.run(async (ctx) => (await ctx.storage.getUrl(id)) !== null);

const audit = (t: T, id: string) =>
  t.run((ctx) =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', 'lakeCam').eq('targetId', id))
      .collect(),
  );
const newest = async (t: T, id: string) => (await audit(t, id)).at(-1) as Doc<'moderationActions'>;
/** Undo the camera's newest change, as History would. */
const undo = async (t: T, as: As, id: string, reason?: string) =>
  as.mutation(api.undo.run, { actionId: (await newest(t, id))._id, reason });
const shows = async (t: T, body: Body) =>
  (await t.query(api.lakeCams.listForBody, { waterBodyId: body })).cams.map((c) => c.shows.as);

type AddArgs = FunctionArgs<typeof api.lakeCamsStaff.add>;
const fresh = (waterBodyId: Body, extra: Partial<AddArgs> = {}): AddArgs => ({
  waterBodyId,
  name: 'The marina',
  source: STILL,
  pageUrl: PAGE,
  permission: ALLOWED,
  ...extra,
});

describe('who may', () => {
  const writes = (cameraId: Cam, body: Body, actionId: Id<'moderationActions'>) => {
    const f = api.lakeCamsStaff;
    return {
      add: (as: As | T) => as.mutation(f.add, fresh(body, { source: OTHER_STILL })),
      edit: (as: As | T) => as.mutation(f.edit, { cameraId, name: 'New' }),
      place: (as: As | T) => as.mutation(f.place, { cameraId, point: PIN }),
      confirmPlacement: (as: As | T) =>
        as.mutation(f.confirmPlacement, { cameraId, saw: { point: PIN } }),
      takeDown: (as: As | T) => as.mutation(f.takeDown, { cameraId, how: 'asked' }),
      undoTakeDown: (as: As | T) => as.mutation(f.undoTakeDown, { actionId }),
      restore: (as: As | T) =>
        as.mutation(f.restore, { cameraId, ownersYes: { note: 'By phone', at: NOW } }),
      hide: (as: As | T) => as.mutation(f.hide, { cameraId, reason: 'gone_for_good' }),
      unhide: (as: As | T) => as.mutation(f.unhide, { cameraId }),
      sayOff: (as: As | T) => as.mutation(f.sayOff, { cameraId }),
      sayOn: (as: As | T) => as.mutation(f.sayOn, { cameraId }),
      remove: (as: As | T) => as.mutation(f.remove, { cameraId }),
    };
  };
  const reads = (cameraId: Cam, waterBodyId: Body) => ({
    list: (as: As | T) => as.query(api.lakeCamsStaff.list, { filter: 'all' }),
    listForBody: (as: As | T) => as.query(api.lakeCamsStaff.listForBody, { waterBodyId }),
    get: (as: As | T) => as.query(api.lakeCamsStaff.get, { cameraId }),
  });

  test('nobody signed out, no member, and no writing for staff who are leaving', async () => {
    const { t, body, mod } = await start();
    await person(t, 'member', 'member');
    await person(t, 'leaver', 'moderator', { deletionRequestedAt: NOW });
    const id = await put(t, camera(body));
    const actionId = await t.run((ctx) => takeCameraDown(ctx, { _id: mod }, id, { how: 'asked' }));
    const before = await read(t, id);
    const w = writes(id, body, actionId);
    const r = reads(id, body);
    for (const call of [...Object.values(w), ...Object.values(r)]) {
      await expect(call(t)).rejects.toThrow(/sign|auth/i);
      await expect(call(t.withIdentity({ subject: 'member' }))).rejects.toThrow(/moderator|role/i);
    }
    const leaver = t.withIdentity({ subject: 'leaver' });
    for (const call of Object.values(w)) await expect(call(leaver)).rejects.toThrow(/deletion/);
    for (const call of Object.values(r)) await expect(call(leaver)).resolves.not.toThrow();
    expect(await read(t, id)).toEqual(before);
    expect(await audit(t, id)).toHaveLength(1);
    // Every function here is in one list or the other.
    expect(Object.keys({ ...w, ...r }).sort()).toEqual(
      Object.keys(await import('./lakeCamsStaff')).sort(),
    );
  });

  test('each write says so for a camera that isn’t here', async () => {
    const { t, body, as, mod } = await start();
    const id = await put(t, camera(body));
    const actionId = await t.run((ctx) => takeCameraDown(ctx, { _id: mod }, id, { how: 'asked' }));
    await t.run((ctx) => ctx.db.delete(id));
    const { add: _, ...rest } = writes(id, body, actionId);
    for (const call of Object.values(rest)) {
      await expect(call(as)).rejects.toThrow('That camera isn’t here any more.');
    }
    expect(await as.query(api.lakeCamsStaff.get, { cameraId: id })).toBeNull();
  });
});

describe('add', () => {
  test('places it in the adder’s name, and records it in the lake’s History', async () => {
    const { t, body, as, mod } = await start();
    const { cameraId } = await as.mutation(
      api.lakeCamsStaff.add,
      fresh(body, {
        name: ' The marina ',
        placement: { point: PIN, bearingDeg: 370, widthDeg: 50 },
      }),
    );
    const placed = { from: 'person', byUserId: mod, at: JUST_NOW };
    expect(await read(t, cameraId)).toMatchObject({
      name: 'The marina',
      waterBodyId: body,
      addedByUserId: mod,
      pin: { point: PIN, placed },
      direction: { bearingDeg: 10, placed },
      width: { widthDeg: 50, placed },
      sourceKey: expect.any(String),
      createdAt: JUST_NOW,
    });
    const row = await newest(t, cameraId);
    expect(row).toMatchObject({
      actorId: mod,
      action: 'add_lake_cam',
      reason: 'Added The marina',
      metadata: { cameraName: 'The marina', waterBodyId: body },
    });
    const links = await t.run((ctx) =>
      ctx.db
        .query('auditBodyLinks')
        .withIndex('by_action', (q) => q.eq('actionId', row._id))
        .collect(),
    );
    expect(links.map((l) => l.waterBodyId)).toEqual([body]);
  });

  test('its undo removes it, and remembers that it went', async () => {
    const { t, body, as } = await start();
    const { cameraId } = await as.mutation(api.lakeCamsStaff.add, fresh(body));
    await undo(t, as, cameraId);
    expect(await read(t, cameraId)).toBeNull();
    expect(await newest(t, cameraId)).toMatchObject({ action: 'remove_lake_cam' });
    expect(await t.run((ctx) => ctx.db.query('lakeCamsGone').collect())).toMatchObject([
      { cameraName: 'The marina' },
    ]);
  });

  test('a lake that merged into another is the other', async () => {
    const { t, body, as } = await start();
    const gone = await lake(t, 'Old Morey');
    await t.run((ctx) => patchBody(ctx, gone, { dedupStatus: 'merged', mergedIntoId: body }));
    const { cameraId } = await as.mutation(api.lakeCamsStaff.add, fresh(gone));
    expect((await read(t, cameraId)).waterBodyId).toBe(body);
  });

  test.each<[string, (body: Body) => Partial<AddArgs>, RegExp]>([
    ['no lake', () => ({ waterBodyId: undefined }), /Pick the lake/],
    ['no name', () => ({ name: '  ' }), /needs a name/],
    ['a bad address', () => ({ source: { ...STILL, url: 'nope' } as never }), /address/],
    [
      'a spot off the map',
      () => ({ placement: { point: { lat: 95, lng: 0 } } }),
      /isn’t on the map/,
    ],
    ['nothing to open', () => ({ source: LINK, pageUrl: undefined }), /Skaters would see nothing/],
    ['too often', () => ({ checkEveryMs: MIN_CHECK_EVERY_MS - 1 }), /every 5 minutes at most/],
    ['too rarely', () => ({ checkEveryMs: MAX_CHECK_EVERY_MS + 1 }), /once a day at least/],
    ['a pace of nothing', () => ({ expectedEveryMs: 0 }), /more than nothing/],
    ['a look still to come', () => ({ permission: { ...ALLOWED, lookedAt: NOW + DAY } }), /future/],
  ])('refuses %s', async (_, extra, why) => {
    const { body, as } = await start();
    await expect(as.mutation(api.lakeCamsStaff.add, fresh(body, extra(body)))).rejects.toThrow(why);
  });

  test('refuses a lake off the map, a full lake, and a camera past the last', async () => {
    const { t, body, as } = await start();
    const gone = await lake(t, 'Gone');
    await t.run((ctx) => patchBody(ctx, gone, { removedAt: NOW }));
    await expect(as.mutation(api.lakeCamsStaff.add, fresh(gone))).rejects.toThrow(
      'That lake isn’t on the map.',
    );
    for (let i = 0; i < MAX_LAKE_CAMS_PER_BODY; i++) {
      await put(t, camera(body, { sourceKey: `s${i}`, pageKey: `p${i}` }));
    }
    await expect(as.mutation(api.lakeCamsStaff.add, fresh(body))).rejects.toThrow(
      /This lake already has 24/,
    );
  });

  test('refuses one that’s here, by what it shows or by its page and name, and names it', async () => {
    const { body, as } = await start();
    const { cameraId } = await as.mutation(api.lakeCamsStaff.add, fresh(body));
    const again = (extra: Partial<AddArgs>) =>
      as.mutation(api.lakeCamsStaff.add, fresh(body, extra));
    await expect(again({ name: 'Another' })).rejects.toThrow(
      'We already have that camera: The marina.',
    );
    await expect(again({ source: LINK, name: 'the MARINA' })).rejects.toThrow(/already have/);
    // A page can hold several.
    await again({ source: LINK, name: 'The dock' });
    await as.mutation(api.lakeCamsStaff.takeDown, { cameraId, how: 'asked' });
    await expect(again({ name: 'Another' })).rejects.toThrow(/shown as a link/);
    await as.mutation(api.lakeCamsStaff.hide, { cameraId, reason: 'shows_a_home' });
    await expect(again({ name: 'Another' })).rejects.toThrow(/hidden from skaters/);
  });
});

describe('edit', () => {
  test('changes what’s given, clears a null, and records both sides', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body, { notes: 'Old', credit: 'The resort' }));
    const file = await picture(t, id);
    await as.mutation(api.lakeCamsStaff.edit, { cameraId: id, name: 'Dock', notes: null });
    const after = await read(t, id);
    expect(after).toMatchObject({ name: 'Dock', credit: 'The resort' });
    expect(after.notes).toBeUndefined();
    expect(await newest(t, id)).toMatchObject({
      action: 'edit_lake_cam',
      reason: 'Edited The resort',
      metadata: {
        cameraName: 'Dock',
        prev: { name: 'The resort', notes: 'Old' },
        next: { name: 'Dock', notes: null },
      },
    });
    expect(await fileIsThere(t, file)).toBe(true);
    await undo(t, as, id);
    expect(await read(t, id)).toMatchObject({ name: 'The resort', notes: 'Old' });
  });

  test('an edit that changes nothing leaves no row', async () => {
    const { t, body, as } = await start();
    const { cameraId } = await as.mutation(api.lakeCamsStaff.add, fresh(body));
    await as.mutation(api.lakeCamsStaff.edit, { cameraId, name: 'The marina' });
    expect(await audit(t, cameraId)).toHaveLength(1);
  });

  test('a new source starts from nothing: no picture, checks or open trouble, but its last visit', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body, { onSince: NOW - DAY }));
    const file = await picture(t, id);
    await t.run(async (ctx) => {
      await ctx.db.insert('lakeCamChecks', {
        cameraId: id,
        visitedAt: NOW - 60_000,
        failuresInARow: 3,
        recent: [],
        changes: [NOW - DAY],
        usualIntervalMs: HOUR,
        storing: [NOW - 60_000],
      });
      await ctx.db.insert('lakeCamTroubles', {
        cameraId: id,
        trouble: 'stuck',
        startedAt: NOW - DAY,
      });
    });
    await as.mutation(api.lakeCamsStaff.edit, { cameraId: id, source: OTHER_STILL });
    expect(await fileIsThere(t, file)).toBe(false);
    expect((await read(t, id)).onSince).toBeUndefined();
    const got = await as.query(api.lakeCamsStaff.get, { cameraId: id });
    expect(got).toMatchObject({
      visitedAt: NOW - 60_000,
      usualIntervalMs: null,
      openTroubles: 0,
      troubles: [{ trouble: 'stuck', endedAt: JUST_NOW }],
    });
    // Its note of a file being stored stays, so one a cut-off run left is still found.
    const checks = await t.run((ctx) => ctx.db.query('lakeCamChecks').collect());
    expect(checks).toMatchObject([{ storing: [NOW - 60_000], changes: [], recent: [] }]);
    // And its undo starts from nothing again.
    await undo(t, as, id);
    expect((await read(t, id)).source).toEqual(STILL);
  });

  test('moves a camera to another lake, and both lakes’ History say so', async () => {
    const { t, body, as } = await start();
    const other = await lake(t, 'Fairlee');
    const id = await put(t, camera(body));
    await as.mutation(api.lakeCamsStaff.edit, { cameraId: id, waterBodyId: other });
    const row = await newest(t, id);
    const links = await t.run((ctx) =>
      ctx.db
        .query('auditBodyLinks')
        .withIndex('by_action', (q) => q.eq('actionId', row._id))
        .collect(),
    );
    expect(new Set(links.map((l) => l.waterBodyId))).toEqual(new Set([body, other]));
    for (let i = 0; i < MAX_LAKE_CAMS_PER_BODY; i++) {
      await put(t, camera(body, { sourceKey: `s${i}`, pageKey: `p${i}` }));
    }
    // Its old lake has filled up since.
    await expect(undo(t, as, id)).rejects.toThrow(/This lake already has/);
  });

  test('refuses what would leave skaters nothing, or a lake-less camera they can see', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body, { source: LINK, sourceKey: undefined }));
    const edit = (args: Omit<FunctionArgs<typeof api.lakeCamsStaff.edit>, 'cameraId'>) =>
      as.mutation(api.lakeCamsStaff.edit, { cameraId: id, ...args });
    await expect(edit({ pageUrl: null })).rejects.toThrow(/Skaters would see nothing/);
    await expect(edit({ waterBodyId: null })).rejects.toThrow(/needs a lake/);
    await expect(edit({ name: '' })).rejects.toThrow(/needs a name/);
    await as.mutation(api.lakeCamsStaff.hide, { cameraId: id, reason: 'no_lake_in_view' });
    await edit({ waterBodyId: null });
    await expect(as.mutation(api.lakeCamsStaff.unhide, { cameraId: id })).rejects.toThrow(
      /Pick its lake first/,
    );
    await edit({ waterBodyId: body, pageUrl: null });
    await expect(as.mutation(api.lakeCamsStaff.unhide, { cameraId: id })).rejects.toThrow(
      /Skaters would see nothing/,
    );
  });

  test.each([
    ['whose owner said no', { ownerNo: { how: 'asked', at: NOW } }, ' Its owner said no'],
    ['staff hid', { hidden: { reason: 'owner_wants_no_link', at: NOW } }, ' It’s hidden'],
  ] as const)('refuses a picture %s, whatever time is after its address', async (_, row, why) => {
    const { t, body, as } = await start();
    const url = 'https://library.example/cam.jpg';
    const source = (time = '') => ({ kind: 'still', from: 'address', url: url + time }) as const;
    // It was added with a time of its own, too.
    const { cameraId } = await as.mutation(
      api.lakeCamsStaff.add,
      fresh(body, { name: 'Their cam', source: source('?1735700000') }),
    );
    await t.run((ctx) => ctx.db.patch(cameraId, row));
    for (const time of ['', '?1735800000', '?t=1735800000123']) {
      await expect(
        as.mutation(
          api.lakeCamsStaff.add,
          fresh(body, { name: 'New', pageUrl: 'https://elsewhere.example/', source: source(time) }),
        ),
      ).rejects.toThrow(`We already have that camera: Their cam.${why}`);
    }
  });

  test('a link to a picture itself is known by it, whatever time is after its address', async () => {
    const { t, body, as } = await start();
    const at = (time: string) =>
      fresh(body, { source: LINK, pageUrl: `https://library.example/cam.jpg?${time}` });
    const { cameraId } = await as.mutation(api.lakeCamsStaff.add, at('1735700000'));
    expect((await read(t, cameraId)).pageKey).toBe('library.example/cam.jpg');
    await expect(as.mutation(api.lakeCamsStaff.add, at('1735800000'))).rejects.toThrow(
      /already have that camera/,
    );
  });

  test('refuses an edit into a camera we have', async () => {
    const { t, body, as } = await start();
    await as.mutation(api.lakeCamsStaff.add, fresh(body));
    const id = await put(t, camera(body, { source: OTHER_STILL }));
    await expect(
      as.mutation(api.lakeCamsStaff.edit, { cameraId: id, source: STILL }),
    ).rejects.toThrow(/already have that camera/);
  });

  test('one made a link is still known by its picture, till it shows that again', async () => {
    const { t, body, as } = await start();
    await as.mutation(api.lakeCamsStaff.add, fresh(body));
    const [row] = await t.run((ctx) => ctx.db.query('lakeCams').collect());
    const id = row?._id as Cam;
    const key = row?.sourceKey as string;
    expect(key).toEqual(expect.any(String));
    const edit = (args: Omit<FunctionArgs<typeof api.lakeCamsStaff.edit>, 'cameraId'>) =>
      as.mutation(api.lakeCamsStaff.edit, { cameraId: id, ...args });
    await edit({ source: LINK });
    expect(await read(t, id)).toMatchObject({
      source: LINK,
      pictureWas: 'http://raw.example/cam.jpg',
      sourceKey: key,
    });
    await expect(
      as.mutation(api.lakeCamsStaff.add, fresh(body, { name: 'Again', pageUrl: undefined })),
    ).rejects.toThrow('It’s a link, and we don’t ask for its picture.');
    // Another edit leaves it, and its undo takes the picture's address back as its source.
    await edit({ name: 'The old marina' });
    expect((await read(t, id)).sourceKey).toBe(key);
    await undo(t, as, id);
    await edit({ source: STILL });
    const again = await read(t, id);
    expect(again).toMatchObject({ source: STILL, sourceKey: key });
    expect(again.pictureWas).toBeUndefined();
    await undo(t, as, id);
    expect(await read(t, id)).toMatchObject({
      source: LINK,
      pictureWas: 'http://raw.example/cam.jpg',
      sourceKey: key,
    });
    await expect(edit({ pictureWas: 'not an address' })).rejects.toThrow(/isn’t a web address/);
    await edit({ pictureWas: null });
    expect((await read(t, id)).sourceKey).toBeUndefined();
  });

  test('another camera’s picture put on a link by mistake is gone once that’s undone', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body, { source: LINK, sourceKey: undefined }));
    await as.mutation(api.lakeCamsStaff.edit, { cameraId: id, source: STILL });
    await undo(t, as, id);
    const back = await read(t, id);
    expect([back.source, back.pictureWas, back.sourceKey]).toEqual([LINK, undefined, undefined]);
  });

  test('one old picture is never two links’', async () => {
    const { t, body, as } = await start();
    const link = { source: LINK, sourceKey: undefined };
    const a = await put(t, camera(body, link));
    const b = await put(t, camera(body, { ...link, name: 'B', pageUrl: undefined }));
    const pictureWas = 'http://raw.example/img/cam@2x.jpg';
    await as.mutation(api.lakeCamsStaff.edit, { cameraId: a, pictureWas });
    await expect(as.mutation(api.lakeCamsStaff.edit, { cameraId: b, pictureWas })).rejects.toThrow(
      /already have that camera/,
    );
  });
});

describe('place', () => {
  test('puts it where this person says, and clears what a null clears', async () => {
    const { t, body, as, mod } = await start();
    const id = await put(
      t,
      camera(body, {
        pin: { point: { lat: 1, lng: 1 }, placed: guess('low') },
        width: { widthDeg: 60, placed: guess() },
        noDirection: 'It turns',
      }),
    );
    const placed = { from: 'person', byUserId: mod, at: JUST_NOW };
    const to = { cameraId: id, point: PIN, bearingDeg: 90, widthDeg: null };
    await as.mutation(api.lakeCamsStaff.place, to);
    const after = await read(t, id);
    expect(after).toMatchObject({
      pin: { point: PIN, placed },
      direction: { bearingDeg: 90, placed },
    });
    expect(after.width).toBeUndefined();
    expect(after.noDirection).toBeUndefined();
    expect(await newest(t, id)).toMatchObject({
      action: 'place_lake_cam',
      reason: 'Placed The resort',
    });
    // The same again is no change, though the clock has moved.
    vi.setSystemTime(NOW + HOUR);
    await as.mutation(api.lakeCamsStaff.place, { ...to, widthDeg: undefined });
    expect(await audit(t, id)).toHaveLength(1);
    await undo(t, as, id);
    expect(await read(t, id)).toMatchObject({
      pin: { point: { lat: 1, lng: 1 }, placed: guess('low') },
      width: { widthDeg: 60 },
      noDirection: 'It turns',
    });
  });

  test('pins one that couldn’t be, clears a pin, and sets a width', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body, { noPin: 'No idea' }));
    await as.mutation(api.lakeCamsStaff.place, { cameraId: id, point: PIN, widthDeg: 40 });
    expect((await read(t, id)).noPin).toBeUndefined();
    await as.mutation(api.lakeCamsStaff.place, {
      cameraId: id,
      point: null,
      bearingDeg: null,
      widthDeg: 40,
    });
    const after = await read(t, id);
    expect(after.pin).toBeUndefined();
    expect(after.width).toMatchObject({ widthDeg: 40 });
    await expect(
      as.mutation(api.lakeCamsStaff.place, { cameraId: id, point: { lat: 0, lng: 190 } }),
    ).rejects.toThrow('That spot isn’t on the map.');
  });
});

describe('confirming a guess confirms only what the person saw', () => {
  const guessed = (body: Body) =>
    camera(body, {
      pin: { point: PIN, placed: guess('low') },
      direction: { bearingDeg: 90, placed: guess('medium') },
      width: { widthDeg: 60, placed: guess() },
    });
  const SAW = { point: PIN, bearingDeg: 90, widthDeg: 60 };

  test('each guess they saw is theirs, and undoing makes it a guess again', async () => {
    const { t, body, as, mod } = await start();
    const id = await put(t, guessed(body));
    await as.mutation(api.lakeCamsStaff.confirmPlacement, { cameraId: id, saw: SAW });
    const placed = { from: 'person', byUserId: mod, at: JUST_NOW };
    expect(await read(t, id)).toMatchObject({
      pin: { point: PIN, placed },
      direction: { bearingDeg: 90, placed },
      width: { widthDeg: 60, placed },
    });
    expect(await newest(t, id)).toMatchObject({
      action: 'confirm_lake_cam',
      reason: 'Confirmed where The resort stands',
    });
    // Pressed twice, it's recorded once.
    await as.mutation(api.lakeCamsStaff.confirmPlacement, { cameraId: id, saw: SAW });
    expect(await audit(t, id)).toHaveLength(1);
    await undo(t, as, id);
    expect((await read(t, id)).pin?.placed).toEqual(guess('low'));
  });

  test.each([
    { ...SAW, point: { lat: 44.5001, lng: -73 } },
    { ...SAW, bearingDeg: 91 },
    { ...SAW, widthDeg: 61 },
  ])('refuses all of it when one part has changed: %o', async (saw) => {
    const { t, body, as } = await start();
    const id = await put(t, guessed(body));
    const before = await read(t, id);
    await expect(
      as.mutation(api.lakeCamsStaff.confirmPlacement, { cameraId: id, saw }),
    ).rejects.toThrow(/Somebody moved this camera while you were looking/);
    expect(await read(t, id)).toEqual(before);
  });

  test('refuses a part that has gone, and nothing at all', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body));
    const confirm = (saw: Partial<typeof SAW>) =>
      as.mutation(api.lakeCamsStaff.confirmPlacement, { cameraId: id, saw });
    await expect(confirm({ bearingDeg: 90 })).rejects.toThrow(/Somebody moved/);
    await expect(confirm({})).rejects.toThrow('There’s nothing here to confirm.');
  });

  test('a guess they weren’t shown stays a guess, and a published part isn’t taken over', async () => {
    const { t, body, as } = await start();
    const published = { from: 'published' as const };
    const id = await put(t, {
      ...guessed(body),
      direction: { bearingDeg: 90, placed: published },
    });
    await as.mutation(api.lakeCamsStaff.confirmPlacement, {
      cameraId: id,
      saw: { point: PIN, bearingDeg: 90 },
    });
    const after = await read(t, id);
    expect(after.pin?.placed.from).toBe('person');
    expect(after.direction?.placed).toEqual(published);
    expect(after.width?.placed.from).toBe('guess');
  });
});

describe('a takedown sets the “no” and deletes our picture together', () => {
  test('the file is gone, only the link shows, and the row says who and how', async () => {
    const { t, body, as, mod } = await start();
    const id = await put(t, camera(body, { onSince: NOW - DAY, saidOff: { at: 5 } }));
    const file = await picture(t, id);
    expect(await shows(t, body)).toEqual(['picture']);
    const { actionId } = await as.mutation(api.lakeCamsStaff.takeDown, {
      cameraId: id,
      how: 'asked',
      note: ' By phone ',
    });
    expect(await fileIsThere(t, file)).toBe(false);
    expect(await state(t, id)).not.toHaveProperty('pictureFileId');
    expect(await shows(t, body)).toEqual(['link']);
    const after = await read(t, id);
    expect(after.ownerNo).toEqual({
      how: 'asked',
      at: JUST_NOW,
      recordedByUserId: mod,
      note: 'By phone',
    });
    expect(after.onSince).toBeUndefined();
    expect(await newest(t, id)).toMatchObject({
      _id: actionId,
      action: 'take_down_lake_cam',
      reason: 'The owner asked: By phone',
    });
    await expect(
      as.mutation(api.lakeCamsStaff.takeDown, { cameraId: id, how: 'terms' }),
    ).rejects.toThrow('That one is already down. Only the link shows.');
  });

  test('either both happen or neither', async () => {
    const { t, body, mod } = await start();
    const id = await put(t, camera(body));
    const file = await picture(t, id);
    await expect(
      t.run(async (ctx) => {
        await takeCameraDown(ctx, { _id: mod }, id, { how: 'terms' });
        throw new Error('the transaction fails');
      }),
    ).rejects.toThrow('the transaction fails');
    expect((await read(t, id)).ownerNo).toBeUndefined();
    expect(await fileIsThere(t, file)).toBe(true);
  });

  test('a YouTube camera’s video goes, and its open trouble leaves no history', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body, { source: YOUTUBE }));
    await t.run(async (ctx) => {
      await ctx.db.insert('lakeCamStates', {
        cameraId: id,
        video: { videoId: 'jB4Iwn2GJS4', title: 'Live', fetchedAt: NOW },
        confirmedAt: NOW - HOUR,
      });
      await ctx.db.insert('lakeCamTroubles', { cameraId: id, trouble: 'dark', startedAt: NOW });
    });
    await as.mutation(api.lakeCamsStaff.takeDown, { cameraId: id, how: 'terms' });
    expect(await state(t, id)).toMatchObject({ lastSeenAt: NOW - HOUR });
    expect(await state(t, id)).not.toHaveProperty('video');
    expect(await t.run((ctx) => ctx.db.query('lakeCamTroubles').collect())).toEqual([]);
    expect((await newest(t, id)).reason).toBe('The owner’s terms say no');
  });

  test('undone, it may show again with no picture of the old one, and redone, it’s down again', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body));
    const file = await picture(t, id);
    const { actionId } = await as.mutation(api.lakeCamsStaff.takeDown, {
      cameraId: id,
      how: 'asked',
    });
    await as.mutation(api.lakeCamsStaff.undoTakeDown, { actionId });
    expect((await read(t, id)).ownerNo).toBeUndefined();
    expect(await fileIsThere(t, file)).toBe(false);
    expect(await shows(t, body)).toEqual(['off']);
    expect((await newest(t, id)).action).toBe('put_back_lake_cam');
    await expect(undo(t, as, id)).rejects.toThrow(/needs a reason/);
    const second = await picture(t, id);
    await undo(t, as, id, 'It was right the first time');
    expect((await read(t, id)).ownerNo).toMatchObject({ how: 'asked' });
    expect(await fileIsThere(t, second)).toBe(false);
  });

  test('undoTakeDown undoes the newest change and a takedown only', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body));
    const { actionId } = await as.mutation(api.lakeCamsStaff.takeDown, {
      cameraId: id,
      how: 'asked',
    });
    await as.mutation(api.lakeCamsStaff.edit, { cameraId: id, notes: 'Later' });
    await expect(as.mutation(api.lakeCamsStaff.undoTakeDown, { actionId })).rejects.toThrow(
      /Something changed this since/,
    );
    await expect(
      as.mutation(api.lakeCamsStaff.undoTakeDown, { actionId: (await newest(t, id))._id }),
    ).rejects.toThrow('That isn’t a camera’s takedown.');
    expect((await read(t, id)).ownerNo).toBeDefined();
  });
});

describe('nothing but the owner’s yes, or undoing the takedown, brings a picture back', () => {
  const down = async () => {
    const s = await start();
    const id = await put(s.t, camera(s.body));
    await picture(s.t, id);
    await s.as.mutation(api.lakeCamsStaff.takeDown, { cameraId: id, how: 'asked' });
    const stays = async () => {
      expect((await read(s.t, id)).ownerNo).toMatchObject({ how: 'asked' });
      expect(await shows(s.t, s.body)).not.toContain('picture');
      const fileId = await s.t.run((ctx) => ctx.storage.store(new Blob(['x'])));
      expect(await s.t.run((ctx) => keepPicture(ctx, id, { fileId, changedAt: NOW }))).toBe(false);
    };
    return { ...s, id, stays };
  };

  test('an edit can’t', async () => {
    const { t, as, id, stays } = await down();
    const edit = (args: Omit<FunctionArgs<typeof api.lakeCamsStaff.edit>, 'cameraId'>) =>
      as.mutation(api.lakeCamsStaff.edit, { cameraId: id, ...args });
    await expect(edit({ source: OTHER_STILL })).rejects.toThrow(/Its owner said no/);
    await expect(edit({ permission: { basis: 'owner_said_yes', lookedAt: NOW } })).rejects.toThrow(
      /record their yes/,
    );
    await edit({ name: 'Renamed', permission: { basis: 'written_terms', lookedAt: NOW } });
    await stays();
    await undo(t, as, id);
    await stays();
  });

  test('adding it again can’t, under any name, page or words', async () => {
    const { t, body, as, stays } = await down();
    await expect(
      as.mutation(api.lakeCamsStaff.add, fresh(body, { name: 'New name', source: OTHER_STILL })),
    ).rejects.toThrow(/The owner of The resort said no/);
    const yt = await put(
      t,
      camera(body, { name: 'Tube', source: YOUTUBE, pageKey: 'yt', sourceKey: 'yt' }),
    );
    await as.mutation(api.lakeCamsStaff.takeDown, { cameraId: yt, how: 'terms' });
    await expect(
      as.mutation(
        api.lakeCamsStaff.add,
        fresh(body, {
          pageUrl: 'https://elsewhere.example/',
          source: { ...YOUTUBE, matchWords: ['marina', 'harbor'] } as never,
        }),
      ),
    ).rejects.toThrow(/The owner of Tube said no/);
    // As a link it's fine.
    await as.mutation(api.lakeCamsStaff.add, fresh(body, { name: 'The page', source: LINK }));
    await stays();
  });

  test('editing or unhiding another camera into it can’t, and that one can still be renamed', async () => {
    const { t, body, as } = await down();
    const sibling = await put(t, camera(body, { name: 'B', source: OTHER_STILL, sourceKey: 'b' }));
    await as.mutation(api.lakeCamsStaff.edit, { cameraId: sibling, name: 'The dock' });
    const link = await put(t, camera(body, { name: 'C', source: LINK, sourceKey: undefined }));
    await expect(
      as.mutation(api.lakeCamsStaff.edit, {
        cameraId: link,
        source: { ...STILL, url: 'http://raw.example/3' } as never,
      }),
    ).rejects.toThrow(/The owner of The resort said no/);
    const hidden = await put(
      t,
      camera(body, {
        name: 'D',
        sourceKey: 'd',
        hidden: { reason: 'no_lake_in_view', at: NOW },
      }),
    );
    await expect(as.mutation(api.lakeCamsStaff.unhide, { cameraId: hidden })).rejects.toThrow(
      /The owner of The resort said no/,
    );
  });

  test('undoing what was done to another camera there can’t, and two mistakes can both be undone', async () => {
    const { t, body, as } = await start();
    const f = api.lakeCamsStaff;
    const a = await put(t, camera(body, { name: 'A', sourceKey: 'a' }));
    const b = await put(t, camera(body, { name: 'B', sourceKey: 'b' }));
    const c = await put(t, camera(body, { name: 'C', sourceKey: 'c' }));
    await as.mutation(f.hide, { cameraId: b, reason: 'no_lake_in_view' });
    vi.setSystemTime(Date.now() + 60_000);
    await as.mutation(f.takeDown, { cameraId: c, how: 'asked' });
    vi.setSystemTime(Date.now() + 60_000);
    await as.mutation(f.takeDown, { cameraId: a, how: 'asked' });
    for (const id of [b, c]) {
      await expect(undo(t, as, id)).rejects.toThrow(/The owner of A said no/);
    }
    expect((await read(t, b)).hidden).toBeDefined();
    // The newest mistake first: what stood before it stands again.
    await undo(t, as, a);
    await undo(t, as, c);
    await undo(t, as, b);
    for (const id of [a, b, c]) {
      const row = await read(t, id);
      expect([row.ownerNo, row.hidden]).toEqual([undefined, undefined]);
    }
  });

  test('nor beside one the launch data hid for its owner, until they say yes', async () => {
    const { t, body, as } = await start();
    const hidden = { reason: 'owner_wants_no_link' as const, at: NOW - DAY };
    const kept = await put(t, camera(body, { name: 'A', hidden }));
    const another = fresh(body, { source: OTHER_STILL });
    await expect(as.mutation(api.lakeCamsStaff.add, another)).rejects.toThrow(
      /The owner of A said no/,
    );
    await t.run((ctx) =>
      ctx.db.patch(kept, { permission: { basis: 'owner_said_yes', evidence: 'x', lookedAt: NOW } }),
    );
    await as.mutation(api.lakeCamsStaff.add, another);
  });

  test('hiding, unhiding, placing and saying it’s off or on can’t, done or undone', async () => {
    const { t, as, id, stays } = await down();
    const f = api.lakeCamsStaff;
    const steps: [() => Promise<unknown>, string | undefined][] = [
      [() => as.mutation(f.place, { cameraId: id, point: PIN }), undefined],
      [() => as.mutation(f.sayOff, { cameraId: id }), undefined],
      [() => as.mutation(f.hide, { cameraId: id, reason: 'owner_wants_no_link' }), undefined],
    ];
    for (const [step, reason] of steps) {
      await step();
      await stays();
      await undo(t, as, id, reason);
      await stays();
    }
    await as.mutation(f.hide, { cameraId: id, reason: 'gone_for_good' });
    await as.mutation(f.unhide, { cameraId: id });
    await stays();
    await undo(t, as, id, 'Not yet');
    await stays();
  });

  test('removing it can’t clear the way', async () => {
    const { as, id, stays } = await down();
    await expect(as.mutation(api.lakeCamsStaff.remove, { cameraId: id })).rejects.toThrow(
      /Its owner said no, and this is where we remember it/,
    );
    await stays();
  });

  test('their yes can, and undoing the yes takes it down again', async () => {
    const { t, as, id, body } = await down();
    await as.mutation(api.lakeCamsStaff.restore, {
      cameraId: id,
      ownersYes: { note: 'They wrote back', at: NOW },
    });
    expect(await read(t, id)).toMatchObject({
      permission: { basis: 'owner_said_yes', evidence: 'They wrote back', lookedAt: NOW },
    });
    expect((await read(t, id)).ownerNo).toBeUndefined();
    expect(await newest(t, id)).toMatchObject({
      action: 'restore_lake_cam',
      reason: 'The owner said yes: They wrote back',
    });
    const file = await picture(t, id);
    expect(await shows(t, body)).toEqual(['picture']);
    await undo(t, as, id, 'That was another camera');
    expect(await fileIsThere(t, file)).toBe(false);
    expect(await read(t, id)).toMatchObject({ ownerNo: { how: 'asked' }, permission: ALLOWED });
  });

  test.each([
    [{ note: ' ', at: NOW }, /Say how the owner told us yes/],
    [{ note: 'Yes', at: NOW + HOUR }, /can’t be in the future/],
    [{ note: 'Yes', at: 0 }, /can’t be in the future/],
    [{ note: 'Yes', at: NOW - 2 * DAY }, /older than their no/],
    [{ note: 'x'.repeat(501), at: NOW }, /over 500 characters/],
  ])('a yes that isn’t one is refused: %o', async (ownersYes, why) => {
    const { as, id, stays } = await down();
    await expect(
      as.mutation(api.lakeCamsStaff.restore, { cameraId: id, ownersYes }),
    ).rejects.toThrow(why);
    await stays();
  });

  test('a yes to a camera nobody said no to is refused', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body));
    await expect(
      as.mutation(api.lakeCamsStaff.restore, { cameraId: id, ownersYes: { note: 'Yes', at: NOW } }),
    ).rejects.toThrow('Nobody has said no to this camera.');
  });
});

describe('hide and unhide', () => {
  test('hidden, skaters see nothing of it; its undo and unhide bring it back', async () => {
    const { t, body, as, mod } = await start();
    const id = await put(t, camera(body));
    const file = await picture(t, id);
    await as.mutation(api.lakeCamsStaff.hide, {
      cameraId: id,
      reason: 'shows_a_home',
      note: 'Porch',
    });
    expect(await shows(t, body)).toEqual([]);
    expect(await fileIsThere(t, file)).toBe(false);
    expect(await read(t, id)).toMatchObject({
      hidden: { reason: 'shows_a_home', at: JUST_NOW, byUserId: mod, note: 'Porch' },
    });
    expect(await newest(t, id)).toMatchObject({
      action: 'hide_lake_cam',
      reason: 'It shows somebody’s home: Porch',
    });
    await expect(
      as.mutation(api.lakeCamsStaff.hide, { cameraId: id, reason: 'gone_for_good' }),
    ).rejects.toThrow('That one is already hidden.');
    await expect(as.mutation(api.lakeCamsStaff.remove, { cameraId: id })).rejects.toThrow(
      /We keep hidden cameras/,
    );
    await undo(t, as, id);
    expect((await read(t, id)).hidden).toBeUndefined();
    await expect(as.mutation(api.lakeCamsStaff.unhide, { cameraId: id })).rejects.toThrow(
      'That one isn’t hidden.',
    );
    await as.mutation(api.lakeCamsStaff.hide, { cameraId: id, reason: 'gone_for_good' });
    expect((await newest(t, id)).reason).toBe('It’s gone for good');
    await as.mutation(api.lakeCamsStaff.unhide, { cameraId: id });
    expect(await newest(t, id)).toMatchObject({
      action: 'unhide_lake_cam',
      reason: 'Stopped hiding The resort',
    });
    await undo(t, as, id, 'Still gone');
    expect((await read(t, id)).hidden).toMatchObject({ reason: 'gone_for_good' });
  });

  test('an owner who wants no link has said no: unhidden, it’s a link and never its picture', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body));
    await as.mutation(api.lakeCamsStaff.hide, { cameraId: id, reason: 'owner_wants_no_link' });
    expect((await read(t, id)).ownerNo).toMatchObject({ how: 'asked' });
    await as.mutation(api.lakeCamsStaff.unhide, { cameraId: id });
    expect(await shows(t, body)).toEqual(['link']);
  });

  test('a mistaken one is undone whole, and undoing that puts the “no” back with it', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body));
    await as.mutation(api.lakeCamsStaff.hide, { cameraId: id, reason: 'owner_wants_no_link' });
    await undo(t, as, id);
    expect((await read(t, id)).ownerNo).toBeUndefined();
    await undo(t, as, id, 'They do want it gone');
    expect(await read(t, id)).toMatchObject({
      hidden: { reason: 'owner_wants_no_link' },
      ownerNo: { how: 'asked' },
    });
  });

  test('one the launch data hid for its owner comes back as a link, and that “no” stays', async () => {
    const { t, body, as, mod } = await start();
    const hidden = { reason: 'owner_wants_no_link' as const, at: NOW - DAY };
    const plain = await put(t, camera(body, { hidden }));
    const noted = await put(
      t,
      camera(body, {
        name: 'B',
        sourceKey: 'b',
        pageKey: 'b',
        hidden: { ...hidden, byUserId: mod, note: 'Wrote in' },
      }),
    );
    for (const cameraId of [plain, noted]) {
      await as.mutation(api.lakeCamsStaff.unhide, { cameraId });
    }
    expect((await read(t, plain)).ownerNo).toEqual({ how: 'asked', at: NOW - DAY });
    expect((await read(t, noted)).ownerNo).toMatchObject({
      recordedByUserId: mod,
      note: 'Wrote in',
    });
    expect(await shows(t, body)).toEqual(['link', 'link']);
    await undo(t, as, plain, 'Leave it hidden');
    expect(await read(t, plain)).toMatchObject({ hidden, ownerNo: { how: 'asked' } });
  });
});

describe('off and on, for a link', () => {
  test('said off with when it last worked, and on again', async () => {
    const { t, body, as, mod } = await start();
    const id = await put(t, camera(body, { source: LINK, sourceKey: undefined }));
    await as.mutation(api.lakeCamsStaff.sayOff, { cameraId: id, lastSeenAt: NOW - DAY });
    const [cam] = (await t.query(api.lakeCams.listForBody, { waterBodyId: body })).cams;
    expect(cam?.shows).toEqual({ as: 'off', lastSeenAt: NOW - DAY });
    expect(await read(t, id)).toMatchObject({ saidOff: { at: JUST_NOW, byUserId: mod } });
    expect(await newest(t, id)).toMatchObject({
      action: 'say_lake_cam_off',
      reason: 'The resort is off',
    });
    await expect(as.mutation(api.lakeCamsStaff.sayOff, { cameraId: id })).rejects.toThrow(
      'That one is already marked off.',
    );
    await undo(t, as, id);
    expect(await shows(t, body)).toEqual(['link']);
    expect((await state(t, id))?.lastSeenAt).toBeUndefined();

    await as.mutation(api.lakeCamsStaff.sayOff, { cameraId: id });
    await as.mutation(api.lakeCamsStaff.sayOn, { cameraId: id });
    expect(await newest(t, id)).toMatchObject({
      action: 'say_lake_cam_on',
      reason: 'The resort is on again',
    });
    await expect(as.mutation(api.lakeCamsStaff.sayOn, { cameraId: id })).rejects.toThrow(
      'That one isn’t marked off.',
    );
    await undo(t, as, id, 'Still dark');
    expect(await shows(t, body)).toEqual(['off']);
  });

  test('on again is refused where there’s no page to link to: it would vanish', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body, { source: LINK, pageUrl: undefined, saidOff: { at: 5 } }));
    expect(await shows(t, body)).toEqual(['off']);
    await expect(as.mutation(api.lakeCamsStaff.sayOn, { cameraId: id })).rejects.toThrow(
      'no page of it we can link to',
    );
    expect(await shows(t, body)).toEqual(['off']);
  });

  test('also for a picture its site won’t let a machine fetch, which shows as a link', async () => {
    const { t, body, as } = await start();
    const source = { ...STILL, robotsDisallowed: true } as Row['source'];
    const id = await put(t, camera(body, { source }));
    await as.mutation(api.lakeCamsStaff.sayOff, { cameraId: id, lastSeenAt: NOW - DAY });
    expect(await shows(t, body)).toEqual(['off']);
  });

  test('its undo puts back when it was last seen before', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body, { source: LINK }));
    await t.run((ctx) => ctx.db.insert('lakeCamStates', { cameraId: id, lastSeenAt: 5_000 }));
    await as.mutation(api.lakeCamsStaff.sayOff, { cameraId: id, lastSeenAt: NOW - HOUR });
    await undo(t, as, id);
    expect((await state(t, id))?.lastSeenAt).toBe(5_000);
  });

  test('refuses a camera we check ourselves, and a day still to come', async () => {
    const { t, body, as } = await start();
    const still = await put(t, camera(body));
    await expect(as.mutation(api.lakeCamsStaff.sayOff, { cameraId: still })).rejects.toThrow(
      /We check this one ourselves/,
    );
    const link = await put(t, camera(body, { source: LINK }));
    await expect(
      as.mutation(api.lakeCamsStaff.sayOff, { cameraId: link, lastSeenAt: NOW + DAY }),
    ).rejects.toThrow('The day it last worked can’t be in the future.');
  });
});

describe('remove', () => {
  test('deletes it and everything kept with it, stays in the lake’s History, and has no undo', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body));
    const file = await picture(t, id);
    await as.mutation(api.lakeCamsStaff.remove, { cameraId: id });
    expect(await read(t, id)).toBeNull();
    expect(await fileIsThere(t, file)).toBe(false);
    const row = await newest(t, id);
    expect(row).toMatchObject({
      action: 'remove_lake_cam',
      reason: 'Removed The resort',
      metadata: { cameraName: 'The resort', waterBodyId: body },
    });
    await expect(undo(t, as, id)).rejects.toThrow();
  });

  test('a picture storage won’t delete goes with the camera all the same, and is found again', async () => {
    const { t, body, mod } = await start();
    const id = await put(t, camera(body));
    const file = await picture(t, id);
    await t.run((ctx) =>
      removeCamera(
        {
          ...ctx,
          storage: { ...ctx.storage, delete: () => Promise.reject(new Error('down')) },
        } as never,
        { _id: mod },
        id,
      ),
    );
    expect(await read(t, id)).toBeNull();
    expect(await state(t, id)).toMatchObject({ filesOwed: [file] });
    await t.mutation(internal.lakeCamsChecker.eraseGone, {});
    expect(await state(t, id)).toBeNull();
    expect(await fileIsThere(t, file)).toBe(false);
  });

  test('one whose picture is on its way says so, and any other failure says what it is', async () => {
    const { t, body, as, mod } = await start();
    const id = await put(t, camera(body));
    await t.run((ctx) =>
      ctx.db.insert('lakeCamChecks', {
        cameraId: id,
        failuresInARow: 0,
        recent: [],
        changes: [],
        storing: [NOW],
      } as never),
    );
    await expect(as.mutation(api.lakeCamsStaff.remove, { cameraId: id })).rejects.toThrow(
      /being fetched right now/,
    );
    const other = await put(t, camera(body, { source: OTHER_STILL }));
    await expect(
      t.run((ctx) =>
        removeCamera(
          {
            ...ctx,
            db: {
              ...ctx.db,
              get: ctx.db.get.bind(ctx.db),
              query: ctx.db.query.bind(ctx.db),
              insert: (table: string, row: never) =>
                table === 'lakeCamsGone'
                  ? Promise.reject(new Error('no room'))
                  : ctx.db.insert(table as never, row),
              delete: ctx.db.delete.bind(ctx.db),
            },
          } as never,
          { _id: mod },
          other,
        ),
      ),
    ).rejects.toThrow('no room');
  });
});

test('a refusal reaches the toast: a ConvexError whose data is its words', async () => {
  const { t, body, as } = await start();
  const id = await put(t, camera(body));
  const said = await as.mutation(api.lakeCamsStaff.unhide, { cameraId: id }).catch((e) => e);
  expect(said).toBeInstanceOf(ConvexError);
  expect(JSON.stringify(said.data)).toContain('That one isn’t hidden.');
});

describe('an owner’s contact address never lands on a camera’s row', () => {
  const TEXT = 'Ask pat.owner@resort.example first';
  const WHY = /Please leave email addresses out/;

  test.each<Partial<AddArgs>>([
    { name: TEXT },
    { place: TEXT },
    { ownerName: TEXT },
    { credit: TEXT },
    { noLink: TEXT },
    { noPin: TEXT },
    { noDirection: TEXT },
    { toConfirm: TEXT },
    { notes: TEXT },
    { permission: { ...ALLOWED, evidence: TEXT } },
  ])('added or edited: %o', async (typed) => {
    const { t, body, as } = await start();
    await expect(as.mutation(api.lakeCamsStaff.add, fresh(body, typed))).rejects.toThrow(WHY);
    const id = await put(t, camera(body, { source: OTHER_STILL }));
    await expect(
      as.mutation(api.lakeCamsStaff.edit, { cameraId: id, ...typed } as never),
    ).rejects.toThrow(WHY);
  });

  test('or in a takedown’s, a hiding’s or a yes’s note', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body));
    const f = api.lakeCamsStaff;
    await expect(
      as.mutation(f.takeDown, { cameraId: id, how: 'asked', note: TEXT }),
    ).rejects.toThrow(WHY);
    await expect(
      as.mutation(f.hide, { cameraId: id, reason: 'gone_for_good', note: TEXT }),
    ).rejects.toThrow(WHY);
    await as.mutation(f.takeDown, { cameraId: id, how: 'asked' });
    await expect(
      as.mutation(f.restore, { cameraId: id, ownersYes: { note: TEXT, at: NOW } }),
    ).rejects.toThrow(WHY);
  });

  test('a page with an @ in its address is fine', async () => {
    const { body, as } = await start();
    await as.mutation(
      api.lakeCamsStaff.add,
      fresh(body, { pageUrl: 'https://www.youtube.com/@lake.morey/live', notes: 'On @lakemorey' }),
    );
  });
});

describe('the lists', () => {
  const all = (as: As, filter: FunctionArgs<typeof api.lakeCamsStaff.list>['filter'] = 'all') =>
    as.query(api.lakeCamsStaff.list, { filter });
  const names = (list: { cams: { name: string }[] }) => list.cams.map((c) => c.name);
  const row = (name: string, extra: Partial<Row> = {}): Partial<Row> => ({
    name,
    sourceKey: name,
    pageKey: name,
    ...extra,
  });

  test('each filter, its order, and counts of them all', async () => {
    const { t, body, as } = await start();
    const other = await lake(t, 'Aziscohos');
    const live = await put(t, camera(body, row('Live', { source: YOUTUBE })));
    await t.run((ctx) =>
      ctx.db.insert('lakeCamStates', {
        cameraId: live,
        video: { videoId: 'jB4Iwn2GJS4', title: 'x', fetchedAt: NOW },
        confirmedAt: NOW,
      }),
    );
    const freshOne = await put(
      t,
      camera(other, row('Fresh', { pin: { point: PIN, placed: guess('high') } })),
    );
    await picture(t, freshOne);
    const older = await put(
      t,
      camera(body, row('Older', { pin: { point: PIN, placed: guess('low') } })),
    );
    await picture(t, older, NOW - 30 * HOUR);
    const dark = await put(t, camera(body, row('Dark', { pin: { point: PIN, placed: guess() } })));
    await t.run((ctx) =>
      ctx.db.insert('lakeCamTroubles', {
        cameraId: dark,
        trouble: 'dark',
        startedAt: NOW - DARK_FOR_STAFF_MS,
      }),
    );
    await put(t, camera(body, row('Page', { source: LINK })));
    await put(
      t,
      camera(undefined, row('Nowhere', { hidden: { reason: 'no_lake_in_view', at: NOW } })),
    );

    const list = await all(as);
    expect(names(list)).toEqual(['Dark', 'Nowhere', 'Fresh', 'Live', 'Older', 'Page']);
    expect(list.counts).toEqual({ showing: 3, live: 1, fresh: 1, off: 1, notCheckedYet: 3 });
    expect(list.servedAt).toEqual(JUST_NOW);
    expect(list.cams[2]).toMatchObject({
      _id: freshOne,
      waterBodyId: other,
      waterBodyName: 'Aziscohos',
      kind: 'still',
      shows: { as: 'picture', age: 'fresh' },
      notCheckedYet: true,
      needsALook: false,
      stands: { point: PIN, bearingDeg: null, widthDeg: null },
    });
    // Only *Dark* may be checked and has given us nothing: *Page* is never checked, *Nowhere* is hidden.
    expect(names({ cams: list.cams.filter((c) => c.unseen) })).toEqual(['Dark']);
    expect(list.cams[3]).toMatchObject({ name: 'Live', stands: null });
    expect(list.cams[1]).toMatchObject({ waterBodyId: null, waterBodyName: null });
    expect(names(await all(as, 'needs_a_look'))).toEqual(['Dark']);
    expect(names(await all(as, 'staff_only'))).toEqual(['Nowhere']);
    // The shakiest first; one that says nothing of how sure it is comes after “low”.
    const queue = await all(as, 'not_checked_yet');
    expect(names(queue)).toEqual(['Older', 'Dark', 'Fresh']);
    expect(queue.counts).toEqual(list.counts);
  });

  test('a late picture, or a source we can’t check needs a look', async () => {
    const { t, body, as } = await start();
    const late = await put(t, camera(body, row('Late')));
    await t.run((ctx) =>
      ctx.db.insert('lakeCamChecks', {
        cameraId: late,
        failuresInARow: 0,
        recent: [],
        changes: [],
        usualIntervalMs: HOUR,
      }),
    );
    await picture(t, late, NOW - 4 * HOUR);
    await put(
      t,
      camera(
        body,
        row('Wordless', { source: { kind: 'youtube', channelId: CHANNEL_ID, matchWords: [] } }),
      ),
    );
    await put(t, camera(body, row('Fine')));
    const { cams } = await all(as, 'needs_a_look');
    expect(cams.map((c) => c.name)).toEqual(['Late', 'Wordless']);
    expect(cams.find((c) => c.name === 'Late')?.pace).toBe('late');
  });

  test('a week of opens, and a day of YouTube searches', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body));
    await t.run(async (ctx) => {
      for (const [ago, count] of [
        [0, 2],
        [6, 3],
        [7, 100],
      ] as const) {
        await ctx.db.insert('lakeCamOpens', { cameraId: id, day: MIDNIGHT - ago * DAY, count });
      }
      await ctx.db.insert('lakeCamChannels', {
        channelId: CHANNEL_ID,
        searches: [NOW - 2 * DAY, NOW - HOUR, NOW],
        unsettled: 0,
      });
    });
    const list = await all(as);
    expect(list.cams[0]?.opensThisWeek).toBe(5);
    expect(list.youTubeSearchesToday).toBe(2);
  });

  test('a lake’s own list has its hidden ones, and no other lake’s', async () => {
    const { t, body, as } = await start();
    await put(t, camera(body, row('B')));
    await put(t, camera(body, row('A', { hidden: { reason: 'shows_a_home', at: NOW } })));
    await put(t, camera(await lake(t, 'Other'), row('C')));
    const got = await as.query(api.lakeCamsStaff.listForBody, { waterBodyId: body });
    expect(names(got)).toEqual(['A', 'B']);
  });

  test('a flag open on it needs a look, and a settled one doesn’t', async () => {
    // The flags' own target list takes cameras once skaters can flag one, so this schema is unchecked.
    const loose = defineSchema(schema.tables, { schemaValidation: false }) as typeof schema;
    const t = convexTest(loose, modules);
    const body = await lake(t);
    const mod = await person(t, 'mod', 'moderator');
    const id = await put(t, camera(body));
    const flag = (status: string) =>
      t.run((ctx) =>
        ctx.db.insert('contentFlags', {
          targetType: 'lakeCam',
          targetId: id,
          flaggerUserId: mod,
          reason: 'wrong_place',
          status,
          createdAt: NOW,
        } as never),
      );
    await flag('dismissed');
    const as = t.withIdentity({ subject: 'mod' });
    expect((await all(as)).cams[0]).toMatchObject({ openFlags: 0, needsALook: false });
    await flag('open');
    expect((await all(as)).cams[0]).toMatchObject({ openFlags: 1, needsALook: true });
  });

  test('a lake with no map row is named from the library, or not at all', async () => {
    const { t, body, as } = await start();
    await put(t, camera(body));
    await t.run((ctx) => patchBody(ctx, body, { reviewStatus: 'rejected' }));
    expect((await all(as)).cams[0]?.waterBodyName).toBeNull();
    await t.run((ctx) => patchBody(ctx, body, { reviewStatus: 'approved' }));
    await t.run((ctx) => refreshBodyLibrary(ctx, body));
    await t.run((ctx) => patchBody(ctx, body, { reviewStatus: 'rejected' }));
    expect((await all(as)).cams[0]?.waterBodyName).toBe('Lake Morey');
  });

  test('the most cameras there may be fit one read, and it reads nothing each look writes', async () => {
    const { t, as } = await start();
    const bodies: Body[] = [];
    for (let i = 0; i < 25; i++) bodies.push(await lake(t, `Lake ${i}`));
    for (let batch = 0; batch < 5; batch++) {
      await t.run(async (ctx) => {
        for (let i = 0; i < MAX_LAKE_CAMS / 5; i++) {
          const n = batch * 100 + i;
          const cameraId = await ctx.db.insert(
            'lakeCams',
            camera(bodies[n % 25], row(`Cam ${n}`, { pin: { point: PIN, placed: guess('low') } })),
          );
          await ctx.db.insert('lakeCamStates', { cameraId, changedAt: NOW });
          await ctx.db.insert('lakeCamTroubles', { cameraId, trouble: 'stuck', startedAt: NOW });
          for (let d = 0; d < 7; d++) {
            await ctx.db.insert('lakeCamOpens', { cameraId, day: MIDNIGHT - d * DAY, count: 1 });
          }
        }
      });
    }
    const list = await all(as);
    expect(list.cams).toHaveLength(MAX_LAKE_CAMS);
    expect(list.cams.every((c) => c.opensThisWeek === 7 && c.openTroubles === 1)).toBe(true);
    // One more is refused.
    await expect(as.mutation(api.lakeCamsStaff.add, fresh(bodies[0] as Body))).rejects.toThrow(
      /already 500 cameras/,
    );
  });

  test('the list never reads what the checker writes at every look, so a look doesn’t run it again', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body));
    await picture(t, id);
    const tables = new Set<string>();
    const handler = (
      staffList as unknown as {
        _handler: (ctx: QueryCtx, args: { filter: 'all' }) => Promise<StaffCamList>;
      }
    )._handler;
    const got = await as.run((ctx) => {
      const query = (table: never) => {
        tables.add(table);
        return ctx.db.query(table);
      };
      const db = { ...ctx.db, get: ctx.db.get.bind(ctx.db), query };
      return handler({ ...ctx, db } as unknown as QueryCtx, { filter: 'all' });
    });
    expect(got.cams).toHaveLength(1);
    expect(tables).toContain('lakeCamStates');
    expect(tables).not.toContain('lakeCamChecks');
  });
});

describe('one camera', () => {
  const get = (as: As, cameraId: Cam) => as.query(api.lakeCamsStaff.get, { cameraId });
  const LOOK = { at: NOW - 60_000, ok: true };

  test('a picture of no known age is staff’s to see and not a skater’s; one taken down is nobody’s', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body));
    expect((await get(as, id))?.storedPicture).toBeNull();
    const fileId = await t.run((ctx) => ctx.storage.store(new Blob(['a picture'])));
    await t.run((ctx) => keepPicture(ctx, id, { fileId, changedAt: undefined }));
    expect(await get(as, id)).toMatchObject({
      shows: { as: 'off', lastSeenAt: null },
      storedPicture: { url: expect.any(String), ageKnown: false },
    });
    await picture(t, id);
    expect(await get(as, id)).toMatchObject({
      shows: { as: 'picture' },
      storedPicture: { ageKnown: true },
    });
    // Even with its file still in storage, a "no" on the row is enough.
    await t.run((ctx) => ctx.db.patch(id, { ownerNo: { how: 'asked', at: NOW } }));
    expect((await get(as, id))?.storedPicture).toBeNull();
    await t.run((ctx) => ctx.db.patch(id, { ownerNo: undefined }));
    await as.mutation(api.lakeCamsStaff.takeDown, { cameraId: id, how: 'asked' });
    expect((await get(as, id))?.storedPicture).toBeNull();
    // Undone, it has none until the next look.
    await undo(t, as, id);
    expect((await get(as, id))?.storedPicture).toBeNull();
  });

  test('a picture camera: its looks, spells, uptime, and when it may be checked', async () => {
    const { t, body, as, mod } = await start();
    const placed = { from: 'person' as const, byUserId: mod, at: NOW };
    const id = await put(
      t,
      camera(body, { addedByUserId: mod, pin: { point: PIN, placed }, checkEveryMs: HOUR }),
    );
    expect(await get(as, id)).toMatchObject({
      canCheck: true,
      nextAt: null,
      lastSeenAt: null,
      visitedAt: null,
      uptime: 1,
      recent: [],
      people: [{ userId: mod, displayName: 'mod person' }],
    });
    await t.run(async (ctx) => {
      await ctx.db.insert('lakeCamChecks', {
        cameraId: id,
        visitedAt: NOW - 60_000,
        failuresInARow: 0,
        recent: [LOOK],
        changes: [],
        usualIntervalMs: HOUR,
        movedTo: 'https://new.example/cam.jpg',
        certificateEndsAt: NOW + DAY,
      });
      const spells = [
        { startedAt: NOW - 20 * DAY, endedAt: NOW - 5 * DAY, trouble: 'dark' as const },
        { startedAt: NOW - DAY, trouble: 'stuck' as const },
      ];
      for (const spell of spells)
        await ctx.db.insert('lakeCamTroubles', { cameraId: id, ...spell });
    });
    await picture(t, id);
    expect(await get(as, id)).toMatchObject({
      camera: { _id: id },
      uptime: expect.closeTo(0.5, 5),
      recent: [LOOK],
      usualIntervalMs: HOUR,
      lastSeenAt: NOW - HOUR,
      checking: true,
      movedTo: 'https://new.example/cam.jpg',
      certificateEndsAt: NOW + DAY,
      noAnswerAt: null,
      visitedAt: NOW - 60_000,
      nextAt: NOW - 60_000 + HOUR,
      troubles: [
        { trouble: 'stuck', startedAt: NOW - DAY },
        { trouble: 'dark', endedAt: NOW - 5 * DAY },
      ],
    });
  });

  test('a YouTube camera shows no uptime and no history, only when it was last seen live', async () => {
    const { t, body, as } = await start();
    const id = await put(t, camera(body, { source: YOUTUBE }));
    await t.run(async (ctx) => {
      await ctx.db.insert('lakeCamStates', { cameraId: id, confirmedAt: NOW - DAY });
      // Rows nothing should write, were something to.
      await ctx.db.insert('lakeCamChecks', {
        cameraId: id,
        failuresInARow: 0,
        recent: [LOOK],
        changes: [NOW - DAY],
        usualIntervalMs: HOUR,
      });
      await ctx.db.insert('lakeCamTroubles', {
        cameraId: id,
        trouble: 'dark',
        startedAt: NOW - 20 * DAY,
        endedAt: NOW - 5 * DAY,
      });
      await ctx.db.insert('lakeCamTroubles', { cameraId: id, trouble: 'dark', startedAt: NOW - 1 });
    });
    expect(await get(as, id)).toMatchObject({
      uptime: null,
      recent: [],
      usualIntervalMs: null,
      pace: 'unknown',
      lastSeenAt: NOW - DAY,
      troubles: [{ trouble: 'dark', startedAt: NOW - 1 }],
    });
  });

  test('a link, and one taken down, are never checked', async () => {
    const { t, body, as } = await start();
    const link = await put(t, camera(body, { source: LINK }));
    expect(await get(as, link)).toMatchObject({ canCheck: false, nextAt: null, uptime: null });
    const still = await put(t, camera(body));
    await as.mutation(api.lakeCamsStaff.takeDown, { cameraId: still, how: 'asked' });
    expect(await get(as, still)).toMatchObject({ canCheck: false, uptime: null });
  });

  test('a road camera waits for its network’s last visit, whichever camera it was for', async () => {
    const { t, body, as } = await start();
    const road = (id: string): Partial<Row> => ({
      name: id,
      sourceKey: id,
      source: { kind: 'still', from: 'vermont_roads', netId: 'Vermont', id },
    });
    const [a, b] = [await put(t, camera(body, road('1'))), await put(t, camera(body, road('2')))];
    await t.run((ctx) =>
      ctx.db.insert('lakeCamChecks', {
        cameraId: a,
        visitedAt: NOW - 60_000,
        failuresInARow: 0,
        recent: [],
        changes: [],
      }),
    );
    expect((await get(as, b))?.nextAt).toBe(NOW - 60_000 + ROAD_FEED_EVERY_MS);
    // One looked at daily comes along with the rest: it neither waits a day nor makes them.
    const slow = await put(t, camera(body, { ...road('3'), checkEveryMs: DAY }));
    for (const id of [b, slow]) {
      expect((await get(as, id))?.nextAt).toBe(NOW - 60_000 + ROAD_FEED_EVERY_MS);
    }
  });
});
