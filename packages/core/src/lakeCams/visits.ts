/**
 * What the checker owes the people it asks: an owner's server hears from us once an interval, and
 * what YouTube tells us is gone within its 30 days.
 */

import {
  DEFAULT_CHECK_EVERY_MS,
  MAX_CHECK_EVERY_MS,
  MIN_CHECK_EVERY_MS,
  TINY_PICTURE_BYTES,
  YOUTUBE_KEEP_MS,
} from './settings';

/** How often a camera may be visited: staff's number for it, held to the bounds. */
export function checkEveryMs(chosen: number | undefined): number {
  if (chosen === undefined || !Number.isFinite(chosen)) return DEFAULT_CHECK_EVERY_MS;
  return Math.min(MAX_CHECK_EVERY_MS, Math.max(MIN_CHECK_EVERY_MS, chosen));
}

/** When a camera may next be visited, or `null` for now. One visit an interval, whoever asks. */
export function nextVisitAt(
  visitedAt: number | undefined,
  chosenEveryMs: number | undefined,
  now: number,
): number | null {
  if (visitedAt === undefined) return null;
  const next = visitedAt + checkEveryMs(chosenEveryMs);
  return now < next ? next : null;
}

/** Whether something YouTube told us must be asked for again or erased. An unsure time is overdue. */
export function youTubeDataIsDue(fetchedAt: number, now: number): boolean {
  const held = now - fetchedAt;
  return !(held >= 0 && held < YOUTUBE_KEEP_MS);
}

/** Whether a picture's file is too small to show anything: blank, black or empty. Never decoded. */
export const looksBlank = (bytes: number): boolean => !(bytes >= TINY_PICTURE_BYTES);
