import { type RefObject, useEffect } from 'react';

/** What a press or a typed letter is on. */
const CONTROL = 'button, input, textarea, select, a, [role="slider"]';
/** The way out of the question that's open, which a press on the map beside it leaves for next. */
const OPEN_QUESTION = '[data-attr="sheet-question-done"]';
/** As long as an answer takes to unfold, and then some. */
const HOLD_MS = 400;

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at: HTMLElement | null = el; at !== null; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === 'auto' || overflowY === 'scroll') && at.scrollHeight > at.clientHeight)
      return at;
  }
  return null;
}

/**
 * Keeps what they're pressing or typing in where it is on the screen, when an answer changes what's
 * above it: a line that's gone, a box that has closed, a row of times that has become one. Without it a
 * second press in the same place lands on whatever moved up into it, and answers something else. The
 * column scrolls by as much as they'd have been moved. An answer given on the map beside it moves the
 * column too, so the open question's *Done* is held then. Anything else that scrolls it in the meantime (a
 * finger, a box brought into view) has it instead.
 */
export function useHoldStill(within: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = within.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    let held: { control: Element; top: number; until: number } | null = null;
    let ours = false;
    const hold = (e: Event) => {
      const control = e.target instanceof Element ? e.target.closest(CONTROL) : null;
      held = control && {
        control,
        top: control.getBoundingClientRect().top,
        until: performance.now() + HOLD_MS,
      };
    };
    const answeredBeside = (e: Event) => {
      if (e.target instanceof Node && el.contains(e.target)) return;
      const control = el.querySelector(OPEN_QUESTION);
      if (control !== null)
        held = {
          control,
          top: control.getBoundingClientRect().top,
          until: performance.now() + HOLD_MS,
        };
    };
    const scrolled = () => {
      if (!ours) held = null;
      ours = false;
    };
    // Told once the change is laid out and before it's painted, so nobody sees it move and come back.
    const settling = new ResizeObserver(() => {
      if (held === null || performance.now() > held.until || !held.control.isConnected) return;
      const scroller = scrollerOf(el);
      if (scroller === null) return;
      const was = scroller.scrollTop;
      scroller.scrollTop += held.control.getBoundingClientRect().top - held.top;
      if (scroller.scrollTop !== was) ours = true;
    });
    settling.observe(el);
    // Before the press does anything: what it does is React's, and that listens further out.
    el.addEventListener('click', hold, true);
    el.addEventListener('input', hold, true);
    document.addEventListener('click', answeredBeside, true);
    document.addEventListener('scroll', scrolled, true);
    return () => {
      settling.disconnect();
      el.removeEventListener('click', hold, true);
      el.removeEventListener('input', hold, true);
      document.removeEventListener('click', answeredBeside, true);
      document.removeEventListener('scroll', scrolled, true);
    };
  }, [within]);
}
