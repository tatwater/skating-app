/**
 * The camera checker and the picture keeper (B10 §13), over a made-up YouTube and made-up owners'
 * servers: what a skater is shown after each look, and what is left in storage.
 */

import { crc32, deflateSync } from 'node:zlib';
import {
  type CameraSource,
  CONVEX_NODE_ACTION_LIMIT_MS,
  type CronReport,
  cameraShows,
  cameraSourceKey,
  DEFAULT_CHECK_EVERY_MS,
  isBeingChecked,
  MAX_KEPT_CHECKS,
  PICTURE_GONE_MS,
  PICTURE_OLD_MS,
  PICTURE_RUN_MS,
  pictureAge,
  RETRY_LOOK_MS,
  VIDEO_TRUST_MS,
  YOUTUBE_KEEP_MS,
  YOUTUBE_LIST_UNITS_A_DAY,
  YOUTUBE_SEARCHES_A_DAY,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { CheckNowAnswer } from './lakeCamsChecker';
import { cameraFileType } from './lib/lakeCams/files';
import { GONE_TABLES } from './lib/lakeCams/gone';
import { type PictureLook, recordPicture } from './lib/lakeCams/looks';
import type { Got } from './lib/lakeCams/request';
import {
  checksOf,
  deleteCamera,
  dropPicture,
  factsOf,
  stateOf,
  YOUTUBE_PROVIDER,
} from './lib/lakeCams/rows';
import schema from './schema';

const askFor = vi.hoisted(() => vi.fn<(url: string) => Promise<Got>>());
vi.mock('./lib/lakeCams/request', () => ({ askFor }));
/** What the cleaner says of the next pictures, in place of cleaning them. */
const cleaner = vi.hoisted(() => ({ says: undefined as object | undefined }));
vi.mock('@skating/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@skating/core')>();
  return { ...real, cleanImage: (bytes: Uint8Array) => cleaner.says ?? real.cleanImage(bytes) };
});
const storage = vi.hoisted(() => ({ refuses: false }));
vi.mock('./lib/storageBlobs', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/storageBlobs')>();
  return {
    ...real,
    deleteStoredBlob: (...args: Parameters<typeof real.deleteStoredBlob>) =>
      storage.refuses ? Promise.resolve('refused') : real.deleteStoredBlob(...args),
  };
});

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 1, 17);
/** Lets real work go on while the clock is a made-up one. */
const realSetImmediate = setImmediate;
const realMoment = () => new Promise<void>((done) => realSetImmediate(done));
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const EVERY = DEFAULT_CHECK_EVERY_MS;

// ─── The world outside ──────────────────────────────────────────────────────────────────────────

/** A real grayscale PNG of `w`×40 that doesn't compress, so each `seed` is another picture. */
function png(seed: number, { w = 200, note = '' } = {}): Uint8Array {
  const text = (s: string) => new TextEncoder().encode(s);
  const chunk = (type: string, data: Uint8Array) => {
    const body = new Uint8Array([...text(type), ...data]);
    const out = new DataView(new ArrayBuffer(12 + data.length));
    out.setUint32(0, data.length);
    new Uint8Array(out.buffer).set(body, 4);
    out.setUint32(8 + data.length, crc32(body));
    return [...new Uint8Array(out.buffer)];
  };
  const head = new DataView(new ArrayBuffer(13));
  head.setUint32(0, w);
  head.setUint32(4, 40);
  head.setUint8(8, 8);
  let at = seed * 7919 + 1;
  const rows = Uint8Array.from({ length: (w + 1) * 40 }, (_, i) => {
    at = (at * 1_103_515_245 + 12_345) % 2_147_483_648;
    return i % (w + 1) === 0 ? 0 : at >> 16;
  });
  return Uint8Array.from([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ...chunk('IHDR', new Uint8Array(head.buffer)),
    ...(note === '' ? [] : chunk('tEXt', text(`Comment\0${note}`))),
    ...chunk('IDAT', deflateSync(rows)),
    ...chunk('IEND', new Uint8Array()),
  ]);
}
const sends = (bytes: Uint8Array, extra: object = {}): Got => ({ ok: true, bytes, ...extra });

const CHANNEL = `UC${'a'.repeat(22)}`;
const OTHER_CHANNEL = `UC${'b'.repeat(22)}`;
const ID = 'jB4Iwn2GJS4';
const ID2 = 'kC5Jxo3HKT5';
interface Stream {
  title: string;
  channelId?: string;
  ended?: boolean;
  embeddable?: boolean;
  kids?: boolean;
}
/** YouTube as it stands: what `videos.list` knows, and what a search finds. */
let videos: Map<string, Stream>;
let youTubeSays: number;
/** Whether a channel's list of its videos has its streams in it. */
let listSays: 'all' | 'nothing';
/** Live streams a search leaves out, as YouTube's did. */
let searchMisses: Set<string>;
/** One page of 50, with a token for the next when there is one. */
const paged = (url: URL, ids: string[], item: (id: string) => object) => {
  const from = Number(url.searchParams.get('pageToken') ?? 0);
  return Response.json({
    items: ids.slice(from, from + 50).map(item),
    ...(from + 50 < ids.length ? { nextPageToken: String(from + 50) } : {}),
  });
};
let youTube: ReturnType<typeof vi.fn>;
const calls = (what: 'search' | 'videos' | 'playlistItems') =>
  youTube.mock.calls.filter(([url]) => String(url).includes(`/v3/${what}?`)).length;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv('YOUTUBE_API_KEY', 'not-a-real-key');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  storage.refuses = false;
  cleaner.says = undefined;
  askFor.mockReset().mockResolvedValue({ ok: false, why: 'no_answer' });
  videos = new Map();
  youTubeSays = 200;
  listSays = 'all';
  searchMisses = new Set();
  youTube = vi.fn(async (address: string) => {
    const url = new URL(address);
    if (youTubeSays !== 200) return new Response('no', { status: youTubeSays });
    if (url.pathname.endsWith('/search')) {
      const live = [...videos].filter(
        ([, v]) => !v.ended && (v.channelId ?? CHANNEL) === url.searchParams.get('channelId'),
      );
      const ids = live.map(([videoId]) => videoId).filter((id) => !searchMisses.has(id));
      return paged(url, ids, (videoId) => ({ id: { videoId } }));
    }
    if (url.pathname.endsWith('/playlistItems')) {
      const channelId = `UC${url.searchParams.get('playlistId')?.slice(2)}`;
      const ids = [...videos]
        .filter(([, v]) => (v.channelId ?? CHANNEL) === channelId && listSays === 'all')
        .map(([videoId]) => videoId);
      return paged(url, ids, (videoId) => ({ contentDetails: { videoId } }));
    }
    const items = (url.searchParams.get('id') ?? '').split(',').flatMap((id) => {
      const v = videos.get(id);
      if (v === undefined) return [];
      return [
        {
          id,
          snippet: {
            title: v.title,
            channelId: v.channelId ?? CHANNEL,
            channelTitle: 'The Echo',
            liveBroadcastContent: v.ended ? 'none' : 'live',
          },
          status: { embeddable: v.embeddable ?? true, madeForKids: v.kids ?? false },
        },
      ];
    });
    return Response.json({ items });
  });
  vi.stubGlobal('fetch', youTube);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

// ─── The rows ───────────────────────────────────────────────────────────────────────────────────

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
      createdAt: NOW,
    }),
  );
type Row = Omit<Doc<'lakeCams'>, '_id' | '_creationTime'>;
const still = (host: string): CameraSource => ({
  kind: 'still',
  from: 'address',
  url: `https://${host}.example/cam.jpg`,
});
const youtube = (...matchWords: string[]): CameraSource => ({
  kind: 'youtube',
  channelId: CHANNEL,
  matchWords,
});
async function add(t: T, source: CameraSource, extra: Partial<Row> = {}): Promise<Id<'lakeCams'>> {
  const waterBodyId = extra.waterBodyId ?? (await lake(t));
  return t.run((ctx) =>
    ctx.db.insert('lakeCams', {
      waterBodyId,
      name: 'The resort',
      source,
      sourceKey: cameraSourceKey(source) ?? undefined,
      pageUrl: 'https://resort.example/webcam',
      permission: { basis: 'none_found_against', lookedAt: NOW },
      createdAt: NOW,
      updatedAt: NOW,
      ...extra,
    }),
  );
}
/** What a skater is shown of it right now. */
const shows = (t: T, id: Id<'lakeCams'>) =>
  t.run(async (ctx) => {
    const camera = (await ctx.db.get(id)) as Doc<'lakeCams'>;
    return cameraShows(await factsOf(ctx, camera, Date.now()), Date.now());
  });
const rows = (t: T, id: Id<'lakeCams'>) =>
  t.run(async (ctx) => {
    return {
      camera: await ctx.db.get(id),
      state: await stateOf(ctx, id),
      checks: await checksOf(ctx, id),
      troubles: await ctx.db
        .query('lakeCamTroubles')
        .withIndex('by_camera_started', (q) => q.eq('cameraId', id))
        .collect(),
    };
  });
const files = (t: T) => t.run((ctx) => ctx.db.system.query('_storage').collect());
const channels = (t: T) => t.run((ctx) => ctx.db.query('lakeCamChannels').collect());
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** Lets this finish: the made-up clock stands still but for what it sleeps through. */
async function waited<X>(going: Promise<X>): Promise<X> {
  let over = false;
  const end = () => {
    over = true;
  };
  going.then(end, end);
  for (let idle = 0; !over; idle++) {
    await realMoment();
    if (over || idle < 20 || vi.getTimerCount() === 0) continue;
    await vi.advanceTimersToNextTimerAsync();
    idle = 0;
  }
  return going;
}
/** One scheduled run, `ms` from now. */
async function run(t: T, ms = 0): Promise<CronReport> {
  later(ms);
  const done = await waited(t.action(internal.lakeCamsChecker.checkDue, {}));
  return (done as { cronReport: CronReport }).cronReport;
}
/** A camera whose picture has been seen to change, so a skater has one to look at. */
async function showing(t: T, source = still('resort'), extra: Partial<Row> = {}) {
  const id = await add(t, source, extra);
  askFor.mockResolvedValue(sends(png(1)));
  await run(t);
  askFor.mockResolvedValue(sends(png(2)));
  await run(t, EVERY);
  expect(await shows(t, id)).toMatchObject({ as: 'picture' });
  return id;
}

/** Runs the made-up clock until this is done, whatever it waits for and however slow the machine is. */
async function runOut<X>(going: Promise<X>): Promise<X> {
  let over = false;
  const end = () => {
    over = true;
  };
  going.then(end, end);
  while (!over) {
    await vi.advanceTimersByTimeAsync(1_000);
    await realMoment();
  }
  return going;
}
/**
 * One server's cameras got turns ten seconds apart, and none was asked before its own. Not the time
 * between two requests: the clock here is made up, and runs on while a slow machine works.
 */
const inTurn = async (t: T, cameraIds: Id<'lakeCams'>[], asked: { url: string; at: number }[]) => {
  expect(asked).toHaveLength(cameraIds.length);
  const turns: number[] = [];
  for (const id of cameraIds) {
    const { camera, checks } = await rows(t, id);
    const turn = checks?.visitedAt as number;
    turns.push(turn);
    const url = camera?.source.kind === 'still' && 'url' in camera.source && camera.source.url;
    expect(asked.find((a) => a.url === url)?.at).toBeGreaterThanOrEqual(turn);
  }
  turns.sort((a, b) => a - b);
  for (const [i, turn] of turns.slice(1).entries()) {
    expect(turn - (turns[i] as number)).toBeGreaterThanOrEqual(10_000);
  }
};

// ─── Pictures ───────────────────────────────────────────────────────────────────────────────────

describe('a picture camera', () => {
  test('shows nothing until its picture is seen to change, and dates it from the look before', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    askFor.mockResolvedValue(sends(png(1)));
    expect(await run(t)).toMatchObject({
      worked: true,
      counts: { looked: 1, stored: 1, failed: 0 },
    });
    // Not yet off: a skater is told it's new, never shown the picture.
    expect(await shows(t, id)).toEqual({ as: 'off', lastSeenAt: null, newUntil: NOW + DAY });
    expect((await rows(t, id)).camera?.onSince).toBeUndefined();

    askFor.mockResolvedValue(sends(png(2)));
    await run(t, EVERY);
    expect(await shows(t, id)).toMatchObject({ as: 'picture', changedAt: NOW, age: 'fresh' });
    expect((await rows(t, id)).camera?.onSince).toBe(NOW + EVERY);
    expect(askFor).toHaveBeenLastCalledWith('https://resort.example/cam.jpg', expect.anything());
  });

  test('the same picture is stored once, writes nothing a skater’s page would re-run on, and ages', async () => {
    const t = harness();
    const id = await showing(t);
    const before = await rows(t, id);
    const report = await run(t, EVERY);
    expect(report).toMatchObject({ worked: false, counts: { looked: 1, stored: 0 } });
    const after = await rows(t, id);
    expect(after.state).toEqual(before.state);
    expect(after.camera).toEqual(before.camera);
    expect(after.checks).toMatchObject({ failuresInARow: 0, picture: { seenAt: NOW + 2 * EVERY } });
    expect(await files(t)).toHaveLength(1);
    await run(t, PICTURE_OLD_MS);
    expect(await shows(t, id)).toMatchObject({ as: 'picture', age: 'old' });
  });

  test('a new date written inside the same picture doesn’t make it new', async () => {
    const t = harness();
    const id = await showing(t);
    askFor.mockResolvedValue(sends(png(2, { note: 'January 2, 2027' })));
    await run(t, EVERY);
    expect(await shows(t, id)).toMatchObject({ changedAt: NOW });
    expect(await files(t)).toHaveLength(1);
  });

  test('of its newest only keeps one file: each new picture deletes the last', async () => {
    const t = harness();
    const id = await showing(t, still('resort'), { newestOnly: true });
    const first = (await files(t))[0]?._id;
    askFor.mockResolvedValue(sends(png(3)));
    await run(t, EVERY);
    const left = await files(t);
    expect(left).toHaveLength(1);
    expect(left[0]?._id).not.toBe(first);
    const { state, checks } = await rows(t, id);
    expect(state?.pictureFileId).toBe(left[0]?._id);
    expect(checks?.storing).toBeUndefined();
    expect(left[0]?.contentType).toMatch(/^image\/png; gli-lake-cam=/);
  });

  test('back after a takedown made by mistake, an unchanged picture shows at once, dated as before', async () => {
    const t = harness();
    const id = await showing(t);
    const was = await shows(t, id);
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { ownerNo: { how: 'terms', at: Date.now() }, onSince: undefined });
      await dropPicture(ctx, id);
    });
    expect(await files(t)).toHaveLength(0);
    await t.run((ctx) => ctx.db.patch(id, { ownerNo: undefined }));
    expect(await shows(t, id)).toMatchObject({ as: 'off' });
    await run(t, EVERY);
    expect(await shows(t, id)).toMatchObject({ as: 'picture', changedAt: NOW });
    expect(was).toMatchObject({ changedAt: NOW });
  });

  test('pointed at another address, it isn’t dated by the last one’s changes', async () => {
    const t = harness();
    const id = await showing(t);
    const source = still('elsewhere');
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { source, sourceKey: cameraSourceKey(source) ?? undefined });
      await dropPicture(ctx, id);
    });
    for (let look = 0; look < 2; look++) {
      await run(t, EVERY);
      expect(await shows(t, id)).toMatchObject({ as: 'off' });
    }
    expect((await rows(t, id)).checks?.changes).toEqual([]);
  });

  test('its pace goes onto the picture’s row with the picture that taught it', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    for (let n = 1; n <= 12; n++) {
      askFor.mockResolvedValue(sends(png(n)));
      await run(t, EVERY);
      const { state, checks } = await rows(t, id);
      expect(state?.usualIntervalMs).toBe(checks?.usualIntervalMs);
    }
    expect((await rows(t, id)).state?.usualIntervalMs).toBe(EVERY);
  });

  test('a file that isn’t this look’s own is never kept or deleted', async () => {
    const t = harness();
    const id = await showing(t);
    const at = Date.now();
    const look = (fileId: Id<'_storage'>, storingAt?: number) =>
      t.mutation(internal.lakeCamsChecker.pictureLooked, {
        cameraId: id,
        source: still('resort'),
        at,
        ms: 1,
        storingAt,
        got: { ok: true, hash: 'x', bytes: 9_000, width: 1, height: 1, fileId },
      });
    const photo = await t.run((ctx) =>
      ctx.storage.store(new Blob(['a skater’s photo'], { type: 'image/jpeg' })),
    );
    await expect(look(photo, at)).rejects.toThrow('isn’t this look’s own');
    const earlier = await t.run((ctx) =>
      ctx.storage.store(new Blob(['x'], { type: cameraFileType('png', id, at - 1) })),
    );
    await expect(look(earlier, at)).rejects.toThrow('isn’t this look’s own');
    await expect(look(earlier)).rejects.toThrow('isn’t this look’s own');
    await t.run((ctx) => ctx.storage.delete(earlier));
    await expect(look(earlier, at - 1)).rejects.toThrow('isn’t this look’s own');
    expect((await files(t)).map((f) => f._id)).toContain(photo);
  });

  test('one that freezes goes amber, red and off by itself, and staff see it stuck', async () => {
    const t = harness();
    const id = await showing(t);
    await run(t, 7 * HOUR);
    expect(await shows(t, id)).toMatchObject({ age: 'last' });
    expect((await rows(t, id)).troubles).toMatchObject([{ trouble: 'stuck' }]);
    await run(t, PICTURE_GONE_MS);
    expect(await shows(t, id)).toEqual({ as: 'off', lastSeenAt: NOW });
    expect((await rows(t, id)).camera?.onSince).toBeUndefined();

    askFor.mockResolvedValue(sends(png(9)));
    await run(t, EVERY);
    expect(await shows(t, id)).toMatchObject({ as: 'picture', age: 'fresh' });
    expect((await rows(t, id)).troubles).toMatchObject([{ trouble: 'stuck', endedAt: Date.now() }]);
  });

  test('after days of not looking, a new picture is as old as the last look', async () => {
    const t = harness();
    const id = await showing(t);
    askFor.mockResolvedValue({ ok: false, why: 'timed_out' });
    for (let i = 0; i < 4; i++) await run(t, 12 * HOUR);
    const { checks, troubles } = await rows(t, id);
    expect(checks).toMatchObject({ failuresInARow: 4, picture: { seenAt: NOW + EVERY } });
    expect(checks?.recent.at(-1)).toMatchObject({ ok: false, trouble: 'dark', why: 'timed_out' });
    // Dark since it first failed.
    expect(troubles).toMatchObject([
      { trouble: 'dark', startedAt: NOW + EVERY + 12 * HOUR + RETRY_LOOK_MS },
    ]);
    askFor.mockResolvedValue(sends(png(5)));
    await run(t, EVERY);
    expect(await shows(t, id)).toMatchObject({ changedAt: NOW + EVERY, age: 'old' });
    expect((await rows(t, id)).troubles[0]?.endedAt).toBe(Date.now());
  });

  test.each([
    ['a tiny file', sends(new Uint8Array(900)), 'tiny_file'],
    ['something that isn’t a picture', sends(new Uint8Array(9_000)), 'not_a_picture'],
  ])('%s isn’t put up, and the last picture ages', async (_, got, why) => {
    const t = harness();
    const id = await showing(t);
    askFor.mockResolvedValue(got);
    const report = await run(t, 8 * HOUR);
    expect(report.lines).toMatchObject([
      { kind: 'warn', text: `The resort: no picture (${why.replaceAll('_', ' ')})` },
    ]);
    // An owner's server is the camera's trouble, never the run's.
    expect(report.outcome).toBeUndefined();
    expect(await shows(t, id)).toMatchObject({ changedAt: NOW, age: 'last' });
    expect((await rows(t, id)).checks?.recent.at(-1)).toMatchObject({ ok: false, why });
    expect(await files(t)).toHaveLength(1);
  });

  test('a HEIC isn’t kept: most browsers can’t draw one', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    cleaner.says = { ok: true, type: 'heic', bytes: new Uint8Array(9_000), width: 9, height: 9 };
    askFor.mockResolvedValue(sends(new Uint8Array(9_000)));
    await run(t);
    expect((await rows(t, id)).checks?.recent).toMatchObject([{ ok: false, why: 'not_a_picture' }]);
    expect(await files(t)).toEqual([]);
  });

  test('pointed at a new address, it’s stuck only a day after its first picture there, as a new camera is', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    await run(t);
    // A week of no answer, or of another address, isn't a week of one picture.
    askFor.mockResolvedValue(sends(png(1)));
    await run(t, 7 * DAY);
    expect((await rows(t, id)).troubles).toEqual([]);
    await run(t, 23 * HOUR);
    expect((await rows(t, id)).troubles).toEqual([]);
    await run(t, 2 * HOUR);
    expect((await rows(t, id)).troubles).toMatchObject([{ trouble: 'stuck' }]);
  });

  test('its size, its address and its certificate are staff’s to see', async () => {
    const t = harness();
    const id = await showing(t);
    const certificateEndsAt = NOW + DAY;
    askFor.mockResolvedValue(
      sends(png(3, { w: 210 }), { movedTo: 'https://new.example/', certificateEndsAt }),
    );
    await run(t, EVERY);
    const { checks, troubles } = await rows(t, id);
    expect(checks).toMatchObject({ movedTo: 'https://new.example/', certificateEndsAt });
    expect(troubles.map((s) => s.trouble).sort()).toEqual([
      'address_moved',
      'certificate',
      'size_changed',
    ]);
  });

  test('its checks are kept to a cap, and its pace is learned', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    for (let i = 0; i < MAX_KEPT_CHECKS + 3; i++) {
      askFor.mockResolvedValue(sends(png(i)));
      await run(t, EVERY);
    }
    const { checks } = await rows(t, id);
    expect(checks?.recent).toHaveLength(MAX_KEPT_CHECKS);
    expect(checks?.usualIntervalMs).toBe(EVERY);
  });

  test('USGS’s own time is believed, the first time too', async () => {
    const t = harness();
    const id = await add(t, { kind: 'still', from: 'usgs', cameraId: 'NY_X' });
    const taken = NOW - HOUR;
    askFor.mockImplementation(async (url) =>
      url.includes('cameras?')
        ? sends(
            new TextEncoder().encode(
              JSON.stringify([{ camId: 'NY_X', newestImageDT: new Date(taken).toISOString() }]),
            ),
          )
        : sends(png(1)),
    );
    await run(t);
    expect(await shows(t, id)).toMatchObject({ as: 'picture', changedAt: taken });
  });

  test('a camera pointed at another address starts over: its first picture proves nothing', async () => {
    const t = harness();
    const id = await showing(t);
    await t.run((ctx) => ctx.db.patch(id, { source: still('another') }));
    askFor.mockResolvedValue(sends(png(7)));
    await run(t, EVERY);
    expect(await shows(t, id)).toMatchObject({ as: 'off' });
  });

  test('however the clocks run, no picture is ever dated after the look that found it', async () => {
    const look = fc.record({
      wait: fc.integer({ min: EVERY, max: 4 * DAY }),
      picture: fc.constantFrom(1, 2, 3, null),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(look, { minLength: 1, maxLength: 7 }), async (looks) => {
        vi.setSystemTime(NOW);
        const t = harness();
        const id = await add(t, still('resort'));
        /** What was there at each look that got a picture. */
        const got: { at: number; picture: number }[] = [];
        for (const { wait, picture } of looks) {
          askFor.mockResolvedValue(
            picture === null ? { ok: false, why: 'no_answer' } : sends(png(picture)),
          );
          await run(t, wait);
          if (picture !== null) got.push({ at: Date.now(), picture });
          const now = await shows(t, id);
          const newest = got.at(-1)?.picture;
          // The run of looks, up to now, that found this same picture, and the look before it.
          let first = got.length - 1;
          while (first > 0 && got[first - 1]?.picture === newest) first--;
          const before = got[first - 1];
          const honest = before !== undefined && pictureAge(before.at, Date.now()) !== 'gone';
          expect(now.as).toBe(honest ? 'picture' : 'off');
          if (now.as === 'picture') {
            expect(now.changedAt).toBe(before?.at);
            expect(now.age).toBe(pictureAge(before?.at, Date.now()));
          }
          const earlier = await t.run((ctx) => ctx.db.query('lakeCamDay').collect());
          expect((await files(t)).length).toBe(got.length > 0 ? 1 + earlier.length : 0);
        }
      }),
      { numRuns: 15 },
    );
  }, 60_000);
});

// ─── What we may not do ─────────────────────────────────────────────────────────────────────────

describe('a camera we may not show or may not ask about', () => {
  test.each<[string, CameraSource, Partial<Row>]>([
    ['whose owner said no', still('a'), { ownerNo: { how: 'asked', at: NOW } }],
    [
      'whose robots.txt rules it out',
      { ...still('a'), robotsDisallowed: true } as CameraSource,
      {},
    ],
    ['that staff hid', still('a'), { hidden: { reason: 'shows_a_home', at: NOW } }],
    ['with no permission on record', still('a'), { permission: undefined }],
    ['that is link only', youtube('echo'), { permission: { basis: 'link_only', lookedAt: NOW } }],
    ['that is a link', { kind: 'link' }, {}],
    ['whose stream we have no words for', youtube(), {}],
  ])(
    '%s is never asked for, by the schedule or a fetch already queued',
    async (_, source, extra) => {
      const t = harness();
      const id = await add(t, source, extra);
      await run(t);
      await waited(t.action(internal.lakeCamsFetch.look, { cameraIds: [id] }));
      await t.action(internal.lakeCamsChecker.lookAtStream, { cameraId: id });
      expect(askFor).not.toHaveBeenCalled();
      expect(youTube).not.toHaveBeenCalled();
      expect((await rows(t, id)).checks).toBeNull();
    },
  );

  const takenDown = (t: T, id: Id<'lakeCams'>) =>
    t.run(async (ctx) => {
      await ctx.db.patch(id, { ownerNo: { how: 'asked', at: Date.now() }, onSince: undefined });
      await dropPicture(ctx, id);
    });

  test('a takedown while its picture is being fetched: nothing of it is kept', async () => {
    const t = harness();
    const id = await showing(t);
    askFor.mockImplementation(async () => {
      await takenDown(t, id);
      return sends(png(3));
    });
    await run(t, EVERY);
    expect(await files(t)).toEqual([]);
    expect(await shows(t, id)).toEqual({ as: 'link', url: 'https://resort.example/webcam' });
    const { state, checks, camera } = await rows(t, id);
    expect(state?.pictureFileId).toBeUndefined();
    expect(checks?.storing).toBeUndefined();
    expect(camera?.onSince).toBeUndefined();
    askFor.mockClear();
    await run(t, DAY);
    expect(askFor).not.toHaveBeenCalled();
  });

  test('robots.txt ruled it out while its picture was being fetched: not kept either', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    askFor.mockImplementation(async () => {
      await t.run((ctx) =>
        ctx.db.patch(id, { source: { ...still('resort'), robotsDisallowed: true } as never }),
      );
      return sends(png(3));
    });
    await run(t);
    expect(await files(t)).toEqual([]);
  });

  test('a takedown while YouTube was being asked: its stream isn’t put back', async () => {
    const t = harness();
    const id = await add(t, youtube('echo'));
    videos.set(ID, { title: 'Echo' });
    const real = youTube.getMockImplementation() as (url: string) => Promise<Response>;
    youTube.mockImplementation(async (url: string) => {
      await takenDown(t, id);
      return real(url);
    });
    await run(t);
    expect((await rows(t, id)).state).toBeNull();
  });

  test('one taken down while it waited its turn on the same server is never asked for', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    await add(t, still('marina'), { waterBodyId });
    const second = { ...still('marina'), url: 'https://marina.example/2.jpg' } as CameraSource;
    const id = await add(t, second, { waterBodyId });
    askFor.mockResolvedValue(sends(png(1)));
    const going = t.action(internal.lakeCamsChecker.checkDue, {});
    await vi.waitFor(() => expect(askFor).toHaveBeenCalledTimes(1));
    await takenDown(t, id);
    await runOut(going);
    expect(askFor).toHaveBeenCalledTimes(1);
  });

  test('a camera deleted while its picture was being fetched leaves no file', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    askFor.mockImplementation(async () => {
      await t.run(async (ctx) => {
        for (const row of await ctx.db.query('lakeCamChecks').collect())
          await ctx.db.delete(row._id);
        await ctx.db.delete(id);
      });
      return sends(png(3));
    });
    await run(t);
    expect(await files(t)).toEqual([]);
  });
});

// ─── A run that is cut off ──────────────────────────────────────────────────────────────────────

describe('a run cut off halfway', () => {
  /** A file stored at `at`, as a run stores it, whose row was never written. */
  const leftBehind = (t: T, id: Id<'lakeCams'>) =>
    t.run(async (ctx) => {
      const at = Date.now();
      const checks = (await ctx.db.query('lakeCamChecks').collect()).find((c) => c.cameraId === id);
      await ctx.db.patch((checks as Doc<'lakeCamChecks'>)._id, { storing: [at] });
      const type = cameraFileType('png', id, at);
      return ctx.storage.store(new Blob(['left behind'], { type }));
    });

  test('leaves no file: it’s deleted once that run can’t be alive, and the kept one stays', async () => {
    const t = harness();
    const id = await showing(t);
    const kept = (await rows(t, id)).state?.pictureFileId;
    later(EVERY);
    const orphan = await leftBehind(t, id);
    await run(t, 5 * MIN);
    expect((await files(t)).map((f) => f._id)).toContain(orphan);
    storage.refuses = true;
    await run(t, CONVEX_NODE_ACTION_LIMIT_MS);
    expect((await rows(t, id)).checks?.storing).toHaveLength(1);
    storage.refuses = false;
    await run(t, MIN);
    expect((await files(t)).map((f) => f._id)).toEqual([kept]);
    expect((await rows(t, id)).checks?.storing).toBeUndefined();
  });

  test('among more files than one pass reads, it’s still found', async () => {
    const t = harness();
    const id = await showing(t);
    later(EVERY);
    await t.run(async (ctx) => {
      for (let i = 0; i < 4_001; i++) await ctx.storage.store(new Blob(['x']));
    });
    const orphan = await leftBehind(t, id);
    await run(t, 30 * MIN);
    const { checks } = await rows(t, id);
    expect(checks?.storingRead?.of).toBe(checks?.storing?.[0]);
    expect((await files(t)).map((f) => f._id)).toContain(orphan);
    await run(t, MIN);
    expect((await files(t)).map((f) => f._id)).not.toContain(orphan);
    const after = (await rows(t, id)).checks;
    expect([after?.storing, after?.storingRead]).toEqual([undefined, undefined]);
  });

  test('of a camera taken down since, where no schedule runs: the daily sweep finds it', async () => {
    const t = harness();
    const id = await showing(t);
    later(EVERY);
    await leftBehind(t, id);
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { ownerNo: { how: 'asked', at: Date.now() } });
      await dropPicture(ctx, id);
    });
    await expect(
      t.run((ctx) => deleteCamera(ctx, id, 'x' as Id<'profiles'>, Date.now())),
    ).rejects.toThrow('being fetched right now');
    later(DAY);
    await t.mutation(internal.lakeCamsChecker.eraseOldYouTube, {});
    expect(await files(t)).toEqual([]);
  });

  test('makes no second visit: its turn was taken before it went', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    askFor.mockResolvedValue(sends(png(1)));
    await t.mutation(internal.lakeCamsChecker.claim, { cameraIds: [id], now: Date.now() });
    await run(t, 5 * MIN);
    expect(askFor).not.toHaveBeenCalled();
    await run(t, 5 * MIN);
    expect(askFor).toHaveBeenCalledTimes(1);
  });

  test('a picture storage won’t delete is owed, and tried again at the next look', async () => {
    const t = harness();
    const id = await showing(t, still('resort'), { newestOnly: true });
    storage.refuses = true;
    askFor.mockResolvedValue(sends(png(3)));
    await run(t, EVERY);
    expect((await rows(t, id)).state?.filesOwed).toHaveLength(1);
    await run(t, EVERY);
    expect((await rows(t, id)).state?.filesOwed).toHaveLength(1);
    storage.refuses = false;
    await waited(t.action(internal.lakeCamsFetch.look, { cameraIds: [id] }));
    expect((await rows(t, id)).state?.filesOwed).toBeUndefined();
    expect(await files(t)).toHaveLength(1);
  });

  test('a picture we may not keep that storage won’t delete stays findable', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    askFor.mockImplementation(async () => {
      await t.run((ctx) => ctx.db.patch(id, { ownerNo: { how: 'asked', at: NOW } }));
      storage.refuses = true;
      return sends(png(3));
    });
    const report = await run(t);
    expect(report).toMatchObject({ outcome: 'failed', counts: { stopped: 1 } });
    expect((await rows(t, id)).checks?.storing).toHaveLength(1);
    storage.refuses = false;
    await run(t, CONVEX_NODE_ACTION_LIMIT_MS + MIN);
    expect(await files(t)).toEqual([]);
  });
});

// ─── A whole run ────────────────────────────────────────────────────────────────────────────────

describe('a whole run', () => {
  test('one camera’s failure, even ours, never stops the others', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const ids: Id<'lakeCams'>[] = [];
    for (const host of ['down', 'breaks', 'fine']) {
      ids.push(await add(t, still(host), { waterBodyId, name: host }));
    }
    const stream = await add(t, youtube('echo'), { waterBodyId });
    videos.set(ID, { title: 'Echo' });
    askFor.mockImplementation(async (url) => {
      if (url.includes('down')) return { ok: false, why: 'refused' };
      if (url.includes('breaks')) throw new Error('ours');
      return sends(png(1));
    });
    const report = await run(t);
    expect(report).toMatchObject({
      outcome: 'failed',
      detail: '1 looks stopped partway · 3 cameras looked at',
      counts: { looked: 3, stored: 1, failed: 1, stopped: 1, turnedOn: 1, lists: 1 },
    });
    expect((await rows(t, ids[2] as Id<'lakeCams'>)).checks?.picture).toBeDefined();
    expect(await shows(t, stream)).toMatchObject({ as: 'video', videoId: ID });
  });

  test('a road network is one visit, whichever of its cameras is due', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    for (const id of ['A', 'B']) {
      await add(t, { kind: 'still', from: 'vermont_roads', netId: 'Vermont', id }, { waterBodyId });
    }
    expect((await run(t)).counts).toMatchObject({ looked: 2, failed: 2 });
    expect(askFor).toHaveBeenCalledTimes(1);
  });

  test('one road camera staff look at daily doesn’t hold back its network', async () => {
    const t = harness();
    const road = (id: string) =>
      ({ kind: 'still', from: 'vermont_roads', netId: 'Vermont', id }) as const;
    await add(t, road('A'));
    await run(t);
    const asked = askFor.mock.calls.length;
    await add(t, road('B'), { checkEveryMs: DAY });
    await run(t, 30 * MIN);
    expect(askFor.mock.calls.length).toBeGreaterThan(asked);
  });

  test('a picture from a road network ends its run of noes for a camera that’s offline too', async () => {
    const t = harness();
    const road = (id: string) =>
      ({ kind: 'still', from: 'vermont_roads', netId: 'Vermont', id }) as const;
    const [up, offline] = [await add(t, road('A')), await add(t, road('B'))];
    const elsewhere = await add(t, still('resort'));
    await run(t);
    const noes = async (id: Id<'lakeCams'>) => (await rows(t, id)).checks?.turnedAway;
    const look = (cameraId: Id<'lakeCams'>, id: string, got: PictureLook['got']) =>
      t.run((ctx) =>
        recordPicture(ctx, { cameraId, source: road(id), at: Date.now(), ms: 1, got }),
      );
    const no = { ok: false, why: 'turned_away' } as const;
    await t.run(async (ctx) => {
      for (const id of [up, offline, elsewhere]) {
        const checks = await ctx.db
          .query('lakeCamChecks')
          .filter((q) => q.eq(q.field('cameraId'), id))
          .unique();
        if (checks) await ctx.db.patch(checks._id, { turnedAway: 3 });
      }
    });
    await look(up, 'A', { ok: true, hash: 'x', bytes: 1, width: 1, height: 1 });
    expect([await noes(up), await noes(offline), await noes(elsewhere)]).toEqual([
      undefined,
      undefined,
      3,
    ]);
    // So the next "no", weeks on, is a first one for both.
    for (const [id, name] of [[up, 'A'] as const, [offline, 'B'] as const])
      await look(id, name, no);
    expect([await noes(up), await noes(offline)]).toEqual([1, 1]);
  });

  test('a server promised to many presses is left for later, and the rest get their look', async () => {
    const t = harness();
    const at = (n: number) =>
      ({ ...still('marina'), url: `https://marina.example/${n}.jpg` }) as CameraSource;
    for (let n = 0; n < 5; n++) {
      const id = await add(t, at(n));
      await t.mutation(internal.lakeCamsChecker.claim, { cameraIds: [id], now: Date.now() });
    }
    askFor.mockResolvedValue(sends(png(1)));
    const waiting = await add(t, at(5));
    const other = await add(t, still('resort'));
    await run(t);
    expect(askFor.mock.calls.map(([url]) => url)).toEqual(['https://resort.example/cam.jpg']);
    // Not claimed, so it's still due.
    expect((await rows(t, waiting)).checks).toBeNull();
    expect((await rows(t, other)).checks?.recent).toHaveLength(1);
  });

  test('a run out of time leaves the rest due, and the next one starts with them', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    for (const host of ['a', 'b']) await add(t, still(host), { waterBodyId });
    askFor.mockImplementation(async () => {
      later(PICTURE_RUN_MS);
      return { ok: false, why: 'timed_out' };
    });
    const report = await run(t);
    expect(report.lines?.map((l) => l.text)).toContain(
      'Out of time: 1 visits wait for the next run',
    );
    await run(t, 10 * MIN);
    expect(askFor.mock.calls.map(([url]) => new URL(url).hostname)).toEqual([
      'a.example',
      'b.example',
    ]);
  });

  test('two cameras on one server are asked ten seconds apart', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const cams: Id<'lakeCams'>[] = [];
    for (const n of [1, 2]) {
      const source = { ...still('marina'), url: `https://marina.example/${n}.jpg` };
      cams.push(await add(t, source as CameraSource, { waterBodyId }));
    }
    const asked: { url: string; at: number }[] = [];
    askFor.mockImplementation(async (url: string) => {
      asked.push({ url, at: Date.now() });
      return sends(png(1));
    });
    await runOut(run(t));
    await inTurn(t, cams, asked);
  });

  test('nothing runs on a deployment that isn’t production', async () => {
    const t = harness();
    await add(t, still('resort'));
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    expect(await t.action(internal.lakeCamsChecker.checkDue, {})).toBeNull();
    expect(askFor).not.toHaveBeenCalled();
  });

  test('a step that breaks is reported, and the run goes on', async () => {
    const t = harness();
    await add(t, still('resort'));
    await add(t, youtube('echo'));
    await t.run(async (ctx) => {
      // Two rows for one channel: a claim on it throws.
      for (let i = 0; i < 2; i++) {
        await ctx.db.insert('lakeCamChannels', { channelId: CHANNEL, searches: [], unsettled: 0 });
      }
    });
    const report = await run(t);
    expect(report).toMatchObject({ outcome: 'failed', counts: { looked: 2 } });
    expect(report.detail).toContain('checking streams stopped partway');
  });
});

// ─── YouTube ────────────────────────────────────────────────────────────────────────────────────

describe('a YouTube camera its channel’s list leaves out', () => {
  beforeEach(() => {
    listSays = 'nothing';
  });
  const live = async (t: T, source = youtube('echo')) => {
    const id = await add(t, source);
    videos.set(ID, { title: 'Echo Center', kids: true });
    await run(t);
    expect(await shows(t, id)).toMatchObject({ as: 'video', videoId: ID });
    return id;
  };

  test('is found by one search, then asked about by its id', async () => {
    const t = harness();
    const id = await live(t);
    expect([calls('search'), calls('videos')]).toEqual([1, 1]);
    expect(await channels(t)).toMatchObject([
      { channelId: CHANNEL, unsettled: 0, title: { name: 'The Echo', fetchedAt: NOW } },
    ]);
    const { state, camera } = await rows(t, id);
    expect(state?.video).toEqual({
      videoId: ID,
      title: 'Echo Center',
      madeForKids: true,
      fetchedAt: NOW,
    });
    expect(camera?.onSince).toBe(NOW);
    await run(t, EVERY);
    expect([calls('search'), calls('videos')]).toEqual([1, 2]);
    const units = await t.run((ctx) => ctx.db.query('externalApiCalls').collect());
    // The list, its stream by the search, and its stream by its id.
    expect(units).toMatchObject([{ provider: YOUTUBE_PROVIDER, calls: 3, weightedCalls: 3 }]);
  });

  test('still live is written down hourly, not at every look', async () => {
    const t = harness();
    const id = await live(t);
    const first = (await rows(t, id)).state;
    for (let i = 0; i < 5; i++) await run(t, EVERY);
    expect((await rows(t, id)).state).toEqual(first);
    await run(t, EVERY);
    expect((await rows(t, id)).state).toMatchObject({
      confirmedAt: NOW + HOUR,
      video: { fetchedAt: NOW + HOUR },
    });
  });

  test('that ends and restarts under a new address is found again', async () => {
    const t = harness();
    const id = await live(t);
    later(HOUR);
    videos.set(ID, { title: 'Echo Center', ended: true });
    videos.set(ID2, { title: 'Echo Center' });
    const report = await run(t, EVERY);
    expect(await shows(t, id)).toMatchObject({ as: 'video', videoId: ID2 });
    expect(report.counts).toMatchObject({ searches: 1 });
  });

  test.each([
    ['ends', { title: 'Echo Center', ended: true }],
    ['goes private or is deleted', undefined],
    ['becomes another stream', { title: 'A parking lot' }],
  ])('that %s goes off at once, and keeps when we last saw it', async (_, becomes) => {
    const t = harness();
    const id = await live(t);
    if (becomes === undefined) videos.delete(ID);
    else videos.set(ID, becomes);
    await run(t, EVERY);
    expect(await shows(t, id)).toEqual({ as: 'off', lastSeenAt: NOW });
    const { camera, state, troubles, checks } = await rows(t, id);
    expect(camera?.onSince).toBeUndefined();
    expect(state?.video).toBeUndefined();
    expect(troubles).toMatchObject([{ trouble: 'dark' }]);
    // No history to make a figure of YouTube's data from.
    expect(checks).toMatchObject({ recent: [], changes: [] });

    // It comes back by itself, and its trouble leaves no trace.
    videos.set(ID, { title: 'Echo Center' });
    await run(t, 2 * HOUR);
    expect(await shows(t, id)).toMatchObject({ as: 'video' });
    expect((await rows(t, id)).troubles).toEqual([]);
  });

  test('an answer we didn’t get changes nothing, and is trusted three hours', async () => {
    const t = harness();
    const id = await live(t);
    youTubeSays = 500;
    const report = await run(t, EVERY);
    expect(report).toMatchObject({ outcome: 'failed', causes: [{ cause: 'serverError' }] });
    expect(await shows(t, id)).toMatchObject({ as: 'video' });
    expect(calls('search')).toBe(1);
    await run(t, VIDEO_TRUST_MS);
    expect(await shows(t, id)).toMatchObject({ as: 'off' });
    expect((await rows(t, id)).camera?.onSince).toBeUndefined();
    youTubeSays = 200;
    await run(t, EVERY);
    expect(await shows(t, id)).toMatchObject({ as: 'video' });
  });

  test('with embedding off isn’t shown, is held, and costs no more searches', async () => {
    const t = harness();
    const id = await live(t);
    videos.set(ID, { title: 'Echo Center', embeddable: false });
    await run(t, EVERY);
    expect(await shows(t, id)).toEqual({ as: 'off', lastSeenAt: NOW });
    expect((await rows(t, id)).troubles.map((s) => s.trouble).sort()).toEqual([
      'dark',
      'embedding_off',
    ]);
    await run(t, DAY);
    expect(calls('search')).toBe(1);
    videos.set(ID, { title: 'Echo Center' });
    await run(t, EVERY);
    expect(await shows(t, id)).toMatchObject({ as: 'video' });
  });

  test('two that fit are never picked between: it stays off and staff are told', async () => {
    const t = harness();
    const id = await add(t, youtube('echo'));
    videos.set(ID, { title: 'Echo north' });
    videos.set(ID2, { title: 'Echo south' });
    await run(t);
    expect(await shows(t, id)).toEqual({ as: 'off', lastSeenAt: null });
    expect((await rows(t, id)).troubles.map((s) => s.trouble).sort()).toEqual([
      'dark',
      'unclear_match',
    ]);
    expect(await channels(t)).toMatchObject([{ unsettled: 1 }]);
    // Only the next search can settle it: a look while the channel waits its turn says nothing of it.
    await run(t, EVERY);
    expect(calls('search')).toBe(1);
    expect((await rows(t, id)).troubles).toHaveLength(2);
    videos.delete(ID2);
    await run(t, HOUR);
    expect(await shows(t, id)).toMatchObject({ as: 'video' });
    expect((await rows(t, id)).troubles).toEqual([]);
  });

  test('that restarts just after a search is found within the hour, though another there stays dark', async () => {
    const t = harness();
    const id = await live(t);
    await add(t, youtube('birches'));
    for (const wait of [1, 2, 4, 8]) await run(t, wait * HOUR);
    const before = calls('search');
    videos.set(ID, { title: 'Echo Center', ended: true });
    videos.set(ID2, { title: 'Echo Center' });
    await run(t, 20 * MIN);
    expect([calls('search'), (await shows(t, id)).as]).toEqual([before, 'off']);
    await run(t, 41 * MIN);
    expect([calls('search'), (await shows(t, id)).as]).toEqual([before + 1, 'video']);
  });

  test('a look isn’t over until its search is, and ends whether or not YouTube answers', async () => {
    const t = harness();
    const id = await add(t, youtube('echo'));
    const real = youTube.getMockImplementation() as (url: string) => Promise<Response>;
    const during: unknown[] = [];
    youTube.mockImplementation(async (url: string) => {
      const { checks } = await rows(t, id);
      during.push(isBeingChecked(checks, Date.now()));
      return real(url);
    });
    const look = async () => {
      later(HOUR);
      await t.mutation(internal.lakeCamsChecker.claim, { cameraIds: [id], now: Date.now() });
      await t.action(internal.lakeCamsChecker.lookAtStream, { cameraId: id });
      const { checks } = await rows(t, id);
      expect(isBeingChecked(checks, Date.now())).toBe(false);
      return checks?.noAnswerAt;
    };
    youTubeSays = 500;
    expect(await look()).toBe(Date.now());
    youTubeSays = 200;
    videos.set(ID, { title: 'Echo' });
    expect(await look()).toBeUndefined();
    expect(await shows(t, id)).toMatchObject({ as: 'video' });
    youTubeSays = 500;
    expect(await look()).toBe(Date.now());
    // What it showed still stands.
    expect(await shows(t, id)).toMatchObject({ as: 'video' });
    youTubeSays = 200;
    videos.set(ID, { title: 'Echo', ended: true });
    videos.set(ID2, { title: 'Echo' });
    expect(await look()).toBeUndefined();
    expect(await shows(t, id)).toMatchObject({ videoId: ID2 });
    expect(during.length).toBeGreaterThan(5);
    expect(new Set(during)).toEqual(new Set([true]));
  });

  test('one search serves every camera on its channel, and leaves the live ones alone', async () => {
    const t = harness();
    const first = await live(t);
    const second = await add(t, youtube('birches'));
    videos.set(ID2, { title: 'The Birches' });
    await run(t, 2 * HOUR);
    expect(calls('search')).toBe(2);
    expect(await shows(t, first)).toMatchObject({ videoId: ID });
    expect(await shows(t, second)).toMatchObject({ videoId: ID2 });
    expect(await channels(t)).toMatchObject([{ unsettled: 0 }]);
  });

  test('a dark channel is searched at 0, 1, 3, 7 and 15 hours in its first day', async () => {
    const t = harness();
    await add(t, youtube('echo'));
    const at: number[] = [];
    for (let i = 0; i < 24 * 6; i++) {
      const before = calls('search');
      await run(t, i === 0 ? 0 : EVERY);
      if (calls('search') > before) at.push((Date.now() - NOW) / HOUR);
    }
    expect(at).toEqual([0, 1, 3, 7, 15]);
  });

  test('when the budget runs short, the channel searched least goes first', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    await add(t, youtube('echo'), { waterBodyId });
    await add(t, { ...youtube('other'), channelId: OTHER_CHANNEL } as CameraSource, {
      waterBodyId,
    });
    const old = Array.from({ length: YOUTUBE_SEARCHES_A_DAY - 1 }, (_, i) => NOW - 20 * HOUR + i);
    await t.run((ctx) =>
      ctx.db.insert('lakeCamChannels', { channelId: CHANNEL, searches: old, unsettled: 0 }),
    );
    await run(t);
    const searched = youTube.mock.calls.flatMap(([url]) =>
      String(url).includes('/search?') ? [new URL(String(url)).searchParams.get('channelId')] : [],
    );
    expect(searched).toEqual([OTHER_CHANNEL]);
  });

  test('a search that fails, or whose streams can’t be asked about, says nothing of its cameras', async () => {
    const t = harness();
    const id = await add(t, youtube('echo'));
    videos.set(ID, { title: 'Echo' });
    const real = youTube.getMockImplementation() as (url: string) => Promise<Response>;
    for (const broken of ['/search?', '/videos?']) {
      youTube.mockImplementation(async (url: string) =>
        url.includes(broken) ? new Response('', { status: 429 }) : real(url),
      );
      expect(await run(t, DAY)).toMatchObject({ causes: [{ cause: 'rateLimit', count: 1 }] });
      expect(await shows(t, id)).toMatchObject({ as: 'off' });
    }
  });

  test('a channel’s name is kept fresh a day at a time', async () => {
    const t = harness();
    await live(t);
    await run(t, 2 * HOUR);
    expect((await channels(t))[0]?.title?.fetchedAt).toBe(NOW);
    await run(t, DAY);
    expect((await channels(t))[0]?.title?.fetchedAt).toBe(Date.now());
  });

  test('with no key, still pictures go on and the run says what wasn’t checked', async () => {
    const t = harness();
    const picture = await add(t, still('resort'));
    const id = await add(t, youtube('echo'));
    vi.stubEnv('YOUTUBE_API_KEY', ' ');
    askFor.mockResolvedValue(sends(png(1)));
    const report = await run(t);
    expect(report).toMatchObject({
      outcome: 'failed',
      detail: expect.stringContaining('YOUTUBE_API_KEY isn’t set here'),
      counts: { looked: 1 },
    });
    expect((await rows(t, picture)).checks?.picture).toBeDefined();
    // No visit was made, so none was spent.
    expect((await rows(t, id)).checks).toBeNull();
    await t.action(internal.lakeCamsChecker.lookAtStream, { cameraId: id });
    expect(youTube).not.toHaveBeenCalled();
  });

  test.each(['daily', 'scheduled'] as const)(
    'more than one pass can hold is finished by the %s run',
    async (by) => {
      const t = harness();
      const old = NOW - YOUTUBE_KEEP_MS;
      // No words for its stream, so no look would get to these.
      const source = youtube();
      const waterBodyId = await lake(t);
      for (let i = 0; i < 105; i++) {
        const cameraId = await add(t, source, { waterBodyId, onSince: old });
        await t.run(async (ctx) => {
          const video = { videoId: ID, title: 'Echo', fetchedAt: old };
          await ctx.db.insert('lakeCamStates', { cameraId, video, confirmedAt: old });
          const title = { name: 'The Echo', fetchedAt: old };
          await ctx.db.insert('lakeCamChannels', {
            channelId: `c${i}`,
            searches: [],
            unsettled: 0,
            title,
          });
        });
      }
      if (by === 'daily') {
        await t.mutation(internal.lakeCamsChecker.eraseOldYouTube, {});
        await t.finishAllScheduledFunctions(vi.runAllTimers);
      } else {
        askFor.mockResolvedValue(sends(png(1)));
        const last = await add(t, still('resort'));
        expect(await run(t)).toMatchObject({ counts: { turnedOff: 105, looked: 1 } });
        expect((await rows(t, last)).checks?.recent).toHaveLength(1);
      }
      const left = await t.run(async (ctx) => ({
        videos: (await ctx.db.query('lakeCamStates').collect()).filter(
          (s) => s.video !== undefined,
        ),
        titles: (await ctx.db.query('lakeCamChannels').collect()).filter(
          (c) => c.title !== undefined,
        ),
        marks: (await ctx.db.query('lakeCams').collect()).filter((c) => c.onSince !== undefined),
      }));
      expect(left).toEqual({ videos: [], titles: [], marks: [] });
    },
  );

  test('what YouTube told us is erased before its 30 days, on dev too, and our own notes stay', async () => {
    const t = harness();
    const id = await live(t);
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    const read = { at: NOW, videos: 9, live: 1, more: false };
    await t.run(async (ctx) => {
      const [channel] = await ctx.db.query('lakeCamChannels').collect();
      const id = channel?._id as Id<'lakeCamChannels'>;
      await ctx.db.patch(id, { lastList: read, lastSearch: read });
    });
    later(YOUTUBE_KEEP_MS - 1);
    await t.mutation(internal.lakeCamsChecker.eraseOldYouTube, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await rows(t, id)).state?.video).toBeDefined();
    later(1);
    await t.mutation(internal.lakeCamsChecker.eraseOldYouTube, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const { state } = await rows(t, id);
    expect(state?.video).toBeUndefined();
    expect(state?.confirmedAt).toBe(NOW);
    expect(await shows(t, id)).toEqual({ as: 'off', lastSeenAt: NOW });
    const [channel] = await channels(t);
    for (const theirs of ['title', 'lastList', 'lastSearch'] as const) {
      expect(channel?.[theirs]).toBeUndefined();
    }
  });
});

// ─── Check now ──────────────────────────────────────────────────────────────────────────────────

describe('looking through a channel', () => {
  /** `n` videos that aren't live, newer than what is there already. */
  const ended = (n: number) => {
    const before = [...videos];
    videos.clear();
    for (let i = 0; i < n; i++) {
      videos.set(`old${String(i).padStart(8, '0')}`, { title: 'Echo, last week', ended: true });
    }
    for (const [id, v] of before) videos.set(id, v);
  };
  const units = async (t: T) =>
    (await t.run((ctx) => ctx.db.query('externalApiCalls').collect())).reduce(
      (sum, r) => sum + r.calls,
      0,
    );

  test('a stream among its videos is found for units, with no search, however far down it is', async () => {
    const t = harness();
    const id = await add(t, youtube('echo'));
    videos.set(ID, { title: 'Echo Center' });
    ended(120);
    expect((await run(t)).counts).toMatchObject({ lists: 1, turnedOn: 1 });
    expect(await shows(t, id)).toMatchObject({ as: 'video', videoId: ID });
    // Three pages, and which of each are live.
    expect([calls('playlistItems'), calls('search'), await units(t)]).toEqual([3, 0, 6]);
    expect(await channels(t)).toMatchObject([
      { lastList: { at: NOW, videos: 121, live: 1, more: false }, unsettled: 0 },
    ]);
  });

  test('of a channel with no end of videos it reads ten pages, says there are more, and searches', async () => {
    const t = harness();
    const id = await add(t, youtube('echo'));
    videos.set(ID, { title: 'Echo Center' });
    ended(600);
    await run(t);
    expect([calls('playlistItems'), calls('search')]).toEqual([10, 1]);
    expect(await shows(t, id)).toMatchObject({ as: 'video', videoId: ID });
    expect(await channels(t)).toMatchObject([
      { lastList: { videos: 500, live: 0, more: true }, lastSearch: { videos: 1, live: 1 } },
    ]);
  });

  test('a stream a search leaves out isn’t a dark one: the list still has it', async () => {
    const t = harness();
    const ids = [await add(t, youtube('echo')), await add(t, youtube('birches'))];
    videos.set(ID, { title: 'Echo' });
    videos.set(ID2, { title: 'The Birches' });
    searchMisses.add(ID2);
    await run(t);
    for (const id of ids) expect(await shows(t, id)).toMatchObject({ as: 'video' });
  });

  test('a list that leaves one out and a search that leaves out another come to both', async () => {
    const t = harness();
    const [echo, birches] = [await add(t, youtube('echo')), await add(t, youtube('birches'))];
    videos.set(ID, { title: 'Echo' });
    videos.set(ID2, { title: 'The Birches' });
    searchMisses.add(ID);
    const real = youTube.getMockImplementation() as (url: string) => Promise<Response>;
    youTube.mockImplementation(async (url: string) =>
      url.includes('/playlistItems?')
        ? Response.json({ items: [{ contentDetails: { videoId: ID } }] })
        : real(url),
    );
    await run(t);
    expect(await shows(t, echo)).toMatchObject({ videoId: ID });
    expect(await shows(t, birches)).toMatchObject({ videoId: ID2 });
  });

  test('a missing one is looked for at every look while others there are live, and half-hourly when none is', async () => {
    const t = harness();
    await add(t, youtube('echo'));
    await run(t);
    const quiet: number[] = [];
    for (let i = 1; i <= 6; i++) {
      const before = calls('playlistItems');
      await run(t, EVERY);
      if (calls('playlistItems') > before) quiet.push(i * 10);
    }
    expect(quiet).toEqual([30, 60]);
    videos.set(ID, { title: 'Another lake' });
    await run(t, 30 * MIN);
    for (let i = 0; i < 3; i++) {
      const before = calls('playlistItems');
      await run(t, EVERY);
      expect(calls('playlistItems')).toBe(before + 1);
    }
    videos.set(ID2, { title: 'Echo' });
    expect((await run(t, EVERY)).counts).toMatchObject({ turnedOn: 1 });
  });

  test('a day of every channel dark costs no more than the plan says', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const letters = 'abcdefghijklm';
    for (const c of letters) {
      const source = { ...youtube('echo'), channelId: `UC${c.repeat(22)}` } as CameraSource;
      await add(t, source, { waterBodyId });
    }
    for (let i = 0; i < 24 * 6; i++) await run(t, i === 0 ? 0 : EVERY);
    // Each channel: 48 lists and 5 searches. An empty list has no streams to ask about.
    expect([calls('playlistItems'), calls('search')]).toEqual([13 * 48, 13 * 5]);
  });

  test('past the day’s units no list is read, and the streams we hold are still asked about', async () => {
    const t = harness();
    const held = await add(t, youtube('echo'));
    videos.set(ID, { title: 'Echo' });
    await run(t);
    await add(t, youtube('birches'));
    const [spent] = await t.run((ctx) => ctx.db.query('externalApiCalls').collect());
    await t.run((ctx) =>
      ctx.db.patch(spent?._id as Id<'externalApiCalls'>, { calls: YOUTUBE_LIST_UNITS_A_DAY }),
    );
    const before = [calls('playlistItems'), calls('videos')];
    await run(t, HOUR);
    expect(calls('playlistItems')).toBe(before[0]);
    expect(calls('videos')).toBeGreaterThan(before[1] as number);
    expect((await rows(t, held)).state?.confirmedAt).toBe(NOW + HOUR);
  });

  test('a search reads its next page while there is one, and each page is one of the day’s', async () => {
    const t = harness();
    listSays = 'nothing';
    const id = await add(t, youtube('echo'));
    for (let i = 0; i < 60; i++) {
      videos.set(`live${String(i).padStart(7, '0')}`, { title: `Lake ${i}` });
    }
    videos.set(ID, { title: 'Echo' });
    await run(t);
    expect(calls('search')).toBe(2);
    expect(await shows(t, id)).toMatchObject({ videoId: ID });
    const [channel] = await channels(t);
    expect(channel).toMatchObject({ lastSearch: { videos: 61, live: 61, more: false } });
    expect(channel?.searches).toHaveLength(2);
  });

  test('a search with no end of pages stops at the third', async () => {
    const t = harness();
    listSays = 'nothing';
    await add(t, youtube('echo'));
    for (let i = 0; i < 260; i++) {
      videos.set(`live${String(i).padStart(7, '0')}`, { title: `Lake ${i}` });
    }
    await run(t);
    expect(calls('search')).toBe(3);
    expect((await channels(t))[0]?.lastSearch).toMatchObject({ videos: 150, more: true });
  });

  test('two that fit in the list stay unclear when a search finds only one of them', async () => {
    const t = harness();
    const id = await add(t, youtube('echo'));
    await add(t, youtube('birches'));
    videos.set(ID, { title: 'Echo north' });
    videos.set(ID2, { title: 'Echo south' });
    searchMisses.add(ID2);
    await run(t);
    expect(calls('search')).toBe(1);
    expect(await shows(t, id)).toMatchObject({ as: 'off' });
    expect((await rows(t, id)).state?.video).toBeUndefined();
  });

  test('with one search left in the day, its second page waits', async () => {
    const t = harness();
    listSays = 'nothing';
    await add(t, youtube('echo'));
    for (let i = 0; i < 60; i++) {
      videos.set(`live${String(i).padStart(7, '0')}`, { title: `Lake ${i}` });
    }
    const old = Array.from({ length: YOUTUBE_SEARCHES_A_DAY - 1 }, (_, i) => NOW - 20 * HOUR + i);
    await t.run((ctx) =>
      ctx.db.insert('lakeCamChannels', { channelId: OTHER_CHANNEL, searches: old, unsettled: 0 }),
    );
    await run(t);
    expect(calls('search')).toBe(1);
    expect((await channels(t)).find((c) => c.channelId === CHANNEL)?.lastSearch?.more).toBe(true);
  });

  test('never shows one that is only listed: whatever a list or a search gives, it’s asked about', async () => {
    const t = harness();
    const id = await add(t, { ...youtube('echo'), onlyStream: true } as CameraSource);
    videos.set(ID, { title: 'Echo', ended: true });
    const real = youTube.getMockImplementation() as (url: string) => Promise<Response>;
    youTube.mockImplementation(async (url: string) =>
      url.includes('/search?') ? Response.json({ items: [{ id: { videoId: ID } }] }) : real(url),
    );
    for (let i = 0; i < 3; i++) {
      await run(t, HOUR);
      expect(await shows(t, id)).toMatchObject({ as: 'off' });
      expect((await rows(t, id)).state?.video).toBeUndefined();
    }
  });

  test('a list we couldn’t read says nothing of a camera the search leaves out too', async () => {
    const t = harness();
    const id = await add(t, youtube('echo'));
    const real = youTube.getMockImplementation() as (url: string) => Promise<Response>;
    youTube.mockImplementation(async (url: string) =>
      url.includes('/playlistItems?') ? new Response('', { status: 500 }) : real(url),
    );
    expect(await run(t)).toMatchObject({ outcome: 'failed', causes: [{ cause: 'serverError' }] });
    const { checks, troubles } = await rows(t, id);
    expect(checks?.noAnswerAt).toBe(NOW);
    expect(troubles).toEqual([]);
  });

  test.each(['playlistItems', 'search'] as const)(
    'one that fits in a %s that broke off isn’t taken: another may be in the rest',
    async (what) => {
      const t = harness();
      const id = await add(t, youtube('echo'));
      if (what === 'search') listSays = 'nothing';
      videos.set(ID, { title: 'Echo north' });
      for (let i = 0; i < 60; i++) {
        videos.set(`live${String(i).padStart(7, '0')}`, { title: `Lake ${i}` });
      }
      videos.set(ID2, { title: 'Echo south' });
      if (what === 'playlistItems') searchMisses.add(ID).add(ID2);
      const real = youTube.getMockImplementation() as (url: string) => Promise<Response>;
      youTube.mockImplementation(async (url: string) =>
        url.includes(`/${what}?`) && url.includes('pageToken')
          ? new Response('', { status: 500 })
          : real(url),
      );
      await run(t);
      expect(await shows(t, id)).toMatchObject({ as: 'off' });
      const { state, checks, troubles } = await rows(t, id);
      expect(state?.video).toBeUndefined();
      expect(checks?.noAnswerAt).toBe(NOW);
      expect(troubles).toEqual([]);
    },
  );

  test('a camera added just after its channel was read gets a reading of its own', async () => {
    const t = harness();
    listSays = 'nothing';
    const first = await add(t, youtube('echo'));
    const press = (cameraId: Id<'lakeCams'>) =>
      t.action(internal.lakeCamsChecker.lookAtStream, { cameraId });
    await press(first);
    await press(first);
    expect(calls('playlistItems')).toBe(1);
    later(30_000);
    const second = await add(t, youtube('birches'));
    await press(second);
    expect(calls('playlistItems')).toBe(2);
  });

  test('two that fitted and both ended are no longer unclear once the list says so', async () => {
    const t = harness();
    const id = await add(t, youtube('echo'));
    await run(t);
    videos.set(ID, { title: 'Echo north' });
    videos.set(ID2, { title: 'Echo south' });
    await run(t, 30 * MIN);
    expect((await rows(t, id)).troubles.map((s) => s.trouble)).toContain('unclear_match');
    videos.clear();
    await run(t, EVERY);
    // Its channel's next search isn't due for the rest of the hour.
    expect(calls('search')).toBe(1);
    const open = (await rows(t, id)).troubles.filter((s) => s.endedAt === undefined);
    expect(open.map((s) => s.trouble)).toEqual(['dark']);
  });

  test('two that fit in the list are never picked between', async () => {
    const t = harness();
    const id = await add(t, youtube('echo'));
    videos.set(ID, { title: 'Echo north' });
    ended(70);
    videos.set(ID2, { title: 'Echo south' });
    await run(t);
    expect(await shows(t, id)).toMatchObject({ as: 'off' });
    expect((await rows(t, id)).troubles.map((s) => s.trouble).sort()).toEqual([
      'dark',
      'unclear_match',
    ]);
  });
});

describe('a look that failed', () => {
  const html: Got = {
    ok: false,
    why: 'not_a_picture',
    answer: { status: 200, type: 'text/html', server: 'Apache', bytes: 512, hint: 'Sorry' },
  };

  test('is tried once more the same turn, and a good second one is all a skater sees', async () => {
    const t = harness();
    const id = await showing(t);
    askFor
      .mockReset()
      .mockResolvedValueOnce(html)
      .mockResolvedValueOnce(sends(png(3)));
    const report = await run(t, EVERY);
    expect(report.counts).toMatchObject({ looked: 1, stored: 1, failed: 0 });
    expect(report.lines).toEqual([]);
    // Dated from the look before, as ever: a retry makes nothing newer.
    expect(await shows(t, id)).toMatchObject({ as: 'picture', changedAt: NOW + EVERY });
    const { checks } = await rows(t, id);
    expect(checks?.failuresInARow).toBe(0);
    expect(checks?.recent.at(-1)).toMatchObject({
      at: NOW + 2 * EVERY + RETRY_LOOK_MS,
      ok: true,
      retried: true,
      answer: html.ok ? {} : html.answer,
    });
    // The next look is counted from the second.
    expect(checks?.visitedAt).toBe(NOW + 2 * EVERY + RETRY_LOOK_MS);
  });

  test('twice is one failure, with what came instead, and the picture keeps its age', async () => {
    const t = harness();
    const id = await showing(t);
    const before = await shows(t, id);
    askFor.mockReset().mockResolvedValue(html);
    const report = await run(t, EVERY);
    expect(askFor).toHaveBeenCalledTimes(2);
    expect(await shows(t, id)).toEqual(before);
    expect(report.lines?.map((l) => l.text)).toEqual([
      'The resort: no picture (not a picture: 200, text/html, 512 bytes, Sorry)',
    ]);
    const { checks } = await rows(t, id);
    expect(checks).toMatchObject({ failuresInARow: 1, picture: { seenAt: NOW + EVERY } });
    expect(checks?.recent.at(-1)).toMatchObject({
      ok: false,
      why: 'not_a_picture',
      answer: { status: 200, type: 'text/html', hint: 'Sorry' },
    });
  });

  test.each([
    ['turned_away', 403],
    ['turned_away', 429],
    ['refused', 404],
  ] as const)('%s (%i) isn’t asked again', async (why, status) => {
    const t = harness();
    await add(t, still('resort'));
    askFor.mockResolvedValue({ ok: false, why, answer: { status } });
    await run(t);
    expect(askFor).toHaveBeenCalledTimes(1);
  });

  test('a server that turns us away is left twice as long each time, till it sends a picture', async () => {
    const t = harness();
    const id = await showing(t);
    const start = Date.now();
    let asked: number[] = [];
    const answers = (got: Awaited<ReturnType<typeof askFor>>) =>
      askFor.mockReset().mockImplementation(async () => {
        asked.push(Math.round((Date.now() - start) / MIN));
        return got;
      });
    /** When it was asked, in minutes since the first picture. */
    const looksFor = async (minutes: number) => {
      asked = [];
      for (let i = 0; i < minutes; i += 10) await run(t, EVERY);
      return asked;
    };
    answers({ ok: false, why: 'turned_away', answer: { status: 403 } });
    expect(await looksFor(70)).toEqual([10, 30, 70]);
    expect((await rows(t, id)).checks?.turnedAway).toBe(3);
    expect((await rows(t, id)).troubles).toEqual([]);
    expect(await looksFor(80)).toEqual([150]);
    expect((await rows(t, id)).troubles).toMatchObject([{ trouble: 'dark' }]);
    // Another kind of failure makes the wait no longer, and no shorter.
    answers({ ok: false, why: 'refused', answer: { status: 404 } });
    expect(await looksFor(320)).toEqual([310, 470]);
    expect((await rows(t, id)).checks?.turnedAway).toBe(4);
    answers(sends(png(3)));
    expect(await looksFor(190)).toEqual([630, 640, 650, 660]);
    expect((await rows(t, id)).checks?.turnedAway).toBeUndefined();
  });

  test.each(['timed_out', 'refused'] as const)(
    'a camera that fails with %s keeps its pace',
    async (why) => {
      const t = harness();
      const id = await add(t, still('resort'));
      askFor.mockResolvedValue({ ok: false, why, answer: { status: 404 } });
      for (let i = 0; i < 5; i++) {
        const before = askFor.mock.calls.length;
        await run(t, EVERY);
        expect(askFor.mock.calls.length).toBeGreaterThan(before);
      }
      expect((await rows(t, id)).checks?.turnedAway).toBeUndefined();
    },
  );

  test('a camera taken down before its retry isn’t asked again', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    askFor.mockImplementation(async () => {
      await t.run((ctx) => ctx.db.patch(id, { ownerNo: { how: 'asked', at: Date.now() } }));
      return html;
    });
    await run(t);
    expect(askFor).toHaveBeenCalledTimes(1);
  });

  test('a retry waits its server’s turn behind a camera promised it', async () => {
    const t = harness();
    const waterBodyId = await lake(t);
    const at = (n: number) =>
      ({ ...still('marina'), url: `https://marina.example/${n}.jpg` }) as CameraSource;
    const ids = [await add(t, at(1), { waterBodyId }), await add(t, at(2), { waterBodyId })];
    const asked: number[] = [];
    askFor.mockImplementation(async () => {
      asked.push(Date.now());
      return html;
    });
    await run(t);
    expect(asked).toHaveLength(4);
    for (const [i, when] of asked.slice(1).entries()) {
      expect(when - (asked[i] as number)).toBeGreaterThanOrEqual(10_000);
    }
    for (const id of ids) expect((await rows(t, id)).checks?.recent).toHaveLength(1);
  });

  test('a server promised to many presses gets no retry, and the first answer stands', async () => {
    const t = harness();
    const at = (n: number) =>
      ({ ...still('marina'), url: `https://marina.example/${n}.jpg` }) as CameraSource;
    const id = await add(t, at(0));
    await t.mutation(internal.lakeCamsChecker.claim, { cameraIds: [id], now: Date.now() });
    const others: Id<'lakeCams'>[] = [];
    for (let n = 1; n <= 9; n++) others.push(await add(t, at(n)));
    askFor.mockImplementationOnce(async () => {
      for (const other of others) {
        await t.mutation(internal.lakeCamsChecker.claim, { cameraIds: [other], now: Date.now() });
      }
      return html;
    });
    await waited(t.action(internal.lakeCamsFetch.look, { cameraIds: [id] }));
    expect(askFor).toHaveBeenCalledTimes(1);
    const { checks } = await rows(t, id);
    expect(checks?.recent).toMatchObject([{ ok: false, answer: { hint: 'Sorry' } }]);
    expect(checks?.recent[0]?.retried).toBeUndefined();
  });

  test('a second try with no answer isn’t given the first one’s', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    askFor.mockResolvedValueOnce(html).mockResolvedValueOnce({ ok: false, why: 'timed_out' });
    await run(t);
    const last = (await rows(t, id)).checks?.recent.at(-1);
    expect(last).toMatchObject({ why: 'timed_out', retried: true });
    expect(last?.answer).toBeUndefined();
  });

  test('a retry that our own trouble stops still leaves the first one’s failure', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    askFor.mockResolvedValueOnce(html).mockRejectedValueOnce(new Error('ours'));
    const report = await run(t);
    expect(report.outcome).toBe('failed');
    expect((await rows(t, id)).checks).toMatchObject({
      failuresInARow: 1,
      recent: [{ why: 'not_a_picture', answer: { hint: 'Sorry' } }],
    });
  });

  test('a picture that stops short says so', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    askFor.mockResolvedValue(
      sends(png(1).slice(0, 6_000), { answer: { status: 200, type: 'image/png', bytes: 6_000 } }),
    );
    await run(t);
    expect((await rows(t, id)).checks?.recent).toMatchObject([
      { why: 'cut_off', answer: { status: 200, hint: expect.stringContaining('cleaner says') } },
    ]);
  });

  test('staff aren’t told it’s dark while it answers now and then', async () => {
    const t = harness();
    const id = await showing(t);
    for (let i = 0; i < 24; i++) {
      askFor.mockResolvedValue(i % 5 === 4 ? sends(png(10 + i)) : html);
      await run(t, EVERY);
      expect((await rows(t, id)).troubles).toEqual([]);
      expect(await shows(t, id)).toMatchObject({ as: 'picture', age: 'fresh' });
    }
    // And are once it has gone two hours without.
    askFor.mockResolvedValue(html);
    for (let i = 0; i < 12; i++) await run(t, EVERY);
    expect((await rows(t, id)).troubles).toMatchObject([{ trouble: 'dark' }]);
  });

  test('however looks fail and come back, a picture never reads newer than the last look before it', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.boolean(), { minLength: 2, maxLength: 12 }), async (works) => {
        vi.setSystemTime(NOW);
        const t = harness();
        const id = await add(t, still('resort'));
        let lastGood: number | undefined;
        let before: number | undefined;
        for (const [n, ok] of works.entries()) {
          askFor.mockReset().mockImplementation(async () => {
            if (!ok) return html;
            before = lastGood;
            lastGood = Date.now();
            return sends(png(n));
          });
          await run(t, EVERY);
          const now = await shows(t, id);
          if (now.as === 'picture') expect(now.changedAt).toBe(before);
          else expect(before).toBeUndefined();
        }
      }),
      { numRuns: 15 },
    );
  });
});

describe('a camera just added', () => {
  test('is new for a day while its picture hasn’t changed, then not seen working', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    expect(await shows(t, id)).toEqual({ as: 'off', lastSeenAt: null });
    askFor.mockResolvedValue(sends(png(1)));
    await run(t);
    await run(t, 15 * HOUR);
    expect(await shows(t, id)).toEqual({ as: 'off', lastSeenAt: null, newUntil: NOW + DAY });
    // One picture all night is what a camera that stops at dusk sends: staff are asked nothing until the day is up.
    expect((await rows(t, id)).troubles).toEqual([]);
    await run(t, 9 * HOUR);
    expect(await shows(t, id)).toEqual({ as: 'off', lastSeenAt: null });
    expect((await rows(t, id)).troubles).toMatchObject([{ trouble: 'stuck' }]);
    askFor.mockResolvedValue(sends(png(2)));
    await run(t, EVERY);
    expect(await shows(t, id)).toMatchObject({ as: 'picture', changedAt: NOW + DAY });
    expect((await rows(t, id)).state?.firstPictureAt).toBeUndefined();
  });

  test('that was hidden and shown again is no newer for it', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    askFor.mockResolvedValue(sends(png(1)));
    await run(t);
    await t.run((ctx) => dropPicture(ctx, id));
    await run(t, 2 * DAY);
    expect((await rows(t, id)).state?.pictureFileId).toBeDefined();
    expect(await shows(t, id)).toEqual({ as: 'off', lastSeenAt: null });
  });

  test('that had worked before we lost its picture isn’t new', async () => {
    const t = harness();
    const id = await add(t, still('resort'));
    await t.run((ctx) => ctx.db.insert('lakeCamStates', { cameraId: id, lastSeenAt: NOW - DAY }));
    askFor.mockResolvedValue(sends(png(1)));
    await run(t);
    expect(await shows(t, id)).toEqual({ as: 'off', lastSeenAt: NOW - DAY });
  });
});

describe('the rows of a camera that’s gone', () => {
  const daily = async (t: T) => {
    await t.mutation(internal.lakeCamsChecker.eraseOldYouTube, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  /** What a refresh of dev leaves: everything about a camera but the camera. */
  async function orphan(t: T) {
    const id = await showing(t);
    await t.run(async (ctx) => {
      await ctx.db.insert('lakeCamTroubles', { cameraId: id, trouble: 'dark', startedAt: NOW });
      for (let i = 0; i < 130; i++) {
        await ctx.db.insert('lakeCamOpens', { cameraId: id, day: i * DAY, count: 1 });
      }
      await ctx.db.delete(id);
    });
    return id;
  }
  const left = (t: T, id: Id<'lakeCams'>) =>
    t.run(async (ctx) => {
      const counts: Record<string, number> = {};
      for (const table of GONE_TABLES) {
        const all = await ctx.db.query(table).collect();
        counts[table] = all.filter((r) => r.cameraId === id).length;
      }
      return counts;
    });

  test('go daily, the picture first, and one that’s here loses nothing', async () => {
    const t = harness();
    const here = await showing(t, still('here'));
    const before = await left(t, here);
    const gone = await orphan(t);
    expect(await files(t)).toHaveLength(2);
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    await daily(t);
    expect(await left(t, gone)).toEqual(Object.fromEntries(GONE_TABLES.map((n) => [n, 0])));
    expect(await left(t, here)).toEqual(before);
    expect(await files(t)).toHaveLength(1);
    expect((await rows(t, here)).state?.pictureFileId).toBe((await files(t))[0]?._id);
  });

  test('are kept while a file of theirs is still there to delete', async () => {
    const t = harness();
    const gone = await orphan(t);
    const at = Date.now();
    await t.run(async (ctx) => {
      const checks = (await checksOf(ctx, gone)) as Doc<'lakeCamChecks'>;
      await ctx.db.patch(checks._id, { storing: [at] });
      await ctx.storage.store(new Blob(['x'], { type: cameraFileType('png', gone, at) }));
    });
    storage.refuses = true;
    await daily(t);
    const { state } = await rows(t, gone);
    expect(state?.filesOwed).toHaveLength(1);
    expect(state?.pictureFileId).toBeUndefined();
    expect(await left(t, gone)).toMatchObject({
      lakeCamStates: 1,
      lakeCamChecks: 1,
      lakeCamOpens: 0,
    });
    storage.refuses = false;
    later(CONVEX_NODE_ACTION_LIMIT_MS + 1);
    await daily(t);
    expect(await left(t, gone)).toMatchObject({ lakeCamStates: 0, lakeCamChecks: 0 });
    expect(await files(t)).toHaveLength(0);
  });
});

describe('check now', () => {
  const person = (t: T, role: 'member' | 'moderator') =>
    t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: role,
        displayName: 'Staff Person',
        username: role,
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
        createdAt: 0,
      }),
    );
  const press = async (
    t: T,
    cameraId: Id<'lakeCams'>,
    role: 'member' | 'moderator' = 'moderator',
  ) => {
    const done = await t
      .withIdentity({ subject: role })
      .mutation(api.lakeCamsChecker.checkNow, { cameraId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    return done;
  };

  test('asks a server that has been turning us away, which the schedule leaves alone', async () => {
    const t = harness();
    await person(t, 'moderator');
    const id = await add(t, still('resort'));
    askFor.mockResolvedValue({ ok: false, why: 'turned_away', answer: { status: 403 } });
    for (let i = 0; i < 3; i++) await run(t, EVERY);
    expect(askFor).toHaveBeenCalledTimes(2);
    const last = (await rows(t, id)).checks?.visitedAt as number;
    await run(t, EVERY);
    expect(askFor).toHaveBeenCalledTimes(2);
    const staff = () =>
      t.withIdentity({ subject: 'moderator' }).query(api.lakeCamsStaff.get, { cameraId: id });
    expect(await staff()).toMatchObject({
      nextAt: null,
      turnedAway: { everyMs: 40 * MIN, asksAt: last + 40 * MIN },
    });
    // On dev only a press asks.
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    expect(await staff()).toMatchObject({ turnedAway: { asksAt: null } });
    askFor.mockResolvedValue(sends(png(1)));
    expect(await press(t, id)).toMatchObject({ started: true });
    expect(askFor).toHaveBeenCalledTimes(3);
    expect(await staff()).toMatchObject({ turnedAway: null });
  });

  test('looks at once, on dev too, and only once an interval', async () => {
    const t = harness();
    await person(t, 'moderator');
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    const id = await add(t, still('resort'));
    askFor.mockResolvedValue(sends(png(1)));
    expect(await press(t, id)).toEqual({
      started: true,
      startsAt: expect.closeTo(NOW, -2),
      cameraIds: [id],
    });
    expect(askFor).toHaveBeenCalledTimes(1);
    expect((await rows(t, id)).checks?.recent).toHaveLength(1);
    expect(await press(t, id)).toMatchObject({
      started: false,
      why: 'checked_lately',
      // The scheduler's own clock moves by a millisecond here.
      nextAt: expect.closeTo(NOW + EVERY, -2),
    });
    expect(askFor).toHaveBeenCalledTimes(1);
    const link = await add(t, { kind: 'link' });
    expect(await press(t, link)).toEqual({ started: false, why: 'never_checked', nextAt: null });
  });

  test('a run of presses over the launch’s cameras: each is asked once, and no server is hurried', async () => {
    const t = harness();
    await person(t, 'moderator');
    const waterBodyIds = [await lake(t), await lake(t)];
    const addOne = (source: CameraSource, i: number) =>
      add(t, source, { waterBodyId: waterBodyIds[i % 2] as Id<'waterBodies'> });
    const marina: Id<'lakeCams'>[] = [];
    for (let i = 0; i < 4; i++) {
      const source = { ...still('marina'), url: `https://marina.example/${i}.jpg` };
      marina.push(await addOne(source as CameraSource, i));
    }
    const alone: Id<'lakeCams'>[] = [];
    for (let i = 0; i < 9; i++) alone.push(await addOne(still(`resort${i}`), i));
    const roads: Id<'lakeCams'>[] = [];
    for (const id of ['A', 'B', 'C']) {
      const source = { kind: 'still', from: 'vermont_roads', netId: 'Vermont', id } as const;
      roads.push(await addOne(source, 0));
    }
    const streams: Id<'lakeCams'>[] = [];
    for (let i = 0; i < 21; i++) {
      streams.push(await addOne(youtube(`lake${String.fromCharCode(97 + i)}`), i));
      videos.set(`video${String(i).padStart(6, '0')}`, {
        title: `Lake${String.fromCharCode(97 + i)} live`,
      });
    }
    const asked: { url: string; at: number }[] = [];
    askFor.mockImplementation(async (url: string) => {
      asked.push({ url, at: Date.now() });
      return sends(png(1));
    });

    const as = t.withIdentity({ subject: 'moderator' });
    const answers = new Map<Id<'lakeCams'>, CheckNowAnswer>();
    for (const cameraId of [...marina, ...alone, ...roads, ...streams]) {
      answers.set(cameraId, await as.mutation(api.lakeCamsChecker.checkNow, { cameraId }));
    }
    expect(answers.size).toBe(37);
    expect(marina.map((id) => answers.get(id))).toEqual(
      marina.map((id, i) => ({
        started: true,
        startsAt: expect.closeTo(NOW + i * 10_000, -2),
        cameraIds: [id],
      })),
    );
    for (const id of [...alone, ...streams]) {
      expect(answers.get(id)).toEqual({
        started: true,
        startsAt: expect.closeTo(NOW, -2),
        cameraIds: [id],
      });
    }
    expect(answers.get(roads[0] as Id<'lakeCams'>)).toMatchObject({ cameraIds: roads });
    // The first press is looking at these too.
    for (const id of roads.slice(1)) expect(answers.get(id)).toMatchObject({ why: 'checking' });
    expect(
      await as.mutation(api.lakeCamsChecker.checkNow, { cameraId: marina[3] as Id<'lakeCams'> }),
    ).toMatchObject({ started: false, why: 'checking' });

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await inTurn(
      t,
      marina,
      asked.filter((a) => a.url.includes('marina')),
    );
    expect(asked.filter((a) => a.url.includes('resort'))).toHaveLength(9);
    // Twenty-one streams on one channel: the first press finds them all in its list.
    expect([calls('playlistItems'), calls('search')]).toEqual([1, 0]);
    for (const id of streams) expect(await shows(t, id)).toMatchObject({ as: 'video' });
    for (const cameraId of [marina[0], streams[0], roads[1]] as Id<'lakeCams'>[]) {
      expect(await as.mutation(api.lakeCamsChecker.checkNow, { cameraId })).toMatchObject({
        why: 'checked_lately',
      });
    }
  });

  test('the schedule waits for a server a press has just asked', async () => {
    const t = harness();
    await person(t, 'moderator');
    const source = (n: number) =>
      ({ ...still('marina'), url: `https://marina.example/${n}.jpg` }) as CameraSource;
    const cams = [await add(t, source(1)), await add(t, source(2))];
    const first = cams[0] as Id<'lakeCams'>;
    const asked: { url: string; at: number }[] = [];
    askFor.mockImplementation(async (url: string) => {
      asked.push({ url, at: Date.now() });
      return sends(png(1));
    });
    await t
      .withIdentity({ subject: 'moderator' })
      .mutation(api.lakeCamsChecker.checkNow, { cameraId: first });
    await runOut(run(t));
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await inTurn(t, cams, asked);
  });

  test('a press that found nothing doesn’t undo what another found meanwhile', async () => {
    const t = harness();
    const id = await add(t, youtube('echo'));
    videos.set(ID, { title: 'Echo' });
    await run(t);
    const nothing = (held?: string) =>
      t.mutation(internal.lakeCamsChecker.streamsLooked, {
        looks: [{ cameraId: id, channelId: CHANNEL, look: { found: 'ended' }, held }],
        now: Date.now(),
      });
    // It asked before the stream was found.
    expect(await nothing()).toMatchObject({ unfound: [], turnedOff: 0 });
    expect(await shows(t, id)).toMatchObject({ as: 'video' });
    expect(await nothing(ID)).toMatchObject({ turnedOff: 1 });
  });

  test('searches for a stream without waiting the channel’s turn', async () => {
    const t = harness();
    await person(t, 'moderator');
    const id = await add(t, youtube('echo'));
    listSays = 'nothing';
    await run(t);
    await run(t, HOUR);
    expect(calls('search')).toBe(2);
    later(HOUR);
    videos.set(ID, { title: 'Echo' });
    await press(t, id);
    expect(calls('search')).toBe(3);
    expect(await shows(t, id)).toMatchObject({ as: 'video' });
    youTubeSays = 500;
    later(HOUR);
    await press(t, id);
    expect(console.warn).toHaveBeenLastCalledWith('lake cams: YouTube answered HTTP 500');
  });

  test('is staff’s, and says so when there is no key, before it takes the camera’s turn', async () => {
    const t = harness();
    await person(t, 'moderator');
    await person(t, 'member');
    const id = await add(t, youtube('echo'));
    await expect(press(t, id, 'member')).rejects.toThrow();
    vi.stubEnv('YOUTUBE_API_KEY', '');
    await expect(press(t, id)).rejects.toThrow('there is no YouTube key yet');
    expect((await rows(t, id)).checks).toBeNull();
  });
});
