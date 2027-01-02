import { type RefObject, useEffect } from 'react';

/** A first move this long is a finger the page was late to hear: a browser's own slop is 10 to 15, px. */
const LATE_PX = 24;
/** How far along the move it stands for is, px: past the 6 by which the drawer tells down from across. */
const EARLY_PX = 12;

interface Down {
  id: number;
  x: number;
  y: number;
  at: number;
}

/** The move the page would have heard on the way: a plain event, since not every phone can make a `Touch`. */
function earlyMove(from: Down, move: TouchEvent, to: Touch, far: number): Event {
  const part = EARLY_PX / far;
  const touch = {
    identifier: to.identifier,
    target: to.target,
    clientX: from.x + (to.clientX - from.x) * part,
    clientY: from.y + (to.clientY - from.y) * part,
  };
  const early = new Event('touchmove', { bubbles: true, cancelable: move.cancelable });
  for (const [key, value] of Object.entries({
    touches: [touch],
    targetTouches: [touch],
    changedTouches: [touch],
    timeStamp: from.at + (move.timeStamp - from.at) * part,
  })) {
    Object.defineProperty(early, key, { value });
  }
  return early;
}

/**
 * **A flick counts however busy the page is.** A browser hands a busy page all of a finger's moves as one,
 * and Base UI's drawer measures a drag from the first move it hears, so that a sheet doesn't jump by the few
 * px a finger goes before it's a drag. A quick flick over a lake still being drawn was then a drag of no
 * length, and the sheet stayed where it was. So where the first move is already a long way from where the
 * finger came down, the drawer hears one a little way along first, and measures from that.
 */
export function useWholeFlick(viewport: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let down: Down | null = null;
    const onStart = (event: TouchEvent) => {
      const [touch] = event.touches;
      const alone = touch !== undefined && event.touches.length === 1;
      const inside = viewport.current?.contains(event.target as Node) === true;
      down =
        alone && inside
          ? { id: touch.identifier, x: touch.clientX, y: touch.clientY, at: event.timeStamp }
          : null;
    };
    const onMove = (event: TouchEvent) => {
      const from = down;
      // The first only. Before the early one goes out, which is heard here too.
      down = null;
      const [touch] = event.touches;
      if (from === null || touch === undefined || touch.identifier !== from.id) return;
      const far = Math.hypot(touch.clientX - from.x, touch.clientY - from.y);
      if (far > LATE_PX) event.target?.dispatchEvent(earlyMove(from, event, touch, far));
    };
    // On the window, before the drawer's own on the document. Neither holds a scroll up.
    const how = { capture: true, passive: true } as const;
    window.addEventListener('touchstart', onStart, how);
    window.addEventListener('touchmove', onMove, how);
    return () => {
      window.removeEventListener('touchstart', onStart, how);
      window.removeEventListener('touchmove', onMove, how);
    };
  }, [viewport]);
}
