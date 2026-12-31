import { type RefObject, useEffect } from 'react';

/** What a press or a typed letter is on. */
const CONTROL = 'button, input, textarea, select, a, [role="slider"]';
/** The way out of the question that's open, which a press on the map beside it leaves for next. */
const OPEN_QUESTION = '[data-attr="sheet-question-done"]';
/** On a control that opens something above it: the nearest box around it with `HOLD_BOX` stays put, not it. */
const HOLDS_BOX = 'data-holds-box';
export const HOLD_BOX = 'data-hold-box';

/** What scrolls this: what does now, or what would once there's more in it. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  let first: HTMLElement | null = null;
  for (let at: HTMLElement | null = el; at !== null; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY !== 'auto' && overflowY !== 'scroll') continue;
    if (at.scrollHeight > at.clientHeight) return at;
    first ??= at;
  }
  return first;
}

const topOf = (at: Element) => at.getBoundingClientRect().top;
const lowest = (scroller: HTMLElement) => scroller.scrollHeight - scroller.clientHeight;

/**
 * Keeps what they're pressing or typing in where it is on the screen, when an answer changes what's
 * above it: a line that's gone, a box that has closed, a list with more in it. Without it a second press in
 * the same place lands on whatever moved into it, and answers something else. The column scrolls by as
 * much as they'd have been moved. An answer given on the map beside it moves the column too, so the open
 * question's *Done* is held then.
 *
 * It's held until they press something else or the column is scrolled by anything but this (a finger, a box
 * brought into view), however long the change takes to come: what an answer asks of the server lands a
 * second later. If what was pressed has gone, what it was in is held. The browser's own scroll anchoring
 * is off meanwhile: it follows whichever row it picked, and took the form along with a list that re-sorted.
 */
export function useHoldStill(within: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = within.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    /** What was pressed, and everything around it, each with where its top was. */
    let held: {
      at: { node: Element; top: number }[];
      scroller: HTMLElement;
      known: number;
    } | null = null;
    /** Room added under everything, where there wasn't enough left to scroll to, and what it's on top of. */
    let room = 0;
    let own = 0;

    const drop = () => {
      if (held !== null) held.scroller.style.overflowAnchor = '';
      held = null;
    };
    const setRoom = (px: number) => {
      const next = Math.max(0, Math.ceil(px));
      if (next === room) return;
      if (room === 0) own = Number.parseFloat(getComputedStyle(el).paddingBottom) || 0;
      room = next;
      el.style.paddingBottom = next === 0 ? '' : `${own + next}px`;
    };
    const holdOn = (control: Element) => {
      drop();
      const scroller = scrollerOf(el);
      if (scroller === null) return;
      const box = control.hasAttribute(HOLDS_BOX) ? control.closest(`[${HOLD_BOX}]`) : null;
      const at = [];
      for (let node: Element | null = box ?? control; node !== null; node = node.parentElement) {
        at.push({ node, top: topOf(node) });
        if (node === el) break;
      }
      held = { at, scroller, known: scroller.scrollTop };
      scroller.style.overflowAnchor = 'none';
    };
    const hold = (e: Event) => {
      const control = e.target instanceof Element ? e.target.closest(CONTROL) : null;
      if (control === null) drop();
      else holdOn(control);
    };
    const answeredBeside = (e: Event) => {
      if (e.target instanceof Node && el.contains(e.target)) return;
      const control = el.querySelector(OPEN_QUESTION);
      if (control !== null) holdOn(control);
    };
    /** Whether something else has scrolled it: not this, and not the end of it coming up to meet it. */
    const elsewhere = ({ scroller, known }: NonNullable<typeof held>) =>
      Math.abs(scroller.scrollTop - known) > 1 &&
      !(scroller.scrollTop < known && scroller.scrollTop >= lowest(scroller) - 1);

    // Told once a change is made or laid out and before it's painted, so nobody sees it move and come back.
    const settle = () => {
      if (held === null) return;
      if (elsewhere(held)) return drop();
      const { scroller } = held;
      const still = held.at.find(({ node }) => node.isConnected);
      if (still === undefined) return drop();
      const by = topOf(still.node) - still.top;
      if (Math.abs(by) < 0.5) {
        held.known = scroller.scrollTop;
        return;
      }
      const wanted = scroller.scrollTop + by;
      if (wanted > lowest(scroller)) setRoom(room + wanted - lowest(scroller));
      scroller.scrollTop = wanted;
      held.known = scroller.scrollTop;
    };
    const scrolled = (e: Event) => {
      const scroller = held?.scroller ?? (room > 0 ? scrollerOf(el) : null);
      if (scroller === null || e.target !== scroller) return;
      if (held !== null) {
        if (!elsewhere(held)) return;
        drop();
      }
      // The added room goes as it's scrolled out of sight.
      if (room > 0) setRoom(room - (lowest(scroller) - scroller.scrollTop));
    };
    const settling = new ResizeObserver(settle);
    settling.observe(el);
    // A list with the same rows in another order is the same size.
    const changed = new MutationObserver(settle);
    changed.observe(el, { childList: true, subtree: true });
    // Before the press does anything: what it does is React's, and that listens further out.
    el.addEventListener('click', hold, true);
    el.addEventListener('input', hold, true);
    document.addEventListener('click', answeredBeside, true);
    document.addEventListener('scroll', scrolled, true);
    return () => {
      drop();
      setRoom(0);
      settling.disconnect();
      changed.disconnect();
      el.removeEventListener('click', hold, true);
      el.removeEventListener('input', hold, true);
      document.removeEventListener('click', answeredBeside, true);
      document.removeEventListener('scroll', scrolled, true);
    };
  }, [within]);
}
