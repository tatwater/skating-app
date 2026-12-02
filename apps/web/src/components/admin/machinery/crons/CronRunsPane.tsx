import { useState } from 'react';

import { useTickingNow } from '../../body/tabs/tabParts';
import { type CronRunsDrawerProps, LiveCronRunLog, useCronRunsRead } from './CronRunsDrawer';
import {
  type CronRunsEmptyLabels,
  type CronRunsFilterView,
  CronRunsPaneView,
} from './CronRunsView';

/**
 * **A cron's runs in place, wired** (board 6.5's *Runs*, in the Weather page's detail pane) — the
 * drawer's list without the sheet: the same read (`useCronRunsRead`: `runsPage`, 25 a page as a
 * chain of cursor pages), the same rows, chained runs and open logs (`LiveCronRunLog`, live while
 * the chain is open), the same toasts. It reads its cron's runs only; no tabs, no strip (the board
 * draws neither). Older runs load as the list's end comes into view.
 *
 * It takes the drawer's customizations by the same names, so a page passes one set to both; the
 * pane draws no tabs, so `labelOf` and `jobHeadlineOf` have nothing to name here.
 */

export type CronRunsPaneProps = Pick<
  CronRunsDrawerProps,
  'labelOf' | 'columnsOf' | 'headlineOf' | 'jobHeadlineOf' | 'footOf' | 'countLabels' | 'timeZone'
> & {
  /** The cron's registered name. */
  job: string;
  /** Which runs the list starts on: every run, or the failed ones. *All* otherwise. */
  runs?: 'all' | 'failed';
  /** Draw the filter's toggle (*All*, *Did something*, *Failed*); the board's pane has none. */
  filters?: boolean;
  /** The section's title; *Runs* otherwise. */
  title?: string;
  /** A run the page names (the Weather page's `?run=`): its log starts open. */
  openRun?: string;
  /** A phone's pane: one column for the run, its outcome wrapping under its time. */
  narrow?: boolean;
  /** What an empty list says, by filter. */
  emptyLabel?: CronRunsEmptyLabels;
  className?: string;
};

export function CronRunsPane({
  job,
  runs: startOn = 'all',
  filters = false,
  title,
  openRun,
  narrow,
  emptyLabel,
  columnsOf,
  headlineOf,
  footOf,
  countLabels,
  timeZone,
  className,
}: CronRunsPaneProps) {
  // The filter starts over whenever the cron or the page's choice changes.
  const [chosen, setChosen] = useState<{ key: string; filter: CronRunsFilterView }>({
    key: `${job}:${startOn}`,
    filter: startOn,
  });
  const key = `${job}:${startOn}`;
  const filter = chosen.key === key ? chosen.filter : startOn;
  const now = useTickingNow(1_000);
  const read = useCronRunsRead(job, filter, true);
  return (
    <CronRunsPaneView
      key={job}
      {...(title !== undefined && { title })}
      filter={filter}
      onFilterChange={(f) => setChosen({ key, filter: f })}
      filters={filters}
      runs={read.rows}
      status={read.status}
      onLoadMore={read.loadMore}
      {...(columnsOf !== undefined && { columns: columnsOf(job) })}
      {...(headlineOf !== undefined && { headlineOf })}
      {...(countLabels !== undefined && { countLabels })}
      logFor={(run, label) => (
        <LiveCronRunLog key={run.id} run={run} label={label} timeZone={timeZone} />
      )}
      foot={footOf?.(job)}
      {...(openRun !== undefined && { openRun })}
      {...(narrow !== undefined && { narrow })}
      {...(emptyLabel !== undefined && { emptyLabel })}
      now={now}
      {...(timeZone !== undefined && { timeZone })}
      {...(className !== undefined && { className })}
    />
  );
}
