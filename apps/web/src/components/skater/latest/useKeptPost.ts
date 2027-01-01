import { useEffect } from 'react';

import { movePage, usePageArea } from '../pageArea';

/** The page has come to rest this long after it last moved. */
export const AT_REST_MS = 100;

/**
 * Keeps the post being read at the top of the view when the window's width changes. Crossing a
 * breakpoint puts Recommended and Wanted over the feed or takes them away, and a new width wraps every
 * post again, so the same place in the page is several posts off. The browser's own anchoring lets go
 * when what it held to is laid out anew.
 *
 * What's at the top is noted while the page rests, since by the time a width has changed it has moved.
 * It's put back after layout and before the frame is drawn. At the very top there's nothing to keep.
 */
export function useKeptPost(): void {
  const area = usePageArea();
  const scroller = area?.scroller;
  const drawn = area !== null && area.box !== null;
  useEffect(() => {
    const page = drawn ? scroller?.current : null;
    if (!page) return;
    /** The post, and how far its head is under the top of the view: in px, or of its height if it's past. */
    let kept: { post: HTMLElement; under: number } | null = null;
    let width = page.clientWidth;
    /** Where this left the page, whose scroll is no reader's. */
    let putAt = -1;
    let rest: ReturnType<typeof setTimeout> | undefined;

    /** The top of what's in view: under the bar that sticks there on a phone. */
    const viewTop = () =>
      page.getBoundingClientRect().top +
      (Number.parseFloat(getComputedStyle(page).scrollPaddingTop) || 0);
    const note = () => {
      kept = null;
      if (page.scrollTop <= 0) return;
      const top = viewTop();
      for (const post of page.querySelectorAll<HTMLElement>('[data-slot="feed-card"]')) {
        const box = post.getBoundingClientRect();
        if (box.bottom <= top + 1) continue;
        const under = box.top - top;
        kept = { post, under: under < 0 ? under / box.height : under };
        return;
      }
    };
    const noteAtRest = () => {
      clearTimeout(rest);
      rest = setTimeout(note, AT_REST_MS);
    };
    const onScroll = () => {
      if (page.scrollTop === putAt) return;
      putAt = -1;
      kept = null;
      noteAtRest();
    };
    const sized = new ResizeObserver(() => {
      if (page.clientWidth === width) {
        // The page grew or shrank: the same post may be somewhere else.
        noteAtRest();
        return;
      }
      width = page.clientWidth;
      if (kept === null || !kept.post.isConnected) return;
      const box = kept.post.getBoundingClientRect();
      // Out of the page for now: a phone is showing its filters.
      if (box.height === 0) return;
      const under = kept.under < 0 ? kept.under * box.height : kept.under;
      movePage(page, page.scrollTop + box.top - viewTop() - under);
      putAt = page.scrollTop;
      clearTimeout(rest);
    });
    sized.observe(page);
    for (const part of page.children) sized.observe(part);
    page.addEventListener('scroll', onScroll, { passive: true });
    noteAtRest();
    return () => {
      clearTimeout(rest);
      sized.disconnect();
      page.removeEventListener('scroll', onScroll);
    };
  }, [scroller, drawn]);
}
