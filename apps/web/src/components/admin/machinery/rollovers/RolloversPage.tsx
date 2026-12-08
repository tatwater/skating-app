import { ROLLOVER_RECURRENCE_JOB, ROLLOVER_STANDING_JOB, type RolloverJob } from '@skating/core';
import { type ReactNode, type RefObject, useLayoutEffect, useMemo, useRef } from 'react';

import { Button } from '@/components/kit/button';
import { SkeletonText } from '@/components/kit/skeleton';
import { isTextEntry } from '@/lib/keys';
import { cn } from '@/lib/utils';

import { useColumnsFit, usePaneFocus } from '../../shell/columnsFit';
import { zoneNote } from '../../shell/timeWords';
import type { HealthCronView } from '../machineryTypes';
import { RolloversHead } from './RolloversHead';
import { Chip, RolloversList } from './RolloversList';
import type { RolloverSeasonsRead } from './rolloversModel';
import {
  detailHeadOf,
  headTilesOf,
  JOB_KEYS,
  type JobKey,
  jobRowOf,
  listRowsOf,
  rowIdOf,
  selectionOfRow,
} from './rolloversPageModel';
import type { RolloversSearch, RolloversSelection } from './rolloversSearch';
import * as R from './rolloversWords';

/**
 * **The Rollovers page's contract** (B01-8h-2): what the route (W-A, `RolloversRoute`) hands the page,
 * and the slot W-B fills from `season/` — the selected season's (or *By hand* walk's) detail body. The
 * page (W-A) owns the frame and head (its stat tiles from the summary, `seasons` and core's
 * constants), the two job rows (*Corpus standing*, *Hazard recurrence*: the countdown, the expected
 * duration and its bar, live while a walk runs, the last daily check, the runs drawer), the *By
 * season* list (This July · Next · Past · By hand) and the detail's head (season, date, badge); it
 * draws `seasonDetail` under the detail's head. The two presses (*Dry run now*, *Resume the pass*) are
 * W-B's, drawn inside `seasonDetail` and on the job rows through `presses`.
 *
 * `seasons` is `undefined` while loading and `null` when the read failed (its toast already raised):
 * nothing it held is drawn as current, and nothing reads as an empty season. `now` is the page's
 * clock, so every liveness and countdown is judged once per render on the same instant.
 *
 * - **The narrow rule** (`useColumnsFit`, the console's one): below the columns' summed widths a row
 *   chosen from the list takes the page, with *Back to the seasons*; the browser's Back closes it too
 *   (the route pushes a chosen row). Nothing scrolls sideways.
 * - **Keys**: Tab moves between the columns; ↑↓ within the list; ⏎ or Space opens a row and moves
 *   focus into the detail; ⇧⏎ (or Esc) in the detail goes back to the list.
 * - **No status-bar words of its own**: the console's keys and Machinery's lamp only.
 */
export type RolloversPageProps = {
  search: RolloversSearch;
  selection: RolloversSelection;
  now: number;
  seasons: RolloverSeasonsRead | null | undefined;
  /** Select a row of the list (the URL's `season` or `walk`). */
  onSelect: (selection: RolloversSelection) => void;
  /** Open (or close, with `null`) the runs drawer on a cron (the URL's `job`, `run`). */
  onRuns: (job: RolloversSearch['job'] | null, run?: string) => void;
  /** The selected season's or walk's detail body: W-B's `season/SeasonDetail`. */
  seasonDetail: ReactNode;
  /**
   * The presses for a job row's action cell, by job key: W-B's (`season/RolloverPresses`) —
   * `standing` *Dry run now*, `recurrence` *Resume the pass* (drawn only while the pass is stopped).
   */
  presses: { standing: ReactNode; recurrence: ReactNode };

  /** Machinery's sidebar, its lane lit. */
  sidebar: ReactNode;
  /**
   * The family's two crons from the console's one Health summary: `undefined` while it isn't in,
   * `null` when it failed with nothing held (its toast said so).
   */
  crons: readonly HealthCronView[] | null | undefined;
  /** The family's needs-a-hand and retrying counts (core's `healthCounts` over the two verdicts). */
  counts: { needsHand: number; retrying: number };
  /** Back to the list on a narrow page (the route drops the row's key). */
  onBack: () => void;
  /** The runs drawer (open on the URL's `job`). */
  drawer?: ReactNode;
  timeZone?: string;
  className?: string;
};

/** The columns: below their sum, one pane at a time. */
const COLUMNS = ['--size-lanes', '--size-list', '--size-inspector'] as const;

const JOB_OF: Record<JobKey, RolloverJob> = {
  standing: ROLLOVER_STANDING_JOB,
  recurrence: ROLLOVER_RECURRENCE_JOB,
};

export function RolloversPage({
  search,
  selection,
  now,
  seasons,
  onSelect,
  onRuns,
  seasonDetail,
  presses,
  sidebar,
  crons,
  counts,
  onBack,
  drawer,
  timeZone,
  className,
}: RolloversPageProps) {
  const root = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLElement | null>(null);
  const listBox = useRef<HTMLElement | null>(null);
  const narrow = !useColumnsFit(root, COLUMNS);
  // A row chosen (the URL names a season or a walk): on a narrow page its detail takes it.
  const open = search.season !== undefined || search.walk !== undefined;
  const shown = !narrow ? 'all' : open ? 'detail' : 'list';
  const focusList = () => listBox.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus();
  const panes = usePaneFocus({ page: root, shown, open, focusList, detailPane: 'detail' });
  // A row opened from the list takes focus into its detail; on a narrow page it waits for it.
  const focusDetail = useRef(false);
  useLayoutEffect(() => {
    if (!focusDetail.current || shown === 'list') return;
    focusDetail.current = false;
    pane.current?.focus({ preventScroll: true });
  }, [shown]);
  const backToList = () => {
    if (narrow) {
      panes.askBack();
      onBack();
      return;
    }
    focusList();
  };
  const hideForDetail = narrow && open;

  const rows = useMemo(
    () =>
      JOB_KEYS.map((key) =>
        jobRowOf(key, {
          seasons,
          cron: crons == null ? crons : (crons.find((c) => c.job === JOB_OF[key]) ?? null),
          now,
          ...(timeZone !== undefined && { timeZone }),
        }),
      ),
    [seasons, crons, now, timeZone],
  );
  const tiles = useMemo(() => headTilesOf({ seasons, crons, now }), [seasons, crons, now]);
  const listRows = useMemo(
    () => (seasons == null ? seasons : listRowsOf(seasons, now, timeZone)),
    [seasons, now, timeZone],
  );
  const head = detailHeadOf(seasons, selection, now, timeZone);

  return (
    <div
      ref={root}
      data-slot="rollovers-page"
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
        <RolloversHead
          counts={counts}
          tiles={tiles}
          zone={zoneNote(now, timeZone)}
          rows={rows}
          onRuns={(key) => onRuns(JOB_OF[key])}
          presses={presses}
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
            aria-label={R.LIST_LABEL}
            className={cn(
              'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
              narrow ? cn('flex-1', open && 'hidden') : 'border-r',
            )}
          >
            <RolloversList
              rows={listRows}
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
          </section>
          <section
            ref={pane as RefObject<HTMLElement>}
            data-pane="detail"
            aria-label={R.DETAIL_LABEL}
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
                  {R.BACK_TO_LIST}
                </Button>
              </div>
            )}
            {/* The list alone on a narrow page: no detail drawn behind it, so nothing reads for it. */}
            {shown === 'list' ? null : (
              <>
                <div
                  data-slot="detail-head"
                  className="flex shrink-0 flex-wrap items-center gap-x-(--space-3) gap-y-(--space-1_5) border-0 border-b border-solid border-line px-gutter py-(--space-3_5)"
                >
                  <h2
                    data-slot="detail-title"
                    className="m-0 min-w-[min(100%,14rem)] flex-1 truncate text-disp leading-none font-semibold tracking-[0.08em] text-fg uppercase"
                  >
                    {head.title}
                  </h2>
                  {head.date !== '' && (
                    <span
                      data-slot="detail-date"
                      className="shrink-0 font-(family-name:--family-mono) text-kick leading-none tracking-micro whitespace-nowrap text-fg3 uppercase"
                    >
                      {head.date}
                    </span>
                  )}
                  {head.badge !== null && <Chip chip={head.badge} slot="detail-badge" />}
                </div>
                {seasons === undefined ? (
                  <div
                    aria-busy="true"
                    data-slot="season-detail-loading"
                    className="flex flex-col gap-(--space-3) px-gutter pt-(--space-4)"
                  >
                    <SkeletonText className="text-stat" width="40%" />
                    <SkeletonText className="text-body" width="70%" />
                  </div>
                ) : seasons === null ? null : (
                  // W-B's body: the season's stats, its standing and recurrence, the gates. A flex
                  // column under the head, so the body (its own scroll column) fills the pane.
                  <div
                    data-slot="season-detail-pane"
                    className="flex min-h-0 flex-1 flex-col overflow-hidden"
                  >
                    {seasonDetail}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </div>
      {drawer}
    </div>
  );
}
