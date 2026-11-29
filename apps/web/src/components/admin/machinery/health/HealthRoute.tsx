import { api } from '@skating/convex/api';
import {
  HEALTH_FAMILY_TITLE,
  healthFamilyJobs,
  healthFamilyOf,
  healthTitleOf,
  MACHINERY_READ_CLOCK_MS,
} from '@skating/core';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import { useRole } from '@/lib/useRole';

import { useTickingNow } from '../../body/tabs/tabParts';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useHeldRead } from '../../shell/presence';
import { CronRunsDrawer, useFailureToast } from '../crons/CronRunsDrawer';
import type { HealthSearch } from '../healthSearch';
import { useHealthSummary } from '../healthSummary';
import { useMachinerySidebar } from '../MachineryRoute';
import type { HealthMetersView, HealthRunnableJob, HealthWeekView } from '../machineryTypes';
import { usePacedRead, utcDayStart } from '../readClock';
import type { MeterHistoryView, MeterTodayView } from '../weather/weatherModel';
import { type HealthPageState, HealthView } from './HealthView';
import { healthPageOf, runNowGate } from './healthModel';
import { type LinkTo, RunNowButton } from './healthParts';
import * as H from './healthWords';
import { type HealthWrites, useLiveHealthWrites } from './useHealthWrites';

/**
 * **Machinery › Health, wired** — the page `/admin/machinery/health` mounts (and `/admin/machinery`
 * lands on), beside the sidebar the frame hands it.
 *
 * - **The summary is the console's one read** (`useHealthSummary`: `machineryHealth.summary` on the
 *   ten-minute read clock, paced; the rail badge, the lane and the lamp draw from the same answer);
 *   never a read of its own. Every cron's verdict is re-read each second from the inputs it carries.
 * - **Its own reads**: `week` and `meters`, each sent the UTC day's start (an argument that holds all
 *   day), and Weather's two meter reads — `meterHistory` by the day, and `meterToday` by the day
 *   and paced to Machinery's ten minutes ({@link HEALTH_METER_PACE_MS}): Health draws the day's
 *   figure, not a per-minute meter (the Weather page keeps its own minute's pace). `meters` is paced
 *   the same way: its ORS and Fly rows move with every drive-time request and every settled cut.
 *   Each failure is a toast with *Try again*, never inline; what was drawn stays drawn. A summary
 *   that failed with nothing held draws the page empty (`failed`), never as loading.
 * - **The gates**: every read waits on `machinery.read`; *Run now* is drawn only for
 *   `machinery.crons` (admins), the server judging each press (a refusal is a toast with its
 *   sentence).
 * - **The drawer**: `?job=` (`validateHealthSearch`: a cron whose family has no built page) opens the
 *   runs drawer, its tabs the family's crons, *Run now* in its foot for the six.
 *
 * `writes` overrides the live write (a test's own).
 */
export function HealthRoute({ writes: writesOverride }: { writes?: HealthWrites } = {}) {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const canCrons = can('machinery.crons');
  const tick = useTickingNow(TICK_MS);
  const day = utcDayStart(tick);
  const { summary, failed: summaryFailed } = useHealthSummary();
  const sidebar = useMachinerySidebar('health');
  const search = useSearch({ strict: false }) as HealthSearch;
  const liveWrites = useLiveHealthWrites();
  const writes = writesOverride ?? liveWrites;

  // ── The page's own reads ──
  const { reads } = useConsoleReadSet({
    week: canRead ? read(api.machineryHealth.week, { day }) : null,
    history: canRead ? read(api.machineryWeather.meterHistory, { now: day }) : null,
  });
  const [pace, setPace] = useState(true);
  const { reads: meterReads } = useConsoleReadSet({
    today: canRead && pace ? read(api.machineryWeather.meterToday, { now: day }) : null,
  });
  const todayAsked = meterReads.today as Loadable<MeterTodayView>;
  const paced = usePacedRead(loaded(todayAsked), HEALTH_METER_PACE_MS, sameMeter);
  if (paced.ask !== pace) setPace(paced.ask);
  // `meters` reads today's ORS row (patched by every drive-time request) and the season's
  // `imageryCounts` row (patched by every cut the pump settles): paced as today's Open-Meteo figure
  // is, so neither churn runs an execution for this tab more than once in ten minutes.
  const [metersPace, setMetersPace] = useState(true);
  const { reads: metersReads } = useConsoleReadSet({
    meters: canRead && metersPace ? read(api.machineryHealth.meters, { day }) : null,
  });
  const metersAsked = metersReads.meters as Loadable<HealthMetersView>;
  const metersPaced = usePacedRead(loaded(metersAsked), HEALTH_METER_PACE_MS, sameMeters);
  if (metersPaced.ask !== metersPace) setMetersPace(metersPaced.ask);

  const weekAsked = reads.week as Loadable<HealthWeekView>;
  const historyAsked = reads.history as Loadable<MeterHistoryView>;
  useFailureToast(isFailed(weekAsked) ? weekAsked : null, H.WEEK_FAILED, 'health-week');
  useFailureToast(isFailed(metersAsked) ? metersAsked : null, H.METERS_FAILED, 'health-meters');
  useFailureToast(
    isFailed(todayAsked) ? todayAsked : null,
    H.OPEN_METEO_FAILED,
    'health-meter-today',
  );
  useFailureToast(
    isFailed(historyAsked) ? historyAsked : null,
    H.OPEN_METEO_HISTORY_FAILED,
    'health-meter-history',
  );
  // Held through the day's turn; a failed read draws nothing as current (never zeros).
  const week = useHeldRead(loaded(weekAsked), !canRead || isFailed(weekAsked));
  const meters = useHeldRead(metersPaced.value, !canRead || isFailed(metersAsked));
  const history = useHeldRead(loaded(historyAsked), !canRead || isFailed(historyAsked));
  const today = isFailed(todayAsked) ? undefined : paced.value;

  const page: HealthPageState =
    !canRead || summary === undefined
      ? // A summary that failed with nothing held is its toast, never a shimmer that waits forever.
        canRead && summaryFailed === true
        ? { kind: 'failed' }
        : { kind: 'loading' }
      : {
          kind: 'view',
          view: healthPageOf({
            summary,
            week,
            meters,
            openMeteoToday: today?.weighted,
            openMeteoHistory: history,
            weekFailed: isFailed(weekAsked),
            now: tick,
          }),
        };

  // ── The drawer ──
  const go = useCallback(
    (next: HealthSearch, replace: boolean) =>
      void navigate({
        to: '/admin/machinery/health',
        search: next as never,
        ...(replace && { replace: true }),
      }),
    [navigate],
  );
  const gateOf = (job: HealthRunnableJob) => runNowGate(job, summary, canCrons);
  const drawerJob = search.job;
  const family = drawerJob === undefined ? null : healthFamilyOf(drawerJob);
  const drawer =
    drawerJob === undefined || family === null || !canRead ? null : (
      <CronRunsDrawer
        job={drawerJob}
        open
        onClose={() => go({}, false)}
        tabs={healthFamilyJobs(family)}
        onJobChange={(job) => go({ job }, true)}
        pipeline={HEALTH_FAMILY_TITLE[family]}
        labelOf={healthTitleOf}
        footOf={(job) => {
          const gate = runNowGate(job, summary, canCrons);
          return gate === null ? null : (
            <RunNowButton gate={gate} title={healthTitleOf(job)} onPress={writes.runNow} wide />
          );
        }}
      />
    );

  return (
    <HealthView
      sidebar={sidebar}
      page={page}
      drawer={drawer}
      linkTo={routerLink}
      gateOf={gateOf}
      onRunNow={writes.runNow}
      now={tick}
    />
  );
}

/** A link through the router: the path, and its query as the route's search. */
const routerLink: LinkTo = (href) => {
  const [path = href, query] = href.split('?');
  return (
    <Link
      to={path as never}
      search={(query === undefined ? {} : Object.fromEntries(new URLSearchParams(query))) as never}
    />
  );
};

/** Two answers of today's meter that draw the same. */
const sameMeter = (a: MeterTodayView, b: MeterTodayView) =>
  a.utcDayMs === b.utcDayMs && a.calls === b.calls && a.weighted === b.weighted;

/** Two answers of `meters` that draw the same. */
const sameMeters = (a: HealthMetersView, b: HealthMetersView) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * How long Health's Open-Meteo figure rests after it moves: Machinery's ten-minute read clock, so
 * an append patching today's row all hour costs this tab at most seven executions an hour (sixty at
 * the Weather page's minute).
 */
export const HEALTH_METER_PACE_MS = MACHINERY_READ_CLOCK_MS;

/** How often the verdicts and the ages are re-read. */
const TICK_MS = 1_000;
