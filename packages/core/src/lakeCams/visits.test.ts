import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHECK_EVERY_MS,
  MAX_CHECK_EVERY_MS,
  MIN_CHECK_EVERY_MS,
  TINY_PICTURE_BYTES,
} from './settings';
import { checkEveryMs, looksBlank, nextVisitAt, youTubeDataIsDue } from './visits';

const DAY = 86_400_000;
const NOW = Date.UTC(2027, 0, 1, 17);

describe('visits to an owner', () => {
  it('come no oftener than staff’s number, held to the bounds', () => {
    expect(checkEveryMs(undefined)).toBe(DEFAULT_CHECK_EVERY_MS);
    expect(checkEveryMs(Number.NaN)).toBe(DEFAULT_CHECK_EVERY_MS);
    expect(checkEveryMs(1)).toBe(MIN_CHECK_EVERY_MS);
    expect(checkEveryMs(99 * DAY)).toBe(MAX_CHECK_EVERY_MS);
  });
  it('are never two in one interval', () => {
    expect(nextVisitAt(undefined, undefined, NOW)).toBeNull();
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3 * DAY }),
        fc.integer({ min: 0, max: DAY }),
        (ago, every) => {
          const next = nextVisitAt(NOW - ago, every, NOW);
          expect(next === null).toBe(ago >= checkEveryMs(every));
        },
      ),
    );
  });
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
