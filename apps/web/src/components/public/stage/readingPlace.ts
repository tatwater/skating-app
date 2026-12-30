import { type RefObject, useEffect } from 'react';

import { WIDE_STAGE } from './stageLand';

/** What a reading page is made of, in reading order: the marks a place is kept by. */
const BLOCKS = 'h2, h3, h4, p, li, tr';

/** A block of the page, and how much of it had gone past the top of the view, 0 to 1. */
interface Place {
  block: Element;
  past: number;
}

/** The first block still being read with the view's top at `line`; `null` at the start of the page. */
export function placeAt(blocks: ArrayLike<Element>, line: number): Place | null {
  // They run down the page in order, so halving finds it in a few looks, on every frame of a scroll.
  let [from, to] = [0, blocks.length];
  while (from < to) {
    const half = (from + to) >> 1;
    if ((blocks[half] as Element).getBoundingClientRect().bottom > line) to = half;
    else from = half + 1;
  }
  const block = blocks[from];
  if (!block) return null;
  const { top, height } = block.getBoundingClientRect();
  if (from === 0 && top >= line) return null;
  return { block, past: height > 0 ? Math.max(0, line - top) / height : 0 };
}

/**
 * **Keeps the reader's place when the layout changes under them**: a tablet or a phone turned over,
 * a window dragged past square. The tall layout scrolls the whole stage and the wide one only the
 * column, so a reading page's place in one means nothing to the other, and it went back to its top.
 *
 * The place is noted as it's scrolled, since by the time a window has changed shape the old scroller
 * has lost it, and put back in the new one before the frame is drawn.
 */
export function useReadingPlace({
  reading,
  path,
  stage,
  scroller,
  pageScroller,
  page,
}: {
  reading: boolean;
  path: string;
  stage: RefObject<HTMLElement | null>;
  /** What scrolls on the tall layout, and on the wide one. */
  scroller: RefObject<HTMLElement | null>;
  pageScroller: RefObject<HTMLElement | null>;
  page: RefObject<HTMLElement | null>;
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: a place is one page's, so each address starts its own; the refs are stable
  useEffect(() => {
    const both = [scroller.current, pageScroller.current];
    if (!reading) return;
    const wide = window.matchMedia(WIDE_STAGE);
    let was = wide.matches;
    let place: Place | null = null;
    /** Where the last carry left it: until the reader moves, their place is the one that was carried. */
    let put: number | null = null;

    const view = () => {
      const el = (was ? pageScroller : scroller).current;
      if (!el) return null;
      const header = stage.current?.querySelector('header')?.getBoundingClientRect();
      // On the wide layout the column has faded out by half a header under the header.
      const line =
        was && header ? header.bottom + header.height / 2 : el.getBoundingClientRect().top;
      return { el, line };
    };
    const note = () => {
      // The shape has changed and `carry` hasn't run yet: this is the old scroller letting go.
      if (wide.matches !== was) return;
      const now = view();
      if (!now || now.el.scrollTop === put) return;
      put = null;
      place = placeAt(page.current?.querySelectorAll(BLOCKS) ?? [], now.line);
    };
    const carry = () => {
      was = wide.matches;
      const now = view();
      if (!now) return;
      if (place?.block.isConnected) {
        const { top, height } = place.block.getBoundingClientRect();
        now.el.scrollTop += top + place.past * height - now.line;
      } else now.el.scrollTop = 0;
      put = now.el.scrollTop;
    };

    note();
    for (const el of both) el?.addEventListener('scroll', note, { passive: true });
    wide.addEventListener('change', carry);
    return () => {
      for (const el of both) el?.removeEventListener('scroll', note);
      wide.removeEventListener('change', carry);
    };
  }, [reading, path]);
}
