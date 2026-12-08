/**
 * Story support: Machinery › Analytics at board 6.8's size (1440 × 2120, or a phone's 360) inside the
 * console's frame, drawn through the page's own view, model and spec from the fixtures — the crons
 * through the scaffold's own model and detail, their runs through the runs pane's view over the
 * fixture runs, the rollup's press through the scaffold's bar over a stand-in for Health's write,
 * and a failed read through the route's own words and toast keys. The URL's search is held in
 * state, so a story can be driven like the page. *What we track* and the *By hand* details are W-B's
 * panes, drawn in their slots through their views over W-B's fixtures (`tracking/trackingBoard`).
 * Story-only; nothing in the app imports it.
 */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowUpRightFromSquare,
  faEngine,
  faInbox,
  faMapLocationDot,
  faTachographDigital,
  faUsers,
} from '@fortawesome/sharp-light-svg-icons';
import { ANALYTICS_ROLLUP_JOB, type AnalyticsJob } from '@skating/core';
import { useEffect, useMemo, useRef, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { RailViewer } from '@/components/kit/rail-item';
import { Toaster } from '@/components/kit/toast';
import { SearchTrigger, SeasonTape } from '@/components/kit/top-bar-parts';
import type { GoLetter } from '@/lib/keys';
import { OverviewLamp } from '../../overview/overviewStatus';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { CronRunLog } from '../crons/CronRunLog';
import { useFailureToast } from '../crons/CronRunsDrawer';
import { type CronRunsFilterView, CronRunsPaneView } from '../crons/CronRunsView';
import { dayClock } from '../crons/cronFormat';
import type { CronRunView } from '../crons/cronViews';
import { FamilyActionBar } from '../family/FamilyActionBar';
import { FamilyCronDetail, NothingToDoYet } from '../family/FamilyCronDetail';
import {
  countLabelsOf,
  type FamilyDaysRead,
  type FamilyTodayRead,
  familyCountsOf,
  familyCronsOf,
  familyGroupsOf,
  runColumnsOf as familyRunColumnsOf,
  familyRunHeadline,
  nothingToDoYet,
} from '../family/familyModel';
import * as F from '../family/familyWords';
import type { HealthWrites } from '../health/useHealthWrites';
import { laneOfFamily, MachineryLanes } from '../MachineryLanes';
import type { HealthSummaryView } from '../machineryTypes';
import { AnalyticsPage } from './AnalyticsPage';
import {
  ANALYTICS_DAYS,
  ANALYTICS_SUMMARY,
  ANALYTICS_TODAY,
  analyticsLogOf,
  cronRunsOf,
  NOW,
  QUIET_CATALOG,
  QUIET_RUNS,
  ZONE,
} from './analyticsFixtures';
import {
  type AnalyticsCatalogRead,
  byHandRowsOf,
  headTilesOf,
  type RollupLinksRead,
  rollupPartRowsOf,
  rollupRunFactsOf,
  rollupRunHeadline,
  trackingRowOf,
} from './analyticsModel';
import { type AnalyticsSearch, searchOfSelection, selectionOf } from './analyticsSearch';
import { analyticsSpecOf } from './analyticsSpec';
import * as A from './analyticsWords';
import {
  BoardByHandPane,
  type BoardHistory,
  BoardTrackingPane,
  type BoardTrend,
} from './tracking/trackingBoard';

const MODES: ReadonlyArray<{ key: GoLetter; name: string; icon: typeof faInbox }> = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
];

export type AnalyticsBoardProps = {
  summary?: HealthSummaryView;
  /** The summary not in yet. */
  loading?: boolean;
  catalog?: AnalyticsCatalogRead;
  days?: FamilyDaysRead;
  today?: FamilyTodayRead;
  /** The rollup's runs, newest first. */
  rollupRuns?: readonly CronRunView[];
  /** An older run's parts, as `links` answers for the run the URL names. */
  olderLinks?: RollupLinksRead;
  /** The client-signal prune's newest run cut off. */
  pruneCutOff?: boolean;
  /** One of the page's reads failed: its toast, and nothing of it drawn as current. */
  failed?: 'catalog' | 'links';
  /** The URL at the start. */
  initialSearch?: AnalyticsSearch;
  /** A viewer with `machinery.crons` (Health's press on the rollup). */
  canCrons?: boolean;
  /** How the open metric's 14 days answer (W-B's board: the fixtures, on their way, or failed). */
  trend?: BoardTrend;
  /** How the 3DHP catalog's releases answer (W-B's board). */
  history?: BoardHistory;
  now?: number;
  className?: string;
};

function Toasts({ failed }: { failed: AnalyticsBoardProps['failed'] }) {
  // Said once the dock is listening (its queue drops a toast added before it subscribes).
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFailureToast(
    docked && failed === 'catalog' ? FAILED_READ : null,
    A.CATALOG_FAILED,
    'analytics-catalog',
  );
  useFailureToast(
    docked && failed === 'links' ? FAILED_READ : null,
    A.LINKS_FAILED,
    'analytics-links',
  );
  return null;
}

/** Health's press, stood in: it lands. */
const BOARD_WRITES: HealthWrites = { runNow: async () => true };

function BoardRuns({
  job,
  runs: all,
  columns,
  labels,
  narrow,
  openRun,
  now,
}: {
  job: AnalyticsJob;
  runs: readonly CronRunView[];
  columns: readonly { key: string; label: string }[];
  labels: Record<string, string>;
  narrow: boolean;
  openRun?: string;
  now: number;
}) {
  const [filter, setFilter] = useState<CronRunsFilterView>('all');
  const runs =
    filter === 'failed' ? all.filter((r) => r.outcome === 'failed' || r.outcome === 'killed') : all;
  return (
    <CronRunsPaneView
      filters
      filter={filter}
      onFilterChange={setFilter}
      runs={runs}
      status="done"
      onLoadMore={() => {}}
      columns={columns}
      narrow={narrow}
      emptyLabel={F.EMPTY_RUNS}
      headlineOf={(r) =>
        job === ANALYTICS_ROLLUP_JOB ? rollupRunHeadline(r) : familyRunHeadline(r, labels)
      }
      countLabels={labels}
      logFor={(run, label) => (
        <CronRunLog
          lines={analyticsLogOf(run)}
          more={false}
          failed={run.outcome === 'failed' || run.outcome === 'killed'}
          label={label}
          timeZone={ZONE}
        />
      )}
      {...(openRun !== undefined && { openRun })}
      now={now}
      timeZone={ZONE}
    />
  );
}

export function AnalyticsBoard({
  summary = ANALYTICS_SUMMARY,
  loading = false,
  catalog: catalogIn = QUIET_CATALOG,
  days = ANALYTICS_DAYS,
  today = ANALYTICS_TODAY,
  rollupRuns = QUIET_RUNS,
  olderLinks,
  pruneCutOff = false,
  failed,
  initialSearch = {},
  canCrons = true,
  trend = 'view',
  history,
  now = NOW,
  className = 'h-[132.5rem] w-[90rem]',
}: AnalyticsBoardProps) {
  const [search, setSearch] = useState<AnalyticsSearch>(initialSearch);
  const selection = selectionOf(search);
  const pane = useRef<HTMLElement | null>(null);
  const catalog = failed === 'catalog' ? undefined : catalogIn;
  // The run the URL names, when it is an older one: its parts as `links` would answer.
  const named = rollupRuns.find((r) => r.id === search.run);
  const older =
    named !== undefined && named.startedAt !== catalog?.lastRollup?.startedAt ? named : undefined;
  const links =
    older !== undefined
      ? failed === 'links'
        ? undefined
        : olderLinks
      : catalog === undefined
        ? undefined
        : catalog.lastRollup;
  const facts = links == null ? undefined : rollupRunFactsOf(links);
  const inputs = {
    catalog,
    rollup: facts,
    rollupRun:
      facts === undefined ? undefined : rollupRuns.find((r) => r.startedAt === facts.startedAt),
    parts: links === undefined ? undefined : links === null ? null : rollupPartRowsOf(links),
    partsMore: links?.more ?? false,
  };
  const spec = analyticsSpecOf({ ...inputs, partsTitle: A.PARTS_TITLE });
  const data = useMemo(() => {
    const crons = familyCronsOf(
      spec,
      summary.crons.filter((c) => c.family === 'analytics'),
      days,
      today,
      now,
      ZONE,
    );
    return {
      status: loading ? ('loading' as const) : ('view' as const),
      crons,
      groups: familyGroupsOf(spec, crons),
      counts: familyCountsOf(crons),
    };
  }, [spec, summary, loading, days, today, now]);

  return (
    <>
      <AppShell
        className={className}
        railHead={
          <span className="mb-(--space-2_5) flex h-(--space-8) items-center justify-center text-logo font-extrabold tracking-logo text-fg italic">
            GLI
          </span>
        }
        rail={MODES.map((m) => (
          <ShellRailItem
            key={m.key}
            goKey={m.key}
            name={m.name}
            icon={<FontAwesomeIcon icon={m.icon} />}
            current={m.name === 'Machinery'}
            href={`#${m.name.toLowerCase()}`}
            onClick={(e) => e.preventDefault()}
          />
        ))}
        railFoot={
          <>
            <ShellRailItem
              variant="app"
              goKey="A"
              name="App"
              icon={<FontAwesomeIcon icon={faArrowUpRightFromSquare} />}
              href="#app"
              onClick={(e) => e.preventDefault()}
            />
            <RailViewer name="Teagan Atwater" />
          </>
        }
        topCenter={
          <SeasonTape
            season="Winter 2026–27"
            badge="Day 10"
            ticks={[0.146, 0.288, 0.43, 0.58, 0.712, 0.858]}
            marks={[{ at: 0.06, kind: 'now', title: 'Today', detail: '14 Oct' }]}
          />
        }
        topEnd={<SearchTrigger />}
        pageKeys={[
          { keys: 'Tab', label: 'panels' },
          { keys: '↑↓', label: 'move' },
          { keys: 'G', label: 'go to' },
          { keys: '?', label: 'keys' },
        ]}
        lamp={<OverviewLamp state="live" />}
      >
        <AnalyticsPage
          search={search}
          selection={selection}
          onSelect={(next) => setSearch(searchOfSelection(next))}
          onBack={() => setSearch({})}
          trackingPane={
            <BoardTrackingPane
              catalog={catalog}
              now={now}
              metric={search.metric}
              onMetric={(metric) => {
                const { metric: _drop, ...rest } = search;
                setSearch(metric === undefined ? rest : { ...rest, metric });
              }}
              trend={trend}
            />
          }
          byHandPane={
            selection.kind === 'byHand' ? (
              <BoardByHandPane
                which={selection.which}
                {...(history !== undefined && { history })}
              />
            ) : null
          }
          sidebar={
            <MachineryLanes
              tails={{
                corpus: { state: 'ok', at: now - 2 * 3_600_000 },
                imagery: { state: 'paused' },
              }}
              // The family's own lane lands with the page's turn-on (a seam request): Health's lit.
              selected={laneOfFamily('analytics')}
              now={now}
            />
          }
          data={{ ...data, now, timeZone: ZONE }}
          tiles={headTilesOf({
            catalog,
            crons: loading ? null : data.crons,
            now,
            timeZone: ZONE,
          })}
          tracking={trackingRowOf(catalog, now)}
          byHand={byHandRowsOf(catalog)}
          detailRef={pane}
          cronDetail={(cron, { narrow }) => {
            const partsTitle =
              older === undefined
                ? A.PARTS_TITLE
                : A.partsOfRun(dayClock(older.startedAt, now, ZONE));
            const shownSpec = analyticsSpecOf({ ...inputs, partsTitle, narrow });
            const labels = countLabelsOf(shownSpec, cron.job);
            const runs =
              cron.job === ANALYTICS_ROLLUP_JOB ? rollupRuns : cronRunsOf(cron.job, pruneCutOff);
            return (
              <FamilyCronDetail
                spec={shownSpec}
                cron={cron}
                runs={
                  nothingToDoYet(cron.cron) ? (
                    <NothingToDoYet />
                  ) : (
                    <BoardRuns
                      key={cron.job}
                      job={cron.job}
                      runs={runs}
                      columns={familyRunColumnsOf(shownSpec, cron.job)}
                      labels={labels}
                      narrow={narrow}
                      {...(search.run !== undefined && { openRun: search.run })}
                      now={now}
                    />
                  )
                }
                actions={
                  <FamilyActionBar
                    key={cron.job}
                    action={shownSpec.actionOf(cron.job)}
                    noun={A.BAR_NOUN[cron.job]}
                    summary={summary}
                    writes={canCrons ? BOARD_WRITES : null}
                    pane={pane}
                  />
                }
              />
            );
          }}
        />
      </AppShell>
      {/* The dock first, so it is listening before a failure is said. */}
      <Toaster />
      <Toasts failed={failed} />
    </>
  );
}
