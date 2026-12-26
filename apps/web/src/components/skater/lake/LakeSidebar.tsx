import { type ReactNode, useLayoutEffect, useRef } from 'react';

import { ScrollArea } from '@/components/kit/scroll-area';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/kit/tabs';
import { cn } from '@/lib/utils';

import { LAKE_TAB_LABELS, LAKE_TABS, type LakeTab } from './lakeSearch';

/**
 * The least the body keeps at `md` and up (10 rem): the tab row and a row or two under it, enough
 * to see that it's there and scroll it. No more, since every rem kept here is one the header's last
 * lines (an alert's button, an accident's line) lose on a laptop's window.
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
 * The sidebar column: a header that stays and the body that scrolls. `label` names the region for a
 * screen reader. It fills the
 * skater layout's 27.5 rem view column, beside the region map (`MapFrame`); below `md` it takes
 * the width.
 *
 * **The body always keeps some height** (`md` and up). The header is as tall as what it holds — the
 * lake's name and actions, the weather alerts, an accident's line, a standing notice — and on a
 * short window that could leave the body no height at all: nothing to scroll, the tabs off the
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
        'relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-bg',
        ONE_SCROLLER,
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
      <div
        data-slot="lake-sidebar-body"
        className={cn(
          'flex flex-1 flex-col gap-(--space-7) px-gutter pt-(--space-5_5) pb-(--space-6) max-md:px-(--space-5)',
          className,
        )}
      >
        {children}
      </div>
    </ScrollArea>
  );
}

/**
 * The four tabs under the header and the scrolling body they fill (boards 1.2–1.14): Reports,
 * Weather, Getting there, About, in that order. An action (`overlay`) opens over the tab it came
 * from — views stack — so the tab stays drawn under it, dimmed and inert.
 *
 * A tab opens at its top. Where the header scrolls away with the body, that's the tab row stuck to
 * the column's top, never further back than the reader was.
 */
export function LakeTabs({
  page = 'lake',
  tab,
  onTabChange,
  overlay = null,
  children,
}: {
  /** Whose tabs these are (a lake's id, or a bay's): another lake opens at its top. */
  page?: string;
  tab: LakeTab;
  onTabChange: (tab: LakeTab) => void;
  overlay?: ReactNode;
  children: ReactNode;
}) {
  const covered = overlay !== null;
  const strip = useRef<HTMLDivElement>(null);
  const drawn = useRef({ page, tab });
  useLayoutEffect(() => {
    const row = strip.current;
    const body = row?.parentElement?.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]',
    );
    const column = row?.closest<HTMLElement>('[data-slot="lake-sidebar"]');
    // Named by the lake and the tab, for the router's scroll restoration: under one name it carries
    // a scroller's place across every navigation, so a tab would open as far down as the last one.
    if (column) nameScrollers(column, `${page}-${tab}`);
    const was = drawn.current;
    if (was.page === page && was.tab === tab) return;
    drawn.current = { page, tab };
    if (body) body.scrollTop = 0;
    if (was.page !== page) {
      if (column) column.scrollTop = 0;
      return;
    }
    const main = column?.querySelector<HTMLElement>('[data-slot="lake-sidebar-main"]');
    if (row && column && main) {
      const stuck = Number.parseFloat(getComputedStyle(row).top) || 0;
      column.scrollTop = Math.min(column.scrollTop, Math.max(0, main.offsetTop - stuck));
    }
  }, [page, tab]);
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => onTabChange(next as LakeTab)}
      className={cn('min-h-0 flex-1 gap-0', FLAT)}
    >
      <div
        ref={strip}
        data-slot="lake-tab-strip"
        data-sheet-first=""
        className={cn(
          'border-0 border-b border-solid border-line px-gutter py-(--space-3) max-md:px-(--space-5) max-md:py-(--space-2) max-md:[@media(height<37.5rem)]:py-(--space-1)',
          '[@media(width<48rem)_or_(height<30rem)]:sticky [@media(width<48rem)_or_(height<30rem)]:top-(--sheet-stick,0px) [@media(width<48rem)_or_(height<30rem)]:z-1 [@media(width<48rem)_or_(height<30rem)]:bg-bg',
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
      <SidebarBody>
        {overlay}
        <TabsPanel
          value={tab}
          data-slot="lake-tab-panel"
          inert={covered}
          className={cn(covered && 'opacity-25')}
        >
          {children}
        </TabsPanel>
      </SidebarBody>
    </Tabs>
  );
}
