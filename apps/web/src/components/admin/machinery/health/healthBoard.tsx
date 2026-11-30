/**
 * Story support: Machinery › Health inside the console's frame at board 6.0's size (1440 × 1560), so
 * a story can be set beside the board and read the same — the page drawn from the fixtures, *Run
 * now* through the real write path against a fake server that answers or refuses, a toast dock of
 * its own, and the runs drawer (the boards' 6.6 *Runs* shape, the cron pieces' view on the
 * notifications' fixtures) when a story opens it. Story-only; nothing in the app imports it.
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
import {
  HEALTH_FAMILY_TITLE,
  healthFamilyJobs,
  healthFamilyOf,
  healthTitleOf,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import { type ReactNode, useEffect, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { RailViewer } from '@/components/kit/rail-item';
import { createToastManager, Toaster } from '@/components/kit/toast';
import { SearchTrigger, SeasonTape } from '@/components/kit/top-bar-parts';
import type { GoLetter } from '@/lib/keys';

import { OverviewLamp } from '../../overview/overviewStatus';
import { sayRefusal } from '../../said';
import { UndoProvider, type UndoServer, useUndo } from '../../shell/undo';
import { CronRunLog } from '../crons/CronRunLog';
import { type CronRunsFilterView, CronRunsView } from '../crons/CronRunsView';
import { cronJob, flushRuns, flushTicks, runLines, ZONE } from '../crons/cronFixtures';
import { CRON_WORDS } from '../crons/cronWords';
import { machineryCounts } from '../frame/healthFrame';
import { ledgerLaneTail } from '../frame/ledgerFrame';
import { type LedgerAccess, seesDollars } from '../ledger/ledgerGates';
import type { LedgerTotalsView } from '../ledger/ledgerTypes';
import { MachineryLanes } from '../MachineryLanes';
import type {
  HealthMetersView,
  HealthSummaryView,
  HealthWeekView,
  LaneTailView,
} from '../machineryTypes';
import type { MeterHistoryView } from '../weather/weatherModel';
import { type HealthPageState, HealthView } from './HealthView';
import {
  BUSY_LANES,
  BUSY_METERS,
  BUSY_SUMMARY,
  BUSY_WEEK,
  HEALTH_NOW,
  OPEN_METEO_HISTORY,
  OPEN_METEO_TODAY,
} from './healthFixtures';
import { healthPageOf, runNowGate } from './healthModel';
import { type LinkTo, RunNowButton } from './healthParts';
import * as H from './healthWords';
import { type HealthServer, type HealthWrites, useHealthWrites } from './useHealthWrites';

const MODES: ReadonlyArray<{ key: GoLetter; name: string; icon: typeof faInbox }> = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
];

/** What the fake write was sent — for a story's play to read. */
export type HealthCalls = { sent: { job: string }[] };

function fakeServer(calls: HealthCalls, refuse: string | null): HealthServer {
  return {
    runNow: async ({ job }) => {
      calls.sent.push({ job });
      if (refuse !== null) throw new ConvexError(refuse);
      return { actionId: 'act_run' as never };
    },
  };
}

// biome-ignore lint/a11y/useAnchorContent: the content is cloned in by the button that renders it.
const anchor: LinkTo = (href) => <a href={`#${href}`} onClick={(e) => e.preventDefault()} />;

export type HealthBoardProps = {
  summary?: HealthSummaryView | null;
  week?: HealthWeekView | null;
  meters?: HealthMetersView | null;
  openMeteoToday?: number | null;
  openMeteoHistory?: MeterHistoryView | null;
  lanes?: { corpus?: LaneTailView; enrichment?: LaneTailView; aerial?: LaneTailView };
  /** The reads that failed: their toasts are said, and nothing they held is drawn. */
  failed?: readonly ('week' | 'meters' | 'openMeteo')[];
  /** The runs drawer, open on this cron. */
  drawerJob?: string;
  /** The viewer holds `machinery.crons` (admins). */
  canCrons?: boolean;
  /** The Cost ledger's totals the frame holds (typed limits, this month's dollars); none by default. */
  ledger?: LedgerTotalsView;
  /** Who the viewer is to the ledger: an editor by default; `withheld` a moderator (no dollars). */
  ledgerAccess?: LedgerAccess;
  /** The server refuses every press with this sentence. */
  refuse?: string | null;
  calls?: HealthCalls;
  now?: number;
  className?: string;
};

function Writes({
  calls,
  refuse,
  manager,
  children,
}: {
  calls: HealthCalls;
  refuse: string | null;
  manager: ReturnType<typeof createToastManager>;
  children: (writes: HealthWrites) => ReactNode;
}) {
  const { announce } = useUndo();
  const [server] = useState(() => fakeServer(calls, refuse));
  return children(useHealthWrites({ server, announce, manager }));
}

export function HealthBoard({
  summary = BUSY_SUMMARY,
  week = BUSY_WEEK,
  meters = BUSY_METERS,
  openMeteoToday = OPEN_METEO_TODAY,
  openMeteoHistory = OPEN_METEO_HISTORY,
  lanes = BUSY_LANES,
  failed = [],
  drawerJob,
  canCrons = true,
  ledger,
  ledgerAccess = 'write',
  refuse = null,
  calls = { sent: [] },
  now = HEALTH_NOW,
  className = 'h-[97.5rem] w-[90rem]',
}: HealthBoardProps) {
  const [manager] = useState(createToastManager);
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const [job, setJob] = useState(drawerJob);
  const [filter, setFilter] = useState<CronRunsFilterView>('all');
  const [undo] = useState<UndoServer>(() => ({ latestOwn: async () => null, run: async () => {} }));
  const has = (r: 'week' | 'meters' | 'openMeteo') => failed.includes(r);
  // A failed read is its toast, said once (as the route's `useFailureToast` says it).
  // biome-ignore lint/correctness/useExhaustiveDependencies: said once, on mount.
  useEffect(() => {
    const say = (title: string, id: string) =>
      sayRefusal(
        { id, title, action: { label: CRON_WORDS.tryAgain, onAction: () => {} } },
        manager,
      );
    if (has('week')) say(H.WEEK_FAILED, 'health-week');
    if (has('meters')) say(H.METERS_FAILED, 'health-meters');
    if (has('openMeteo')) say(H.OPEN_METEO_FAILED, 'health-meter-today');
  }, []);
  const page: HealthPageState =
    summary === null
      ? { kind: 'loading' }
      : {
          kind: 'view',
          view: healthPageOf({
            summary,
            week: has('week') ? undefined : (week ?? undefined),
            weekFailed: has('week'),
            meters: has('meters') ? undefined : (meters ?? undefined),
            openMeteoToday: has('openMeteo') ? undefined : (openMeteoToday ?? undefined),
            openMeteoHistory: has('openMeteo') ? undefined : (openMeteoHistory ?? undefined),
            ledger,
            ledgerAccess,
            now,
            timeZone: ZONE,
          }),
        };
  const family = job === undefined ? null : healthFamilyOf(job);
  // The lane's tail as the frame draws it: the season's dollars, only for a viewer who sees them.
  const ledgerTail = seesDollars(ledgerAccess) ? ledgerLaneTail(ledger) : undefined;
  const sum = summary ?? undefined;

  return (
    <UndoProvider server={undo} manager={manager}>
      <Writes calls={calls} refuse={refuse} manager={manager}>
        {(writes) => (
          <div ref={setFrame} data-slot="story-board" className="relative isolate">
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
                  badge="Pre-season"
                  ticks={[0.146, 0.288, 0.43, 0.58, 0.712, 0.858]}
                  marks={[{ at: 0.02, kind: 'now', title: 'Today', detail: '14 Oct' }]}
                />
              }
              topEnd={<SearchTrigger />}
              // The console's own key only: the board's Tab, ↑↓ and A–Z don't work on Health yet, so
              // the page never claims them.
              pageKeys={[{ keys: 'G', label: 'go to' }]}
              lamp={<OverviewLamp state="live" />}
            >
              <HealthView
                sidebar={
                  <MachineryLanes
                    tails={{
                      ...(sum !== undefined && { health: machineryCounts(sum) }),
                      ...(ledgerTail !== undefined && { ledger: ledgerTail }),
                      ...(lanes.corpus !== undefined && { corpus: lanes.corpus }),
                      ...(lanes.enrichment !== undefined && { enrichment: lanes.enrichment }),
                      ...(lanes.aerial !== undefined && { aerial: lanes.aerial }),
                      imagery: { state: 'paused' },
                    }}
                    selected="health"
                    now={now}
                  />
                }
                page={page}
                linkTo={anchor}
                gateOf={(j) => runNowGate(j, sum, canCrons)}
                onRunNow={writes.runNow}
                now={now}
                timeZone={ZONE}
                drawer={
                  job === undefined || family === null || frame === null ? null : (
                    <CronRunsView
                      open
                      modal={false}
                      onClose={() => setJob(undefined)}
                      title={`${HEALTH_FAMILY_TITLE[family]} runs`}
                      tabs={healthFamilyJobs(family).map((j) => {
                        const cron = sum?.crons.find((c) => c.job === j);
                        return {
                          job: cronJob(j, {
                            title: healthTitleOf(j),
                            pipeline: 'notifications',
                            ...(cron !== undefined && {
                              schedule: cron.schedule,
                              record: cron.record,
                              inputs: cron.inputs,
                              facts: {
                                failStreak: cron.facts.failStreak,
                                lastFailedAt: cron.facts.lastFailedAt,
                              },
                            }),
                          }),
                          label: healthTitleOf(j),
                          ...(cron !== undefined && {
                            work: { parked: cron.facts.parked, failing: cron.facts.failing },
                          }),
                        };
                      })}
                      job={job}
                      onJobChange={setJob}
                      strip={{
                        ticks: flushTicks(),
                        truncated: false,
                        from: now - 12 * 3_600_000,
                        to: now,
                        label: 'The last 12 hours',
                      }}
                      filter={filter}
                      onFilterChange={setFilter}
                      runs={
                        filter === 'failed'
                          ? flushRuns().filter((r) => r.outcome === 'failed')
                          : flushRuns()
                      }
                      status="done"
                      onLoadMore={() => {}}
                      logFor={(run, label) => (
                        <CronRunLog
                          lines={runLines(run)}
                          more={false}
                          failed={run.outcome === 'failed' || run.outcome === 'killed'}
                          label={label}
                          timeZone={ZONE}
                          onCopy={() => {}}
                        />
                      )}
                      foot={(() => {
                        const gate = runNowGate(job, sum, canCrons);
                        return gate === null ? undefined : (
                          <RunNowButton
                            gate={gate}
                            title={healthTitleOf(job)}
                            onPress={writes.runNow}
                            wide
                          />
                        );
                      })()}
                      now={now}
                      timeZone={ZONE}
                      container={frame}
                    />
                  )
                }
              />
            </AppShell>
          </div>
        )}
      </Writes>
      <Toaster manager={manager} />
    </UndoProvider>
  );
}
