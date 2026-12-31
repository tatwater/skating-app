import {
  dayStartOf,
  endTimeRow,
  FRESHNESS_WINDOW_MS,
  freshnessRefusal,
  startWithEnd,
  WHEN_CHIP_COUNT,
  zonedInstantOnDayOf,
  zonedMinuteOfDay,
  zonedParts,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BOARD_NOW_NH } from '@/test/boardNow';
import {
  calendarCaption,
  calendarDays,
  chipsAt,
  dayIsLive,
  EDGE_GRACE_MS,
  earliestEndOn,
  endChips,
  endOnDay,
  ladderOnDay,
  offeredEndChips,
} from './reportCalendar';

const ZONES = [
  'America/New_York',
  'America/Los_Angeles',
  'UTC',
  'Asia/Kolkata',
  'Australia/Lord_Howe',
  'Pacific/Chatham',
  'America/Phoenix',
];
const HOUR = 3600_000;
const nowish = fc.integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2029, 0, 1) });
const MINUTE = 60_000;
// Saturday 16 January 2027, 11:52 AM in New Hampshire — the boards' "today".
const BOARD_NOW = BOARD_NOW_NH;
const NH = 'America/New_York';

describe('calendarDays — the boards', () => {
  const days = calendarDays(BOARD_NOW, NH);

  it('draws two rows, last week and this one, Sunday first', () => {
    expect(days).toHaveLength(14);
    expect(days.map((d) => d.dayOfMonth)).toEqual([
      3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
    ]);
    expect(days.filter((d) => d.today).map((d) => d.dayOfMonth)).toEqual([16]);
    expect(days.some((d) => d.future)).toBe(false);
  });

  it('lights the days an end time can still post on, and no others', () => {
    expect(days.filter((d) => d.live).map((d) => d.dayOfMonth)).toEqual([
      9, 10, 11, 12, 13, 14, 15, 16,
    ]);
  });

  it('draws the days after today, never live', () => {
    const wednesday = calendarDays(Date.UTC(2027, 0, 13, 15), NH);
    const future = wednesday.filter((d) => d.future);
    expect(future.map((d) => d.dayOfMonth)).toEqual([14, 15, 16]);
    expect(future.every((d) => !d.live)).toBe(true);
  });

  it('captions the month, or the two it spans', () => {
    expect(calendarCaption(days, NH)).toBe('January 2027');
    expect(calendarCaption(calendarDays(Date.UTC(2027, 1, 2, 15), NH), NH)).toBe(
      'January – February 2027',
    );
    expect(calendarCaption([], NH)).toBe('');
  });
});

/** The calendar's invariants at one `now`: whole local days, Sunday first, today in row two. */
function expectWholeDays(now: number, zone: string) {
  const days = calendarDays(now, zone);
  expect(days).toHaveLength(14);
  for (let i = 0; i < 14; i++) {
    const day = days[i] as { startMs: number; endMs: number };
    if (i < 13) expect(day.endMs).toBe(days[i + 1]?.startMs);
    const p = zonedParts(day.startMs, zone);
    expect(new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()).toBe(i % 7);
    expect(p.hour * 60 + p.minute).toBe(0);
    // A local day is 23, 24, or 25 hours (or 23.5/24.5 at Lord Howe) — never two days.
    expect(day.endMs - day.startMs).toBeGreaterThanOrEqual(23 * HOUR);
    expect(day.endMs - day.startMs).toBeLessThanOrEqual(25 * HOUR);
  }
  const today = days.findIndex((d) => d.today);
  expect(today).toBeGreaterThanOrEqual(7);
  expect(now).toBeGreaterThanOrEqual((days[today] as { startMs: number }).startMs);
  expect(now).toBeLessThan((days[today] as { endMs: number }).endMs);
  for (const day of days) {
    expect(day.live).toBe(day.startMs <= now && day.endMs - MINUTE >= now - FRESHNESS_WINDOW_MS);
  }
}

describe('calendarDays — across a DST change', () => {
  // Each `now` sits in the hour where stepping back by 24-hour blocks reads the wrong date: just
  // after midnight the week after spring-forward, just before midnight the week after fall-back.
  const cases: [string, number, string][] = [
    ['New York, 00:30 the day after spring-forward', Date.UTC(2026, 2, 9, 4, 30), NH],
    ['New York, 00:10 the Saturday after spring-forward', Date.UTC(2026, 2, 14, 4, 10), NH],
    ['New York, 23:30 the day after fall-back', Date.UTC(2026, 10, 3, 4, 30), NH],
    ['New York, 23:59 the Saturday after fall-back', Date.UTC(2026, 10, 8, 4, 59), NH],
    ['New York, 01:30 the second time on fall-back night', Date.UTC(2026, 10, 1, 6, 30), NH],
    ['Phoenix, no DST, the same instants', Date.UTC(2026, 2, 9, 7, 30), 'America/Phoenix'],
    ['Phoenix, 23:30 after fall-back elsewhere', Date.UTC(2026, 10, 3, 6, 30), 'America/Phoenix'],
    ['Kolkata, a half-hour offset', Date.UTC(2026, 2, 8, 18, 45), 'Asia/Kolkata'],
    [
      'Lord Howe, a half-hour DST, after it ends',
      Date.UTC(2026, 3, 5, 13, 20),
      'Australia/Lord_Howe',
    ],
    [
      'Chatham, a 45-minute offset, after DST starts',
      Date.UTC(2026, 8, 27, 11, 30),
      'Pacific/Chatham',
    ],
  ];
  for (const [name, now, zone] of cases) {
    it(name, () => expectWholeDays(now, zone));
  }
});

describe('calendarDays — the server rule, at every now (D199)', () => {
  const nowArb = fc.integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2029, 0, 1) });
  const zoneArb = fc.constantFrom(...ZONES);

  it('tiles fourteen whole local days, Sunday to Saturday, with today in the second row', () => {
    fc.assert(fc.property(nowArb, zoneArb, (now, zone) => expectWholeDays(now, zone)));
  });

  it('draws a day live exactly when some end time on it passes the server predicate', () => {
    fc.assert(
      fc.property(
        nowArb,
        zoneArb,
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 8, maxLength: 8 }),
        (now, zone, fractions) => {
          for (const day of calendarDays(now, zone)) {
            // The accepted end times are one interval, [now − 7 days, now], in whole minutes.
            const overlaps = day.startMs <= now && day.endMs - MINUTE >= now - FRESHNESS_WINDOW_MS;
            expect(day.live).toBe(overlaps);
            const minutes = (day.endMs - day.startMs) / MINUTE;
            const samples = [
              day.startMs,
              day.endMs - MINUTE,
              ...fractions.map((f) => day.startMs + Math.floor(f * (minutes - 1)) * MINUTE),
            ].filter((ms) => ms <= now);
            const anyAccepted = samples.some((ms) => freshnessRefusal(ms, now) === null);
            // A sample the server accepts is on a live day, always.
            if (anyAccepted) expect(day.live).toBe(true);
            // A dead day's every instant up to now is refused.
            if (!day.live) expect(anyAccepted).toBe(false);
          }
          const live = calendarDays(now, zone).filter((d) => d.live).length;
          expect(live).toBeGreaterThanOrEqual(7);
          expect(live).toBeLessThanOrEqual(9);
        },
      ),
    );
  });
});

describe('moving the end time to another day', () => {
  it('dayIsLive refuses a day that has not started', () => {
    expect(dayIsLive(BOARD_NOW + HOUR, BOARD_NOW + 2 * HOUR, BOARD_NOW)).toBe(false);
  });

  it('keeps the clock and moves the date', () => {
    const end = Date.UTC(2027, 0, 16, 16, 30); // 11:30 AM
    const thursday = dayStartOf(Date.UTC(2027, 0, 14, 15), NH);
    expect(endOnDay(end, thursday, NH)).toBe(Date.UTC(2027, 0, 14, 16, 30));
  });

  it('keeps a clock that day hasn’t come to yet: theirs to change, not ours', () => {
    const eveningBefore = Date.UTC(2027, 0, 15, 23); // 6 PM Friday
    const moved = endOnDay(eveningBefore, dayStartOf(BOARD_NOW, NH), NH);
    expect(moved).toBe(eveningBefore + 24 * HOUR);
    expect(moved).toBeGreaterThan(BOARD_NOW);
  });

  it('moves the ladder with it, and always has a time to offer on the oldest day', () => {
    const row = endTimeRow({ openedAtMs: BOARD_NOW, nowMs: BOARD_NOW, timeZone: NH, sun: null });
    const today = dayStartOf(BOARD_NOW, NH);
    expect(ladderOnDay(row.chips, today, BOARD_NOW, NH)).toEqual(row.chips);
    const thursday = dayStartOf(Date.UTC(2027, 0, 14, 15), NH);
    const moved = ladderOnDay(row.chips, thursday, BOARD_NOW, NH);
    expect(moved).toHaveLength(row.chips.length);
    expect(moved.every((c) => !c.pinned && c.precision === 'half_hour')).toBe(true);
    expect(moved[1]?.ms).toBe((row.chips[1]?.ms ?? 0) - 2 * 24 * HOUR);
    const lastSaturday = dayStartOf(Date.UTC(2027, 0, 9, 15), NH);
    // Open since 11:52: the first half hours with some room to finish the report in.
    const oldest = ladderOnDay(row.chips.slice(0, 3), lastSaturday, BOARD_NOW, NH);
    expect(oldest.map((c) => c.ms)).toEqual([
      Date.UTC(2027, 0, 9, 18, 30),
      Date.UTC(2027, 0, 9, 18),
      Date.UTC(2027, 0, 9, 17, 30),
    ]);
    expect(ladderOnDay([], today, BOARD_NOW, NH)).toEqual([]);
  });

  it('never offers a moved chip the server would refuse', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2029, 0, 1) }),
        fc.constantFrom(...ZONES),
        fc.integer({ min: 0, max: 13 }),
        (now, zone, cell) => {
          const row = endTimeRow({ openedAtMs: now, nowMs: now, timeZone: zone, sun: null });
          const day = calendarDays(now, zone)[cell] as { startMs: number };
          for (const chip of ladderOnDay(row.chips, day.startMs, now, zone)) {
            expect(chip.ms).toBeLessThanOrEqual(now);
            expect(freshnessRefusal(chip.ms, now)).toBeNull();
          }
        },
      ),
    );
  });
});

describe('the oldest day, only part of it inside the week (D199)', () => {
  const nowArb = fc
    .integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2029, 0, 1) })
    // Both edges of a day get their share: the last minutes and the first.
    .chain((ms) =>
      fc.constantFrom(...ZONES).chain((zone) => {
        const midnight = dayStartOf(ms, zone);
        return fc
          .oneof(
            fc.constant(ms),
            fc.integer({ min: -20 * MINUTE, max: 20 * MINUTE }).map((d) => midnight + d),
          )
          .map((now) => ({ now, zone }));
      }),
    );

  it.each([
    // The same instant is 11:52 AM in New Hampshire and 8:52 AM in California.
    [NH, Date.UTC(2027, 0, 9, 16, 52)],
    ['America/Los_Angeles', Date.UTC(2027, 0, 9, 16, 52)],
  ])('in %s starts at the minute it is now', (zone, earliest) => {
    const day = dayStartOf(earliest, zone);
    expect(earliestEndOn(day, BOARD_NOW, zone)).toBe(earliest);
    expect(freshnessRefusal(earliest, BOARD_NOW)).toBeNull();
    expect(freshnessRefusal(earliest - MINUTE, BOARD_NOW)).toBe('too_old');
    // 7 AM had gone by in both. It's kept as the time they gave, which the week refuses.
    const sevenAm = endOnDay(dayStartOf(BOARD_NOW, zone) + 7 * HOUR, day, zone);
    expect(sevenAm).toBe(day + 7 * HOUR);
    expect(freshnessRefusal(sevenAm, BOARD_NOW)).toBe('too_old');
    // 5 PM had not.
    const fivePm = endOnDay(dayStartOf(BOARD_NOW - 24 * HOUR, zone) + 17 * HOUR, day, zone);
    expect(freshnessRefusal(fivePm, BOARD_NOW)).toBeNull();
  });

  it.each([NH, 'America/Los_Angeles', 'Asia/Kolkata'])(
    'in %s is there until its last minute has gone, and then isn’t',
    (zone) => {
      const midnight = dayStartOf(BOARD_NOW, zone);
      const lastWeek = (now: number) =>
        calendarDays(now, zone).find((d) => d.startMs === midnight - 8 * 24 * HOUR);
      expect(lastWeek(midnight - MINUTE)?.live).toBe(true);
      expect(lastWeek(midnight - MINUTE + 1)?.live).toBe(false);
      expect(lastWeek(midnight)?.live).toBe(false);
      // With one minute of it left, that minute is what is offered.
      const day = midnight - 8 * 24 * HOUR;
      const chip = { ms: midnight - 5 * HOUR, precision: 'half_hour' as const, pinned: false };
      expect(ladderOnDay([chip], day, midnight - MINUTE, zone).map((c) => c.ms)).toEqual([
        midnight - 7 * 24 * HOUR - MINUTE,
      ]);
    },
  );

  it('offers a time that posts on every day the calendar offers, whatever the zone', () => {
    fc.assert(
      fc.property(nowArb, fc.boolean(), ({ now, zone }, coarse) => {
        const row = endTimeRow({ openedAtMs: now, nowMs: now, timeZone: zone, sun: null });
        const chips = offeredEndChips(row, coarse);
        for (const day of calendarDays(now, zone)) {
          if (!day.live) continue;
          const ladder = ladderOnDay(chips, day.startMs, now, zone);
          if (!day.today && day.startMs !== dayStartOf(chips[0]?.ms ?? now, zone))
            expect(ladder.length).toBeGreaterThan(0);
          const edge = earliestEndOn(day.startMs, now, zone);
          for (const chip of day.today ? [] : ladder) {
            expect(freshnessRefusal(chip.ms, now)).toBeNull();
            expect(dayStartOf(chip.ms, zone)).toBe(day.startMs);
            if (edge !== null)
              expect(chip.ms).toBeGreaterThanOrEqual(
                Math.min(edge + EDGE_GRACE_MS, day.endMs - MINUTE),
              );
          }
        }
      }),
    );
  });
});

describe('endOnDay — their clock, on the day they picked', () => {
  it('is that clock on that day, in every zone, whatever now is', () => {
    fc.assert(
      fc.property(nowish, fc.constantFrom(...ZONES), fc.nat({ max: 1439 }), (now, zone, minute) => {
        const from = zonedInstantOnDayOf(now, minute, zone);
        for (const day of calendarDays(now, zone)) {
          const end = endOnDay(from, day.startMs, zone);
          expect(dayStartOf(end, zone)).toBe(day.startMs);
          // The same reading, but for one a clock change skips on that day.
          const apart = Math.abs(zonedMinuteOfDay(end, zone) - zonedMinuteOfDay(from, zone));
          expect(apart).toBeLessThanOrEqual(60);
        }
      }),
    );
  });
});

describe('startWithEnd — the start goes with the day', () => {
  it('is always before the end, and keeps the clocks or the length, in every zone', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2029, 0, 1) }),
        fc.constantFrom(...ZONES),
        fc.integer({ min: 0, max: 7 }),
        fc.integer({ min: 0, max: 1439 }),
        fc.integer({ min: 1, max: 12 * 60 }),
        (now, zone, back, minute, length) => {
          const live = calendarDays(now, zone).filter((d) => d.live);
          const from = endOnDay(
            dayStartOf(now, zone) + minute * MINUTE,
            dayStartOf(now, zone),
            zone,
          );
          const start = from - length * MINUTE;
          const day = live[Math.min(back, live.length - 1)] as { startMs: number };
          const to = endOnDay(from, day.startMs, zone);
          const moved = startWithEnd(start, from, to, zone);
          if (day.startMs === dayStartOf(from, zone)) {
            expect(moved).toBe(start);
            return;
          }
          expect(moved).toBeLessThan(to);
          // To the hour a clock change can put between them.
          expect(Math.abs(to - moved - length * MINUTE)).toBeLessThanOrEqual(HOUR);
        },
      ),
    );
  });
});

describe('chipsAt — now keeps time', () => {
  const chips = [
    { ms: BOARD_NOW, precision: 'minute' as const, pinned: true },
    { ms: BOARD_NOW - 22 * MINUTE, precision: 'half_hour' as const, pinned: false },
  ];
  const later = BOARD_NOW + 9 * MINUTE + 12_345;

  it('moves the one called now to this minute, and nothing else', () => {
    expect(chipsAt(chips, BOARD_NOW + 59_999, undefined)).toEqual(chips);
    expect(chipsAt(chips, later, undefined)).toEqual([
      { ...chips[0], ms: BOARD_NOW + 9 * MINUTE },
      chips[1],
    ]);
  });

  it('leaves it the minute they gave while it is their answer, and calls it now no longer', () => {
    expect(chipsAt(chips, later, BOARD_NOW)).toEqual([{ ...chips[0], pinned: false }, chips[1]]);
    expect(chipsAt(chips, BOARD_NOW, BOARD_NOW)).toEqual(chips);
  });
});

describe('endChips — another day’s times are that day’s', () => {
  // 7:37 PM on the lake, the sun down since 4:36.
  const evening = Date.UTC(2027, 0, 17, 0, 37);
  const sunAt = (ms: number) => {
    const day = dayStartOf(ms, NH);
    return { sunriseMs: day + 7.3 * HOUR, sunsetMs: day + 16.6 * HOUR };
  };
  const ask = (dayStartMs: number, more: Partial<Parameters<typeof endChips>[0]> = {}) =>
    endChips({
      arrivedAt: evening,
      now: evening,
      dayStartMs,
      timeZone: NH,
      sunAt,
      coarsePointer: true,
      chosenMs: undefined,
      ...more,
    });
  const hours = (chips: readonly { ms: number }[]) =>
    chips.map((c) => zonedMinuteOfDay(c.ms, NH) / 60);
  const today = dayStartOf(evening, NH);
  const yesterday = today - 24 * HOUR;

  it('has no time of this evening’s for yesterday, on a phone or off it', () => {
    expect(hours(ask(today).chips)).toEqual([19 + 37 / 60, 16.5, 10.5]);
    for (const coarsePointer of [true, false]) {
      const { chips } = ask(yesterday, { coarsePointer });
      expect(hours(chips)).toEqual([16.5, 13.5, 10.5]);
      expect(chips.every((c) => dayStartOf(c.ms, NH) === yesterday && !c.pinned)).toBe(true);
    }
  });

  it('has yesterday’s own light in the morning too, before those hours have come today', () => {
    const morning = today + 9 * HOUR;
    const { chips } = ask(yesterday, { arrivedAt: morning, now: morning });
    expect(hours(chips)).toEqual([16.5, 13.5, 10.5]);
  });

  it('just past midnight, has none of last night’s half hours under today', () => {
    const late = today + 24 * HOUR + 58 * MINUTE;
    for (const coarsePointer of [true, false]) {
      const at = { arrivedAt: late, now: late, coarsePointer };
      const { chips } = ask(dayStartOf(late, NH), at);
      expect(hours(chips)).toEqual(coarsePointer ? [58 / 60, 0.5, 0] : [0.5, 0]);
      // Yesterday has its own, whichever of its times was picked.
      for (const chosenMs of [undefined, today + 14 * HOUR, today + 23.5 * HOUR])
        expect(hours(ask(today, { ...at, chosenMs }).chips)).toEqual([16.5, 13.5, 10.5]);
    }
  });

  it('offers no "now" on the day they opened it once it’s the next one, and one on that', () => {
    const past = today + 24 * HOUR + 5 * MINUTE;
    expect(ask(today, { now: past }).chips.some((c) => c.pinned)).toBe(false);
    expect(ask(today + 24 * HOUR, { now: past }).chips[0]).toMatchObject({
      ms: past,
      pinned: true,
    });
  });

  it('has a report’s own day to press in Edit, however long ago it was', () => {
    const longAgo = today - 90 * 24 * HOUR;
    expect(ask(longAgo).chips).toEqual([]);
    expect(ask(longAgo, { editing: true }).chips).toHaveLength(3);
    // Nor is a day the week runs out on cut short.
    const edge = today - 7 * 24 * HOUR;
    expect(hours(ask(edge, { editing: true }).chips)).toEqual([16.5, 13.5, 10.5]);
  });

  it('keeps the oldest day’s times that can still post, and fills in for the rest', () => {
    // A week ago to the minute it was 11:52 AM, and the late morning is out of the week.
    const { chips } = ask(dayStartOf(BOARD_NOW, NH) - 7 * 24 * HOUR, {
      arrivedAt: BOARD_NOW,
      now: BOARD_NOW,
    });
    expect(hours(chips)).toEqual([16.5, 13.5, 12.5]);
  });

  it('without a sun to go by, moves today’s half hours, and never the minute it is', () => {
    const { chips, overTheDay } = ask(yesterday, { sunAt: () => null });
    expect(overTheDay).toBe(false);
    expect(hours(chips)).toEqual([19.5, 19, 18.5]);
  });
});

describe('offeredEndChips — the row the web draws (founder, 2026-11-07)', () => {
  const row = endTimeRow({ openedAtMs: BOARD_NOW, nowMs: BOARD_NOW, timeZone: NH, sun: null });

  it('under a finger: the pinned minute, then half hours, capped at the count', () => {
    const offered = offeredEndChips(row, true);
    expect(offered).toHaveLength(WHEN_CHIP_COUNT);
    expect(offered[0]?.pinned).toBe(true);
    expect(offered.slice(1).every((c) => !c.pinned)).toBe(true);
  });

  it('on a desk: no "now" — the pinned minute is not when anyone got off', () => {
    const offered = offeredEndChips(row, false);
    expect(offered).toHaveLength(WHEN_CHIP_COUNT);
    expect(offered.every((c) => !c.pinned)).toBe(true);
    expect(offered.map((c) => c.ms)).toEqual(
      row.chips
        .filter((c) => !c.pinned)
        .slice(0, WHEN_CHIP_COUNT)
        .map((c) => c.ms),
    );
  });

  it('in the evening: the day’s own times, and a finger’s "now" in the place of the middle one', () => {
    // 8 PM in January, on a lake where the sun set at 4:36.
    const openedAt = Date.UTC(2027, 0, 17, 1);
    const sun = {
      sunriseMs: Date.UTC(2027, 0, 16, 12, 17),
      sunsetMs: Date.UTC(2027, 0, 16, 21, 36),
    };
    const evening = endTimeRow({ openedAtMs: openedAt, nowMs: openedAt, timeZone: NH, sun });
    const clocks = (coarse: boolean) =>
      offeredEndChips(evening, coarse).map((c) => zonedMinuteOfDay(c.ms, NH) / 60);
    expect(clocks(false)).toEqual([16.5, 13.5, 10.5]);
    expect(clocks(true)).toEqual([20, 16.5, 10.5]);
    // The same three on another day they pick.
    const yesterday = dayStartOf(openedAt, NH) - 24 * HOUR;
    expect(
      ladderOnDay(offeredEndChips(evening, false), yesterday, openedAt, NH).map((c) => [
        dayStartOf(c.ms, NH),
        zonedMinuteOfDay(c.ms, NH) / 60,
      ]),
    ).toEqual([16.5, 13.5, 10.5].map((h) => [yesterday, h]));
  });

  it('never offers more than the count, from whatever the ladder holds (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2029, 0, 1) }),
        fc.constantFrom(...ZONES),
        fc.boolean(),
        (now, zone, coarse) => {
          const row = endTimeRow({ openedAtMs: now, nowMs: now, timeZone: zone, sun: null });
          const offered = offeredEndChips(row, coarse);
          expect(offered.length).toBeLessThanOrEqual(WHEN_CHIP_COUNT);
          if (!coarse) expect(offered.every((c) => !c.pinned)).toBe(true);
        },
      ),
    );
  });
});
