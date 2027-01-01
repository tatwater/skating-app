import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CameraSource } from './address';
import {
  DEFAULT_CHECK_EVERY_MS,
  MAX_CHECK_EVERY_MS,
  MAX_SEARCH_WAIT_MS,
  MIN_CHECK_EVERY_MS,
  ROAD_FEED_EVERY_MS,
  SEARCH_WAIT_MS,
  TINY_PICTURE_BYTES,
} from './settings';
import {
  checkEveryMs,
  isChecked,
  looksBlank,
  nextVisitAt,
  searchWaitMs,
  sharedVisitKey,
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
