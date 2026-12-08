import { api } from '@skating/convex/api';
import {
  type LedgerMeterKey,
  metricDay,
  metricDayStart,
  SENTINEL_LOWS_CAPABILITY,
  seasonStartYear,
} from '@skating/core';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useRef, useState } from 'react';

import { useRole } from '@/lib/useRole';
import { useTickingNow } from '../../body/tabs/tabParts';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useHeldRead } from '../../shell/presence';
import { CronRunsPane } from '../crons';
import { LiveCronRunLog, useFailureToast } from '../crons/CronRunsDrawer';
import { dayClock } from '../crons/cronFormat';
import { CRON_WORDS } from '../crons/cronWords';
import { ledgerAccessOf, writesLedger } from '../ledger/ledgerGates';
import { meterMonthUnits } from '../ledgerLimits';
import { ledgerHref } from '../ledgerSearch';
import { useLedgerTotals } from '../ledgerTotals';
import { useMachinerySidebar } from '../MachineryRoute';
import { METER_PACE_MS, useMachineryReadClock, usePacedRead, utcDayStart } from '../readClock';
import type { WeatherJob, WeatherSearch } from '../weatherSearch';
import { useLiveWeatherWrites, type WeatherWrites } from './useWeatherWrites';
import { WeatherActions } from './WeatherActions';
import { WeatherCronDetail } from './WeatherCronDetail';
import { LedgerRatesLinkContext } from './WeatherHead';
import { type WeatherPageState, WeatherView } from './WeatherView';
import {
  COUNT_LABELS,
  cronLabel,
  type MeterHistoryView,
  type MeterTodayView,
  meterFacts,
  RUN_COLUMNS,
  runHeadline,
  runOf,
  type SentinelLowsRead,
  selectedCron,
  sentinelFacts,
  type WeatherPageView,
  weatherLaneTailFromPage,
  weatherReading,
} from './weatherModel';
import * as W from './weatherWords';

/**
 * **Machinery › Weather, wired** — the page `/admin/machinery/weather` mounts, beside the sidebar the
 * layout hands it. Its place comes from the URL (`job`, the selected cron; validated by
 * `validateWeatherSearch`); with none, the most urgent cron is shown. Every read goes through the
 * console's one read layer.
 *
 * - **The page is read on Machinery's read clock** (`machineryWeather.page` with core's
 *   `machineryReadClock`, ten minutes; held through the clock's turn and never past a failure); the
 *   crons' verdicts are re-read every second from the inputs it carries, by core's rules, so a row
 *   turns late or quiet on the second it does. What only the server judges (*Run now*'s refusal)
 *   may lag the clock by up to ten minutes, always toward refusing: the press is judged again on
 *   the server's own clock.
 * - **The meter** is two reads, each sent the UTC day's start (an argument that holds all day):
 *   today's one row (`meterToday`, patched by every Open-Meteo request during an append), paced to
 *   one execution a minute while it churns (`usePacedRead`), and the days before it
 *   (`meterHistory`, rows that no longer change).
 * - **The meter's limit** is the one the founder typed in the Cost ledger, from the frame's one
 *   `ledger.totals` read (`useLedgerTotals`: no read of the page's own); none typed, none drawn, and
 *   *Enter one* links the ledger's Rates for a viewer who may type it (`machinery.ledger`).
 * - **The sentinels' lows** (`sentinelLows.forSeason`, the Overview's read) for a viewer its
 *   capability admits.
 * - **Every read waits on `machinery.read`**; **the writes on `machinery.weather`** — a viewer
 *   without it gets the page with no bar.
 *
 * `writes` overrides the live writes (a test's own).
 */
export function WeatherRoute({ writes: writesOverride }: { writes?: WeatherWrites } = {}) {
  const navigate = useNavigate();
  const { can } = useRole();
  const canRead = can('machinery.read');
  const now = useMachineryReadClock();
  const day = utcDayStart(now);
  const tick = useTickingNow(TICK_MS);
  const search = useSearch({ strict: false }) as WeatherSearch;
  const detailRef = useRef<HTMLElement | null>(null);
  const liveWrites = useLiveWeatherWrites();
  const writes = can('machinery.weather') ? (writesOverride ?? liveWrites) : null;

  // ── The page and the meter ──
  const {
    reads,
    retry: retryPage,
    pending: pagePending,
  } = useConsoleReadSet({
    page: canRead ? read(api.machineryWeather.page, { now }) : null,
    history: canRead ? read(api.machineryWeather.meterHistory, { now: day }) : null,
  });
  const [pace, setPace] = useState(true);
  const { reads: meterReads } = useConsoleReadSet({
    today: canRead && pace ? read(api.machineryWeather.meterToday, { now: day }) : null,
  });
  const todayAsked = meterReads.today as Loadable<MeterTodayView>;
  const paced = usePacedRead(loaded(todayAsked), METER_PACE_MS, sameMeter);
  if (paced.ask !== pace) setPace(paced.ask);
  // A failed meter read is a toast with *Try again*; the count it held is not drawn as current (no
  // number, and *Run now*'s meter half is then judged on the press), nor a failed history as days
  // with nothing recorded (no line).
  const historyAsked = reads.history as Loadable<MeterHistoryView>;
  useFailureToast(
    isFailed(todayAsked) ? todayAsked : null,
    W.METER_TODAY_FAILED,
    'weather-meter-today',
  );
  useFailureToast(
    isFailed(historyAsked) ? historyAsked : null,
    W.METER_HISTORY_FAILED,
    'weather-meter-history',
  );
  const pageAsked = reads.page as Loadable<WeatherPageView>;
  const answered = loaded(pageAsked);
  const held = useHeldRead(answered ?? undefined, !canRead || isFailed(pageAsked));
  const view: WeatherPageView | null = held ?? null;
  const page: WeatherPageState = isFailed(pageAsked)
    ? { kind: 'failed', retry: retryPage, retrying: pagePending }
    : held !== undefined
      ? { kind: 'view', view: held }
      : { kind: 'loading' };
  const today = isFailed(todayAsked) ? undefined : paced.value;
  const history = loaded(historyAsked);
  const sidebar = useMachinerySidebar(
    'weather',
    view === null ? undefined : { weather: weatherLaneTailFromPage(view) },
  );

  // ── The meter's typed limit (the frame's `totals`; withheld, loading or failed: none said) ──
  const ledger = useLedgerTotals().totals;
  const meter = meterFacts(
    today,
    history,
    view?.dueToday,
    ledger?.limits,
    meterMonthUnits(ledger?.metersThisMonth, 'open-meteo'),
  );
  const ratesLink = writesLedger(ledgerAccessOf(can)) ? ledgerRatesLink : null;

  // ── The sentinels ──
  const canLows = can(SENTINEL_LOWS_CAPABILITY);
  const season = view === null ? null : seasonYear(view.gate.season);
  const { reads: lowsReads } = useConsoleReadSet({
    lows:
      canLows && view !== null
        ? read(api.sentinelLows.forSeason, {
            ...(season !== null && { season }),
            now: metricDayStart(metricDay(now)),
          })
        : null,
  });
  const lows = loaded(lowsReads.lows as Loadable<SentinelLowsRead>);
  const sentinels = sentinelFacts(lows, canLows);

  // ── Navigation ──
  const go = useCallback(
    (next: WeatherSearch, replace: boolean) =>
      void navigate({
        to: '/admin/machinery/weather',
        search: next as never,
        ...(replace && { replace: true }),
      }),
    [navigate],
  );
  const selected = view === null ? null : selectedCron(view.crons, search.job, tick, view.failing);

  return (
    <LedgerRatesLinkContext.Provider value={ratesLink}>
      <WeatherView
        sidebar={sidebar}
        page={page}
        meter={meter}
        sentinels={sentinels}
        selected={selected}
        chosen={search.job !== undefined}
        onOpen={(job: WeatherJob) => go({ job }, search.job !== undefined)}
        onBack={() => go({}, true)}
        now={tick}
        detailRef={detailRef}
        detail={(cron) => {
          const run = runOf(cron);
          return (
            <WeatherCronDetail
              cron={cron}
              reading={weatherReading(cron, tick, view?.failing)}
              page={view as WeatherPageView}
              sentinels={sentinels}
              now={tick}
              log={
                run === null ? null : (
                  <LiveCronRunLog
                    key={run.id}
                    run={run}
                    label={CRON_WORDS.logLabel(dayClock(run.startedAt, tick))}
                  />
                )
              }
              runs={
                <CronRunsPane
                  key={cron.job}
                  job={cron.job}
                  labelOf={cronLabel}
                  {...(search.run !== undefined &&
                    search.job === cron.job && { openRun: search.run })}
                  columnsOf={(job) => RUN_COLUMNS[job as WeatherJob] ?? []}
                  headlineOf={(r) => runHeadline(cron.job, r)}
                  jobHeadlineOf={(j) => (j.lastRun === null ? null : runHeadline(j.job, j.lastRun))}
                  countLabels={COUNT_LABELS}
                />
              }
              seasonsLink={can('season.read') ? <Link to="/admin/seasons" /> : null}
              actions={
                view === null ? null : (
                  <WeatherActions
                    page={view}
                    cron={cron}
                    meterWeighted={today?.weighted ?? null}
                    writes={writes}
                    canRunExpensive={can('machinery.expensive')}
                    pane={detailRef}
                  />
                )
              }
            />
          );
        }}
      />
    </LedgerRatesLinkContext.Provider>
  );
}

/** *Enter one*: the ledger's Rates, opened on the meter's limit (`?rates=1&rate=<meter>.limit`). */
const ledgerRatesLink = (limit: { meter: LedgerMeterKey }) => {
  const href = ledgerHref({ rates: true, rate: `${limit.meter}.limit` });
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

/** How often the crons' verdicts and the rows' ages are re-read. */
const TICK_MS = 1_000;

/** The sentinels' season from the gate's label, or `null` when it isn't one (no season yet). */
function seasonYear(label: string): number | null {
  try {
    return seasonStartYear(label);
  } catch {
    return null;
  }
}
