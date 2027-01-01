import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import {
  calendarDaysBetween,
  calendarMonthsBetween,
  dayKeyIn,
  dayKeyStart,
  isIanaTimeZone,
  isRegionTimeZone,
  wallClockInstant,
  YEAR_SAID_AFTER_DAYS,
  yearIfOld,
  zonedInstantOnDayOf,
  zonedParts,
} from './zonedTime';

const NY = 'America/New_York';
const dateOf = (ms: number, zone: string) => {
  const p = zonedParts(ms, zone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
};

describe('zonedInstantOnDayOf — calendar days, not 24-hour steps', () => {
  it('steps back across spring-forward from just after midnight', () => {
    // Monday 9 March 2026, 00:30 EDT: the clocks sprang forward on Sunday the 8th.
    const now = Date.UTC(2026, 2, 9, 4, 30);
    expect(dateOf(zonedInstantOnDayOf(now, 0, NY, -1), NY)).toBe('2026-03-08 00:00');
    expect(dateOf(zonedInstantOnDayOf(now, 0, NY, -2), NY)).toBe('2026-03-07 00:00');
    expect(dateOf(zonedInstantOnDayOf(now, 0, NY, -8), NY)).toBe('2026-03-01 00:00');
  });

  it('steps back across fall-back from just before midnight', () => {
    // Monday 2 November 2026, 23:30 EST: the clocks fell back on Sunday the 1st.
    const now = Date.UTC(2026, 10, 3, 4, 30);
    expect(dateOf(now, NY)).toBe('2026-11-02 23:30');
    expect(dateOf(zonedInstantOnDayOf(now, 0, NY, -1), NY)).toBe('2026-11-01 00:00');
    expect(dateOf(zonedInstantOnDayOf(now, 0, NY, -2), NY)).toBe('2026-10-31 00:00');
  });

  it('steps forward across a transition', () => {
    // Saturday 7 March 2026, 23:30 EST, forward to Monday.
    const now = Date.UTC(2026, 2, 8, 4, 30);
    expect(dateOf(zonedInstantOnDayOf(now, 0, NY, 2), NY)).toBe('2026-03-09 00:00');
    expect(dateOf(zonedInstantOnDayOf(now, 12 * 60, NY, 1), NY)).toBe('2026-03-08 12:00');
  });

  it('crosses a month and a year by the calendar', () => {
    const now = Date.UTC(2027, 0, 1, 15);
    expect(dateOf(zonedInstantOnDayOf(now, 0, NY, -1), NY)).toBe('2026-12-31 00:00');
    expect(dateOf(zonedInstantOnDayOf(now, 0, 'Asia/Kolkata', -1), 'Asia/Kolkata')).toBe(
      '2026-12-31 00:00',
    );
  });

  it('lands exactly dayDelta local dates away, in any zone, at any instant', () => {
    const zones = [NY, 'America/Phoenix', 'Australia/Lord_Howe', 'Pacific/Chatham', 'Asia/Kolkata'];
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2029, 0, 1) }),
        fc.constantFrom(...zones),
        fc.integer({ min: -14, max: 14 }),
        (at, zone, delta) => {
          const a = zonedParts(at, zone);
          const b = zonedParts(zonedInstantOnDayOf(at, 12 * 60, zone, delta), zone);
          const days =
            (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) /
            86_400_000;
          expect(days).toBe(delta);
          expect(b.hour * 60 + b.minute).toBe(12 * 60);
        },
      ),
      { numRuns: 2000 },
    );
  });
});

describe('isIanaTimeZone — a named zone, never an offset', () => {
  it('takes the names, and refuses offsets, unknowns and junk', () => {
    for (const z of ['UTC', 'America/New_York', 'Etc/GMT+11', 'Etc/GMT-14', 'Asia/Kathmandu']) {
      expect(isIanaTimeZone(z)).toBe(true);
    }
    for (const z of ['+05:00', '-0800', 'Etc/Unknown', 'Mars/Olympus', '', 'America/', '../UTC']) {
      expect(isIanaTimeZone(z)).toBe(false);
    }
    expect(isIanaTimeZone('A'.repeat(65))).toBe(false);
  });
});

describe('dayKeyIn / dayKeyStart — a local day as a key', () => {
  it('keys an instant by its local date, and finds the day’s local midnight', () => {
    // 03:00 UTC on 10 Jan is the 9th's evening in New York, the 10th's afternoon at UTC+14.
    const at = Date.UTC(2027, 0, 10, 3);
    expect(dayKeyIn('UTC')(at)).toBe(Date.UTC(2027, 0, 10));
    expect(dayKeyIn(NY)(at)).toBe(Date.UTC(2027, 0, 9));
    expect(dayKeyIn('Etc/GMT-14')(at)).toBe(Date.UTC(2027, 0, 10));
    expect(dayKeyIn('Etc/GMT+11')(at)).toBe(Date.UTC(2027, 0, 9));
    expect(dayKeyStart(Date.UTC(2027, 0, 9), NY)).toBe(Date.UTC(2027, 0, 9, 5));
    expect(dayKeyStart(Date.UTC(2027, 0, 9), 'UTC')).toBe(Date.UTC(2027, 0, 9));
  });

  it('counts a 23- and a 25-hour New York day once each', () => {
    const key = dayKeyIn(NY);
    // 14 Mar 2027 springs forward (23 hours), 7 Nov 2027 falls back (25 hours).
    for (const [day, hours] of [
      [Date.UTC(2027, 2, 14), 23],
      [Date.UTC(2027, 10, 7), 25],
    ] as const) {
      const start = dayKeyStart(day, NY);
      const end = dayKeyStart(day + 86_400_000, NY);
      expect(end - start).toBe(hours * 3_600_000);
      expect(key(start)).toBe(day);
      expect(key(end - 1)).toBe(day);
      expect(key(end)).toBe(day + 86_400_000);
    }
  });

  it('agrees with zonedParts for every instant and zone, and a day’s start keys to that day', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 0, 1) }),
        fc.constantFrom(
          'UTC',
          NY,
          'Etc/GMT-14',
          'Etc/GMT+11',
          'Asia/Kathmandu',
          'Australia/Lord_Howe',
          'America/Havana',
          'America/Santiago',
        ),
        (ms, zone) => {
          const k = dayKeyIn(zone)(ms);
          const p = zonedParts(ms, zone);
          expect(k).toBe(Date.UTC(p.year, p.month - 1, p.day));
          const start = dayKeyStart(k, zone);
          expect(start).toBeLessThanOrEqual(ms);
          expect(dayKeyIn(zone)(start)).toBe(k);
          // The day's very first instant: the one before is the day before.
          expect(dayKeyIn(zone)(start - 1)).toBe(k - 86_400_000);
          expect(dayKeyStart(k + 86_400_000, zone)).toBeGreaterThan(ms);
        },
      ),
    );
  });

  it('a day whose midnight is skipped begins at the jump, never 23:00 the day before', () => {
    // Havana and Santiago spring from 00:00 to 01:00: the day starts at 01:00, its first instant.
    for (const [zone, day, start] of [
      ['America/Havana', Date.UTC(2027, 2, 14), Date.UTC(2027, 2, 14, 5)],
      ['America/Santiago', Date.UTC(2027, 8, 5), Date.UTC(2027, 8, 5, 4)],
    ] as const) {
      expect(dayKeyStart(day, zone)).toBe(start);
      expect(dayKeyIn(zone)(start - 1)).toBe(day - 86_400_000);
      // The day is 23 hours, and the next starts at its midnight as usual.
      expect(dayKeyStart(day + 86_400_000, zone) - start).toBe(23 * 3_600_000);
    }
  });
});

describe('wallClockInstant — one instant, or none', () => {
  const wall = (s: string) => {
    const [d, t] = s.split(' ') as [string, string];
    const [year, month, day] = d.split('-').map(Number) as [number, number, number];
    const [hour, minute] = t.split(':').map(Number) as [number, number];
    return { year, month, day, hour, minute, second: 0 };
  };

  it('reads a wall clock in the zone, either side of a change', () => {
    expect(wallClockInstant(wall('2026-01-10 14:05'), NY)).toBe(Date.parse('2026-01-10T19:05:00Z'));
    expect(wallClockInstant(wall('2026-07-10 14:05'), NY)).toBe(Date.parse('2026-07-10T18:05:00Z'));
    expect(wallClockInstant(wall('2026-03-08 01:59'), NY)).toBe(Date.parse('2026-03-08T06:59:00Z'));
    expect(wallClockInstant(wall('2026-03-08 03:00'), NY)).toBe(Date.parse('2026-03-08T07:00:00Z'));
    expect(wallClockInstant(wall('2026-01-10 14:05'), 'UTC')).toBe(
      Date.parse('2026-01-10T14:05:00Z'),
    );
  });

  it('refuses the skipped hour, the repeated one, and a zone it does not know', () => {
    expect(wallClockInstant(wall('2026-03-08 02:30'), NY)).toBeNull();
    expect(wallClockInstant(wall('2026-11-01 01:30'), NY)).toBeNull();
    expect(wallClockInstant(wall('2026-01-10 14:05'), 'Nowhere/Special')).toBeNull();
    expect(wallClockInstant(wall('2026-01-10 14:05'), '+05:00')).toBeNull();
  });
});

describe('isRegionTimeZone — a lake’s zone is a region’s (D478)', () => {
  it('takes a region’s zone and refuses a bare clock', () => {
    for (const z of ['America/New_York', 'Atlantic/Reykjavik', 'America/Argentina/Buenos_Aires']) {
      expect(isRegionTimeZone(z)).toBe(true);
    }
    for (const z of ['UTC', 'GMT', 'Etc/GMT+5', 'Etc/UTC', 'EST', '+05:00', 'Not/AZone', '']) {
      expect(isRegionTimeZone(z)).toBe(false);
    }
  });
});

describe('yearIfOld', () => {
  const DAY = 86_400_000;
  const words = (ms: number, now: number, timeZone: string) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      month: 'short',
      day: 'numeric',
      ...yearIfOld(ms, now, timeZone),
    }).format(ms);
  const zones = fc.constantFrom(NY, 'UTC', 'America/Los_Angeles', 'Pacific/Kiritimati');
  /** An instant on a calendar day of `zone`, any time of it: `day` counts from 1 January 1970. */
  const onDay = (day: number, share: number, zone: string) => {
    const start = dayKeyStart(day * DAY, zone);
    return start + Math.floor(share * (dayKeyStart((day + 1) * DAY, zone) - start - 1));
  };
  const share = fc.double({ min: 0, max: 1, noNaN: true });
  const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / DAY;
  // Any day of forty years, with the days around New Year and a leap day drawn often.
  const days = fc.oneof(
    fc.integer({ min: day(2010, 1, 1), max: day(2050, 1, 1) }),
    fc
      .tuple(fc.integer({ min: 2010, max: 2049 }), fc.integer({ min: -2, max: 2 }))
      .chain(([y, off]) => fc.constantFrom(day(y, 1, 1) + off, day(y, 3, 1) + off)),
  );

  it('tells last winter’s Dec 24 from yesterday’s', () => {
    const christmas = Date.UTC(2026, 11, 25, 17);
    expect(words(christmas - DAY, christmas, NY)).toBe('Dec 24');
    expect(words(Date.UTC(2025, 11, 24, 17), christmas, NY)).toBe('Dec 24, 2025');
    // This winter's own New Year is not one.
    expect(words(Date.UTC(2026, 11, 20, 17), Date.UTC(2027, 1, 1, 17), NY)).toBe('Dec 20');
    // A leap day.
    expect(words(Date.UTC(2028, 1, 29, 17), Date.UTC(2028, 2, 9, 17), NY)).toBe('Feb 29');
    expect(words(Date.UTC(2028, 1, 29, 17), Date.UTC(2028, 11, 9, 17), NY)).toBe('Feb 29, 2028');
  });

  it('turns on the calendar day alone, whatever the time of either', () => {
    fc.assert(
      fc.property(
        days,
        fc.integer({ min: -3, max: 3 }),
        share,
        share,
        zones,
        (today, off, a, b, zone) => {
          const ago = YEAR_SAID_AFTER_DAYS + off;
          const { year } = yearIfOld(onDay(today - ago, a, zone), onDay(today, b, zone), zone);
          expect(year).toBe(off > 0 ? 'numeric' : undefined);
        },
      ),
    );
  });

  it('never leaves out the year of a day the words could place in a later year', () => {
    fc.assert(
      fc.property(days, fc.integer({ min: 0, max: 1500 }), share, zones, (today, ago, a, zone) => {
        const now = onDay(today, a, zone);
        const said = words(onDay(today - ago, a, zone), now, zone);
        if (/, \d{4}$/.test(said)) return;
        // Yearless, it's the latest day so far that these words name.
        for (let later = today - ago + 1; later <= today; later += 1)
          expect(words(later * DAY + DAY / 2, later * DAY + DAY / 2, 'UTC')).not.toBe(said);
      }),
      { numRuns: 40 },
    );
  });

  it('gives a day ahead of now no year, and reads the runtime’s zone by default', () => {
    expect(yearIfOld(Date.UTC(2027, 11, 1), Date.UTC(2026, 11, 1), 'UTC')).toEqual({});
    const now = Date.UTC(2026, 11, 25, 12);
    expect(yearIfOld(now - 400 * DAY, now)).toEqual({ year: 'numeric' });
    expect(yearIfOld(now - DAY, now)).toEqual({});
  });
});

describe('calendarDaysBetween (D678)', () => {
  const original = process.env.TZ;
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  it('counts a day of 23 hours and one of 25 as a day, on the device’s own clock', () => {
    process.env.TZ = NY;
    // March 14, 2027: clocks go on. November 7: they go back.
    const at = (t: string) => Date.parse(t);
    expect(
      calendarDaysBetween(at('2027-03-14T00:10:00-05:00'), at('2027-03-15T00:05:00-04:00')),
    ).toBe(1);
    expect(
      calendarDaysBetween(at('2027-03-13T23:50:00-05:00'), at('2027-03-15T00:05:00-04:00')),
    ).toBe(2);
    expect(
      calendarDaysBetween(at('2027-11-07T00:05:00-04:00'), at('2027-11-07T23:55:00-05:00')),
    ).toBe(0);
    expect(
      calendarDaysBetween(at('2027-11-07T00:05:00-04:00'), at('2027-11-08T00:05:00-05:00')),
    ).toBe(1);
  });

  it('property: the device’s own zone and the same zone by name give one answer', () => {
    const instant = fc.integer({ min: Date.UTC(2026, 6, 1), max: Date.UTC(2028, 6, 1) });
    for (const zone of [NY, 'America/St_Johns', 'America/Los_Angeles', 'Pacific/Auckland']) {
      process.env.TZ = zone;
      fc.assert(
        fc.property(instant, instant, (a, b) => {
          expect(calendarDaysBetween(a, b)).toBe(calendarDaysBetween(a, b, zone));
        }),
      );
    }
  });
});

describe('calendarMonthsBetween (D678)', () => {
  const original = process.env.TZ;
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  it('counts months by the calendar, across a year’s end', () => {
    const at = (t: string) => Date.parse(t);
    const newYear = at('2027-01-01T00:01:00-05:00');
    expect(calendarMonthsBetween(at('2026-12-31T23:59:00-05:00'), newYear, NY)).toBe(1);
    expect(calendarMonthsBetween(at('2026-12-01T00:00:00-05:00'), newYear, NY)).toBe(1);
    expect(calendarMonthsBetween(at('2026-11-30T23:59:00-05:00'), newYear, NY)).toBe(2);
    expect(calendarMonthsBetween(at('2027-01-31T23:59:00-05:00'), newYear, NY)).toBe(0);
    expect(calendarMonthsBetween(at('2026-01-31T12:00:00-05:00'), newYear, NY)).toBe(12);
  });

  it('property: the device’s own zone and the same zone by name give one answer', () => {
    const turn = fc
      .tuple(fc.integer({ min: 0, max: 30 }), fc.integer({ min: -2, max: 2 }))
      .map(([month, days]) => Date.UTC(2026, month, 1) + days * 86_400_000);
    const hours = fc.integer({ min: 0, max: 86_400_000 });
    for (const zone of [NY, 'America/St_Johns', 'America/Los_Angeles', 'Pacific/Auckland']) {
      process.env.TZ = zone;
      fc.assert(
        fc.property(turn, hours, turn, hours, (a, h, b, k) => {
          expect(calendarMonthsBetween(a + h, b + k)).toBe(
            calendarMonthsBetween(a + h, b + k, zone),
          );
        }),
      );
    }
  });
});
