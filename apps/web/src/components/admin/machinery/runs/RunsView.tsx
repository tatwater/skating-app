import { type ReactNode, type RefObject, useRef } from 'react';

import { Button } from '@/components/kit/button';
import { isTextEntry } from '@/lib/keys';
import { cn } from '@/lib/utils';
import { InspectorProvider } from '../../inspector/inspectorContext';
import type { ChainStatus } from '../../reads/joinChain';
import { useColumnsFit, usePaneFocus } from '../../shell/columnsFit';
import { zoneNote } from '../../shell/timeWords';
import { ZoneNote } from '../../shell/ZoneNote';
import { BACK_TO_LIST, DETAIL_LABEL, RUNS_WORD, runsLaneWords } from '../words/machineryWords';
import { RunDetail, type RunDetailState, type RunPages } from './RunDetail';
import { RunList } from './RunList';
import type { RunListEntry } from './runRows';

/**
 * **A pipeline's runs page** — Machinery › Corpus (board 6.2) and Machinery › Enrichment (board 6.3)
 * as the console mounts them, from what the route hands it: **the lanes** (Machinery's sidebar,
 * `sidebar`), **the run list** (month dividers, the list end) and **the detail** (the open run, or
 * nothing open). The routes (`CorpusRunsRoute`, `EnrichmentRoute`) wire it to the router and Convex;
 * a story draws the same page.
 *
 * - **Corpus** (no `head`): three columns, the page word over the list (*Corpus · Runs · newest
 *   first*, the board's 310).
 * - **Enrichment** (`head`): the lanes run the page's height; beside them the head (the page word
 *   and its stats) spans the list and the detail, as Weather's does, and under it the list (*Runs ·
 *   newest first*, the board's 360) and the detail.
 *
 * - **Keys.** Tab moves between the columns; ↑↓ within the list, typing jumps; ⏎ or Space opens a
 *   run and moves focus into the detail. ⇧⏎ (or Esc) in the detail goes back to the list.
 * - **The narrow rule** (`useColumnsFit`, the console's one): below the three columns' summed widths
 *   the open run takes the page with *Back to the list*, and with none open the lanes sit over the
 *   list. Nothing scrolls sideways.
 */

export type RunsViewProps = {
  /** The lane the page lists: its slot, its words. */
  lane: 'corpus' | 'enrichment';
  sidebar: ReactNode;
  /**
   * The head spanning the list and the detail (Enrichment's); none, and the page word sits over the
   * list. A function is handed the page's narrow rule, so a head can lay its stats out two to a row
   * when the page is one pane at a time.
   */
  head?: ReactNode | ((narrow: boolean) => ReactNode);
  list: {
    entries: readonly RunListEntry[];
    status: ChainStatus;
    indexed: boolean;
  };
  onLoadMore?: () => void;
  /** The list row open in the detail (a campaign's row while one of its passes is open). */
  selectedId: string | null;
  onOpen: (id: string, from: 'keys' | 'press') => void;
  /** Close the open run (back to the list). */
  onClose?: () => void;
  detail: RunDetailState;
  /** The run pages: the route's live `CampaignView` and `RunView`, or a story's. */
  pages: RunPages;
  /** The clock the detail column's frame reads (its lock's time); the route's minute. */
  now: number;
  timeZone?: string;
  /** The detail column, for the route to move focus into when a run opens. */
  detailRef?: RefObject<HTMLElement | null>;
  className?: string;
};

/** The three columns' width tokens: below their sum, one pane at a time. */
const COLUMNS = ['--size-lanes', '--size-list', '--size-inspector'] as const;

export function RunsView({
  lane,
  sidebar,
  head,
  list,
  onLoadMore,
  selectedId,
  onOpen,
  onClose,
  detail,
  pages,
  now,
  timeZone,
  detailRef,
  className,
}: RunsViewProps) {
  const words = runsLaneWords(lane);
  const page = useRef<HTMLDivElement>(null);
  const ownDetail = useRef<HTMLElement | null>(null);
  const pane = detailRef ?? ownDetail;
  const listBox = useRef<HTMLDivElement>(null);
  const narrow = !useColumnsFit(page, COLUMNS);
  const open = detail.kind !== 'none';
  const headNode = typeof head === 'function' ? head(narrow) : head;
  const shown = !narrow ? 'all' : open ? 'detail' : 'list';
  const focusList = () => listBox.current?.focus();
  const panes = usePaneFocus({ page, shown, open, focusList, detailPane: 'detail' });
  const backToList = () => {
    if (narrow && onClose !== undefined) {
      panes.askBack();
      onClose();
      return;
    }
    focusList();
  };

  const lanes = (
    <section
      data-pane="lanes"
      aria-label="Lanes"
      className={cn(
        'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
        narrow ? cn('shrink-0 border-b', open && 'hidden') : 'border-r',
      )}
    >
      {sidebar}
    </section>
  );

  const middle = (
    <section
      data-pane="middle"
      aria-label={words.listLabel}
      className={cn(
        'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
        narrow ? cn('flex-1', open && 'hidden') : 'border-r',
      )}
    >
      {headNode === undefined ? (
        <div
          data-slot="runs-head"
          className="flex min-w-0 shrink-0 flex-wrap items-end gap-x-(--space-3_5) gap-y-(--space-2) border-0 border-b border-solid border-line px-gutter pt-(--space-4) pb-(--space-3)"
        >
          <h1
            data-slot="page-word"
            className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase"
          >
            {words.word}
          </h1>
          <span
            data-slot="runs-kicker"
            className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
          >
            {words.kicker}
          </span>
          <ZoneNote className="shrink-0 overflow-visible pb-(--space-0_5)">
            {zoneNote(now, timeZone)}
          </ZoneNote>
        </div>
      ) : (
        // Under a head that spans both columns, the list's own head is the board's *Runs · Newest
        // first* line.
        <div
          data-slot="runs-head"
          className="flex min-w-0 shrink-0 items-baseline gap-(--space-2_5) border-0 border-b border-solid border-line px-gutter py-(--space-3)"
        >
          <h2 className="m-0 text-body leading-none font-medium text-fg">{RUNS_WORD}</h2>
          <span
            data-slot="runs-kicker"
            className="min-w-0 truncate text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
          >
            {words.kicker}
          </span>
        </div>
      )}
      <RunList
        label={words.listLabel}
        entries={list.entries}
        status={list.status}
        indexed={list.indexed}
        selectedId={selectedId}
        onOpen={onOpen}
        paused={narrow && open}
        listRef={listBox}
        {...(onLoadMore !== undefined && { onLoadMore })}
      />
    </section>
  );

  const detailPane = (
    <section
      ref={pane as RefObject<HTMLElement>}
      data-pane="detail"
      aria-label={DETAIL_LABEL}
      tabIndex={-1}
      onKeyDown={(event) => {
        // ⇧⏎ or Esc in the detail goes back to the list — never from a field, never from a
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
        'relative flex min-h-0 min-w-0 flex-col overflow-hidden outline-none focus-visible:shadow-[inset_0_0_0_var(--stroke-hair)_var(--fg)]',
        shown === 'detail' ? 'flex-1' : shown === 'list' && 'hidden',
      )}
    >
      {narrow && open && onClose !== undefined && (
        <div
          data-slot="runs-back"
          className="flex shrink-0 border-0 border-b border-solid border-line px-gutter py-(--space-2)"
        >
          <Button size="xs" onClick={backToList}>
            {BACK_TO_LIST}
          </Button>
        </div>
      )}
      {/* A run page lays out its own head, scroll and action bar in this column, clipped here: the
          floating action bar's layers reach below the frame, and on a phone the page would scroll
          around the run page's own scroll. The page reads the column (its pane, and whether the
          page is one pane at a time) from the context. */}
      <InspectorProvider value={{ pane, decidedOnOpen: false, now, timeZone, narrow }}>
        <RunDetail state={detail} pages={pages} hint={words.nothingHint} />
      </InspectorProvider>
    </section>
  );

  if (headNode === undefined) {
    return (
      <div
        ref={page}
        data-slot={`machinery-${lane}-page`}
        data-narrow={narrow ? '' : undefined}
        {...panes.pageProps}
        className={cn(
          // The lanes keep the console's 236; the list is the board's 310; the detail takes the
          // rest. Set on the page, so the narrow rule measures the same.
          'h-full min-h-0 [--size-list:19.375rem]',
          narrow
            ? 'flex flex-col overflow-x-hidden'
            : 'grid grid-cols-[var(--size-lanes)_var(--size-list)_minmax(0,1fr)]',
          className,
        )}
      >
        {lanes}
        {middle}
        {detailPane}
      </div>
    );
  }

  return (
    <div
      ref={page}
      data-slot={`machinery-${lane}-page`}
      data-narrow={narrow ? '' : undefined}
      {...panes.pageProps}
      className={cn(
        // The list is the board's 360, as Weather's and Imagery's are.
        'h-full min-h-0 [--size-list:22.5rem]',
        narrow
          ? 'flex flex-col overflow-x-hidden overflow-y-auto'
          : 'grid grid-cols-[var(--size-lanes)_minmax(0,1fr)]',
        className,
      )}
    >
      {lanes}
      <div className={cn('flex min-h-0 min-w-0 flex-col', narrow && 'flex-1')}>
        <div className={cn('shrink-0', narrow && open && 'hidden')}>{headNode}</div>
        <div
          className={cn(
            'min-h-0 min-w-0 flex-1',
            narrow ? 'flex flex-col' : 'grid grid-cols-[var(--size-list)_minmax(0,1fr)]',
          )}
        >
          {middle}
          {detailPane}
        </div>
      </div>
    </div>
  );
}
