import fc from 'fast-check';
import { afterEach, describe, expect, it, test, vi } from 'vitest';
import {
  calendarDayMonth,
  calendarDayMonthYear,
  calendarDays,
  calendarParts,
  calendarWeekdayDayMonth,
  clock,
  clockSeconds,
  dayMonth,
  dayMonthYear,
  dayNumber,
  fixedTimeClock,
  fixedTimeWords,
  isoDay,
  isWeekday,
  nextOccurrence,
  sameDay,
  sixHourlyClocks,
  timeParts,
  utcDayKey,
  utcDayMonth,
  utcDayMonthYear,
  utcOffsetWords,
  utcWeekday,
  utcWeekdayDayMonth,
  wallClockWords,
  weekday,
  weekdayDayMonth,
  zoneName,
  zoneNote,
} from './timeWords';

/**
 * Every assertion names its zone: CI runs the web units in Etc/GMT-14, Etc/GMT+11 and a computed
 * "1 AM local", and nothing here may lean on the runner's own.
 */
const NY = 'America/New_York';
const at = (iso: string) => new Date(iso).getTime();

/** Zones on both sides of the line and off the hour, and the three CI runs in. */
const ZONES = [
  'UTC',
  NY,
  'America/Los_Angeles',
  'America/St_Johns',
  'Europe/London',
  'Asia/Kolkata',
  'Asia/Kathmandu',
  'Pacific/Kiritimati',
  'Pacific/Pago_Pago',
  'Etc/GMT-14',
  'Etc/GMT+11',
  'Etc/GMT+12',
] as const;
const zone = fc.constantFrom(...ZONES);
/** Instants from 1990 to 2090. */
const instant = fc.integer({ min: at('1990-01-01T00:00:00Z'), max: at('2090-12-31T23:59:59Z') });

describe('an instant, in a zone', () => {
  // 14 Oct 2026 18:05:09 UTC: 14:05 in New York (EDT), 04:05 the next day at GMT-14.
  const t = at('2026-10-14T18:05:09Z');

  it('writes the clock, the day and the date the wall shows in the zone', () => {
    expect(clock(t, NY)).toBe('14:05');
    expect(clockSeconds(t, NY)).toBe('14:05:09');
    expect(dayMonth(t, NY)).toBe('14 Oct');
    expect(weekdayDayMonth(t, NY)).toBe('Wed 14 Oct');
    expect(dayMonthYear(t, NY)).toBe('14 Oct 2026');
    expect(isoDay(t, NY)).toBe('2026-10-14');
    expect(weekday(t, NY)).toBe('Wed');
  });

  it('moves to the next day east of the line', () => {
    expect(clock(t, 'Etc/GMT-14')).toBe('08:05');
    expect(weekdayDayMonth(t, 'Etc/GMT-14')).toBe('Thu 15 Oct');
    expect(isoDay(t, 'Etc/GMT-14')).toBe('2026-10-15');
  });

  it('writes midnight as 00, never 24', () => {
    expect(clock(at('2026-10-14T04:00:00Z'), NY)).toBe('00:00');
  });

  it('writes September as Sep in every zone', () => {
    expect(dayMonth(at('2026-09-17T12:00:00Z'), 'UTC')).toBe('17 Sep');
  });

  it('agrees with Intl’s own calendar for every instant and zone', () => {
    fc.assert(
      fc.property(instant, zone, (ms, tz) => {
        const want = new Intl.DateTimeFormat('en-CA', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          timeZone: tz,
        }).format(ms);
        expect(isoDay(ms, tz)).toBe(want);
        const p = timeParts(ms, tz);
        expect(p.hour).toBeGreaterThanOrEqual(0);
        expect(p.hour).toBeLessThan(24);
        // The weekday is the date's own.
        expect(p.weekday).toBe(new Date(`${want}T00:00:00Z`).getUTCDay());
      }),
    );
  });

  it('counts a day once whether it is 23, 24 or 25 hours long (New York)', () => {
    // 14 Mar 2027 is 23 hours in New York (spring forward); 7 Nov 2027 is 25 (fall back).
    for (const [start, end, hours] of [
      ['2027-03-14T05:00:00Z', '2027-03-15T04:00:00Z', 23],
      ['2027-11-07T04:00:00Z', '2027-11-08T05:00:00Z', 25],
      ['2027-01-16T05:00:00Z', '2027-01-17T05:00:00Z', 24],
    ] as const) {
      const a = at(start);
      const b = at(end);
      expect((b - a) / 3_600_000).toBe(hours);
      fc.assert(
        fc.property(fc.integer({ min: a, max: b - 1 }), (ms) => {
          expect(sameDay(ms, a, NY)).toBe(true);
          expect(dayNumber(ms, NY)).toBe(dayNumber(a, NY));
        }),
      );
      expect(sameDay(a - 1, a, NY)).toBe(false);
      expect(dayNumber(b, NY)).toBe(dayNumber(a, NY) + 1);
    }
  });
});

describe('the zone, said once', () => {
  it('names the zone by the instant: EST in winter, EDT in summer', () => {
    expect(zoneName(at('2027-01-16T12:00:00Z'), NY)).toBe('EST');
    expect(zoneName(at('2027-07-16T12:00:00Z'), NY)).toBe('EDT');
    expect(zoneNote(at('2027-01-16T12:00:00Z'), NY)).toBe('Times in EST');
    expect(zoneNote(at('2027-01-16T12:00:00Z'), 'UTC')).toBe('Times in UTC');
    expect(zoneNote(at('2027-01-16T12:00:00Z'), 'Etc/GMT-14')).toBe('Times in GMT+14');
  });
});

describe('a calendar day, in no zone', () => {
  it('names the day its key names', () => {
    expect(calendarDayMonth('2026-07-01')).toBe('1 Jul');
    expect(calendarWeekdayDayMonth('2026-10-03')).toBe('Sat 3 Oct');
    expect(calendarDayMonthYear('2027-07-01')).toBe('1 Jul 2027');
    expect(calendarDays(7, 1, 14)).toBe('1–14 July');
    expect(calendarDays(7, 1, 1)).toBe('1 July');
  });

  it('gives back a key that isn’t a day', () => {
    expect(calendarDayMonth('2026-02-30')).toBe('2026-02-30');
    expect(calendarWeekdayDayMonth('soon')).toBe('soon');
    expect(calendarDayMonthYear('2026-13-01')).toBe('2026-13-01');
    expect(calendarParts('2026-7-1')).toBeNull();
  });

  it('never shifts a date, whatever the runner’s zone', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 60_000 }), (n) => {
        const d = new Date(Date.UTC(1900, 0, 1) + n * 86_400_000);
        const key = d.toISOString().slice(0, 10);
        const day = d.getUTCDate();
        const month = d.getUTCMonth();
        expect(calendarDayMonth(key)).toBe(`${day} ${dayMonth(d.getTime(), 'UTC').split(' ')[1]}`);
        expect(calendarDayMonthYear(key)).toBe(`${calendarDayMonth(key)} ${d.getUTCFullYear()}`);
        expect(calendarParts(key)).toEqual({
          year: d.getUTCFullYear(),
          month: month + 1,
          day,
          weekday: d.getUTCDay(),
        });
      }),
    );
  });
});

describe('a stored UTC day', () => {
  it('is the UTC day, wherever the reader is', () => {
    // 02:00 UTC on 15 Oct is still the 14th in New York; the stored day is the 15th.
    const t = at('2026-10-15T02:00:00Z');
    expect(utcDayKey(t)).toBe('2026-10-15');
    expect(utcDayMonth(t)).toBe('15 Oct');
    expect(utcWeekdayDayMonth(t)).toBe('Thu 15 Oct');
    expect(utcDayMonthYear(t)).toBe('15 Oct 2026');
    expect(utcWeekday(t)).toBe('Thu');
    expect(dayMonth(t, NY)).toBe('14 Oct');
  });

  it('never depends on the runner’s zone', () => {
    fc.assert(
      fc.property(instant, (ms) => {
        const d = new Date(ms);
        expect(utcDayKey(ms)).toBe(d.toISOString().slice(0, 10));
        expect(utcDayMonth(ms)).toBe(calendarDayMonth(d.toISOString().slice(0, 10)));
        expect(utcWeekdayDayMonth(ms)).toBe(calendarWeekdayDayMonth(d.toISOString().slice(0, 10)));
      }),
    );
  });
});

describe('a fixed UTC time, as the viewer’s clock', () => {
  const daily = { hourUTC: 9, minuteUTC: 50 };

  it('reads the next occurrence: 09:50 UTC is 04:50 EST in winter, 05:50 EDT in summer', () => {
    expect(fixedTimeWords(daily, at('2027-01-16T12:00:00Z'), NY)).toBe('04:50 EST');
    expect(fixedTimeWords(daily, at('2027-07-16T12:00:00Z'), NY)).toBe('05:50 EDT');
  });

  it('crosses daylight saving by the next occurrence, not a fixed offset', () => {
    // Spring forward is 07:00 UTC on 14 Mar 2027. Before it, today's 09:50 has passed: the next is
    // on the 14th, after the change.
    expect(fixedTimeWords(daily, at('2027-03-13T12:00:00Z'), NY)).toBe('05:50 EDT');
    expect(fixedTimeWords(daily, at('2027-03-13T09:00:00Z'), NY)).toBe('04:50 EST');
    // Fall back is 06:00 UTC on 7 Nov 2027.
    expect(fixedTimeWords(daily, at('2027-11-06T12:00:00Z'), NY)).toBe('04:50 EST');
    expect(fixedTimeWords(daily, at('2027-11-06T09:00:00Z'), NY)).toBe('05:50 EDT');
  });

  it('moves a weekly time’s day with it: Sunday 03:12 UTC is Saturday evening in New York', () => {
    const weekly = { dayOfWeek: 0, hourUTC: 3, minuteUTC: 12 };
    const l = fixedTimeClock(weekly, at('2027-01-13T12:00:00Z'), NY);
    expect(l).toMatchObject({ clock: '22:12', zone: 'EST', weekday: 'Saturday' });
    expect(l.at).toBe(at('2027-01-17T03:12:00Z'));
  });

  it('names no made-up day for a weekly time whose weekday isn’t one', () => {
    for (const dayOfWeek of [7, 9, -1, 1.5, Number.NaN]) {
      expect(isWeekday(dayOfWeek)).toBe(false);
      const l = fixedTimeClock(
        { dayOfWeek, hourUTC: 3, minuteUTC: 12 },
        at('2027-01-13T12:00:00Z'),
        NY,
      );
      // Its clock is still the registered time's, read at its next daily occurrence.
      expect(l).toMatchObject({ clock: '22:12', zone: 'EST', weekday: '' });
      expect(l.at).toBe(at('2027-01-14T03:12:00Z'));
    }
    expect([0, 1, 2, 3, 4, 5, 6].every(isWeekday)).toBe(true);
  });

  it('writes a six-hourly cron’s four clocks earliest first', () => {
    expect(sixHourlyClocks({ hourUTC: 2, minuteUTC: 5 }, at('2027-01-16T12:00:00Z'), NY)).toEqual({
      times: ['03:05', '09:05', '15:05', '21:05'],
      zone: 'EST',
    });
    expect(
      sixHourlyClocks({ hourUTC: 2, minuteUTC: 5 }, at('2027-01-16T12:00:00Z'), 'UTC'),
    ).toEqual({ times: ['02:05', '08:05', '14:05', '20:05'], zone: 'UTC' });
  });

  it('reads a six-hourly cron’s four clocks at one offset across a daylight-saving change', () => {
    // The day before spring forward and fall back in New York: the soonest run's zone names all four.
    expect(sixHourlyClocks({ hourUTC: 2, minuteUTC: 5 }, at('2027-03-13T12:00:00Z'), NY)).toEqual({
      times: ['03:05', '09:05', '15:05', '21:05'],
      zone: 'EST',
    });
    expect(sixHourlyClocks({ hourUTC: 2, minuteUTC: 5 }, at('2027-11-06T12:00:00Z'), NY)).toEqual({
      times: ['04:05', '10:05', '16:05', '22:05'],
      zone: 'EDT',
    });
    // Off the hour: Kathmandu's +5:45.
    expect(
      sixHourlyClocks({ hourUTC: 2, minuteUTC: 5 }, at('2027-01-16T12:00:00Z'), 'Asia/Kathmandu'),
    ).toEqual({ times: ['01:50', '07:50', '13:50', '19:50'], zone: 'GMT+5:45' });
  });

  it('comes round within a period of now, on the registered minute', () => {
    fc.assert(
      fc.property(
        instant,
        fc.integer({ min: 0, max: 23 }),
        fc.integer({ min: 0, max: 59 }),
        fc.option(fc.integer({ min: 0, max: 6 }), { nil: undefined }),
        zone,
        (now, hourUTC, minuteUTC, dayOfWeek, tz) => {
          const t = { hourUTC, minuteUTC, ...(dayOfWeek !== undefined && { dayOfWeek }) };
          const next = nextOccurrence(t, now);
          const period = dayOfWeek === undefined ? 86_400_000 : 7 * 86_400_000;
          expect(next).toBeGreaterThan(now);
          expect(next - now).toBeLessThanOrEqual(period);
          const d = new Date(next);
          expect([d.getUTCHours(), d.getUTCMinutes()]).toEqual([hourUTC, minuteUTC]);
          if (dayOfWeek !== undefined) expect(d.getUTCDay()).toBe(dayOfWeek);
          // The clock written is the wall clock at that instant.
          expect(fixedTimeClock(t, now, tz).clock).toBe(clock(next, tz));
        },
      ),
    );
  });
});

describe('the viewer’s own zone, when it changes', () => {
  const ORIGINAL_TZ = process.env.TZ;
  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });

  it('writes the new zone’s times on the next render, never a cached formatter’s old zone', () => {
    vi.useFakeTimers({ now: Date.UTC(2027, 0, 16, 12) });
    const t = at('2027-01-16T17:05:00Z');
    process.env.TZ = 'America/New_York';
    expect(clock(t)).toBe('12:05');
    expect(zoneNote(t)).toBe('Times in EST');
    // The device moves to Tokyo; the next render, a second on, writes Tokyo's times.
    process.env.TZ = 'Asia/Tokyo';
    vi.advanceTimersByTime(1_000);
    expect(clock(t)).toBe('02:05');
    expect(dayMonth(t)).toBe('17 Jan');
    expect(zoneNote(t)).toBe('Times in GMT+9');
    // A zone given outright is never the viewer's.
    expect(clock(t, NY)).toBe('12:05');
  });
});

const SHORT_MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

describe('a wall clock of no known zone', () => {
  const ORIGINAL_TZ = process.env.TZ;
  afterEach(() => {
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });
  /**
   * Zones on both sides of UTC, a quarter-hour one among them: a reading moved into the runner's
   * zone (or out of it, as if it were UTC) changes its words in every one, whatever zone runs this.
   */
  const AWAY_FROM_UTC = ['America/New_York', 'Asia/Kathmandu', 'Pacific/Kiritimati'];

  test('the day and time it names, never moved into the runner’s zone', () => {
    for (const zone of AWAY_FROM_UTC) {
      process.env.TZ = zone;
      expect(wallClockWords('2026-12-03T14:14:00')).toBe('3 Dec 2026, 14:14');
      expect(wallClockWords('1980-01-01T00:00:59')).toBe('1 Jan 1980, 00:00');
      expect(wallClockWords('2100-12-31T23:59:00')).toBe('31 Dec 2100, 23:59');
    }
  });

  test('a reading that isn’t a real day and time is said as it is', () => {
    for (const odd of [
      '',
      '2026-12-03',
      '2026-12-03 14:14:00',
      '2026-02-30T10:00:00',
      '2026-13-01T10:00:00',
      '2026-12-03T24:00:00',
      '2026-12-03T14:60:00',
      '2026-12-03T14:14:00Z',
    ]) {
      expect(wallClockWords(odd)).toBe(odd);
    }
  });

  test('any real reading names its own day and its own hour and minute', () => {
    process.env.TZ = 'Asia/Kathmandu';
    fc.assert(
      fc.property(
        // `noInvalidDate`: fast-check's dates include an invalid one unless told not to.
        fc.date({
          min: new Date('1980-01-01T00:00:00Z'),
          max: new Date('2100-12-31T23:59:59Z'),
          noInvalidDate: true,
        }),
        (d) => {
          const local = d.toISOString().slice(0, 19);
          const words = wallClockWords(local);
          expect(words).toBe(
            `${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${local.slice(11, 16)}`,
          );
        },
      ),
    );
  });
});

describe('a clock’s offset from UTC', () => {
  test('hours, and minutes only when there are some, with a true minus sign', () => {
    expect(utcOffsetWords(-300)).toBe('UTC\u22125');
    expect(utcOffsetWords(330)).toBe('UTC+5:30');
    expect(utcOffsetWords(345)).toBe('UTC+5:45');
    expect(utcOffsetWords(-210)).toBe('UTC\u22123:30');
    expect(utcOffsetWords(840)).toBe('UTC+14');
    expect(utcOffsetWords(-720)).toBe('UTC\u221212');
    expect(utcOffsetWords(0)).toBe('UTC');
  });

  test('none, or one that isn’t a whole number of minutes, says nothing', () => {
    expect(utcOffsetWords(undefined)).toBeNull();
    expect(utcOffsetWords(30.5)).toBeNull();
    expect(utcOffsetWords(Number.NaN)).toBeNull();
  });
});
