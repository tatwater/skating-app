import { type MouseEvent, type RefObject, useEffect, useRef } from 'react';

/** As long as somebody takes to press again without looking again. */
const AGAIN_MS = 1000;
/** As far as a finger strays between two presses in one place, px. */
const SAME_PLACE_PX = 32;

/**
 * For a box whose buttons answer in one press: a press that lands in it right after one in the same place on
 * something outside it was aimed at that, whatever has moved since, so it answers nothing. What this gives
 * back goes on the box: it takes no focus either, from a field that has just opened. The keyboard's are its own.
 */
export function useAimedElsewhere(box: RefObject<HTMLElement | null>): {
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
  const aimed = (e: MouseEvent) => {
    const { x, y, at } = outside.current;
    if (
      e.detail === 0 ||
      performance.now() - at > AGAIN_MS ||
      Math.hypot(e.clientX - x, e.clientY - y) > SAME_PLACE_PX
    )
      return;
    e.preventDefault();
    e.stopPropagation();
  };
  return { onClickCapture: aimed, onMouseDownCapture: aimed };
}
