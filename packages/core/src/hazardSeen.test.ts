import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  END_ROUNDED_UP_MS,
  endNotYet,
  FRESHNESS_WINDOW_MS,
  freshnessRefusal,
} from './endTimeChips';
import {
  hasEarlierToday,
  SEEN_DAYS,
  SEEN_THEN_MS,
  seenAtToSend,
  seenDaysAgo,
  seenMinute,
  seenOnDay,
  seenRefusal,
} from './hazardSeen';

const ZONE = 'America/New_York';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Saturday, January 16, 2027, 3 PM in New York. */
const NOW = Date.UTC(2027, 0, 16, 20);
const at = (day: number, hour: number, minute = 0) => Date.UTC(2027, 0, day, hour + 5, minute);

describe('when a hazard was seen', () => {
  it('a day with no time is its morning, and says it’s a guess', () => {
    expect(seenOnDay(0, null, NOW, ZONE)).toEqual({ at: at(16, 8), exact: false });
    expect(seenOnDay(1, null, NOW, ZONE)).toEqual({ at: at(15, 8), exact: false });
    expect(seenOnDay(3, null, NOW, ZONE)).toEqual({ at: at(13, 8), exact: false });
  });

  it('early in the morning, today is an hour back and never yesterday', () => {
    expect(seenOnDay(0, null, at(16, 7, 30), ZONE).at).toBe(at(16, 6, 30));
    expect(seenOnDay(0, null, at(16, 0, 20), ZONE).at).toBe(at(16, 0));
    expect(hasEarlierToday(at(16, 0, 59), ZONE)).toBe(false);
    expect(hasEarlierToday(at(16, 1), ZONE)).toBe(true);
  });

  it('a time they gave is kept as they gave it', () => {
    const answer = seenOnDay(1, 14 * 60 + 5, NOW, ZONE);
    expect(answer).toEqual({ at: at(15, 14, 5), exact: true });
    expect(seenMinute(answer, ZONE)).toBe(14 * 60 + 5);
    expect(seenMinute(seenOnDay(1, null, NOW, ZONE), ZONE)).toBeNull();
    expect(seenMinute(undefined, ZONE)).toBeNull();
  });

  it('left alone, it was seen as it’s posted, or when a draft left a while was started', () => {
    expect(seenAtToSend(undefined, undefined, NOW)).toBeUndefined();
    expect(seenAtToSend(undefined, NOW - SEEN_THEN_MS + 1, NOW)).toBeUndefined();
    expect(seenAtToSend(undefined, NOW - SEEN_THEN_MS, NOW)).toBe(NOW - SEEN_THEN_MS);
    expect(seenAtToSend({ at: NOW - HOUR, exact: true }, NOW - 5 * HOUR, NOW)).toBe(NOW - HOUR);
  });

  it('refuses a time that hasn’t come and one past the week', () => {
    expect(seenRefusal(undefined, NOW)).toBeNull();
    // The report's own rule, to the millisecond.
    for (const ahead of [MINUTE, END_ROUNDED_UP_MS, END_ROUNDED_UP_MS + 1])
      expect(seenRefusal(NOW + ahead, NOW) === 'in_future').toBe(
        endNotYet({ ms: NOW + ahead }, NOW),
      );
    expect(seenRefusal(NOW + END_ROUNDED_UP_MS, NOW)).toBeNull();
    expect(seenRefusal(NOW + END_ROUNDED_UP_MS + 1, NOW)).toBe('in_future');
    expect(seenRefusal(NOW - FRESHNESS_WINDOW_MS, NOW)).toBeNull();
    expect(seenRefusal(NOW - FRESHNESS_WINDOW_MS - 1, NOW)).toBe('too_old');
  });

  it('whatever day is picked, whenever, wherever: it’s that day, past, and one the server takes', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2028, 0, 1) }),
        fc.integer({ min: 0, max: SEEN_DAYS - 1 }),
        fc.option(fc.integer({ min: 0, max: 24 * 60 - 1 }), { nil: null }),
        fc.constantFrom(ZONE, 'America/Halifax', 'Europe/Oslo', 'UTC', 'Pacific/Auckland'),
        (now, daysAgo, minute, zone) => {
          const answer = seenOnDay(daysAgo, minute, now, zone);
          expect(seenDaysAgo(answer.at, now, zone)).toBe(daysAgo);
          // A guess is never later than now.
          if (minute === null) expect(answer.at).toBeLessThanOrEqual(now);
          if (seenRefusal(answer.at, now) === null)
            expect(freshnessRefusal(answer.at, now)).toBeNull();
          // The oldest day is inside the week, but for the hour the clocks give back in the fall.
          expect(now - answer.at).toBeLessThanOrEqual(FRESHNESS_WINDOW_MS + HOUR);
        },
      ),
    );
  });
});
