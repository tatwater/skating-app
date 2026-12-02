import { useState } from 'react';

import { CronRunLog } from './CronRunLog';
import {
  type CronRunsColumn,
  type CronRunsEmptyLabels,
  type CronRunsFilterView,
  CronRunsPaneView,
} from './CronRunsView';
import { isOpenChain } from './cronChain';
import { APPEND_RUNS, chainLines } from './cronChainFixtures';
import { NOW, runLines, ZONE } from './cronFixtures';
import type { CronRunRow, WeatherRunView } from './cronViews';

/**
 * **The runs in place on the boards' fixtures** (story support only): the pane view with its filter
 * and open logs held as the wired pane holds them, the read's *Failed* filter applied to the fixture
 * runs as the server applies it (failed only), and each run's log from the fixtures — a chained
 * run's kept lines (the middle of a long one left out), any other run's as the drawer's stories draw
 * them.
 */

/** Board 6.5's columns for the append: what it stored, and what it cost. */
export const APPEND_COLUMNS: readonly CronRunsColumn[] = [
  { key: 'cellsStored', label: 'Cells' },
  { key: 'weighted', label: 'Wtd calls' },
];

export type CronPaneBoardProps = {
  runs?: readonly CronRunRow[] | 'loading';
  columns?: readonly CronRunsColumn[];
  filter?: CronRunsFilterView;
  filters?: boolean;
  countLabels?: Readonly<Record<string, string>>;
  /** A phone's pane: the narrow layout. */
  narrow?: boolean;
  emptyLabel?: CronRunsEmptyLabels;
  now?: number;
  className?: string;
};

const isChained = (run: CronRunRow): run is WeatherRunView =>
  run.chain !== undefined && run.chain !== null && run.causes !== undefined;

export function CronPaneBoard({
  runs: all = APPEND_RUNS,
  columns = APPEND_COLUMNS,
  filter: initialFilter = 'all',
  filters = false,
  countLabels,
  narrow,
  emptyLabel,
  now = NOW,
  className,
}: CronPaneBoardProps) {
  const [filter, setFilter] = useState<CronRunsFilterView>(initialFilter);
  const loaded = all === 'loading' ? undefined : all;
  const runs = filter === 'failed' ? loaded?.filter((r) => r.outcome === 'failed') : loaded;
  return (
    <CronRunsPaneView
      filter={filter}
      onFilterChange={setFilter}
      filters={filters}
      runs={runs}
      status={runs === undefined ? 'loading' : 'done'}
      onLoadMore={() => {}}
      columns={columns}
      {...(countLabels !== undefined && { countLabels })}
      {...(narrow !== undefined && { narrow })}
      {...(emptyLabel !== undefined && { emptyLabel })}
      logFor={(run, label) => (
        <CronRunLog
          lines={isChained(run) ? chainLines(run) : runLines(run)}
          more={false}
          failed={run.outcome === 'failed' || run.outcome === 'killed'}
          live={isOpenChain(run)}
          linesDropped={run.chain?.linesDropped ?? 0}
          label={label}
          timeZone={ZONE}
          onCopy={() => {}}
        />
      )}
      now={now}
      timeZone={ZONE}
      {...(className !== undefined && { className })}
    />
  );
}
