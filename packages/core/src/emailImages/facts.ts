/**
 * **What a kept emailed image may say about itself, as stored** (B06-6, the founder's ruling of
 * 2026-12-14, D450): the capture time and position the cleaner reads from a photo's EXIF before it
 * strips it (`../imageClean`'s `cleanImage`, its `facts`), checked again here before any is stored.
 *
 * **These are the file's claims, never evidence.** Whoever made the file chose them: a camera writes
 * its own clock and its GPS fix, and a few lines of anyone's code write anything. The cleaner hands
 * them over well formed or not at all; a caller still treats them as untrusted input — bounded (a
 * fixed-shape time string and a few numbers, never free text), plausibility-checked (a time before
 * digital cameras or after now is dropped), and stored only where a lane chose to keep that fact.
 *
 * **A capture time has no zone of its own.** EXIF's `DateTimeOriginal` is a wall clock — the
 * camera's — and says nothing of where that clock was set. The stored time is that clock as written
 * (`local`), never converted; an offset is kept beside it only when the file states one
 * (`OffsetTimeOriginal`) or the camera's GPS stamps imply one the cleaner believed. A reader shows the
 * camera's clock and says so; it never presents the time as an instant in the reader's zone.
 *
 * Pure and total: a stranger's file never makes it throw.
 */

import type { GpsPosition, TakenAt } from '../imageClean';

/**
 * **A photo's capture time, as a lane stores it**: `local`, the camera's clock as the file wrote it
 * (`YYYY-MM-DDTHH:MM:SS`, never converted), and `offsetMinutes`, that clock's UTC offset when the
 * file states one or its GPS stamps imply one (east positive, within ±14:00), else absent.
 */
export type StoredTakenAt = {
  local: string;
  offsetMinutes?: number;
};

/** **A photo's position, as a lane would store it** (none does today): degrees, and meters. */
export type StoredPosition = {
  lat: number;
  lon: number;
  altitudeMeters?: number;
};

/**
 * The earliest year a capture time may claim: the cleaner's own floor, from the first digital
 * cameras' era. Anything earlier is a clock never set or a value someone wrote.
 */
export const TAKEN_AT_FIRST_YEAR = 1980;

/**
 * How far past now a capture time may still read: a camera's clock runs fast by minutes, sometimes by
 * an hour (a daylight-saving change it missed). Past that it is in the future, and dropped.
 */
export const TAKEN_AT_CLOCK_SLACK_MS = 60 * 60 * 1000;

/** The widest UTC offset any zone uses: ±14:00. */
export const TAKEN_AT_MAX_OFFSET_MINUTES = 14 * 60;

/**
 * How far from a multiple of 15 minutes a GPS-implied offset may be and still be read as that
 * multiple: the cleaner's own slack (a camera's clock drifts; a fix is seconds from the shutter).
 */
export const GPS_OFFSET_SLACK_MS = 2 * 60_000;

/** The length of a stored capture time: `YYYY-MM-DDTHH:MM:SS`, always ASCII. */
export const TAKEN_AT_LOCAL_LENGTH = 19;

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

/**
 * **The camera's clock as if it were UTC**, in milliseconds: what `local` would be at UTC+00:00, or
 * `null` when it is no real date and time (a 31 June, an hour of 24). Not an instant: a reading of a
 * wall clock whose zone is unknown, used to compare and to apply an offset.
 */
export function localClockMs(local: string): number | null {
  const m = LOCAL.exec(local);
  if (m === null) return null;
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (hour > 23 || minute > 59 || second > 59) return null;
  const at = Date.UTC(year, month - 1, day, hour, minute, second);
  const back = new Date(at);
  if (
    back.getUTCFullYear() !== year ||
    back.getUTCMonth() !== month - 1 ||
    back.getUTCDate() !== day
  )
    return null;
  return at;
}

/** Whether `n` is a whole number of minutes within ±14:00. */
const isOffset = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && Math.abs(n) <= TAKEN_AT_MAX_OFFSET_MINUTES;

/**
 * The offset a GPS-derived instant implies for the camera's clock, rounded to the nearest 15
 * minutes — or `null` when it is not within {@link GPS_OFFSET_SLACK_MS} of such a multiple, or past
 * ±14:00 (the two clocks disagree, and neither is believed). Never `-0`: a GPS instant a little after
 * the clock rounds to a negative zero, which is UTC.
 */
function impliedOffset(clockMs: number, utcMs: unknown): number | null {
  if (typeof utcMs !== 'number' || !Number.isFinite(utcMs)) return null;
  const diff = clockMs - utcMs;
  const quarter = 15 * 60_000;
  const rounded = Math.round(diff / quarter) * quarter;
  if (Math.abs(diff - rounded) > GPS_OFFSET_SLACK_MS) return null;
  const minutes = rounded / 60_000;
  return isOffset(minutes) ? zeroIsZero(minutes) : null;
}

/** `n`, with a negative zero read as zero: a stored offset of UTC is `0`, never `-0`. */
const zeroIsZero = (n: number): number => (n === 0 ? 0 : n);

/**
 * **A capture time fit to store, or `null`.** From the cleaner's `takenAt` (untrusted, whatever its
 * type says): `local` must be a real date and time of the fixed shape, in {@link TAKEN_AT_FIRST_YEAR}
 * or later; the offset is the file's stated one when it is a whole number of minutes within ±14:00,
 * else the one its GPS-derived instant implies ({@link impliedOffset}), else none. The time is
 * dropped whole when it is in the future: its earliest possible instant (the camera's clock at the
 * offset when one is known, else at +14:00, the most any zone runs ahead) more than
 * {@link TAKEN_AT_CLOCK_SLACK_MS} after `now`.
 */
export function takenAtToStore(
  taken: Pick<TakenAt, 'local' | 'offsetMinutes' | 'utcMs'> | undefined,
  now: number,
): StoredTakenAt | null {
  if (taken === null || typeof taken !== 'object') return null;
  const local = (taken as { local?: unknown }).local;
  if (typeof local !== 'string' || local.length !== TAKEN_AT_LOCAL_LENGTH) return null;
  const clockMs = localClockMs(local);
  if (clockMs === null || new Date(clockMs).getUTCFullYear() < TAKEN_AT_FIRST_YEAR) return null;
  const stated = (taken as { offsetMinutes?: unknown }).offsetMinutes;
  const offset = isOffset(stated)
    ? zeroIsZero(stated)
    : impliedOffset(clockMs, (taken as { utcMs?: unknown }).utcMs);
  const earliest = clockMs - (offset ?? TAKEN_AT_MAX_OFFSET_MINUTES) * 60_000;
  if (earliest > now + TAKEN_AT_CLOCK_SLACK_MS) return null;
  return offset === null ? { local } : { local, offsetMinutes: offset };
}

/** The lowest and highest altitudes believed, in meters (the cleaner's own bounds). */
const LOWEST_ALTITUDE = -1000;
const HIGHEST_ALTITUDE = 100_000;

/**
 * **A position fit to store, or `null`** — for a lane that turns position on (none does today): a
 * latitude within ±90 and a longitude within ±180, each finite, and an altitude kept only when it
 * is finite and within the cleaner's bounds.
 */
export function positionToStore(gps: GpsPosition | undefined): StoredPosition | null {
  if (gps === null || typeof gps !== 'object') return null;
  const { lat, lon, altitudeMeters } = gps as {
    lat?: unknown;
    lon?: unknown;
    altitudeMeters?: unknown;
  };
  if (typeof lat !== 'number' || !Number.isFinite(lat) || Math.abs(lat) > 90) return null;
  if (typeof lon !== 'number' || !Number.isFinite(lon) || Math.abs(lon) > 180) return null;
  const altitude =
    typeof altitudeMeters === 'number' &&
    Number.isFinite(altitudeMeters) &&
    altitudeMeters >= LOWEST_ALTITUDE &&
    altitudeMeters <= HIGHEST_ALTITUDE
      ? altitudeMeters
      : undefined;
  return altitude === undefined ? { lat, lon } : { lat, lon, altitudeMeters: altitude };
}

/** "+05:30", "-08:00", "+00:00": an offset as ISO 8601 writes it. */
function isoOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+';
  const m = Math.abs(minutes);
  return `${sign}${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * **A stored capture time as ISO 8601 text**, for a person's export: the camera's clock with its
 * offset when one is known (`2026-12-03T14:14:00-05:00`), else the clock alone, which ISO reads as a
 * local time of no stated zone (`2026-12-03T14:14:00`).
 */
export function takenAtIso(taken: StoredTakenAt): string {
  return taken.offsetMinutes === undefined
    ? taken.local
    : `${taken.local}${isoOffset(taken.offsetMinutes)}`;
}
