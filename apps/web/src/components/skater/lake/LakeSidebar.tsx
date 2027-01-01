import { type ReactNode, useLayoutEffect, useRef } from 'react';

import { ScrollArea } from '@/components/kit/scroll-area';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/kit/tabs';
import { cn } from '@/lib/utils';

import { LAKE_TAB_LABELS, LAKE_TABS, type LakeTab } from './lakeSearch';

/**
 * The least the body keeps at `md` and up (10 rem): the tab row and a row or two under it, enough
 * to see that it's there and scroll it. No more, since every rem kept here is one the header's last
 * lines (its actions, a standing notice) lose on a laptop's window. A lake's notices come first in
 * the body, so while any are out the tab row can be a scroll away in a window this short.
 */
const BODY_MIN = '[@media(width>=48rem)_and_(height>=30rem)]:min-h-40';

/** The header's box: its content's height, giving way (and scrolling) only to keep `BODY_MIN`. */
const HEAD = cn(
  'shrink-0',
  '[@media(width>=48rem)_and_(height>=30rem)]:min-h-0',
  '[@media(width>=48rem)_and_(height>=30rem)]:shrink',
  '[@media(width>=48rem)_and_(height>=30rem)]:overflow-x-hidden',
  '[@media(width>=48rem)_and_(height>=30rem)]:overflow-y-auto',
  '[@media(width>=48rem)_and_(height>=30rem)]:[scrollbar-width:thin]',
);

/**
 * **One scroller where there isn't room for two**: on a phone, and on any screen too short for a
 * header that stays (a phone on its side). There the column itself scrolls, header and all, and
 * the tab row sticks to its top; the body's own scroll area goes flat. Nothing anchors the scroll: a
 * tab still loading grows, and the browser would carry the reader down with its last line. The media
 * query is written out in each class because Tailwind reads whole class names.
 */
const ONE_SCROLLER =
  '[@media(width<48rem)_or_(height<30rem)]:overflow-x-hidden [@media(width<48rem)_or_(height<30rem)]:overflow-y-auto [@media(width<48rem)_or_(height<30rem)]:overscroll-contain [@media(width<48rem)_or_(height<30rem)]:[overflow-anchor:none]';
/**
 * There, the body is never shorter than the column less the sheet's bar: a tab with a line in it (or
 * still loading) leaves the tab row where it was stuck, instead of dropping the reader back up.
 */
const ONE_SCREEN =
  '[@media(width<48rem)_or_(height<30rem)]:min-h-[calc(100%-var(--sheet-stick,0px))]';
/** A box inside the one scroller: its content's height, clipping nothing (a sticky row needs that). */
const FLAT =
  '[@media(width<48rem)_or_(height<30rem)]:flex-none [@media(width<48rem)_or_(height<30rem)]:overflow-visible!';

/**
 * **The tabs fill their scroller, whatever is above them in it.** A lake's notices (weather alerts,
 * an accident's line) scroll away over the tabs, and the tab row sticks where they were. So the tabs
 * and their body are never shorter than the scroller itself: a tab with one line in it leaves the
 * row stuck, instead of pulling the notices back down over it.
 *
 * The scroller's height is read as a container unit (`cqh`), since the tabs sit several boxes inside
 * it and a percentage stops at the first box with no height of its own. The container is whichever
 * box scrolls: the tabs' scroll area (`TABS_SCROLLER`) at `md` and up, the column where it is all
 * one scroller (`COLUMN_SIZED`, only around tabs: sizing by containment would empty a column that
 * takes its height from what it holds).
 */
const TABS_FILL =
  '[@media(width>=48rem)_and_(height>=30rem)]:min-h-[100cqh] [@media(width<48rem)_or_(height<30rem)]:min-h-[calc(100cqh-var(--sheet-stick,0px))]';
/** The scroll area around the tabs. Its bar draws over the stuck tab row, which is raised itself. */
const TABS_SCROLLER =
  '[@media(width>=48rem)_and_(height>=30rem)]:[container-type:size] [&>[data-slot=scroll-area-scrollbar]]:z-2';
const COLUMN_SIZED =
  '[@media(width<48rem)_or_(height<30rem)]:has-[[data-slot=lake-tab-strip]]:[container-type:size]';
/**
 * The stuck tab row covers the top of the tabs' scroller, which a browser doesn't account for: a
 * link that takes the focus there would stay behind the row, and one brought into view would stop
 * behind it. So whatever takes the focus under the row keeps the row's height clear above itself
 * (the tabs' height, the strip's padding and its rule). On each of them, not as the scroller's own
 * padding: that counts the row's tabs as out of view too, and the scroller jumps whenever one
 * takes the focus. Where the column scrolls instead, what is scrolled to keeps clear by a margin
 * of its own.
 */
const CLEAR_OF_ROW =
  '[@media(width>=48rem)_and_(height>=30rem)]:[&_:is(a,button,input,select,textarea,summary,[tabindex])]:scroll-mt-[calc(var(--size-btn-sm)+2*var(--space-3)+1px)]';

/** The body's own box: the gutter on both sides, the sections a gap apart. */
const BODY_BOX =
  'flex flex-1 flex-col gap-(--space-7) px-gutter pt-(--space-5_5) pb-(--space-6) max-md:px-(--space-5)';

/**
 * The sidebar column: a header that stays and the body that scrolls. `label` names the region for a
 * screen reader. It fills the
 * skater layout's 27.5 rem view column, beside the region map (`MapFrame`); below `md` it takes
 * the width.
 *
 * **The header holds only what stays**: the lake's name, facts and actions, a standing notice. What
 * comes and goes with the day (weather alerts, an accident's line) is the tabs' `notices`, which
 * scroll away with the body (`LakeTabs`).
 *
 * **The body always keeps some height** (`md` and up). The header is as tall as what it holds, and
 * on a short window that could leave the body no height at all: nothing to scroll, the tabs off the
 * bottom. So the body never drops under `BODY_MIN`, and a header that can't fit above it scrolls in
 * its own box instead. On a phone, or a screen too short for either, it is all one scroller
 * (`ONE_SCROLLER`); in a phone's drawer, one the sheet holds still at half (`data-sheet-scroller`).
 */
export function LakeSidebar({
  label,
  header,
  body,
  busy = false,
  className,
}: {
  label: string;
  header?: ReactNode;
  body: ReactNode;
  busy?: boolean;
  className?: string;
}) {
  const column = useRef<HTMLElement>(null);
  // A sidebar with no tabs (Explore's lakes) is one page, named once: `LakeTabs` names its own.
  useLayoutEffect(() => {
    if (column.current?.querySelector('[data-slot="lake-tab-strip"]') === null) {
      nameScrollers(column.current, label);
    }
  });
  return (
    <aside
      ref={column}
      aria-label={label}
      aria-busy={busy || undefined}
      data-slot="lake-sidebar"
      data-sheet-scroller=""
      className={cn(
        // Given the focus when a card closes and its row isn't here to take it (`restoreFocus`, which leaves
        // the `tabindex`): no ring, which round a whole column says nothing. Reached by Tab, it has one.
        'relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-bg [&[tabindex="-1"]]:outline-none',
        ONE_SCROLLER,
        COLUMN_SIZED,
        'border-0 border-r border-solid border-line',
        className,
      )}
    >
      {header != null && (
        <div data-slot="lake-sidebar-head" data-sheet-first="" className={HEAD}>
          {header}
        </div>
      )}
      <div
        data-slot="lake-sidebar-main"
        className={cn('flex min-h-0 flex-1 flex-col', BODY_MIN, FLAT, ONE_SCREEN)}
      >
        {body}
      </div>
    </aside>
  );
}

/** Either may be what scrolls: the body under a fixed header, or on a short screen the column. */
function nameScrollers(column: HTMLElement, page: string) {
  const body = column.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
  for (const el of [body, column]) {
    if (el) el.dataset.scrollRestorationId = `${page}-${el.dataset.slot}`;
  }
}

/**
 * The scrolling body: the gutter on both sides, the sections a gap apart.
 *
 * **No credits here.** The founder, seeing the basemap's twice: *"Let's only show the one in the
 * chip over the map, NOT in the sidebar."* Every credit rides in the map's folded ⓘ — the sources'
 * own, and the contours', which the canvas hands it while they're drawn.
 */
export function SidebarBody({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <ScrollArea
      className={cn('min-h-0 flex-1', FLAT)}
      gutter={false}
      viewportClassName={cn('[&>div]:flex [&>div]:min-h-full [&>div]:flex-col', FLAT)}
    >
      <div data-slot="lake-sidebar-body" className={cn(BODY_BOX, className)}>
        {children}
      </div>
    </ScrollArea>
  );
}

/** How far down a scroller's content a box starts: its offset parents' tops, up to the scroller. */
function topIn(scroller: HTMLElement, box: HTMLElement): number {
  let top = 0;
  let node: HTMLElement | null = box;
  while (node && node !== scroller && scroller.contains(node)) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return top;
}

/**
 * The four tabs under the header and the scrolling body they fill (boards 1.2–1.14): Reports,
 * Weather, Getting there, About, in that order. An action (`overlay`) opens over the tab it came
 * from — views stack — so the tab stays drawn under it, dimmed and inert.
 *
 * **`notices` scroll away, and the tab row sticks where they were.** The founder, of a lake under a
 * weather alert: *"when the sidebar is scrolled down, I actually want this alert to scroll away –
 * then the reports/weather/getting-there/about tabs scroll too, until they stick to the bottom of
 * header block. This way, an active weather alert doesn't shrink the visible, scrollable sidebar
 * area to just a few hundred pixels."* So the notices are the first thing in the tabs' own scroller,
 * there when a lake opens and back again at the top of the scroll, never taking height from a tab
 * being read.
 *
 * A tab opens at its top: the tab row stuck where it sticks, never further back than the reader
 * was. Another lake opens at the top of everything, its notices in view.
 */
export function LakeTabs({
  page = 'lake',
  tab,
  onTabChange,
  notices = null,
  overlay = null,
  children,
}: {
  /** Whose tabs these are (a lake's id, or a bay's): another lake opens at its top. */
  page?: string;
  tab: LakeTab;
  onTabChange: (tab: LakeTab) => void;
  /** What stands above the tabs and scrolls away with their body: weather alerts, an accident. */
  notices?: ReactNode;
  overlay?: ReactNode;
  children: ReactNode;
}) {
  const covered = overlay !== null;
  const strip = useRef<HTMLDivElement>(null);
  const drawn = useRef({ page, tab });
  useLayoutEffect(() => {
    const row = strip.current;
    const main = row?.parentElement;
    const body = row?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    const column = row?.closest<HTMLElement>('[data-slot="lake-sidebar"]');
    // Named by the lake and the tab, for the router's scroll restoration: under one name it carries
    // a scroller's place across every navigation, so a tab would open as far down as the last one.
    if (column) nameScrollers(column, `${page}-${tab}`);
    const was = drawn.current;
    if (was.page === page && was.tab === tab) return;
    drawn.current = { page, tab };
    // Either may be what scrolls (the other is at 0 and stays there).
    const scrollers = [body, column].filter((el) => el != null);
    if (!row || !main || was.page !== page) {
      for (const el of scrollers) el.scrollTop = 0;
      // The header too, where it scrolls in its own box: another lake's name is at its top.
      const head = column?.querySelector<HTMLElement>('[data-slot="lake-sidebar-head"]');
      if (head) head.scrollTop = 0;
      return;
    }
    const stuck = Number.parseFloat(getComputedStyle(row).top) || 0;
    for (const el of scrollers) {
      el.scrollTop = Math.min(el.scrollTop, Math.max(0, topIn(el, main) - stuck));
    }
  }, [page, tab]);
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => onTabChange(next as LakeTab)}
      className={cn('min-h-0 flex-1 gap-0', FLAT)}
    >
      <ScrollArea
        className={cn('min-h-0 flex-1', TABS_SCROLLER, FLAT)}
        gutter={false}
        viewportClassName={cn('[&>div]:flex [&>div]:min-h-full [&>div]:flex-col', FLAT)}
      >
        {notices != null && (
          <div data-slot="lake-sidebar-notices" data-sheet-first="" className="shrink-0">
            {notices}
          </div>
        )}
        <div data-slot="lake-tabs-main" className={cn('flex flex-1 flex-col', TABS_FILL)}>
          <div
            ref={strip}
            data-slot="lake-tab-strip"
            data-sheet-first=""
            className={cn(
              'border-0 border-b border-solid border-line px-gutter py-(--space-3) max-md:px-(--space-5) max-md:py-(--space-2) max-md:[@media(height<37.5rem)]:py-(--space-1)',
              'sticky top-0 z-1 bg-bg [@media(width<48rem)_or_(height<30rem)]:top-(--sheet-stick,0px)',
            )}
          >
            <TabsList aria-label="Lake sections" className="w-full">
              {LAKE_TABS.map((t) => (
                <TabsTab
                  key={t}
                  value={t}
                  data-attr={`lake-tab-${t}`}
                  className="flex-1 max-md:px-(--space-1_5) max-[24rem]:px-(--space-1) max-[24rem]:tracking-normal"
                >
                  {LAKE_TAB_LABELS[t]}
                </TabsTab>
              ))}
            </TabsList>
          </div>
          <div data-slot="lake-sidebar-body" className={cn(BODY_BOX, CLEAR_OF_ROW)}>
            {overlay}
            <TabsPanel
              value={tab}
              data-slot="lake-tab-panel"
              inert={covered}
              className={cn(covered && 'opacity-25')}
            >
              {children}
            </TabsPanel>
          </div>
        </div>
      </ScrollArea>
    </Tabs>
  );
}
