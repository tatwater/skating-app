import type { Season } from '@skating/core';
import {
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useRef,
} from 'react';

import { Button } from '@/components/kit/button';
import {
  DropdownMenu,
  DropdownMenuCaret,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/kit/dropdown-menu';
import { ListEnd } from '@/components/kit/list-end';
import { RetryNote } from '@/components/kit/retry-note';
import { SkeletonText } from '@/components/kit/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/kit/toggle-group';
import { isTextEntry } from '@/lib/keys';
import { cn } from '@/lib/utils';

import { InspectorFrame, InspectorHeadTitle } from '../../inspector/InspectorFrame';
import { InspectorProvider } from '../../inspector/inspectorContext';
import type { Count } from '../../overview/overviewModel';
import { useColumnsFit, usePaneFocus } from '../../shell/columnsFit';
import { ZoneNote } from '../../shell/ZoneNote';
import { BodyLink } from '../inspector/BodyLink';
import { BACK_TO_LIST, NOTHING_SELECTED } from '../words/corpusWords';
import { HazardMergeInspector } from './HazardMergeInspector';
import { type MergeListData, MergesTable } from './MergesTable';
import { countLine, type MergeView, seasonChoices } from './mergesModel';
import { MERGE_TABS, type MergeTab } from './mergesSearch';
import { MERGES_WORDS as W } from './mergesWords';

/**
 * **Hazard merges** (Co2; board *Corpus · Hazard merges*) as the console mounts it — the Corpus
 * shape the task lanes draw (`CorpusTaskView`): **the lanes** (the one Corpus sidebar, its *All
 * season* group), **the list** (the title with the winter picker, the count line, the zone, the
 * state tabs, the season's merges newest first) and **the inspector** (the open merge, its map and
 * its two pins, Unmerge in the bar). The route (`HazardMergesRoute`) wires it; a story draws the same
 * page.
 *
 * - **Keys**: Tab between the columns, ↑↓ in the list, ⏎ or Space opens a merge and moves focus into
 *   the inspector, where U opens the bar; ⇧⏎ or Esc goes back to the list.
 * - **The narrow rule** (`useColumnsFit`): one pane at a time below the three columns' widths.
 * - **No Filter button**: the season's merges can be narrowed only by what the audit row carries
 *   (the winter, its state), so a lake or a type filter would read every row's pins.
 */

export type MergesInspectorState =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'failed'; retry: () => void; retrying: boolean }
  | { kind: 'missing' }
  | { kind: 'item'; view: MergeView };

export type HazardMergesViewProps = {
  sidebar: ReactNode;
  /** The winter on screen, and this one. */
  season: Season;
  current: Season;
  tab: MergeTab | null;
  onSeasonChange: (season: Season) => void;
  onTabChange: (tab: MergeTab | null) => void;
  /** The season's count, once read (`null`: on its way or failed, the line says why alone). */
  count: Count | null;
  list: MergeListData;
  onLoadMore?: () => void;
  onRetryList?: () => void;
  inspector: MergesInspectorState;
  /** The open merge's map band (its reads are the route's). */
  renderMap: (view: MergeView) => ReactNode;
  /** The viewer may unmerge (`corpus.preIce`). */
  may: boolean;
  onUnmerge: (reason: string) => Promise<boolean>;
  pending: boolean;
  onOpenItem: (actionId: string) => void;
  onCloseItem?: () => void;
  now: number;
  timeZone?: string;
  linkFor: (path: string) => ReactElement;
  inspectorRef?: RefObject<HTMLElement | null>;
  /** A story's seam: the bar drawn open with this typed. */
  openWith?: string;
  className?: string;
};

const COLUMNS = ['--size-lanes', '--size-list', '--size-inspector'] as const;
/** The board's list: 420 px, as the task lanes'. */
const LIST_WIDTH = '26.25rem';
/** *All* in the tab row (never `''`: Base UI takes a falsy value for none). */
const ALL_TAB = 'all';

export function HazardMergesView({
  sidebar,
  season,
  current,
  tab,
  onSeasonChange,
  onTabChange,
  count,
  list,
  onLoadMore,
  onRetryList,
  inspector,
  renderMap,
  may,
  onUnmerge,
  pending,
  onOpenItem,
  onCloseItem,
  now,
  timeZone,
  linkFor,
  inspectorRef,
  openWith,
  className,
}: HazardMergesViewProps) {
  const page = useRef<HTMLDivElement>(null);
  const ownInspector = useRef<HTMLElement | null>(null);
  const pane = inspectorRef ?? ownInspector;
  const grid = useRef<HTMLTableElement>(null);
  const narrow = !useColumnsFit(page, COLUMNS, LIST_WIDTH);
  const itemOpen = inspector.kind !== 'none';
  const shown = !narrow ? 'all' : itemOpen ? 'detail' : 'list';
  const focusList = () => grid.current?.focus();
  const panes = usePaneFocus({ page, shown, open: itemOpen, focusList, detailPane: 'detail' });
  const backToList = () => {
    if (narrow && onCloseItem !== undefined) {
      panes.askBack();
      onCloseItem();
      return;
    }
    focusList();
  };
  const past = season < current;
  const emptyWords = tab !== null ? W.endNoneTab[tab] : past ? W.endNoneThere : W.endNone;
  // The empty season's inspector: said when the list is in and holds nothing on *All*.
  const seasonEmpty = list.status === 'done' && list.rows.length === 0 && tab === null;
  const selectedId = inspector.kind === 'item' ? inspector.view.actionId : null;

  return (
    <div
      ref={page}
      data-slot="hazard-merges-page"
      data-narrow={narrow ? '' : undefined}
      style={{ '--size-list': LIST_WIDTH } as CSSProperties}
      {...panes.pageProps}
      className={cn(
        'h-full min-h-0',
        narrow
          ? 'flex flex-col overflow-x-hidden'
          : 'grid grid-cols-[var(--size-lanes)_var(--size-list)_minmax(0,1fr)]',
        className,
      )}
    >
      <section
        data-pane="lanes"
        aria-label="Lanes"
        className={cn(
          'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
          narrow ? cn('shrink-0 border-b', itemOpen && 'hidden') : 'border-r',
        )}
      >
        {sidebar}
      </section>

      <section
        data-pane="middle"
        aria-label={W.listLabel}
        tabIndex={-1}
        className={cn(
          'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line outline-none',
          narrow ? cn('flex-1', itemOpen && 'hidden') : 'border-r',
        )}
      >
        <div
          data-slot="merges-head"
          className="flex min-w-0 shrink-0 flex-col gap-(--space-2) border-0 border-b border-solid border-line px-gutter pt-(--space-4) pb-(--space-3)"
        >
          <div className="flex min-w-0 items-end gap-(--space-3_5)">
            <h1
              data-slot="page-word"
              className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase"
            >
              {W.lane}
            </h1>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button size="sm" className="ms-auto" aria-label={W.seasonPicker} />}
                data-slot="merges-season"
              >
                {W.season(season)}
                <DropdownMenuCaret />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {seasonChoices(current).map((s) => (
                  <DropdownMenuItem key={s} onClick={() => onSeasonChange(s)}>
                    {W.season(s)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <p data-slot="merges-count" className="m-0 truncate text-row leading-none text-fg2">
            {countLine(count)}
          </p>
          <ZoneNote now={now} timeZone={timeZone} />
        </div>
        <div className="flex min-w-0 shrink-0 flex-col px-gutter pt-(--space-3) pb-(--space-3)">
          <ToggleGroup
            aria-label={W.tabsLabel}
            className="max-w-full flex-wrap gap-y-px"
            value={tab ?? ALL_TAB}
            onValueChange={(value) => onTabChange(MERGE_TABS.find((t) => t === value) ?? null)}
          >
            <ToggleGroupItem value={ALL_TAB}>{W.tabs.all}</ToggleGroupItem>
            {MERGE_TABS.map((t) => (
              <ToggleGroupItem key={t} value={t}>
                {W.tabs[t]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="flex min-h-0 flex-1 flex-col border-0 border-t border-solid border-line">
          <MergesTable
            list={list}
            emptyWords={emptyWords}
            selectedId={selectedId}
            onOpen={onOpenItem}
            paused={narrow && itemOpen}
            {...(timeZone !== undefined && { timeZone })}
            gridRef={grid}
            {...(onLoadMore !== undefined && { onLoadMore })}
            {...(onRetryList !== undefined && { onRetry: onRetryList })}
          />
        </div>
      </section>

      <section
        ref={pane as RefObject<HTMLElement>}
        data-pane="detail"
        aria-label={W.inspectorLabel}
        tabIndex={-1}
        onKeyDown={(event) => {
          // ⇧⏎ or Esc goes back to the list — never from a field, never a key already used (the
          // opened bar's Esc is its own Cancel).
          const back =
            !event.repeat && (event.key === 'Escape' || (event.key === 'Enter' && event.shiftKey));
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
          'relative flex min-h-0 min-w-0 flex-col outline-none focus-visible:shadow-[inset_0_0_0_var(--stroke-hair)_var(--fg)]',
          shown === 'detail' ? 'flex-1' : shown === 'list' && 'hidden',
        )}
      >
        {narrow && itemOpen && (
          <div
            data-slot="merges-back"
            className="flex shrink-0 items-center gap-(--space-3_5) border-0 border-b border-solid border-line px-gutter py-(--space-2)"
          >
            {onCloseItem !== undefined && (
              <Button size="xs" onClick={backToList}>
                {BACK_TO_LIST}
              </Button>
            )}
            <ZoneNote now={now} timeZone={timeZone} className="ms-auto" />
          </div>
        )}
        <InspectorProvider
          value={{
            pane,
            onBack: backToList,
            decidedOnOpen: false,
            now,
            timeZone,
            linkFor,
            narrow,
          }}
        >
          <Inspector
            state={inspector}
            seasonEmpty={seasonEmpty}
            past={past}
            current={current}
            {...(timeZone !== undefined && { timeZone })}
            renderMap={renderMap}
            may={may}
            onUnmerge={onUnmerge}
            pending={pending}
            linkFor={linkFor}
            {...(openWith !== undefined && { openWith })}
          />
        </InspectorProvider>
      </section>
    </div>
  );
}

function Inspector({
  state,
  seasonEmpty,
  past,
  current,
  timeZone,
  renderMap,
  may,
  onUnmerge,
  pending,
  linkFor,
  openWith,
}: {
  state: MergesInspectorState;
  seasonEmpty: boolean;
  past: boolean;
  current: Season;
  timeZone?: string;
  renderMap: (view: MergeView) => ReactNode;
  may: boolean;
  onUnmerge: (reason: string) => Promise<boolean>;
  pending: boolean;
  linkFor: (path: string) => ReactElement;
  openWith?: string;
}) {
  switch (state.kind) {
    case 'none':
      return seasonEmpty ? (
        <div
          data-slot="merges-empty"
          className="flex flex-col gap-(--space-2) px-(--space-7) py-(--space-14)"
        >
          <span className="text-body leading-snug text-fg1">
            {past ? W.emptyTitlePast : W.emptyTitle}
          </span>
          <span className="max-w-[32.5rem] text-assist leading-snug text-fg3">{W.emptyWhat}</span>
        </div>
      ) : (
        <ListEnd data-slot="merges-nothing-open" className="mt-(--space-3)">
          {NOTHING_SELECTED}
        </ListEnd>
      );
    case 'loading':
      return (
        <InspectorFrame head={<SkeletonText width="40%" className="text-assist" />}>
          <div data-slot="merge-loading" aria-busy="true" className="flex flex-col">
            <div className="h-[17.5rem] border-0 border-b border-solid border-line bg-lift-05" />
            <div className="flex flex-col gap-(--space-3) px-gutter pt-(--space-5_5)">
              <SkeletonText width="30%" className="text-body" />
              <SkeletonText width="20%" className="text-body" />
              <SkeletonText width="40%" className="text-body" />
            </div>
          </div>
        </InspectorFrame>
      );
    case 'failed':
      return (
        <InspectorFrame head={<InspectorHeadTitle>{W.kicker}</InspectorHeadTitle>}>
          <RetryNote
            data-slot="merge-error"
            className="px-gutter pt-(--space-4)"
            onRetry={state.retry}
            pending={state.retrying}
          >
            {W.itemFailed}
          </RetryNote>
        </InspectorFrame>
      );
    case 'missing':
      return (
        <InspectorFrame head={<InspectorHeadTitle>{W.kicker}</InspectorHeadTitle>}>
          <p
            data-slot="merge-missing"
            className="m-0 px-gutter pt-(--space-4) text-row leading-body text-fg2"
          >
            {W.missing}
          </p>
        </InspectorFrame>
      );
    case 'item': {
      const { view } = state;
      return (
        <HazardMergeInspector
          key={view.actionId}
          view={view}
          current={current}
          {...(timeZone !== undefined && { timeZone })}
          map={renderMap(view)}
          may={may}
          onUnmerge={onUnmerge}
          pending={pending}
          {...(view.lake !== null && {
            bodyLink: <BodyLink bodyId={view.lake.id} linkFor={linkFor} />,
          })}
          {...(openWith !== undefined && { openWith })}
        />
      );
    }
  }
}
