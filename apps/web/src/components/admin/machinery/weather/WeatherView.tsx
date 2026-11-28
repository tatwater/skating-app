import { type ReactNode, type RefObject, useRef } from 'react';

import { Button } from '@/components/kit/button';
import { RetryNote } from '@/components/kit/retry-note';
import { SkeletonText } from '@/components/kit/skeleton';
import { isTextEntry } from '@/lib/keys';
import { cn } from '@/lib/utils';

import { useColumnsFit, usePaneFocus } from '../../shell/columnsFit';
import { WeatherCronList } from './WeatherCronList';
import { WeatherHead } from './WeatherHead';
import type { MeterFacts, SentinelFacts, WeatherCronView, WeatherPageView } from './weatherModel';
import * as W from './weatherWords';

/**
 * **Machinery › Weather** (board 6.5) as the console mounts it, from what the route hands it. The
 * lanes (Machinery's sidebar) run the page's height; beside them the head (the page word and the
 * five stats) spans the rest, and under it **the seven crons** (the list, 360, the board's) and
 * **the selected cron's detail**, the floating bar at the detail's foot.
 *
 * - **Keys.** Tab moves between the columns; ↑↓ within the list; ⏎ or Space opens a cron and moves
 *   focus into the detail; ⇧⏎ (or Esc) in the detail goes back to the list.
 * - **The narrow rule** (`useColumnsFit`, the console's one): below the columns' summed widths a
 *   cron chosen from the list takes the page with *Back to the crons*. Nothing scrolls sideways.
 */

export type WeatherPageState =
  | { kind: 'loading' }
  | { kind: 'failed'; retry: () => void; retrying: boolean }
  | { kind: 'view'; view: WeatherPageView };

export type WeatherViewProps = {
  sidebar: ReactNode;
  page: WeatherPageState;
  meter: MeterFacts;
  sentinels: SentinelFacts;
  /** The selected cron (the URL's, else the most urgent). */
  selected: WeatherCronView | null;
  /** A cron was chosen from the list (not the default): on a narrow page, the detail takes it. */
  chosen: boolean;
  onOpen: (job: WeatherCronView['job']) => void;
  onBack?: () => void;
  /** The detail for the selected cron (with its log, runs and bar). */
  detail: (cron: WeatherCronView) => ReactNode;
  now: number;
  timeZone?: string;
  detailRef?: RefObject<HTMLElement | null>;
  className?: string;
};

/** The columns: below their sum, one pane at a time. */
const COLUMNS = ['--size-lanes', '--size-list', '--size-inspector'] as const;

export function WeatherView({
  sidebar,
  page,
  meter,
  sentinels,
  selected,
  chosen,
  onOpen,
  onBack,
  detail,
  now,
  timeZone,
  detailRef,
  className,
}: WeatherViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const ownDetail = useRef<HTMLElement | null>(null);
  const pane = detailRef ?? ownDetail;
  const listBox = useRef<HTMLDivElement>(null);
  const narrow = !useColumnsFit(root, COLUMNS);
  const open = chosen && selected !== null;
  const shown = !narrow ? 'all' : open ? 'detail' : 'list';
  const focusList = () => listBox.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus();
  const panes = usePaneFocus({ page: root, shown, open, focusList, detailPane: 'detail' });
  const backToList = () => {
    if (narrow && onBack !== undefined) {
      panes.askBack();
      onBack();
      return;
    }
    focusList();
  };

  return (
    <div
      ref={root}
      data-slot="machinery-weather-page"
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
          narrow ? cn('shrink-0 border-b', open && 'hidden') : 'border-r',
        )}
      >
        {sidebar}
      </section>

      <div className={cn('flex min-h-0 min-w-0 flex-col', narrow && 'flex-1')}>
        {page.kind !== 'view' ? (
          <PageFrame page={page} />
        ) : (
          <>
            <WeatherHead
              page={page.view}
              meter={meter}
              sentinels={sentinels}
              now={now}
              {...(timeZone !== undefined && { timeZone })}
              narrow={narrow}
              className={cn(narrow && open && 'hidden')}
            />
            <div
              className={cn(
                'min-h-0 min-w-0 flex-1',
                narrow ? 'flex flex-col' : 'grid grid-cols-[var(--size-list)_minmax(0,1fr)]',
              )}
            >
              <section
                ref={listBox}
                data-pane="middle"
                aria-label={W.LIST_LABEL}
                className={cn(
                  'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
                  narrow ? cn('flex-1', open && 'hidden') : 'border-r',
                )}
              >
                <WeatherCronList
                  page={page.view}
                  selected={selected?.job ?? null}
                  onOpen={(job) => {
                    onOpen(job);
                    pane.current?.focus();
                  }}
                  now={now}
                  {...(timeZone !== undefined && { timeZone })}
                />
              </section>
              <section
                ref={pane as RefObject<HTMLElement>}
                data-pane="detail"
                aria-label={W.DETAIL_LABEL}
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
                {narrow && open && onBack !== undefined && (
                  <div className="flex shrink-0 border-0 border-b border-solid border-line px-gutter py-(--space-2)">
                    <Button size="xs" onClick={backToList}>
                      {W.BACK_TO_LIST}
                    </Button>
                  </div>
                )}
                {selected === null ? <NothingRecorded /> : detail(selected)}
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function NothingRecorded() {
  return (
    <div
      data-slot="weather-none"
      className="flex flex-col gap-(--space-2) px-gutter pt-(--space-7)"
    >
      <p className="m-0 text-body leading-body font-medium text-fg1">{W.NOTHING_RECORDED}</p>
      <p className="m-0 text-assist leading-list text-fg3">{W.NOTHING_RECORDED_HINT}</p>
    </div>
  );
}

/** The page before its read lands, or when it failed. */
function PageFrame({ page }: { page: Exclude<WeatherPageState, { kind: 'view' }> }) {
  if (page.kind === 'loading') {
    return (
      <div
        data-slot="weather-loading"
        aria-busy="true"
        className="flex flex-col gap-(--space-3) px-gutter pt-(--space-4)"
      >
        <SkeletonText className="text-disp" width="20%" />
        <SkeletonText className="text-body" width="60%" />
      </div>
    );
  }
  return (
    <RetryNote
      data-slot="weather-error"
      className="px-gutter pt-(--space-4)"
      onRetry={page.retry}
      pending={page.retrying}
    >
      {W.PAGE_FAILED}
    </RetryNote>
  );
}
