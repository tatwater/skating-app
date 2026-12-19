import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readExifTakenAt } from './photoTime';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

describe('readExifTakenAt — an EXIF time, and whether it is an instant', () => {
  it('reads a time with its offset as an instant', () => {
    expect(readExifTakenAt('2026:01:10 14:05:00', '-05:00')).toEqual({
      ms: Date.parse('2026-01-10T19:05:00Z'),
      exact: true,
    });
    expect(readExifTakenAt('2026:07:04 09:30:15', '+05:30')).toEqual({
      ms: Date.parse('2026-07-04T04:00:15Z'),
      exact: true,
    });
    // Dashes and a `T` are what some writers put; the offset may carry spaces.
    expect(readExifTakenAt('2026-01-10T14:05:00', ' +00:00 ')?.exact).toBe(true);
  });

  it('reads a time with no usable offset in this runtime’s zone, and says it is not exact', () => {
    const local = new Date(2026, 0, 10, 14, 5, 0).getTime();
    for (const offset of [undefined, '', 'EST', '+5:00', '+15:00', '-05:75', 5]) {
      expect(readExifTakenAt('2026:01:10 14:05:00', offset)).toEqual({ ms: local, exact: false });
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
    ]) {
      expect(readExifTakenAt(wall, '+00:00')).toBeUndefined();
    }
  });

  it('an offset always means the wall clock minus the offset, to the second (property)', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('1990-01-01T00:00:00Z'), max: new Date('2090-01-01T00:00:00Z') }),
        fc.integer({ min: -14 * 60, max: 14 * 60 }),
        (date, offsetMin) => {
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
});
