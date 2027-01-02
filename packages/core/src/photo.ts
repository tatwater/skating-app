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

/**
 * The location a photo's file gives, if it can be one: two numbers, on the globe, and not 0, 0, which is what
 * a camera writes when it had no fix.
 */
export function photoFix(lat: unknown, lng: unknown): LatLng | undefined {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  const fix = { lat: lat as number, lng: lng as number };
  if (Math.abs(fix.lat) > 90 || Math.abs(fix.lng) > 180) return undefined;
  return fix.lat === 0 && fix.lng === 0 ? undefined : fix;
}

/** What a stored photo says of its spot: where, and whether a person picked it on the map. */
export interface PhotoSpot {
  coord?: LatLng;
  /** Absent: nobody picked the spot, or its row can't say (one from before the mark, or an older app). */
  placedByHand?: boolean;
  /** It was near a place its report named while hiding where its author got on, and no longer names (D762). */
  keptBack?: boolean;
}

/**
 * What a report keeps its photos away from: places (none, for a report that hides nothing), or `unknown`
 * when where its author got on can't be told (they said no more than a lot, or what they named is gone), so
 * no photo can be said to be far enough from it.
 */
export type HiddenPlaces = readonly LatLng[] | 'unknown';

/**
 * The places a report that hides where its author got on keeps photos away from (D746): where it says
 * they got on or parked (`picked`), and both ends of its track, where D58 trims the line for the same reason.
 */
export function hiddenLaunchPlaces(
  picked: readonly (LatLng | undefined)[],
  path: LineString | undefined,
): LatLng[] {
  const ends = [path?.coordinates[0], path?.coordinates.at(-1)];
  return [
    ...picked.filter((p) => p !== undefined),
    ...ends.flatMap((p) =>
      p?.[0] !== undefined && p[1] !== undefined ? [{ lat: p[1], lng: p[0] }] : [],
    ),
  ];
}

/**
 * Whether a photo's spot is kept from everyone but its author and staff (D746): nobody picked it on the
 * map, and it is within `PUT_IN_CLIP_M` of a place the report hides, or was of one it has named before
 * (D762). One a person picked stays, and one that can't say counts as the app's. A distance that can't be
 * told is too near, and with the places `unknown` none can.
 */
export function photoSpotWithheld(spot: PhotoSpot, hidden: HiddenPlaces): boolean {
  const { coord, placedByHand, keptBack } = spot;
  if (coord === undefined || placedByHand === true || hidden.length === 0) return false;
  if (hidden === 'unknown' || keptBack === true) return true;
  return hidden.some((place) => !(haversineMeters(place, coord) > PUT_IN_CLIP_M));
}
