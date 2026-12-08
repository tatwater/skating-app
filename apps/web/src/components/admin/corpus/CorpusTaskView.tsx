import { type CorpusTaskLane, isPassLane, type PassLane } from '@skating/core';
import {
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useRef,
} from 'react';

import { Button } from '@/components/kit/button';
import { Note } from '@/components/kit/note';
import { ToggleGroup, ToggleGroupItem } from '@/components/kit/toggle-group';
import { isTextEntry } from '@/lib/keys';
import { cn } from '@/lib/utils';
import { type Count, countText } from '../overview/overviewModel';
import { useColumnsFit, usePaneFocus } from '../shell/columnsFit';
import { ZoneNote } from '../shell/ZoneNote';
import { type CorpusLanesView, itemRefOf } from './corpusTypes';
import { CorpusInspector, type CorpusInspectorState } from './inspector/CorpusInspector';
import type { CorpusHandler } from './inspector/handlerRegistry';
import { TaskSearch } from './list/TaskSearch';
import { type TaskListData, TaskTable, type TaskTail } from './list/TaskTable';
import { DECIDED_TAB, type TaskQuery, type TaskTab } from './taskSearch';
import {
  BACK_TO_LIST,
  DECIDED_THIS_WEEK,
  INSPECTOR_LABEL,
  LANE_COUNT,
  LANE_WHAT,
  LIST_LABEL,
  LIST_PENDING,
  NO_FEATURE_ON_MAP,
  NOTHING_DECIDED,
  NOTHING_MATCHES,
  NOTHING_OPEN,
  PASS_NOT_OPENED,
  PASS_TAB_EMPTY,
  SEARCH_HINT,
} from './words/corpusWords';

/**
 * **A Corpus task lane** (boards 4.2, 4.3) as the console mounts it, from what the route hands it —
 * three columns: **the lanes** (the one Corpus sidebar, `sidebar`, the same column the library
 * mounts), **the list** (the lane's page word and count, the line the board says under it, the
 * search, the tabs, then the table with its decided tail) and **the inspector** (the open task,
 * drawn by its lane's handler from the registry, or the placeholder). The route
 * (`CorpusTaskRoute`) wires it to the router and Convex; a story draws the same page.
 *
 * - **Keys.** Tab moves between the columns, ↑↓ within one, typing jumps in the list, / goes to
 *   the search from anywhere in the list's column but a field. ⏎ or Space on a row opens it and
 *   moves focus into the inspector, where the handler's single-letter keys act — only there. ⇧⏎
 *   (or Esc) in the inspector goes back to the list.
 * - **The narrow rule** (`useColumnsFit`, the console's one): below the three columns' summed widths
 *   the open task takes the page with *Back to the list*, and with none open the lanes sit over the
 *   list.
 * - **The layout is the lane's** (`TaskLaneEntry.layout`): the task frame's list at its own width
 *   with the inspector taking the rest, or the library's — the list taking the rest and the
 *   inspector the library's width (Recurrence, whose winters run across its rows; Promotion
 *   candidates, whose cards' season lines do).
 *
 * Nothing here is a fixture: a count no read gives is absent, a read not ready says so, a failed one
 * says so, and the server's order is the order drawn.
 */

export type CorpusTaskViewProps = {
  /** The Corpus sidebar (`useCorpusSidebar`), mounted by both views. */
  sidebar: ReactNode;
  query: TaskQuery;
  /** A change of place: another tab, a search. */
  onQueryChange: (next: TaskQuery) => void;
  /** The lanes read's answer (held through a change of list), or none yet. */
  lanes: CorpusLanesView | undefined;
  list: TaskListData;
  onLoadMore?: () => void;
  onRetryList?: () => void;
  /** The lane's newest decisions, under its open list. */
  tail?: Omit<TaskTail, 'title'> | null;
  /**
   * Counts beside the tabs that aren't facets (the pass lanes' decided and read-only tabs, GR40:
   * `corpusPass.tabCount`), by tab id; a tab with none draws its name alone.
   */
  tabCounts?: Readonly<Partial<Record<string, Count>>>;
  inspector: CorpusInspectorState;
  /** ⏎, Space or a press on a row: open it (focus follows into the inspector). */
  onOpenItem: (taskId: string) => void;
  /** Close the open task (back to the list). */
  onCloseItem?: () => void;
  now: number;
  /** A pinned zone, for stories and tests; the live page reads the reader's own. */
  timeZone?: string;
  /** The router's link for a console path (an anchor in a story). */
  linkFor: (path: string) => ReactElement;
  /** The inspector column, for the route to move focus into when a task opens. */
  inspectorRef?: RefObject<HTMLElement | null>;
  /** The handlers by lane: a story's own seam; the live page always takes the builders' registry. */
  registry?: ReadonlyMap<CorpusTaskLane, CorpusHandler>;
  className?: string;
};

/** The three columns' width tokens: below their sum, one pane at a time. */
const COLUMNS = ['--size-lanes', '--size-list', '--size-inspector'] as const;

/** Where a search is typed: the lane and its tab (typing is dropped when either moves). */
const searchPlace = (query: TaskQuery) => JSON.stringify([query.lane.id, query.tab]);

/**
 * *All*'s value in the tab row. Never `''`: Base UI's `Toggle` takes a falsy `value` for none and
 * mints an id in its place, so an `''` item never matches the group's value and never reads pressed.
 * No lane has a facet by this id, and choosing it writes no tab to the URL.
 */
const ALL_TAB = 'all';

export function CorpusTaskView({
  sidebar,
  query,
  onQueryChange,
  lanes,
  list,
  onLoadMore,
  onRetryList,
  tail = null,
  tabCounts,
  inspector,
  onOpenItem,
  onCloseItem,
  now,
  timeZone,
  linkFor,
  inspectorRef,
  registry,
  className,
}: CorpusTaskViewProps) {
  const page = useRef<HTMLDivElement>(null);
  const ownInspector = useRef<HTMLElement | null>(null);
  const pane = inspectorRef ?? ownInspector;
  const grid = useRef<HTMLTableElement>(null);
  const search = useRef<HTMLInputElement>(null);
  // The list's width is the lane's own (Duplicates' is wider), set on this page, and so is how the
  // page shares its width (Recurrence and Promotion candidates take the library's layout): a lane
  // change moves either without a resize, so the rule measures again on it.
  const library = query.lane.layout === 'library';
  const narrow = !useColumnsFit(page, COLUMNS, `${query.lane.listWidth}|${query.lane.layout}`);
  const itemOpen = inspector.kind !== 'none';
  const shown = !narrow ? 'all' : itemOpen ? 'detail' : 'list';
  const focusList = () => grid.current?.focus();
  const panes = usePaneFocus({
    page,
    shown,
    open: itemOpen,
    focusList,
    detailPane: 'detail',
  });
  const backToList = () => {
    if (narrow && onCloseItem !== undefined) {
      panes.askBack();
      onCloseItem();
      return;
    }
    focusList();
  };

  const { lane } = query;
  const figures = lanes?.lanes[lane.task];
  // A tab with no count of its own (Place names' decided statuses, B01-7c) draws no kicker.
  const counted =
    figures === undefined
      ? undefined
      : query.tab === null
        ? figures.open
        : lane.decidedTail
          ? (figures.facets[query.tab] ?? figures.open)
          : figures.facets[query.tab];
  const kicker =
    query.tab === DECIDED_TAB || counted === undefined || lanes?.pending === true
      ? null
      : LANE_COUNT[lane.task](counted, query.tab === null ? figures?.bodies : undefined);
  // A tab's count: *All*'s the lane's open count, the others' their facet's or `tabCounts`'.
  const tabCount = (tab: string | null): Count | undefined => {
    if (tabCounts === undefined || figures === undefined) return undefined;
    if (tab === null) return { count: figures.open, capped: figures.capped === true };
    const facet = figures.facets[tab];
    return facet === undefined ? tabCounts[tab] : { count: facet, capped: false };
  };
  const tabWords = (label: string, tab: string | null) => {
    const n = tabCount(tab);
    return n === undefined ? (
      label
    ) : (
      <>
        {label}
        <span data-slot="tab-count" className="ms-(--space-1_5) tabular-nums text-fg3">
          {countText(n)}
        </span>
      </>
    );
  };
  const what = LANE_WHAT[lane.task];
  const selectedId = inspector.kind === 'item' ? itemRefOf(inspector.item) : query.item;
  const setTab = (tab: TaskTab | null) => onQueryChange({ ...query, tab });

  return (
    <div
      ref={page}
      data-slot="corpus-task-page"
      data-lane={lane.id}
      data-layout={lane.layout}
      data-narrow={narrow ? '' : undefined}
      style={{ '--size-list': lane.listWidth } as CSSProperties}
      {...panes.pageProps}
      className={cn(
        // The lanes keep the console's 236 (wider than the boards' 212, the founder's call); the list
        // is the lane's own (`listWidth`: the boards' 420, Duplicates' 448), so its tabs fit one row
        // and its search hint isn't cut; the inspector takes the rest. Set here on the page (the
        // style below), as the Inbox sets its own pair, so the narrow rule (`useColumnsFit`, which
        // reads the tokens off this element) measures the same — the console's token, and the
        // library's and People's lists, stay 340. A lane in the library's layout (Recurrence,
        // Promotion candidates) turns it about: the list takes the rest, `listWidth` its least, and
        // the inspector the library's `--size-inspector` — the same three tokens, so the same rule.
        'h-full min-h-0',
        narrow
          ? 'flex flex-col overflow-x-hidden'
          : library
            ? 'grid grid-cols-[var(--size-lanes)_minmax(0,1fr)_var(--size-inspector)]'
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
        aria-label={LIST_LABEL}
        tabIndex={-1}
        onKeyDown={(event) => {
          // / goes to the search from anywhere in the list's column but a field (which types it).
          if (event.key !== '/' || event.defaultPrevented || isTextEntry(event.target as Element)) {
            return;
          }
          event.preventDefault();
          search.current?.focus();
        }}
        className={cn(
          'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line outline-none',
          narrow ? cn('flex-1', itemOpen && 'hidden') : 'border-r',
        )}
      >
        <div
          data-slot="corpus-head"
          className="flex min-w-0 shrink-0 flex-col gap-(--space-2) border-0 border-b border-solid border-line px-gutter pt-(--space-4) pb-(--space-3)"
        >
          <div className="flex min-w-0 items-end gap-(--space-3_5)">
            <h1
              data-slot="page-word"
              className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase"
            >
              {lane.label}
            </h1>
            {kicker !== null && (
              <span
                data-slot="corpus-kicker"
                className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
              >
                {kicker}
              </span>
            )}
          </div>
          {what !== null && (
            <p data-slot="corpus-what" className="m-0 truncate text-row leading-none text-fg2">
              {what}
            </p>
          )}
          {/* The zone, said once: a line of its own at the head's end, so it is never cut in the
              list's narrow column and never takes the kicker's room. */}
          <ZoneNote now={now} timeZone={timeZone} />
        </div>
        <div
          data-slot="corpus-tools"
          className="flex min-w-0 shrink-0 flex-col gap-(--space-2_5) px-gutter pt-(--space-2) pb-(--space-3)"
        >
          <TaskSearch
            q={query.q}
            place={searchPlace(query)}
            onSearch={(q) => onQueryChange({ ...query, q })}
            placeholder={SEARCH_HINT[lane.task]}
            inputRef={search}
          />
          <ToggleGroup
            aria-label="Tab"
            className="max-w-full flex-wrap gap-y-px"
            value={query.tab ?? ALL_TAB}
            onValueChange={(value) =>
              setTab(
                value === ALL_TAB
                  ? null
                  : value === DECIDED_TAB
                    ? DECIDED_TAB
                    : (lane.tabs.find((t) => t.id === value)?.id ?? null),
              )
            }
          >
            <ToggleGroupItem value={ALL_TAB}>{tabWords(lane.allLabel, null)}</ToggleGroupItem>
            {lane.tabs.map((t) => (
              <ToggleGroupItem key={t.id} value={t.id}>
                {tabWords(t.label, t.id)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        {list.pending && list.status !== 'loading' && (
          <div
            data-slot="corpus-notes"
            className="shrink-0 border-0 border-t border-solid border-line px-gutter py-(--space-3)"
          >
            <Note data-slot="corpus-pending">{LIST_PENDING}</Note>
          </div>
        )}
        <div className="flex min-h-0 flex-1 flex-col border-0 border-t border-solid border-line">
          <TaskTable
            lane={lane.task}
            label={lane.label}
            list={list}
            emptyWords={
              query.q.trim() !== '' && query.tab !== DECIDED_TAB
                ? NOTHING_MATCHES
                : isPassLane(lane.task)
                  ? passEmptyWords(lane.task, query.tab, lanes?.pass ?? null)
                  : // Place names' tabs after *Open* are its decided statuses (*Placed*, *Dismissed*).
                    query.tab === DECIDED_TAB || (!lane.decidedTail && query.tab !== null)
                    ? NOTHING_DECIDED
                    : NOTHING_OPEN
            }
            tail={tail === null ? null : { ...tail, title: DECIDED_THIS_WEEK }}
            selectedId={selectedId}
            q={query.q}
            now={now}
            onOpen={onOpenItem}
            paused={narrow && itemOpen}
            {...(lane.sortsBothWays && {
              order: {
                value: query.order,
                onChange: (order) => onQueryChange({ ...query, order }),
              },
            })}
            gridRef={grid}
            {...(onLoadMore !== undefined && { onLoadMore })}
            {...(onRetryList !== undefined && { onRetry: onRetryList })}
          />
        </div>
      </section>

      <section
        ref={pane as RefObject<HTMLElement>}
        data-pane="detail"
        aria-label={INSPECTOR_LABEL}
        tabIndex={-1}
        onKeyDown={(event) => {
          // ⇧⏎ or Esc in the inspector goes back to the list — never from a field, never from a
          // dialog, never a key already used.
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
        {/* On a phone the open page hides the list's head, and its zone note with it: said here. */}
        {narrow && itemOpen && (
          <div
            data-slot="corpus-back"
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
        <CorpusInspector
          state={inspector}
          now={now}
          {...(timeZone !== undefined && { timeZone })}
          pane={pane}
          onBack={backToList}
          linkFor={linkFor}
          narrow={narrow}
          {...(registry !== undefined && { registry })}
        />
      </section>
    </div>
  );
}

/**
 * **A Pre-Season Pass lane's empty list, in words** (B01-7d): before this season's pass has opened,
 * its open list (and Recurrence's *1 winter*, this season's computed rows) says so; a tab after the
 * first names what it holds none of; Known features' first tab is the map's record. Never an
 * all-clear (D3): each says what the record holds, not what the ice does.
 */
export function passEmptyWords(
  lane: PassLane,
  tab: string | null,
  pass: CorpusLanesView['pass'] | null,
): string {
  const opened =
    pass === null || (pass.show === 'dressed' ? pass.state === 'open' : pass.show === 'collapsed');
  if (lane === 'knownFeatures') {
    return tab === null ? NO_FEATURE_ON_MAP : PASS_TAB_EMPTY.knownFeatures.demoted;
  }
  if (tab === null || (lane === 'recurrence' && tab === 'oneWinter')) {
    if (!opened) return PASS_NOT_OPENED;
    if (tab === null) return NOTHING_OPEN;
  }
  const words = PASS_TAB_EMPTY[lane] as Record<string, string>;
  return (tab !== null ? words[tab] : undefined) ?? NOTHING_DECIDED;
}
