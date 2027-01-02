import fc from 'fast-check';
import { describe, expect, test, vi } from 'vitest';
import {
  channelVideos,
  heldStream,
  type LiveStream,
  liveAmong,
  matchStreams,
  searchLive,
  type YouTubeSource,
} from './youtube';

const KEY = 'not-a-real-key';
const call = { key: KEY, standIn: null };
const CHANNEL = `UC${'a'.repeat(22)}`;
const ID = 'jB4Iwn2GJS4';
const OTHER = 'aaaaaaaaaaa';
const item = (extra: Record<string, unknown> = {}) => ({
  id: ID,
  snippet: {
    title: 'Echo Center',
    channelId: CHANNEL,
    channelTitle: 'The Echo',
    liveBroadcastContent: 'live',
  },
  status: { embeddable: true, madeForKids: false },
  liveStreamingDetails: {},
  ...extra,
});
const answer = (body: unknown, status = 200) => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json(body as object, { status }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
const stream = (extra: Partial<LiveStream> = {}): LiveStream => ({
  videoId: ID,
  title: 'Echo Center',
  channelId: CHANNEL,
  embeddable: true,
  ...extra,
});
const source = (...matchWords: string[]): YouTubeSource => ({
  kind: 'youtube',
  channelId: CHANNEL,
  matchWords,
});

describe('asking about the streams we hold', () => {
  test('a name of any length or make is kept as plain text, and no longer than a name is', async () => {
    const title = `<img src=x onerror=alert(1)>${'x'.repeat(5_000)}`;
    const snippet = { ...item().snippet, title, channelTitle: title };
    answer({ items: [item({ snippet })] });
    const got = await liveAmong(call, [ID]);
    const [live] = got.ok ? got.found : [];
    expect(live?.title).toBe(title.slice(0, 200));
    expect(live?.channelTitle).toBe(title.slice(0, 200));
  });

  test('one call, the key in a header and never in the address', async () => {
    const fetch = answer({ items: [item()] });
    expect(await liveAmong(call, [ID, OTHER])).toEqual({
      ok: true,
      found: [{ ...stream(), channelTitle: 'The Echo', madeForKids: false }],
    });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).not.toContain(KEY);
    expect(init.headers).toEqual({ 'X-Goog-Api-Key': KEY });
    // A redirect would take the key along.
    expect(init.redirect).toBe('error');
    expect(new URL(url).pathname).toBe('/youtube/v3/videos');
    expect(new URL(url).searchParams.get('id')).toBe(`${ID},${OTHER}`);
  });

  test('one that ended, hasn’t begun, or says nothing we can use isn’t live', async () => {
    const { snippet } = item();
    const items = [
      item({ liveStreamingDetails: { actualEndTime: '2027-01-01T00:00:00Z' } }),
      item({ snippet: { ...snippet, liveBroadcastContent: 'upcoming' } }),
      item({ snippet: { ...snippet, title: undefined } }),
      item({ id: 'short' }),
      item({ id: 7 }),
      {},
      null,
      'x',
    ];
    answer({ items });
    expect(await liveAmong(call, [ID])).toEqual({ ok: true, found: [] });
  });

  test('anything unsaid about embedding is no', async () => {
    answer({
      items: [item({ status: undefined, snippet: { ...item().snippet, channelTitle: 1 } })],
    });
    expect(await liveAmong(call, [ID])).toEqual({
      ok: true,
      found: [stream({ embeddable: false })],
    });
  });

  test('an answer we didn’t get is a failure, never “no such stream”', async () => {
    answer({}, 403);
    expect(await liveAmong(call, [ID])).toEqual({ ok: false, failure: { status: 403 } });
    answer({ error: 'x' });
    expect(await liveAmong(call, [ID])).toEqual({ ok: false, failure: { empty: true } });
    const error = new Error('down');
    vi.stubGlobal('fetch', async () => {
      throw error;
    });
    expect(await searchLive(call, CHANNEL)).toEqual({ ok: false, failure: { error } });
  });
});

test('a channel’s own list: its uploads, a page at a time, ids alone', async () => {
  const fetch = answer({
    items: [{ contentDetails: { videoId: ID } }, { contentDetails: {} }, {}],
    nextPageToken: 'more',
  });
  expect(await channelVideos(call, CHANNEL, 'here')).toEqual({
    ok: true,
    found: [ID],
    next: 'more',
  });
  const url = new URL(fetch.mock.calls[0]?.[0] as string);
  expect(url.pathname).toBe('/youtube/v3/playlistItems');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    part: 'contentDetails',
    playlistId: `UU${CHANNEL.slice(2)}`,
    maxResults: '50',
    pageToken: 'here',
  });
  // A channel with nothing on it has no list. Any other failure is one.
  answer({}, 404);
  expect(await channelVideos(call, CHANNEL)).toEqual({ ok: true, found: [] });
  answer({}, 403);
  expect(await channelVideos(call, CHANNEL)).toEqual({ ok: false, failure: { status: 403 } });
});

test('a search asks for a channel’s live streams, and reads only their ids', async () => {
  const fetch = answer({
    items: [{ id: { videoId: ID } }, { id: {} }, {}, { id: { videoId: 'x' } }],
  });
  const local = { key: KEY, standIn: 'http://127.0.0.1:9' };
  expect(await searchLive(local, CHANNEL)).toEqual({ ok: true, found: [ID] });
  const url = new URL(fetch.mock.calls[0]?.[0] as string);
  expect(url.pathname).toBe('/www.googleapis.com/youtube/v3/search');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    part: 'id',
    channelId: CHANNEL,
    type: 'video',
    eventType: 'live',
    maxResults: '50',
  });
});

describe('whose stream it is', () => {
  test('a held one is ours only while its channel and title still say so', () => {
    const held = (s: LiveStream) => heldStream(source('echo'), ID, [s]).found;
    expect(held(stream())).toBe('live');
    expect(held(stream({ embeddable: false }))).toBe('no_embed');
    expect(held(stream({ title: 'Something else' }))).toBe('dark');
    expect(held(stream({ channelId: 'another' }))).toBe('dark');
    expect(held(stream({ videoId: OTHER }))).toBe('dark');
  });

  test('two streams for one camera, or two cameras for one stream, are never picked between', () => {
    const live = [
      stream({ title: 'Birches Cam 1' }),
      stream({ videoId: OTHER, title: 'Birches Cam 2' }),
    ];
    const found = (...sources: YouTubeSource[]) => matchStreams(sources, live).map((m) => m.found);
    expect(found(source('birches', 'cam 1'), source('birches', 'cam 2'))).toEqual(['live', 'live']);
    expect(found(source('birches'))).toEqual(['unclear']);
    expect(found(source('cam 1'), source('birches', 'cam 1'))).toEqual(['unclear', 'unclear']);
    expect(found(source('elsewhere'))).toEqual(['dark']);
    expect(found({ ...source(), onlyStream: true })).toEqual(['unclear']);
  });

  test('whatever is live, no stream is ever given to two cameras', () => {
    const words = fc.subarray(['north', 'south', 'cam', 'bay'], { minLength: 1 });
    fc.assert(
      fc.property(
        fc.array(words, { maxLength: 5 }),
        fc.array(words, { maxLength: 5 }),
        (cams, titles) => {
          const live = titles.map((t, i) =>
            stream({ videoId: String(i).padStart(11, 'a'), title: t.join(' ') }),
          );
          const given = matchStreams(
            cams.map((c) => source(...c)),
            live,
          ).flatMap((m) => ('stream' in m ? [m.stream.videoId] : []));
          expect(new Set(given).size).toBe(given.length);
        },
      ),
    );
  });
});
