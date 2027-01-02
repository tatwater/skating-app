import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DUSK_MARGIN_MS,
  dayStartOf,
  END_ROUNDED_UP_MS,
  END_TIME_LADDER_STEPS,
  endNotYet,
  endRoundedUp,
  endTimeRow,
  FRESHNESS_WINDOW_MS,
  floorToLocalHalfHour,
  floorToMinute,
  freshnessRefusal,
  instantForClockAtOrBefore,
  latestDaylightDay,
  noonOf,
  openedInDaylight,
  precisionForChoice,
  startTimeChips,
  startWithEnd,
  WHEN_CHIP_COUNT,
} from './endTimeChips';
import { SKATE_TIME_FUTURE_TOLERANCE_MS } from './report';
import { sunTimes } from './solar';
import { zonedMinuteOfDay, zonedParts } from './zonedTime';

const TZ = 'America/New_York';
const MINUTE = 60_000;
const HALF_HOUR = 30 * MINUTE;
/** Lake Morey. */
const LAT = 43.92;
const LNG = -72.15;

/** Local wall-clock instant in `TZ`. */
function local(y: number, m: number, d: number, h: number, min: number): number {
  const guess = Date.UTC(y, m - 1, d, h, min);
  const p = zonedParts(guess, TZ);
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - guess;
  return guess - offset;
}

describe('floorToLocalHalfHour', () => {
  it('lands on :00 or :30 of the local clock, at or before the instant (property, across DST)', () => {
    // Spans both 2026 transitions in New York (Mar 8, Nov 1) and a New Year's midnight.
    const from = Date.UTC(2025, 11, 31);
    const to = Date.UTC(2026, 11, 1);
    fc.assert(
      fc.property(fc.integer({ min: from, max: to }), (ms) => {
        const floored = floorToLocalHalfHour(ms, TZ);
        expect(floored).toBeLessThanOrEqual(ms);
        expect(ms - floored).toBeLessThan(HALF_HOUR);
        expect(zonedMinuteOfDay(floored, TZ) % 30).toBe(0);
        expect(floored % MINUTE).toBe(0);
      }),
      { numRuns: 500 },
    );
  });

  it('floorToMinute drops the seconds', () => {
    expect(floorToMinute(local(2026, 1, 10, 16, 12) + 45_000)).toBe(local(2026, 1, 10, 16, 12));
  });
});

describe('openedInDaylight', () => {
  const sun = { sunriseMs: 100, sunsetMs: 1000 };
  it('is the sunrise-to-dusk window, and true when the sun is unknown', () => {
    expect(openedInDaylight(99, sun)).toBe(false);
    expect(openedInDaylight(100, sun)).toBe(true);
    expect(openedInDaylight(1000 + DUSK_MARGIN_MS, sun)).toBe(true);
    expect(openedInDaylight(1000 + DUSK_MARGIN_MS + 1, sun)).toBe(false);
    expect(openedInDaylight(5, null)).toBe(true);
  });
});

describe('endTimeRow', () => {
  it('in daylight: the pinned minute first and preselected, then half hours back', () => {
    const openedAt = local(2026, 1, 10, 16, 12) + 30_000; // 4:12:30 pm, a January afternoon
    const sun = sunTimes(openedAt, LAT, LNG, TZ);
    const row = endTimeRow({ openedAtMs: openedAt, nowMs: openedAt, timeZone: TZ, sun });
    expect(row.reason).toBe('daylight');
    expect(row.preselected).toBe(0);
    expect(row.chips[0]).toEqual({
      ms: local(2026, 1, 10, 16, 12),
      precision: 'minute',
      pinned: true,
    });
    expect(row.chips.slice(1).map((c) => c.ms)).toEqual(
      [0, 1, 2, 3, 4, 5].map((i) => local(2026, 1, 10, 16, 0) - i * HALF_HOUR),
    );
    expect(row.chips.slice(1).every((c) => c.precision === 'half_hour' && !c.pinned)).toBe(true);
    expect(row.pickerMaxMs).toBe(openedAt);
    expect(row.pickerMinMs).toBe(openedAt - FRESHNESS_WINDOW_MS);
  });

  it('after dark: nothing preselected, the pinned minute still offered, the ladder from sunset', () => {
    const openedAt = local(2026, 1, 10, 21, 5); // 9:05 pm
    const sun = sunTimes(openedAt, LAT, LNG, TZ);
    if (!sun) throw new Error('sun');
    const row = endTimeRow({ openedAtMs: openedAt, nowMs: openedAt, timeZone: TZ, sun });
    expect(row.reason).toBe('after_dark');
    expect(row.preselected).toBeUndefined();
    expect(row.chips[0]).toEqual({ ms: openedAt, precision: 'minute', pinned: true });
    const sunsetHalfHour = floorToLocalHalfHour(sun.sunsetMs, TZ);
    expect(row.chips[1]?.ms).toBe(sunsetHalfHour);
    expect(row.chips).toHaveLength(1 + END_TIME_LADDER_STEPS);
  });

  it('in the evening, has the day’s own times too: last light, late morning, and one between', () => {
    const evening = (month: number, day: number) => {
      const openedAt = local(2026, month, day, 21, 5);
      const sun = sunTimes(openedAt, LAT, LNG, TZ);
      const row = endTimeRow({ openedAtMs: openedAt, nowMs: openedAt, timeZone: TZ, sun });
      expect(row.overTheDay?.every((c) => c.precision === 'half_hour' && !c.pinned)).toBe(true);
      return row.overTheDay?.map((c) => c.ms);
    };
    expect(evening(1, 10)).toEqual([
      local(2026, 1, 10, 16, 30),
      local(2026, 1, 10, 13, 30),
      local(2026, 1, 10, 10, 30),
    ]);
    // Longer days, and the clocks an hour on: the morning is still a morning.
    expect(evening(3, 20)).toEqual([
      local(2026, 3, 20, 19, 0),
      local(2026, 3, 20, 15, 0),
      local(2026, 3, 20, 11, 30),
    ]);
  });

  it('has none of those by day, before dawn, or on a day with no sun to go by', () => {
    const at = (hour: number, minute = 0) => {
      const openedAt = local(2026, 1, 10, hour, minute);
      const sun = sunTimes(openedAt, LAT, LNG, TZ);
      return endTimeRow({ openedAtMs: openedAt, nowMs: openedAt, timeZone: TZ, sun });
    };
    for (const row of [at(0, 30), at(5), at(12), at(16, 40)])
      expect(row).not.toHaveProperty('overTheDay');
    const night = local(2026, 1, 10, 21, 0);
    expect(
      endTimeRow({ openedAtMs: night, nowMs: night, timeZone: TZ, sun: null }),
    ).not.toHaveProperty('overTheDay');
  });

  it('never offers one of them once the week has passed it, in any zone (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2029, 0, 1) }),
        fc.constantFrom(TZ, 'America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Auckland'),
        fc.integer({ min: 0, max: FRESHNESS_WINDOW_MS }),
        (openedAt, zone, later) => {
          const lng =
            { [TZ]: LNG, 'America/Los_Angeles': -120, 'Asia/Kolkata': 77, 'Pacific/Auckland': 174 }[
              zone
            ] ?? 0;
          const sun = sunTimes(openedAt, LAT, lng, zone);
          const now = openedAt + later;
          const row = endTimeRow({ openedAtMs: openedAt, nowMs: now, timeZone: zone, sun });
          const times = (row.overTheDay ?? []).map((c) => c.ms);
          expect(times).toEqual([...new Set(times)].sort((a, b) => b - a));
          for (const ms of times) {
            expect(freshnessRefusal(ms, now)).toBeNull();
            expect(ms).toBeLessThanOrEqual(openedAt);
            expect(ms).toBeGreaterThan(sun?.sunriseMs ?? 0);
            expect(zonedMinuteOfDay(ms, zone) % 30).toBe(0);
          }
        },
      ),
    );
  });

  it('with no sun (no coordinate, polar day) it behaves as daylight but says so', () => {
    const openedAt = local(2026, 1, 10, 16, 12);
    const row = endTimeRow({ openedAtMs: openedAt, nowMs: openedAt, timeZone: TZ, sun: null });
    expect(row.reason).toBe('no_sun');
    expect(row.preselected).toBe(0);
  });

  it('a resumed draft keeps the minute it was opened at, not the minute it was resumed', () => {
    const openedAt = local(2026, 1, 10, 16, 12);
    const resumedAt = openedAt + 5 * 60 * MINUTE;
    const sun = sunTimes(openedAt, LAT, LNG, TZ);
    const row = endTimeRow({ openedAtMs: openedAt, nowMs: resumedAt, timeZone: TZ, sun });
    expect(row.chips[0]?.ms).toBe(openedAt);
    expect(row.pickerMaxMs).toBe(resumedAt);
  });

  it('refuses a sheet opened more than a week ago', () => {
    const openedAt = local(2026, 1, 1, 12, 0);
    const row = endTimeRow({
      openedAtMs: openedAt,
      nowMs: openedAt + FRESHNESS_WINDOW_MS + MINUTE,
      timeZone: TZ,
      sun: null,
    });
    expect(row).toMatchObject({ chips: [], reason: 'expired' });
  });

  it('does not offer the pinned minute twice when it is itself a half hour', () => {
    const openedAt = local(2026, 1, 10, 16, 30);
    const row = endTimeRow({ openedAtMs: openedAt, nowMs: openedAt, timeZone: TZ, sun: null });
    expect(row.chips.map((c) => c.ms)).toEqual([
      openedAt,
      ...[1, 2, 3, 4, 5, 6].map((i) => openedAt - i * HALF_HOUR),
    ]);
  });

  it('clamps a pinned minute from a fast clock to now', () => {
    const now = local(2026, 1, 10, 16, 12);
    const row = endTimeRow({ openedAtMs: now + 10 * MINUTE, nowMs: now, timeZone: TZ, sun: null });
    expect(row.chips[0]?.ms).toBe(now);
  });

  it('never offers a chip outside the window, across DST, midnight and the week boundary (property)', () => {
    const from = Date.UTC(2025, 11, 31);
    const to = Date.UTC(2026, 11, 1);
    fc.assert(
      fc.property(
        fc.integer({ min: from, max: to }),
        fc.integer({ min: 0, max: 8 * 24 * 60 }), // minutes since open, past the window's edge
        fc.boolean(),
        (openedAt, minutesLater, withSun) => {
          const now = openedAt + minutesLater * MINUTE;
          const sun = withSun ? sunTimes(openedAt, LAT, LNG, TZ) : null;
          const row = endTimeRow({ openedAtMs: openedAt, nowMs: now, timeZone: TZ, sun });
          if (floorToMinute(openedAt) < now - FRESHNESS_WINDOW_MS) {
            // Opened more than a week ago: nothing to offer, and the draft is refused upstream.
            expect(row.chips).toEqual([]);
            expect(row.reason).toBe('expired');
            expect(row.preselected).toBeUndefined();
            return;
          }
          // Strictly decreasing, nothing after now, nothing older than the window.
          for (let i = 1; i < row.chips.length; i++) {
            expect(row.chips[i]?.ms).toBeLessThan(row.chips[i - 1]?.ms as number);
          }
          for (const chip of row.chips) {
            expect(chip.ms).toBeLessThanOrEqual(now);
            expect(chip.ms).toBeGreaterThanOrEqual(row.pickerMinMs);
            expect(freshnessRefusal(chip.ms, now)).toBeNull();
            if (chip.precision === 'half_hour') expect(zonedMinuteOfDay(chip.ms, TZ) % 30).toBe(0);
          }
          expect(row.chips[0]?.pinned).toBe(true);
          expect(row.chips.filter((c) => c.pinned)).toHaveLength(1);
          // Preselection is the daylight rule and nothing else.
          expect(row.preselected).toBe(openedInDaylight(openedAt, sun) ? 0 : undefined);
        },
      ),
      { numRuns: 400 },
    );
  });
});

describe('freshnessRefusal (D199)', () => {
  const now = local(2026, 1, 10, 16, 0);
  it('accepts the window inclusive of its old edge and the skew tolerance', () => {
    expect(freshnessRefusal(now, now)).toBeNull();
    expect(freshnessRefusal(now - FRESHNESS_WINDOW_MS, now)).toBeNull();
    expect(freshnessRefusal(now + SKATE_TIME_FUTURE_TOLERANCE_MS, now)).toBeNull();
  });
  it('refuses older than a week and beyond the tolerance', () => {
    expect(freshnessRefusal(now - FRESHNESS_WINDOW_MS - 1, now)).toBe('too_old');
    expect(freshnessRefusal(now + SKATE_TIME_FUTURE_TOLERANCE_MS + 1, now)).toBe('in_future');
  });
});

describe('endNotYet', () => {
  it('goes by the one clock for a time given here, and leaves a watch’s to the tolerance', () => {
    const now = 1_000_000;
    expect(endNotYet(undefined, now)).toBe(false);
    expect(endNotYet({ ms: now, precision: 'minute' }, now)).toBe(false);
    const past = now + END_ROUNDED_UP_MS + 1;
    expect(endNotYet({ ms: past, precision: 'minute' }, now)).toBe(true);
    expect(endNotYet({ ms: past, precision: 'gps' }, now)).toBe(false);
  });

  it('takes a time rounded up by a quarter of an hour, and knows it was', () => {
    const now = 1_000_000;
    const ahead = (ms: number, precision: 'minute' | 'gps' = 'minute') => {
      const end = { ms: now + ms, precision };
      return [endNotYet(end, now), endRoundedUp(end, now)];
    };
    expect(ahead(0)).toEqual([false, false]);
    expect(ahead(1)).toEqual([false, true]);
    expect(ahead(END_ROUNDED_UP_MS)).toEqual([false, true]);
    expect(ahead(END_ROUNDED_UP_MS + 1)).toEqual([true, false]);
    expect(ahead(1, 'gps')).toEqual([false, false]);
    expect(endRoundedUp(undefined, now)).toBe(false);
    // Whatever the sheet lets go, the server takes.
    expect(freshnessRefusal(now + END_ROUNDED_UP_MS, now)).toBeNull();
  });
});

describe('precisionForChoice', () => {
  it('reads the chip that produced the instant, else the picker half hour', () => {
    const openedAt = local(2026, 1, 10, 16, 12);
    const row = endTimeRow({ openedAtMs: openedAt, nowMs: openedAt, timeZone: TZ, sun: null });
    expect(precisionForChoice(row, openedAt)).toBe('minute');
    expect(precisionForChoice(row, local(2026, 1, 10, 15, 30))).toBe('half_hour');
    expect(precisionForChoice(row, local(2026, 1, 8, 9, 0))).toBe('half_hour');
  });
});

describe('startTimeChips', () => {
  it('offers the last half hours strictly before the end, newest first', () => {
    const end = local(2026, 1, 10, 16, 12);
    expect(startTimeChips(end, TZ)).toEqual(
      [0, 1, 2].map((i) => local(2026, 1, 10, 16, 0) - i * HALF_HOUR),
    );
  });

  it('an end on a boundary steps back — the end itself is never a start', () => {
    const end = local(2026, 1, 10, 16, 30);
    expect(startTimeChips(end, TZ)).toEqual([1, 2, 3].map((i) => end - i * HALF_HOUR));
  });

  it('strictly before the end, decreasing, on local half hours (property, across DST)', () => {
    const from = Date.UTC(2025, 11, 31);
    const to = Date.UTC(2026, 11, 1);
    fc.assert(
      fc.property(fc.integer({ min: from, max: to }), (end) => {
        const chips = startTimeChips(end, TZ);
        expect(chips).toHaveLength(WHEN_CHIP_COUNT);
        expect(chips[0]).toBeGreaterThan(end - 2 * HALF_HOUR);
        for (const [i, ms] of chips.entries()) {
          expect(ms).toBeLessThan(end);
          expect(zonedMinuteOfDay(ms, TZ) % 30).toBe(0);
          if (i > 0) expect(ms).toBe((chips[i - 1] as number) - HALF_HOUR);
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe('instantForClockAtOrBefore', () => {
  it('a clock reading earlier in the day stays on the day; a later one is last night', () => {
    const anchor = local(2026, 1, 10, 9, 25);
    expect(instantForClockAtOrBefore(anchor, 8 * 60, TZ)).toBe(local(2026, 1, 10, 8, 0));
    expect(instantForClockAtOrBefore(anchor, 9 * 60 + 25, TZ)).toBe(anchor);
    expect(instantForClockAtOrBefore(anchor, 23 * 60, TZ)).toBe(local(2026, 1, 9, 23, 0));
  });

  it('never lands after the anchor, and within a day of it (property, across DST)', () => {
    const from = Date.UTC(2025, 11, 31);
    const to = Date.UTC(2026, 11, 1);
    fc.assert(
      fc.property(
        fc.integer({ min: from, max: to }),
        fc.integer({ min: 0, max: 24 * 60 - 1 }),
        (anchor, minuteOfDay) => {
          const ms = instantForClockAtOrBefore(anchor, minuteOfDay, TZ);
          expect(ms).toBeLessThanOrEqual(anchor);
          // A day on the wall clock — 25 hours at the fall-back transition.
          expect(anchor - ms).toBeLessThanOrEqual(25 * 60 * 60_000);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('reads the wall clock exactly, away from DST transitions', () => {
    const from = local(2026, 1, 1, 0, 0);
    const to = local(2026, 1, 31, 0, 0);
    fc.assert(
      fc.property(
        fc.integer({ min: from, max: to }),
        fc.integer({ min: 0, max: 24 * 60 - 1 }),
        (anchor, minuteOfDay) => {
          const ms = instantForClockAtOrBefore(anchor, minuteOfDay, TZ);
          expect(zonedMinuteOfDay(ms, TZ)).toBe(minuteOfDay);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('startWithEnd — the start goes with the day', () => {
  const at = (day: number, hour: number, minute = 0) => Date.UTC(2027, 0, day, hour + 5, minute);

  it('keeps both clock times when the end moves to another day', () => {
    expect(startWithEnd(at(16, 10), at(16, 12), at(14, 12), TZ)).toBe(at(14, 10));
    expect(startWithEnd(at(14, 10), at(14, 12), at(16, 12), TZ)).toBe(at(16, 10));
  });

  it('keeps a skate past midnight on the night before', () => {
    expect(startWithEnd(at(15, 23), at(16, 1), at(13, 1), TZ)).toBe(at(12, 23));
  });

  it('keeps the length when the end could not keep its own time', () => {
    // A day and then a time, on a phone that asks for them apart, reckoned from where it began.
    expect(startWithEnd(at(16, 13), at(16, 15), at(15, 11), TZ)).toBe(at(15, 9));
    expect(startWithEnd(at(16, 9), at(16, 11), at(9, 12, 30), TZ)).toBe(at(9, 10, 30));
  });

  it('leaves the start alone when the end moves within its day', () => {
    expect(startWithEnd(at(16, 10), at(16, 12), at(16, 11), TZ)).toBe(at(16, 10));
    expect(startWithEnd(at(16, 10), at(16, 12), at(16, 9), TZ)).toBe(at(16, 10));
  });

  it('never leaves a skate of a day or more behind, whatever the end did on the way', () => {
    // 2:30–4:00 PM; the end typed as 12:30 AM; the oldest day and back; the end put right.
    let [start, end] = [at(16, 14, 30), at(16, 16)];
    const moveTo = (to: number) => {
      start = startWithEnd(start, end, to, TZ);
      end = to;
    };
    moveTo(at(16, 0, 30));
    moveTo(at(9, 0, 30));
    moveTo(at(16, 0, 30));
    expect(start).toBe(at(15, 14, 30));
    moveTo(at(16, 16));
    expect(start).toBe(at(16, 14, 30));

    // From any skate, through any ends: each step moves the start less than a day before the end, or
    // leaves it where the author put it on the end's own day.
    const minute = fc.integer({ min: 0, max: 8 * 24 * 60 - 1 }).map((m) => at(9, 0) + m * MINUTE);
    fc.assert(
      fc.property(
        fc.constantFrom('America/New_York', 'Pacific/Auckland', 'Asia/Kolkata', 'UTC'),
        minute,
        fc.integer({ min: 1, max: 1439 }),
        fc.array(minute, { minLength: 1, maxLength: 6 }),
        (zone, first, length, ends) => {
          let [s, e] = [first - length * MINUTE, first];
          for (const to of ends) {
            const clock = zonedMinuteOfDay(s, zone);
            const [was, from] = [s, e];
            s = startWithEnd(s, e, to, zone);
            e = to;
            expect(e - s).toBeLessThanOrEqual(24 * 60 * MINUTE);
            const sameDay = dayStartOf(from, zone) === dayStartOf(to, zone);
            if (sameDay) expect(s === was || zonedMinuteOfDay(s, zone) === clock).toBe(true);
          }
        },
      ),
    );
  });

  it('puts right a start already left on another day', () => {
    // The end was moved without it before: a skate of 50 hours.
    expect(startWithEnd(at(14, 10), at(16, 12), at(15, 12), TZ)).toBe(at(15, 10));
    // An end chosen afresh, with the start still on the day before last.
    expect(startWithEnd(at(14, 10), undefined, at(16, 12), TZ)).toBe(at(16, 10));
    expect(startWithEnd(at(16, 10), undefined, at(16, 12), TZ)).toBe(at(16, 10));
    expect(startWithEnd(at(16, 23), undefined, at(17, 1), TZ)).toBe(at(16, 23));
  });

  it('leaves a skate past midnight alone when its end first lands on the next day', () => {
    // The end is on another day than the start, and it is still one skate.
    expect(dayStartOf(at(16, 23), TZ)).not.toBe(dayStartOf(at(17, 1), TZ));
    // Told as a day: any hour of one is the same noon, and the next day's is another.
    expect(noonOf(at(16, 23), TZ)).toBe(noonOf(at(16, 1), TZ));
    expect(noonOf(at(16, 23), TZ)).not.toBe(noonOf(at(17, 1), TZ));
    expect(startWithEnd(at(16, 23), at(17, 1), at(17, 2), TZ)).toBe(at(16, 23));
  });
});

describe('the day a sheet shows with none given (latestDaylightDay)', () => {
  const sunIn = (zone: string) => (ms: number) => sunTimes(ms, LAT, LNG, zone);
  const shown = (ms: number, zone = TZ) => {
    const { year, month, day } = zonedParts(latestDaylightDay(ms, zone, sunIn(zone)), zone);
    return `${year}-${month}-${day}`;
  };

  it('is yesterday until the sun is up, and today after', () => {
    expect(shown(local(2027, 1, 1, 23, 59))).toBe('2027-1-1');
    expect(shown(local(2027, 1, 2, 0, 0))).toBe('2027-1-1');
    expect(shown(local(2027, 1, 2, 0, 30))).toBe('2027-1-1');
    const rises = sunIn(TZ)(local(2027, 1, 2, 12, 0))?.sunriseMs as number;
    expect(shown(rises - 1)).toBe('2027-1-1');
    expect(shown(rises)).toBe('2027-1-2');
    expect(shown(local(2027, 1, 2, 22, 0))).toBe('2027-1-2');
  });

  it('crosses a month and a year', () => {
    expect(shown(local(2027, 1, 1, 0, 30))).toBe('2026-12-31');
    expect(shown(local(2027, 3, 1, 5, 0))).toBe('2027-2-28');
  });

  it('is the day before, whole, over a day the clocks changed on', () => {
    // 23 hours long, then 25.
    for (const [month, day] of [
      [3, 14],
      [11, 7],
    ] as const) {
      const night = local(2027, month, day, 1, 30);
      expect(shown(night)).toBe(`2027-${month}-${day - 1}`);
      const after = local(2027, month, day + 1, 0, 30);
      expect(shown(after)).toBe(`2027-${month}-${day}`);
      expect(latestDaylightDay(after, TZ, sunIn(TZ))).toBe(local(2027, month, day, 0, 0));
    }
  });

  it('goes by the lake’s clock, wherever it’s read', () => {
    // 1:30 AM on the 2nd in New Hampshire is still the evening of the 1st in Montana.
    const at = local(2027, 1, 2, 1, 30);
    const montana = (ms: number) => sunTimes(ms, 47.9, -114.1, 'America/Denver');
    expect(shown(at)).toBe('2027-1-1');
    expect(latestDaylightDay(at, 'America/Denver', montana)).toBe(dayStartOf(at, 'America/Denver'));
  });

  it('is today with no sun to go by', () => {
    const at = local(2027, 1, 2, 0, 30);
    expect(latestDaylightDay(at, TZ, () => null)).toBe(dayStartOf(at, TZ));
  });

  it('is always a day the sun has come up on, and the last one', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2026, 9, 1), max: Date.UTC(2027, 4, 1) }),
        fc.constantFrom('America/New_York', 'America/Chicago', 'UTC'),
        (now, zone) => {
          const day = latestDaylightDay(now, zone, sunIn(zone));
          expect(sunIn(zone)(noonOf(day, zone))?.sunriseMs).toBeLessThanOrEqual(now);
          const next = dayStartOf(noonOf(day, zone) + 24 * 60 * MINUTE, zone);
          expect(sunIn(zone)(noonOf(next, zone))?.sunriseMs).toBeGreaterThan(now);
        },
      ),
    );
  });
});
