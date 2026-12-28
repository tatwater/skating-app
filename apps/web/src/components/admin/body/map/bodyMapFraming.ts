import { type BBoxLike, fitCamera, type Padding, stillSurface } from '@/lib/mapSurface';

/**
 * **The console map frames its body only in a real box** (B01-3o, Greptile's P1 on #144). On a
 * narrow page the map's pane can be hidden while the map loads, or while it is re-created for
 * another body or a theme: its container measures zero, and a fit made then frames the body into
 * one pixel — the camera far out, the floor with it — and nothing ever framed it again.
 *
 * The rule, one function, called on load and on every resize of the live map:
 * - **Only a box with width and height is measured.** Called in a zero box, it does nothing: the
 *   fit stays owed.
 * - **The floor and the ceiling follow the box**, on every call in a real one: the floor is "one
 *   step and a half out from the body's framing at this size", so a pane that grew or shrank while
 *   hidden has the right floor when shown. MapLibre clamps the camera to a moved floor; nothing else
 *   moves it.
 * - **The camera is framed once per body** — the first time the body is drawn in a real box. Once
 *   framed, a hide and a show, a resize, a pan or a zoom never frame it again: the operator's camera
 *   is theirs. A new body (new bounds) is owed a frame afresh; a re-created map for the same body
 *   (a theme switch) keeps the view the shell restored.
 *
 * `framed` holds the bounds last framed; the caller keeps it across re-created maps.
 */

/** What framing needs of a map: its container's box, and the camera's writes. */
export interface FramableMap {
  getContainer(): Pick<HTMLElement, 'clientWidth' | 'clientHeight'>;
  setMinZoom(zoom: number): unknown;
  setMaxZoom(zoom: number): unknown;
  setMaxBounds(fence: [[number, number], [number, number]]): unknown;
  jumpTo(options: { center: [number, number]; zoom: number }): unknown;
}

/** A body's bounds as a key: another body is other bounds. */
export const boundsKeyOf = (b: BBoxLike): string =>
  `${b.minLng},${b.minLat},${b.maxLng},${b.maxLat}`;

/** A box `factor` of its own size larger on each side: how far the camera may wander. */
export function fenceOf(b: BBoxLike, factor = 1): [[number, number], [number, number]] {
  const dx = (b.maxLng - b.minLng) * factor;
  const dy = (b.maxLat - b.minLat) * factor;
  return [
    [b.minLng - dx, b.minLat - dy],
    [b.maxLng + dx, b.maxLat + dy],
  ];
}

/**
 * The camera's reach grown to a point outside its fence, or `reach` as it is when the point is
 * already inside (the same box, so nothing is framed again for it). `null` is the body's own.
 */
export function stretchedTo(
  bbox: BBoxLike,
  reach: BBoxLike | null,
  p: { lat: number; lng: number },
): BBoxLike | null {
  const from = reach ?? bbox;
  const [[west, south], [east, north]] = fenceOf(from);
  if (p.lng >= west && p.lng <= east && p.lat >= south && p.lat <= north) return reach;
  return {
    minLng: Math.min(from.minLng, p.lng),
    minLat: Math.min(from.minLat, p.lat),
    maxLng: Math.max(from.maxLng, p.lng),
    maxLat: Math.max(from.maxLat, p.lat),
  };
}

/** How far out past the framing zoom the operator may go, and how close in. */
export const ZOOM_OUT_ROOM = 1.5;
export const MAX_ZOOM = 17;

/**
 * The floor for a framing: a step and a half out from it — or, for a map whose reach is wider than
 * its frame (the Inbox's 2.4: framed tight on two points, free to pan the whole body), out far
 * enough to see that reach whole, if that is further.
 */
export function floorZoom(framingZoom: number, reachZoom: number | null = null): number {
  const floor = framingZoom - ZOOM_OUT_ROOM;
  return reachZoom === null ? floor : Math.min(floor, reachZoom);
}

/**
 * Frames `bbox` on `map` if its box is real (see above). Returns what it did: `'owed'` in a zero
 * box, `'framed'` the first time for these bounds, `'floor'` once framed already.
 */
export function frameInRealBox(
  map: FramableMap,
  bbox: BBoxLike,
  padding: Padding,
  framed: { current: string | null },
  /** A wider box the operator may see whole (the floor reaches it); the frame's own otherwise. */
  reach: BBoxLike | null = null,
  /**
   * The ceiling: {@link MAX_ZOOM} unless the caller says (a Corpus head map over the aerial goes
   * closer, so a five-acre pond fills its band). The framing is capped at it too.
   */
  maxZoom: number = MAX_ZOOM,
): 'owed' | 'framed' | 'floor' {
  const key = boundsKeyOf(bbox);
  const box = map.getContainer();
  if (!(box.clientWidth > 0 && box.clientHeight > 0)) {
    // A map for other bounds than the ones last framed now holds the camera (the shell re-creates
    // each map at the view the last one left, clamped to its own reach): coming back to those
    // bounds later is owed a frame afresh, not "framed already" on a camera that is the other's.
    if (framed.current !== key) framed.current = null;
    return 'owed';
  }
  const camera = fitCamera(bbox, box.clientWidth, box.clientHeight, padding);
  // The ceiling first, then a floor never above it: MapLibre throws on a floor over the ceiling,
  // and a pond small enough to frame past it would take the whole load down with it.
  map.setMaxZoom(maxZoom);
  const reachZoom =
    reach === null ? null : fitCamera(reach, box.clientWidth, box.clientHeight, padding).zoom;
  map.setMinZoom(Math.min(maxZoom, Math.max(0, floorZoom(camera.zoom, reachZoom))));
  // The fence holds the framing's whole view at this size: MapLibre zooms in until the view fits
  // inside its `maxBounds` (snapping the center to the fence's), so a pane taller than the body's
  // reach — the console's narrowest, 316 × 830 — took the camera two steps past the framing, the
  // body pushed off the map's right edge. A view that already fits leaves the fence the body's.
  const zoom = Math.min(maxZoom, camera.zoom);
  const view = stillSurface(box.clientWidth, box.clientHeight, { center: camera.center, zoom });
  const nw = view.unproject({ x: 0, y: 0 });
  const se = view.unproject({ x: box.clientWidth, y: box.clientHeight });
  const [[west, south], [east, north]] = fenceOf(reach ?? bbox);
  map.setMaxBounds([
    [Math.min(west, nw.lng), Math.min(south, se.lat)],
    [Math.max(east, se.lng), Math.max(north, nw.lat)],
  ]);
  if (framed.current === key) return 'floor';
  map.jumpTo({ center: [camera.center.lng, camera.center.lat], zoom });
  framed.current = key;
  return 'framed';
}
