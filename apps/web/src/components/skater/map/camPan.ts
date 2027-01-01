/**
 * **How far the map slides for the camera that's open.** It never changes its zoom for one: it moves just
 * far enough for the camera's mark, and all of the way it looks, to be clear of what lies over the map, and
 * not at all where they are already. Pure, in screen px; the canvas says what's where (`SkaterMapCanvas`).
 */

import type { Rect } from '@/lib/lakeLabelLayout';

/** The open camera as it's drawn. */
export interface CamOnScreen {
  /** Its mark, brackets and all. */
  mark: Rect;
  /** Its mark and its whole wedge. */
  view: Rect;
}

/** The part of the map it may be in. */
export interface CamRoom {
  /** The map, less the margin at its edges and the column its buttons are in. */
  free: Rect;
  /** What the camera is shown in: a card at the map's lower left, or a phone's sheet across its foot. */
  card: Rect | null;
  /** The least to leave beside the card where there isn't room for {@link BESIDE_CARD}. */
  least: number;
}

/** Between the card and the camera on the map, px. */
export const BESIDE_CARD = 100;

const wide = (r: Rect) => r.right - r.left;
const high = (r: Rect) => r.bottom - r.top;

/** The gap a side of the card gets: all of it, or what's left once the camera has its room. */
const gap = (room: number, needs: number, least: number) =>
  Math.min(BESIDE_CARD, Math.max(least, room - needs));

/** The clear strips of the map, to the right of the card and above it. */
function strips({ view }: CamOnScreen, { free, card, least }: CamRoom): Rect[] {
  if (card === null) return [free];
  const right = Math.max(free.left, card.right + gap(free.right - card.right, wide(view), least));
  const above = Math.min(free.bottom, card.top - gap(card.top - free.top, high(view), least));
  return [
    { ...free, left: right },
    { ...free, bottom: above },
  ];
}

/**
 * How far along one axis brings `view` inside `room`, by the shortest way. Where it's too long for that, it
 * fills the room, with the mark in it.
 */
function slide(mark: [number, number], view: [number, number], room: [number, number]): number {
  const bounds = [room[0] - view[0], room[1] - view[1]] as const;
  const least = Math.max(Math.min(...bounds), room[0] - mark[0]);
  const most = Math.min(Math.max(...bounds), room[1] - mark[1]);
  // `+ 0`: never a negative zero.
  return Math.min(Math.max(0, least), most) + 0;
}

/**
 * How far to slide what's drawn, `[right, down]` px, or `null` where nothing needs to move or nowhere clear
 * has room for the mark. Of the two sides of the card, the one that shows more of the wedge, and then the
 * nearer.
 */
export function camPan(cam: CamOnScreen, room: CamRoom): [x: number, y: number] | null {
  const { mark, view } = cam;
  const ways = strips(cam, room)
    .filter((to) => wide(to) >= wide(mark) && high(to) >= high(mark))
    .map((to) => {
      const x = slide([mark.left, mark.right], [view.left, view.right], [to.left, to.right]);
      const y = slide([mark.top, mark.bottom], [view.top, view.bottom], [to.top, to.bottom]);
      const cut = Math.max(0, wide(view) - wide(to)) + Math.max(0, high(view) - high(to));
      return { x, y, cut, far: Math.hypot(x, y) };
    })
    .sort((a, b) => a.cut - b.cut || a.far - b.far);
  const [best] = ways;
  return best === undefined || best.far === 0 ? null : [best.x, best.y];
}
