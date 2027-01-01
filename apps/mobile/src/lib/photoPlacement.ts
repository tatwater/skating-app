/**
 * The author's own calls on a photo's place on the lake, from the sheet's chips and its lake map
 * (A10-8, D478). Each stamps the call on the photo, as the web's sheet does (`placePhotoByHand`,
 * `unplacePhotoByHand` in core), so nothing automatic reads a hand placement as the track's or the
 * file's, and nothing automatic puts back a photo the author took off.
 */

import { type DraftPhoto, type LatLng, placedByHandAt, takenOffTheMap } from '@skating/core';

/**
 * Place a photo by hand: at `coord` (a tap on the lake), or where it already is (the chip). Only the tap
 * is a spot the author picked, which a hidden launch never takes from other readers (D746).
 */
export function placedByHand(
  photos: readonly DraftPhoto[],
  photoId: string,
  coord?: LatLng,
): DraftPhoto[] {
  return photos.map((p) => (p.id === photoId ? placedByHandAt(p, coord) : p));
}

/**
 * Take a photo off the map: kept on the Report, its coordinate no longer sent — and a coordinate
 * the track gave dropped, so *Place* opens the lake map and a hand placement is always the author's
 * own tap (core's `takenOffTheMap`, as the web's).
 */
export function takenOffMap(photos: readonly DraftPhoto[], photoId: string): DraftPhoto[] {
  return photos.map((p) => (p.id === photoId ? takenOffTheMap(p) : p));
}
