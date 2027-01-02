/**
 * The author's own calls on a photo's place on the lake, from the sheet's chips and its lake map
 * (A10-8, D478). Both go through core's rule, as the web's sheet does (`placePhotoOnLake`,
 * `unplacePhotoByHand`), so nobody picks a spot for a photo that says where it was taken (D746), and nothing
 * automatic puts back a photo the author took off.
 */

import { type DraftPhoto, type LatLng, putOnTheMap, takenOffTheMap } from '@skating/core';

type Outline = Parameters<typeof putOnTheMap>[1];

/**
 * Put a photo on the map: at the one spot it has, when it says where it was taken, or at `coord`, a tap on
 * the lake, when it doesn't. `waterBodyId` is that lake, which a press by its shore holds for.
 */
export function putOnMap(
  photos: readonly DraftPhoto[],
  photoId: string,
  outline: Outline,
  coord?: LatLng,
  waterBodyId?: string,
): DraftPhoto[] {
  return photos.map((p) => (p.id === photoId ? putOnTheMap(p, outline, coord, waterBodyId) : p));
}

/**
 * Take a photo off the map: kept on the Report, its coordinate no longer sent — and a coordinate
 * the track gave dropped, so *Place* opens the lake map and a hand placement is always the author's
 * own tap (core's `takenOffTheMap`, as the web's).
 */
export function takenOffMap(photos: readonly DraftPhoto[], photoId: string): DraftPhoto[] {
  return photos.map((p) => (p.id === photoId ? takenOffTheMap(p) : p));
}
