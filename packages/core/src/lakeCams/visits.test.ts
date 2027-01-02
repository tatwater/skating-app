import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CameraSource } from './address';
import {
  DEFAULT_CHECK_EVERY_MS,
  LOOK_TAKES_MS,
  MAX_CHECK_EVERY_MS,
  MAX_SEARCH_WAIT_MS,
  MIN_CHECK_EVERY_MS,
  ROAD_FEED_EVERY_MS,
  SAME_HOST_GAP_MS,
  SEARCH_WAIT_MS,
  TINY_PICTURE_BYTES,
} from './settings';
import {
  checkEveryMs,
  isBeingChecked,
  isChecked,
  looksBlank,
  nextVisitAt,
  searchWaitMs,
  serverFreeAt,
  sharedVisitKey,
  turnedAwayAfter,
  visitEveryMs,
  visitHost,
  youTubeDataIsDue,
} from './visits';

const DAY = 86_400_000;
const NOW = Date.UTC(2027, 0, 1, 17);

const still: CameraSource = { kind: 'still', from: 'address', url: 'https://a.com/b.jpg' };
const road: CameraSource = { kind: 'still', from: 'vermont_roads', netId: 'Vermont', id: 'US-2' };
const stream: CameraSource = { kind: 'youtube', channelId: 'UC1', matchWords: ['cam 1'] };

describe('visits to an owner', () => {
  it('come at staff’s pace, else no faster than the picture changes or the default', () => {
    expect(checkEveryMs({ source: still })).toBe(DEFAULT_CHECK_EVERY_MS);
    expect(checkEveryMs({ source: road })).toBe(ROAD_FEED_EVERY_MS);
    expect(checkEveryMs({ source: still, expectedEveryMs: 60_000 })).toBe(DEFAULT_CHECK_EVERY_MS);
    expect(checkEveryMs({ source: still, expectedEveryMs: 3_600_000 })).toBe(3_600_000);
    expect(checkEveryMs({ source: still, expectedEveryMs: 3_600_000, checkEveryMs: 1 })).toBe(
      MIN_CHECK_EVERY_MS,
    );
    expect(checkEveryMs({ source: still, checkEveryMs: 99 * DAY })).toBe(MAX_CHECK_EVERY_MS);
    // One road camera's visit fetches its whole state, so none may hurry it.
    expect(checkEveryMs({ source: road, checkEveryMs: 1 })).toBe(ROAD_FEED_EVERY_MS);
    expect(checkEveryMs({ source: still, checkEveryMs: Number.NaN })).toBe(DEFAULT_CHECK_EVERY_MS);
  });
  it('are never two in one interval', () => {
    expect(nextVisitAt(undefined, { source: still }, NOW)).toBeNull();
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3 * DAY }),
        fc.integer({ min: 0, max: DAY }),
        (ago, every) => {
          const camera = { source: still, checkEveryMs: every };
          const next = nextVisitAt(NOW - ago, camera, NOW);
          expect(next === null).toBe(ago >= checkEveryMs(camera));
        },
      ),
    );
  });
  it('are twice as far apart each time a server turns us away, up to a day', () => {
    const MIN = 60_000;
    const next = (turnedAway: number, every?: number) =>
      (nextVisitAt(NOW, { source: still, checkEveryMs: every }, NOW, turnedAway) as number) - NOW;
    expect([0, 1, 2, 3, 7].map((n) => next(n))).toEqual([10, 20, 40, 80, 1280].map((m) => m * MIN));
    expect([8, 9, 5_000].map((n) => next(n))).toEqual([DAY, DAY, DAY]);
    expect(next(1, 30 * MIN)).toBe(60 * MIN);
    expect(next(3, DAY)).toBe(DAY);
    expect(nextVisitAt(NOW - 20 * MIN, { source: still }, NOW, 1)).toBeNull();
  });
  it('are never closer than its own pace, nor more than a day apart, however often it says no', () => {
    fc.assert(
      fc.property(fc.nat({ max: 5_000 }), fc.integer({ min: 0, max: 2 * DAY }), (times, every) => {
        const camera = { source: still, checkEveryMs: every };
        const wait = visitEveryMs(camera, times);
        expect(wait).toBeGreaterThanOrEqual(checkEveryMs(camera));
        expect(wait).toBeLessThanOrEqual(DAY);
        expect(visitEveryMs(camera, times + 1)).toBeGreaterThanOrEqual(wait);
      }),
    );
  });
  it('slow down only for a server that turns us away, and only a picture ends that', () => {
    const counted = (...looks: Parameters<typeof turnedAwayAfter>[1][]) =>
      looks.reduce<number>((n, look) => turnedAwayAfter(n, look), 0);
    const no = 'turned_away' as const;
    expect(counted(no, no, 'timed_out', no)).toBe(3);
    expect(counted(no, no, undefined)).toBe(0);
    expect(counted(no, no, 'feed_says_off', no)).toBe(3);
    for (const other of ['timed_out', 'no_answer', 'refused'] as const) {
      expect(counted(...Array.from({ length: 20 }, () => other))).toBe(0);
    }
  });
  it('are never made for a link, a picture robots may not fetch, or a stream we have no words for', () => {
    expect([still, road, stream].map(isChecked)).toEqual([true, true, true]);
    expect(isChecked({ kind: 'link' })).toBe(false);
    expect(isChecked({ ...still, robotsDisallowed: true } as CameraSource)).toBe(false);
    expect(isChecked({ ...stream, matchWords: [] } as CameraSource)).toBe(false);
  });
  it('are shared by a road feed’s cameras, and by nothing else', () => {
    expect([road, still, stream].map(sharedVisitKey)).toEqual([
      'vermont_roads:vermont',
      null,
      null,
    ]);
    expect(sharedVisitKey({ ...road, netId: ' vermont' } as CameraSource)).toBe(
      sharedVisitKey(road),
    );
  });
});

it('a channel that stays dark is searched for less and less, and at least twice a day', () => {
  expect([0, 1, 2, 3, 50].map(searchWaitMs)).toEqual([
    SEARCH_WAIT_MS,
    SEARCH_WAIT_MS,
    2 * SEARCH_WAIT_MS,
    4 * SEARCH_WAIT_MS,
    MAX_SEARCH_WAIT_MS,
  ]);
});

it('YouTube’s data is due inside its 30 days, and whenever its time can’t be told', () => {
  expect(youTubeDataIsDue(NOW - 27 * DAY, NOW)).toBe(false);
  expect(youTubeDataIsDue(NOW - 29 * DAY, NOW)).toBe(true);
  expect(youTubeDataIsDue(NOW + 1, NOW)).toBe(true);
  expect(youTubeDataIsDue(Number.NaN, NOW)).toBe(true);
});

it('a tiny file is taken for blank', () => {
  expect(looksBlank(0)).toBe(true);
  expect(looksBlank(TINY_PICTURE_BYTES - 1)).toBe(true);
  expect(looksBlank(TINY_PICTURE_BYTES)).toBe(false);
  expect(looksBlank(Number.NaN)).toBe(true);
});

describe('turns at one server', () => {
  const at = (url: string) => ({ kind: 'still', from: 'address', url }) as const;
  it('go by the host, and leave out what’s built to be asked', () => {
    expect(visitHost(at('https://cams.example:183/a.jpg'))).toBe('cams.example');
    expect(visitHost(at('nonsense'))).toBeNull();
    expect(visitHost({ kind: 'still', from: 'usgs', cameraId: 'NY' })).toBeNull();
    expect(visitHost({ kind: 'link' })).toBeNull();
  });
  it('are never closer than the gap, however the presses fall', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(30_000), { maxLength: 40 }), (waits) => {
        const visits: number[] = [];
        let now = NOW;
        for (const wait of waits) {
          now += wait;
          const turn = serverFreeAt(visits, now);
          expect(turn).toBeGreaterThanOrEqual(now);
          for (const v of visits) expect(turn - v).toBeGreaterThanOrEqual(SAME_HOST_GAP_MS);
          visits.push(turn);
        }
      }),
    );
  });
});

describe('whether a camera is being checked', () => {
  it('is from the promise until the answer, or until the look must have been cut off', () => {
    expect(isBeingChecked(null, NOW)).toBe(false);
    expect(isBeingChecked({}, NOW)).toBe(false);
    expect(isBeingChecked({ visitedAt: NOW + 5_000 }, NOW)).toBe(true);
    expect(isBeingChecked({ visitedAt: NOW, lastCheckedAt: NOW - 1 }, NOW)).toBe(true);
    expect(isBeingChecked({ visitedAt: NOW, lastCheckedAt: NOW }, NOW)).toBe(false);
    expect(isBeingChecked({ visitedAt: NOW }, NOW + LOOK_TAKES_MS)).toBe(false);
  });
});
