/**
 * *Photos from your skate* (A10 §3.5 / §8.1): which of the phone's photos fall in the activity
 * window — pure. Where a photo sits along the track is `placeOnLake` (`photoAssignment.ts`, D478).
 *
 * The media-library query is the platform's; this decides the window it asks for and filters what
 * comes back. The result is a local preview *before* anything uploads; the skater picks the subset,
 * the rest are simply not uploaded, and nothing is ever deleted from the camera roll.
 */

import type { LatLng } from './geometry';
import { zonedInstantOnDayOf } from './zonedTime';

/** The default pad either side of the activity — a photo of the launch, a photo of the car. */
export const PHOTO_WINDOW_PAD_MS = 30 * 60_000;

export interface ActivityWindow {
  startMs: number;
  endMs: number;
}

/** A photo as the library describes it before upload: its time, and its EXIF coordinate if any. */
export interface LibraryPhoto {
  id: string;
  takenAtMs?: number;
  coord?: LatLng;
}

/** The activity window padded on both sides — what the library is asked for. */
export function photoWindow(activity: ActivityWindow, padMs = PHOTO_WINDOW_PAD_MS): ActivityWindow {
  return { startMs: activity.startMs - padMs, endMs: activity.endMs + padMs };
}

/** The wider option: the whole local day of the activity's end, in the body's zone. */
export function sameDayWindow(activity: ActivityWindow, timeZone: string): ActivityWindow {
  return {
    startMs: zonedInstantOnDayOf(activity.endMs, 0, timeZone),
    endMs: zonedInstantOnDayOf(activity.endMs, 24 * 60, timeZone),
  };
}

/** The photos whose taken time falls in the window, oldest first. Undated photos never match. */
export function photosInWindow<T extends LibraryPhoto>(
  photos: readonly T[],
  window: ActivityWindow,
): T[] {
  return photos
    .filter(
      (p) =>
        p.takenAtMs !== undefined && p.takenAtMs >= window.startMs && p.takenAtMs <= window.endMs,
    )
    .sort((a, b) => (a.takenAtMs as number) - (b.takenAtMs as number));
}
