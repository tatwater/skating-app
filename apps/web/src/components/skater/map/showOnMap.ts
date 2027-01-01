import { type Rect, rectsOverlap } from '@/lib/lakeLabelLayout';

/**
 * **Bringing a mark into plain view.** The map goes to a mark, never the mark to the view: where the focus
 * lands on one that's off the edge or under something, or a hazard's page opens on one, the map slides just
 * far enough to show it, at the zoom it has. One that can be seen already moves nothing.
 */

interface Point {
  x: number;
  y: number;
}

/** What's drawn of a mark, px from its point: its square and the halo round it. */
export const MARK_FACE = 10;
/** The least it's left from the map's edge, and from anything over the map, px: clear of its own brackets. */
const EDGE = 40;
const CLEAR = 28;

const around = ({ x, y }: Point, by: number): Rect => ({
  left: x - by,
  top: y - by,
  right: x + by,
  bottom: y + by,
});

/** Whether all of a mark's face is on the map, with none of `covers` over it. */
export function inPlainView(
  at: Point,
  size: { width: number; height: number },
  covers: readonly Rect[],
): boolean {
  const face = around(at, MARK_FACE);
  return (
    face.left >= 0 &&
    face.top >= 0 &&
    face.right <= size.width &&
    face.bottom <= size.height &&
    !covers.some((cover) => rectsOverlap(face, cover))
  );
}

/**
 * How far to pan the map (`panBy`) for the mark at `at` to be in plain view, or `null` where it is already. To
 * the nearest place with room round it; to the middle of the map where nothing leaves that much.
 */
export function panToShow(
  at: Point,
  size: { width: number; height: number },
  covers: readonly Rect[],
): [x: number, y: number] | null {
  if (inPlainView(at, size, covers)) return null;
  const within = (v: number, length: number) => Math.min(Math.max(v, EDGE), length - EDGE);
  // The nearest free place is straight across, or beside a side of something in the way.
  const xs = [at.x, ...covers.flatMap((c) => [c.left - CLEAR, c.right + CLEAR])];
  const ys = [at.y, ...covers.flatMap((c) => [c.top - CLEAR, c.bottom + CLEAR])];
  let best: Point | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (const x of xs.map((v) => within(v, size.width)))
    for (const y of ys.map((v) => within(v, size.height))) {
      const far = Math.hypot(x - at.x, y - at.y);
      // A hair less than the room asked for, or the place right beside a cover would be too near it.
      const room = around({ x, y }, CLEAR - 0.5);
      if (far >= least || covers.some((cover) => rectsOverlap(room, cover))) continue;
      best = { x, y };
      least = far;
    }
  const to = best ?? { x: size.width / 2, y: size.height / 2 };
  return [at.x - to.x, at.y - to.y];
}

interface SlidingMap {
  getContainer(): { clientWidth: number; clientHeight: number };
  on(event: string, handler: () => void): unknown;
  off(event: string, handler: () => void): unknown;
  /** Absent on a map that can't move. Slides, or is there at once for anyone who asks for less motion. */
  panBy?(by: [number, number]): unknown;
  isMoving?(): boolean;
}

/** Pans the map to the mark at `at`, if it isn't in plain view. */
export function showOnMap(map: SlidingMap, at: Point | undefined, covers: readonly Rect[]): void {
  if (at === undefined) return;
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const by = panToShow(at, { width, height }, covers);
  if (by !== null) map.panBy?.(by);
}

/** Runs `then` once the map has stopped: on its way somewhere, it may be bringing the mark along. Returns how to call it off. */
export function onceStill(map: SlidingMap, then: () => void): () => void {
  if (map.isMoving?.() !== true) {
    then();
    return () => {};
  }
  const stopped = () => {
    map.off('moveend', stopped);
    then();
  };
  map.on('moveend', stopped);
  return () => map.off('moveend', stopped);
}
