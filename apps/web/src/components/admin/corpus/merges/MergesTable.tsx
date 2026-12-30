import {
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Avatar } from '@/components/kit/avatar';
import { ListEnd } from '@/components/kit/list-end';
import { RetryNote } from '@/components/kit/retry-note';
import { SkeletonText } from '@/components/kit/skeleton';
import { Table, TableCell, TableHead, TableRow } from '@/components/kit/table';
import { PersonName, personNameClass } from '@/components/PersonName';
import { KEYS_PASS_THROUGH } from '@/lib/keys';
import { useLoadAhead } from '@/lib/loadAhead';
import { cn } from '@/lib/utils';

import type { ChainStatus } from '../../reads/joinChain';
import {
  lakeName,
  type MergeView,
  overlapPct,
  stateCell,
  subAreaOf,
  typesLine,
  whenCell,
} from './mergesModel';
import { MERGES_WORDS as W } from './mergesWords';

/**
 * **The season's merges, as a list** (Co2, the board's middle column): a real table under three heads
 * — *Hazard* (the lake, its sub-area, the type or types, the overlap), *State* (merged with its
 * confirms, or unmerged and by whom), *Merged* (the day, the clock under it) — newest first, the
 * server's order. One grid, one tab stop, the cursor as `aria-activedescendant`, as the task lanes'
 * (`TaskTable`): ↑↓ Home End move, ⏎ or Space or a press opens. Pages arrive as it scrolls.
 *
 * The state tabs filter what a page read, so a page may add no row: the load-ahead asks again on
 * every page landed (`pages`), not on the rows' count, or a run of empty pages would stall it.
 */

export type MergeListData = {
  status: ChainStatus;
  rows: readonly MergeView[];
  /** How many pages have landed: the load-ahead looks again on each. */
  pages: number;
  retryPending?: boolean;
};

export type MergesTableProps = {
  list: MergeListData;
  /** The end tab's words when no row is in. */
  emptyWords: string;
  selectedId: string | null;
  onOpen: (actionId: string) => void;
  onLoadMore?: () => void;
  onRetry?: () => void;
  /** The list is hidden (a phone's open merge): it asks for no page. */
  paused?: boolean;
  timeZone?: string;
  gridRef?: RefObject<HTMLTableElement | null>;
  className?: string;
};

const COLUMN_STATE = '6rem';
const COLUMN_MERGED = '7.5rem';

export function MergesTable({
  list,
  emptyWords,
  selectedId,
  onOpen,
  onLoadMore,
  onRetry,
  paused = false,
  timeZone,
  gridRef,
  className,
}: MergesTableProps) {
  const base = useId();
  const rowId = (id: string) => `${base}-${id}`;
  const scroller = useRef<HTMLDivElement | null>(null);
  const { rows } = list;
  const loading = list.status === 'loading' || list.status === 'unread';
  const [cursorId, setCursorId] = useState<string | null>(null);
  useEffect(() => {
    if (selectedId !== null) setCursorId(selectedId);
  }, [selectedId]);
  const cursor = rows.findIndex((r) => r.actionId === cursorId);
  const scrollToCursor = useRef(false);
  useLayoutEffect(() => {
    if (!scrollToCursor.current || cursor < 0) return;
    scrollToCursor.current = false;
    document
      .getElementById(rowId(rows[cursor]?.actionId ?? ''))
      ?.scrollIntoView?.({ block: 'nearest' });
  });
  const maybeLoadMore = useLoadAhead(
    scroller,
    !paused && list.status === 'more',
    onLoadMore,
    list.pages,
  );

  const moveTo = (index: number) => {
    const row = rows[index];
    if (row === undefined) return;
    scrollToCursor.current = true;
    setCursorId(row.actionId);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (rows.length === 0) return;
    const at = cursor;
    const step = (to: number) => {
      event.preventDefault();
      moveTo(Math.max(0, Math.min(rows.length - 1, to)));
    };
    if (event.key === 'ArrowDown') return step(at < 0 ? 0 : at + 1);
    if (event.key === 'ArrowUp') return step(at < 0 ? 0 : at - 1);
    if (event.key === 'Home') return step(0);
    if (event.key === 'End') return step(rows.length - 1);
    if (event.key === 'Enter' || event.key === ' ') {
      // ⇧⏎ is the page's (back to the list), never an open.
      if (at < 0 || event.shiftKey) return;
      event.preventDefault();
      if (event.repeat) return;
      onOpen((rows[at] as MergeView).actionId);
    }
  };
  // Focus from the keyboard lands on the open merge's row, else where it was, else the first.
  const pressing = useRef(false);
  const onFocus = (event: FocusEvent<HTMLTableElement>) => {
    const pressed = pressing.current;
    pressing.current = false;
    if (pressed || rows.length === 0 || event.target !== event.currentTarget) return;
    const opened = rows.findIndex((r) => r.actionId === selectedId);
    if (opened >= 0) return moveTo(opened);
    if (cursor >= 0) return;
    moveTo(0);
  };

  const done = list.status === 'done';
  const endWords = done
    ? rows.length === 0
      ? emptyWords
      : W.endAll(rows.length)
    : list.status === 'more' || list.status === 'fetching'
      ? W.loadingMore
      : null;
  const colgroup = (
    <colgroup>
      <col />
      <col style={{ width: COLUMN_STATE }} />
      <col style={{ width: COLUMN_MERGED }} />
    </colgroup>
  );

  return (
    <div data-slot="merges-table" className={cn('flex min-h-0 flex-1 flex-col', className)}>
      <div className="overflow-hidden [scrollbar-gutter:stable]">
        <Table aria-hidden className="table-fixed">
          {colgroup}
          <thead>
            <tr>
              <TableHead sticky={false} className="pt-(--space-3)">
                {W.headHazard}
              </TableHead>
              <TableHead sticky={false} className="pt-(--space-3)">
                {W.headState}
              </TableHead>
              <TableHead sticky={false} className="pt-(--space-3)">
                {W.headMerged}
              </TableHead>
            </tr>
          </thead>
        </Table>
      </div>
      <div
        ref={scroller}
        data-slot="merges-scroll"
        className="min-h-0 flex-1 overflow-y-auto pb-(--space-14) [scrollbar-gutter:stable]"
        onScroll={maybeLoadMore}
      >
        <Table
          ref={gridRef}
          role="grid"
          aria-label={W.listLabel}
          aria-busy={loading || undefined}
          aria-rowcount={done ? rows.length : -1}
          aria-activedescendant={cursor >= 0 ? rowId(rows[cursor]?.actionId ?? '') : undefined}
          tabIndex={0}
          data-slot="merges-grid"
          {...{ [KEYS_PASS_THROUGH]: '' }}
          onKeyDown={onKeyDown}
          onFocus={onFocus}
          className="table-fixed outline-none focus-visible:shadow-[inset_0_0_0_var(--stroke-hair)_var(--fg)]"
        >
          {colgroup}
          <tbody>
            {loading
              ? Array.from({ length: 4 }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a placeholder is its index
                  <TableRow key={i} aria-hidden="true" data-skeleton="">
                    <TableCell>
                      <SkeletonText width="70%" className="text-row" />
                      <SkeletonText width="50%" className="text-assist" />
                    </TableCell>
                    <TableCell>
                      <SkeletonText width="80%" className="text-assist" />
                    </TableCell>
                    <TableCell>
                      <SkeletonText width="80%" className="text-assist" />
                    </TableCell>
                  </TableRow>
                ))
              : rows.map((row, index) => (
                  <MergeRow
                    key={row.actionId}
                    id={rowId(row.actionId)}
                    row={row}
                    index={index}
                    cursor={index === cursor}
                    selected={row.actionId === selectedId}
                    timeZone={timeZone}
                    onPress={() => {
                      pressing.current = true;
                    }}
                    onOpen={() => {
                      setCursorId(row.actionId);
                      onOpen(row.actionId);
                    }}
                  />
                ))}
            {!loading && endWords !== null && (
              // biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: the list's end tab, never a row the cursor reaches
              <tr role="presentation" data-slot="merges-end-row">
                <td colSpan={3} className="p-0">
                  <ListEnd data-slot="merges-end" data-status={list.status}>
                    {endWords}
                  </ListEnd>
                </td>
              </tr>
            )}
          </tbody>
        </Table>
        {/* Mounted in every state, so a failure's words are announced as they come. */}
        <RetryNote
          data-slot="merges-list-error"
          className="px-gutter pt-(--space-3) empty:p-0"
          onRetry={onRetry}
          pending={list.retryPending === true}
        >
          {list.status === 'error' ? W.listFailed : null}
        </RetryNote>
      </div>
    </div>
  );
}

function MergeRow({
  id,
  row,
  index,
  cursor,
  selected,
  timeZone,
  onPress,
  onOpen,
}: {
  id: string;
  row: MergeView;
  index: number;
  cursor: boolean;
  selected: boolean;
  timeZone?: string | undefined;
  onPress: () => void;
  onOpen: () => void;
}) {
  const sub = subAreaOf(row);
  const pct = overlapPct(row.overlap);
  const state = stateCell(row);
  const when = whenCell(row.mergedAt, timeZone);
  return (
    <TableRow
      id={id}
      role="row"
      aria-selected={selected}
      aria-rowindex={index + 1}
      data-cursor={cursor ? '' : undefined}
      data-state={row.state.kind}
      clickable
      selected={selected}
      tabIndex={-1}
      onMouseDown={onPress}
      onClick={onOpen}
      className="align-top data-cursor:in-focus-visible:bg-lift-05"
    >
      <TableCell role="gridcell" className="align-top">
        <span className="flex min-w-0 flex-col gap-(--space-0_5)">
          <span data-slot="merge-lake" className="truncate font-medium text-fg">
            {lakeName(row)}
          </span>
          {sub !== null && <span className="truncate text-assist text-fg2">{sub}</span>}
          <span data-slot="merge-hazard" className="text-assist leading-snug">
            <span className="text-bad">{typesLine(row)}</span>
            <span className="text-fg3">
              {' · '}
              {pct === null ? W.overlapNotRecorded : W.overlap(pct)}
            </span>
          </span>
        </span>
      </TableCell>
      <TableCell role="gridcell" className="align-top">
        <span data-slot="merge-state" className="flex min-w-0 flex-col gap-(--space-0_5)">
          <span>{state.word}</span>
          {state.by !== null ? (
            // The lockup's small size, its circle from the full name (the inspector's initials) and
            // its words the first name the column has room for.
            <span
              data-slot="merge-state-by"
              className="inline-flex min-w-0 items-center gap-(--space-2) text-assist leading-list whitespace-nowrap"
            >
              <Avatar
                name={state.by.name}
                src={state.by.profileImageUrl}
                size="sm"
                aria-hidden="true"
                className={cn('self-center', personNameClass)}
              />
              <PersonName className="min-w-0 truncate text-fg2">{state.line}</PersonName>
            </span>
          ) : (
            <span className="truncate text-assist text-fg3">{state.line}</span>
          )}
        </span>
      </TableCell>
      <TableCell role="gridcell" mono className="align-top">
        <span className="flex flex-col gap-(--space-0_5)">
          <span className="whitespace-nowrap">{when.day}</span>
          <span className="text-fg3">{when.time}</span>
        </span>
      </TableCell>
    </TableRow>
  );
}
