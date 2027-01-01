/**
 * How old a camera's picture is, as a skater is told (D733). Somebody could drive to a lake because of
 * an old picture, so every doubt reads as older (D3).
 */

import {
  CAMERA_CLOCK_SLACK_MS,
  PICTURE_GONE_MS,
  PICTURE_LAST_MS,
  PICTURE_OLD_MS,
} from './settings';

export const PICTURE_AGES = ['fresh', 'last', 'old', 'gone'] as const;
export type PictureAge = (typeof PICTURE_AGES)[number];

/** Milliseconds since `at`, or `null` when it can't be told: missing, not finite, or ahead of `now`. */
export function agoMs(at: number | null | undefined, now: number): number | null {
  if (at === null || at === undefined || !Number.isFinite(at) || !Number.isFinite(now)) return null;
  const ago = now - at;
  return ago < -CAMERA_CLOCK_SLACK_MS ? null : Math.max(0, ago);
}

/** A picture's age by when it last changed. One whose age can't be told is `gone`. */
export function pictureAge(changedAt: number | null | undefined, now: number): PictureAge {
  const ago = agoMs(changedAt, now);
  if (ago === null || ago >= PICTURE_GONE_MS) return 'gone';
  if (ago >= PICTURE_OLD_MS) return 'old';
  if (ago >= PICTURE_LAST_MS) return 'last';
  return 'fresh';
}

/**
 * The clock a page ages a picture by: its own, and never earlier than the server's when it answered
 * with the time since added on. A phone set to yesterday would otherwise read yesterday's picture as
 * new, or stop an open page's from aging. `receivedAt` is the page's own clock when the answer came.
 */
export function cameraClock(now: number, servedAt: number, receivedAt: number): number {
  if (!Number.isFinite(servedAt)) return now;
  const since = Number.isFinite(receivedAt) ? Math.max(0, now - receivedAt) : 0;
  return Math.max(now, servedAt + since);
}

/**
 * **When a picture last changed, as far as we can show** — what the checker stores as `changedAt`.
 *
 * - The same picture keeps the time it had: fetching it again makes nothing newer.
 * - A changed one changed at some point after we last got one (`seenAt`: a look that
 *   failed doesn't count), so it gets *that* time, never now's: after
 *   two days of not looking, a new picture may be two days old.
 * - The first one we ever see proves nothing (one camera has shown the same picture since 2020), so
 *   it has no time, and isn't shown, until it changes.
 * - `takenAt` is a source's own time for the picture, given only for a source whose clock we trust
 *   (USGS; never the road feed's or a web server's). It stands in both of the last two cases.
 */
export function pictureChangedAt(seen: {
  previous?: { hash: string; seenAt: number; changedAt?: number };
  hash: string;
  takenAt?: number;
  now: number;
}): number | undefined {
  const { previous, hash, takenAt, now } = seen;
  if (previous !== undefined && previous.hash === hash) return previous.changedAt;
  if (agoMs(takenAt, now) !== null) return Math.min(takenAt as number, now);
  return previous === undefined ? undefined : Math.min(previous.seenAt, now);
}
