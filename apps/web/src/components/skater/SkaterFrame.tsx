import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * The shell's layout, props only: the top bar over the page in one grid, the page filling the rest
 * of the window and scrolling on its own (a map page fills it exactly and never scrolls). The
 * overlay slot is positioned against the page area — the offline plate sits a gap under the bar.
 * The dock slot is a strip at the page area's foot that takes its own room: the page stops above it,
 * so nothing docked there ever covers the page (a map's controls, a hazard in a list).
 *
 * **The breakpoint seam.** At `md` and up, the top bar. Below it, `phoneChrome` (the phone top bar
 * and tab bar, agent L) when given, otherwise the page full-bleed.
 */
export function SkaterFrame({
  topBar,
  phoneChrome,
  overlay,
  dock,
  children,
  className,
}: {
  topBar: ReactNode;
  phoneChrome?: ReactNode;
  overlay?: ReactNode;
  dock?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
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
        <main data-slot="skater-page" className="min-h-0 flex-1 overflow-y-auto">
          {children}
        </main>
        {dock}
        {overlay}
      </div>
    </div>
  );
}
