import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import {
  fileTimeFields,
  formatWallClock,
  parseWallClock,
  photoTimeFields,
  pickedPhotoTime,
  placementInstant,
  readExifTakenAt,
} from './photoTime';
import { zonedParts } from './zonedTime';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const ZONES = [
  'America/New_York',
  'America/Denver',
  'America/St_Johns',
  'Europe/London',
  'Asia/Kolkata',
  'Australia/Lord_Howe',
  'Pacific/Chatham',
  'UTC',
];

describe('readExifTakenAt — an EXIF time, and whether it is an instant', () => {
  it('reads a time with its offset as an instant, and keeps the wall clock', () => {
    expect(readExifTakenAt('2026:01:10 14:05:00', '-05:00')).toEqual({
      ms: Date.parse('2026-01-10T19:05:00Z'),
      exact: true,
      wall: '2026-01-10T14:05:00',
    });
    expect(readExifTakenAt('2026:07:04 09:30:15', '+05:30')).toEqual({
      ms: Date.parse('2026-07-04T04:00:15Z'),
      exact: true,
      wall: '2026-07-04T09:30:15',
    });
    // Dashes and a `T` are what some writers put; the offset may carry spaces.
    expect(readExifTakenAt('2026-01-10T14:05:00', ' +00:00 ')?.exact).toBe(true);
  });

  it('reads a time with no usable offset in this runtime’s zone, and says it is not exact', () => {
    const local = new Date(2026, 0, 10, 14, 5, 0).getTime();
    // Out of the image cleaner's bounds: wider than ±14:00, or not a multiple of 15 minutes.
    for (const offset of [
      undefined,
      '',
      'EST',
      '+5:00',
      '+15:00',
      '+14:15',
      '-05:75',
      '+05:07',
      5,
    ]) {
      expect(readExifTakenAt('2026:01:10 14:05:00', offset)).toEqual({
        ms: local,
        exact: false,
        wall: '2026-01-10T14:05:00',
      });
    }
  });

  it('refuses what is not a real calendar time', () => {
    for (const wall of [
      undefined,
      12,
      '',
      'yesterday',
      '0000:00:00 00:00:00',
      '2026:02:30 10:00:00',
      '2026:13:01 10:00:00',
      '2026:01:10 24:00:00',
      '2026:01:10 10:60:00',
      '2026:01:10 10:00:60',
      '1899:12:31 10:00:00',
      '1979:12:31 23:59:59',
      '2101:01:01 00:00:00',
    ]) {
      expect(readExifTakenAt(wall, '+00:00')).toBeUndefined();
    }
  });

  it('takes the image cleaner’s edges: 1980 through 2100, offsets out to ±14:00', () => {
    expect(readExifTakenAt('1980:01:01 00:00:00', '+00:00')?.exact).toBe(true);
    expect(readExifTakenAt('2100:12:31 23:59:59', '+00:00')?.exact).toBe(true);
    expect(readExifTakenAt('2026:01:10 14:05:00', '+14:00')?.exact).toBe(true);
    expect(readExifTakenAt('2026:01:10 14:05:00', '-14:00')?.exact).toBe(true);
    expect(readExifTakenAt('2026:01:10 14:05:00', '+05:45')?.exact).toBe(true);
  });

  it('an offset always means the wall clock minus the offset, to the second (property)', () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('1990-01-01T00:00:00Z'),
          max: new Date('2090-01-01T00:00:00Z'),
          noInvalidDate: true,
        }),
        fc.integer({ min: -14 * 4, max: 14 * 4 }),
        (date, quarters) => {
          const offsetMin = quarters * 15;
          const ms = Math.floor(date.getTime() / 1000) * 1000;
          // The wall clock a camera at this offset shows at instant `ms`.
          const wall = new Date(ms + offsetMin * 60_000);
          const text = `${wall.getUTCFullYear()}:${pad(wall.getUTCMonth() + 1)}:${pad(wall.getUTCDate())} ${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}:${pad(wall.getUTCSeconds())}`;
          const sign = offsetMin < 0 ? '-' : '+';
          const abs = Math.abs(offsetMin);
          const got = readExifTakenAt(text, `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`);
          return got?.exact === true && got.ms === ms;
        },
      ),
    );
  });

  it('an offset the image cleaner would refuse is never exact (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 99 }),
        fc.integer({ min: 0, max: 99 }),
        fc.constantFrom('+', '-'),
        (h, m, sign) => {
          const inBounds = m <= 59 && h * 60 + m <= 14 * 60 && m % 15 === 0;
          const got = readExifTakenAt('2026:01:10 14:05:00', `${sign}${pad(h)}:${pad(m)}`);
          return got?.exact === inBounds;
        },
      ),
    );
  });
});

describe('the stored wall clock', () => {
  it('writes and reads one form, and refuses anything else', () => {
    const p = { year: 2026, month: 1, day: 10, hour: 14, minute: 5, second: 0 };
    expect(formatWallClock(p)).toBe('2026-01-10T14:05:00');
    expect(parseWallClock('2026-01-10T14:05:00')).toEqual(p);
    for (const bad of [
      undefined,
      5,
      '2026:01:10 14:05:00',
      '2026-01-10T14:05:00Z',
      '2026-01-10 14:05:00',
      '2026-02-30T10:00:00',
      '1979-12-31T23:59:59',
    ]) {
      expect(parseWallClock(bad)).toBeNull();
    }
  });
});

describe('placementInstant — the one instant a photo is placed by (D478)', () => {
  const wallPhoto = { takenAtMs: 1, takenAtWall: '2026-01-10T14:05:00' };

  it('an exact time as it is; a wall clock in the lake’s zone; nothing without the zone', () => {
    expect(placementInstant({ takenAtMs: 5, takenAtExact: true }, undefined)).toBe(5);
    expect(placementInstant({ takenAtMs: 5, takenAtExact: true }, 'Asia/Kolkata')).toBe(5);
    expect(placementInstant(wallPhoto, 'America/New_York')).toBe(
      Date.parse('2026-01-10T19:05:00Z'),
    );
    expect(placementInstant(wallPhoto, 'Asia/Kolkata')).toBe(Date.parse('2026-01-10T08:35:00Z'));
    // No zone yet, no wall clock, a zone this runtime doesn't know, a torn stored clock: nothing.
    expect(placementInstant(wallPhoto, undefined)).toBeUndefined();
    expect(placementInstant({ takenAtMs: 5 }, 'America/New_York')).toBeUndefined();
    expect(placementInstant(wallPhoto, 'Mars/Olympus_Mons')).toBeUndefined();
    expect(placementInstant({ takenAtWall: 'noon' }, 'America/New_York')).toBeUndefined();
  });

  it('never places the hour a spring-forward skips, nor the one a fall-back repeats', () => {
    const at = (takenAtWall: string) => placementInstant({ takenAtWall }, 'America/New_York');
    expect(at('2026-03-08T02:30:00')).toBeUndefined();
    expect(at('2026-11-01T01:30:00')).toBeUndefined();
    expect(at('2026-03-08T03:30:00')).toBe(Date.parse('2026-03-08T07:30:00Z'));
    expect(at('2026-11-01T02:30:00')).toBe(Date.parse('2026-11-01T07:30:00Z'));
  });

  it('a wall clock read in a zone round-trips through that zone’s formatter (property)', () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('1990-01-01T00:00:00Z'),
          max: new Date('2090-01-01T00:00:00Z'),
          noInvalidDate: true,
        }),
        fc.constantFrom(...ZONES),
        (date, zone) => {
          const ms = Math.floor(date.getTime() / 1000) * 1000;
          const wall = formatWallClock(zonedParts(ms, zone));
          const got = placementInstant({ takenAtWall: wall }, zone);
          if (got === undefined) {
            // Only a clock the zone reads twice: the same wall an hour (or Lord Howe's half) away.
            const twice = [-3_600_000, -1_800_000, 1_800_000, 3_600_000].some(
              (d) => formatWallClock(zonedParts(ms + d, zone)) === wall,
            );
            return twice;
          }
          return got === ms && formatWallClock(zonedParts(got, zone)) === wall;
        },
      ),
    );
  });

  it('a clock the zone never shows, or shows twice, is never placed (property)', () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('1990-01-01T00:00:00Z'),
          max: new Date('2090-01-01T00:00:00Z'),
          noInvalidDate: true,
        }),
        fc.constantFrom(...ZONES),
        (date, zone) => {
          // Every wall clock of a minute, read in the zone: placed only when exactly one instant shows it.
          const p = zonedParts(date.getTime(), zone);
          const wall = formatWallClock({ ...p, second: 0 });
          const got = placementInstant({ takenAtWall: wall }, zone);
          const base = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
          const showing: number[] = [];
          for (let off = -15 * 60; off <= 15 * 60; off += 15) {
            const t = base - off * 60_000;
            if (formatWallClock(zonedParts(t, zone)) === wall) showing.push(t);
          }
          return showing.length === 1 ? got === showing[0] : got === undefined;
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('the reader’s zone never moves a placed photo (property)', () => {
  const original = process.env.TZ;
  afterEach(() => {
    process.env.TZ = original;
  });

  it('reads the same instant under two runtime zones', () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('1990-01-01T00:00:00Z'),
          max: new Date('2090-01-01T00:00:00Z'),
          noInvalidDate: true,
        }),
        fc.constantFrom(...ZONES),
        fc.constantFrom('', '-05:00', '+09:00'),
        (date, lake, offset) => {
          const p = zonedParts(date.getTime(), 'UTC');
          const exif = `${p.year}:${pad(p.month)}:${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
          const under = (tz: string) => {
            process.env.TZ = tz;
            const read = readExifTakenAt(exif, offset);
            if (read === undefined) return 'refused';
            return placementInstant(
              {
                takenAtMs: read.ms,
                ...(read.exact ? { takenAtExact: true as const } : { takenAtWall: read.wall }),
              },
              lake,
            );
          };
          return under('America/Los_Angeles') === under('Asia/Tokyo');
        },
      ),
      { numRuns: 200 },
    );
  });

  it('the runtime zone really does differ between the two readings', () => {
    process.env.TZ = 'America/Los_Angeles';
    const la = readExifTakenAt('2026:01:10 14:05:00')?.ms;
    process.env.TZ = 'Asia/Tokyo';
    const tokyo = readExifTakenAt('2026:01:10 14:05:00')?.ms;
    expect(la).not.toBe(tokyo);
  });
});

describe('a draft’s time fields, and a Google pick’s (D478, founder 2026-12-19)', () => {
  it('carries an instant as exact and a zone-less clock as its wall', () => {
    expect(photoTimeFields(undefined)).toEqual({});
    expect(photoTimeFields(readExifTakenAt('2026:01:10 14:05:00', '-05:00'))).toEqual({
      takenAtMs: Date.parse('2026-01-10T19:05:00Z'),
      takenAtExact: true,
    });
    expect(photoTimeFields(readExifTakenAt('2026:01:10 14:05:00'))).toEqual({
      takenAtMs: new Date(2026, 0, 10, 14, 5).getTime(),
      takenAtWall: '2026-01-10T14:05:00',
    });
  });

  it('the file decides where; Google’s time decides the report and day, and places only a file with none', () => {
    const google = { takenAtMs: 9_000, takenAtExact: true as const };
    // The file's instant places it; Google's time still assigns it, as before (a date edited in
    // Google Photos wins there).
    const both = pickedPhotoTime({ takenAtMs: 5_000, takenAtExact: true }, google);
    expect(both).toEqual({ takenAtMs: 9_000, takenAtInstantMs: 5_000 });
    expect(placementInstant(both, undefined)).toBe(5_000);
    expect(pickedPhotoTime({ takenAtMs: 5_000, takenAtExact: true }, {})).toEqual({
      takenAtMs: 5_000,
      takenAtExact: true,
    });
    // The file's clock, for the lake's zone; the day still by Google's time.
    expect(
      pickedPhotoTime({ takenAtMs: 5_000, takenAtWall: '2026-01-10T14:05:00' }, google),
    ).toEqual({ takenAtMs: 9_000, takenAtWall: '2026-01-10T14:05:00' });
    expect(pickedPhotoTime({ takenAtMs: 5_000, takenAtWall: '2026-01-10T14:05:00' }, {})).toEqual({
      takenAtMs: 5_000,
      takenAtWall: '2026-01-10T14:05:00',
    });
    expect(pickedPhotoTime({ takenAtWall: '2026-01-10T14:05:00' }, {})).toEqual({
      takenAtWall: '2026-01-10T14:05:00',
    });
    // No time in the file: Google's, an instant when it named its zone.
    expect(pickedPhotoTime({}, google)).toEqual(google);
    expect(pickedPhotoTime({}, { takenAtMs: 9_000 })).toEqual({ takenAtMs: 9_000 });
    expect(pickedPhotoTime({}, {})).toEqual({});
  });
});

describe('a refused time is still a time: it places nothing, and nothing stands in for it (D478)', () => {
  const ok = '2026:01:10 14:05:00';
  const google = { takenAtMs: 9_000, takenAtExact: true as const };

  it('the first date the file fills decides, and a refused one stays refused', () => {
    expect(fileTimeFields([[ok, '-05:00']])).toEqual({
      takenAtMs: Date.parse('2026-01-10T19:05:00Z'),
      takenAtExact: true,
    });
    expect(fileTimeFields([[ok, undefined]])).toEqual({
      takenAtMs: new Date(2026, 0, 10, 14, 5).getTime(),
      takenAtWall: '2026-01-10T14:05:00',
    });
    // Outside the cleaner's years, or no real time: refused, and the later tag never stands in.
    expect(
      fileTimeFields([
        ['1975:01:10 14:05:00', '-05:00'],
        [ok, '-05:00'],
      ]),
    ).toEqual({
      takenAtRefused: true,
    });
    expect(fileTimeFields([['0000:00:00 00:00:00', undefined]])).toEqual({ takenAtRefused: true });
    expect(fileTimeFields([[12345, undefined]])).toEqual({ takenAtRefused: true });
    // An offset tag filled with something that isn't an offset: refused for placing, the day kept.
    for (const bad of ['+15:00', '+05:07', 'Z', '5']) {
      expect(fileTimeFields([[ok, bad]])).toEqual({
        takenAtMs: new Date(2026, 0, 10, 14, 5).getTime(),
        takenAtRefused: true,
      });
    }
    // Blank, or blank-filled as EXIF writes an unknown time: absent, so the next tag is asked.
    expect(
      fileTimeFields([
        ['    :  :     :  :  ', undefined],
        [ok, '+00:00'],
      ]),
    ).toEqual({
      takenAtMs: Date.parse('2026-01-10T14:05:00Z'),
      takenAtExact: true,
    });
    expect(fileTimeFields([[ok, '   ']])).toMatchObject({ takenAtWall: '2026-01-10T14:05:00' });
    expect(
      fileTimeFields([
        [undefined, '-05:00'],
        [null, undefined],
        ['', undefined],
      ]),
    ).toEqual({});
  });

  it('Google’s time assigns a refused pick and never places it', () => {
    const refused = fileTimeFields([['1975:01:10 14:05:00', undefined]]);
    const picked = pickedPhotoTime(refused, google);
    expect(picked).toEqual({ takenAtMs: 9_000, takenAtRefused: true });
    expect(placementInstant(picked, 'America/New_York')).toBeUndefined();
    const badOffset = fileTimeFields([[ok, '+15:00']]);
    expect(pickedPhotoTime(badOffset, {})).toEqual({
      takenAtMs: new Date(2026, 0, 10, 14, 5).getTime(),
      takenAtRefused: true,
    });
    expect(pickedPhotoTime({ takenAtRefused: true }, {})).toEqual({ takenAtRefused: true });
    // Only a file with no time at all is placed by Google's.
    expect(placementInstant(pickedPhotoTime(fileTimeFields([]), google), undefined)).toBe(9_000);
  });

  it('a refused time never places, whatever else the draft carries (property)', () => {
    fc.assert(
      fc.property(
        fc.record({
          takenAtMs: fc.option(fc.integer(), { nil: undefined }),
          takenAtExact: fc.option(fc.constant(true as const), { nil: undefined }),
          takenAtWall: fc.option(fc.constant('2026-01-10T14:05:00'), { nil: undefined }),
          takenAtInstantMs: fc.option(fc.integer(), { nil: undefined }),
        }),
        fc.constantFrom(undefined, 'America/New_York', 'Asia/Kolkata'),
        (time, zone) => {
          const fields = Object.fromEntries(
            Object.entries(time).filter(([, v]) => v !== undefined),
          );
          return placementInstant({ ...fields, takenAtRefused: true }, zone) === undefined;
        },
      ),
    );
  });
});
