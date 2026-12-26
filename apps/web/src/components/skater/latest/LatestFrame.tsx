import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { useIsMidWidth, useIsPhone } from '@/lib/usePhoneLayout';
import { cn } from '@/lib/utils';
import { useChromeStore } from '@/stores/chromeStore';
import { PanelDrawerHost } from '../panels/PanelDrawer';
import { LatestPhoneBar } from '../phone/LatestPhoneBar';

/**
 * Latest's three columns (board 4.1): filters left (`--size-latest-filters`, 296 — widened from
 * the boards' 272 so the Quality segment fits), the feed center (640), Recommended and
 * *Wanted near you* right (300), centered with 40 between. Each column scrolls on its own, so the
 * feed's scroll is the feed column's and nothing else's — which is what lets a report open as a
 * **drawer from the right** over a scrim on the whole page (4.5–4.7) while the feed under it keeps
 * its place: the feed stays mounted, inert under the scrim, and is exactly where it was when the
 * drawer closes. The page is the drawer's host (`PanelDrawerHost`), so the top bar stays lit.
 *
 * Layout only; every piece inside is the kit's or a composition's. Below `xl` the right column
 * steps out; below `md` (row 9) the page shows one column at a time, switched by the phone bar.
 *
 * What it held never steps out with it — one copy of each, mounted where it shows. Recommended's
 * reports are subtracted from the feed (D50), so a hidden strip would hide them everywhere: it leads
 * the feed at every width below `xl`, the phone's included, as the accident strip does (D503). Wanted
 * leads it too between `md` and `xl`, where nothing else opens it; a phone's bar has its own tab.
 *
 * The feed's place belongs to what it lists: a search, or one skater's posts, starts at its top, and
 * Back to the list before it finds that one's place again (`keepPagePlaces`).
 */
export function LatestFrame({
  filters,
  feed,
  accidents,
  recommended,
  aside,
  report,
  filterCount = 0,
  listing = '',
}: {
  filters: ReactNode;
  feed: ReactNode;
  /** The accident strip: over Recommended, wherever that is. */
  accidents?: ReactNode;
  /** The Recommended strip: the right column's head, or the feed's below `xl`. */
  recommended?: ReactNode;
  /** Wanted: the right column's, the head of the feed's between `md` and `xl`, a phone's third pane. */
  aside: ReactNode;
  /** The report drawer over the page, when `?report=` names one. */
  report?: ReactNode;
  /** How many filters are on: the phone bar shows it beside "Filters" (row 9). */
  filterCount?: number;
  /** What the feed lists, when it isn't everything: its own place is kept under this name. */
  listing?: string;
}) {
  const open = report !== undefined && report !== null;
  // Phone (row 9): one column at a time; an open report goes back to its row in the feed, so the
  // feed is the one under the drawer.
  const chosen = useChromeStore((s) => s.latestPhonePane);
  const pane = open ? 'feed' : chosen;
  const midWidth = useIsMidWidth();
  const phone = useIsPhone();
  const oneColumn = midWidth || phone;
  const feedScroll = useRef<HTMLDivElement>(null);
  const feedName = listing ? `latest-feed:${listing}` : 'latest-feed';
  // The scroller outlives its list, and would hand the next one the last one's place.
  const shown = useRef(feedName);
  useLayoutEffect(() => {
    if (shown.current === feedName) return;
    shown.current = feedName;
    if (feedScroll.current) feedScroll.current.scrollTop = 0;
  }, [feedName]);
  const phoneColumn = 'max-md:w-full max-md:flex-1 max-md:px-(--space-4) max-md:pt-(--space-4)';
  return (
    <PanelDrawerHost className="h-full min-h-0" drawer={open ? report : undefined}>
      <div
        data-slot="skater-page"
        className="flex h-full min-h-0 justify-center gap-(--space-10) px-(--space-10) max-md:flex-col max-md:gap-0 max-md:px-0"
      >
        {!open && (
          <LatestPhoneBar filterCount={filterCount} className="px-(--space-4) pt-(--space-3_5)" />
        )}
        <aside
          aria-label="Filters"
          data-scroll-restoration-id="latest-filters"
          className={cn(
            'relative h-full min-h-0 w-(--size-latest-filters) shrink-0 overflow-y-auto pt-(--space-7) pb-(--space-14)',
            pane === 'filters' ? phoneColumn : 'max-md:hidden',
          )}
        >
          {filters}
        </aside>
        {/* A named region, not a second `main`: the frame around every page is that (`SkaterFrame`). */}
        <section
          aria-label="Latest"
          className={cn(
            'h-full min-h-0 w-[40rem] min-w-0 shrink',
            pane === 'feed' ? 'max-md:w-full max-md:flex-1' : 'max-md:hidden',
          )}
        >
          <div
            ref={feedScroll}
            data-slot="latest-feed-scroll"
            data-scroll-restoration-id={feedName}
            inert={open || undefined}
            className="h-full overflow-y-auto pt-(--space-7) pb-(--space-14) max-md:px-(--space-4) max-md:pt-(--space-4)"
          >
            {oneColumn && accidents && (
              <div data-slot="latest-accidents-lead" className="mb-(--space-6)">
                {accidents}
              </div>
            )}
            {oneColumn && recommended && (
              <div data-slot="latest-recommended-lead" className="mb-(--space-6)">
                {recommended}
              </div>
            )}
            {midWidth && (
              <div data-slot="latest-wanted-lead" className="mb-(--space-6) empty:hidden">
                {aside}
              </div>
            )}
            {feed}
          </div>
        </section>
        {!midWidth && (
          <aside
            aria-label={phone ? 'Wanted' : 'Recommended and wanted'}
            data-scroll-restoration-id="latest-aside"
            className={cn(
              'flex h-full min-h-0 w-[18.75rem] shrink-0 flex-col gap-(--space-6) overflow-y-auto pt-(--space-7) pb-(--space-14) max-xl:hidden',
              pane === 'wanted' && `max-md:flex ${phoneColumn}`,
            )}
          >
            {!phone && accidents}
            {!phone && recommended}
            {aside}
          </aside>
        )}
      </div>
    </PanelDrawerHost>
  );
}
