/**
 * Story support: Machinery › Privacy at board 6.11's size (1440 × 1590, or a phone's 360), drawn
 * through the family scaffold's own model and view with Privacy's spec, built from the fixture reads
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
import type { PrivacyJob } from '@skating/core';
import { ConvexError } from 'convex/values';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { Button } from '@/components/kit/button';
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
  HEAD,
  NO_SETTLEMENTS,
  NOTHING_PARKED,
  NOW,
  PRIVACY_DAYS,
  PRIVACY_SUMMARY,
  PRIVACY_TODAY,
  privacyLogOf,
  privacyRunsFor,
  ZONE,
} from './privacyFixtures';
import {
  dailyRetryOf,
  type PrivacyHeadRead,
  type PrivacyParkedRead,
  type PrivacySettlementsRead,
} from './privacyModel';
import { privacySpecOf } from './privacySpec';
import * as P from './privacyWords';

const MODES = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
] as const;

type ReadName = 'head' | 'settlements' | 'parked';

export type PrivacyBoardProps = {
  summary?: HealthSummaryView;
  days?: FamilyDaysRead;
  today?: FamilyTodayRead;
  head?: PrivacyHeadRead | null;
  settlements?: PrivacySettlementsRead | null;
  parked?: PrivacyParkedRead | null;
  /** One of the page's own reads failed: its toast, *Try again* in its place, nothing of it drawn. */
  failedRead?: ReadName;
  /** The cron chosen at the start (else the most urgent). */
  initialJob?: PrivacyJob;
  /** The runs of the world with work parked. */
  parkedRuns?: boolean;
  /** The server refuses every press with this sentence (its toast). */
  refuse?: string | null;
  /** The viewer holds `machinery.crons` (admins): the press is drawn. */
  canCrons?: boolean;
  now?: number;
  className?: string;
};

const FAILED_WORDS: Readonly<Record<ReadName, string>> = {
  head: P.HEAD_FAILED,
  settlements: P.SETTLEMENTS_FAILED,
  parked: P.PARKED_FAILED,
};

function Toasts({ failed }: { failed: ReadName | undefined }) {
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFailureToast(
    docked && failed !== undefined ? FAILED_READ : null,
    failed === undefined ? '' : FAILED_WORDS[failed],
    `privacy-${failed ?? 'none'}`,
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
  parkedRuns,
}: {
  spec: FamilyPageSpec<PrivacyJob>;
  job: PrivacyJob;
  narrow: boolean;
  now: number;
  parkedRuns: boolean;
}) {
  const [filter, setFilter] = useState<CronRunsFilterView>('all');
  const all = privacyRunsFor(job, parkedRuns);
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
          lines={privacyLogOf(run)}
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

const retry = () => {};

export function PrivacyBoard({
  summary = PRIVACY_SUMMARY,
  days = PRIVACY_DAYS,
  today = PRIVACY_TODAY,
  head = HEAD,
  settlements = NO_SETTLEMENTS,
  parked = NOTHING_PARKED,
  failedRead,
  initialJob,
  parkedRuns = false,
  refuse = null,
  canCrons = true,
  now = NOW,
  className = 'h-[99.375rem] w-[90rem]',
}: PrivacyBoardProps) {
  const [job, setJob] = useState<PrivacyJob | null>(initialJob ?? null);
  const pane = useRef<HTMLElement | null>(null);
  const [undo] = useState<UndoServer>(() => ({ latestOwn: async () => null, run: async () => {} }));
  const spec = useMemo(() => {
    const shown = <T,>(value: T | null, name: ReadName) =>
      value === null || failedRead === name ? undefined : value;
    const failure = (name: ReadName) => (failedRead === name ? { retry } : null);
    return privacySpecOf({
      head: shown(head, 'head'),
      settlements: shown(settlements, 'settlements'),
      parked: shown(parked, 'parked'),
      dailyRetry: dailyRetryOf(summary.crons),
      failures: {
        head: failure('head'),
        settlements: failure('settlements'),
        parked: failure('parked'),
      },
      retentionLink: (
        <Button variant="link" size="xs" data-slot="retention-link">
          {P.RETENTION_LINK}
        </Button>
      ),
    });
  }, [head, settlements, parked, failedRead, summary]);
  const view = useMemo(() => {
    const crons = familyCronsOf(
      spec,
      summary.crons.filter((c) => c.family === 'privacy'),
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
  const tail = familyLaneTailOf(summary.crons, 'privacy', now);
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
                    ...(tail !== undefined && { privacy: tail }),
                  }}
                  selected={laneOfFamily('privacy')}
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
                        parkedRuns={parkedRuns}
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
