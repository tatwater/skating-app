/**
 * Pure, privacy-critical photo decisions shared by both apps (§5, D42). The heavy pipeline glue —
 * decode, EXIF read, downscale + strip, upload — is platform-specific (browser canvas/WASM on web,
 * `expo-image-picker`/`expo-image-manipulator` on native); this gate is the part that must never
 * silently regress, so it lives in `@skating/core` where it's unit-tested and reused by both.
 */

import type { LineString } from 'geojson';
import { haversineMeters, type LatLng } from './geometry';
import { PUT_IN_CLIP_M } from './track';

/**
 * D42 gate, client side: a photo's GPS `coord` is sent to the server **only** when the uploader
 * opted into `placeOnMap`. The server re-drops it regardless (defense in depth), but gating here
 * means a non-opted coord never leaves the device in the first place.
 */
export function photoUploadCoord(
  placeOnMap: boolean,
  coord: { lat: number; lng: number } | undefined,
): { lat: number; lng: number } | undefined {
  return placeOnMap ? coord : undefined;
}

/** What a stored photo says of its spot: where, and whether a person put it there. */
export interface PhotoSpot {
  coord?: LatLng;
  /** Absent: the app placed it, or its row can't say (one from before the mark, or an older app). */
  placedByHand?: boolean;
}

/**
 * What a report keeps its photos away from: places, or `track_gone` when its track went before anybody
 * took the spots near its ends off its photos, so where they were can't be told.
 */
export type HiddenPlaces = readonly LatLng[] | 'track_gone';

/**
 * The places a report that hides where its author got on keeps photos away from (D746): where it says
 * they got on (`launches`), and both ends of its track, where D58 trims the line for the same reason.
 */
export function hiddenLaunchPlaces(
  launches: readonly (LatLng | undefined)[],
  path: LineString | undefined,
): LatLng[] {
  const ends = [path?.coordinates[0], path?.coordinates.at(-1)];
  return [
    ...launches.filter((p) => p !== undefined),
    ...ends.flatMap((p) =>
      p?.[0] !== undefined && p[1] !== undefined ? [{ lat: p[1], lng: p[0] }] : [],
    ),
  ];
}

/**
 * Whether a photo's spot is kept from everyone but its author and staff (D746): the app placed it, and
 * it is within `PUT_IN_CLIP_M` of a place the report hides. One a person placed by hand stays, and one
 * that can't say who placed it counts as the app's. A distance that can't be told is too near, and with
 * the track gone none can.
 */
export function photoSpotWithheld(spot: PhotoSpot, hidden: HiddenPlaces): boolean {
  const { coord, placedByHand } = spot;
  if (coord === undefined || placedByHand === true) return false;
  if (hidden === 'track_gone') return true;
  return hidden.some((place) => !(haversineMeters(place, coord) > PUT_IN_CLIP_M));
}
