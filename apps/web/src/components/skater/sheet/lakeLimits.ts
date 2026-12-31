import type { LatLng } from '@skating/core';
import { type BBoxLike, fitCamera, type Padding, stillSurface } from '@/lib/mapSurface';
import type { LngLatBox } from './instrumentFeatures';

/**
 * How far a report's map lets go of its lake. One lake is what the map is about, so it can't be zoomed
 * out to a speck or dragged off the pane; both rules are measured on the pane, so they hold at any size.
 */

/** Zoomed all the way out, the lake still takes this much of the pane's width or height, whichever it fills more of. */
export const LEAST_OF_PANE = 1 / 3;

/** How far past the lake's edge the middle of the pane may go, as a share of the pane. */
export const PAST_THE_EDGE = 1 / 4;

type Pane = { width: number; height: number };

const NO_ROOM: Padding = { top: 0, right: 0, bottom: 0, left: 0 };

const bboxOf = ([[minLng, minLat], [maxLng, maxLat]]: LngLatBox): BBoxLike => ({
  minLng,
  minLat,
  maxLng,
  maxLat,
});

/** A box grown to hold every one of these. */
export function boxAround(box: LngLatBox, points: Iterable<LatLng>): LngLatBox {
  let [[w, s], [e, n]] = box;
  for (const { lat, lng } of points) {
    w = Math.min(w, lng);
    s = Math.min(s, lat);
    e = Math.max(e, lng);
    n = Math.max(n, lat);
  }
  return [
    [w, s],
    [e, n],
  ];
}

/**
 * The furthest out the map goes: the lake at {@link LEAST_OF_PANE}, or further where that's what it takes
 * to see everything the map draws (`reach`: a lot up the road, a track that left the lake).
 */
export function furthestOut(
  lake: LngLatBox,
  reach: LngLatBox,
  { width, height }: Pane,
  room: Padding,
): number {
  const least = fitCamera(bboxOf(lake), width, height, NO_ROOM).zoom + Math.log2(LEAST_OF_PANE);
  return Math.max(0, Math.min(least, fitCamera(bboxOf(reach), width, height, room).zoom));
}

/** How far one axis has to come back for the pane's middle to be within reach of `from`–`to`. */
function back(from: number, to: number, size: number): number {
  const middle = size / 2;
  const past = size * PAST_THE_EDGE;
  if (middle < from - past) return from - past - middle;
  return Math.min(0, to + past - middle);
}

/**
 * The nearest center to the one asked for that keeps `reach` on the pane: along each axis a quarter of the
 * pane shows it, or all of it where it's smaller than that. Of its box, not its outline: zoomed well in,
 * the corner of a bent lake's box is land.
 */
export function heldOver<Center extends { lng: number; lat: number }>(
  reach: LngLatBox,
  { width, height }: Pane,
  center: Center,
  zoom: number,
): Center | { lng: number; lat: number } {
  if (!(width > 0 && height > 0)) return center;
  const [[w, s], [e, n]] = reach;
  const pane = stillSurface(width, height, { center, zoom });
  const [from, to] = [pane.project([w, n]), pane.project([e, s])];
  const x = back(from.x, to.x, width);
  const y = back(from.y, to.y, height);
  return x === 0 && y === 0 ? center : pane.unproject({ x: width / 2 + x, y: height / 2 + y });
}
