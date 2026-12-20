/**
 * Pure, native-side photo helpers (§6, D42). The D42 upload gate itself (`photoUploadCoord`) is
 * shared from `@skating/core`; this parses a GPS coord out of an `expo-image-picker` asset's EXIF,
 * which is platform-shaped (iOS/Android tag differences), so it stays app-local and unit-tested. The
 * coord is read from the ORIGINAL here, *before* `expo-image-manipulator` re-encodes (which strips
 * EXIF), so the only location that can leave the device is one the user opts to place on the map.
 */

import { fileTimeFields, type PhotoTimeFields } from '@skating/core';

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

/**
 * Best-effort decimal `{ lat, lng }` from an image-picker asset's EXIF, or `undefined` when there's
 * no parseable GPS. Handles decimal `GPSLatitude`/`GPSLongitude` and applies the `N/S`/`E/W` ref to
 * the magnitude when present; validates the coordinate is in range so garbage never becomes a pin.
 */
export function exifCoord(
  exif: Record<string, unknown> | null | undefined,
): { lat: number; lng: number } | undefined {
  if (!exif) return undefined;
  const rawLat = toFiniteNumber(exif.GPSLatitude);
  const rawLng = toFiniteNumber(exif.GPSLongitude);
  if (rawLat === undefined || rawLng === undefined) return undefined;

  const latRef = String(exif.GPSLatitudeRef ?? '')
    .trim()
    .toUpperCase();
  const lngRef = String(exif.GPSLongitudeRef ?? '')
    .trim()
    .toUpperCase();
  // A ref forces the sign against the magnitude; without one, trust the value as given.
  const lat = latRef === 'S' ? -Math.abs(rawLat) : latRef === 'N' ? Math.abs(rawLat) : rawLat;
  const lng = lngRef === 'W' ? -Math.abs(rawLng) : lngRef === 'E' ? Math.abs(rawLng) : rawLng;

  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return undefined;
  if (lat === 0 && lng === 0) return undefined; // null-island: almost always missing GPS, not a real fix
  return { lat, lng };
}

/**
 * The capture time from an image-picker asset's EXIF, epoch ms, or `undefined` (A10-7). EXIF writes
 * `DateTimeOriginal` as `YYYY:MM:DD HH:MM:SS` **in the camera's local time with no zone**; it is
 * read as the device's local time, which is the skater's clock and the one the sheet's windows are
 * on. A parseable `OffsetTimeOriginal` (`+05:00`) is honored when present.
 */
export function exifTakenAt(exif: Record<string, unknown> | null | undefined): number | undefined {
  if (!exif) return undefined;
  const raw = exif.DateTimeOriginal ?? exif.DateTimeDigitized ?? exif.DateTime;
  if (typeof raw !== 'string') return undefined;
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(raw.trim());
  if (!m) return undefined;
  const [, y, mo, d, h, mi, sec] = m as unknown as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const offset = typeof exif.OffsetTimeOriginal === 'string' ? exif.OffsetTimeOriginal.trim() : '';
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${sec}${/^[+-]\d{2}:\d{2}$/.test(offset) ? offset : ''}`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : undefined;
}

/**
 * What a picked or library photo knows of when it was taken, as the draft carries it (A10-10, D478,
 * founder 2026-12-19). `takenAtMs` is what it always was — the EXIF clock as this phone reads it
 * (`exifTakenAt`), else the library's own capture time — and still decides which Report and which
 * day. Where on the ice is core's rule (`placementInstant`), never this phone's zone:
 *
 * - an EXIF time with a valid offset is an instant (`takenAtExact`);
 * - one with no zone keeps its wall clock (`takenAtWall`), read later in the lake's own zone;
 * - a photo whose file has no time at all, and a library that gave one, places by the library's
 *   time, an instant (epoch ms from the OS) — as a Google pick places by Google's.
 *
 * The EXIF date is read with its own offset tag: the original's, the digitized one's, the file's,
 * and the first the file fills decides (core's `fileTimeFields`). A date refused there — outside
 * the cleaner's years, not a real time, an offset tag that isn't one — places nothing
 * (`takenAtRefused`), and the library's time never stands in for it: the file has a time.
 */
export function photoTimeOf(
  exif: Record<string, unknown> | null | undefined,
  libraryMs: number | undefined,
): PhotoTimeFields {
  const assignMs = exifTakenAt(exif) ?? libraryMs;
  const read = fileTimeFields([
    [exif?.DateTimeOriginal, exif?.OffsetTimeOriginal],
    [exif?.DateTimeDigitized, exif?.OffsetTimeDigitized],
    [exif?.DateTime, exif?.OffsetTime],
  ]);
  if (read.takenAtExact) return read;
  if (read.takenAtWall !== undefined)
    return {
      ...(assignMs !== undefined ? { takenAtMs: assignMs } : {}),
      takenAtWall: read.takenAtWall,
    };
  // A clock refused still says which day when this phone can read it, and places nothing.
  if (read.takenAtRefused)
    return { ...(assignMs !== undefined ? { takenAtMs: assignMs } : {}), takenAtRefused: true };
  return libraryMs !== undefined ? { takenAtMs: libraryMs, takenAtExact: true } : {};
}
