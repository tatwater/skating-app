// @vitest-environment node
import { type CameraSource, MAX_IMAGE_BYTES, SAME_HOST_GAP_MS } from '@skating/core';
import fc from 'fast-check';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { addressPicture, camerasOnline, HostGap, picturesOf, SnapshotReader } from './pictures';
import type { Ask, Got } from './request';

const askFor = vi.hoisted(() => vi.fn<(url: string, ask: Ask) => Promise<Got>>());
vi.mock('./request', () => ({ askFor }));
beforeEach(() => void askFor.mockReset());

type Still = Extract<CameraSource, { kind: 'still' }>;
const bytesOf = (text: string) => new Uint8Array(Buffer.from(text));
const ok = (text: string, extra: object = {}): Got => ({
  ok: true,
  bytes: bytesOf(text),
  ...extra,
});
const asked = () => askFor.mock.calls.map(([url]) => url);

test('an address is asked for a picture, and its server’s time for it is not believed', async () => {
  askFor.mockResolvedValue(ok('pic', { lastModified: 5, movedTo: 'https://new.example/' }));
  const got = await addressPicture('https://cams.example/a.jpg');
  expect(got).toEqual({ ok: true, bytes: bytesOf('pic'), movedTo: 'https://new.example/' });
  const ask = askFor.mock.calls[0]?.[1] as Ask;
  expect(ask.maxBytes).toBe(MAX_IMAGE_BYTES);
  expect(['image/jpeg', '', 'application/octet-stream'].every(ask.takes)).toBe(true);
  expect(['text/html', 'application/json', 'video/mp4'].some(ask.takes)).toBe(false);
  askFor.mockResolvedValue({ ok: false, why: 'timed_out' });
  expect(await addressPicture('https://cams.example/a.jpg')).toEqual({
    ok: false,
    why: 'timed_out',
  });
});

describe('USGS', () => {
  const source: Still = { kind: 'still', from: 'usgs', cameraId: 'NY_Port_Henry' };
  const TAKEN = Date.UTC(2027, 0, 1, 17);
  const row = { camId: 'NY_Port_Henry', hideCam: false, newestImageDT: '2027-01-01T17:00:00Z' };
  const from = async (list: Got, picture: Got = ok('pic')) => {
    askFor.mockReset();
    askFor.mockResolvedValueOnce(list).mockResolvedValueOnce(picture);
    return (await picturesOf([source]))[0];
  };

  test('gives the older of its two times, and asks only the two addresses we know', async () => {
    const list = ok(JSON.stringify([{ camId: 'other' }, row]));
    expect(await from(list, ok('pic', { lastModified: TAKEN + 9 }))).toMatchObject({
      takenAt: TAKEN,
    });
    expect(asked()).toEqual([
      'https://api.waterdata.usgs.gov/nims/v0/cameras?camId=NY_Port_Henry',
      'https://usgs-nims-images.s3.amazonaws.com/720/NY_Port_Henry/NY_Port_Henry_newest.jpg',
    ]);
    expect(askFor.mock.calls[0]?.[1].takes('application/json')).toBe(true);
    expect(await from(list, ok('pic', { lastModified: TAKEN - 9 }))).toMatchObject({
      takenAt: TAKEN - 9,
    });
    const undated = ok(JSON.stringify([{ camId: 'NY_Port_Henry' }]));
    expect(await from(undated)).toEqual({ ok: true, bytes: bytesOf('pic') });
  });

  test('is off when USGS hides it or doesn’t know it, and its picture isn’t asked for', async () => {
    for (const rows of [[{ ...row, hideCam: true }], [], {}]) {
      expect(await from(ok(JSON.stringify(rows)))).toEqual({ ok: false, why: 'feed_says_off' });
      expect(askFor).toHaveBeenCalledTimes(1);
    }
  });

  test('failures are failures', async () => {
    expect(await from({ ok: false, why: 'refused' })).toEqual({ ok: false, why: 'refused' });
    expect(await from(ok('<html>'))).toEqual({ ok: false, why: 'no_answer' });
    const list = ok(JSON.stringify([row]));
    expect(await from(list, { ok: false, why: 'too_big' })).toEqual({ ok: false, why: 'too_big' });
  });
});

const status = (id: string, word = 'Device Online', blackout = 'false') =>
  `<cctvStatus id="${id}" netId="Vermont"><name>x</name><status>${word}</status><blackout>${blackout}</blackout></cctvStatus>`;
const snapshot = (id: string, picture: string) =>
  `<cctvSnapshot id="${id}" netId="Vermont"><name>x</name><fileType>JPG</fileType><snippet>${Buffer.from(picture).toString('base64')}</snippet></cctvSnapshot>`;
const road = (id: string): Still => ({
  kind: 'still',
  from: 'vermont_roads',
  netId: 'Vermont',
  id,
});

describe('a road feed', () => {
  /** Answers the status list, then sends the pictures to the reader in pieces. */
  const feed = (list: Got, pictures: string, then: Got = ok('')) => {
    askFor.mockResolvedValueOnce(list);
    askFor.mockImplementationOnce(async (_url, ask) => {
      for (let i = 0; i < pictures.length; i += 7) {
        if (ask.sink?.(Buffer.from(pictures.slice(i, i + 7))) === false) return ok('');
      }
      return then;
    });
  };

  test('one visit answers for every camera asked about, in order', async () => {
    feed(
      ok(
        status('A') +
          status('B &amp; C') +
          status('OFF', 'Offline') +
          status('DARK', 'Device Online', 'true'),
      ),
      `<all>${snapshot('Z', 'zz')}${snapshot('B &amp; C', 'bee')}${snapshot('A', 'ay')}</all>`,
    );
    const ids = ['A', 'OFF', 'B & C', 'DARK', 'GONE'];
    expect(await picturesOf(ids.map(road))).toEqual([
      { ok: true, bytes: bytesOf('ay') },
      { ok: false, why: 'feed_says_off' },
      { ok: true, bytes: bytesOf('bee') },
      { ok: false, why: 'feed_says_off' },
      { ok: false, why: 'feed_says_off' },
    ]);
    expect(asked().map((url) => new URL(url).search)).toEqual([
      '?networks=Vermont&dataTypes=cctvStatusData',
      '?networks=Vermont&dataTypes=cctvSnapshotData',
    ]);
    expect(
      askFor.mock.calls.every(([, ask]) => ask.takes('text/xml') && !ask.takes('text/html')),
    ).toBe(true);
  });

  test('the 15.7 MB aren’t asked for when none of ours is on, or the list fails', async () => {
    askFor.mockResolvedValue(ok(status('Z')));
    expect(await picturesOf([road('A')])).toEqual([{ ok: false, why: 'feed_says_off' }]);
    askFor.mockResolvedValue({ ok: false, why: 'timed_out' });
    expect(await picturesOf([road('A')])).toEqual([{ ok: false, why: 'timed_out' }]);
    expect(askFor).toHaveBeenCalledTimes(2);
  });

  test('a feed that breaks off keeps what arrived whole', async () => {
    feed(ok(status('A') + status('B')), snapshot('A', 'ay') + snapshot('B', 'bee').slice(0, -30), {
      ok: false,
      why: 'no_answer',
    });
    expect(await picturesOf([road('A'), road('B')])).toEqual([
      { ok: true, bytes: bytesOf('ay') },
      { ok: false, why: 'no_answer' },
    ]);
  });

  test('a list with entries that say nothing', () => {
    expect([...camerasOnline('<cctvStatus netId="V"></cctvStatus>junk')]).toEqual([]);
  });

  test('reads the same pictures however the feed is cut up', () => {
    const wanted = new Set(['A', 'C']);
    const text = `<?xml?>${snapshot('A', 'ay')}<cctvSnapshot netId="x"></cctvSnapshot>${snapshot('B', 'b'.repeat(50))}${snapshot('C', 'sea')}${snapshot('D', 'd')}`;
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 60 }), { minLength: 1 }), (sizes) => {
        const reader = new SnapshotReader(wanted);
        let more = true;
        for (let at = 0, i = 0; at < text.length && more; i++) {
          const size = sizes[i % sizes.length] as number;
          more = reader.read(Buffer.from(text.slice(at, at + size)));
          at += size;
        }
        expect(more).toBe(false);
        expect([...reader.pictures]).toEqual([
          ['A', bytesOf('ay')],
          ['C', bytesOf('sea')],
        ]);
      }),
    );
  });

  test('a picture too big to keep is left, and the next one read', () => {
    const reader = new SnapshotReader(new Set(['A', 'B']));
    reader.read(Buffer.from('<cctvSnapshot id="A"><snippet>'));
    const chunk = Buffer.alloc(4 * 1024 * 1024, 65);
    for (let i = 0; i < 4; i++) reader.read(chunk);
    reader.read(Buffer.from(`</snippet></cctvSnapshot>${snapshot('B', 'bee')}`));
    expect([...reader.pictures]).toEqual([['B', bytesOf('bee')]]);
  });

  test('a picture with nothing in it is empty, and the next look’s rule calls it blank', () => {
    const reader = new SnapshotReader(new Set(['A']));
    reader.read(Buffer.from('<cctvSnapshot id="A"></cctvSnapshot>'));
    expect(reader.pictures.get('A')).toEqual(new Uint8Array());
  });
});

test('two requests to one owner’s server are kept apart, and only those', async () => {
  let now = 1_000;
  const wait = vi.fn(async (ms: number) => {
    now += ms;
  });
  const gap = new HostGap(wait, () => now);
  const at = (url: string): Still => ({ kind: 'still', from: 'address', url });
  expect(await gap.ready(at('https://a.example/1.jpg'))).toBe(false);
  gap.asked(at('https://a.example/1.jpg'));
  now += 1_000;
  expect(await gap.ready(at('https://b.example/1.jpg'))).toBe(false);
  expect(await gap.ready(at('https://a.example/2.jpg'))).toBe(true);
  expect(wait.mock.calls).toEqual([[SAME_HOST_GAP_MS - 1_000]]);
  gap.asked(road('A'));
  expect(await gap.ready(road('B'))).toBe(false);
  const real = new HostGap();
  vi.useFakeTimers();
  real.asked(at('nonsense'));
  const ready = real.ready(at('nonsense'));
  await vi.advanceTimersByTimeAsync(SAME_HOST_GAP_MS);
  expect(await ready).toBe(true);
  vi.useRealTimers();
});
