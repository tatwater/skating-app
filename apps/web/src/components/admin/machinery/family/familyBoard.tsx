/**
 * Story support: a cron family's page inside the console's frame at board 6.9's size (1440 × 1590,
 * or a phone's 360), drawn from the fixtures through the scaffold's own model and view — the runs
 * through the runs pane's own view over fixture runs, the bar through `FamilyActionBar`, a read
 * failure through the page's own toasts (`useFamilyReadToasts`) onto the app's toast dock. The
 * selected cron is held in state, so a story can be driven like the page. Story-only; nothing in the
 * app imports it.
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
import type { RetentionJob } from '@skating/core';
import { useEffect, useMemo, useRef, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { RailViewer } from '@/components/kit/rail-item';
import { Toaster } from '@/components/kit/toast';
import { SearchTrigger, SeasonTape } from '@/components/kit/top-bar-parts';
import type { GoLetter } from '@/lib/keys';
import { OverviewLamp } from '../../overview/overviewStatus';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { CronRunLog } from '../crons/CronRunLog';
import type { CronRunsFilterView } from '../crons/CronRunsView';
import { CronRunsPaneView } from '../crons/CronRunsView';
import type { CronRunView } from '../crons/cronViews';
import type { HealthWrites } from '../health/useHealthWrites';
import { laneOfFamily, MachineryLanes } from '../MachineryLanes';
import type { HealthSummaryView } from '../machineryTypes';
import { FamilyActionBar } from './FamilyActionBar';
import { FamilyCronDetail, NothingToDoYet } from './FamilyCronDetail';
import { FamilyPageView } from './FamilyPageView';
import {
  FAMILY_DAYS,
  FAMILY_SUMMARY,
  FAMILY_TODAY,
  FIXTURE_SPEC,
  familyLogOf,
  familyRunsFor,
  NOW,
  ZONE,
} from './familyFixtures';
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
} from './familyModel';
import * as F from './familyWords';
import { useFamilyReadToasts } from './useFamilyPage';

const MODES: ReadonlyArray<{ key: GoLetter; name: string; icon: typeof faInbox }> = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
];

export type FamilyBoardProps = {
  spec?: FamilyPageSpec<RetentionJob>;
  summary?: HealthSummaryView;
  /** The summary not in yet, or failed with none held. */
  status?: 'loading' | 'none';
  days?: FamilyDaysRead;
  today?: FamilyTodayRead;
  /** A day read failed: its toast, and its numbers not drawn. */
  failed?: 'days' | 'today';
  /** The cron chosen at the start (else the most urgent). */
  initialJob?: RetentionJob;
  now?: number;
  /** Each cron's runs (a proof's real `runsPage` answers); the fixtures' otherwise. */
  runsOf?: (job: RetentionJob) => CronRunView[];
  /** Health's press, for a family whose bar has one (a story's stand-in); none otherwise. */
  writes?: HealthWrites | null;
  className?: string;
};

function Toasts({ failed }: { failed: FamilyBoardProps['failed'] }) {
  // Said once the dock is listening (its queue drops a toast added before it subscribes).
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFamilyReadToasts(
    'retention',
    docked && failed === 'days' ? FAILED_READ : undefined,
    docked && failed === 'today' ? FAILED_READ : undefined,
  );
  return null;
}

function BoardRuns({
  spec,
  job,
  now,
  narrow,
  runsOf = familyRunsFor,
}: {
  spec: FamilyPageSpec<RetentionJob>;
  job: RetentionJob;
  now: number;
  narrow: boolean;
  runsOf?: (job: RetentionJob) => CronRunView[];
}) {
  const [filter, setFilter] = useState<CronRunsFilterView>('all');
  const all = runsOf(job);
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
          lines={familyLogOf(run)}
          more={false}
          failed={run.outcome === 'failed'}
          label={label}
          timeZone={ZONE}
        />
      )}
      now={now}
      timeZone={ZONE}
    />
  );
}

export function FamilyBoard({
  spec = FIXTURE_SPEC,
  summary = FAMILY_SUMMARY,
  status,
  days = FAMILY_DAYS,
  today = FAMILY_TODAY,
  failed,
  initialJob,
  now = NOW,
  runsOf,
  writes = null,
  className = 'h-[99.375rem] w-[90rem]',
}: FamilyBoardProps) {
  const [job, setJob] = useState<RetentionJob | null>(initialJob ?? null);
  const pane = useRef<HTMLElement | null>(null);
  const data = useMemo(() => {
    const crons = familyCronsOf(
      spec,
      summary.crons.filter((c) => c.family === spec.family),
      failed === 'days' ? undefined : days,
      failed === 'today' ? undefined : today,
      now,
      ZONE,
    );
    return {
      status: status ?? ('view' as const),
      crons,
      groups: familyGroupsOf(spec, crons),
      counts: familyCountsOf(crons),
      now,
      timeZone: ZONE,
    };
  }, [spec, summary, status, days, today, failed, now]);
  // The family's lane, tailed from the summary as the frame tails it.
  const retentionTail = familyLaneTailOf(summary.crons, 'retention', now);
  const shownJob = selectedJobOf(data.crons, job);
  const shown = data.crons.find((c) => c.job === shownJob) ?? null;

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
        <FamilyPageView
          spec={spec}
          sidebar={
            <MachineryLanes
              tails={{
                corpus: { state: 'ok', at: now - 2 * 3_600_000 },
                imagery: { state: 'paused' },
                ...(retentionTail !== undefined && { retention: retentionTail }),
              }}
              selected={laneOfFamily(spec.family)}
              now={now}
            />
          }
          data={data}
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
                    now={now}
                    narrow={narrow}
                    {...(runsOf !== undefined && { runsOf })}
                  />
                )
              }
              actions={
                <FamilyActionBar
                  action={spec.actionOf(cron.job, cron)}
                  {...(spec.barNoun !== undefined && { noun: spec.barNoun })}
                  summary={summary}
                  writes={writes}
                  pane={pane}
                />
              }
            />
          )}
        />
      </AppShell>
      {/* The dock first, so it is listening before a failure is said. */}
      <Toaster />
      <Toasts failed={failed} />
    </>
  );
}
