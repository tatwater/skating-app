import { useCallback, useEffect, useRef } from 'react';

/**
 * What opens something when it's pressed: a card with all that's on it, and any link. Nothing that changes a
 * filter is among them: *Clear all filters* has to find the number already in, or it would come back after.
 */
const OPENS = '[data-slot="feed-card"], a[href]';

/** How a press ends: let go, dragged away, or taken over by a menu. */
const ENDS = ['mouseup', 'dragend', 'contextmenu'] as const;

/**
 * Holds something back while a press on a card is on its way. Pressing away from a field leaves it before the
 * click is heard, so what the field then says would redraw the card out from under the click. Handed back: a
 * function that runs what it's given once the click is over, or at once where no such press is under way.
 */
export function useOnceLetGo(): (then: () => void) => void {
  const pressing = useRef(false);
  const waiting = useRef<(() => void) | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = () => {
      pressing.current = false;
      const then = waiting.current;
      waiting.current = null;
      then?.();
    };
    const onDown = (event: MouseEvent) => {
      // A press whose end was never heard (a window over this one took it) is over by the next one.
      clearTimeout(timer);
      over();
      pressing.current =
        event.button === 0 && event.target instanceof Element && !!event.target.closest(OPENS);
    };
    // The click comes with the letting go, after this.
    const onEnd = () => {
      if (!pressing.current) return;
      clearTimeout(timer);
      timer = setTimeout(over);
    };
    window.addEventListener('mousedown', onDown, true);
    for (const end of ENDS) window.addEventListener(end, onEnd, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      for (const end of ENDS) window.removeEventListener(end, onEnd, true);
      clearTimeout(timer);
      // Off to another page with the press: the number was typed all the same.
      over();
    };
  }, []);
  return useCallback((then) => {
    if (pressing.current) waiting.current = then;
    else then();
  }, []);
}
