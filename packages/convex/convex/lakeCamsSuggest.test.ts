/**
 * **Know a camera here?** (B10 §7): what a pasted link is told, that nothing but YouTube's API is ever
 * asked about one, that a hidden camera is never given away, what sending files, and staff's yes and no
 * with their undo.
 */

import {
  LIMITS,
  MAX_OPEN_CAMERA_SUGGESTIONS_PER_USER,
  REQUEST_KINDS,
  requestKindsFor,
  YOUTUBE_KEEP_MS,
  YOUTUBE_UNITS_BEFORE_LINKS_STOP,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const counting = vi.hoisted(() => ({ fails: false }));
vi.mock('./lib/apiMeter', async (load) => {
  const real = await load<typeof import('./lib/apiMeter')>();
  return {
    ...real,
    recordApiCall: (...args: Parameters<typeof real.recordApiCall>) =>
      counting.fails ? Promise.reject(new Error('conflict')) : real.recordApiCall(...args),
  };
});

import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { APPROVED_BY_ADDING, WITHDRAWN_BY_ASKER } from './corpusRequests';
import { ALREADY_SENT, NOT_A_LINK, TOO_MANY_OPEN } from './lakeCamsAsks';
import { redactAgedContent } from './lib/contentPurge';
import { contributorsBetween, firstContributionAt, PASSED_OVER } from './lib/contributions';
import { DECIDED_REFUSAL } from './lib/inboxRules';
import { syncMapRowOfBody } from './lib/mapRows';
import { ADDED_ON_REQUEST } from './lib/undoHandlersCameras';
import schema from './schema';
import { mergeBodyInto } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const NOW = Date.UTC(2027, 0, 1, 17);
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const CHANNEL = `UC${'a'.repeat(22)}`;
const ID = 'jB4Iwn2GJS4';
const WATCH = `https://www.youtube.com/watch?v=${ID}`;
const PAGE = 'https://library.example/webcam';

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv('YOUTUBE_API_KEY', 'not-a-real-key');
  youTube([]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  counting.fails = false;
});

/** YouTube's answer about a video; anything else asked for fails the test. */
function youTube(items: object[] | 'down') {
  const fetch = vi.fn(async (url: string) => {
    expect(url.startsWith('https://www.googleapis.com/youtube/v3/videos?')).toBe(true);
    return items === 'down' ? new Response('', { status: 500 }) : Response.json({ items });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const live = (extra: { title?: string; embeddable?: boolean } = {}) => ({
  id: ID,
  snippet: {
    title: extra.title ?? 'Mirror Lake, live',
    channelId: CHANNEL,
    channelTitle: 'The Library',
    liveBroadcastContent: 'live',
  },
  status: { embeddable: extra.embeddable ?? true },
  liveStreamingDetails: {},
});

async function person(t: T, subject: string, role: 'member' | 'moderator' | 'admin' = 'member') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Test-Person`,
      username: subject,
      email: `${subject}@example.org`,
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
        moderatorDecision: true,
        supportEmailReceived: false,
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active',
      createdAt: NOW,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

const lake = (t: T, name: string, lng = -73) =>
  t.run(async (ctx) => {
    const id = await ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [lng - 0.1, 44.4],
            [lng + 0.1, 44.4],
            [lng + 0.1, 44.6],
            [lng - 0.1, 44.6],
            [lng - 0.1, 44.4],
          ],
        ],
      },
      bbox: { minLat: 44.4, minLng: lng - 0.1, maxLat: 44.6, maxLng: lng + 0.1 },
      centroid: { lat: 44.5, lng },
      dedupStatus: 'clean',
      createdAt: NOW,
    });
    await syncMapRowOfBody(ctx, (await ctx.db.get(id)) as Doc<'waterBodies'>);
    return id;
  });

type Row = Omit<Doc<'lakeCams'>, '_id' | '_creationTime'>;
const camera = (t: T, extra: Partial<Row>) =>
  t.run((ctx) =>
    ctx.db.insert('lakeCams', {
      name: 'The library',
      source: { kind: 'link' },
      permission: { basis: 'none_found_against', lookedAt: NOW },
      createdAt: NOW,
      updatedAt: NOW,
      ...extra,
    }),
  );

const STREAM: Partial<Row> = {
  source: { kind: 'youtube', channelId: CHANNEL, matchWords: ['mirror lake'] },
  sourceKey: `youtube:channel/${CHANNEL}#mirror lake`,
  pageUrl: 'https://library.example/',
  pageKey: 'library.example',
};

async function world() {
  const t = harness();
  const mirror = await lake(t, 'Mirror Lake');
  const other = await lake(t, 'Lake Placid', -72);
  const ana = await person(t, 'ana');
  const ben = await person(t, 'ben');
  const mod = await person(t, 'mod', 'moderator');
  const check = (address: string, who = ana) =>
    who.as.action(api.lakeCamsAsks.checkLink, { waterBodyId: mirror, address });
  const send = (address: string, extra: object = {}, who = ana) =>
    who.as.mutation(api.lakeCamsAsks.suggest, { waterBodyId: mirror, address, ...extra });
  const requests = () => t.run((ctx) => ctx.db.query('waterBodyRequests').collect());
  const settle = () => t.finishInProgressScheduledFunctions();
  const lookUps = async () => {
    vi.advanceTimersByTime(1);
    await settle();
  };
  return { t, mirror, other, ana, ben, mod, check, send, requests, lookUps };
}

describe('a pasted link', () => {
  test('a stream that is live says whether it can play here', async () => {
    const { check } = await world();
    const fetch = youTube([live()]);
    expect(await check(WATCH)).toEqual({ did: 'new', looks: 'plays' });
    expect(fetch).toHaveBeenCalledTimes(1);
    youTube([live({ embeddable: false })]);
    expect(await check(WATCH)).toEqual({ did: 'new', looks: 'link_only' });
    youTube([]);
    expect(await check(WATCH)).toEqual({ did: 'new', looks: 'not_live' });
  });

  test.each([
    PAGE,
    'http://203.0.113.9/cam.jpg',
    'library.example/cam.jpg',
    'https://www.youtube.com/@thelibrary',
    `https://www.youtube.com/channel/${CHANNEL}`,
    'not a link',
    'javascript:alert(1)',
  ])('%s is never opened, or asked about', async (address) => {
    const { t, check, send, lookUps } = await world();
    const fetch = youTube([live()]);
    await check(address);
    await send(address).catch(() => {});
    await lookUps();
    expect(fetch).not.toHaveBeenCalled();
    expect(await t.run((ctx) => ctx.db.query('externalApiCalls').collect())).toEqual([]);
  });

  test('what it looks like, where YouTube can’t say', async () => {
    const { check, ben } = await world();
    expect(await check(PAGE)).toEqual({ did: 'new', looks: 'page' });
    expect(await check('youtube.com/@thelibrary')).toEqual({ did: 'new', looks: 'youtube' });
    expect(await check('a cam')).toEqual({ did: 'not_a_link' });
    expect(await check(`library.example/${'x'.repeat(2_000)}`)).toEqual({ did: 'not_a_link' });
    youTube('down');
    expect(await check(WATCH)).toEqual({ did: 'new', looks: 'youtube' });
    vi.stubEnv('YOUTUBE_API_KEY', '');
    const fetch = youTube([live()]);
    expect(await check(WATCH, ben)).toEqual({ did: 'new', looks: 'youtube' });
    expect(fetch).not.toHaveBeenCalled();
  });

  test('asks YouTube so many times a day for one person, and never stops them sending', async () => {
    const { check, send, ben } = await world();
    const fetch = youTube([live()]);
    for (let i = 0; i < LIMITS.cameraLinkCheck.max; i++) await check(WATCH);
    expect(await check(WATCH)).toEqual({ did: 'new', looks: 'youtube' });
    expect(fetch).toHaveBeenCalledTimes(LIMITS.cameraLinkCheck.max);
    expect(await check(WATCH, ben)).toEqual({ did: 'new', looks: 'plays' });
    expect(await send(WATCH)).toEqual({ did: 'sent' });
  });

  test('stops asking once the day’s units are for the checker, and staff still can', async () => {
    const { t, check, send, lookUps, requests, mod } = await world();
    const fetch = youTube([live()]);
    const spent = (calls: number) =>
      t.run(async (ctx) => {
        for (const row of await ctx.db.query('externalApiCalls').collect()) {
          await ctx.db.delete(row._id);
        }
        const dayMs = Math.floor(NOW / 86_400_000) * 86_400_000;
        const day = { provider: 'youtube', dayMs, calls, weightedCalls: calls, updatedAt: NOW };
        await ctx.db.insert('externalApiCalls', day);
      });
    await spent(YOUTUBE_UNITS_BEFORE_LINKS_STOP - 1);
    expect(await check(WATCH)).toEqual({ did: 'new', looks: 'plays' });
    // What it says when YouTube doesn't answer, and it isn't asked as the link is sent either.
    expect(await check(WATCH)).toEqual({ did: 'new', looks: 'youtube' });
    expect(await send(WATCH)).toEqual({ did: 'sent' });
    await lookUps();
    expect(fetch).toHaveBeenCalledTimes(1);
    const requestId = (await requests())[0]?._id as Id<'waterBodyRequests'>;
    await mod.as.action(api.lakeCamsAsks.lookAgain, { requestId });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await requests())[0]?.camera?.youTube?.live).toBe(true);
    const [day] = await t.run((ctx) => ctx.db.query('externalApiCalls').collect());
    expect(day?.calls).toBe(YOUTUBE_UNITS_BEFORE_LINKS_STOP + 1);
  });

  test('a stranger gets no answer', async () => {
    const { t, mirror } = await world();
    const fetch = youTube([live()]);
    const args = { waterBodyId: mirror, address: WATCH };
    await expect(t.action(api.lakeCamsAsks.checkLink, args)).rejects.toThrow();
    await expect(t.mutation(api.lakeCamsAsks.suggest, args)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('one we have', () => {
  const both = async (w: Awaited<ReturnType<typeof world>>, address: string) => {
    const [checked, sent] = [await w.check(address), await w.send(address)];
    expect(sent).toEqual(checked);
    expect(await w.requests()).toEqual([]);
    return checked;
  };

  test('by the video it shows now, off or on', async () => {
    const w = await world();
    const cameraId = await camera(w.t, { ...STREAM, waterBodyId: w.mirror });
    const state = await w.t.run((ctx) =>
      ctx.db.insert('lakeCamStates', {
        cameraId,
        video: { videoId: ID, fetchedAt: NOW },
        confirmedAt: NOW,
      }),
    );
    const have = { did: 'have_it', cameraId, waterBodyId: w.mirror, otherLake: null };
    expect(await both(w, WATCH)).toEqual({ ...have, off: null });
    await w.t.run((ctx) => ctx.db.patch(state, { confirmedAt: NOW - 86_400_000 }));
    expect(await both(w, `https://youtu.be/${ID}?si=abc`)).toEqual({ ...have, off: 'comes_back' });
  });

  test('by its stream’s channel and our words for it, once YouTube has said whose it is', async () => {
    const w = await world();
    const cameraId = await camera(w.t, { ...STREAM, waterBodyId: w.mirror });
    youTube([live()]);
    expect(await w.check(WATCH)).toMatchObject({ did: 'have_it', cameraId, off: null });
    // We last saw it a day ago, on another address. YouTube just said it's live, so it isn't off.
    await w.t.run((ctx) =>
      ctx.db.insert('lakeCamStates', { cameraId, lastSeenAt: NOW - 86_400_000 }),
    );
    expect(await w.check(WATCH)).toMatchObject({ did: 'have_it', cameraId, off: null });
    youTube([live({ title: 'The reading room' })]);
    expect(await w.check(WATCH)).toEqual({ did: 'new', looks: 'plays' });
  });

  test('by the same picture, on whichever lake it is', async () => {
    const w = await world();
    const url = 'https://library.example/cam.jpg';
    const cameraId = await camera(w.t, {
      waterBodyId: w.other,
      source: { kind: 'still', from: 'address', url },
      sourceKey: 'library.example/cam.jpg',
    });
    expect(await both(w, `http://www.library.example/cam.jpg?utm_source=x`)).toEqual({
      did: 'have_it',
      cameraId,
      waterBodyId: w.other,
      otherLake: 'Lake Placid',
      // Not looked at yet: nobody is told that it's off.
      off: null,
    });
    // Nor while its first picture waits for an age.
    const state = await w.t.run(async (ctx) => {
      const pictureFileId = await ctx.storage.store(new Blob(['a picture']));
      return await ctx.db.insert('lakeCamStates', {
        cameraId,
        pictureFileId,
        firstPictureAt: NOW - 3_600_000,
      });
    });
    expect(await both(w, url)).toMatchObject({ did: 'have_it', cameraId, off: null });
    // Seen working once, and not now.
    await w.t.run((ctx) =>
      ctx.db.patch(state, { firstPictureAt: undefined, changedAt: NOW - 5 * 86_400_000 }),
    );
    expect(await both(w, url)).toMatchObject({ did: 'have_it', cameraId, off: 'comes_back' });
  });

  test('one we never look at is off, and isn’t said to come back by itself', async () => {
    const w = await world();
    const channel = `youtube.com/channel/${CHANNEL}`;
    // Its channel is known and its stream isn't, so nothing looks for it.
    const source: Row['source'] = { kind: 'youtube', channelId: CHANNEL, matchWords: [] };
    const cameraId = await camera(w.t, { waterBodyId: w.mirror, source });
    expect(await both(w, channel)).toMatchObject({ cameraId, off: 'said_off' });
    await w.t.run((ctx) =>
      ctx.db.insert('lakeCamStates', { cameraId, lastSeenAt: NOW - 86_400_000 }),
    );
    expect(await both(w, channel)).toMatchObject({ cameraId, off: 'said_off' });
    // With words to look for it by, we do.
    await w.t.run((ctx) =>
      ctx.db.patch(cameraId, { source: { ...source, matchWords: ['mirror lake'] } }),
    );
    expect(await both(w, channel)).toMatchObject({ cameraId, off: 'comes_back' });
  });

  test('a link, by the picture it showed before, on whichever lake it is', async () => {
    const w = await world();
    const cameraId = await camera(w.t, {
      waterBodyId: w.other,
      pageUrl: PAGE,
      pageKey: 'library.example/webcam',
      pictureWas: 'https://library.example/cam.jpg',
      sourceKey: 'library.example/cam.jpg',
    });
    expect(await both(w, 'https://library.example/cam.jpg?1735800000')).toMatchObject({ cameraId });
    expect(await both(w, 'http://www.library.example/cam.jpg')).toEqual({
      did: 'have_it',
      cameraId,
      waterBodyId: w.other,
      otherLake: 'Lake Placid',
      off: null,
    });
  });

  test('by its page or channel on this lake only, since either can hold several cameras', async () => {
    const w = await world();
    const page = { pageUrl: PAGE, pageKey: 'library.example/webcam' };
    const elsewhere = await camera(w.t, { ...page, waterBodyId: w.other });
    expect(await w.check(PAGE)).toEqual({ did: 'new', looks: 'page' });
    // One kept on no lake may be of another on that page: staff see it's on file, and it stops nobody.
    await w.t.run((ctx) => ctx.db.patch(elsewhere, { waterBodyId: undefined }));
    expect(await w.check(PAGE)).toEqual({ did: 'new', looks: 'page' });
    await w.t.run((ctx) => ctx.db.patch(elsewhere, { waterBodyId: w.mirror }));
    expect(await both(w, PAGE)).toMatchObject({ did: 'have_it', cameraId: elsewhere, off: null });
    expect(await both(w, `${PAGE}?1735800000`)).toMatchObject({ cameraId: elsewhere });
    // Staff found it off, and nobody knows when it last worked.
    const saidOff = { at: NOW, byUserId: w.mod.id };
    await w.t.run((ctx) => ctx.db.patch(elsewhere, { saidOff }));
    expect(await both(w, PAGE)).toMatchObject({
      did: 'have_it',
      cameraId: elsewhere,
      off: 'said_off',
    });

    const stream = await camera(w.t, { ...STREAM, waterBodyId: w.other });
    const channel = `youtube.com/channel/${CHANNEL}`;
    expect(await w.check(channel)).toEqual({ did: 'new', looks: 'youtube' });
    await w.t.run((ctx) => ctx.db.patch(stream, { waterBodyId: w.mirror }));
    expect(await both(w, channel)).toMatchObject({ did: 'have_it', cameraId: stream });
  });

  test('one staff keep hidden is known, and nothing else is said of it', async () => {
    const w = await world();
    const url = 'https://library.example/cam.jpg';
    const still = {
      source: { kind: 'still', from: 'address', url } as const,
      sourceKey: 'library.example/cam.jpg',
    };
    const hidden = { reason: 'owner_wants_no_link', at: NOW } as const;
    const id = await camera(w.t, { ...still, waterBodyId: w.mirror, hidden });
    expect(await both(w, url)).toEqual({ did: 'known' });
    // Nor by a time its page put after it, which says no more than the address alone.
    for (const time of ['1735800000', 't=1735800000123']) {
      expect(await both(w, `${url}?${time}`)).toEqual({ did: 'known' });
    }
    // On no lake, or on one taken off the map: staff's alone too.
    await w.t.run((ctx) => ctx.db.patch(id, { hidden: undefined, waterBodyId: undefined }));
    expect(await both(w, url)).toEqual({ did: 'known' });
    await w.t.run(async (ctx) => {
      await ctx.db.patch(id, { waterBodyId: w.other });
      await ctx.db.patch(w.other, { removedAt: NOW });
      await syncMapRowOfBody(ctx, (await ctx.db.get(w.other)) as Doc<'waterBodies'>);
    });
    expect(await both(w, url)).toEqual({ did: 'known' });
    // One a skater can find is told of first.
    const shown = await camera(w.t, { ...still, waterBodyId: w.mirror, name: 'Again' });
    expect(await both(w, url)).toMatchObject({ did: 'have_it', cameraId: shown });
  });
});

describe('a stream that went up as a link to its channel', () => {
  const channel = { pageUrl: `https://www.youtube.com/channel/${CHANNEL}` };
  const row = { ...channel, pageKey: `youtube:channel/${CHANNEL}` };

  test('is one we have when it’s sent again, while it can’t play here', async () => {
    const w = await world();
    const cameraId = await camera(w.t, { ...row, waterBodyId: w.mirror });
    youTube([live({ embeddable: false })]);
    expect(await w.check(WATCH)).toMatchObject({ did: 'have_it', cameraId });
    // One that can play is more than the link we have, and another lake's channel link may be another stream.
    youTube([live()]);
    expect(await w.check(WATCH)).toEqual({ did: 'new', looks: 'plays' });
    await w.t.run((ctx) => ctx.db.patch(cameraId, { waterBodyId: w.other }));
    youTube([live({ embeddable: false })]);
    expect(await w.check(WATCH)).toEqual({ did: 'new', looks: 'link_only' });
  });

  test('is on file for staff, whichever lake it’s on', async () => {
    const w = await world();
    const cameraId = await camera(w.t, { ...row, waterBodyId: w.other });
    youTube([live()]);
    await w.send(WATCH);
    await w.lookUps();
    const requestId = (await w.requests())[0]?._id as Id<'waterBodyRequests'>;
    const read = await w.mod.as.query(api.lakeCamsAsks.suggestion, { requestId });
    expect(read?.onFile).toMatchObject([{ cameraId, waterBodyId: w.other }]);
  });
});

describe('sending one', () => {
  test('files a request in the Inbox with the place they gave, and no place they didn’t', async () => {
    const { t, send, requests, mirror, ana } = await world();
    const point = { lat: 44.51, lng: -73.02 };
    expect(
      await send('library.example/webcam', {
        name: '  The library  ',
        point,
        bearingDeg: 370,
        widthDeg: 40,
        note: ' On the roof ',
      }),
    ).toEqual({ did: 'sent' });
    await send('https://two.example/cam', { bearingDeg: 90 });
    const [first, second] = await requests();
    expect(first).toMatchObject({
      kind: 'suggest_camera',
      status: 'open',
      requesterId: ana.id,
      waterBodyId: mirror,
      coord: point,
      note: 'On the roof',
      nameKey: 'library.example/webcam',
      camera: { address: PAGE, name: 'The library', point, bearingDeg: 10, widthDeg: 40 },
    });
    expect(second?.camera).toEqual({ address: 'https://two.example/cam' });
    expect(second?.coord).toEqual({ lat: 44.5, lng: -73 });
    const items = await t.run((ctx) => ctx.db.query('inboxItems').collect());
    expect(items.map(({ kind, lane, facet, key }) => ({ kind, lane, facet, key }))).toEqual([
      {
        kind: 'request',
        lane: 'requests',
        facet: 'suggest_camera',
        key: `cam:${mirror}:library.example/webcam`,
      },
      {
        kind: 'request',
        lane: 'requests',
        facet: 'suggest_camera',
        key: `cam:${mirror}:two.example/cam`,
      },
    ]);
  });

  test('is refused for what isn’t a link, a place or a lake, and for too many words', async () => {
    const { t, send, requests, mirror } = await world();
    await expect(send('our cam')).rejects.toThrow(NOT_A_LINK);
    await expect(send(PAGE, { point: { lat: 99, lng: 0 } })).rejects.toThrow('a place on the map');
    await expect(send(PAGE, { note: 'x'.repeat(281) })).rejects.toThrow('280');
    await expect(send(PAGE, { name: 'x'.repeat(81) })).rejects.toThrow('80');
    await t.run(async (ctx) => {
      await ctx.db.patch(mirror, { removedAt: NOW });
      await syncMapRowOfBody(ctx, (await ctx.db.get(mirror)) as Doc<'waterBodies'>);
    });
    await expect(send(PAGE)).rejects.toThrow('isn’t on the map');
    expect(await requests()).toEqual([]);
  });

  test('the same link twice is one ask, however it’s typed; two people’s are one question', async () => {
    const { t, send, ben } = await world();
    await send(PAGE);
    await expect(send('http://www.library.example/webcam/')).rejects.toThrow(ALREADY_SENT);
    expect(await send(PAGE, {}, ben)).toEqual({ did: 'sent' });
    const items = await t.run((ctx) => ctx.db.query('inboxItems').collect());
    expect(items.map((i) => i.memberCount)).toEqual([2]);
  });

  test('so many may wait at once, and none of them uses up an ask for a lake', async () => {
    const { send, ana, mirror } = await world();
    for (let i = 0; i < MAX_OPEN_CAMERA_SUGGESTIONS_PER_USER; i++) {
      await send(`https://${i}.example/cam`);
    }
    await expect(send(PAGE)).rejects.toThrow(TOO_MANY_OPEN);
    const ask = { kind: 'takedown', coord: { lat: 44.5, lng: -73 }, waterBodyId: mirror } as const;
    await ana.as.mutation(api.corpusRequests.create, ask);
  });

  test('shares the day’s limit with every other request', async () => {
    const { t, send, ana } = await world();
    const stamps = Array.from({ length: LIMITS.corpusRequest.max }, () => NOW);
    await t.run((ctx) =>
      ctx.db.insert('personLimits', {
        profileId: ana.id,
        action: 'corpusRequest',
        stamps,
        expiresAt: NOW + LIMITS.corpusRequest.windowMs,
      }),
    );
    await expect(send(PAGE)).rejects.toThrow();
  });

  test('isn’t among what may be asked of a lake, nor the lake’s own asks', async () => {
    const { send, ana, mirror, requests, mod } = await world();
    for (const standing of ['active', 'dormant', 'removed', 'unlisted'] as const) {
      expect(requestKindsFor({ standing })).not.toContain('suggest_camera');
    }
    expect(REQUEST_KINDS).toContain('suggest_camera');
    await send(PAGE);
    const [request] = await requests();
    const requestId = request?._id as Id<'waterBodyRequests'>;
    expect(await ana.as.query(api.corpusRequests.listMineForBody, { waterBodyId: mirror })).toEqual(
      [],
    );
    expect(
      await ana.as.query(api.corpusRequests.openCountsForBody, { waterBodyId: mirror }),
    ).toEqual({});
    await expect(
      mod.as.mutation(api.corpusRequests.approve, { requestId, note: '' }),
    ).rejects.toThrow(APPROVED_BY_ADDING);
  });

  test('goes with its lake into the one that takes it in', async () => {
    const { t, send, requests, mirror, other, mod } = await world();
    await send(PAGE);
    await t.run(async (ctx) => {
      const [from, into] = [await ctx.db.get(mirror), await ctx.db.get(other)];
      await mergeBodyInto(ctx, {
        loser: from as Doc<'waterBodies'>,
        survivor: into as Doc<'waterBodies'>,
        actorId: mod.id,
        reason: 'One lake',
      });
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await requests())[0]?.waterBodyId).toBe(other);
    const items = await t.run((ctx) => ctx.db.query('inboxItems').collect());
    expect(items.map((i) => i.key)).toEqual([`cam:${other}:library.example/webcam`]);
  });
});

describe('what YouTube said of it', () => {
  test('is looked up once it’s sent, and gone at 28 days', async () => {
    const { t, send, requests, lookUps, mod } = await world();
    youTube([live()]);
    await send(WATCH);
    await lookUps();
    const [request] = await requests();
    const requestId = request?._id as Id<'waterBodyRequests'>;
    const read = () => mod.as.query(api.lakeCamsAsks.suggestion, { requestId });
    const said = {
      live: true,
      embeddable: true,
      channelId: CHANNEL,
      channelTitle: 'The Library',
      title: 'Mirror Lake, live',
    };
    expect((await read())?.youTube).toMatchObject(said);
    vi.setSystemTime(Date.now() + YOUTUBE_KEEP_MS - 1_000);
    expect((await read())?.youTube).toMatchObject(said);
    // Not shown from the moment it's due, and then erased.
    vi.setSystemTime(Date.now() + 2_000);
    expect((await read())?.youTube).toBeNull();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await requests())[0]?.camera).toEqual({ address: WATCH });
  });

  test('a later look has its own 28 days', async () => {
    const { t, send, requests, lookUps, mod } = await world();
    await send(WATCH);
    await lookUps();
    const [first] = await requests();
    const requestId = first?._id as Id<'waterBodyRequests'>;
    expect(first?.camera?.youTube).toEqual({ live: false, fetchedAt: expect.any(Number) });
    const was = first?.camera?.youTube?.fetchedAt as number;
    vi.setSystemTime(NOW + 86_400_000);
    youTube([live()]);
    await mod.as.action(api.lakeCamsAsks.lookAgain, { requestId });
    await t.mutation(internal.lakeCamsAsks.forgetLookUp, { requestId, fetchedAt: was });
    expect((await requests())[0]?.camera?.youTube?.live).toBe(true);
  });

  test('no answer changes nothing, and staff who asked are told', async () => {
    const { send, requests, lookUps, mod, ana } = await world();
    youTube('down');
    await send(WATCH);
    await lookUps();
    const [request] = await requests();
    const requestId = request?._id as Id<'waterBodyRequests'>;
    expect(request?.camera).toEqual({ address: WATCH });
    await expect(mod.as.action(api.lakeCamsAsks.lookAgain, { requestId })).rejects.toThrow(
      'didn’t answer',
    );
    await expect(ana.as.action(api.lakeCamsAsks.lookAgain, { requestId })).rejects.toThrow();
    await expect(ana.as.query(api.lakeCamsAsks.suggestion, { requestId })).rejects.toThrow();
  });

  test('staff are told why there’s nothing to ask, and a lost count doesn’t stop the look', async () => {
    const { send, requests, mod, ana, check } = await world();
    youTube([live()]);
    await send(WATCH);
    const requestId = (await requests())[0]?._id as Id<'waterBodyRequests'>;
    const again = () => mod.as.action(api.lakeCamsAsks.lookAgain, { requestId });
    vi.stubEnv('YOUTUBE_API_KEY', '');
    await expect(again()).rejects.toThrow('isn’t set up here');
    vi.stubEnv('YOUTUBE_API_KEY', 'not-a-real-key');
    await ana.as.mutation(api.corpusRequests.retract, { requestId });
    await expect(again()).rejects.toThrow('answered this one already');

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    counting.fails = true;
    expect(await check(WATCH)).toEqual({ did: 'new', looks: 'plays' });
    expect(warn).toHaveBeenCalled();
  });

  test('isn’t in the copy of their data a skater takes away', async () => {
    const { t, send, lookUps, ana } = await world();
    youTube([live()]);
    await send(WATCH);
    await lookUps();
    const all = JSON.stringify(await t.query(internal.dataExport.collect, { userId: ana.id }));
    expect(all).toContain(WATCH);
    expect(all).not.toContain('The Library');
  });
});

describe('somebody who leaves', () => {
  test('takes what they wrote with it, and the link and its place stay', async () => {
    const { t, ana, send, requests } = await world();
    const point = { lat: 44.51, lng: -73.02 };
    await send(PAGE, { point, name: 'My roof', note: 'Ask at the blue house' });
    const redact = async (final: boolean) => {
      let cursor: string | undefined;
      do {
        const from = cursor !== undefined ? { cursor } : {};
        const pass = await t.run((ctx) => redactAgedContent(ctx, ana.id, NOW, { final, ...from }));
        cursor = pass.cursor;
      } while (cursor !== undefined);
    };
    await redact(false);
    expect((await requests())[0]).toMatchObject({ note: 'Ask at the blue house' });
    await redact(true);
    const [request] = await requests();
    expect(request).not.toHaveProperty('note');
    expect(request?.camera).toEqual({ address: PAGE, point });
  });
});

describe('staff’s answer', () => {
  const FIELDS = {
    name: 'The library',
    source: { kind: 'link' as const },
    pageUrl: PAGE,
    permission: { basis: 'none_found_against' as const, lookedAt: NOW },
  };
  async function sent(address = PAGE) {
    const w = await world();
    await w.send(address);
    await w.send(address, {}, w.ben);
    vi.advanceTimersByTime(1_000);
    const [request] = await w.requests();
    const requestId = request?._id as Id<'waterBodyRequests'>;
    const approve = (extra: object = {}, who = w.mod) =>
      who.as.mutation(api.lakeCamsAsks.approveSuggestion, { requestId, ...FIELDS, ...extra });
    const cams = () => w.t.run((ctx) => ctx.db.query('lakeCams').collect());
    return { ...w, requestId, approve, cams };
  }

  test('yes adds it, placed by them, and answers everyone who sent it; undo takes it all back', async () => {
    const { t, mod, approve, cams, requests, mirror } = await sent();
    const point = { lat: 44.51, lng: -73.02 };
    const got = await approve({ placement: { point, bearingDeg: 180 } });
    const person = { from: 'person', byUserId: mod.id, at: Date.now() };
    expect(await cams()).toEqual([
      expect.objectContaining({
        _id: got.cameraId,
        name: 'The library',
        waterBodyId: mirror,
        addedByUserId: mod.id,
        pin: { point, placed: person },
        direction: { bearingDeg: 180, placed: person },
      }),
    ]);
    expect((await requests()).map((r) => r.status)).toEqual(['approved', 'approved']);
    const waiting = await t.run((ctx) => ctx.db.query('notificationQueue').collect());
    expect(waiting.length).toBe(2);
    expect(got).toMatchObject({ itemId: expect.any(String), undoable: true });

    await mod.as.mutation(api.undo.run, { actionId: got.actionId, reason: 'Wrong lake' });
    expect(await cams()).toEqual([]);
    expect((await requests()).map((r) => r.status)).toEqual(['open', 'open']);
  });

  test('can’t be yes to the picture of a camera that’s a link now, and says which it is', async () => {
    const url = 'https://library.example/cam.jpg';
    const { t, other, mod, approve, requestId } = await sent(`${url}?1735800000`);
    // It was sent in before staff made the camera a link.
    const cameraId = await camera(t, {
      name: 'The reading room',
      waterBodyId: other,
      pictureWas: url,
      sourceKey: 'library.example/cam.jpg',
    });
    for (const typed of [url, `${url}?1735800000`]) {
      await expect(
        approve({ source: { kind: 'still', from: 'address', url: typed } }),
      ).rejects.toThrow('We already have that camera: The reading room.');
    }
    const seen = await mod.as.query(api.lakeCamsAsks.suggestion, { requestId });
    expect(seen?.onFile).toMatchObject([{ cameraId }]);
  });

  test('yes makes it a contribution of everyone who sent it, on the day they did', async () => {
    const { t, mod, ana, ben, approve, requests, cams } = await sent();
    const week = () =>
      t.run(async (ctx) => [
        ...(await contributorsBetween(ctx, NOW - 1, NOW + 60_000, 100)).people,
      ]);
    const first = () => t.run((ctx) => firstContributionAt(ctx, ana.id));
    const sentAt = (await requests()).find((r) => r.requesterId === ana.id)?.createdAt as number;
    expect(await week()).toEqual([]);
    expect(await first()).toBeNull();
    vi.setSystemTime(NOW + 3 * 86_400_000);
    const { cameraId } = await approve();
    expect(new Set(await week())).toEqual(new Set([ana.id, ben.id]));
    expect(await first()).toBe(sentAt);
    // The owner has it taken down: the suggestion was still a good one.
    await mod.as.mutation(api.lakeCamsStaff.takeDown, { cameraId, how: 'asked' });
    expect((await cams())[0]?.ownerNo).toBeDefined();
    expect(await first()).toBe(sentAt);
  });

  test('a yes taken back, or a no, is nobody’s contribution', async () => {
    const { t, mod, ana, approve, requestId } = await sent();
    const first = () => t.run((ctx) => firstContributionAt(ctx, ana.id));
    const { actionId } = await approve();
    expect(await first()).not.toBeNull();
    await mod.as.mutation(api.undo.run, { actionId, reason: 'Wrong lake' });
    expect(await first()).toBeNull();
    await mod.as.mutation(api.corpusRequests.decline, { requestId, note: 'It shows a porch.' });
    expect(await first()).toBeNull();
  });

  test('ten still waiting don’t hide when somebody first contributed', async () => {
    const { t, send, ana, mirror } = await world();
    for (let i = 0; i < MAX_OPEN_CAMERA_SUGGESTIONS_PER_USER; i++) {
      await send(`https://library.example/cam-${i}`);
    }
    const ask = (createdAt: number) =>
      t.run((ctx) =>
        ctx.db.insert('waterBodyRequests', {
          kind: 'activate',
          status: 'open',
          requesterId: ana.id,
          waterBodyId: mirror,
          coord: { lat: 44.5, lng: -73 },
          createdAt,
        }),
      );
    await ask(NOW + 60_000);
    const first = () => t.run((ctx) => firstContributionAt(ctx, ana.id));
    expect(await first()).toBe(NOW + 60_000);
    // Only so many are passed over: then it can't be told.
    await t.run(async (ctx) => {
      for (let i = 0; i < PASSED_OVER; i++) {
        await ctx.db.insert('waterBodyRequests', {
          kind: 'suggest_camera',
          status: 'declined',
          requesterId: ana.id,
          waterBodyId: mirror,
          coord: { lat: 44.5, lng: -73 },
          createdAt: NOW - 1_000 + i,
        });
      }
    });
    expect(await first()).toBe('unknown');
  });

  test('a camera staff add by hand is nobody’s contribution', async () => {
    const { t, mod, mirror } = await world();
    await mod.as.mutation(api.lakeCamsStaff.add, { waterBodyId: mirror, ...FIELDS });
    expect(await t.run((ctx) => firstContributionAt(ctx, mod.id))).toBeNull();
  });

  test('the camera’s own row can’t be undone alone, which would leave them told it’s up', async () => {
    const { t, mod, approve, cams, requests } = await sent();
    const { actionId } = await approve();
    const added = await t.run(async (ctx) =>
      (await ctx.db.query('moderationActions').collect()).find((r) => r.action === 'add_lake_cam'),
    );
    const own = { actionId: added?._id as Id<'moderationActions'>, reason: 'Wrong lake' };
    await expect(mod.as.mutation(api.undo.run, own)).rejects.toThrow(ADDED_ON_REQUEST);
    expect(await cams()).toHaveLength(1);
    await mod.as.mutation(api.undo.run, { actionId, reason: 'Wrong lake' });
    expect(await cams()).toEqual([]);
    expect((await requests()).map((r) => r.status)).toEqual(['open', 'open']);
  });

  test('once the camera has changed, the yes can’t be taken back', async () => {
    const { mod, approve, cams, requests } = await sent();
    const { actionId, cameraId } = await approve();
    await mod.as.mutation(api.lakeCamsStaff.takeDown, { cameraId, how: 'asked' });
    await expect(mod.as.mutation(api.undo.run, { actionId, reason: 'Wrong lake' })).rejects.toThrow(
      'Something changed this since',
    );
    expect(await cams()).toHaveLength(1);
    expect((await requests()).map((r) => r.status)).toEqual(['approved', 'approved']);
  });

  test('no needs a note, which the skater reads, and adds nothing', async () => {
    const { mod, requestId, cams, requests } = await sent();
    await expect(
      mod.as.mutation(api.corpusRequests.decline, { requestId, note: ' ' }),
    ).rejects.toThrow('Say why');
    await mod.as.mutation(api.corpusRequests.decline, { requestId, note: 'It shows a porch.' });
    expect(await cams()).toEqual([]);
    expect(await requests()).toEqual([
      expect.objectContaining({ status: 'declined', decisionNote: 'It shows a porch.' }),
      expect.objectContaining({ status: 'declined', decisionNote: 'It shows a porch.' }),
    ]);
  });

  test('an owner’s no stands: the yes is refused, and nothing on their camera moves', async () => {
    const { t, mod, requestId, approve, cams, requests, other } = await sent(WATCH);
    const id = await camera(t, {
      ...STREAM,
      waterBodyId: other,
      name: 'Their cam',
      ownerNo: { how: 'asked', at: NOW },
    });
    const was = await t.run((ctx) => ctx.db.get(id));
    const source = { kind: 'youtube' as const, channelId: CHANNEL, matchWords: ['mirror lake'] };
    await expect(approve({ source })).rejects.toThrow('We already have that camera: Their cam');
    await expect(
      approve({ source: { ...source, matchWords: ['mirror lake', 'roof'] } }),
    ).rejects.toThrow('The owner of Their cam said no');
    expect(await cams()).toEqual([was]);
    expect((await requests()).every((r) => r.status === 'open')).toBe(true);

    youTube([live()]);
    await mod.as.action(api.lakeCamsAsks.lookAgain, { requestId });
    const read = await mod.as.query(api.lakeCamsAsks.suggestion, { requestId });
    expect(read?.onFile).toEqual([
      { cameraId: id, name: 'Their cam', waterBodyId: other, saidNo: true, hidden: false },
    ]);
    // As a link it may go up: no picture, no player.
    await approve({ pageUrl: PAGE });
    expect((await cams()).map((c) => c.source.kind)).toEqual(['youtube', 'link']);
  });

  test.each([
    ['whose owner said no', { ownerNo: { how: 'asked', at: NOW } }, ' Its owner said no'],
    ['staff hid', { hidden: { reason: 'owner_wants_no_link', at: NOW } }, ' It’s hidden'],
  ] as const)('a picture %s is still that with a time after its address', async (_, row, why) => {
    const url = 'https://library.example/cam.jpg';
    const timed = `${url}?1735800000`;
    const { t, mod, requestId, approve, cams, other } = await sent(timed);
    const id = await camera(t, {
      name: 'Their cam',
      waterBodyId: other,
      source: { kind: 'still', from: 'address', url },
      sourceKey: 'library.example/cam.jpg',
      ...row,
    });
    const read = await mod.as.query(api.lakeCamsAsks.suggestion, { requestId });
    expect(read?.onFile).toMatchObject([{ cameraId: id }]);
    const was = await cams();
    for (const typed of [url, timed]) {
      const source = { kind: 'still', from: 'address', url: typed } as const;
      await expect(approve({ source })).rejects.toThrow(
        `We already have that camera: Their cam.${why}`,
      );
    }
    expect(await cams()).toEqual(was);
  });

  test('a pin one of them placed is read, whoever asked last', async () => {
    const { t, mod, send, ana, ben, requests, mirror } = await world();
    const point = { lat: 44.51, lng: -73.02 };
    await send(PAGE, { point, bearingDeg: 90 });
    await send(PAGE, {}, ben);
    const [first, last] = await requests();
    const read = () =>
      mod.as.query(api.lakeCamsAsks.suggestion, {
        requestId: last?._id as Id<'waterBodyRequests'>,
      });
    expect((await read())?.placed).toEqual({ requestId: first?._id, point, bearingDeg: 90 });
    // Answered, it still says whose pin it went up with; asked for again, it's a new question.
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('waterBodyRequests').collect())
        await ctx.db.patch(r._id, { status: 'approved', decidedAt: NOW });
    });
    expect((await read())?.placed?.requestId).toBe(first?._id);
    await t.run((ctx) =>
      ctx.db.patch(last?._id as Id<'waterBodyRequests'>, { decidedAt: NOW + 1 }),
    );
    expect((await read())?.placed).toBeNull();
    // One taken back says nothing.
    const other = 'https://two.example/cam';
    const args = { waterBodyId: mirror, address: other };
    await ana.as.mutation(api.lakeCamsAsks.suggest, { ...args, point });
    await ben.as.mutation(api.lakeCamsAsks.suggest, args);
    const [anas, bens] = (await requests()).filter((r) => r.camera?.address === other);
    await ana.as.mutation(api.corpusRequests.retract, {
      requestId: anas?._id as Id<'waterBodyRequests'>,
    });
    const requestId = bens?._id as Id<'waterBodyRequests'>;
    expect((await mod.as.query(api.lakeCamsAsks.suggestion, { requestId }))?.placed).toBeNull();
  });

  test('it goes up on the lake it was asked for, whatever else is sent', async () => {
    const { approve, cams, mirror, other } = await sent();
    await approve({ waterBodyId: other });
    expect((await cams()).map((c) => c.waterBodyId)).toEqual([mirror]);
  });

  test('one whose site forbids it goes up as a link, and never a picture', async () => {
    const { t, approve, mirror } = await sent();
    await approve({
      source: { kind: 'still', from: 'address', url: 'https://library.example/cam.jpg' },
      permission: { basis: 'link_only', lookedAt: NOW, evidence: 'Their terms' },
    });
    const { cams } = await t.query(api.lakeCams.listForBody, { waterBodyId: mirror });
    expect(cams.map((c) => c.shows)).toEqual([{ as: 'link', url: PAGE }]);
  });

  test('is a moderator’s to give, once, and not for a camera they sent in themselves', async () => {
    const { t, ana, mod, send, approve, requests, requestId } = await sent();
    await expect(approve({}, ana)).rejects.toThrow();
    const own = 'https://own.example/cam';
    await send(own, {}, mod);
    const mine = (await requests()).find((r) => r.requesterId === mod.id);
    await expect(
      mod.as.mutation(api.lakeCamsAsks.approveSuggestion, {
        requestId: mine?._id as Id<'waterBodyRequests'>,
        ...FIELDS,
      }),
    ).rejects.toThrow();
    await ana.as.mutation(api.corpusRequests.retract, { requestId });
    await expect(approve()).rejects.toThrow(WITHDRAWN_BY_ASKER);
    const left = (await requests()).find((r) => r.status === 'open' && r.requesterId !== mod.id);
    const last = { requestId: left?._id as Id<'waterBodyRequests'>, ...FIELDS };
    await mod.as.mutation(api.lakeCamsAsks.approveSuggestion, last);
    await expect(mod.as.mutation(api.lakeCamsAsks.approveSuggestion, last)).rejects.toThrow(
      DECIDED_REFUSAL,
    );
    const lakeAsk = await t.run((ctx) =>
      ctx.db.insert('waterBodyRequests', {
        kind: 'activate',
        status: 'open',
        requesterId: ana.id,
        coord: { lat: 44.5, lng: -73 },
        createdAt: NOW,
      }),
    );
    await expect(
      mod.as.mutation(api.lakeCamsAsks.approveSuggestion, { ...last, requestId: lakeAsk }),
    ).rejects.toThrow('isn’t about a camera');
    expect(await mod.as.query(api.lakeCamsAsks.suggestion, { requestId: lakeAsk })).toBeNull();
  });

  test('reads the link, where they put it and what we have of it', async () => {
    const { t, mod, requestId, mirror } = await sent();
    const read = () => mod.as.query(api.lakeCamsAsks.suggestion, { requestId });
    expect(await read()).toEqual({
      requestId,
      waterBodyId: mirror,
      address: PAGE,
      youTubeLink: null,
      name: null,
      placed: null,
      youTube: null,
      onFile: [],
    });
    const cameraId = await camera(t, { pageUrl: PAGE, pageKey: 'library.example/webcam' });
    expect((await read())?.onFile).toMatchObject([{ cameraId, waterBodyId: null }]);
    await t.run(async (ctx) => {
      const row = (await ctx.db.get(requestId)) as Doc<'waterBodyRequests'>;
      const point = { lat: 44.5, lng: -73 };
      await ctx.db.patch(requestId, {
        camera: { ...row.camera, address: PAGE, point, bearingDeg: 5, widthDeg: 50 },
      });
    });
    expect((await read())?.placed).toEqual({
      requestId,
      point: { lat: 44.5, lng: -73 },
      bearingDeg: 5,
      widthDeg: 50,
    });
  });
});
