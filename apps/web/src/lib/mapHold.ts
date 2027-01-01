import { type KeyboardEvent, type PointerEvent, useRef } from 'react';

import type { Point } from './mapSurface';

/**
 * Taking hold of something on a map: a handle that's dragged, or nudged with the arrow keys, in the map's
 * own px. Shared by the console's camera queue and a skater suggesting a camera.
 */
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** One handle's pointer and arrow keys. `grab` is how far off its middle it was taken hold of. */
export function useHold(
  onDrag: (to: Point) => void,
  onNudge: (dx: number, dy: number, far: boolean) => void,
) {
  const grab = useRef<{ id: number; dx: number; dy: number } | null>(null);
  return (at: Point) => ({
    x: at.x,
    y: at.y,
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0 || !e.isPrimary) return;
      grab.current = { id: e.pointerId, dx: e.clientX - at.x, dy: e.clientY - at.y };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      const held = grab.current;
      if (held?.id !== e.pointerId) return;
      onDrag({ x: e.clientX - held.dx, y: e.clientY - held.dy });
    },
    onPointerUp: () => {
      grab.current = null;
    },
    onPointerCancel: () => {
      grab.current = null;
    },
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      const way = ARROWS[e.key];
      if (way === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      onNudge(way[0], way[1], e.shiftKey);
    },
  });
}

/** The point `px` away in a direction, in degrees from north. */
export const along = (from: Point, deg: number, px: number): Point => ({
  x: from.x + px * Math.sin((deg * Math.PI) / 180),
  y: from.y - px * Math.cos((deg * Math.PI) / 180),
});

/** Which way a point on screen lies from another, in degrees from north. The map is always north up. */
export const bearingOnScreen = (from: Point, to: Point): number =>
  (Math.atan2(to.x - from.x, from.y - to.y) * 180) / Math.PI;

/** A direction in whole degrees, 0 to 359. */
export const wholeBearing = (deg: number): number => ((Math.round(deg) % 360) + 360) % 360;
