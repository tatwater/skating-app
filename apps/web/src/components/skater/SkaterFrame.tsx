import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

import { onMac } from '@/lib/keys';
import { pageScrollName } from '@/lib/pageScroll';
import { cn } from '@/lib/utils';

import { pageCovered } from './chrome';
import { PageAreaProvider, usePageAreaState, wheelUnit } from './pageArea';

/**
 * The shell's layout, props only: the top bar over the page in one grid, the page filling the rest
 * of the window and scrolling on its own (a map page fills it exactly and never scrolls). The
 * overlay slot is the page area's own: the offline plate takes a strip at its head, and the page and
 * any sheet open in it start under that.
 * The dock slot is a strip at the page area's foot that takes its own room: the page stops above it,
 * so nothing docked there ever covers the page (a map's controls, a hazard in a list).
 *
 * **The breakpoint seam.** At `md` and up, the top bar. Below it, `phoneChrome` (the phone top bar
 * and tab bar, agent L) when given, otherwise the page full-bleed.
 *
 * **One scroller, every page.** `page` names it for the page it's showing, so each opens at its top
 * and Back finds the last one where it was left (`lib/pageScroll`). It runs the whole width of the
 * window, so its bar is at the window's edge and the margins scroll with the rest; a wheel over what
 * sits beside it or over it (`data-scrolls-page`: the bars, the dock, a notice, a toast) moves it too.
 * A page that lists more than one thing names each list's place, and one with a sheet of its own lays
 * it over the scroller, so it neither scrolls away nor covers the dock (`pageArea`).
 */
export function SkaterFrame({
  topBar,
  phoneChrome,
  overlay,
  dock,
  page,
  children,
  className,
}: {
  topBar: ReactNode;
  phoneChrome?: ReactNode;
  overlay?: ReactNode;
  dock?: ReactNode;
  /** The path of the page drawn in it, once it is drawn: not the one still loading. */
  page?: string;
  children: ReactNode;
  className?: string;
}) {
  const scroller = useRef<HTMLElement>(null);
  const { area, setBox, place } = usePageAreaState(scroller, page);
  useWheelBeside(scroller);
  useKeysStayInFields(scroller);
  // Before the router puts back an entry's own place, which it does once this has drawn.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page is what moves it.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [page]);
  return (
    <div
      data-surface="skater"
      data-slot="skater-shell"
      className={cn(
        'grid h-(--app-h) grid-rows-[auto_minmax(0,1fr)] bg-bg font-(family-name:--family-sans) text-fg',
        className,
      )}
    >
      <div data-slot="skater-chrome" data-top-bar="" data-scrolls-page="" className="min-w-0">
        <div className="max-md:hidden">{topBar}</div>
        {phoneChrome !== undefined && <div className="md:hidden">{phoneChrome}</div>}
      </div>
      {/* The overlay is the page area's sibling, not its child, so it stays put while the page scrolls. */}
      {/* Below `md` the phone's tab bar is docked over the window's foot; the page stops above it. */}
      <div
        className={cn(
          'relative flex min-h-0 min-w-0 flex-col',
          phoneChrome !== undefined && 'max-md:mb-16',
        )}
      >
        <div data-scrolls-page="" className="contents">
          {overlay}
        </div>
        <div
          ref={setBox}
          data-slot="skater-page-box"
          className="relative flex min-h-0 flex-1 flex-col"
        >
          <main
            ref={scroller}
            data-slot="skater-page"
            data-scroll-restoration-id={
              page === undefined ? undefined : pageScrollName(page, place)
            }
            className={cn(
              'min-h-0 flex-1 overflow-y-auto',
              // A page that scrolls keeps the bar's room while it's short or still filling, so
              // nothing in it shifts when the bar comes.
              'has-[[data-page-scrolls]]:[scrollbar-gutter:stable]',
              // What sticks to its top on a phone: a row brought into view stops under it.
              'max-md:has-[[data-page-bar]]:scroll-pt-(--space-14)',
            )}
          >
            <PageAreaProvider value={area}>{children}</PageAreaProvider>
          </main>
        </div>
        <div data-scrolls-page="" className="contents">
          {dock}
        </div>
      </div>
    </div>
  );
}

/**
 * A wheel over what sits beside the page, or is laid over it, moves the page. Never under something
 * modal: an open report leaves the top bar lit, and the page beneath it stays where it is. A zoom (Ctrl)
 * isn't a scroll.
 */
function useWheelBeside(scroller: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      const page = scroller.current;
      if (page === null || event.ctrlKey || event.shiftKey || event.deltaY === 0) return;
      if (!(event.target instanceof Element) || !event.target.closest('[data-scrolls-page]'))
        return;
      if (pageCovered()) return;
      page.scrollTop += event.deltaY * wheelUnit(event, page);
    };
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => window.removeEventListener('wheel', onWheel);
  }, [scroller]);
}

const SCROLL_KEYS = ['PageUp', 'PageDown', 'Home', 'End'];
/** The fields typed in on one line, and those of them a caret can be put in from here. */
const CARET_MOVES = ['text', 'search', 'tel', 'url', 'password'];
const LINE_OF_TEXT = [...CARET_MOVES, 'email', 'number'];

/**
 * A key pressed while typing never moves the page. Left to itself the browser scrolls it from a
 * one-line field: for Page Up and Page Down anywhere, and for Home and End on a Mac, where they move
 * the caret here as they do elsewhere.
 */
function useKeysStayInFields(scroller: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const field = event.target;
      if (event.defaultPrevented || !SCROLL_KEYS.includes(event.key)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (!(field instanceof HTMLInputElement) || !LINE_OF_TEXT.includes(field.type)) return;
      if (!scroller.current?.contains(field)) return;
      if (event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault();
      } else if (onMac() && CARET_MOVES.includes(field.type)) {
        event.preventDefault();
        const caret = event.key === 'Home' ? 0 : field.value.length;
        field.setSelectionRange(caret, caret);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [scroller]);
}
