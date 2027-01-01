import { type ReactNode, useLayoutEffect, useRef } from 'react';

import { usePageArea } from '../pageArea';
import { holdAt, movedOffset } from './columnHold';

/**
 * A side column that stays in view as the page scrolls, with no scroll bar of its own: a wheel over it
 * moves the page. One taller than the view goes with the page until its end shows and holds there, and
 * comes back the same way, whichever way the reader turns and wherever they are (`columnHold`).
 *
 * The browser does the moving (`position: sticky`), so the column never lags the page; the script here
 * only changes what it sticks to, when the reader turns round or something changes height. The column
 * lies over a track that is as tall as the page beside it, never making it taller.
 */
export function HeldColumn({ children }: { children: ReactNode }) {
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
    if (!page || !trackEl || !leadEl || !el) return;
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
      leadEl.style.height = `${hold.lead}px`;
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
    const sized = new ResizeObserver(() => {
      offset = movedOffset(offset, 0, heights());
      lay();
    });
    lay();
    page.addEventListener('scroll', onScroll, { passive: true });
    for (const box of [page, trackEl, el]) sized.observe(box);
    return () => {
      page.removeEventListener('scroll', onScroll);
      sized.disconnect();
    };
  }, [scroller, drawn]);

  return (
    <div ref={track} data-slot="held-column" className="relative h-full">
      <div className="absolute inset-0">
        <div ref={lead} aria-hidden="true" />
        <div ref={column} data-slot="held-column-content" className="sticky">
          {children}
        </div>
      </div>
    </div>
  );
}
