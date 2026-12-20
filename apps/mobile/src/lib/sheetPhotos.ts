/**
 * One chosen photo → a draft photo on a Report (A10-8): read on device, stripped and re-encoded, and
 * placed on the lake by core's rule (`placeOnReportLake`). Every phone door — the reel, the grid, the
 * system picker, a share — comes through here, so the rule is one rule. Untested native glue; the
 * rule is tested in core.
 *
 * The files stay in the processing cache, as the picker's always did: *Save draft* is what makes a
 * sheet durable, and it copies them out (`withPersistedPhotos`). Copying here too left files behind
 * wherever no draft followed — an edit saved or left, a sheet a share replaced (A10-8 self-review).
 */

import type { AssignCandidate, DraftPhoto, PassedTrackPoint } from '@skating/core';
import { placeOnReportLake } from '@skating/core';
import { randomUUID } from 'expo-crypto';
import { type PhotoAssetLike, processPhoto } from '../components/photoPipeline';
import { getImportedTrack, getTrack } from './draftStore';

/**
 * Read one photo and place it on its Report's lake by core's rule (`placeOnReportLake`): its own
 * location on the water, else where the track was at its capture instant — an exact time, or a
 * zone-less one read in the lake's own zone, never the phone's (D478) — else unplaced. `candidate`
 * is the Report's (`reportCandidate`), the track already clipped when the put-in is hidden.
 */
export async function toDraftPhoto(
  asset: PhotoAssetLike,
  candidate: AssignCandidate | undefined,
): Promise<DraftPhoto> {
  const processed = await processPhoto(asset);
  const { fullUri, thumbUri, coord, ...time } = processed;
  const read: DraftPhoto = {
    id: randomUUID(),
    fullUri,
    thumbUri,
    ...(coord !== undefined ? { coord } : {}),
    ...time,
    placeOnMap: false,
  };
  return placeOnReportLake(read, candidate);
}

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
      return recorded.points.map((p) => ({ lat: p.lat, lng: p.lng, timestamp: p.t }));
    }
  }
  if (activityId !== undefined) return getImportedTrack(activityId) ?? [];
  return [];
}
