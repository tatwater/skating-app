/**
 * **The two facts read from a photo's EXIF** (`exifFacts.ts`): every validation rule at both sides of
 * its edge, in both byte orders; the reader's bounds (three IFDs, each once, nothing outside the
 * block); every prefix of a real block; random IFD soup; and each format's EXIF reaching it through
 * `cleanImage`. The blocks are built here, entry by entry, so each case says what it plants.
 */

import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { account, be32, concat, latin1, meter, metered, TooLarge, WORK_BUDGET } from './bytes';
import { type ImageFacts, readExifFacts } from './exifFacts';
import { cleanImage } from './index';
import { MAX_IFD_ENTRIES, orientationTiff } from './orientation';
import { pngChunk } from './png';
import {
  hvcCBox,
  ispe,
  makeHeif,
  makePng,
  makeWebp,
  picture,
  riffChunk,
  vp8,
  vp8xPayload,
} from './testing/containerMakers';
import { makeJpeg, seg, withSegments } from './testing/jpegMaker';

// --- A TIFF block, entry by entry ----------------------------------------------------------------

type Name = 'ifd0' | 'exif' | 'gps';
type Where = Partial<Record<Name, number>>;
/** One entry: its tag, type and count as written, and its value's bytes (inline when 4 or fewer). */
type Ent = {
  tag: number;
  type: number;
  count: number;
  data: (le: boolean, at: Where) => Uint8Array;
};

const w16 = (le: boolean, n: number) =>
  le ? Uint8Array.of(n & 255, (n >> 8) & 255) : Uint8Array.of((n >> 8) & 255, n & 255);
const w32 = (le: boolean, n: number) =>
  le
    ? Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255)
    : Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);

const EXIF_IFD = 0x8769;
const GPS_IFD = 0x8825;

/** An ASCII entry, its count the string's length and a NUL unless `nul` is false. */
const ascii = (tag: number, s: string, nul = true): Ent => ({
  tag,
  type: 2,
  count: s.length + (nul ? 1 : 0),
  data: () => latin1(nul ? `${s}\0` : s),
});
const rationals = (tag: number, ...parts: [number, number][]): Ent => ({
  tag,
  type: 5,
  count: parts.length,
  data: (le) => concat(parts.flatMap(([n, d]) => [w32(le, n), w32(le, d)])),
});
const byte = (tag: number, v: number): Ent => ({
  tag,
  type: 1,
  count: 1,
  data: () => Uint8Array.of(v),
});
/** An IFD pointer to a table by name (its offset once laid out) or to an offset. */
const pointer = (tag: number, to: Name | number, type = 4): Ent => ({
  tag,
  type,
  count: 1,
  data: (le, at) => w32(le, typeof to === 'number' ? to : (at[to] ?? 0)),
});
/** An entry written as given: its value field is these 4 bytes (an offset, when the value is larger). */
const raw = (
  tag: number,
  type: number,
  count: number,
  field: (le: boolean) => Uint8Array,
): Ent => ({
  tag,
  type,
  count,
  data: field,
});
/** `n` entries no reader wants. */
const filler = (n: number): Ent[] =>
  Array.from({ length: n }, () => ({ tag: 0x0100, type: 3, count: 1, data: (le) => w16(le, 1) }));

type Spec = {
  le?: boolean;
  /** IFD0's entries; by default a pointer to each other table given. */
  ifd0?: Ent[];
  exif?: Ent[];
  gps?: Ent[];
  /** The header's offset to IFD0, and IFD0's next-IFD offset. */
  first?: number;
  next?: Name;
};

/** **A TIFF block**: the header, then IFD0, the Exif IFD and the GPS IFD, each with its values. */
function tiff(spec: Spec): Uint8Array<ArrayBuffer> {
  const le = spec.le ?? false;
  const ifd0 = spec.ifd0 ?? [
    ...(spec.exif ? [pointer(EXIF_IFD, 'exif')] : []),
    ...(spec.gps ? [pointer(GPS_IFD, 'gps')] : []),
  ];
  const tables = (
    [
      ['ifd0', ifd0],
      ['exif', spec.exif],
      ['gps', spec.gps],
    ] as [Name, Ent[] | undefined][]
  ).filter((t): t is [Name, Ent[]] => t[1] !== undefined);
  const valueLength = (e: Ent) => e.data(le, {}).length;
  const padded = (n: number) => n + (n & 1);
  const sizeOf = (es: Ent[]) =>
    6 +
    12 * es.length +
    es.reduce((a, e) => a + (valueLength(e) > 4 ? padded(valueLength(e)) : 0), 0);
  const at: Where = {};
  let next = 8;
  for (const [name, es] of tables) {
    at[name] = next;
    next += sizeOf(es);
  }
  const parts: Uint8Array[] = [latin1(le ? 'II' : 'MM'), w16(le, 42), w32(le, spec.first ?? 8)];
  for (const [name, es] of tables) {
    let dataAt = (at[name] as number) + 6 + 12 * es.length;
    const table: Uint8Array[] = [w16(le, es.length)];
    const data: Uint8Array[] = [];
    for (const e of es) {
      const v = e.data(le, at);
      table.push(w16(le, e.tag), w16(le, e.type), w32(le, e.count));
      if (v.length <= 4) {
        const field = new Uint8Array(4);
        field.set(v);
        table.push(field);
      } else {
        table.push(w32(le, dataAt));
        data.push(v.length & 1 ? concat([v, Uint8Array.of(0)]) : v);
        dataAt += padded(v.length);
      }
    }
    table.push(w32(le, name === 'ifd0' && spec.next ? (at[spec.next] ?? 0) : 0));
    parts.push(...table, ...data);
  }
  return concat(parts);
}

// --- What a camera writes -------------------------------------------------------------------------

const DTO = ascii(0x9003, '2026:12:14 09:08:07');
const OTO = ascii(0x9011, '-06:00');
const DTD = ascii(0x9004, '2026:12:14 09:08:08');
const OTD = ascii(0x9012, '-06:00');
const LAT: Ent[] = [ascii(1, 'N'), rationals(2, [44, 1], [59, 1], [1554, 100])];
const LON: Ent[] = [ascii(3, 'W'), rationals(4, [93, 1], [15, 1], [5555, 100])];
const ALT = rationals(6, [513, 2]);
const GPS_DATE = ascii(0x1d, '2026:12:14');
const GPS_TIME = rationals(7, [15, 1], [8, 1], [7, 1]);
const GPS: Ent[] = [...LAT, ...LON, ALT, GPS_DATE, GPS_TIME];

/** What the fixtures' `make.swift` planted, as the reader returns it. */
const PLANTED: ImageFacts = {
  takenAt: {
    local: '2026-12-14T09:08:07',
    source: 'original',
    offsetMinutes: -360,
    utcMs: Date.UTC(2026, 11, 14, 15, 8, 7),
    utcSource: 'offset',
  },
  gps: { lat: 44.98765, lon: -93.2654306, altitudeMeters: 256.5 },
};
const FULL: Spec = { exif: [DTO, OTO, DTD, OTD], gps: GPS };

/** A fact read from a block whose values are these, in one byte order. */
const facts = (spec: Spec) => readExifFacts(tiff(spec));

const TAKEN_AT_KEYS = ['local', 'source', 'offsetMinutes', 'utcMs', 'utcSource'];

/** Whether a local time less a UTC one is within ±14:00 and 2 minutes of a multiple of 15. */
function zoneLike(ms: number): boolean {
  const step = 15 * 60_000;
  const off = ((Math.abs(ms) % step) + step) % step;
  return Math.abs(ms) <= 14 * 3_600_000 && Math.min(off, step - off) <= 2 * 60_000;
}

/** Whether a fact keeps every rule: what any block, however made, must come to. */
function wellFormed(f: ImageFacts): boolean {
  const keys = Object.keys(f);
  if (!keys.every((k) => k === 'takenAt' || k === 'gps')) return false;
  if (f.takenAt !== undefined) {
    const { local, source, offsetMinutes, utcMs, utcSource } = f.takenAt;
    if (source !== 'original' && source !== 'digitized') return false;
    // An instant comes with how it was found, and only so; GPS stamps never make an offset.
    if ((utcMs === undefined) !== (utcSource === undefined)) return false;
    if (utcSource === 'offset' && offsetMinutes === undefined) return false;
    if (utcSource === 'gps' && offsetMinutes !== undefined) return false;
    if (Object.keys(f.takenAt).some((k) => !TAKEN_AT_KEYS.includes(k))) return false;
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(local);
    if (m === null) return false;
    const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const at = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
    // A real date and time: the calendar gives back what was written.
    if (at.toISOString().slice(0, 19) !== local || y < 1980 || y > 2100) return false;
    if (offsetMinutes !== undefined) {
      if (!Number.isInteger(offsetMinutes) || Math.abs(offsetMinutes) > 840) return false;
      if (utcMs !== at.getTime() - offsetMinutes * 60_000) return false;
    }
    if (utcMs !== undefined && !Number.isInteger(utcMs)) return false;
    if (utcSource === 'gps' && !zoneLike(at.getTime() - (utcMs as number))) return false;
  }
  if (f.gps !== undefined) {
    const { lat, lon, altitudeMeters } = f.gps;
    for (const v of [lat, lon])
      if (!Number.isFinite(v) || Math.round(v * 1e7) / 1e7 !== v) return false;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return false;
    if (Object.is(lat, -0) || Object.is(lon, -0)) return false;
    if (altitudeMeters !== undefined) {
      if (!(altitudeMeters >= -1000 && altitudeMeters <= 100_000) || Object.is(altitudeMeters, -0))
        return false;
    }
  }
  return true;
}

// --- The rules, in both byte orders ---------------------------------------------------------------

describe.each([
  ['big-endian', false],
  ['little-endian', true],
] as [string, boolean][])('a %s block', (_, le) => {
  const read = (spec: Spec) => facts({ le, ...spec });
  const local = (s: string) => read({ exif: [ascii(0x9003, s)] }).takenAt?.local;
  const offset = (s: string) => read({ exif: [DTO, ascii(0x9011, s)] }).takenAt?.offsetMinutes;
  const position = (gps: Ent[]) => read({ gps }).gps;
  const lat = (...parts: [number, number][]) =>
    position([ascii(1, 'N'), rationals(2, ...parts), ...LON])?.lat;
  const lon = (...parts: [number, number][]) =>
    position([...LAT, ascii(3, 'E'), rationals(4, ...parts)])?.lon;

  it('reads what a camera planted: the original time, its offset, and the position', () => {
    expect(read(FULL)).toEqual(PLANTED);
  });

  describe('a date is a real calendar date and time, from 1980 through 2100', () => {
    it.each([
      ['1979:12:31 23:59:59', undefined],
      ['1980:01:01 00:00:00', '1980-01-01T00:00:00'],
      ['2100:12:31 23:59:59', '2100-12-31T23:59:59'],
      ['2101:01:01 00:00:00', undefined],
      // February 29: a leap year, a common one, a century (not leap) and a fourth century (leap).
      ['2024:02:29 12:00:00', '2024-02-29T12:00:00'],
      ['2025:02:29 12:00:00', undefined],
      ['2025:02:28 12:00:00', '2025-02-28T12:00:00'],
      ['2100:02:29 12:00:00', undefined],
      ['2000:02:29 12:00:00', '2000-02-29T12:00:00'],
      ['2026:04:30 12:00:00', '2026-04-30T12:00:00'],
      ['2026:04:31 12:00:00', undefined],
      ['2026:06:31 12:00:00', undefined],
      ['2026:09:31 12:00:00', undefined],
      ['2026:11:31 12:00:00', undefined],
      ['2026:05:31 12:00:00', '2026-05-31T12:00:00'],
      ['2026:12:31 12:00:00', '2026-12-31T12:00:00'],
      ['2026:12:32 12:00:00', undefined],
      ['2026:01:00 12:00:00', undefined],
      ['2026:00:10 12:00:00', undefined],
      ['2026:12:10 12:00:00', '2026-12-10T12:00:00'],
      ['2026:13:01 12:00:00', undefined],
      ['2026:12:14 23:59:59', '2026-12-14T23:59:59'],
      ['2026:12:14 24:00:00', undefined],
      ['2026:12:14 23:60:00', undefined],
      ['2026:12:14 23:59:60', undefined],
      // EXIF's form exactly: colons in the date, one space, two digits a field.
      ['2026-12-14 09:08:07', undefined],
      ['2026:12:14T09:08:07', undefined],
      ['2026:12:14  9:08:07', undefined],
      ['2026:12:14 09:08:0x', undefined],
      ['    :  :     :  :  ', undefined],
    ])('%s reads as %s', (s, want) => {
      expect(local(s)).toBe(want);
    });

    it('is ASCII of exactly 19 characters, with or without its NUL, nothing after', () => {
      const s = '2026:12:14 09:08:07';
      const bytes = (b: Uint8Array) => raw(0x9003, 2, b.length, () => b);
      expect(read({ exif: [ascii(0x9003, s, false)] }).takenAt?.local).toBe('2026-12-14T09:08:07');
      expect(read({ exif: [bytes(latin1(`${s}X`))] }).takenAt).toBeUndefined();
      expect(read({ exif: [bytes(latin1(`${s}\0\0`))] }).takenAt).toBeUndefined();
      expect(read({ exif: [bytes(latin1(s.slice(0, 18)))] }).takenAt).toBeUndefined();
      // A count short of 19, the 19th character there all the same: the count is what is read.
      expect(read({ exif: [{ ...bytes(latin1(`${s}\0`)), count: 18 }] }).takenAt).toBeUndefined();
      expect(local('2026:12:14\t09:08:07')).toBeUndefined();
      expect(read({ exif: [bytes(latin1('2026:12:14 09:08:0\xb7\0'))] }).takenAt).toBeUndefined();
      expect(read({ exif: [{ ...DTO, type: 7 }] }).takenAt).toBeUndefined();
    });
  });

  describe('which date: the original, else the digitized, never the file’s DateTime', () => {
    it('the original wins, and its own offset comes with it', () => {
      expect(read({ exif: [DTD, ascii(0x9012, '+01:00'), DTO, OTO] }).takenAt).toEqual(
        PLANTED.takenAt,
      );
    });
    it('the digitized, when the original is absent or ill formed, with the digitized offset', () => {
      const want = {
        local: '2026-12-14T09:08:08',
        source: 'digitized',
        offsetMinutes: 60,
        utcMs: Date.UTC(2026, 11, 14, 8, 8, 8),
        utcSource: 'offset',
      };
      expect(read({ exif: [DTD, ascii(0x9012, '+01:00'), OTO] }).takenAt).toEqual(want);
      const bad = ascii(0x9003, '2026:02:30 09:08:07');
      expect(read({ exif: [bad, DTD, ascii(0x9012, '+01:00'), OTO] }).takenAt).toEqual(want);
    });
    it('an offset belongs to its own date: the other date’s offset is not used', () => {
      expect(read({ exif: [DTO, OTD] }).takenAt).toEqual({
        local: '2026-12-14T09:08:07',
        source: 'original',
      });
      expect(read({ exif: [DTD, OTO] }).takenAt).toEqual({
        local: '2026-12-14T09:08:08',
        source: 'digitized',
      });
    });
    it('DateTime (0x0132), anywhere, is never read', () => {
      const modified = ascii(0x0132, '2027:01:02 03:04:05');
      expect(read({ ifd0: [modified, pointer(EXIF_IFD, 'exif')], exif: [] })).toEqual({});
      expect(read({ exif: [modified] })).toEqual({});
    });
    it('a tag written twice keeps its first entry, well formed or not', () => {
      const later = ascii(0x9003, '2026:12:15 10:00:00');
      expect(read({ exif: [DTO, later] }).takenAt?.local).toBe('2026-12-14T09:08:07');
      const bad = ascii(0x9003, '2026:12:15 25:00:00');
      expect(read({ exif: [bad, DTO] }).takenAt).toBeUndefined();
    });
  });

  describe('an offset is ±HH:MM, within ±14:00', () => {
    it.each([
      ['+14:00', 840],
      ['-14:00', -840],
      ['+14:01', undefined],
      ['-14:01', undefined],
      ['+05:30', 330],
      ['+05:59', 359],
      ['+05:60', undefined],
      ['+00:00', 0],
      ['Z', undefined],
      ['+0530', undefined],
      ['+5:30 ', undefined],
      [' 05:30', undefined],
      ['abcdef', undefined],
      ['±05:30', undefined],
    ])('%s reads as %s', (s, want) => {
      expect(offset(s)).toBe(want);
    });
    it('-00:00 is zero, not negative zero', () => {
      expect(Object.is(offset('-00:00'), 0)).toBe(true);
    });
    it('a time with an offset has its UTC instant', () => {
      expect(read({ exif: [DTO, ascii(0x9011, '+05:30')] }).takenAt?.utcMs).toBe(
        Date.UTC(2026, 11, 14, 3, 38, 7),
      );
    });
  });

  describe('the UTC instant, only when it follows without a guess', () => {
    const utc = (gps: Ent[], exif: Ent[] = [DTO]) => read({ exif, gps }).takenAt?.utcMs;
    const at = Date.UTC(2026, 11, 14, 15, 8, 7);
    it('from the GPS stamps, when the date has no offset', () => {
      expect(read({ exif: [DTO], gps: [GPS_DATE, GPS_TIME] }).takenAt).toEqual({
        local: '2026-12-14T09:08:07',
        source: 'original',
        utcMs: at,
        utcSource: 'gps',
      });
    });
    it('the offset form wins over the GPS stamps, and a disagreement is not reported', () => {
      expect(utc([GPS_DATE, GPS_TIME], [DTO, ascii(0x9011, '+01:00')])).toBe(
        Date.UTC(2026, 11, 14, 8, 8, 7),
      );
    });
    it('no instant from a local time alone, and no date from the GPS stamps alone', () => {
      expect(read({ exif: [DTO] }).takenAt).toEqual({
        local: '2026-12-14T09:08:07',
        source: 'original',
      });
      expect(read({ exif: [], gps: [GPS_DATE, GPS_TIME] })).toEqual({});
      expect(utc([GPS_TIME])).toBeUndefined();
      expect(utc([GPS_DATE])).toBeUndefined();
    });
    it.each([
      [
        'seconds with a fraction',
        [
          [15, 1],
          [8, 1],
          [15, 2],
        ],
        at + 500,
      ],
      [
        'seconds 59.999',
        [
          [15, 1],
          [8, 1],
          [59_999, 1000],
        ],
        Date.UTC(2026, 11, 14, 15, 8, 59) + 999,
      ],
      [
        'seconds 60',
        [
          [15, 1],
          [8, 1],
          [60, 1],
        ],
        undefined,
      ],
      [
        'minutes 59',
        [
          [15, 1],
          [59, 1],
          [0, 1],
        ],
        Date.UTC(2026, 11, 14, 15, 59),
        '2026:12:14 09:59:00',
      ],
      [
        'minutes 60',
        [
          [15, 1],
          [60, 1],
          [0, 1],
        ],
        undefined,
        '2026:12:14 10:00:00',
      ],
      [
        'minutes with a fraction',
        [
          [15, 1],
          [17, 2],
          [0, 1],
        ],
        undefined,
      ],
      [
        'hours 23',
        [
          [23, 1],
          [0, 1],
          [0, 1],
        ],
        Date.UTC(2026, 11, 14, 23),
        '2026:12:14 17:00:00',
      ],
      [
        'hours 24',
        [
          [24, 1],
          [0, 1],
          [0, 1],
        ],
        undefined,
        '2026:12:14 18:00:00',
      ],
      [
        'hours with a fraction',
        [
          [31, 2],
          [0, 1],
          [0, 1],
        ],
        undefined,
      ],
      [
        'a zero denominator',
        [
          [15, 1],
          [8, 0],
          [7, 1],
        ],
        undefined,
      ],
    ] as [string, [number, number][], number | undefined, string?][])(
      '%s',
      (_, time, want, local) => {
        // A local time six hours behind the stamps, so the zone rule (below) is never why.
        const exif = [local === undefined ? DTO : ascii(0x9003, local)];
        expect(utc([GPS_DATE, rationals(7, ...time)], exif)).toBe(want);
      },
    );
    describe('from the GPS stamps only when the offset they imply is one a zone could have', () => {
      /** The instant the stamps give for a local time of 09:08:07 and an implied offset of `ms`. */
      const implied = (ms: number) => {
        const stamp = new Date(Date.UTC(2026, 11, 14, 9, 8, 7) - ms);
        const iso = stamp.toISOString();
        const sec = stamp.getUTCSeconds() * 1000 + stamp.getUTCMilliseconds();
        const f = read({
          exif: [DTO],
          gps: [
            ascii(0x1d, `${iso.slice(0, 4)}:${iso.slice(5, 7)}:${iso.slice(8, 10)}`),
            rationals(7, [stamp.getUTCHours(), 1], [stamp.getUTCMinutes(), 1], [sec, 1000]),
          ],
        }).takenAt;
        return f?.utcMs === undefined
          ? undefined
          : { utcMs: f.utcMs, utcSource: f.utcSource, offsetMinutes: f.offsetMinutes };
      };
      const H = 3_600_000;
      const M = 60_000;
      it.each([
        ['+14:00', 14 * H, true],
        ['+14:00 and a second', 14 * H + 1000, false],
        ['-14:00', -14 * H, true],
        ['-14:00 and a second', -14 * H - 1000, false],
        ['-06:00 and 2 minutes', -6 * H - 2 * M, true],
        ['-06:00 and 2 minutes and a second', -6 * H - 2 * M - 1000, false],
        ['-06:00 less 2 minutes', -6 * H + 2 * M, true],
        ['-06:00 less 2 minutes and a second', -6 * H + 2 * M + 1000, false],
        ['+05:45 and 119.5 seconds', 5 * H + 45 * M + 119_500, true],
        ['+00:07:30, halfway between two zones', 7.5 * M, false],
        // Three real files' cameras: their clock 651.88 minutes from their GPS stamps.
        ['651.88 minutes', Math.round(651.88 * M), false],
        ['zero', 0, true],
      ] as [string, number, boolean][])('%s', (_, ms, believed) => {
        const r = implied(ms);
        if (believed) {
          expect(r).toEqual({
            utcMs: Date.UTC(2026, 11, 14, 9, 8, 7) - ms,
            utcSource: 'gps',
            offsetMinutes: undefined,
          });
        } else expect(r).toBeUndefined();
      });
    });
    it('the GPS date is a real date, the time three rationals', () => {
      expect(utc([ascii(0x1d, '2026:02:30'), GPS_TIME])).toBeUndefined();
      expect(utc([ascii(0x1d, '2026:12:14', false), GPS_TIME])).toBe(at);
      expect(utc([ascii(0x1d, '2026-12-14'), GPS_TIME])).toBeUndefined();
      expect(utc([GPS_DATE, rationals(7, [15, 1], [8, 1])])).toBeUndefined();
    });
  });

  describe('degrees, minutes and seconds, each in range', () => {
    it.each([
      [
        '89.9999999 in decimal degrees',
        [
          [899_999_999, 10_000_000],
          [0, 1],
          [0, 1],
        ],
        89.9999999,
      ],
      [
        '90',
        [
          [90, 1],
          [0, 1],
          [0, 1],
        ],
        90,
      ],
      [
        '90.0000001',
        [
          [900_000_001, 10_000_000],
          [0, 1],
          [0, 1],
        ],
        undefined,
      ],
      [
        '90.00000004, over 90 though it rounds to 90',
        [
          [2_250_000_001, 25_000_000],
          [0, 1],
          [0, 1],
        ],
        undefined,
      ],
      [
        '90°0′1″, past 90 when summed',
        [
          [90, 1],
          [0, 1],
          [1, 1],
        ],
        undefined,
      ],
      [
        '89.99999996, 90 once rounded',
        [
          [2_249_999_999, 25_000_000],
          [0, 1],
          [0, 1],
        ],
        90,
      ],
      [
        'minutes 59.999',
        [
          [44, 1],
          [59_999, 1000],
          [0, 1],
        ],
        44.9999833,
      ],
      [
        'minutes 60',
        [
          [44, 1],
          [60, 1],
          [0, 1],
        ],
        undefined,
      ],
      [
        'seconds 59.99',
        [
          [44, 1],
          [0, 1],
          [5999, 100],
        ],
        44.0166639,
      ],
      [
        'seconds 60',
        [
          [44, 1],
          [0, 1],
          [60, 1],
        ],
        undefined,
      ],
      [
        'decimal minutes with seconds',
        [
          [44, 1],
          [59_5, 10],
          [1, 1],
        ],
        undefined,
      ],
      [
        'decimal degrees with minutes',
        [
          [445, 10],
          [1, 1],
          [0, 1],
        ],
        undefined,
      ],
      [
        'decimal degrees with seconds',
        [
          [445, 10],
          [0, 1],
          [1, 1],
        ],
        undefined,
      ],
      [
        'a zero denominator in the degrees',
        [
          [44, 0],
          [0, 1],
          [0, 1],
        ],
        undefined,
      ],
      [
        'a zero denominator in the minutes',
        [
          [44, 1],
          [0, 0],
          [0, 1],
        ],
        undefined,
      ],
      [
        'a zero denominator in the seconds',
        [
          [44, 1],
          [0, 1],
          [0, 0],
        ],
        undefined,
      ],
      [
        'a third of a degree, rounded to 7 places',
        [
          [1, 3],
          [0, 1],
          [0, 1],
        ],
        0.3333333,
      ],
    ] as [string, [number, number][], number | undefined][])('latitude %s', (_, parts, want) => {
      expect(lat(...parts)).toBe(want);
    });
    it.each([
      [
        '179.9999999',
        [
          [1_799_999_999, 10_000_000],
          [0, 1],
          [0, 1],
        ],
        179.9999999,
      ],
      [
        '180',
        [
          [180, 1],
          [0, 1],
          [0, 1],
        ],
        180,
      ],
      [
        '180.0000001',
        [
          [1_800_000_001, 10_000_000],
          [0, 1],
          [0, 1],
        ],
        undefined,
      ],
      [
        '180.00000005, over 180 though it rounds to 180',
        [
          [3_780_000_001, 21_000_000],
          [0, 1],
          [0, 1],
        ],
        undefined,
      ],
      [
        '180°0′0.36″',
        [
          [180, 1],
          [0, 1],
          [36, 100],
        ],
        undefined,
      ],
      [
        '93°15′55.55″',
        [
          [93, 1],
          [15, 1],
          [5555, 100],
        ],
        93.2654306,
      ],
    ] as [string, [number, number][], number | undefined][])('longitude %s', (_, parts, want) => {
      expect(lon(...parts)).toBe(want);
    });
    it('three unsigned rationals, no other type or count', () => {
      const signed = { ...rationals(2, [44, 1], [59, 1], [0, 1]), type: 10 };
      expect(position([ascii(1, 'N'), signed, ...LON])).toBeUndefined();
      // Six LONGs (or 24 bytes UNDEFINED) holding what three rationals would: not rationals.
      for (const type of [4, 7]) {
        const e = rationals(2, [44, 1], [59, 1], [0, 1]);
        const as = { ...e, type, count: type === 4 ? 6 : 24 };
        expect(position([ascii(1, 'N'), as, ...LON])).toBeUndefined();
        expect(position([ascii(1, 'N'), { ...as, count: 3 }, ...LON])).toBeUndefined();
      }
      expect(position([ascii(1, 'N'), rationals(2, [44, 1], [59, 1]), ...LON])).toBeUndefined();
      expect(
        position([ascii(1, 'N'), rationals(2, [44, 1], [59, 1], [0, 1], [0, 1]), ...LON]),
      ).toBeUndefined();
    });
  });

  describe('a reference letter is never assumed', () => {
    const withLatRef = (ref: Ent[]) => position([...ref, LAT[1] as Ent, ...LON]);
    const withLonRef = (ref: Ent[]) => position([...LAT, ...ref, LON[1] as Ent]);
    it.each([
      ['S', -44.98765],
      ['N', 44.98765],
      ['s', undefined],
      ['n', undefined],
      ['X', undefined],
      ['NN', undefined],
      ['', undefined],
    ])('latitude %j reads as %s', (ref, want) => {
      expect(withLatRef([ascii(1, ref)])?.lat).toBe(want);
    });
    it.each([
      ['E', 93.2654306],
      ['W', -93.2654306],
      ['w', undefined],
      ['X', undefined],
    ])('longitude %j reads as %s', (ref, want) => {
      expect(withLonRef([ascii(3, ref)])?.lon).toBe(want);
    });
    it('a missing letter, or one without its NUL, or not ASCII', () => {
      expect(withLatRef([])).toBeUndefined();
      expect(withLonRef([])).toBeUndefined();
      expect(withLatRef([ascii(1, 'S', false)])?.lat).toBe(-44.98765);
      expect(withLatRef([{ ...ascii(1, 'S'), type: 7 }])).toBeUndefined();
    });
  });

  describe('the position as a whole', () => {
    const zero: [number, number][] = [
      [0, 1],
      [0, 1],
      [0, 1],
    ];
    it('exactly 0, 0 is no position, from any letters', () => {
      for (const [a, b] of [
        ['N', 'E'],
        ['S', 'W'],
      ] as const) {
        expect(
          position([ascii(1, a), rationals(2, ...zero), ascii(3, b), rationals(4, ...zero)]),
        ).toBeUndefined();
      }
      const tenMillionth: [number, number][] = [
        [1, 10_000_000],
        [0, 1],
        [0, 1],
      ];
      expect(
        position([
          ascii(1, 'N'),
          rationals(2, ...zero),
          ascii(3, 'E'),
          rationals(4, ...tenMillionth),
        ]),
      ).toEqual({ lat: 0, lon: 0.0000001 });
    });
    it('a zero south or west is zero, not negative zero', () => {
      const p = position([ascii(1, 'S'), rationals(2, ...zero), ...LON]);
      expect(Object.is(p?.lat, 0)).toBe(true);
    });
    it('needs both coordinates', () => {
      expect(position(LAT)).toBeUndefined();
      expect(position(LON)).toBeUndefined();
    });
  });

  describe('the altitude, from −1,000 m to 100,000 m', () => {
    const altitude = (alt: Ent[]) => position([...LAT, ...LON, ...alt]);
    it.each([
      ['no reference: above sea level', [ALT], 256.5],
      ['reference 0: above', [byte(5, 0), ALT], 256.5],
      ['reference 1: below', [byte(5, 1), ALT], -256.5],
      ['reference 2', [byte(5, 2), ALT], undefined],
      [
        'a reference as a SHORT',
        [{ ...byte(5, 0), type: 3, data: (l) => w16(l, 0) }, ALT],
        undefined,
      ],
      [
        'a reference of two bytes',
        [{ ...byte(5, 0), count: 2, data: () => Uint8Array.of(0, 0) }, ALT],
        undefined,
      ],
      ['−1,000 m', [byte(5, 1), rationals(6, [1000, 1])], -1000],
      ['−1,000.5 m', [byte(5, 1), rationals(6, [2001, 2])], undefined],
      ['100,000 m', [rationals(6, [100_000, 1])], 100_000],
      ['100,000.5 m', [rationals(6, [200_001, 2])], undefined],
      ['a zero denominator', [rationals(6, [5, 0])], undefined],
      ['two values', [rationals(6, [5, 1], [5, 1])], undefined],
      ['none', [], undefined],
    ] as [string, Ent[], number | undefined][])('%s', (_, alt, want) => {
      const p = altitude(alt);
      // The position stands either way; only the altitude comes and goes.
      expect(p).toMatchObject({ lat: 44.98765, lon: -93.2654306 });
      expect(p?.altitudeMeters).toBe(want);
      if (want === undefined) expect(p).not.toHaveProperty('altitudeMeters');
    });
    it('zero below sea level is zero, not negative zero', () => {
      expect(Object.is(altitude([byte(5, 1), rationals(6, [0, 1])])?.altitudeMeters, 0)).toBe(true);
    });
  });

  // --- The reader's bounds -----------------------------------------------------------------------

  describe('a block it cannot read yields nothing, and never throws', () => {
    it('a header other than II or MM and 42, or shorter than 8 bytes', () => {
      const b = tiff({ le, ...FULL });
      const with_ = (at: number, v: number) => {
        const c = b.slice();
        c[at] = v;
        return c;
      };
      expect(readExifFacts(with_(1, le ? 0x4d : 0x49))).toEqual({});
      expect(readExifFacts(with_(le ? 2 : 3, 43))).toEqual({});
      expect(readExifFacts(b.subarray(0, 7))).toEqual({});
      expect(readExifFacts(new Uint8Array(0))).toEqual({});
    });
    it('IFD0 inside the header, past the end, or its table past the end', () => {
      for (const first of [0, 4, 7]) expect(read({ ...FULL, first })).toEqual({});
      const b = tiff({ le, ...FULL });
      expect(readExifFacts(b.subarray(0, 9))).toEqual({});
      const past = b.slice();
      past.set(w32(le, b.length - 1), 4);
      expect(readExifFacts(past)).toEqual({});
      // IFD0's two entries cut to one and a half.
      expect(readExifFacts(b.subarray(0, 8 + 2 + 18))).toEqual({});
    });
    it('an IFD whose table runs past the end, though every entry it holds is whole', () => {
      // The GPS table copied to the block's end, with no next-IFD offset (never read), its count as
      // it is or one more than it holds: its entries' values lie earlier, inside the block.
      const b = tiff({ le, gps: GPS });
      const at = 8 + 6 + 12;
      const copy = (n: number) =>
        concat([b, w16(le, n), b.subarray(at + 2, at + 2 + 12 * GPS.length)]);
      const aimed = (c: Uint8Array) => {
        c.set(w32(le, b.length), 8 + 2 + 8);
        return readExifFacts(c);
      };
      expect(aimed(copy(GPS.length))).toEqual({ gps: PLANTED.gps });
      expect(aimed(copy(GPS.length + 1))).toEqual({});
      // The same count with an entry's worth of zeros after: the table is inside, and read.
      expect(aimed(concat([copy(GPS.length + 1), new Uint8Array(12)]))).toEqual({
        gps: PLANTED.gps,
      });
    });
    it('an Exif or GPS pointer past the end, inside the header, or not a single LONG or IFD', () => {
      expect(
        read({ ifd0: [pointer(EXIF_IFD, 1 << 20), pointer(GPS_IFD, 'gps')], gps: GPS }),
      ).toEqual({
        gps: PLANTED.gps,
      });
      expect(read({ ifd0: [pointer(EXIF_IFD, 'exif'), pointer(GPS_IFD, 4)], exif: [DTO] })).toEqual(
        {
          takenAt: { local: '2026-12-14T09:08:07', source: 'original' },
        },
      );
      expect(read({ ifd0: [pointer(GPS_IFD, 'gps', 13)], gps: GPS }).gps).toEqual(PLANTED.gps);
      expect(read({ ifd0: [pointer(GPS_IFD, 'gps', 3)], gps: GPS })).toEqual({});
      const two = { ...pointer(GPS_IFD, 'gps'), count: 2 };
      expect(read({ ifd0: [two], gps: GPS })).toEqual({});
      // Two LONGs, the first the GPS IFD's offset: still not one pointer.
      const pair: Ent = {
        tag: GPS_IFD,
        type: 4,
        count: 2,
        data: (l, at) => concat([w32(l, at.gps ?? 0), w32(l, 0)]),
      };
      expect(read({ ifd0: [pair], gps: GPS })).toEqual({});
    });
    it('an entry whose value lies outside the block, or whose count is enormous, is left out', () => {
      const outside = raw(0x9003, 2, 20, (l) => w32(l, 1 << 20));
      expect(read({ exif: [outside, DTD] }).takenAt?.local).toBe('2026-12-14T09:08:08');
      const huge = raw(2, 5, 0xffff_ffff, (l) => w32(l, 8));
      expect(read({ gps: [ascii(1, 'N'), huge, ...LON] })).toEqual({});
      const big = raw(2, 5, 0x2000_0000, (l) => w32(l, 8));
      expect(read({ gps: [ascii(1, 'N'), big, ...LON] })).toEqual({});
    });
    it('an entry of a type it does not know is left out', () => {
      for (const type of [0, 8, 9, 11, 12, 14, 0xffff]) {
        expect(read({ exif: [{ ...DTO, type }] })).toEqual({});
      }
    });
  });

  describe('three IFDs, each read at most once', () => {
    it('never IFD1: a pointer in the next IFD is not followed', () => {
      expect(read({ ifd0: [], next: 'exif', exif: [pointer(GPS_IFD, 'gps')], gps: GPS })).toEqual(
        {},
      );
      expect(read({ ifd0: [pointer(GPS_IFD, 'gps')], next: 'exif', exif: [], gps: GPS })).toEqual({
        gps: PLANTED.gps,
      });
    });
    it('a pointer back at IFD0 reads nothing more', () => {
      expect(
        read({ ifd0: [pointer(EXIF_IFD, 'ifd0'), pointer(GPS_IFD, 'gps')], gps: GPS }),
      ).toEqual({ gps: PLANTED.gps });
      expect(
        read({ ifd0: [pointer(EXIF_IFD, 'exif'), pointer(GPS_IFD, 'ifd0')], exif: [DTO] }),
      ).toEqual({ takenAt: { local: '2026-12-14T09:08:07', source: 'original' } });
    });
    it('an Exif pointer aimed at the GPS IFD reads it as the Exif IFD, and the GPS one not again', () => {
      const both = [DTO, ...GPS];
      expect(
        read({ ifd0: [pointer(EXIF_IFD, 'gps'), pointer(GPS_IFD, 'gps')], gps: both }),
      ).toEqual({ takenAt: { local: '2026-12-14T09:08:07', source: 'original' } });
    });
    it('and the reverse: a GPS pointer aimed at the Exif IFD', () => {
      const both = [DTO, OTO, ...GPS];
      expect(
        read({ ifd0: [pointer(EXIF_IFD, 'exif'), pointer(GPS_IFD, 'exif')], exif: both }),
      ).toEqual({ takenAt: PLANTED.takenAt });
    });
    it('pointers and next-IFD links in every table, aimed back and at themselves: each IFD once', () => {
      meter.exifEntries = 0;
      const loops = [pointer(EXIF_IFD, 'ifd0'), pointer(GPS_IFD, 'exif')];
      const f = read({
        ifd0: [pointer(EXIF_IFD, 'exif'), pointer(GPS_IFD, 'gps')],
        next: 'ifd0',
        exif: [...loops, DTO, OTO],
        gps: [...loops, ...GPS],
      });
      expect(f).toEqual(PLANTED);
      expect(meter.exifEntries).toBe(2 + 4 + 2 + GPS.length);
    });
    it(`at most ${MAX_IFD_ENTRIES} entries in an IFD: one more and the IFD is not read`, () => {
      const at = (n: number) =>
        read({ exif: [DTO, ...filler(n - 1)], gps: [...GPS, ...filler(n - GPS.length)] });
      expect(at(MAX_IFD_ENTRIES)).toEqual({
        takenAt: {
          local: '2026-12-14T09:08:07',
          source: 'original',
          utcMs: Date.UTC(2026, 11, 14, 15, 8, 7),
          utcSource: 'gps',
        },
        gps: PLANTED.gps,
      });
      expect(at(MAX_IFD_ENTRIES + 1)).toEqual({});
      const ifd0 = [pointer(EXIF_IFD, 'exif'), pointer(GPS_IFD, 'gps')];
      expect(read({ ifd0: [...ifd0, ...filler(MAX_IFD_ENTRIES - 1)], ...FULL })).toEqual({});
      expect(read({ ifd0: [...ifd0, ...filler(MAX_IFD_ENTRIES - 2)], ...FULL })).toEqual(PLANTED);
    });
  });
});

// --- What it reads costs the call ------------------------------------------------------------------

describe('the call’s accounts', () => {
  const b = tiff(FULL);
  it('spends each table it reads and each value it keeps from the work account', () => {
    const spent = metered(0, () => {
      readExifFacts(b);
      return account.work;
    });
    // IFD0: 2 entries and two 4-byte pointers. Exif: 4 entries, two dates of 20 and two offsets
    // of 7. GPS: 7 entries, two letters of 2, two triples of 24, an altitude of 8, the time of 24
    // and the date of 11.
    expect(spent).toBe(2 + 24 + 8 + (2 + 48 + 54) + (2 + 84 + 2 + 2 + 24 + 24 + 8 + 24 + 11));
  });
  it('spends of a value what a rule reads of it, and nothing of a value outside the block', () => {
    const spent = (spec: Spec) =>
      metered(0, () => {
        readExifFacts(tiff(spec));
        return account.work;
      });
    // A date declared 200 bytes long (and refused, as it is not 19): 24 bytes spent, not 200.
    const long = { ...ascii(0x9003, 'x'.repeat(199)) };
    expect(spent({ exif: [long] })).toBe(2 + 12 + 4 + (2 + 12 + 24));
    const outside = raw(0x9003, 2, 20, (l) => w32(l, 1 << 20));
    expect(spent({ exif: [outside] })).toBe(2 + 12 + 4 + (2 + 12));
  });
  it('allocates nothing it would have to charge', () => {
    const charged = metered(0, () => {
      readExifFacts(b);
      return account.charged;
    });
    expect(charged).toBe(0);
  });
  it('is refused past the work budget, which the cleaner’s wrapper turns into no facts', () => {
    expect(() =>
      metered(0, () => {
        account.work = WORK_BUDGET;
        return readExifFacts(b);
      }),
    ).toThrow(TooLarge);
  });
});

// --- Every prefix of a real block, and random soup -----------------------------------------------

/** The TIFF block of the committed baseline JPEG: its first APP1 `Exif`, as ImageIO wrote it. */
function fixtureTiff(): Uint8Array {
  const b = new Uint8Array(
    readFileSync(new URL('./testing/fixtures/jpeg-baseline-o1.jpg', import.meta.url)),
  );
  for (let at = 2; at + 4 <= b.length; ) {
    const length = ((b[at + 2] as number) << 8) | (b[at + 3] as number);
    if (b[at + 1] === 0xe1 && latin1('Exif\0\0').every((c, k) => b[at + 4 + k] === c))
      return b.subarray(at + 10, at + 2 + length);
    at += 2 + length;
  }
  throw new Error('no EXIF');
}

describe('a real block, cut anywhere', () => {
  it('every prefix gives the whole block’s facts, part of them, or none, and never throws', () => {
    const block = fixtureTiff();
    const whole = readExifFacts(block);
    expect(whole).toEqual(PLANTED);
    let some = 0;
    for (let n = 0; n <= block.length; n++) {
      const f = readExifFacts(block.subarray(0, n));
      expect(wellFormed(f)).toBe(true);
      if (f.takenAt !== undefined) {
        expect(f.takenAt.local).toBe(whole.takenAt?.local);
        expect(f.takenAt.source).toBe(whole.takenAt?.source);
        for (const k of ['offsetMinutes', 'utcMs'] as const)
          if (f.takenAt[k] !== undefined) expect(f.takenAt[k]).toBe(whole.takenAt?.[k]);
      }
      if (f.gps !== undefined) {
        expect([f.gps.lat, f.gps.lon]).toEqual([whole.gps?.lat, whole.gps?.lon]);
        if (f.gps.altitudeMeters !== undefined) expect(f.gps.altitudeMeters).toBe(256.5);
      }
      if (f.takenAt !== undefined || f.gps !== undefined) some++;
    }
    expect(readExifFacts(block.subarray(0, block.length))).toEqual(PLANTED);
    expect(some).toBeGreaterThan(0);
  });
});

describe('random IFD soup', () => {
  const TAGS = [
    EXIF_IFD,
    GPS_IFD,
    0x9003,
    0x9004,
    0x9011,
    0x9012,
    0x0132,
    1,
    2,
    3,
    4,
    5,
    6,
    7,
    0x1d,
    0x0112,
  ];
  /**
   * Values a rule accepts, laid out after the tables: a date, an offset, a latitude and longitude,
   * GPS times that do and don't imply a zone's offset from that date (05:00 UTC against 10:30 local
   * is +05:30; 05:07 is no zone's), the GPS date, an altitude. A field of `-11 - k` points at the
   * `k`th; one of `-21 - k` holds the `k`th inline value itself, byte for byte.
   */
  const POOL: ((le: boolean) => Uint8Array)[] = [
    () => latin1('2024:01:15 10:30:00\0'),
    () => latin1('+05:30\0'),
    (le) => concat([w32(le, 44), w32(le, 1), w32(le, 30), w32(le, 1), w32(le, 0), w32(le, 1)]),
    (le) => concat([w32(le, 93), w32(le, 1), w32(le, 15), w32(le, 1), w32(le, 0), w32(le, 1)]),
    (le) => concat([w32(le, 5), w32(le, 1), w32(le, 0), w32(le, 1), w32(le, 0), w32(le, 1)]),
    () => latin1('2024:01:15\0'),
    (le) => concat([w32(le, 2565), w32(le, 10)]),
    (le) => concat([w32(le, 5), w32(le, 1), w32(le, 7), w32(le, 1), w32(le, 0), w32(le, 1)]),
  ];
  const INLINE = ['N\0\0\0', 'S\0\0\0', 'E\0\0\0', 'W\0\0\0', '\x01\0\0\0'].map(latin1);
  /**
   * Entries a rule reads, pointing at the tables and the values above, by the IFD that holds them:
   * IFD0's pointers to the second table (Exif) and the third (GPS), the dates and offsets, and the
   * GPS stamps (each reference both ways, both GPS times, altitude above and below).
   */
  const IFD0_VALID = [
    { tag: EXIF_IFD, type: 4, count: 1, field: -2 },
    { tag: GPS_IFD, type: 4, count: 1, field: -3 },
    { tag: GPS_IFD, type: 13, count: 1, field: -3 },
  ];
  const EXIF_VALID = [
    { tag: 0x9003, type: 2, count: 20, field: -11 },
    { tag: 0x9004, type: 2, count: 19, field: -11 },
    { tag: 0x9011, type: 2, count: 7, field: -12 },
    { tag: 0x9012, type: 2, count: 7, field: -12 },
  ];
  const GPS_VALID = [
    { tag: 1, type: 2, count: 2, field: -21 },
    { tag: 1, type: 2, count: 2, field: -22 },
    { tag: 3, type: 2, count: 2, field: -23 },
    { tag: 3, type: 2, count: 2, field: -24 },
    { tag: 2, type: 5, count: 3, field: -13 },
    { tag: 4, type: 5, count: 3, field: -14 },
    { tag: 7, type: 5, count: 3, field: -15 },
    { tag: 7, type: 5, count: 3, field: -18 },
    { tag: 0x1d, type: 2, count: 11, field: -16 },
    { tag: 5, type: 1, count: 1, field: 0 },
    { tag: 5, type: 1, count: 1, field: -25 },
    { tag: 6, type: 5, count: 1, field: -17 },
  ];
  const RANDOM = fc.record({
    tag: fc.oneof(fc.constantFrom(...TAGS), fc.integer({ min: 0, max: 0xffff })),
    type: fc.oneof(fc.constantFrom(1, 2, 4, 5, 13), fc.integer({ min: 0, max: 0xffff })),
    count: fc.oneof(fc.integer({ min: 0, max: 30 }), fc.integer({ min: 0, max: 0xffff_ffff })),
    // An offset, a number, the start of a table, or a value of the pool.
    field: fc.oneof(
      fc.integer({ min: 0, max: 600 }),
      fc.integer({ min: 0, max: 0xffff_ffff }),
      fc.integer({ min: -4, max: -1 }),
      fc.integer({ min: -25, max: -11 }),
    ),
  });
  const entry = fc.oneof(
    fc.constantFrom(...IFD0_VALID, ...EXIF_VALID, ...GPS_VALID),
    fc.constantFrom(...IFD0_VALID, ...EXIF_VALID, ...GPS_VALID).chain((e) =>
      fc.record({
        tag: fc.constant(e.tag),
        type: fc.oneof(fc.constant(e.type), fc.constantFrom(1, 2, 4, 5, 13)),
        count: fc.oneof(fc.constant(e.count), fc.integer({ min: 0, max: 30 })),
        field: fc.constant(e.field),
      }),
    ),
    RANDOM,
  );
  /** A table: a random part of the entries its IFD's rules read, in random order, and others. */
  const table = (valid: (typeof GPS_VALID)[number][]) =>
    fc
      .tuple(fc.shuffledSubarray(valid), fc.array(entry, { maxLength: 4 }), fc.nat())
      .map(([own, other, at]) => {
        const out = [...own];
        out.splice(at % (out.length + 1), 0, ...other);
        return out;
      });
  const soup = fc.record({
    le: fc.boolean(),
    tables: fc
      .tuple(
        fc.constantFrom(1, 2, 3, 3, 4, 4),
        table(IFD0_VALID),
        table(EXIF_VALID),
        table(GPS_VALID),
        fc.array(entry, { maxLength: 12 }),
      )
      .map(([n, ...t]) => t.slice(0, n)),
    tail: fc.uint8Array({ maxLength: 400 }),
    flips: fc.array(fc.tuple(fc.nat(), fc.integer({ min: 0, max: 255 })), { maxLength: 3 }),
  });
  type Soup = {
    le: boolean;
    tables: { tag: number; type: number; count: number; field: number }[][];
    tail: Uint8Array;
    flips: [number, number][];
  };
  /**
   * Random tables back to back, each linked to the next, every value field an offset, a number, the
   * start of a table or a value of the pool; the pool and random bytes after; a few bytes anywhere
   * overwritten.
   */
  function build(s: Soup): Uint8Array {
    const starts: number[] = [];
    let at = 8;
    for (const t of s.tables) {
      starts.push(at);
      at += 6 + 12 * t.length;
    }
    const pool = POOL.map((v) => v(s.le));
    const pooled: number[] = [];
    for (const v of pool) {
      pooled.push(at);
      at += v.length;
    }
    const parts: Uint8Array[] = [latin1(s.le ? 'II' : 'MM'), w16(s.le, 42), w32(s.le, 8)];
    s.tables.forEach((t, k) => {
      parts.push(w16(s.le, t.length));
      for (const e of t) {
        const inline = e.field <= -21 ? INLINE[-21 - e.field] : undefined;
        const field =
          e.field >= 0
            ? e.field
            : e.field >= -4
              ? (starts[-e.field - 1] ?? 0)
              : (pooled[-11 - e.field] ?? 0);
        parts.push(w16(s.le, e.tag), w16(s.le, e.type), w32(s.le, e.count));
        parts.push(inline ?? w32(s.le, field));
      }
      parts.push(w32(s.le, starts[k + 1] ?? 0));
    });
    parts.push(...pool, s.tail);
    const b = concat(parts);
    for (const [k, v] of s.flips) if (b.length > 0) b[k % b.length] = v;
    return b;
  }

  it('never throws, reads at most three IFDs’ worth, and every fact it returns keeps the rules', () => {
    // How often each rule's answer was reached: the claim is only as good as the branches it saw.
    const reach = {
      original: 0,
      digitized: 0,
      offset: 0,
      utcFromOffset: 0,
      utcFromGps: 0,
      noZone: 0,
      position: 0,
      south: 0,
      altitude: 0,
      below: 0,
    };
    fc.assert(
      fc.property(soup, (s: Soup) => {
        const b = build(s);
        meter.exifEntries = 0;
        const { f, work } = metered(0, () => ({ f: readExifFacts(b), work: account.work }));
        expect(wellFormed(f)).toBe(true);
        expect(meter.exifEntries).toBeLessThanOrEqual(3 * MAX_IFD_ENTRIES);
        // Three tables at most, and 24 bytes of each of the 14 values wanted: whatever the counts say.
        expect(work).toBeLessThanOrEqual(3 * (2 + 12 * MAX_IFD_ENTRIES) + 14 * 24);
        const t = f.takenAt;
        if (t?.source === 'original') reach.original++;
        if (t?.source === 'digitized') reach.digitized++;
        if (t?.offsetMinutes !== undefined) reach.offset++;
        if (t?.utcSource === 'offset') reach.utcFromOffset++;
        if (t?.utcSource === 'gps') reach.utcFromGps++;
        if (t !== undefined && t.utcMs === undefined) reach.noZone++;
        if (f.gps !== undefined) reach.position++;
        if (f.gps !== undefined && f.gps.lat < 0) reach.south++;
        if (f.gps?.altitudeMeters !== undefined) reach.altitude++;
        if (f.gps?.altitudeMeters !== undefined && f.gps.altitudeMeters < 0) reach.below++;
      }),
      { numRuns: 3000 },
    );
    // Each at about a third of the least of five seeds' counts (a GPS-given UTC instant is the
    // rarest, 20 to 32 in 3,000), so a seed falls short of one only by a broken generator or reader.
    expect(reach.original).toBeGreaterThanOrEqual(130);
    expect(reach.digitized).toBeGreaterThanOrEqual(50);
    expect(reach.offset).toBeGreaterThanOrEqual(90);
    expect(reach.utcFromOffset).toBeGreaterThanOrEqual(90);
    expect(reach.utcFromGps).toBeGreaterThanOrEqual(5);
    expect(reach.noZone).toBeGreaterThanOrEqual(80);
    expect(reach.position).toBeGreaterThanOrEqual(60);
    expect(reach.south).toBeGreaterThanOrEqual(30);
    expect(reach.altitude).toBeGreaterThanOrEqual(45);
    expect(reach.below).toBeGreaterThanOrEqual(20);
  });

  it('a block with real values among the soup still keeps the rules', () => {
    const good = tiff(FULL);
    let both = 0;
    let neither = 0;
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(good.length - 1), fc.integer({ min: 0, max: 255 })), {
          minLength: 1,
          maxLength: 4,
        }),
        (flips) => {
          const b = good.slice();
          for (const [k, v] of flips) b[k] = v;
          const f = readExifFacts(b);
          expect(wellFormed(f)).toBe(true);
          if (f.takenAt !== undefined && f.gps !== undefined) both++;
          else if (f.takenAt === undefined && f.gps === undefined) neither++;
        },
      ),
      { numRuns: 3000 },
    );
    // Both facts survive about a third of the runs and neither about a sixth (five seeds: 1,030 to
    // 1,046 and 526 to 557): the rules saw whole values and broken ones.
    expect(both).toBeGreaterThanOrEqual(300);
    expect(neither).toBeGreaterThanOrEqual(150);
  });
});

// --- Each format's EXIF, through `cleanImage` -----------------------------------------------------

describe('each format’s EXIF reaches the reader, and only the one the cleaner reads', () => {
  const block = tiff(FULL);
  const factsOf = (b: Uint8Array) => {
    const r = cleanImage(b);
    expect(r.ok).toBe(true);
    return r.ok ? r.facts : null;
  };
  const exifApp1 = (t: Uint8Array) => seg(0xe1, concat([latin1('Exif\0\0'), t]));
  const jpeg = makeJpeg({ width: 16, height: 16, seed: 9 });

  it('a JPEG: its first APP1 Exif, not a later one; an XMP APP1 before it is passed over', () => {
    expect(factsOf(withSegments(jpeg, { head: [exifApp1(block)] }))).toEqual(PLANTED);
    expect(factsOf(withSegments(jpeg, { head: [exifApp1(tiff({ le: true, ...FULL }))] }))).toEqual(
      PLANTED,
    );
    expect(
      factsOf(withSegments(jpeg, { head: [exifApp1(orientationTiff(1)), exifApp1(block)] })),
    ).toEqual({});
    expect(
      factsOf(withSegments(jpeg, { head: [exifApp1(block), exifApp1(orientationTiff(1))] })),
    ).toEqual(PLANTED);
    const xmp = seg(0xe1, latin1('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>'));
    expect(factsOf(withSegments(jpeg, { head: [xmp, exifApp1(block)] }))).toEqual(PLANTED);
    expect(factsOf(jpeg)).toEqual({});
  });

  it('a PNG: its eXIf before the image data or after it (whose orientation is not applied)', () => {
    const spec = { width: 8, height: 6 };
    const turned = tiff({
      ...FULL,
      ifd0: [
        raw(0x0112, 3, 1, () => w16(false, 6)),
        pointer(EXIF_IFD, 'exif'),
        pointer(GPS_IFD, 'gps'),
      ],
    });
    const before = cleanImage(makePng(spec, { before: [pngChunk('eXIf', turned)] }));
    expect(before).toMatchObject({ ok: true, orientation: 6, facts: PLANTED });
    const after = cleanImage(makePng(spec, { after: [pngChunk('eXIf', turned)] }));
    expect(after).toMatchObject({ ok: true, orientation: 1, facts: PLANTED });
    expect(factsOf(makePng(spec))).toEqual({});
    // Two: the first, wherever each is.
    const none = pngChunk('eXIf', orientationTiff(1));
    expect(factsOf(makePng(spec, { before: [pngChunk('eXIf', block)], after: [none] }))).toEqual(
      PLANTED,
    );
    expect(factsOf(makePng(spec, { before: [none], after: [pngChunk('eXIf', block)] }))).toEqual(
      {},
    );
  });

  it('a WebP: its EXIF chunk, with or without the Exif prefix some writers put first', () => {
    const lossy = riffChunk('VP8 ', vp8(30, 20));
    const ext = (exif: Uint8Array) =>
      makeWebp([riffChunk('VP8X', vp8xPayload(0x08, 30, 20)), lossy, riffChunk('EXIF', exif)]);
    expect(factsOf(ext(block))).toEqual(PLANTED);
    expect(factsOf(ext(concat([latin1('Exif\0\0'), block])))).toEqual(PLANTED);
    expect(factsOf(makeWebp([lossy]))).toEqual({});
  });

  describe('a HEIC: the Exif item that describes the primary, in one extent, past its offset', () => {
    const exifItem = (data: Uint8Array, more: object = {}) => ({
      id: 2,
      type: 'Exif',
      data,
      ...more,
    });
    const heic = (items: object[], refs = [{ type: 'cdsc', from: 2, to: [1] }]) =>
      makeHeif({
        primary: 1,
        properties: [hvcCBox(undefined, [64, 48]), ispe(64, 48)],
        items: [{ id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] }, ...items],
        refs,
      } as Parameters<typeof makeHeif>[0]);
    const apple = concat([be32(6), latin1('Exif\0\0'), block]);
    it('as ImageIO writes it: an offset of 6 past `Exif\\0\\0`; or an offset of 0', () => {
      expect(factsOf(heic([exifItem(apple)]))).toEqual(PLANTED);
      expect(factsOf(heic([exifItem(concat([be32(0), block]))]))).toEqual(PLANTED);
      expect(factsOf(heic([exifItem(apple, { inIdat: true })]))).toEqual(PLANTED);
    });
    it('an offset past the item, or an item too short for one, yields none', () => {
      expect(factsOf(heic([exifItem(concat([be32(0xffff_fff0), block]))]))).toEqual({});
      expect(factsOf(heic([exifItem(concat([be32(block.length + 1), block]))]))).toEqual({});
      expect(factsOf(heic([exifItem(Uint8Array.of(0, 0, 0))]))).toEqual({});
    });
    it('an item in two extents yields none (joining them would be a copy sized by the file)', () => {
      expect(factsOf(heic([exifItem(apple, { extents: 2 })]))).toEqual({});
    });
    it('only an item that describes the primary, and the first of them', () => {
      expect(factsOf(heic([exifItem(apple)], []))).toEqual({});
      const other = { id: 3, type: 'hvc1', hidden: true, data: picture(3), props: ['!1', 2] };
      expect(factsOf(heic([exifItem(apple), other], [{ type: 'cdsc', from: 2, to: [3] }]))).toEqual(
        {},
      );
      const first = { id: 4, type: 'Exif', data: concat([be32(0), orientationTiff(1)]) };
      expect(
        factsOf(
          heic(
            [first, exifItem(apple)],
            [
              { type: 'cdsc', from: 4, to: [1] },
              { type: 'cdsc', from: 2, to: [1] },
            ],
          ),
        ),
      ).toEqual({});
      expect(
        factsOf(heic([exifItem(apple), first], [{ type: 'cdsc', from: 2, to: [4, 1] }])),
      ).toEqual(PLANTED);
      // A `cdsc` from an item that is not EXIF (XMP's `mime`) is not read as EXIF.
      const mime = { id: 2, type: 'mime', data: apple };
      expect(factsOf(heic([mime]))).toEqual({});
    });
  });

  it('a refused file has no facts at all, and the cleaned file holds none to read again', () => {
    const b = withSegments(jpeg, { head: [exifApp1(block)] });
    const r = cleanImage(b);
    expect(r.ok && cleanImage(r.bytes)).toMatchObject({ ok: true, facts: {} });
    expect(cleanImage(b.subarray(0, 40))).toMatchObject({ ok: false, why: expect.any(String) });
  });
});
