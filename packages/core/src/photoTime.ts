/**
 * A photo's capture time, read from its EXIF — and the one instant it may be placed along a track
 * by (A10-10, D478).
 *
 * EXIF writes `DateTimeOriginal` as `YYYY:MM:DD HH:MM:SS`: the camera's wall clock, with no zone.
 * Newer cameras and phones add `OffsetTimeOriginal` (`+05:00`), which makes it an instant. Without
 * one, the wall clock is read twice, for two different questions:
 *
 * - **Which Report, which day** (`takenAtMs`): in the reader's own zone (the browser's, the phone's),
 *   as it always was — a wrong answer only moves a photo between the author's own tabs.
 * - **Where on the ice** (`placementInstant`): in the zone of the Report's lake, founder's ruling of
 *   2026-12-19 — the photo was taken there, and the reader's zone is a guess an hour or more off for
 *   a photo looked at from anywhere else, where an hour is a kilometer of ice. The wall clock is
 *   kept (`takenAtWall`) until that zone is known; the hour a spring-forward skips and the one a
 *   fall-back repeats place nothing (`wallClockInstant`).
 *
 * The bounds are the image cleaner's (`imageClean/exifFacts.ts`): a year from 1980 through 2100, an
 * offset within ±14:00 and a multiple of 15 minutes, so a time the cleaner would refuse never
 * counts as exact here.
 *
 * Pure; the local-zone reading uses the runtime's zone, which is what that reading means.
 */

import {
  EXIF_FIRST_YEAR,
  EXIF_LAST_YEAR,
  EXIF_MAX_OFFSET_MINUTES,
  EXIF_OFFSET_STEP_MS,
} from './imageClean/exifFacts';
import { wallClockInstant, type ZonedParts } from './zonedTime';

/**
 * A capture time: `ms` is an instant when `exact`, else the wall clock read in this runtime's zone;
 * `wall` is the wall clock itself (`2026-01-10T14:05:00`), what a lake's zone reads when not exact.
 */
export interface ExifTakenAt {
  ms: number;
  exact: boolean;
  wall: string;
}

const EXIF_WALL = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/;
/** The one form a stored wall clock takes (`DraftPhoto.takenAtWall`). */
const STORED_WALL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;
const OFFSET = /^([+-])(\d{2}):(\d{2})$/;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** Six matched numbers as a real calendar time within the cleaner's years, or `null`. */
function realParts(m: RegExpExecArray | null): ZonedParts | null {
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (year < EXIF_FIRST_YEAR || year > EXIF_LAST_YEAR || month < 1 || month > 12 || day < 1) {
    return null;
  }
  if (hour > 23 || minute > 59 || second > 59) return null;
  // A day the month doesn't have (`02:30`) rolls over in `Date.UTC`; refuse it rather than move it.
  if (new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day) return null;
  return { year, month, day, hour, minute, second };
}

/** A wall clock in its stored form. */
export function formatWallClock(p: ZonedParts): string {
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/** A stored wall clock (`2026-01-10T14:05:00`) as its parts, or `null` for anything else. */
export function parseWallClock(wall: unknown): ZonedParts | null {
  return typeof wall === 'string' ? realParts(STORED_WALL.exec(wall)) : null;
}

/**
 * Read an EXIF date (`2026:01:10 14:05:00`) with its offset tag, if any (`-05:00`). A valid offset
 * (within ±14:00, a multiple of 15 minutes) makes it exact; without one (absent, blank, malformed,
 * out of range) `ms` is read in this runtime's zone and is not. `undefined` for anything that isn't
 * a real calendar time from 1980 through 2100.
 */
export function readExifTakenAt(wall: unknown, offset?: unknown): ExifTakenAt | undefined {
  if (typeof wall !== 'string') return undefined;
  const p = realParts(EXIF_WALL.exec(wall.trim()));
  if (p === null) return undefined;
  const stored = formatWallClock(p);
  const o = typeof offset === 'string' ? OFFSET.exec(offset.trim()) : null;
  if (o) {
    const minutes = Number(o[2]) * 60 + Number(o[3]);
    const valid =
      Number(o[3]) <= 59 &&
      minutes <= EXIF_MAX_OFFSET_MINUTES &&
      (minutes * 60_000) % EXIF_OFFSET_STEP_MS === 0;
    if (valid) {
      const sign = o[1] === '-' ? -1 : 1;
      const utc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
      return { ms: utc - sign * minutes * 60_000, exact: true, wall: stored };
    }
  }
  const local = new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second).getTime();
  return { ms: local, exact: false, wall: stored };
}

/** What a photo knows of when it was taken, as a draft carries it (`DraftPhoto`). */
export interface PhotoTimeFields {
  takenAtMs?: number;
  takenAtExact?: true;
  takenAtWall?: string;
  takenAtInstantMs?: number;
  /**
   * The file gave a capture time that was refused (outside the cleaner's years, not a real calendar
   * time, or with an offset tag that isn't one): it places nothing, and no other source's time
   * (Google's, the phone library's) stands in for it, since the file does have a time (D478).
   */
  takenAtRefused?: true;
}

/** A tag left empty, or blank-filled as EXIF writes an unknown time (`    :  :     :  :  `). */
const blankTag = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === 'string' && /^[\s:]*$/.test(v));

/**
 * A file's own capture time from its EXIF tags (D478), each a date with its offset tag beside it,
 * in the order they are asked (the original's, the digitized one's, the file's). **The first tag
 * the file fills decides**, and a later one never stands in for it: a date the reader refuses, or
 * one whose offset tag is filled but isn't a valid offset, is `takenAtRefused` and places nothing
 * (the latter still says which Report and which day, read in this runtime's zone). A file with no
 * date at all gives nothing, and only then may another source's time be used.
 */
export function fileTimeFields(
  tags: readonly (readonly [date: unknown, offset: unknown])[],
): PhotoTimeFields {
  for (const [date, offset] of tags) {
    if (blankTag(date)) continue;
    const read = readExifTakenAt(date, offset);
    if (read === undefined) return { takenAtRefused: true };
    if (!read.exact && !blankTag(offset)) return { takenAtMs: read.ms, takenAtRefused: true };
    return photoTimeFields(read);
  }
  return {};
}

/**
 * The instant a photo may be placed along a track by, at a lake in `lakeTimeZone`, or `undefined`:
 * its exact time; else its wall clock read in the lake's zone, once the zone is known, and only when
 * that clock names one instant there. Never the reader's zone.
 */
export function placementInstant(
  photo: PhotoTimeFields,
  lakeTimeZone: string | undefined,
): number | undefined {
  if (photo.takenAtRefused === true) return undefined;
  if (photo.takenAtInstantMs !== undefined) return photo.takenAtInstantMs;
  if (photo.takenAtExact === true && photo.takenAtMs !== undefined) return photo.takenAtMs;
  if (photo.takenAtWall === undefined || lakeTimeZone === undefined) return undefined;
  const parts = parseWallClock(photo.takenAtWall);
  if (parts === null) return undefined;
  return wallClockInstant(parts, lakeTimeZone) ?? undefined;
}

/** A file's own EXIF reading, as the draft carries it: an instant, or a wall clock awaiting a zone. */
export function photoTimeFields(read: ExifTakenAt | undefined): PhotoTimeFields {
  if (read === undefined) return {};
  return read.exact
    ? { takenAtMs: read.ms, takenAtExact: true }
    : { takenAtMs: read.ms, takenAtWall: read.wall };
}

/**
 * A Google Photos pick's capture time (founder 2026-12-19). **Where it is placed:** the downloaded
 * file's own EXIF decides first — an instant as it is, a zone-less clock read later in the lake's
 * zone — and only a file with no time at all is placed by Google's `createTime` (an instant when it
 * names its zone, which it always has). A file whose time was refused (`takenAtRefused`) has one,
 * so Google's never places it. **Which Report and which day:** Google's time whenever it
 * has one, exactly as before A10-10, so a date the person edited in Google Photos still wins there;
 * a file's exact time then rides beside it for placing only (`takenAtInstantMs`).
 *
 * What changed against main for the other doors: on the web, an uploaded file whose EXIF time
 * carries its offset now goes to its report and day by that true instant, where main read the
 * clock in the browser's zone; on the phone, report and day are unchanged except for a file whose
 * only time is `DateTimeDigitized` with `OffsetTimeDigitized`, now read with that offset.
 */
export function pickedPhotoTime(
  fromFile: PhotoTimeFields,
  picked: { takenAtMs?: number; takenAtExact?: true },
): PhotoTimeFields {
  // The file has a time, refused: Google's still says which Report and day, and never places it.
  if (fromFile.takenAtRefused === true) {
    const ms = picked.takenAtMs ?? fromFile.takenAtMs;
    return { ...(ms !== undefined ? { takenAtMs: ms } : {}), takenAtRefused: true };
  }
  if (fromFile.takenAtExact === true && fromFile.takenAtMs !== undefined) {
    if (picked.takenAtMs === undefined) return fromFile;
    return { takenAtMs: picked.takenAtMs, takenAtInstantMs: fromFile.takenAtMs };
  }
  if (fromFile.takenAtWall !== undefined) {
    const ms = picked.takenAtMs ?? fromFile.takenAtMs;
    return { ...(ms !== undefined ? { takenAtMs: ms } : {}), takenAtWall: fromFile.takenAtWall };
  }
  if (picked.takenAtMs === undefined) return fromFile;
  return {
    takenAtMs: picked.takenAtMs,
    ...(picked.takenAtExact === true ? { takenAtExact: true as const } : {}),
  };
}
