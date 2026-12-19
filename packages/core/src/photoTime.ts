/**
 * A photo's capture time, read from its EXIF — and whether it is an **instant** (A10-10, D478).
 *
 * EXIF writes `DateTimeOriginal` as `YYYY:MM:DD HH:MM:SS`: the camera's wall clock, with no zone.
 * Newer cameras and phones add `OffsetTimeOriginal` (`+05:00`), which makes it an instant. Without
 * one, the time can only be read in *some* zone, and the reader's (the browser's, the phone's) is a
 * guess: right for a photo taken where the reader is now, an hour or more off for one taken
 * anywhere else. That guess is good enough to say which Report or which day a photo is about, and
 * not good enough to put it on the ice along a track, where an hour is a kilometer. So the reading
 * says which it is, and only an exact one places a photo (`placeOnLake`).
 *
 * The bounds are the image cleaner's (`imageClean/exifFacts.ts`): a year from 1980 through 2100, an
 * offset within ±14:00 and a multiple of 15 minutes, so a time the cleaner would refuse never
 * counts as exact here.
 *
 * Pure; the local-zone reading uses the runtime's zone, which is what the guess means.
 */

import {
  EXIF_FIRST_YEAR,
  EXIF_LAST_YEAR,
  EXIF_MAX_OFFSET_MINUTES,
  EXIF_OFFSET_STEP_MS,
} from './imageClean/exifFacts';

/** A capture time and whether it is an instant (`exact`) or a wall clock read in this runtime's zone. */
export interface ExifTakenAt {
  ms: number;
  exact: boolean;
}

const WALL = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/;
const OFFSET = /^([+-])(\d{2}):(\d{2})$/;

/**
 * Read an EXIF date (`2026:01:10 14:05:00`) with its offset tag, if any (`-05:00`). A valid offset
 * (within ±14:00, a multiple of 15 minutes) makes it exact; without one (absent, blank, malformed,
 * out of range) it is read in this runtime's zone and is not. `undefined` for anything that isn't a
 * real calendar time from 1980 through 2100.
 */
export function readExifTakenAt(wall: unknown, offset?: unknown): ExifTakenAt | undefined {
  if (typeof wall !== 'string') return undefined;
  const m = WALL.exec(wall.trim());
  if (!m) return undefined;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (
    y < EXIF_FIRST_YEAR ||
    y > EXIF_LAST_YEAR ||
    mo < 1 ||
    mo > 12 ||
    d < 1 ||
    h > 23 ||
    mi > 59 ||
    s > 59
  )
    return undefined;
  // A day the month doesn't have (`02:30`) rolls over in `Date.UTC`; refuse it rather than move it.
  const utc = Date.UTC(y, mo - 1, d, h, mi, s);
  if (new Date(utc).getUTCDate() !== d) return undefined;
  const o = typeof offset === 'string' ? OFFSET.exec(offset.trim()) : null;
  if (o) {
    const minutes = Number(o[2]) * 60 + Number(o[3]);
    const valid =
      Number(o[3]) <= 59 &&
      minutes <= EXIF_MAX_OFFSET_MINUTES &&
      (minutes * 60_000) % EXIF_OFFSET_STEP_MS === 0;
    if (valid) {
      const sign = o[1] === '-' ? -1 : 1;
      return { ms: utc - sign * minutes * 60_000, exact: true };
    }
  }
  return { ms: new Date(y, mo - 1, d, h, mi, s).getTime(), exact: false };
}
