import { useLayoutEffect, useState } from 'react';
import { create } from 'zustand';

import { MARK_FACE } from './showOnMap';

/**
 * How much of the map's foot a phone's sheet covers, in px (row 9). Below `md` the map fills the
 * page area and a view's drawer, or the strip of a request, lies over the bottom of it. The map itself can't
 * see that, so whatever covers it says so here, and the map keeps its lake, its key, its plates and
 * its credits in the part that shows (`MapFrame`, `fitPaddingFor`).
 *
 * `0` at `md` and up, where the view has its own column and nothing lies over the map.
 */
interface MapCoverState {
  /** Each coverer's own height: one sheet can arrive before the last has left. */
  covers: ReadonlyMap<object, number>;
  bottom: number;
  set: (owner: object, px: number | null) => void;
}

export const useMapCover = create<MapCoverState>()((set, get) => ({
  covers: new Map(),
  bottom: 0,
  set: (owner, px) => {
    const covers = new Map(get().covers);
    if (px === null) covers.delete(owner);
    else covers.set(owner, px);
    set({ covers, bottom: Math.max(0, ...covers.values()) });
  },
}));

/**
 * Says this view covers `px` of the map's foot, for as long as it's mounted. In a layout effect, so
 * a lake opened in the same breath is framed over the drawer it arrives with.
 */
export function useCoverMapFoot(px: number): void {
  useLayoutEffect(() => {
    const owner = {};
    useMapCover.getState().set(owner, px);
    return () => useMapCover.getState().set(owner, null);
  }, [px]);
}

/** Room around a framed lake, px: clear of the dock on the right and the legend on the left. */
export const FIT_PADDING = { top: 72, bottom: 72, left: 72, right: 88 };

/**
 * The same over a covered foot. A phone's map is what the drawer leaves, so the margins are the
 * least that keep the shore off the edges, off the dock's column on the right, and above the key
 * and the credits that ride on the drawer's top edge: a hazard's whole mark too, on the very shore.
 */
const COVERED_PADDING = { top: 16, left: 24 };
/** The dock's column beside it, its margin and a button, and the key's row under it, `rem`. */
const DOCK_REM = 3.75;
const FOOT_REM = 2;
/** Room for a mark on the shore, px: its face, and a little. */
const MARK_ROOM = MARK_FACE + 2;

/** Both are drawn in `rem`, so a reader's larger text makes them larger. */
const rem = () => Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

/** What the key and the credits take above a covered foot, px. */
export const coveredFoot = (): number => FOOT_REM * rem();

export function fitPaddingFor(cover: number): typeof FIT_PADDING {
  if (cover === 0) return FIT_PADDING;
  const bottom = cover + coveredFoot() + MARK_ROOM;
  return { ...COVERED_PADDING, right: DOCK_REM * rem() + MARK_ROOM, bottom };
}

/** The middle of the part a fit frames over a covered foot, from the map's own middle, px. */
export function middleOver(cover: number): [x: number, y: number] | undefined {
  if (cover === 0) return undefined;
  const { top, right, bottom, left } = fitPaddingFor(cover);
  return [(left - right) / 2, (top - bottom) / 2];
}

/** The same, by the element that does the covering: its own height, as it's drawn. */
export function useCoversMapFoot(): (el: HTMLElement | null) => void {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (el === null) return;
    const measure = () => setHeight(el.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  useCoverMapFoot(height);
  return setEl;
}
