import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { beforeSunset, daylightBetween, earlierPictures, inTheDay, joinsTheDay } from './day';
import {
  CAMERA_CLOCK_SLACK_MS,
  DAY_EVERY_MS,
  DAY_HEAVY_BYTES,
  DAY_KEEP_MS,
  MAX_DAY_PICTURES,
} from './settings';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.UTC(2027, 0, 2, 0, 14); // 7:14 PM on January 1 in Vermont
const CHAMPLAIN = { lat: 44.05, lng: -73.45 };
const LIGHT = 100_000;

describe('inTheDay', () => {
  it('ends at 24 hours, and an unsure time is never in it', () => {
    expect(inTheDay(NOW - DAY_KEEP_MS + 1, NOW)).toBe(true);
    expect(inTheDay(NOW - DAY_KEEP_MS, NOW)).toBe(false);
    for (const at of [Number.NaN, Number.POSITIVE_INFINITY, NOW + CAMERA_CLOCK_SLACK_MS + 1]) {
      expect(inTheDay(at, NOW)).toBe(false);
    }
  });
});

describe('joinsTheDay', () => {
  const at = Date.UTC(2027, 0, 1, 20, 1);
  const joins = (held: number[], bytes = LIGHT, changedAt = at) =>
    joinsTheDay({ changedAt, bytes }, { newestAt: NOW, held }, NOW);

  it('keeps the first of each half hour of the clock', () => {
    expect(joins([])).toBe(true);
    expect(joins([at - 2 * MIN])).toBe(true);
    expect(joins([at - MIN])).toBe(false);
    expect(joins([at + 28 * MIN])).toBe(false);
    expect(joins([at + 29 * MIN])).toBe(true);
  });

  it('keeps a heavy one only each hour', () => {
    expect(joins([at + 29 * MIN], DAY_HEAVY_BYTES)).toBe(true);
    expect(joins([at + 29 * MIN], DAY_HEAVY_BYTES + 1)).toBe(false);
    expect(joins([at + 59 * MIN], DAY_HEAVY_BYTES + 1)).toBe(true);
  });

  it('never one that isn’t older than the newest, or is past a day', () => {
    expect(joins([], LIGHT, NOW)).toBe(false);
    expect(joins([], LIGHT, NOW - DAY_KEEP_MS)).toBe(false);
  });

  it('however often a camera changes, its day is bounded and has no gap wider than it must', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: MIN, max: 90 * MIN }), fc.integer({ max: 2e6 })), {
          maxLength: 300,
        }),
        (pictures) => {
          let held: number[] = [];
          let newest = { changedAt: NOW, bytes: LIGHT };
          for (const [wait, bytes] of pictures) {
            const changedAt = newest.changedAt + wait;
            held = held.filter((h) => inTheDay(h, changedAt));
            if (joinsTheDay(newest, { newestAt: changedAt, held }, changedAt)) {
              held.push(newest.changedAt);
            } else {
              // What goes leaves another from the same hour behind.
              const was = newest.changedAt;
              expect(held.some((h) => Math.floor(h / HOUR) === Math.floor(was / HOUR))).toBe(true);
            }
            newest = { changedAt, bytes };
            expect(held.length).toBeLessThanOrEqual(MAX_DAY_PICTURES);
            expect(held.every((h) => h < changedAt && changedAt - h < DAY_KEEP_MS)).toBe(true);
          }
        },
      ),
    );
  });
});

describe('earlierPictures', () => {
  it('gives only what is older than the newest and inside a day, oldest first, on any clock', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: NOW - 60 * HOUR, max: NOW + 20 * HOUR })),
        fc.integer({ min: NOW - 60 * HOUR, max: NOW + HOUR }),
        fc.integer({ min: NOW - 30 * HOUR, max: NOW + 30 * HOUR }),
        (times, newestAt, now) => {
          const shown = earlierPictures(
            times.map((changedAt) => ({ changedAt })),
            newestAt,
            now,
          ).map((p) => p.changedAt);
          expect(shown).toEqual([...shown].sort((a, b) => a - b));
          for (const t of shown) {
            expect(t).toBeLessThan(newestAt);
            expect(now - t).toBeLessThan(DAY_KEEP_MS);
          }
        },
      ),
    );
  });
});

describe('before sunset', () => {
  const pictures = (...hoursAgo: number[]) =>
    hoursAgo.map((h) => ({ changedAt: NOW - h * HOUR, gotAt: NOW - h * HOUR + MIN }));

  it('the sun’s day is the lake’s own', () => {
    const [today] = daylightBetween(CHAMPLAIN, NOW - 12 * HOUR, NOW);
    const near = (at: number | undefined, want: number) =>
      expect(Math.abs((at as number) - want)).toBeLessThan(3 * MIN);
    near(today?.sunriseMs, Date.UTC(2027, 0, 1, 12, 28));
    near(today?.sunsetMs, Date.UTC(2027, 0, 1, 21, 25));
    // Two afternoons can touch one 24 hours.
    expect(daylightBetween(CHAMPLAIN, NOW - 30 * HOUR, NOW)).toHaveLength(2);
    expect(daylightBetween({ lat: 51.5, lng: 0 }, NOW - 24 * HOUR, NOW)).toHaveLength(1);
    expect(daylightBetween({ lat: 60, lng: 25 }, NOW - 24 * HOUR, NOW)).toHaveLength(1);
    expect(daylightBetween({ lat: 89, lng: 0 }, NOW - 24 * HOUR, NOW)).toEqual([]);
  });

  it('after dark it’s the last one from while it was light', () => {
    // 4:14 PM is before sunset; 5:14 PM isn't.
    const day = pictures(8, 4, 3, 2, 1);
    expect(beforeSunset(day, { changedAt: NOW, gotAt: NOW }, CHAMPLAIN, NOW)).toEqual(day[2]);
    expect(
      beforeSunset([...day].reverse(), { changedAt: NOW, gotAt: NOW }, CHAMPLAIN, NOW)?.changedAt,
    ).toBe(NOW - 3 * HOUR);
  });

  it('one we only got in the dark isn’t it, though its time is from the afternoon', () => {
    const [four] = pictures(3);
    const dark = { changedAt: NOW - 2.9 * HOUR, gotAt: NOW - 1.7 * HOUR };
    expect(
      beforeSunset([four, dark] as never, { changedAt: NOW, gotAt: NOW }, CHAMPLAIN, NOW),
    ).toEqual(four);
    expect(beforeSunset([dark], { changedAt: NOW, gotAt: NOW }, CHAMPLAIN, NOW)).toBeNull();
  });

  it('a newest one we only got in the dark leaves the button, though its time is from the afternoon', () => {
    const day = pictures(4);
    expect(
      beforeSunset(day, { changedAt: NOW - 3 * HOUR, gotAt: NOW - MIN }, CHAMPLAIN, NOW),
    ).toEqual(day[0]);
    // Got at dusk, minutes after it changed, it's from before sunset as well.
    const [, today] = daylightBetween(CHAMPLAIN, NOW - 30 * HOUR, NOW);
    const set = today?.sunsetMs as number;
    const dusk = { changedAt: set - 8 * MIN, gotAt: set + 2 * MIN };
    expect(beforeSunset(day, dusk, CHAMPLAIN, NOW)).toBeNull();
    expect(beforeSunset(day, { ...dusk, changedAt: set + MIN }, CHAMPLAIN, NOW)).toEqual(day[0]);
  });

  it('before dawn it’s yesterday’s', () => {
    const early = NOW + 11 * HOUR;
    expect(
      beforeSunset(pictures(3, 2), { changedAt: early, gotAt: early }, CHAMPLAIN, early)?.changedAt,
    ).toBe(NOW - 3 * HOUR);
  });

  it('it isn’t dark till half an hour after sunset, nor from half an hour before sunrise', () => {
    const [, today] = daylightBetween(CHAMPLAIN, NOW - 30 * HOUR, NOW + 12 * HOUR);
    const set = today?.sunsetMs as number;
    const rise = (today?.sunriseMs as number) + 24 * HOUR;
    const lit = [{ changedAt: set - 10 * MIN, gotAt: set - MIN }];
    const at = (now: number) =>
      beforeSunset(lit, { changedAt: now - MIN, gotAt: now - MIN }, CHAMPLAIN, now);
    expect(at(set + 29 * MIN)).toBeNull();
    expect(at(set + 31 * MIN)).toEqual(lit[0]);
    expect(at(rise - 35 * MIN)).toEqual(lit[0]);
    expect(at(rise - 25 * MIN)).toBeNull();
  });

  it('there’s none by day, from a camera that stopped before dark, or with nothing from while it was light', () => {
    const noon = NOW - 7 * HOUR;
    expect(
      beforeSunset(pictures(8, 9), { changedAt: noon, gotAt: noon }, CHAMPLAIN, noon),
    ).toBeNull();
    expect(
      beforeSunset(
        pictures(8),
        { changedAt: NOW - 3 * HOUR, gotAt: NOW - 3 * HOUR },
        CHAMPLAIN,
        NOW,
      ),
    ).toBeNull();
    expect(beforeSunset(pictures(2, 1), { changedAt: NOW, gotAt: NOW }, CHAMPLAIN, NOW)).toBeNull();
    // From before sunrise that day: as dark as now.
    expect(beforeSunset(pictures(13), { changedAt: NOW, gotAt: NOW }, CHAMPLAIN, NOW)).toBeNull();
    expect(
      beforeSunset(pictures(3), { changedAt: NOW, gotAt: NOW }, { lat: 89, lng: 0 }, NOW),
    ).toBeNull();
  });
});

it('a half hour divides a day, so the cap is a whole number', () => {
  expect(Number.isInteger(MAX_DAY_PICTURES)).toBe(true);
  expect(DAY_KEEP_MS % DAY_EVERY_MS).toBe(0);
});
