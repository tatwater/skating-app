/**
 * Story support: Machinery › Rollovers at board 6.7's size (1440 wide, or a phone's 360) inside the
 * console's frame, drawn through the page's own view and model from the fixtures, the runs drawer
 * through the shared drawer's view over a fixture strip, and a failed read through the route's own
 * words and toast key. The URL's search is held in state, so a story can be driven like the page.
 *
 * W-B's slots are drawn through their own views, as the route wires them: the season's detail body
 * (`SeasonDetailView`, handed what `detailInputOf` picks, its list's pages over a fake read) and the
 * two presses (`RolloverPressesView`) over a fake server — never the real mutations (a dry run reads
 * the whole corpus and writes its record; a resume restarts the pass). The fake dry run's receipt
 * carries `expected` as the server's does, the read's own `lastMeasured`. What the presses called and
 * what the fake read was asked are on the frame (`data-calls`, `data-asked`). Story-only; nothing in
 * the app imports it.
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
  CRON_TICK_CODES,
  cronLiveness,
  ROLLOVER_JOB_KEY,
  ROLLOVER_JOBS,
  type RolloverJob,
} from '@skating/core';
import { useEffect, useMemo, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { RailViewer } from '@/components/kit/rail-item';
import { ScheduleOnlyBar } from '@/components/kit/schedule-only-bar';
import { Toaster } from '@/components/kit/toast';
import { SearchTrigger, SeasonTape } from '@/components/kit/top-bar-parts';
import type { GoLetter } from '@/lib/keys';
import { OverviewLamp } from '../../overview/overviewStatus';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { useFailureToast } from '../crons/CronRunsDrawer';
import { CronRunsView } from '../crons/CronRunsView';
import type { CronJobView, CronTickView } from '../crons/cronViews';
import { familyCountsOf } from '../family/familyModel';
import { readingOf } from '../health/healthModel';
import { laneOfFamily, MachineryLanes } from '../MachineryLanes';
import type { HealthSummaryView } from '../machineryTypes';
import { scheduleOnlyLine } from '../words/machineryWords';
import { RolloversPage } from './RolloversPage';
import { AT_REST, lastCheckAt, NOW, OCT_SUMMARY, ZONE } from './rolloversFixtures';
import type { RolloverSeasonsRead } from './rolloversModel';
import { detailInputOf, firstSeasonOf, stripRangeOf } from './rolloversPageModel';
import { type RolloversSearch, type RolloversSelection, selectionOf } from './rolloversSearch';
import * as R from './rolloversWords';
import { RolloverPressesView } from './season/RolloverPresses';
import { SeasonDetailView } from './season/SeasonDetail';
import {
  type FakeAnswer,
  type FakePage,
  FakePageReader,
  useFakeWrites,
} from './season/seasonBoard';

const MODES: ReadonlyArray<{ key: GoLetter; name: string; icon: typeof faInbox }> = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
];

const DAY = 86_400_000;

export type RolloversBoardProps = {
  /** `seasons`' answer; `'loading'` not in yet; `'failed'` its toast, and nothing drawn as current. */
  seasons?: RolloverSeasonsRead | 'loading' | 'failed';
  summary?: HealthSummaryView;
  /** The summary not in yet. */
  summaryLoading?: boolean;
  /** The URL at the start. */
  initialSearch?: RolloversSearch;
  now?: number;
  /** The going-dormant list's pages, by number, over a fake read (`'hang'` never answers). */
  pages?: (page: number) => FakePage;
  /** How the fake server answers a press. */
  answer?: FakeAnswer;
  /** The viewer holds `machinery.rollovers` (without it, neither press is drawn). */
  canPress?: boolean;
  className?: string;
};

function Toasts({ failed }: { failed: boolean }) {
  // Said once the dock is listening (its queue drops a toast added before it subscribes).
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFailureToast(docked && failed ? FAILED_READ : null, R.SEASONS_FAILED, 'rollovers-seasons');
  return null;
}

/** A link drawn plainly (the board records where it would go). */
// biome-ignore lint/a11y/useAnchorContent: the caller renders its label into it
const plainLink = (href: string) => <a href={href} onClick={(e) => e.preventDefault()} />;

/** A selection's place in the URL (the route's `searchOfSelection`: the drawer and page dropped). */
const searchOf = (next: RolloversSelection): RolloversSearch =>
  next.kind === 'walk' ? { walk: next.runId } : { season: next.season };

/** A cron of the family as the drawer's `jobs` would send it, at `now`. */
function jobViewOf(summary: HealthSummaryView, job: RolloverJob, now: number): CronJobView | null {
  const cron = summary.crons.find((c) => c.job === job);
  if (cron === undefined) return null;
  return {
    job: cron.job,
    title: cron.title,
    pipeline: cron.pipeline,
    record: cron.record,
    schedule: cron.schedule,
    liveness: cronLiveness(cron.inputs, cron.schedule, now),
    inputs: cron.inputs,
    facts: { failStreak: cron.facts.failStreak, lastFailedAt: cron.facts.lastFailedAt },
    lastRun: null,
  } as CronJobView;
}

/** 35 quiet daily checks, one a day at the job's time. */
function checksOf(job: RolloverJob, now: number): CronTickView[] {
  const out: CronTickView[] = [];
  for (let t = lastCheckAt(job, now); t > now - R.STRIP_DAYS * DAY; t -= DAY) {
    out.push({ at: t, code: CRON_TICK_CODES.ok, ms: null });
  }
  return out;
}

function BoardDrawer({
  job,
  onJob,
  onClose,
  summary,
  now,
}: {
  job: RolloverJob;
  onJob: (job: RolloverJob) => void;
  onClose: () => void;
  summary: HealthSummaryView;
  now: number;
}) {
  const [filter, setFilter] = useState<'all' | 'worked' | 'failed'>('all');
  const range = stripRangeOf(job, now);
  const key = ROLLOVER_JOB_KEY[job];
  return (
    <CronRunsView
      open
      modal={false}
      onClose={onClose}
      title={`${R.DRAWER_PIPELINE} runs`}
      tabs={ROLLOVER_JOBS.flatMap((j) => {
        const view = jobViewOf(summary, j, now);
        return view === null ? [] : [{ job: view, label: R.CRON_TAB[ROLLOVER_JOB_KEY[j]] }];
      })}
      job={job}
      onJobChange={(j) => onJob(j as RolloverJob)}
      strip={{
        ticks: checksOf(job, now),
        truncated: false,
        from: range.from,
        to: now,
        label: range.label,
      }}
      filter={filter}
      onFilterChange={setFilter}
      runs={[]}
      status="done"
      onLoadMore={() => {}}
      countLabels={R.COUNT_LABELS}
      logFor={() => null}
      foot={
        <ScheduleOnlyBar
          data-slot="drawer-schedule-only"
          floating={false}
          label={R.CRON_BAR}
          text={scheduleOnlyLine(R.SCHEDULE_ONLY_REASON[key])}
        />
      }
      now={now}
      timeZone={ZONE}
    />
  );
}

export function RolloversBoard({
  seasons: seasonsIn = AT_REST,
  summary = OCT_SUMMARY,
  summaryLoading = false,
  initialSearch = {},
  now = NOW,
  pages = () => 'hang',
  answer = 'accepted',
  canPress = true,
  className = 'h-[75rem] w-[90rem]',
}: RolloversBoardProps) {
  const [search, setSearch] = useState<RolloversSearch>(initialSearch);
  const [calls, setCalls] = useState<string[]>([]);
  const [asked, setAsked] = useState<number[]>([]);
  const onCall = useMemo(() => (w: string) => setCalls((c) => [...c, w]), []);
  const onAsked = useMemo(() => (p: number) => setAsked((a) => [...a, p]), []);
  const seasons = seasonsIn === 'loading' ? undefined : seasonsIn === 'failed' ? null : seasonsIn;
  const selection = selectionOf(search, firstSeasonOf(seasons, now));
  const crons = summaryLoading
    ? undefined
    : summary.crons.filter((c) => (ROLLOVER_JOBS as readonly string[]).includes(c.job));
  const counts = familyCountsOf((crons ?? []).map((c) => ({ verdict: readingOf(c, now).verdict })));
  const writes = useFakeWrites(answer, onCall, seasons?.lastMeasured ?? null);
  const { job, run: _run, ...rest } = search;
  const detail = detailInputOf(seasons, selection);
  const onSelect = (next: RolloversSelection) => setSearch(searchOf(next));
  const press = (which: 'standing' | 'recurrence') => (
    <RolloverPressesView
      which={which}
      seasons={seasons}
      now={now}
      onSelect={onSelect}
      canPress={canPress}
      writes={writes}
      timeZone={ZONE}
    />
  );

  return (
    <>
      <span
        hidden
        data-slot="board-frame"
        data-calls={calls.join(',')}
        data-asked={asked.join(',')}
        data-search={JSON.stringify(search)}
      />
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
        <RolloversPage
          search={search}
          selection={selection}
          now={now}
          seasons={seasons}
          onSelect={onSelect}
          onRuns={(next) => setSearch(next == null ? rest : { ...rest, job: next })}
          onBack={() => setSearch({})}
          seasonDetail={
            detail === null ? null : (
              <SeasonDetailView
                key={selection.kind === 'season' ? `s${selection.season}` : `w${selection.runId}`}
                selection={selection}
                row={detail.row}
                walk={detail.walk}
                seed={detail.seed}
                now={now}
                page={search.page ?? 0}
                onPage={(page) => setSearch({ ...search, page: page === 0 ? undefined : page })}
                timeZone={ZONE}
                linkTo={plainLink}
                renderPage={(args) => (
                  <FakePageReader args={args} pages={pages} linkTo={plainLink} onAsked={onAsked} />
                )}
              />
            )
          }
          presses={{ standing: press('standing'), recurrence: press('recurrence') }}
          sidebar={
            <MachineryLanes
              tails={{
                corpus: { state: 'ok', at: now - 2 * 3_600_000 },
                imagery: { state: 'paused' },
              }}
              // The family's own lane, lit (the page's turn-on).
              selected={laneOfFamily('rollovers')}
              now={now}
            />
          }
          crons={crons}
          counts={counts}
          timeZone={ZONE}
          drawer={
            job === undefined ? null : (
              <BoardDrawer
                job={job}
                onJob={(j) => setSearch({ ...rest, job: j })}
                onClose={() => setSearch(rest)}
                summary={summary}
                now={now}
              />
            )
          }
        />
      </AppShell>
      {/* The dock first, so it is listening before a failure is said. */}
      <Toaster />
      <Toasts failed={seasonsIn === 'failed'} />
    </>
  );
}
