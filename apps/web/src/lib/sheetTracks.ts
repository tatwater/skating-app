import type { PassedTrackPoint, TrackPoint } from '@skating/core';
import { useSyncExternalStore } from 'react';

/**
 * The tracks this tab holds with a time on every fix (D478), keyed by the activity a Report links.
 *
 * The server keeps a track as a line with its start and end, and no time on any point between, so
 * a track read back from it can't say where the skater was at a given minute. A GPX file imported
 * here was parsed in this tab with a time on every point; those points are kept here, never sent,
 * and the sheet places photos along them (`placeAlongTracks`). A module store, like
 * `bodyOutlines`, because a track outlives any one tab of the sheet; it is not stored, so a reload
 * keeps what was already placed and places nothing new along that track.
 */
const tracks: Record<string, readonly PassedTrackPoint[]> = {};
const listeners = new Set<() => void>();
let snapshot: Readonly<Record<string, readonly PassedTrackPoint[]>> = { ...tracks };

/**
 * Hold an imported track's timed points under the activity the import made. Fewer than two is no
 * track to place along (a file whose times name no zone gives none, `planGpxImport`): nothing is
 * held, and whatever was held for that activity goes.
 */
export function recordSheetTrack(activityId: string, points: readonly TrackPoint[]): void {
  if (points.length < 2) delete tracks[activityId];
  else tracks[activityId] = points.map((p) => ({ lat: p.lat, lng: p.lng, timestamp: p.t }));
  snapshot = { ...tracks };
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
const get = () => snapshot;

/** Every held track, by activity — for a read inside an update, outside React. */
export function sheetTracks(): Readonly<Record<string, readonly PassedTrackPoint[]>> {
  return snapshot;
}

/** Every held track, by activity. */
export function useSheetTracks(): Readonly<Record<string, readonly PassedTrackPoint[]>> {
  return useSyncExternalStore(subscribe, get, get);
}

/** Test seam. */
export function resetSheetTracksForTests(): void {
  for (const k of Object.keys(tracks)) delete tracks[k];
  snapshot = { ...tracks };
}
