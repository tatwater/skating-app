import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import type { TakenAt } from '../imageClean';
import {
  GPS_OFFSET_SLACK_MS,
  localClockMs,
  positionToStore,
  TAKEN_AT_CLOCK_SLACK_MS,
  TAKEN_AT_FIRST_YEAR,
  TAKEN_AT_LOCAL_LENGTH,
  TAKEN_AT_MAX_OFFSET_MINUTES,
  takenAtIso,
  takenAtToStore,
} from './facts';

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);
const taken = (t: Partial<TakenAt> & { local: string }): TakenAt => ({ source: 'original', ...t });

describe('localClockMs: the camera’s clock read as if at UTC', () => {
  test('a real date and time, to the second', () => {
    expect(localClockMs('2026-12-03T14:14:09')).toBe(Date.UTC(2026, 11, 3, 14, 14, 9));
  });

  test.each([
    '2026-06-31T10:00:00',
    '2026-02-29T10:00:00',
    '2026-13-01T10:00:00',
    '2026-12-03T24:00:00',
    '2026-12-03T23:60:00',
    '2026-12-03T23:59:60',
    '2026-12-03 14:14:09',
    '2026-12-03T14:14',
    '2026-12-03T14:14:09Z',
    '２０２６-12-03T14:14:09',
    '',
  ])('no real date and time: %s', (local) => {
    expect(localClockMs(local)).toBeNull();
  });

  test('a leap day in a leap year is a day', () => {
    expect(localClockMs('2024-02-29T00:00:00')).toBe(Date.UTC(2024, 1, 29));
  });

  test('a year of two digits is no year 1900 more: the year 99 is not 1999', () => {
    // `Date.UTC` reads a year from 0 to 99 as 1900 plus it; the year read back must be the one written.
    expect(localClockMs('0099-12-03T14:14:00')).toBeNull();
    expect(localClockMs('0000-01-01T00:00:00')).toBeNull();
    expect(takenAtToStore(taken({ local: '0099-12-03T14:14:00' }), NOW)).toBeNull();
  });
});

describe('takenAtToStore: a capture time checked before it is stored', () => {
  test('the camera’s clock with its stated offset', () => {
    expect(
      takenAtToStore(taken({ local: '2026-12-03T14:14:00', offsetMinutes: -300 }), NOW),
    ).toEqual({ local: '2026-12-03T14:14:00', offsetMinutes: -300 });
  });

  test('no offset and no instant: the clock alone', () => {
    expect(takenAtToStore(taken({ local: '2026-12-03T14:14:00' }), NOW)).toEqual({
      local: '2026-12-03T14:14:00',
    });
  });

  test('an instant from the GPS stamps implies the offset, to the nearest quarter hour', () => {
    const clock = Date.UTC(2026, 11, 3, 14, 14, 0);
    // The camera's clock 5:30 ahead of the GPS's UTC, a minute and a half of drift besides.
    const utcMs = clock - (5 * 60 + 30) * 60_000 + 90_000;
    expect(
      takenAtToStore(taken({ local: '2026-12-03T14:14:00', utcMs, utcSource: 'gps' }), NOW),
    ).toEqual({ local: '2026-12-03T14:14:00', offsetMinutes: 330 });
  });

  test('the drift believed is two minutes to the millisecond, either way', () => {
    const clock = Date.UTC(2026, 11, 3, 14, 14, 0);
    const at330 = clock - 330 * 60_000;
    expect(GPS_OFFSET_SLACK_MS).toBe(120_000);
    for (const drift of [120_000, -120_000]) {
      expect(
        takenAtToStore(taken({ local: '2026-12-03T14:14:00', utcMs: at330 + drift }), NOW),
      ).toEqual({ local: '2026-12-03T14:14:00', offsetMinutes: 330 });
    }
    for (const drift of [120_001, -120_001]) {
      expect(
        takenAtToStore(taken({ local: '2026-12-03T14:14:00', utcMs: at330 + drift }), NOW),
      ).toEqual({ local: '2026-12-03T14:14:00' });
    }
  });

  test('a quarter-hour zone is kept to its quarter: Nepal’s +5:45', () => {
    const clock = Date.UTC(2026, 11, 3, 14, 14, 0);
    expect(
      takenAtToStore(taken({ local: '2026-12-03T14:14:00', utcMs: clock - 345 * 60_000 }), NOW),
    ).toEqual({ local: '2026-12-03T14:14:00', offsetMinutes: 345 });
  });

  test('UTC is stored as zero, never negative zero, implied or stated', () => {
    const clock = Date.UTC(2026, 11, 3, 14, 14, 0);
    // The GPS instant 30 s after the clock: rounds to a negative zero.
    const implied = takenAtToStore(
      taken({ local: '2026-12-03T14:14:00', utcMs: clock + 30_000 }),
      NOW,
    );
    expect(Object.is(implied?.offsetMinutes, 0)).toBe(true);
    const stated = takenAtToStore(taken({ local: '2026-12-03T14:14:00', offsetMinutes: -0 }), NOW);
    expect(Object.is(stated?.offsetMinutes, 0)).toBe(true);
  });

  test('an instant that implies no quarter hour, or past ±14:00, gives no offset', () => {
    const clock = Date.UTC(2026, 11, 3, 14, 14, 0);
    for (const utcMs of [clock - 7 * 60_000, clock - 15 * 60 * 60_000, Number.NaN]) {
      expect(takenAtToStore(taken({ local: '2026-12-03T14:14:00', utcMs }), NOW)).toEqual({
        local: '2026-12-03T14:14:00',
      });
    }
  });

  test('a stated offset wins over the GPS stamps', () => {
    const clock = Date.UTC(2026, 11, 3, 14, 14, 0);
    expect(
      takenAtToStore(
        taken({ local: '2026-12-03T14:14:00', offsetMinutes: 60, utcMs: clock - 3 * 3_600_000 }),
        NOW,
      ),
    ).toEqual({ local: '2026-12-03T14:14:00', offsetMinutes: 60 });
  });

  test('a stated offset that is no offset is read as none (and the GPS then asked)', () => {
    for (const offsetMinutes of [841, -841, 1.5, Number.NaN]) {
      expect(takenAtToStore(taken({ local: '2026-12-03T14:14:00', offsetMinutes }), NOW)).toEqual({
        local: '2026-12-03T14:14:00',
      });
    }
    expect(TAKEN_AT_MAX_OFFSET_MINUTES).toBe(840);
  });

  test('before digital cameras: dropped', () => {
    expect(takenAtToStore(taken({ local: '1979-12-31T23:59:59' }), NOW)).toBeNull();
    expect(takenAtToStore(taken({ local: `${TAKEN_AT_FIRST_YEAR}-01-01T00:00:00` }), NOW)).toEqual({
      local: '1980-01-01T00:00:00',
    });
  });

  test('in the future: dropped past the clock’s slack, kept inside it', () => {
    // The slack is an hour: a camera that missed a daylight-saving change.
    expect(TAKEN_AT_CLOCK_SLACK_MS).toBe(3_600_000);
    // With an offset, the instant itself.
    const at = (ms: number) => new Date(ms).toISOString().slice(0, 19);
    const ahead = NOW + TAKEN_AT_CLOCK_SLACK_MS;
    expect(takenAtToStore(taken({ local: at(ahead), offsetMinutes: 0 }), NOW)).not.toBeNull();
    expect(takenAtToStore(taken({ local: at(ahead + 1000), offsetMinutes: 0 }), NOW)).toBeNull();
    // Without one, the earliest instant the clock could be: at +14:00.
    const zoneless = ahead + TAKEN_AT_MAX_OFFSET_MINUTES * 60_000;
    expect(takenAtToStore(taken({ local: at(zoneless) }), NOW)).not.toBeNull();
    expect(takenAtToStore(taken({ local: at(zoneless + 1000) }), NOW)).toBeNull();
    // A camera set to the next year: gone.
    expect(takenAtToStore(taken({ local: '2027-12-03T14:14:00' }), NOW)).toBeNull();
  });

  test('anything not the fixed shape is dropped, whatever its type claimed', () => {
    for (const bad of [
      undefined,
      null,
      'a string',
      {},
      { local: 20261203 },
      { local: '2026-12-03T14:14:00.000' },
      { local: '2026-12-03T14:14:0\u0000' },
      { local: '2026-12-03T14:14:00 ' },
    ]) {
      expect(takenAtToStore(bad as unknown as TakenAt, NOW)).toBeNull();
    }
  });

  test('whatever comes in, what is stored is the fixed shape, in range, and never in the future', () => {
    fc.assert(
      fc.property(
        fc.record(
          {
            local: fc.oneof(
              fc
                .date({ min: new Date(Date.UTC(1900, 0, 1)), max: new Date(Date.UTC(2200, 0, 1)) })
                .filter((d) => !Number.isNaN(d.getTime()))
                .map((d) => d.toISOString().slice(0, 19)),
              fc.string(),
            ),
            offsetMinutes: fc.oneof(fc.integer({ min: -2000, max: 2000 }), fc.double()),
            utcMs: fc.oneof(
              fc.integer({ min: Date.UTC(1900, 0, 1), max: Date.UTC(2200, 0, 1) }),
              fc.double(),
            ),
          },
          { requiredKeys: ['local'] },
        ),
        (t) => {
          const stored = takenAtToStore(taken(t), NOW);
          if (stored === null) return;
          expect(stored.local).toHaveLength(TAKEN_AT_LOCAL_LENGTH);
          const clock = localClockMs(stored.local);
          expect(clock).not.toBeNull();
          expect(new Date(clock as number).getUTCFullYear()).toBeGreaterThanOrEqual(1980);
          if (stored.offsetMinutes !== undefined) {
            expect(Number.isInteger(stored.offsetMinutes)).toBe(true);
            expect(Math.abs(stored.offsetMinutes)).toBeLessThanOrEqual(840);
          }
          const earliest = (clock as number) - (stored.offsetMinutes ?? 840) * 60_000;
          expect(earliest).toBeLessThanOrEqual(NOW + TAKEN_AT_CLOCK_SLACK_MS);
          expect(Object.keys(stored).every((k) => k === 'local' || k === 'offsetMinutes')).toBe(
            true,
          );
        },
      ),
    );
  });
});

describe('positionToStore: a position, for a lane that turns it on', () => {
  test('degrees within range, and an altitude within the cleaner’s bounds', () => {
    expect(positionToStore({ lat: 44.97, lon: -93.26, altitudeMeters: 256 })).toEqual({
      lat: 44.97,
      lon: -93.26,
      altitudeMeters: 256,
    });
    expect(positionToStore({ lat: -90, lon: 180 })).toEqual({ lat: -90, lon: 180 });
  });

  test('an altitude out of bounds is left off; a position out of range is none', () => {
    expect(positionToStore({ lat: 1, lon: 2, altitudeMeters: 100_001 })).toEqual({
      lat: 1,
      lon: 2,
    });
    expect(positionToStore({ lat: 1, lon: 2, altitudeMeters: -1001 })).toEqual({ lat: 1, lon: 2 });
    for (const bad of [
      undefined,
      null,
      { lat: 90.1, lon: 0 },
      { lat: 0, lon: -180.1 },
      { lat: Number.NaN, lon: 0 },
      { lat: 0, lon: Number.POSITIVE_INFINITY },
      { lat: '1', lon: 2 },
    ]) {
      expect(positionToStore(bad as never)).toBeNull();
    }
  });
});

describe('takenAtIso: a capture time as the export writes it', () => {
  test('the clock with its offset, or the clock alone', () => {
    expect(takenAtIso({ local: '2026-12-03T14:14:00', offsetMinutes: -300 })).toBe(
      '2026-12-03T14:14:00-05:00',
    );
    expect(takenAtIso({ local: '2026-12-03T14:14:00', offsetMinutes: 345 })).toBe(
      '2026-12-03T14:14:00+05:45',
    );
    expect(takenAtIso({ local: '2026-12-03T14:14:00', offsetMinutes: 0 })).toBe(
      '2026-12-03T14:14:00+00:00',
    );
    expect(takenAtIso({ local: '2026-12-03T14:14:00' })).toBe('2026-12-03T14:14:00');
  });
});
