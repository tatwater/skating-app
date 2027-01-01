import { type ReactNode, useLayoutEffect, useRef } from 'react';

import { blockingModalOpen } from '../chrome';
import { PAGE_MOVED, usePageArea, wheelUnit } from '../pageArea';
import { holdAt, movedOffset } from './columnHold';

/**
 * A side column that stays in view as the page scrolls, with no scroll bar of its own: a wheel over it
 * moves the page. One taller than the view goes with the page until its end shows and holds there, and
 * comes back the same way, whichever way the reader turns and wherever they are (`columnHold`).
 *
 * The browser does the moving (`position: sticky`), so the column never lags the page; the script here
 * only changes what it sticks to, when the reader turns round or something changes height. The column
 * lies over a track that is as tall as the page beside it, never making it taller.
 *
 * Only the reader moves it. A list that starts over, runs short or grows leaves it where it is, so a
 * filter is still under the pointer that pressed it. That can leave its head out of view with the page at
 * its top: scrolling up there brings it back, and so does the keyboard's focus reaching it.
 *
 * `held` off, it's a plain block in the page, for a phone, which shows one column at a time. The same
 * elements either way: a phone turned on its side keeps what was being typed.
 */
export function HeldColumn({ held, children }: { held: boolean; children: ReactNode }) {
  const area = usePageArea();
  const scroller = area?.scroller;
  // The frame draws after what's in it, so on the first page of a visit its scroller isn't there yet.
  const drawn = area !== null && area.box !== null;
  const track = useRef<HTMLDivElement>(null);
  const lead = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const page = drawn ? scroller?.current : null;
    const [trackEl, leadEl, el] = [track.current, lead.current, column.current];
    if (!held || !page || !trackEl || !leadEl || !el) return;
    // Past either end (a rubber band) is still the end.
    const scrolledNow = () =>
      Math.min(Math.max(0, page.scrollTop), Math.max(0, page.scrollHeight - page.clientHeight));
    const heights = () => ({ view: page.clientHeight, column: el.offsetHeight });
    let offset = 0;
    let scrolled = scrolledNow();
    let going: 'down' | 'up' = 'down';

    const lay = () => {
      const size = heights();
      trackEl.style.minHeight = `${size.column}px`;
      const hold = holdAt(offset, scrolled, going, size, trackEl.clientHeight);
      offset = hold.offset;
      leadEl.style.height = `${Math.max(0, hold.lead)}px`;
      leadEl.style.marginTop = `${Math.min(0, hold.lead)}px`;
      el.style.top = hold.edge === 'top' ? `${hold.inset}px` : '';
      el.style.bottom = hold.edge === 'bottom' ? `${hold.inset}px` : '';
    };
    const onScroll = () => {
      const now = scrolledNow();
      const by = now - scrolled;
      if (by === 0) return;
      scrolled = now;
      offset = movedOffset(offset, by, heights());
      const way = by > 0 ? 'down' : 'up';
      if (way === going) return;
      going = way;
      lay();
    };
    // Where the page is now is no doing of the reader's: put there, or cut to fit what's in it.
    const stay = () => {
      scrolled = scrolledNow();
      offset = movedOffset(offset, 0, heights());
      lay();
    };
    const reveal = (by: number) => {
      if (offset === 0 || by <= 0) return;
      offset = movedOffset(offset, -by, heights());
      lay();
    };
    const onFocus = ({ target }: FocusEvent) => {
      // All of it out of view, so it wasn't pressed.
      const box = (target as Element).getBoundingClientRect();
      const top = page.getBoundingClientRect().top;
      if (box.bottom <= top) reveal(top - box.top + FOCUS_ROOM_PX);
    };
    const sized = new ResizeObserver(stay);
    lay();
    page.addEventListener('scroll', onScroll, { passive: true });
    page.addEventListener(PAGE_MOVED, stay);
    el.addEventListener('focusin', onFocus);
    const unheard = onPastTop(page, reveal);
    for (const box of [page, trackEl, el]) sized.observe(box);
    return () => {
      page.removeEventListener('scroll', onScroll);
      page.removeEventListener(PAGE_MOVED, stay);
      el.removeEventListener('focusin', onFocus);
      unheard();
      sized.disconnect();
      for (const box of [trackEl, leadEl, el]) box.removeAttribute('style');
    };
  }, [scroller, drawn, held]);

  return (
    <div ref={track} data-slot="held-column" className={held ? 'relative h-full' : undefined}>
      <div className={held ? 'absolute inset-0' : undefined}>
        <div ref={lead} aria-hidden="true" />
        <div ref={column} data-slot="held-column-content" className={held ? 'sticky' : undefined}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** Room over what focus reached, for its ring. */
const FOCUS_ROOM_PX = 16;
/** What an arrow key scrolls a page by, in the browsers. */
const ARROW_PX = 40;

/** Hears the reader scroll up with the page already at its top, where the browser has nothing to move. */
function onPastTop(page: HTMLElement, move: (by: number) => void): () => void {
  const hears = (target: EventTarget | null) =>
    page.scrollTop <= 0 &&
    target instanceof Element &&
    (target === document.body || page.contains(target) || target.closest('[data-scrolls-page]')) &&
    !blockingModalOpen();
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.shiftKey || event.deltaY >= 0 || !hears(event.target)) return;
    move(-event.deltaY * wheelUnit(event, page));
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const by = { ArrowUp: ARROW_PX, PageUp: page.clientHeight, Home: page.scrollHeight }[event.key];
    if (by === undefined || !hears(event.target)) return;
    if ((event.target as Element).closest('input, textarea, select, [contenteditable]')) return;
    move(by);
  };
  let finger: number | null = null;
  const onTouch = (event: TouchEvent) => {
    const now = event.touches.length === 1 ? (event.touches[0]?.clientY ?? null) : null;
    if (event.type === 'touchmove' && finger !== null && now !== null && hears(event.target)) {
      move(now - finger);
    }
    finger = now;
  };
  // Ahead of the page's own, which moves it for a wheel over a bar: where it was is what counts here.
  window.addEventListener('wheel', onWheel, { passive: true, capture: true });
  window.addEventListener('keydown', onKey);
  for (const type of ['touchstart', 'touchmove', 'touchend'] as const) {
    window.addEventListener(type, onTouch, { passive: true });
  }
  return () => {
    window.removeEventListener('wheel', onWheel, true);
    window.removeEventListener('keydown', onKey);
    for (const type of ['touchstart', 'touchmove', 'touchend'] as const) {
      window.removeEventListener(type, onTouch);
    }
  };
}
