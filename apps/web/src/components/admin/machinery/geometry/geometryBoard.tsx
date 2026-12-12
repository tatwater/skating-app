/**
 * Story support: Machinery › Geometry at board 6.14's size (1440 × 1500, or a phone's 360), drawn
 * through the family scaffold's own model and view with Geometry's spec, built from the fixture reads
 * exactly as the route builds it; the bar through `FamilyActionBar` with Health's own write path over
 * a fake server (a press refused is its toast); a failed read through the route's own words and toast
 * keys. Story-only; nothing in the app imports it.
 */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faEngine,
  faInbox,
  faMapLocationDot,
  faTachographDigital,
  faUsers,
} from '@fortawesome/sharp-light-svg-icons';
import type { GeometryJob } from '@skating/core';
import { ConvexError } from 'convex/values';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { RailViewer } from '@/components/kit/rail-item';
import { Toaster } from '@/components/kit/toast';
import { OverviewLamp } from '../../overview/overviewStatus';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { UndoProvider, type UndoServer, useUndo } from '../../shell/undo';
import { CronRunLog } from '../crons/CronRunLog';
import { useFailureToast } from '../crons/CronRunsDrawer';
import type { CronRunsFilterView } from '../crons/CronRunsView';
import { CronRunsPaneView } from '../crons/CronRunsView';
import { FamilyActionBar } from '../family/FamilyActionBar';
import { FamilyCronDetail, NothingToDoYet } from '../family/FamilyCronDetail';
import { FamilyPageView } from '../family/FamilyPageView';
import {
  countLabelsOf,
  type FamilyDaysRead,
  type FamilyPageSpec,
  type FamilyTodayRead,
  familyCountsOf,
  familyCronsOf,
  familyGroupsOf,
  familyLaneTailOf,
  familyRunHeadline,
  nothingToDoYet,
  runColumnsOf,
  selectedJobOf,
} from '../family/familyModel';
import * as F from '../family/familyWords';
import { type HealthWrites, useHealthWrites } from '../health/useHealthWrites';
import { laneOfFamily, MachineryLanes } from '../MachineryLanes';
import type { HealthSummaryView } from '../machineryTypes';
import {
  GEOMETRY_DAYS,
  GEOMETRY_SUMMARY,
  GEOMETRY_TODAY,
  geometryLogOf,
  geometryRunsFor,
  NOW,
  OVERVIEW,
  PARKED,
  ZONE,
} from './geometryFixtures';
import {
  type GeometryOverviewRead,
  type GeometryParkedRead,
  retryRunningOf,
} from './geometryModel';
import { geometrySpecOf } from './geometrySpec';
import * as G from './geometryWords';

const MODES = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
] as const;

export type GeometryBoardProps = {
  summary?: HealthSummaryView;
  days?: FamilyDaysRead;
  today?: FamilyTodayRead;
  overview?: GeometryOverviewRead | null;
  parked?: GeometryParkedRead | null;
  /** One of the page's own reads failed: its toast, and nothing of it drawn. */
  failedRead?: 'overview' | 'parked';
  /** The cron chosen at the start (else the most urgent). */
  initialJob?: GeometryJob;
  /** The server refuses every press with this sentence (its toast). */
  refuse?: string | null;
  /** The viewer holds `machinery.crons` (admins): the press is drawn. */
  canCrons?: boolean;
  now?: number;
  className?: string;
};

function Toasts({ failed }: { failed: GeometryBoardProps['failedRead'] }) {
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFailureToast(
    docked && failed === 'overview' ? FAILED_READ : null,
    G.OVERVIEW_FAILED,
    'geometry-overview',
  );
  useFailureToast(
    docked && failed === 'parked' ? FAILED_READ : null,
    G.PARKED_FAILED,
    'geometry-parked',
  );
  return null;
}

/** Health's write path over a fake server: lands, or refuses with the given sentence. */
function Writes({
  refuse,
  children,
}: {
  refuse: string | null;
  children: (writes: HealthWrites) => ReactNode;
}) {
  const { announce } = useUndo();
  const [server] = useState(() => ({
    runNow: async () => {
      if (refuse !== null) throw new ConvexError(refuse);
      return { actionId: 'act_run' as never };
    },
  }));
  return <>{children(useHealthWrites({ server, announce }))}</>;
}

function BoardRuns({
  spec,
  job,
  narrow,
  now,
}: {
  spec: FamilyPageSpec<GeometryJob>;
  job: GeometryJob;
  narrow: boolean;
  now: number;
}) {
  const [filter, setFilter] = useState<CronRunsFilterView>('all');
  const all = geometryRunsFor(job);
  const runs =
    filter === 'failed' ? all.filter((r) => r.outcome === 'failed' || r.outcome === 'killed') : all;
  const labels = countLabelsOf(spec, job);
  return (
    <CronRunsPaneView
      filters
      filter={filter}
      onFilterChange={setFilter}
      runs={runs}
      status="done"
      onLoadMore={() => {}}
      columns={runColumnsOf(spec, job)}
      narrow={narrow}
      emptyLabel={F.EMPTY_RUNS}
      headlineOf={(r) => familyRunHeadline(r, labels)}
      countLabels={labels}
      logFor={(run, label) => (
        <CronRunLog
          lines={geometryLogOf(run)}
          more={false}
          failed={false}
          label={label}
          timeZone={ZONE}
        />
      )}
      now={now}
      timeZone={ZONE}
    />
  );
}

export function GeometryBoard({
  summary = GEOMETRY_SUMMARY,
  days = GEOMETRY_DAYS,
  today = GEOMETRY_TODAY,
  overview = OVERVIEW,
  parked = PARKED,
  failedRead,
  initialJob,
  refuse = null,
  canCrons = true,
  now = NOW,
  className = 'h-[93.75rem] w-[90rem]',
}: GeometryBoardProps) {
  const [job, setJob] = useState<GeometryJob | null>(initialJob ?? null);
  const pane = useRef<HTMLElement | null>(null);
  const [undo] = useState<UndoServer>(() => ({ latestOwn: async () => null, run: async () => {} }));
  const retryRunning = retryRunningOf(summary.crons, now);
  const shownOverview = overview === null || failedRead === 'overview' ? undefined : overview;
  const spec = useMemo(
    () =>
      geometrySpecOf({
        overview: shownOverview,
        parked: parked === null || failedRead === 'parked' ? undefined : parked,
        parkedFailed: failedRead === 'parked',
        retryRunning,
      }),
    [shownOverview, parked, failedRead, retryRunning],
  );
  const view = useMemo(() => {
    const crons = familyCronsOf(
      spec,
      summary.crons.filter((c) => c.family === 'geometry'),
      days,
      today,
      now,
      ZONE,
    );
    return {
      status: 'view' as const,
      crons,
      groups: familyGroupsOf(spec, crons),
      counts: familyCountsOf(crons),
      now,
      timeZone: ZONE,
    };
  }, [spec, summary, days, today, now]);
  const tail = familyLaneTailOf(summary.crons, 'geometry', now);
  const shownJob = selectedJobOf(view.crons, job);
  const shown = view.crons.find((c) => c.job === shownJob) ?? null;

  return (
    <UndoProvider server={undo}>
      <Writes refuse={refuse}>
        {(writes) => (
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
            railFoot={<RailViewer name="Teagan Atwater" />}
            lamp={<OverviewLamp state="live" />}
          >
            <FamilyPageView
              spec={spec}
              sidebar={
                <MachineryLanes
                  tails={{
                    corpus: { state: 'ok', at: now - 2 * 3_600_000 },
                    ...(tail !== undefined && { geometry: tail }),
                  }}
                  selected={laneOfFamily('geometry')}
                  now={now}
                />
              }
              data={view}
              selected={shown}
              chosen={job !== null}
              onOpen={setJob}
              onBack={() => setJob(null)}
              detailRef={pane}
              detail={(cron, { narrow }) => (
                <FamilyCronDetail
                  spec={spec}
                  cron={cron}
                  runs={
                    nothingToDoYet(cron.cron) ? (
                      <NothingToDoYet />
                    ) : (
                      <BoardRuns
                        key={cron.job}
                        spec={spec}
                        job={cron.job}
                        narrow={narrow}
                        now={now}
                      />
                    )
                  }
                  actions={
                    <FamilyActionBar
                      key={cron.job}
                      action={spec.actionOf(cron.job, cron)}
                      {...(spec.barNoun !== undefined && { noun: spec.barNoun })}
                      summary={summary}
                      writes={canCrons ? writes : null}
                      pane={pane}
                    />
                  }
                />
              )}
            />
          </AppShell>
        )}
      </Writes>
      <Toaster />
      <Toasts failed={failedRead} />
    </UndoProvider>
  );
}
