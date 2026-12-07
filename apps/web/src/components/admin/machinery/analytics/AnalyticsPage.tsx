import type { AnalyticsJob } from '@skating/core';
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/components/kit/button';
import { SkeletonText } from '@/components/kit/skeleton';
import { isTextEntry } from '@/lib/keys';
import { cn } from '@/lib/utils';

import { useColumnsFit, usePaneFocus } from '../../shell/columnsFit';
import { zoneNote } from '../../shell/timeWords';
import { RUNS_WIDE_PX } from '../family/FamilyPageView';
import type { FamilyCronState } from '../family/familyModel';
import type { FamilyPageData } from '../family/useFamilyPage';
import { AnalyticsHead } from './AnalyticsHead';
import { AnalyticsList, rowIdOf, selectionOfRow } from './AnalyticsList';
import type { ByHandRowView, HeadTile, TrackingRowView } from './analyticsModel';
import type { AnalyticsSearch, AnalyticsSelection } from './analyticsSearch';
import * as A from './analyticsWords';

/**
 * **The Analytics page, drawn** (B01-8h-1, D398–D405): what the route (W-A, `AnalyticsRoute`) hands
 * it, and the two panes W-B fills from `tracking/` — *What we track* (the freshness table, D398) and
 * the *By hand* rows' detail. Machinery's sidebar the page's height; beside it the head (the kit's
 * `StatRow` of four tiles; the viewer's zone named once, a stored metric day labeled UTC where drawn), the list (*What we track*, the five crons
 * in the scaffold's rows under *Rollups* and *Retention*, *By hand*) and the selected row's detail:
 * `trackingPane` for *What we track*, `byHandPane` for a *By hand* row, else the cron's detail on
 * the family scaffold (`cronDetail`: its stats, the rollup's parts, its runs, its bar). Stale,
 * partial, not recorded and failed read amber, never red (red is Health's verdicts alone); counts
 * only.
 *
 * - **The narrow rule** (`useColumnsFit`, the console's one): below the columns' summed widths a row
 *   chosen from the list takes the page, with *Back to the jobs*; the browser's Back closes it too
 *   (the route pushes a chosen row). Nothing scrolls sideways.
 * - **Keys** (the scaffold's): Tab moves between the columns; ↑↓ within the list; ⏎ or Space opens a
 *   row and moves focus into the detail; ⇧⏎ (or Esc) in the detail goes back to the list.
 * - **The summary not in yet**: the list's skeleton. **Failed with nothing held** (its toast already
 *   said): the page's own rows, no cron claimed absent or quiet.
 */
export type AnalyticsPageProps = {
  search: AnalyticsSearch;
  selection: AnalyticsSelection;
  /** Select a row of the list (the URL's `job`, `show`, or neither for *What we track*). */
  onSelect: (selection: AnalyticsSelection) => void;
  /** *What we track*: W-B's `tracking/TrackingPane`, drawn when `selection.kind` is `tracking`. */
  trackingPane: ReactNode;
  /** A *By hand* row's detail: W-B's `tracking/ByHandPane`, drawn when `selection.kind` is `byHand`. */
  byHandPane: ReactNode;

  /** Back to the list on a narrow page (the route drops the row's key). */
  onBack: () => void;
  /** Machinery's sidebar, its lane lit. */
  sidebar: ReactNode;
  /** The scaffold's reading of the five crons (`useFamilyPage`). */
  data: Pick<
    FamilyPageData<AnalyticsJob>,
    'status' | 'crons' | 'groups' | 'counts' | 'now' | 'timeZone'
  >;
  /** The head's four tiles. */
  tiles: readonly HeadTile[];
  tracking: TrackingRowView;
  byHand: readonly ByHandRowView[];
  /**
   * The selected cron's detail (its stats, sections, runs and bar). `narrow`: one pane at a time, or
   * the detail narrower than the scaffold's {@link RUNS_WIDE_PX}.
   */
  cronDetail: (cron: FamilyCronState<AnalyticsJob>, layout: { narrow: boolean }) => ReactNode;
  detailRef?: RefObject<HTMLElement | null>;
  className?: string;
};

/** The family's crons, for the kicker (the family's own count: a failed read isn't an empty family). */
const FAMILY_CRONS = 5;

/** The columns: below their sum, one pane at a time. */
const COLUMNS = ['--size-lanes', '--size-list', '--size-inspector'] as const;

export function AnalyticsPage({
  search,
  selection,
  onSelect,
  trackingPane,
  byHandPane,
  onBack,
  sidebar,
  data,
  tiles,
  tracking,
  byHand,
  cronDetail,
  detailRef,
  className,
}: AnalyticsPageProps) {
  const root = useRef<HTMLDivElement>(null);
  const ownDetail = useRef<HTMLElement | null>(null);
  const pane = detailRef ?? ownDetail;
  const listBox = useRef<HTMLElement | null>(null);
  const narrow = !useColumnsFit(root, COLUMNS);
  // The runs take their narrow layout from the detail's own width, as the scaffold's do.
  const [detailWidth, setDetailWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = pane.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    const measure = () => setDetailWidth(el.getBoundingClientRect().width);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pane]);
  const narrowRuns =
    narrow || (detailWidth !== null && detailWidth > 0 && detailWidth < RUNS_WIDE_PX);
  // A row chosen (anything in the URL beyond the page itself): on a narrow page its detail takes it.
  const open = search.job !== undefined || search.show !== undefined || search.metric !== undefined;
  const shown = !narrow ? 'all' : open ? 'detail' : 'list';
  const focusList = () => listBox.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus();
  const panes = usePaneFocus({ page: root, shown, open, focusList, detailPane: 'detail' });
  // A row opened from the list takes focus into its detail; on a narrow page it waits for it.
  const focusDetail = useRef(false);
  useLayoutEffect(() => {
    if (!focusDetail.current || shown === 'list') return;
    focusDetail.current = false;
    pane.current?.focus({ preventScroll: true });
  }, [shown, pane]);
  const backToList = () => {
    if (narrow) {
      panes.askBack();
      onBack();
      return;
    }
    focusList();
  };
  const hideForDetail = narrow && open;
  const cron =
    selection.kind === 'job' ? (data.crons.find((c) => c.job === selection.job) ?? null) : null;

  return (
    <div
      ref={root}
      data-slot="analytics-page"
      data-selection={selection.kind}
      data-narrow={narrow ? '' : undefined}
      {...panes.pageProps}
      className={cn(
        'h-full min-h-0 [--size-list:22.5rem]',
        narrow
          ? 'flex flex-col overflow-x-hidden overflow-y-auto'
          : 'grid grid-cols-[var(--size-lanes)_minmax(0,1fr)]',
        className,
      )}
    >
      <section
        data-pane="lanes"
        aria-label="Lanes"
        className={cn(
          'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
          narrow ? cn('shrink-0 border-b', hideForDetail && 'hidden') : 'border-r',
        )}
      >
        {sidebar}
      </section>

      <div className={cn('flex min-h-0 min-w-0 flex-col', narrow && 'flex-1')}>
        <AnalyticsHead
          crons={FAMILY_CRONS}
          counts={data.counts}
          zone={zoneNote(data.now, data.timeZone)}
          tiles={tiles}
          className={cn(hideForDetail && 'hidden')}
        />
        <div
          className={cn(
            'min-h-0 min-w-0 flex-1',
            // On a narrow page the head scrolls away above the list: it keeps a phone's height.
            narrow
              ? cn('flex flex-col', !open && 'min-h-[36rem] shrink-0')
              : 'grid grid-cols-[var(--size-list)_minmax(0,1fr)]',
          )}
        >
          <section
            ref={listBox as RefObject<HTMLElement>}
            data-pane="middle"
            aria-label={A.LIST_LABEL}
            className={cn(
              'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
              narrow ? cn('flex-1', open && 'hidden') : 'border-r',
            )}
          >
            {data.status === 'loading' ? (
              <div
                data-slot="analytics-list-loading"
                aria-busy="true"
                className="flex flex-col gap-(--space-3) px-gutter pt-(--space-4)"
              >
                <SkeletonText className="text-row" width="60%" />
                <SkeletonText className="text-row" width="75%" />
                <SkeletonText className="text-row" width="50%" />
              </div>
            ) : (
              <AnalyticsList
                tracking={tracking}
                groups={data.groups}
                byHand={byHand}
                selected={rowIdOf(selection)}
                onOpen={(id) => {
                  focusDetail.current = true;
                  onSelect(selectionOfRow(id));
                  if (shown !== 'list') {
                    focusDetail.current = false;
                    pane.current?.focus();
                  }
                }}
              />
            )}
          </section>
          <section
            ref={pane as RefObject<HTMLElement>}
            data-pane="detail"
            aria-label={A.DETAIL_LABEL}
            tabIndex={-1}
            onKeyDown={(event) => {
              const back =
                !event.repeat &&
                (event.key === 'Escape' || (event.key === 'Enter' && event.shiftKey));
              if (
                !back ||
                event.defaultPrevented ||
                event.ctrlKey ||
                event.metaKey ||
                event.altKey ||
                !event.currentTarget.contains(event.target as Node) ||
                isTextEntry(event.target as Element)
              ) {
                return;
              }
              event.preventDefault();
              backToList();
            }}
            className={cn(
              'relative flex min-h-0 min-w-0 flex-col overflow-hidden outline-none focus-visible:shadow-[inset_0_0_0_var(--stroke-hair)_var(--fg)]',
              shown === 'detail' ? 'flex-1' : shown === 'list' && 'hidden',
            )}
          >
            {narrow && open && (
              <div className="flex shrink-0 border-0 border-b border-solid border-line px-gutter py-(--space-2)">
                <Button size="xs" data-slot="back-to-list" onClick={backToList}>
                  {A.BACK_TO_LIST}
                </Button>
              </div>
            )}
            {/* The list alone on a narrow page: no detail drawn behind it, so nothing reads for it. */}
            {shown === 'list' ? null : selection.kind === 'tracking' ? (
              <div data-slot="tracking-detail" className="flex min-h-0 flex-1 flex-col">
                {trackingPane}
              </div>
            ) : selection.kind === 'byHand' ? (
              <div data-slot="by-hand-detail" className="flex min-h-0 flex-1 flex-col">
                {byHandPane}
              </div>
            ) : cron !== null ? (
              cronDetail(cron, { narrow: narrowRuns })
            ) : data.status === 'loading' ? (
              <div
                aria-busy="true"
                className="flex flex-col gap-(--space-3) px-gutter pt-(--space-4)"
              >
                <SkeletonText className="text-disp" width="40%" />
                <SkeletonText className="text-body" width="70%" />
              </div>
            ) : data.status === 'view' ? (
              <p
                data-slot="cron-not-reported"
                className="m-0 px-gutter pt-(--space-7) text-body leading-body text-fg2"
              >
                {A.NOT_REPORTED}
              </p>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}
