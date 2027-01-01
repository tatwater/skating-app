import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { useIsMidWidth, useIsPhone } from '@/lib/usePhoneLayout';
import { cn } from '@/lib/utils';
import { type LatestPhonePane, useChromeStore } from '@/stores/chromeStore';
import { movePage, usePageArea, usePagePlace } from '../pageArea';
import { PanelDrawerHost } from '../panels/PanelDrawer';
import { LatestPhoneBar } from '../phone/LatestPhoneBar';
import { HeldColumn } from './HeldColumn';
import { useKeptPost } from './useKeptPost';

/**
 * Latest's three columns (board 4.1): filters left (`--size-latest-filters`, 296 — widened from
 * the boards' 272 so the Quality segment fits), the feed center (640), Recommended and
 * *Wanted near you* right (300), centered with 40 between.
 *
 * **One page, one scroller** (D640): the frame's own, the width of the window, so its bar is at the
 * window's edge and a wheel anywhere moves the feed. No column scrolls; the side ones stay in view
 * beside it (`HeldColumn`). Nothing here can move it sideways either: what sticks out of a column (a
 * focus ring, a button's corner dots) has the page's margin to do it in, and is cut only at the page's
 * own edge.
 *
 * A report opens as a **drawer from the right** over a scrim on the whole page (4.5–4.7), laid over
 * the scroller rather than in it: the feed stays mounted, inert under the scrim, and is exactly where
 * it was when the drawer closes, and the top bar stays lit (`PanelDrawerHost`).
 *
 * Layout only; every piece inside is the kit's or a composition's. Below `xl` the right column
 * steps out; below `md` (row 9) the page shows one column at a time, switched by the phone bar, which
 * stays at the top as the page moves under it.
 *
 * What it held never steps out with it — one copy of each, mounted where it shows. Recommended's
 * reports are subtracted from the feed (D50), so a hidden strip would hide them everywhere: it leads
 * the feed at every width below `xl`, the phone's included, as the accident strip does (D503). Wanted
 * leads it too between `md` and `xl`, where nothing else opens it; a phone's bar has its own tab.
 *
 * The page's place belongs to what it shows: a search, or one skater's posts, starts at its top, and
 * Back to the list before it finds that one's place again (`usePagePlace`). A changed filter starts the
 * list at its top too; the side columns don't move for either. A phone's three columns
 * share the scroller, so each is put back where it was left. A window made wider or narrower keeps the
 * post at the top of the view there (`useKeptPost`).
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
  refiltered = 0,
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
  /** How many times the reader has changed the filters: each starts the list over. */
  refiltered?: number;
}) {
  const open = report !== undefined && report !== null;
  const midWidth = useIsMidWidth();
  const phone = useIsPhone();
  const oneColumn = midWidth || phone;
  // Phone (row 9): one column at a time; an open report goes back to its row in the feed, so the
  // feed is the one under the drawer. The columns wear it at any width: a phone turned upright again is
  // laid out before this has heard, and a column hidden for that moment would lose the field typed in.
  const chosen = useChromeStore((s) => s.latestPhonePane);
  const onPhone = open ? 'feed' : chosen;
  const pane = phone ? onPhone : 'feed';
  useEffect(() => {
    if (open) useChromeStore.getState().setLatestPhonePane('feed');
  }, [open]);
  usePanePlaces(pane, listing, refiltered);
  useKeptPost();
  const side = (children: ReactNode) => (
    <HeldColumn held={!phone}>
      <div className={SIDE_COLUMN}>{children}</div>
    </HeldColumn>
  );
  return (
    <PanelDrawerHost className="flex min-h-full flex-col" drawer={open ? report : undefined}>
      <div
        data-slot="latest-page"
        data-page-scrolls=""
        className="flex flex-1 justify-center gap-(--space-10) overflow-x-clip px-(--space-10) max-md:flex-col max-md:justify-start max-md:gap-0 max-md:px-0"
      >
        <LatestPhoneBar
          filterCount={filterCount}
          inert={open}
          className="sticky top-0 z-(--z-raised) bg-bg px-(--space-4) pt-(--space-3_5)"
        />
        <aside
          aria-label="Filters"
          className={cn(
            'w-(--size-latest-filters) shrink-0',
            onPhone === 'filters' ? PHONE_COLUMN : 'max-md:hidden',
          )}
        >
          {side(filters)}
        </aside>
        {/* A named region, not a second `main`: the frame around every page is that (`SkaterFrame`). */}
        <section
          aria-label="Latest"
          data-slot="latest-feed-column"
          inert={open || undefined}
          className={cn(
            'w-[40rem] min-w-0 shrink pt-(--space-7) pb-(--space-14)',
            onPhone === 'feed' ? PHONE_COLUMN : 'max-md:hidden',
          )}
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
        </section>
        {!midWidth && (
          <aside
            aria-label={phone ? 'Wanted' : 'Recommended and wanted'}
            className={cn(
              'w-[18.75rem] shrink-0 max-xl:hidden',
              onPhone === 'wanted' && `max-md:block ${PHONE_COLUMN}`,
            )}
          >
            {side(
              <>
                {!phone && accidents}
                {!phone && recommended}
                {aside}
              </>,
            )}
          </aside>
        )}
      </div>
    </PanelDrawerHost>
  );
}

/** A side column's own stack, and its room over and under. A phone's column has that from the page. */
const SIDE_COLUMN = 'flex flex-col gap-(--space-6) md:pt-(--space-7) md:pb-(--space-14)';

/** The one column a phone shows, under its bar. */
const PHONE_COLUMN =
  'max-md:w-full max-md:px-(--space-4) max-md:pt-(--space-4) max-md:pb-(--space-14)';

/**
 * Puts the page at the place of what it shows now: a new list at its top, and a phone's column where
 * it was last left. Searching or filtering from a phone's filters moves the reports', which aren't on
 * screen.
 */
function usePanePlaces(pane: LatestPhonePane, listing: string, refiltered: number): void {
  const scroller = usePageArea()?.scroller;
  usePagePlace(pane === 'feed' ? listing : pane);
  const left = useRef<Partial<Record<LatestPhonePane, number>>>({});
  const shown = useRef({ pane, listing, refiltered });
  useEffect(() => {
    const page = scroller?.current;
    if (!page) return;
    // Kept as it moves: by the time another column has drawn, the browser has cut the place to fit it.
    const keep = () => {
      left.current[shown.current.pane] = page.scrollTop;
    };
    page.addEventListener('scroll', keep, { passive: true });
    return () => page.removeEventListener('scroll', keep);
  }, [scroller]);
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = { pane, listing, refiltered };
    const relisted = was.listing !== listing || was.refiltered !== refiltered;
    if (relisted) left.current.feed = 0;
    if (was.pane === pane && !(relisted && pane === 'feed')) return;
    if (scroller?.current) movePage(scroller.current, left.current[pane] ?? 0);
  }, [scroller, pane, listing, refiltered]);
}
