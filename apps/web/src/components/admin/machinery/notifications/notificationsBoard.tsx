/**
 * Story support: Machinery › Notifications at board 6.6's size (1440 × 1400, or a phone's 360) inside
 * the console's frame, drawn through the page's own view and model from the fixtures — the head's
 * tiles and cards as the route builds them, the ticks through the page's list and detail, a tick's
 * log through the runs pane's log view, the runs drawer through its own view over the fixture runs,
 * and a failed read through the route's own words and toast keys. The selected tick and tab are held
 * in state, so a story can be driven like the page. Story-only; nothing in the app imports it.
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
  cronLiveness,
  NOTIFICATIONS_FLUSH_JOB,
  NOTIFICATIONS_JOBS,
  NOTIFICATIONS_RETRY_JOB,
  type NotificationsJob,
} from '@skating/core';
import { useEffect, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { Button } from '@/components/kit/button';
import { RailViewer } from '@/components/kit/rail-item';
import { ScheduleOnlyBar } from '@/components/kit/schedule-only-bar';
import { StatusText } from '@/components/kit/status-bar';
import { Toaster } from '@/components/kit/toast';
import { SearchTrigger, SeasonTape } from '@/components/kit/top-bar-parts';
import type { GoLetter } from '@/lib/keys';
import { OverviewLamp } from '../../overview/overviewStatus';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { CronRunLog } from '../crons/CronRunLog';
import { useFailureToast } from '../crons/CronRunsDrawer';
import { CronRunsView } from '../crons/CronRunsView';
import type { CronJobView } from '../crons/cronViews';
import { familyCountsOf, familyLaneTailOf } from '../family/familyModel';
import { readingOf } from '../health/healthModel';
import { MachineryLanes } from '../MachineryLanes';
import type { HealthCronView, HealthSummaryView } from '../machineryTypes';
import { scheduleOnlyLine } from '../words/machineryWords';
import { NotificationsPage } from './NotificationsPage';
import {
  DAYS,
  NOTIFICATIONS_SUMMARY,
  NOW,
  QUEUE,
  runsOf,
  TICKS,
  TODAY,
  tickLogOf,
  ZONE,
} from './notificationsFixtures';
import {
  countLabels,
  cronCardOf,
  cronNoteOf,
  headTilesOf,
  type NotificationRunView,
  type NotificationsDaysRead,
  type NotificationsQueueRead,
  type NotificationsTodayRead,
  RUN_COLUMNS,
  runHeadlineOf,
} from './notificationsModel';
import type { NotificationsTab } from './notificationsSearch';
import * as N from './notificationsWords';
import { BoardSendTest, BoardStaffPane, type FakeAnswer } from './staff/staffBoard';
import { STAFF_MAIL_PENDING } from './staff/staffFixtures';

const MODES: ReadonlyArray<{ key: GoLetter; name: string; icon: typeof faInbox }> = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
];

export type NotificationsBoardProps = {
  summary?: HealthSummaryView;
  queue?: NotificationsQueueRead;
  today?: NotificationsTodayRead;
  days?: NotificationsDaysRead;
  /** The flush's ticks, newest first; `undefined` while the first page loads. */
  ticks?: readonly NotificationRunView[] | undefined;
  /** The tick chosen at the start (the URL's `run`); else the newest. */
  initialRun?: string;
  initialTab?: NotificationsTab;
  /** The runs drawer open on this cron. */
  drawer?: NotificationsJob;
  /** One of the page's reads failed: its toast, and nothing of it drawn. */
  failed?: 'queue' | 'today' | 'days';
  /** A viewer with `machinery.crons` (Health's press on the retry). */
  canCrons?: boolean;
  /**
   * A viewer with `machinery.notifications`: W-B's *Send a test to me* over a fake server (never
   * the mutation), its landing opening *To staff* on the test's record as the route does.
   */
  canNotify?: boolean;
  /** How the fake server answers the press. */
  sendAnswer?: FakeAnswer;
  /** The *To staff* record chosen at the start (the URL's `mail`). */
  initialMail?: string;
  now?: number;
  className?: string;
};

function Toasts({ failed }: { failed: NotificationsBoardProps['failed'] }) {
  // Said once the dock is listening (its queue drops a toast added before it subscribes).
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFailureToast(
    docked && failed === 'queue' ? FAILED_READ : null,
    N.QUEUE_FAILED,
    'notifications-queue',
  );
  useFailureToast(
    docked && failed === 'today' ? FAILED_READ : null,
    N.TODAY_FAILED,
    'notifications-today',
  );
  useFailureToast(
    docked && failed === 'days' ? FAILED_READ : null,
    N.DAYS_FAILED,
    'notifications-days',
  );
  return null;
}

/** A summary cron as the drawer's tabs read it (`machineryCrons.jobs`). */
function jobViewOf(cron: HealthCronView, now: number): CronJobView {
  const newest =
    cron.job === NOTIFICATIONS_FLUSH_JOB ? TICKS[0] : runsOf(cron.job as NotificationsJob)[0];
  return {
    job: cron.job,
    title: cron.title,
    pipeline: cron.pipeline,
    record: cron.record,
    schedule: cron.schedule,
    liveness: cronLiveness(cron.inputs, cron.schedule, now),
    inputs: cron.inputs,
    facts: { failStreak: cron.facts.failStreak, lastFailedAt: cron.facts.lastFailedAt },
    lastRun:
      newest === undefined
        ? null
        : {
            id: newest.id,
            startedAt: newest.startedAt,
            outcome: newest.outcome,
            counts: newest.counts,
            detail: null,
          },
  } as CronJobView;
}

const LABELS = countLabels();

function BoardDrawer({
  job,
  onJob,
  onClose,
  summary,
  now,
}: {
  job: NotificationsJob;
  onJob: (job: NotificationsJob) => void;
  onClose: () => void;
  summary: HealthSummaryView;
  now: number;
}) {
  const [filter, setFilter] = useState<'all' | 'worked' | 'failed'>('all');
  const crons = NOTIFICATIONS_JOBS.flatMap((j) => {
    const c = summary.crons.find((x) => x.job === j);
    return c === undefined ? [] : [c];
  });
  const all = runsOf(job);
  return (
    <CronRunsView
      open
      modal={false}
      onClose={onClose}
      title={`${N.DRAWER_PIPELINE} runs`}
      tabs={crons.map((c) => {
        const view = jobViewOf(c, now);
        return {
          job: view,
          label: N.CRON_TAB[c.job as NotificationsJob],
          headline: view.lastRun === null ? null : runHeadlineOf(view.lastRun),
        };
      })}
      job={job}
      onJobChange={(j) => onJob(j as NotificationsJob)}
      strip={{
        ticks: all.map((r) => ({ at: r.startedAt, code: 1, ms: null })),
        truncated: false,
        from: now - 12 * 3_600_000,
        to: now,
        label: 'The last 12 hours',
      }}
      filter={filter}
      onFilterChange={setFilter}
      runs={filter === 'failed' ? [] : all}
      status="done"
      onLoadMore={() => {}}
      columns={RUN_COLUMNS[job]}
      headlineOf={runHeadlineOf}
      countLabels={LABELS}
      logFor={(run, label) => (
        <CronRunLog
          lines={tickLogOf(run)}
          more={false}
          failed={false}
          label={label}
          timeZone={ZONE}
        />
      )}
      foot={
        job === NOTIFICATIONS_RETRY_JOB ? (
          <Button size="xs" data-slot="retry-now">
            {N.RETRY_NOW}
          </Button>
        ) : (
          <ScheduleOnlyBar
            data-slot="drawer-schedule-only"
            floating={false}
            label={N.CRON_BAR}
            text={scheduleOnlyLine(N.SCHEDULE_ONLY_REASON[job])}
          />
        )
      }
      now={now}
      timeZone={ZONE}
    />
  );
}

export function NotificationsBoard({
  summary = NOTIFICATIONS_SUMMARY,
  queue = QUEUE,
  today = TODAY,
  days = DAYS,
  ticks = TICKS,
  initialRun,
  initialTab = 'skaters',
  drawer: initialDrawer,
  failed,
  canCrons = true,
  canNotify = true,
  sendAnswer = 'accepted',
  initialMail,
  now = NOW,
  className = 'h-[87.5rem] w-[90rem]',
}: NotificationsBoardProps) {
  const [run, setRun] = useState<string | undefined>(initialRun);
  const [tab, setTab] = useState<NotificationsTab>(initialTab);
  const [mail, setMail] = useState<string | undefined>(initialMail);
  // After a press the live read would hold the test's row, still sending: the fixtures' list with it.
  const [pressed, setPressed] = useState(false);
  const [drawer, setDrawer] = useState<NotificationsJob | undefined>(initialDrawer);
  const q = failed === 'queue' ? undefined : queue;
  const t = failed === 'today' ? undefined : today;
  const d = failed === 'days' ? undefined : days;
  const crons = NOTIFICATIONS_JOBS.flatMap((job) => {
    const cron = summary.crons.find((c) => c.job === job);
    return cron === undefined ? [] : [{ job, cron }];
  });
  const cards = crons.map(({ job, cron }) =>
    cronCardOf(job, cron, cronNoteOf(job, { newest: ticks?.[0], queue: q, today: t }), now, ZONE),
  );
  const laneTail = familyLaneTailOf(summary.crons, 'notifications', now);
  const counts = familyCountsOf(
    crons.map(({ cron }) => ({ verdict: readingOf(cron, now).verdict })),
  );
  const retryPress = canCrons ? (
    <Button size="xs" data-slot="retry-now" className="-ml-px">
      {N.RETRY_NOW}
    </Button>
  ) : null;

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
        status={[
          <StatusText key="digest" data-slot="digest-hour">
            {N.DIGEST_HOUR}
          </StatusText>,
        ]}
        pageKeys={[
          { keys: 'Tab', label: 'panels' },
          { keys: '↑↓', label: 'move' },
          { keys: 'G', label: 'go to' },
          { keys: '?', label: 'keys' },
        ]}
        lamp={<OverviewLamp state="live" />}
      >
        <NotificationsPage
          search={{
            ...(run !== undefined && { run }),
            ...(tab === 'staff' && { tab: 'staff' }),
            ...(mail !== undefined && { mail }),
          }}
          tab={tab}
          onTab={setTab}
          staffPane={
            <BoardStaffPane
              selected={mail}
              onSelect={setMail}
              {...(pressed && { read: STAFF_MAIL_PENDING })}
            />
          }
          sendTest={
            canNotify ? (
              <BoardSendTest
                answer={sendAnswer}
                onSent={(id) => {
                  setPressed(true);
                  setTab('staff');
                  setMail(id);
                }}
              />
            ) : null
          }
          sidebar={
            <MachineryLanes
              tails={{
                corpus: { state: 'ok', at: now - 2 * 3_600_000 },
                imagery: { state: 'paused' },
                ...(laneTail !== undefined && { notifications: laneTail }),
              }}
              selected="notifications"
              now={now}
            />
          }
          head={{
            tiles: headTilesOf({ queue: q, today: t, days: d }),
            cards,
            counts,
            retryPress,
            healthLink: (
              <Button variant="link" size="xs" data-slot="parked-health">
                {N.HEALTH_LINK}
              </Button>
            ),
          }}
          onOpenRuns={setDrawer}
          ticks={ticks}
          ticksStatus={ticks === undefined ? 'loading' : 'done'}
          onLoadMore={() => {}}
          onSelectTick={setRun}
          onBack={() => setRun(undefined)}
          logFor={(r, label) => (
            <CronRunLog
              lines={tickLogOf(r)}
              more={false}
              failed={false}
              label={label}
              timeZone={ZONE}
            />
          )}
          drawer={
            drawer === undefined ? null : (
              <BoardDrawer
                job={drawer}
                onJob={setDrawer}
                onClose={() => setDrawer(undefined)}
                summary={summary}
                now={now}
              />
            )
          }
          now={now}
          timeZone={ZONE}
        />
      </AppShell>
      {/* The dock first, so it is listening before a failure is said. */}
      <Toaster />
      <Toasts failed={failed} />
    </>
  );
}
