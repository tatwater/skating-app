import { type ReactNode, useLayoutEffect, useRef } from 'react';

import { pageScrollName } from '@/lib/pageScroll';
import { cn } from '@/lib/utils';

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
 * and Back finds the last one where it was left (`lib/pageScroll`).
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
      <div data-slot="skater-chrome" className="min-w-0">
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
        {overlay}
        <main
          ref={scroller}
          data-slot="skater-page"
          data-scroll-restoration-id={page === undefined ? undefined : pageScrollName(page)}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          {children}
        </main>
        {dock}
      </div>
    </div>
  );
}
