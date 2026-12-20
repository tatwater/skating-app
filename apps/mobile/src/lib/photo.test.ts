import { describe, expect, it } from 'vitest';
import { exifCoord, exifTakenAt, photoTimeOf } from './photo';

describe('exifCoord', () => {
  it('returns undefined for missing/empty EXIF', () => {
    expect(exifCoord(null)).toBeUndefined();
    expect(exifCoord(undefined)).toBeUndefined();
    expect(exifCoord({})).toBeUndefined();
  });

  it('applies N/W refs to the magnitude (Vermont)', () => {
    expect(
      exifCoord({
        GPSLatitude: 44.46,
        GPSLatitudeRef: 'N',
        GPSLongitude: 73.15,
        GPSLongitudeRef: 'W',
      }),
    ).toEqual({ lat: 44.46, lng: -73.15 });
  });

  it('applies an S ref to a positive magnitude', () => {
    expect(
      exifCoord({
        GPSLatitude: 33.87,
        GPSLatitudeRef: 'S',
        GPSLongitude: 151.2,
        GPSLongitudeRef: 'E',
      }),
    ).toEqual({ lat: -33.87, lng: 151.2 });
  });

  it('parses numeric-string tags', () => {
    expect(
      exifCoord({
        GPSLatitude: '44.46',
        GPSLatitudeRef: 'N',
        GPSLongitude: '73.15',
        GPSLongitudeRef: 'W',
      }),
    ).toEqual({ lat: 44.46, lng: -73.15 });
  });

  it('trusts an already-signed decimal when no ref is present', () => {
    expect(exifCoord({ GPSLatitude: 44.46, GPSLongitude: -73.15 })).toEqual({
      lat: 44.46,
      lng: -73.15,
    });
  });

  it('rejects out-of-range and null-island coordinates', () => {
    expect(exifCoord({ GPSLatitude: 200, GPSLongitude: 10 })).toBeUndefined();
    expect(exifCoord({ GPSLatitude: 0, GPSLongitude: 0 })).toBeUndefined();
  });
});

describe('exifTakenAt (A10-7)', () => {
  it('reads the EXIF clock as local time, honoring an offset when the camera wrote one', () => {
    const local = new Date(2026, 0, 10, 14, 5, 30).getTime();
    expect(exifTakenAt({ DateTimeOriginal: '2026:01:10 14:05:30' })).toBe(local);
    expect(
      exifTakenAt({ DateTimeOriginal: '2026:01:10 14:05:30', OffsetTimeOriginal: '-05:00' }),
    ).toBe(Date.UTC(2026, 0, 10, 19, 5, 30));
    expect(exifTakenAt({ DateTime: '2026:01:10 14:05:30' })).toBe(local);
  });
  it('is undefined for no EXIF, no date, or a date it cannot read', () => {
    expect(exifTakenAt(undefined)).toBeUndefined();
    expect(exifTakenAt({})).toBeUndefined();
    expect(exifTakenAt({ DateTimeOriginal: 'yesterday' })).toBeUndefined();
    expect(exifTakenAt({ DateTimeOriginal: 42 })).toBeUndefined();
  });
});

describe('photoTimeOf — the day by this phone, the ice by the lake (D478)', () => {
  const local = new Date(2026, 0, 10, 14, 5, 30).getTime();

  it('an offset makes an instant; no zone keeps the wall clock; the day stays this phone’s', () => {
    expect(
      photoTimeOf({ DateTimeOriginal: '2026:01:10 14:05:30', OffsetTimeOriginal: '-05:00' }, 9),
    ).toEqual({ takenAtMs: Date.UTC(2026, 0, 10, 19, 5, 30), takenAtExact: true });
    expect(photoTimeOf({ DateTimeOriginal: '2026:01:10 14:05:30' }, 9)).toEqual({
      takenAtMs: local,
      takenAtWall: '2026-01-10T14:05:30',
    });
    // The digitized time pairs with its own offset tag.
    expect(
      photoTimeOf({ DateTimeDigitized: '2026:01:10 14:05:30', OffsetTimeDigitized: '+00:00' }, 9),
    ).toEqual({ takenAtMs: Date.UTC(2026, 0, 10, 14, 5, 30), takenAtExact: true });
    expect(photoTimeOf({ DateTime: '2026:01:10 14:05:30' }, undefined)).toEqual({
      takenAtMs: local,
      takenAtWall: '2026-01-10T14:05:30',
    });
  });

  it('a file with no time places by the library’s; one the shared reader refuses places nothing', () => {
    expect(photoTimeOf({}, 1_000)).toEqual({ takenAtMs: 1_000, takenAtExact: true });
    expect(photoTimeOf(undefined, undefined)).toEqual({});
    expect(photoTimeOf({ DateTimeOriginal: '1975:01:10 14:05:30' }, 1_000)).toEqual({
      takenAtMs: new Date(1975, 0, 10, 14, 5, 30).getTime(),
      takenAtRefused: true,
    });
  });

  it('a refused EXIF time is never replaced by a later tag or the library’s time', () => {
    // A date this phone can't read at all: the library's time says which day, and places nothing.
    expect(photoTimeOf({ DateTimeOriginal: '0000:00:00 00:00:00' }, 1_000)).toEqual({
      takenAtMs: 1_000,
      takenAtRefused: true,
    });
    // A refused original is not stood in for by the digitized time.
    expect(
      photoTimeOf(
        {
          DateTimeOriginal: '1975:01:10 14:05:30',
          DateTimeDigitized: '2026:01:10 14:05:30',
          OffsetTimeDigitized: '+00:00',
        },
        1_000,
      ),
    ).toMatchObject({ takenAtRefused: true });
    // An offset the cleaner refuses: the day as this phone always read it, and nothing to place by.
    expect(
      photoTimeOf({ DateTimeOriginal: '2026:01:10 14:05:30', OffsetTimeOriginal: '+15:00' }, 1_000),
    ).toEqual({ takenAtMs: Date.parse('2026-01-10T14:05:30+15:00'), takenAtRefused: true });
    expect(
      photoTimeOf({ DateTimeOriginal: '2026:01:10 14:05:30', OffsetTimeOriginal: 'Z' }, 1_000),
    ).toEqual({ takenAtMs: local, takenAtRefused: true });
    // Blank-filled, as EXIF writes an unknown time: no time, so the library's places.
    expect(photoTimeOf({ DateTimeOriginal: '    :  :     :  :  ' }, 1_000)).toEqual({
      takenAtMs: 1_000,
      takenAtExact: true,
    });
  });
});
