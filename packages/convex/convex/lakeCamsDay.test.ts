/**
 * **A day back** (B10 §15), through the checker, staff's own writes and what a skater asks: what stays,
 * what every takedown leaves behind (nothing), and that nothing late to be erased is ever served.
 */

import {
  CONVEX_NODE_ACTION_LIMIT_MS,
  cameraSourceKey,
  DAY_HEAVY_BYTES,
  DAY_KEEP_MS,
  LIMITS,
  MAX_DAY_PICTURES,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { cameraFileType } from './lib/lakeCams/files';
import type { Got } from './lib/lakeCams/request';
import { checksOf, dropPicture, keepPicture, stateOf } from './lib/lakeCams/rows';
import { syncMapRowOfBody } from './lib/mapRows';
import { profileFor } from './limits.testing';
import schema from './schema';

const askFor = vi.hoisted(() => vi.fn<(url: string) => Promise<Got>>());
vi.mock('./lib/lakeCams/request', () => ({ askFor }));
vi.mock('@skating/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@skating/core')>();
  const cleanImage = (bytes: Uint8Array) => ({
    ok: true,
    type: 'jpeg',
    bytes,
    width: 640,
    height: 360,
  });
  return { ...real, cleanImage };
});
/** The files storage won't delete now: all of them, or these. */
const storage = vi.hoisted(() => ({ refuses: false as boolean | string[] }));
vi.mock('./lib/storageBlobs', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/storageBlobs')>();
  return {
    ...real,
    deleteStoredBlob: (...[ctx, id]: Parameters<typeof real.deleteStoredBlob>) =>
      storage.refuses === true || (storage.refuses !== false && storage.refuses.includes(id))
        ? Promise.resolve('refused')
        : real.deleteStoredBlob(ctx, id),
  };
});

const modules = import.meta.glob('./**/*.*s');
const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.UTC(2027, 0, 1, 17, 2);
const PIN = { lat: 44.5, lng: -73 };
type Row = Omit<Doc<'lakeCams'>, '_id' | '_creationTime'>;
const SOURCE: Row['source'] = { kind: 'still', from: 'address', url: 'http://raw.example/cam.jpg' };
const ELSEWHERE: Row['source'] = { kind: 'still', from: 'address', url: 'http://raw.example/2' };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const say of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, say).mockImplementation(() => {});
  }
  storage.refuses = false;
  askFor.mockReset().mockResolvedValue({ ok: false, why: 'no_answer' });
});
afterEach(() => {
  vi.useRealTimers();
});

const ring = [
  [-73.1, 44.4],
  [-72.9, 44.4],
  [-72.9, 44.6],
  [-73.1, 44.6],
  [-73.1, 44.4],
];
async function start(extra: Partial<Row> = {}) {
  const t = convexTest(schema, modules);
  const body = await t.run(async (ctx) => {
    const id = await ctx.db.insert('waterBodies', {
      name: 'Lake Morey',
      searchText: 'Lake Morey',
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
  await profileFor(t, 'staff', 'moderator');
  await profileFor(t, 'skater');
  const add = (over: Partial<Row> = {}) =>
    t.run((ctx) =>
      ctx.db.insert('lakeCams', {
        waterBodyId: body,
        name: 'The resort',
        source: SOURCE,
        sourceKey: cameraSourceKey(SOURCE) ?? undefined,
        pageUrl: 'https://resort.example/webcam',
        permission: { basis: 'none_found_against', lookedAt: NOW },
        createdAt: NOW,
        updatedAt: NOW,
        ...over,
      }),
    );
  const id = await add(extra);
  return {
    t,
    body,
    id,
    add,
    staff: t.withIdentity({ subject: 'staff' }),
    skater: t.withIdentity({ subject: 'skater' }),
  };
}
type World = Awaited<ReturnType<typeof start>>;
type T = World['t'];

/** A picture nobody has sent before. */
let sent = 0;
const sends = (size = 6_000): Got => {
  const bytes = new Uint8Array(size);
  new DataView(bytes.buffer).setUint32(0, ++sent);
  return { ok: true, bytes };
};
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const realSetImmediate = setImmediate;
/** One scheduled run, `ms` from now, its made-up clock moved only through what it sleeps. */
async function run(t: T, ms = 0) {
  later(ms);
  let over = false;
  const going = t.action(internal.lakeCamsChecker.checkDue, {}).finally(() => {
    over = true;
  });
  for (let idle = 0; !over; idle++) {
    await new Promise<void>((done) => realSetImmediate(done));
    if (over || idle < 20 || vi.getTimerCount() === 0) continue;
    await vi.advanceTimersToNextTimerAsync();
    idle = 0;
  }
  return going;
}
/** Looks `every` apart, each with a new picture. */
async function looks(t: T, count: number, every = 30 * MIN, size?: number) {
  for (let i = 0; i < count; i++) {
    askFor.mockResolvedValue(sends(size));
    await run(t, every);
  }
}
const day = (t: T) => t.run((ctx) => ctx.db.query('lakeCamDay').collect());
const files = async (t: T) =>
  (await t.run((ctx) => ctx.db.system.query('_storage').collect())).map((f) => f._id);
const cleanup = async (t: T) => {
  await t.mutation(internal.lakeCamsChecker.eraseOldPictures, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
};
const earlier = (w: World, id = w.id) => w.skater.query(api.lakeCams.listEarlier, { cameraId: id });
const open = (w: World, pictureId: Id<'lakeCamDay'>) =>
  w.skater.mutation(api.lakeCams.openEarlier, { pictureId });
/** What a skater may still get of this camera, by any id they were ever given. */
async function served(w: World, ids: Id<'lakeCamDay'>[]) {
  const got = await Promise.all(ids.map((id) => open(w, id)));
  return [...(await earlier(w)), ...got.filter((g) => g !== null)];
}

describe('what a camera keeps', () => {
  test('each picture a newer one replaces, with the time it had, and the owner is asked no more often', async () => {
    const w = await start();
    await looks(w.t, 5);
    // The first has no known time, so it's never an earlier one; the last is the newest.
    const rows = await day(w.t);
    expect(rows.map((r) => r.changedAt)).toEqual([1, 2, 3].map((i) => NOW + i * 30 * MIN));
    expect(rows.every((r) => r.goesAt === r.changedAt + DAY_KEEP_MS)).toBe(true);
    const newest = (await w.t.run((ctx) => stateOf(ctx, w.id)))?.pictureFileId;
    expect((await files(w.t)).sort()).toEqual([...rows.map((r) => r.fileId), newest].sort());
    expect(askFor).toHaveBeenCalledTimes(5);
  });

  test('one each half hour from a camera that changes at every look, and one an hour of heavy ones', async () => {
    const w = await start();
    await looks(w.t, 13, 10 * MIN);
    const gaps = (rows: { changedAt: number }[]) =>
      rows.slice(1).map((r, i) => r.changedAt - (rows[i]?.changedAt ?? 0));
    expect(gaps(await day(w.t))).toEqual([20 * MIN, 30 * MIN, 30 * MIN]);

    const heavy = await start();
    await looks(heavy.t, 8, 30 * MIN, DAY_HEAVY_BYTES + 1);
    expect(gaps(await day(heavy.t)).every((gap) => gap >= HOUR - 30 * MIN)).toBe(true);
    const hours = (await day(heavy.t)).map((r) => Math.floor(r.changedAt / HOUR));
    expect(new Set(hours).size).toBe(hours.length);
  });

  test('a day and no more, however long it runs', async () => {
    const w = await start();
    for (let hour = 0; hour < 30; hour++) {
      await looks(w.t, 2);
      await cleanup(w.t);
      const rows = await day(w.t);
      expect(rows.every((r) => r.goesAt > Date.now())).toBe(true);
      expect(rows.length).toBeLessThanOrEqual(MAX_DAY_PICTURES);
      expect((await files(w.t)).length).toBe(rows.length + 1);
    }
    expect((await day(w.t)).length).toBeGreaterThan(44);
  }, 60_000);

  test('none of one staff set to its newest only, and a source’s clock that goes back adds none', async () => {
    const only = await start({ newestOnly: true });
    await looks(only.t, 4);
    expect(await day(only.t)).toEqual([]);
    expect(await files(only.t)).toHaveLength(1);

    const w = await start();
    await looks(w.t, 2);
    const put = async (changedAt: number) => {
      const fileId = await w.t.run((ctx) => ctx.storage.store(new Blob(['x'])));
      await w.t.run((ctx) => keepPicture(ctx, w.id, { fileId, changedAt }));
    };
    await put(NOW - HOUR);
    expect(await day(w.t)).toEqual([]);
    expect(await files(w.t)).toHaveLength(1);
  });
});

describe('what a skater may get', () => {
  test('the times, then one picture at a time with its own; a signed-out caller neither', async () => {
    const w = await start();
    await looks(w.t, 5);
    const times = await earlier(w);
    expect(times.map((p) => Object.keys(p).sort())).toEqual(
      times.map(() => ['_id', 'changedAt', 'gotAt']),
    );
    const [first] = times;
    const pictureId = first?._id as Id<'lakeCamDay'>;
    expect(await open(w, pictureId)).toEqual({
      url: expect.stringContaining('http'),
      changedAt: first?.changedAt,
    });
    for (const nobody of [w.t, w.t.withIdentity({ subject: 'no profile' })]) {
      expect(await nobody.query(api.lakeCams.listEarlier, { cameraId: w.id })).toEqual([]);
      expect(await nobody.mutation(api.lakeCams.openEarlier, { pictureId })).toBeNull();
    }
  });

  test('after looks that failed, one says when it changed at the earliest and when we got it', async () => {
    const w = await start();
    await looks(w.t, 2);
    const changed = Date.now();
    later(HOUR);
    await looks(w.t, 1);
    const got = Date.now();
    await looks(w.t, 1);
    const list = await w.skater.query(api.lakeCams.listForBody, { waterBodyId: w.body });
    expect(Math.abs((list.cams[0]?.gotAt as number) - Date.now())).toBeLessThan(MIN);
    const last = (await earlier(w)).at(-1);
    expect(Math.abs((last?.changedAt as number) - changed)).toBeLessThan(MIN);
    expect(Math.abs((last?.gotAt as number) - got)).toBeLessThan(MIN);
  });

  test('staff read as many as skaters do: none on a lake that’s off the map', async () => {
    const w = await start();
    await looks(w.t, 4);
    const count = async () => (await w.staff.query(f.get, { cameraId: w.id }))?.earlierPictures;
    expect(await count()).toBe((await earlier(w)).length);
    await w.t.run(async (ctx) => {
      const by = (await ctx.db.query('profiles').first())?._id;
      await ctx.db.patch(w.body, { removedAt: NOW, removedByUserId: by });
      await syncMapRowOfBody(ctx, (await ctx.db.get(w.body)) as Doc<'waterBodies'>);
    });
    expect(await earlier(w)).toEqual([]);
    expect(await count()).toBe(0);
  });

  test('nothing past 24 hours, with the cleanup late or never run', async () => {
    const w = await start();
    await looks(w.t, 4);
    const ids = (await day(w.t)).map((r) => r._id);
    const last = Math.max(...(await day(w.t)).map((r) => r.changedAt));
    vi.setSystemTime(last + DAY_KEEP_MS - 1);
    expect(await earlier(w)).toHaveLength(1);
    vi.setSystemTime(last + DAY_KEEP_MS);
    expect(await day(w.t)).toHaveLength(ids.length);
    expect(await served(w, ids)).toEqual([]);
    // The newest is under its own rule, and still there.
    const list = await w.skater.query(api.lakeCams.listForBody, { waterBodyId: w.body });
    expect(list.cams[0]?.shows.as).toBe('picture');
    await cleanup(w.t);
    expect(await day(w.t)).toEqual([]);
    expect(await files(w.t)).toHaveLength(1);
  });

  test('however late it’s asked, only what is inside its day', async () => {
    const w = await start();
    await looks(w.t, 4);
    const rows = await day(w.t);
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 2 * HOUR, max: 30 * HOUR }), async (ms) => {
        vi.setSystemTime(NOW + ms);
        const inside = rows.filter((r) => Date.now() - r.changedAt < DAY_KEEP_MS);
        expect((await earlier(w)).map((p) => p._id)).toEqual(inside.map((r) => r._id));
      }),
      { numRuns: 40 },
    );
  });

  test('a limit for each person over all cameras, kept by the clock’s ten minutes and never the moment', async () => {
    const w = await start();
    await looks(w.t, 4);
    const pictureId = (await earlier(w))[0]?._id as Id<'lakeCamDay'>;
    const { max, windowMs } = LIMITS.cameraEarlier;
    vi.setSystemTime(Math.ceil(Date.now() / windowMs) * windowMs + 123_456);
    for (let i = 0; i < max; i++) expect(await open(w, pictureId)).not.toBeNull();
    await expect(open(w, pictureId)).rejects.toThrow(
      // Two minutes into the ten.
      /looked back through a lot.*in about 8 minutes/,
    );
    const limits = await w.t.run((ctx) => ctx.db.query('personLimits').collect());
    expect(limits).toHaveLength(1);
    expect(new Set(limits[0]?.stamps)).toEqual(
      new Set([Math.floor(Date.now() / windowMs) * windowMs]),
    );
    expect(JSON.stringify(limits)).not.toContain(w.id);
    await profileFor(w.t, 'another');
    const another = w.t.withIdentity({ subject: 'another' });
    expect(await another.mutation(api.lakeCams.openEarlier, { pictureId })).not.toBeNull();
    later(windowMs);
    expect(await open(w, pictureId)).not.toBeNull();
  });

  test('a lake’s list and the map’s marks say nothing of it', async () => {
    const w = await start({ pin: { point: PIN, placed: { from: 'published' } } });
    await looks(w.t, 4);
    const ids = (await day(w.t)).flatMap((r) => [r._id, r.fileId]);
    const list = await w.skater.query(api.lakeCams.listForBody, { waterBodyId: w.body });
    const said = JSON.stringify([list, await w.t.query(api.lakeCams.listMarks, {})]);
    for (const id of ids) expect(said).not.toContain(id);
  });

  test('nothing of a camera whose lake is off the map, and its day goes at 24 hours all the same', async () => {
    const w = await start();
    await looks(w.t, 4);
    const ids = (await day(w.t)).map((r) => r._id);
    await w.t.run(async (ctx) => {
      const by = (await ctx.db.query('profiles').first())?._id;
      await ctx.db.patch(w.body, { removedAt: NOW, removedByUserId: by });
      await syncMapRowOfBody(ctx, (await ctx.db.get(w.body)) as Doc<'waterBodies'>);
    });
    expect(await served(w, ids)).toEqual([]);
    later(DAY_KEEP_MS);
    await cleanup(w.t);
    expect(await day(w.t)).toEqual([]);
  });
});

// ─── Taking it down ─────────────────────────────────────────────────────────────────────────────

const f = api.lakeCamsStaff;
/** Every way a camera stops showing what it showed. */
const DOWNS: [string, (w: World) => Promise<unknown>][] = [
  ['its owner asked', (w) => w.staff.mutation(f.takeDown, { cameraId: w.id, how: 'asked' })],
  [
    'its owner’s terms say no',
    (w) => w.staff.mutation(f.takeDown, { cameraId: w.id, how: 'terms' }),
  ],
  ['staff hid it', (w) => w.staff.mutation(f.hide, { cameraId: w.id, reason: 'shows_a_home' })],
  [
    'its owner wants no link',
    (w) => w.staff.mutation(f.hide, { cameraId: w.id, reason: 'owner_wants_no_link' }),
  ],
  ['staff deleted it', (w) => w.staff.mutation(f.remove, { cameraId: w.id })],
  ['its address changed', (w) => w.staff.mutation(f.edit, { cameraId: w.id, source: ELSEWHERE })],
  [
    'its site rules it out for machines',
    (w) =>
      w.staff.mutation(f.edit, {
        cameraId: w.id,
        source: { ...SOURCE, robotsDisallowed: true } as Row['source'],
      }),
  ],
  [
    'it became a link',
    (w) =>
      w.staff.mutation(f.edit, {
        cameraId: w.id,
        permission: { basis: 'link_only', lookedAt: NOW },
      }),
  ],
];
const NEWEST_ONLY: (typeof DOWNS)[number] = [
  'staff set it to its newest only',
  (w) => w.staff.mutation(f.edit, { cameraId: w.id, newestOnly: true }),
];

describe('every way a camera comes down', () => {
  test.each(DOWNS)('%s: no file of it is left, and none is served', async (_, down) => {
    const w = await start();
    const other = await w.add({ source: ELSEWHERE, sourceKey: 'other', name: 'Another' });
    await looks(w.t, 5);
    const all = await day(w.t);
    const ids = all.filter((r) => r.cameraId === w.id).map((r) => r._id);
    expect(ids).toHaveLength(3);
    const theirs = all.filter((r) => r.cameraId === other).map((r) => r.fileId);
    if (down === DOWNS[5]?.[1])
      await w.t.run((ctx) =>
        ctx.db.patch(other, {
          source: { ...ELSEWHERE, url: 'http://raw.example/3' } as never,
          sourceKey: 'third',
        }),
      );
    await down(w);
    const newest = (await w.t.run((ctx) => stateOf(ctx, other)))?.pictureFileId;
    expect((await files(w.t)).sort()).toEqual([...theirs, newest].sort());
    expect((await day(w.t)).every((r) => r.cameraId === other)).toBe(true);
    expect(await served(w, ids)).toEqual([]);
  });

  test.each([...DOWNS, NEWEST_ONLY])(
    '%s while storage won’t delete: none is served, and every file goes at the next try',
    async (_, down) => {
      const w = await start();
      await looks(w.t, 5);
      const ids = (await day(w.t)).map((r) => r._id);
      storage.refuses = true;
      await down(w);
      expect((await files(w.t)).length).toBeGreaterThanOrEqual(3);
      expect(await served(w, ids)).toEqual([]);
      await cleanup(w.t);
      expect(await day(w.t)).toHaveLength(3);
      storage.refuses = false;
      await cleanup(w.t);
      await w.t.mutation(internal.lakeCamsChecker.eraseOldYouTube, {});
      await w.t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await day(w.t)).toEqual([]);
      const kept = down === NEWEST_ONLY[1] ? 1 : 0;
      expect(await files(w.t)).toHaveLength(kept);
    },
  );

  test('a deleted camera’s newest picture, refused once, is tried again in minutes', async () => {
    const w = await start();
    await looks(w.t, 2);
    const newest = (await w.t.run((ctx) => stateOf(ctx, w.id)))?.pictureFileId;
    storage.refuses = [newest as string];
    await w.staff.mutation(f.remove, { cameraId: w.id });
    expect(await files(w.t)).toEqual([newest]);
    storage.refuses = false;
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await files(w.t)).toEqual([]);
  });

  test('a deleted camera’s day that won’t go doesn’t hold up what comes after it', async () => {
    const w = await start();
    const owed = await w.t.run(async (ctx) => {
      const camera = (await ctx.db.get(w.id)) as Doc<'lakeCams'>;
      const { _id, _creationTime, ...row } = camera;
      const gone = [await ctx.db.insert('lakeCams', row), await ctx.db.insert('lakeCams', row)];
      const ids: Id<'_storage'>[] = [];
      for (let i = 0; i < 121; i++) {
        const fileId = await ctx.storage.store(new Blob([String(i)]));
        const cameraId = gone[i < 120 ? 0 : 1] as Id<'lakeCams'>;
        await ctx.db.insert('lakeCamDay', { cameraId, fileId, changedAt: 1, gotAt: 1, goesAt: 0 });
        ids.push(fileId);
      }
      for (const id of gone) await ctx.db.delete(id);
      return ids;
    });
    storage.refuses = owed.slice(0, 120);
    await w.t.mutation(internal.lakeCamsChecker.eraseGone, {});
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await files(w.t)).toEqual(owed.slice(0, 120));
  });

  test('with one file that won’t go: the rest do, and putting the camera back shows none of them', async () => {
    const w = await start();
    await looks(w.t, 5);
    const rows = await day(w.t);
    storage.refuses = [rows[1]?.fileId as string];
    const { actionId } = await w.staff.mutation(f.takeDown, { cameraId: w.id, how: 'asked' });
    expect(await files(w.t)).toEqual([rows[1]?.fileId]);
    await w.staff.mutation(f.undoTakeDown, { actionId });
    expect(
      await served(
        w,
        rows.map((r) => r._id),
      ),
    ).toEqual([]);
    // Its own newest comes back, and the one that's owed isn't taken for a kept one.
    await looks(w.t, 1, 30 * MIN);
    expect(await earlier(w)).toEqual([]);
    storage.refuses = false;
    await cleanup(w.t);
    expect(await files(w.t)).not.toContain(rows[1]?.fileId);
  });

  test.each([...DOWNS, NEWEST_ONLY])(
    '%s while a look at it is under way: its new picture doesn’t bring a day back',
    async (_, down) => {
      const w = await start();
      await looks(w.t, 4);
      askFor.mockImplementationOnce(async () => {
        await down(w);
        return sends();
      });
      await run(w.t, 30 * MIN);
      expect(await day(w.t)).toEqual([]);
      // Only the newest may be there, of one that may still show it.
      expect(await files(w.t)).toHaveLength(down === NEWEST_ONLY[1] ? 1 : 0);
    },
  );

  test('with the cleanup stopped for days, the latest pictures go first, and it says some are left', async () => {
    const w = await start();
    const old = await w.t.run(async (ctx) => {
      const ids: Id<'_storage'>[] = [];
      for (let i = 1; i <= 4 * MAX_DAY_PICTURES; i++) {
        const fileId = await ctx.storage.store(new Blob([String(i)]));
        const changedAt = NOW - DAY_KEEP_MS - i * MIN;
        const goesAt = changedAt + DAY_KEEP_MS;
        await ctx.db.insert('lakeCamDay', {
          cameraId: w.id,
          fileId,
          changedAt,
          gotAt: changedAt,
          goesAt,
        });
        ids.push(fileId);
      }
      return ids;
    });
    await looks(w.t, 4);
    const all = await w.t.run((ctx) => dropPicture(ctx, w.id));
    expect(all).toBe(false);
    const left = await files(w.t);
    expect(left.length).toBeGreaterThan(0);
    expect(left.every((id) => old.includes(id))).toBe(true);
    await cleanup(w.t);
    expect(await files(w.t)).toEqual([]);
  });

  test('a takedown between a picture being stored and written down: neither it nor the day is left', async () => {
    const w = await start();
    await looks(w.t, 4);
    const at = Date.now();
    await w.t.mutation(internal.lakeCamsChecker.aboutToStore, { cameraId: w.id, at });
    const type = cameraFileType('jpeg', w.id, at);
    const fileId = await w.t.run((ctx) => ctx.storage.store(new Blob(['new'], { type })));
    await w.staff.mutation(f.takeDown, { cameraId: w.id, how: 'asked' });
    expect(await files(w.t)).toEqual([fileId]);
    await w.t.mutation(internal.lakeCamsChecker.pictureLooked, {
      cameraId: w.id,
      source: SOURCE,
      at,
      ms: 1,
      storingAt: at,
      got: { ok: true, hash: 'new', bytes: 6_000, width: 1, height: 1, fileId },
    });
    expect(await files(w.t)).toEqual([]);
    expect(await day(w.t)).toEqual([]);
  });

  test('a run cut off after it stored a picture: a takedown leaves only that file, and it’s found', async () => {
    const w = await start();
    await looks(w.t, 4);
    const at = Date.now();
    await w.t.mutation(internal.lakeCamsChecker.aboutToStore, { cameraId: w.id, at });
    const type = cameraFileType('jpeg', w.id, at);
    const orphan = await w.t.run((ctx) => ctx.storage.store(new Blob(['new'], { type })));
    await w.staff.mutation(f.takeDown, { cameraId: w.id, how: 'asked' });
    expect(await files(w.t)).toEqual([orphan]);
    later(CONVEX_NODE_ACTION_LIMIT_MS + MIN);
    await run(w.t);
    expect(await files(w.t)).toEqual([]);
  });

  test('newest only leaves the newest, and lifting it starts the day again with nothing', async () => {
    const w = await start();
    await looks(w.t, 5);
    const newest = (await w.t.run((ctx) => stateOf(ctx, w.id)))?.pictureFileId;
    await NEWEST_ONLY[1](w);
    expect(await files(w.t)).toEqual([newest]);
    expect((await w.staff.query(f.get, { cameraId: w.id }))?.earlierPictures).toBe(0);
    // Any other edit of it, too: nothing got in meanwhile.
    await looks(w.t, 2);
    expect(await files(w.t)).toHaveLength(1);
    await w.staff.mutation(f.edit, { cameraId: w.id, newestOnly: null });
    expect(await earlier(w)).toEqual([]);
    await looks(w.t, 2);
    expect(await earlier(w)).toHaveLength(2);
    expect((await w.staff.query(f.get, { cameraId: w.id }))?.earlierPictures).toBe(2);
  });

  test('an edit of anything else leaves the day alone', async () => {
    const w = await start();
    await looks(w.t, 5);
    await w.staff.mutation(f.edit, { cameraId: w.id, name: 'The old resort', notes: 'Nice' });
    expect(await earlier(w)).toHaveLength(3);
  });
});

test.each<[string, Partial<Row>]>([
  ['whose owner said no', { ownerNo: { how: 'asked', at: NOW } }],
  ['that is hidden', { hidden: { reason: 'shows_a_home', at: NOW } }],
  ['that is its newest only', { newestOnly: true }],
  ['on no lake', { waterBodyId: undefined }],
  ['that isn’t a picture any more', { source: { kind: 'link' } }],
])('a camera %s serves no earlier picture, even were one left', async (_, patch) => {
  const w = await start();
  await looks(w.t, 4);
  const ids = (await day(w.t)).map((r) => r._id);
  expect(await served(w, ids)).toHaveLength(4);
  await w.t.run((ctx) => ctx.db.patch(w.id, patch));
  expect(await served(w, ids)).toEqual([]);
});

describe('the cleanup', () => {
  test('a file a cut-off run left is deleted, and the day’s are spared, whatever tag they carry', async () => {
    const w = await start();
    await looks(w.t, 4);
    const before = await files(w.t);
    const at = Date.now();
    const type = cameraFileType('jpeg', w.id, at);
    const store = (text: string) => w.t.run((ctx) => ctx.storage.store(new Blob([text], { type })));
    const orphan = await store('left behind');
    // One that reached the day, though the note of its being stored was never cleared.
    const held = await store('in the day');
    await w.t.run(async (ctx) => {
      const checks = (await checksOf(ctx, w.id)) as Doc<'lakeCamChecks'>;
      await ctx.db.patch(checks._id, { storing: [at] });
      const row = {
        cameraId: w.id,
        fileId: held,
        changedAt: at,
        gotAt: at,
        goesAt: at + DAY_KEEP_MS,
      };
      await ctx.db.insert('lakeCamDay', row);
    });
    askFor.mockResolvedValue({ ok: false, why: 'no_answer' });
    await run(w.t, CONVEX_NODE_ACTION_LIMIT_MS + MIN);
    const after = await files(w.t);
    expect(after).not.toContain(orphan);
    expect(after.sort()).toEqual([...before, held].sort());
  });

  test('goes through more than one pass, past a file that won’t go, and of cameras that are gone', async () => {
    const w = await start();
    const fileIds = await w.t.run(async (ctx) => {
      const gone = await ctx.db.insert('lakeCams', {
        name: 'Gone',
        source: SOURCE,
        createdAt: NOW,
        updatedAt: NOW,
      });
      await ctx.db.delete(gone);
      const ids: Id<'_storage'>[] = [];
      for (let i = 0; i < 430; i++) {
        const fileId = await ctx.storage.store(new Blob([String(i)]));
        const changedAt = NOW - DAY_KEEP_MS - i;
        const cameraId = i % 2 ? gone : w.id;
        await ctx.db.insert('lakeCamDay', {
          cameraId,
          fileId,
          changedAt,
          gotAt: changedAt,
          goesAt: NOW - i,
        });
        ids.push(fileId);
      }
      return ids;
    });
    storage.refuses = [fileIds[429] as string];
    await w.t.mutation(internal.lakeCamsChecker.eraseOldPictures, {});
    later(MIN);
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    // A cursor is refused by any query but its own, which convex-test doesn't check: one `now` for all.
    const passes = await w.t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const times = passes.map((pass) => pass.args[0].from.now);
    expect(times).toEqual([expect.any(Number), times[0]]);
    expect(await files(w.t)).toEqual([fileIds[429]]);
    expect(await day(w.t)).toMatchObject([{ goesAt: 0 }]);
    storage.refuses = false;
    await cleanup(w.t);
    expect(await files(w.t)).toEqual([]);
  });
});
