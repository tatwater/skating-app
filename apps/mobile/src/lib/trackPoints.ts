/**
 * A Report's timed track and lake as this phone holds them, for placing photos (D478) — read the
 * same way when a photo is added, when the sheet re-places its photos, and when the queue sends.
 *
 * A local recording's points are read through `processTrack`, the cleaning its upload goes through,
 * so the hidden put-in's trim on them (`clipTrackEnds`) cuts at the same fixes as the map's trim of
 * the path the server stores. An imported GPX's points were already cleaned at the import.
 */

import {
  type PassedTrackPoint,
  type PlacementIds,
  type PlacementKnown,
  processTrack,
  type ReportDraft,
  reportDraftPlacementIds,
} from '@skating/core';
import { cachedBodyPolygon, cachedBodyTimeZone } from './bodyCache';
import { getImportedTrack, getTrack } from './draftStore';

/**
 * A Report's track as placement reads it: its local recording's points, else an imported GPX's held
 * on the phone (`saveImportedTrack`) — none for a track only the server has, which keeps no time on
 * any point between its ends.
 */
export function trackPointsFor(
  trackDraftId: string | undefined,
  activityId: string | undefined,
): PassedTrackPoint[] {
  if (trackDraftId !== undefined) {
    const recorded = getTrack(trackDraftId);
    if (recorded) {
      return processTrack(recorded.points).points.map((p) => ({
        lat: p.lat,
        lng: p.lng,
        timestamp: p.t,
      }));
    }
  }
  if (activityId !== undefined) return getImportedTrack(activityId) ?? [];
  return [];
}

/**
 * What the phone holds of a Report's lake and track right now: the cached outline, the track's
 * points, the cached zone. The queue asks this as each photo uploads (`placementKnown`), so a
 * track placement on a hidden put-in goes with its coordinate only when it can be judged again.
 */
export function phonePlacementKnown(ids: PlacementIds): PlacementKnown {
  const lake = ids.waterBodyId;
  const polygon = lake !== undefined ? cachedBodyPolygon(lake) : null;
  const timeZone = lake !== undefined ? cachedBodyTimeZone(lake) : null;
  const points = trackPointsFor(ids.trackDraftId, ids.activityId);
  return {
    ...(polygon ? { polygon } : {}),
    ...(points.length > 0 ? { track: points } : {}),
    ...(timeZone ? { timeZone } : {}),
  };
}

/** The same for a queued Report — the queue's `placementKnown` effect. */
export function queuedPlacementKnown(r: ReportDraft): PlacementKnown {
  return phonePlacementKnown(reportDraftPlacementIds(r));
}
