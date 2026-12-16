import { api } from '@skating/convex/api';
import {
  MACHINERY_READ_CLOCK_MS,
  NOTIFICATIONS_FLUSH_JOB,
  NOTIFICATIONS_JOBS,
  NOTIFICATIONS_RETRY_JOB,
  type NotificationsJob,
} from '@skating/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useCallback, useMemo, useState } from 'react';

import { Button } from '@/components/kit/button';
import { ScheduleOnlyBar } from '@/components/kit/schedule-only-bar';
import { useRole } from '@/lib/useRole';

import { useTickingNow } from '../../body/tabs/tabParts';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import {
  CronRunsDrawer,
  LiveCronRunLog,
  useCronRunsRead,
  useFailureToast,
} from '../crons/CronRunsDrawer';
import { familyCountsOf } from '../family/familyModel';
import { readingOf, runNowGate } from '../health/healthModel';
import { useLiveHealthWrites } from '../health/useHealthWrites';
import { useHealthSummary } from '../healthSummary';
import { laneOfFamily } from '../MachineryLanes';
import { useMachinerySidebar } from '../MachineryRoute';
import type { HealthCronView, HealthSummaryView } from '../machineryTypes';
import { useMachineryReadClock, usePacedRead, utcDayStart } from '../readClock';
import { scheduleOnlyLine } from '../words/machineryWords';
import { GroupsPane } from './groups/GroupsPane';
import { NotificationsPage } from './NotificationsPage';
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
import { type NotificationsSearch, type NotificationsTab, tabOf } from './notificationsSearch';
import * as N from './notificationsWords';
import { RefLookup } from './ref/RefLookup';
import { SendTestAction } from './staff/SendTestAction';
import { StaffMailPane } from './staff/StaffMailPane';

/**
 * **Machinery › Notifications, wired** (B01-8g-2, D386–D391) — the page
 * `/admin/machinery/notifications` mounts:
 *
 * - **The console's one Health summary** (`useHealthSummary`, never a read of its own): the three
 *   crons' verdicts, re-read on the browser's clock, for the cron strip and the head's counts.
 * - **`machineryNotifications.queue({ now })`** and **`.today({ day })`**, each **paced at ten
 *   minutes** (`usePacedRead`, Machinery's read clock); **`.days({ day })`** keyed on the UTC day
 *   (about once a day). *Today* is the UTC day (the founder's default; the head says so): the day
 *   passed is the read clock's UTC midnight, the server's `pageDayOf` the one rule.
 * - **The flush's runs** (`machineryCrons.runsPage` through `useCronRunsRead`, 25 a page, older as
 *   the list nears its end) — the tick list, and the flush card's last counts — and the selected
 *   tick's log (`runLog`, `LiveCronRunLog`).
 * - **The runs drawer** on the URL's `job` (Flush · Retry · Prompt; Health's `?job=` for these
 *   lands here): *Retry parked now* (Health's press, `machinery.crons`) in the retry's foot and on its
 *   card, *Runs on schedule only* with a reason in the other two's.
 *
 * Every read failure is a toast with *Try again* (D268), and what it held isn't drawn as current.
 * Every read waits on `machinery.read`. The REF box (`ref/RefLookup`, its own read on Find) sits at
 * the tabs' end; a staff record it finds opens on *To staff*. *Groups* (B08-3a, `groups/GroupsPane`):
 * the skating groups, the archive's day counts, and deleting one sender's mail. W-B's slots: `StaffMailPane` on *To staff*, `SendTestAction`
 * only for a viewer with `machinery.notifications`. Nothing here sends an event (no count of people).
 */

/** How long a paced read rests after an answer that moved. */
export const NOTIFICATIONS_PACE_MS = MACHINERY_READ_CLOCK_MS;

const PATH = '/admin/machinery/notifications';
const same = <T,>(a: T, b: T) => a === b || JSON.stringify(a) === JSON.stringify(b);
const LABELS = countLabels();

/** The family's three crons from the summary, in the page's order; a cron it lacks is left out. */
export function notificationCronsOf(
  summary: HealthSummaryView | undefined,
): { job: NotificationsJob; cron: HealthCronView }[] | null {
  if (summary === undefined) return null;
  return NOTIFICATIONS_JOBS.flatMap((job) => {
    const cron = summary.crons.find((c) => c.job === job);
    return cron === undefined ? [] : [{ job, cron }];
  });
}

/** One paced read: its answer while it holds one and hasn't failed, and its wake for a write. */
function usePaced<T>(
  asked: Loadable<T>,
  ask: boolean,
  setAsk: (on: boolean) => void,
  key?: number,
): { value: T | undefined; wake: () => void } {
  const paced = usePacedRead(loaded(asked), NOTIFICATIONS_PACE_MS, same, key);
  if (paced.ask !== ask) setAsk(paced.ask);
  return { value: isFailed(asked) ? undefined : paced.value, wake: paced.wake };
}

export function NotificationsRoute(): ReactNode {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const clock = useMachineryReadClock();
  const day = utcDayStart(clock);
  const now = useTickingNow(1_000);
  const search = useSearch({ strict: false }) as NotificationsSearch;
  const tab = tabOf(search);

  // ── The page's own reads ──
  const [askQueue, setAskQueue] = useState(true);
  const [askToday, setAskToday] = useState(true);
  const { reads } = useConsoleReadSet({
    queue: canRead && askQueue ? read(api.machineryNotifications.queue, { now: clock }) : null,
    today: canRead && askToday ? read(api.machineryNotifications.today, { day }) : null,
    days: canRead ? read(api.machineryNotifications.days, { day }) : null,
  });
  const queueAsked = reads.queue as Loadable<NotificationsQueueRead>;
  const todayAsked = reads.today as Loadable<NotificationsTodayRead>;
  const daysAsked = reads.days as Loadable<NotificationsDaysRead>;
  useFailureToast(isFailed(queueAsked) ? queueAsked : null, N.QUEUE_FAILED, 'notifications-queue');
  useFailureToast(isFailed(todayAsked) ? todayAsked : null, N.TODAY_FAILED, 'notifications-today');
  useFailureToast(isFailed(daysAsked) ? daysAsked : null, N.DAYS_FAILED, 'notifications-days');
  const { value: queue, wake: wakeQueue } = usePaced(queueAsked, askQueue, setAskQueue);
  const { value: today } = usePaced(todayAsked, askToday, setAskToday, day);
  const days = isFailed(daysAsked) ? undefined : loaded(daysAsked);

  // ── The flush's ticks ──
  const ticks = useCronRunsRead(NOTIFICATIONS_FLUSH_JOB, 'all', canRead);
  const runs = ticks.rows as readonly NotificationRunView[] | undefined;

  // ── The summary's three crons ──
  const { summary } = useHealthSummary();
  const crons = notificationCronsOf(summary);
  const liveWrites = useLiveHealthWrites();
  const writes = can('machinery.crons') ? liveWrites : null;
  const gate = runNowGate(NOTIFICATIONS_RETRY_JOB, summary, writes !== null);
  const retryPress =
    gate === null || writes === null ? null : (
      <RetryPress
        refusal={gate.refusal}
        // A landed retry wakes the resting queue read, so *Parked* moves now, not in ten minutes.
        onPress={() => writes.runNow(NOTIFICATIONS_RETRY_JOB).finally(wakeQueue)}
      />
    );
  const cards =
    crons?.map(({ job, cron }) =>
      cronCardOf(job, cron, cronNoteOf(job, { newest: runs?.[0], queue, today }), now),
    ) ?? null;
  const counts = familyCountsOf(
    (crons ?? []).map(({ cron }) => ({ verdict: readingOf(cron, now).verdict })),
  );

  const go = useCallback(
    (next: NotificationsSearch, replace = false) =>
      void navigate({ to: PATH, search: next as never, ...(replace && { replace: true }) }),
    [navigate],
  );
  const healthLink = useMemo(
    () => (
      <Button
        variant="link"
        size="xs"
        data-slot="parked-health"
        onClick={() => void navigate({ to: '/admin/machinery/health' })}
      >
        {N.HEALTH_LINK}
      </Button>
    ),
    [navigate],
  );

  const { job, ...rest } = search;
  const drawer = (
    <CronRunsDrawer
      job={job ?? NOTIFICATIONS_FLUSH_JOB}
      open={job !== undefined}
      onClose={() => go(rest, true)}
      tabs={NOTIFICATIONS_JOBS}
      onJobChange={(next) => go({ ...rest, job: next as NotificationsJob }, true)}
      pipeline={N.DRAWER_PIPELINE}
      labelOf={(name) => N.CRON_TAB[name as NotificationsJob] ?? name}
      columnsOf={(name) => RUN_COLUMNS[name as NotificationsJob] ?? []}
      headlineOf={runHeadlineOf}
      jobHeadlineOf={(j) => (j.lastRun === null ? null : runHeadlineOf(j.lastRun))}
      countLabels={LABELS}
      footOf={(name) =>
        name === NOTIFICATIONS_RETRY_JOB ? (
          retryPress
        ) : name in N.SCHEDULE_ONLY_REASON ? (
          <ScheduleOnlyBar
            data-slot="drawer-schedule-only"
            floating={false}
            label={N.CRON_BAR}
            text={scheduleOnlyLine(
              N.SCHEDULE_ONLY_REASON[name as keyof typeof N.SCHEDULE_ONLY_REASON],
            )}
          />
        ) : null
      }
    />
  );

  const onTab = (next: NotificationsTab) => {
    const { tab: _drop, ...others } = search;
    go(next === 'skaters' ? others : { ...others, tab: next });
  };

  return (
    <NotificationsPage
      search={search}
      tab={tab}
      onTab={onTab}
      staffPane={
        <StaffMailPane
          selected={search.mail}
          onSelect={(mail) => go({ ...search, mail }, search.mail !== undefined)}
        />
      }
      groupsPane={<GroupsPane />}
      refBox={
        canRead ? (
          <RefLookup onOpenStaffMail={(mail) => go({ ...search, tab: 'staff', mail })} />
        ) : null
      }
      sendTest={
        can('machinery.notifications') ? (
          <SendTestAction onSent={(mail) => go({ ...search, tab: 'staff', mail })} />
        ) : null
      }
      sidebar={<Sidebar />}
      head={{ tiles: headTilesOf({ queue, today, days }), cards, counts, retryPress, healthLink }}
      onOpenRuns={(next) => go({ ...search, job: next })}
      ticks={canRead ? runs : []}
      ticksStatus={canRead ? ticks.status : 'done'}
      onLoadMore={ticks.loadMore}
      onSelectTick={(run) => go({ ...search, run }, search.run !== undefined)}
      onBack={() => {
        const { run: _drop, ...others } = search;
        go(others, true);
      }}
      logFor={(run, label) => <LiveCronRunLog run={run} label={label} />}
      drawer={drawer}
      now={now}
    />
  );
}

/** The sidebar with the family's lane lit (Health's, until the lane lands with the page). */
function Sidebar() {
  return useMachinerySidebar(laneOfFamily('notifications'));
}

/** *Retry parked now*: Health's press, busy while out, drawn disabled with the reason it'd refuse. */
function RetryPress({
  refusal,
  onPress,
}: {
  refusal: string | null;
  onPress: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="xs"
      data-slot="retry-now"
      {...(refusal !== null && { title: refusal })}
      disabled={refusal !== null}
      loading={busy}
      className="-ml-px"
      onClick={() => {
        if (busy) return;
        setBusy(true);
        void onPress().finally(() => setBusy(false));
      }}
    >
      {N.RETRY_NOW}
    </Button>
  );
}
