/**
 * The photo viewer's arithmetic (`photo-viewer`): where a zoomed photo may sit, and what a drag that
 * just ended meant. Everything is measured from the stage's center, in CSS pixels.
 */

export interface PhotoView {
  /** 1 is the whole photo, fitted. */
  scale: number;
  x: number;
  y: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  width: number;
  height: number;
}

export const WHOLE: PhotoView = { scale: 1, x: 0, y: 0 };

/** A 2,048 px photo on a phone is past its own pixels by here. */
export const MAX_ZOOM = 4;
/** What a double tap goes to. */
export const TAP_ZOOM = 2.5;

/** A photo's size when all of it fits the stage. Before its size is known, the stage's own. */
export function fitted(photo: Box, stage: Box): Box {
  if (!(photo.width > 0) || !(photo.height > 0)) return { ...stage };
  const by = Math.min(stage.width / photo.width, stage.height / photo.height);
  return { width: photo.width * by, height: photo.height * by };
}

const clamp = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);

/** The view kept in bounds: an edge of the photo never comes in past the stage's own. */
export function inBounds(view: PhotoView, photo: Box, stage: Box): PhotoView {
  const scale = clamp(view.scale, 1, MAX_ZOOM);
  const roomX = Math.max(0, (photo.width * scale - stage.width) / 2);
  const roomY = Math.max(0, (photo.height * scale - stage.height) / 2);
  // `+ 0` so a photo with no room rests at 0, never -0.
  return { scale, x: clamp(view.x, -roomX, roomX) + 0, y: clamp(view.y, -roomY, roomY) + 0 };
}

/** Zoom to `scale`, moving what was under `from` to `to` (the same point, unless the fingers moved). */
export function zoomAbout(
  view: PhotoView,
  scale: number,
  from: Point,
  to: Point = from,
): PhotoView {
  const next = clamp(scale, 1, MAX_ZOOM);
  const by = next / view.scale;
  return { scale: next, x: to.x - (from.x - view.x) * by, y: to.y - (from.y - view.y) * by };
}

/** Farther than this is a drag, not a tap that wandered. */
export const SLOP = 8;

/** Which way a drag at rest zoom goes, once it has gone far enough to tell. */
export function dragAxis(dx: number, dy: number): 'across' | 'down' | null {
  if (Math.hypot(dx, dy) < SLOP) return null;
  return Math.abs(dx) > Math.abs(dy) ? 'across' : 'down';
}

/** Faster than this, px a ms, is a flick: it counts however short it was. */
const FLICK = 0.4;
const PART = 0.25;
const PULL = 110;

/** A swipe across that just ended: the step it asks for. */
export function swipeStep(dx: number, ms: number, width: number): -1 | 0 | 1 {
  const far = Math.abs(dx) > width * PART;
  const fast = Math.abs(dx) > SLOP && Math.abs(dx) / Math.max(1, ms) > FLICK;
  if (!far && !fast) return 0;
  return dx < 0 ? 1 : -1;
}

/** A swipe down that just ended: whether it puts the viewer away. */
export function swipeCloses(dy: number, ms: number): boolean {
  return dy > PULL || (dy > 3 * SLOP && dy / Math.max(1, ms) > FLICK);
}
