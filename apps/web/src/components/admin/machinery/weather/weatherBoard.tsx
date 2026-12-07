/**
 * Story support: Machinery › Weather inside the console's frame at board 6.5's size (1440 × 1240),
 * so a story can be set beside the board and read the same — the page drawn from the fixtures, the
 * writes through the real write path against a fake server that answers or refuses, a toast dock of
 * its own. The selected cron is held in state, so a story can be driven like the page. *This run*
 * and the runs are drawn from the fixtures (the cron pieces' log, and a plain runs table standing in
 * for the wired runs pane). Story-only; nothing in the app imports it.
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
import { ConvexError } from 'convex/values';
import { createElement, type ReactNode, useRef, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { RailViewer } from '@/components/kit/rail-item';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { createToastManager, Toaster } from '@/components/kit/toast';
import { SearchTrigger, SeasonTape } from '@/components/kit/top-bar-parts';
import type { GoLetter } from '@/lib/keys';
import { OverviewLamp } from '../../overview/overviewStatus';
import { LOWS_BOARD } from '../../season/sentinelLowsFixtures';
import { UndoProvider, type UndoServer, useUndo } from '../../shell/undo';
import { CronRunLog } from '../crons/CronRunLog';
import { dayClock, tookWords } from '../crons/cronFormat';
import { FILLED_LEDGER } from '../ledger/ledgerFixtures';
import type { LedgerTotalsView } from '../ledger/ledgerTypes';
import { meterMonthUnits } from '../ledgerLimits';
import { MachineryLanes } from '../MachineryLanes';
import { clock } from '../runs/runFormat';
import { useWeatherWrites, type WeatherServer, type WeatherWrites } from './useWeatherWrites';
import { WeatherActions } from './WeatherActions';
import { WeatherCronDetail } from './WeatherCronDetail';
import { LedgerRatesLinkContext } from './WeatherHead';
import { type WeatherPageState, WeatherView } from './WeatherView';
import {
  logFor,
  METER_HISTORY,
  METER_TODAY,
  NORMAL_PAGE,
  NOW,
  runsFor,
  ZONE,
} from './weatherFixtures';
import {
  chainOpen,
  countOf,
  type MeterHistoryView,
  type MeterTodayView,
  meterFacts,
  RUN_COLUMNS,
  runOf,
  type SentinelLowsRead,
  selectedCron,
  sentinelFacts,
  type WeatherCronView,
  type WeatherPageView,
  weatherLaneTailFromPage,
  weatherReading,
} from './weatherModel';

const MODES: ReadonlyArray<{ key: GoLetter; name: string; icon: typeof faInbox }> = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
];

/** What each fake write was sent — for a story's play to read. */
export type WeatherCalls = { sent: { write: keyof WeatherServer; args: unknown }[] };

const REFUSED = new ConvexError('A run of this job is already going.');

function fakeServer(calls: WeatherCalls, refuse: boolean): WeatherServer {
  const answer = (write: keyof WeatherServer) => async (args: unknown) => {
    calls.sent.push({ write, args });
    if (refuse) throw REFUSED;
    return { actionId: `act_${write}` } as never;
  };
  return { runNow: answer('runNow'), repairGapsNow: answer('repairGapsNow') };
}

export type WeatherBoardProps = {
  view: WeatherPageView;
  read?: 'loading' | 'failed';
  today?: MeterTodayView | null;
  history?: MeterHistoryView | null;
  lows?: SentinelLowsRead | null;
  /** The viewer can't read the sentinels' lows. */
  noLows?: boolean;
  /** The cron chosen at the start (else the most urgent). */
  initialJob?: WeatherCronView['job'];
  /** The viewer can't write: no bar. */
  readOnly?: boolean;
  /** The viewer holds no expensive runs (D425): *Repair gaps now* drawn locked. */
  noExpensive?: boolean;
  /**
   * The ledger's totals the frame holds (their typed limits): the filled ledger's by default (a typed
   * Open-Meteo day limit); `null` when not held — loading, failed, or withheld.
   */
  ledger?: LedgerTotalsView | null;
  /** The viewer may type a limit (*Enter one* links the ledger's Rates). */
  typesLimits?: boolean;
  refuse?: boolean;
  calls?: WeatherCalls;
  now?: number;
  className?: string;
};

function Writes({
  calls,
  refuse,
  manager,
  children,
}: {
  calls: WeatherCalls;
  refuse: boolean;
  manager: ReturnType<typeof createToastManager>;
  children: (writes: WeatherWrites) => ReactNode;
}) {
  const { announce } = useUndo();
  const [server] = useState(() => fakeServer(calls, refuse));
  return children(useWeatherWrites({ server, announce, manager }));
}

/** The board's runs table: what the wired runs pane draws, from the fixtures. */
export function BoardRuns({ cron, now }: { cron: WeatherCronView; now: number }) {
  const runs = runsFor(cron);
  const columns = RUN_COLUMNS[cron.job];
  return (
    <Table data-slot="board-runs">
      <TableHeader>
        <TableRow>
          <TableHead>Day</TableHead>
          <TableHead>Started</TableHead>
          <TableHead align="end">Took</TableHead>
          <TableHead align="end">Steps</TableHead>
          {columns.map((c) => (
            <TableHead key={c.key} align="end">
              {c.label}
            </TableHead>
          ))}
          <TableHead>Outcome</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {runs.map((r) => {
          const failed =
            countOf(r, 'cellsFailed') + countOf(r, 'statesFailed') + countOf(r, 'failed');
          return (
            <TableRow key={r.id}>
              <TableCell>
                {dayClock(r.startedAt, now, ZONE).split(' ').slice(0, -1).join(' ')}
              </TableCell>
              <TableCell mono>{clock(r.startedAt, ZONE)}</TableCell>
              <TableCell mono align="end">
                {chainOpen(r) || r.durationMs === null ? '—' : tookWords(r.durationMs)}
              </TableCell>
              <TableCell mono align="end">
                {r.chain === null ? '—' : r.chain.steps}
              </TableCell>
              {columns.map((c) => (
                <TableCell key={c.key} mono align="end">
                  {countOf(r, c.key).toLocaleString('en-US')}
                </TableCell>
              ))}
              <TableCell mono>
                {chainOpen(r) ? 'running' : failed > 0 ? `ok · ${failed} failed` : r.outcome}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function WeatherBoard({
  view,
  read,
  today = METER_TODAY,
  history = METER_HISTORY,
  lows = LOWS_BOARD,
  noLows = false,
  initialJob,
  readOnly = false,
  noExpensive = false,
  ledger = FILLED_LEDGER.totals,
  typesLimits = true,
  refuse = false,
  calls = { sent: [] },
  now = NOW,
  className = 'h-[77.5rem] w-[90rem]',
}: WeatherBoardProps) {
  const [job, setJob] = useState<WeatherCronView['job'] | undefined>(initialJob);
  const pane = useRef<HTMLElement | null>(null);
  const [manager] = useState(createToastManager);
  const [undo] = useState<UndoServer>(() => ({
    latestOwn: async () => null,
    run: async () => {},
  }));
  const page: WeatherPageState =
    read === 'loading'
      ? { kind: 'loading' }
      : read === 'failed'
        ? { kind: 'failed', retry: () => {}, retrying: false }
        : { kind: 'view', view };
  const sentinels = sentinelFacts(lows, !noLows);
  const selected = selectedCron(view.crons, job, now, view.failing);

  return (
    <LedgerRatesLinkContext.Provider value={typesLimits ? storyRatesLink : null}>
      <UndoProvider server={undo} manager={manager}>
        <Writes calls={calls} refuse={refuse} manager={manager}>
          {(live) => {
            const writes = readOnly ? null : live;
            return (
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
                    marks={[{ at: 0.06, kind: 'now', title: 'Today', detail: '14 Dec' }]}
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
                <WeatherView
                  sidebar={
                    <MachineryLanes
                      tails={{
                        corpus: { state: 'ok', at: now - 2 * 3_600_000 },
                        imagery: { state: 'paused' },
                        weather: weatherLaneTailFromPage(view),
                      }}
                      selected="weather"
                      now={now}
                    />
                  }
                  page={page}
                  meter={meterFacts(
                    today,
                    history,
                    view.dueToday,
                    ledger?.limits,
                    meterMonthUnits(ledger?.metersThisMonth, 'open-meteo'),
                  )}
                  sentinels={sentinels}
                  selected={selected}
                  chosen={job !== undefined}
                  onOpen={setJob}
                  onBack={() => setJob(undefined)}
                  now={now}
                  timeZone={ZONE}
                  detailRef={pane}
                  detail={(cron) => {
                    const run = runOf(cron);
                    return (
                      <WeatherCronDetail
                        cron={cron}
                        reading={weatherReading(cron, now, view.failing)}
                        page={view}
                        sentinels={sentinels}
                        now={now}
                        timeZone={ZONE}
                        log={
                          run === null ? null : (
                            <CronRunLog
                              lines={logFor(run.id)}
                              more={false}
                              failed={run.outcome === 'failed' || run.outcome === 'killed'}
                              label="Log of this run"
                              timeZone={ZONE}
                            />
                          )
                        }
                        runs={<BoardRuns cron={cron} now={now} />}
                        seasonsLink={createElement('a', { href: '#seasons' })}
                        actions={
                          <WeatherActions
                            page={view}
                            cron={cron}
                            meterWeighted={today?.weighted ?? null}
                            writes={writes}
                            canRunExpensive={!noExpensive}
                            pane={pane}
                          />
                        }
                      />
                    );
                  }}
                />
              </AppShell>
            );
          }}
        </Writes>
        <Toaster manager={manager} />
      </UndoProvider>
    </LedgerRatesLinkContext.Provider>
  );
}

/** *Enter one* in a story: an anchor to the ledger's Rates on the meter's limit (no router). */
const storyRatesLink = (limit: { meter: string }) => (
  // biome-ignore lint/a11y/useAnchorContent: the link takes its words from what renders it.
  <a
    href={`#/admin/machinery/ledger?rates=1&rate=${limit.meter}.limit`}
    onClick={(e) => e.preventDefault()}
  />
);

/** The board's own page, for a story's args. */
export const BOARD_PAGE = NORMAL_PAGE;
