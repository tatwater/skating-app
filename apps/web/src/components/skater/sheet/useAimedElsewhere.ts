import { type MouseEvent, type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

/** As long as somebody takes to press again without looking again. */
const AGAIN_MS = 1000;
/** A row that came in this lately wasn't there to aim at. */
const JUST_IN_MS = 400;
/** As far as a finger strays between two presses in one place, px. */
const SAME_PLACE_PX = 32;

/**
 * For a box whose buttons answer in one press: a press that lands in it right after one in the same place on
 * something outside it was aimed at that, whatever has moved since, so it answers nothing. What this gives
 * back goes on the box: it takes no focus either, from a field that has just opened. The keyboard's are its own.
 *
 * With `rows`, whose answers are about somebody else's hazard, so does a press on a row that has only just come
 * in, under a finger already on its way to what was there.
 */
export function useAimedElsewhere(
  box: RefObject<HTMLElement | null>,
  { rows = false } = {},
): {
  onClickCapture: (e: MouseEvent) => void;
  onMouseDownCapture: (e: MouseEvent) => void;
} {
  const outside = useRef({ x: 0, y: 0, at: Number.NEGATIVE_INFINITY });
  useEffect(() => {
    const pressed = (e: globalThis.MouseEvent) => {
      if (e.detail === 0 || (e.target instanceof Node && box.current?.contains(e.target))) return;
      outside.current = { x: e.clientX, y: e.clientY, at: performance.now() };
    };
    document.addEventListener('click', pressed, true);
    return () => document.removeEventListener('click', pressed, true);
  }, [box]);
  const cameIn = useRef(new WeakMap<Element, number>());
  // Each time, so that a row's time is when it came in and not when it was first pressed.
  useLayoutEffect(() => {
    for (const row of box.current?.children ?? [])
      if (!cameIn.current.has(row)) cameIn.current.set(row, performance.now());
  });
  const justIn = (on: EventTarget) => {
    if (!rows) return false;
    const row = [...(box.current?.children ?? [])].find(
      (r) => on instanceof Node && r.contains(on),
    );
    return row !== undefined && performance.now() - (cameIn.current.get(row) ?? 0) < JUST_IN_MS;
  };
  const aimed = (e: MouseEvent) => {
    if (e.detail === 0) return;
    const { x, y, at } = outside.current;
    const again =
      performance.now() - at <= AGAIN_MS &&
      Math.hypot(e.clientX - x, e.clientY - y) <= SAME_PLACE_PX;
    if (!again && !justIn(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  return { onClickCapture: aimed, onMouseDownCapture: aimed };
}
