import {
  OPEN_METEO_FREE_PER_DAY,
  OPEN_METEO_FREE_PER_HOUR,
  OPEN_METEO_FREE_PER_MINUTE,
  OPEN_METEO_PAID_TRIGGER_PER_DAY,
} from '@skating/core';
import type { ReactNode } from 'react';

import { Meter } from '@/components/kit/meter';
import { Note } from '@/components/kit/note';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { cn } from '@/lib/utils';

import { clock } from '../corpus/runFormat';
import { dayWords } from '../imagery/imageryModel';
import {
  type ArchiveFacts,
  archiveFacts,
  lakeNightWords,
  type MeterFacts,
  type SentinelFacts,
  type WeatherPageView,
} from './weatherModel';
import * as W from './weatherWords';

/**
 * **The Weather page's head** (board 6.5) — spanning the list and the detail: the page word and its
 * kicker, then the five stats.
 *
 * - **Open-Meteo · today, UTC**: today's weighted calls on the kit's Meter against Open-Meteo's
 *   published 10,000 a day, D158's 7,000 marked; yesterday and the week's peak; and, when the crons
 *   still due today have run before, *about N more from the crons due today* (their last runs'
 *   calls, never a forecast of the app's own share). The free plan's hour and minute limits are the
 *   meter's name and tooltip.
 * - **Last stored night · the sentinels**: each sentinel's last stored overnight air low, in °F —
 *   an air temperature at a named site, never a word about the water (D3) — the night they are for
 *   (drawn as its date, so kept lows never pass for last night's), and how many had a low.
 * - **Archive**: the filter append's cells stored of the registry, and the bays' word; *so far*
 *   while it runs; the last append's day while the season is shut.
 * - **Cell registry**, **NWS alerts**.
 *
 * While the archive's season is shut, a note says so (the head's one line).
 */
export type WeatherHeadProps = {
  page: WeatherPageView;
  meter: MeterFacts;
  sentinels: SentinelFacts;
  now: number;
  timeZone?: string;
  /** The console's narrow rule: the stats two to a row. */
  narrow?: boolean;
  className?: string;
};

export function WeatherHead({
  page,
  meter,
  sentinels,
  now,
  timeZone,
  narrow = false,
  className,
}: WeatherHeadProps) {
  const archive = archiveFacts(page, now, timeZone);
  return (
    <header
      data-slot="weather-head"
      data-gate={page.gate.open ? 'open' : 'shut'}
      className={cn('flex min-w-0 flex-col border-0 border-b border-solid border-line', className)}
    >
      <div className="flex min-w-0 items-end gap-(--space-3_5) px-gutter pt-(--space-4)">
        <h1
          data-slot="page-word"
          className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase"
        >
          {W.WEATHER}
        </h1>
        <span
          data-slot="weather-kicker"
          className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
        >
          {W.HEAD_KICKER}
        </span>
      </div>
      <StatGrid
        data-slot="weather-stats"
        columns={narrow ? 2 : 5}
        // The board's cells take their content's width, the last the rest.
        style={
          narrow ? undefined : { gridTemplateColumns: 'repeat(4, max-content) minmax(0, 1fr)' }
        }
        className="px-gutter pt-(--space-3_5) pb-(--space-3)"
      >
        {meterStat(meter)}
        {sentinelStat(sentinels)}
        {archiveStat(archive)}
        <StatTile
          key="registry"
          data-slot="stat-registry"
          label={W.REGISTRY}
          // An empty state's words sit under a dash: the stat's large type is for numbers (a
          // sentence there ran past the head's edge at 1440).
          value={page.registry.filter.cells === null ? W.NO_RUN : count(page.registry.filter.cells)}
          {...(page.registry.filter.cells === null ? { tone: 'dim' as const } : { unit: W.CELLS })}
          sub={
            page.registry.filter.completedAt === null
              ? `${W.NOT_COUNTED} · ${W.COUNTED_AFTER_WALK.toLowerCase()}`
              : W.reconciled(weekdayOrDay(page.registry.filter.completedAt, now, timeZone))
          }
        />
        <StatTile
          key="alerts"
          data-slot="stat-alerts"
          label={W.ALERTS}
          value={page.alerts.checkedAt === null ? W.NO_RUN : count(page.alerts.active)}
          {...(page.alerts.checkedAt === null ? { tone: 'dim' as const } : { unit: W.ACTIVE })}
          sub={
            page.alerts.checkedAt === null
              ? W.NOT_FETCHED
              : W.alertsSub(
                  page.alerts.statesAnswered,
                  page.alerts.statesAsked,
                  clock(page.alerts.checkedAt, timeZone),
                )
          }
        />
      </StatGrid>
      {!page.gate.open && (
        <Note data-slot="weather-shut" className="mx-gutter mb-(--space-3)">
          {page.gate.closesOn === null
            ? W.SEASON_SHUT_NOTE
            : W.seasonClosedOn(isoDay(page.gate.closesOn))}
        </Note>
      )}
    </header>
  );
}

const count = (n: number) => n.toLocaleString('en-US');

/** "Sunday" within the week, else "Sat 3 Oct": when a walk completed, in the viewer's zone. */
function weekdayOrDay(at: number, now: number, timeZone?: string) {
  return now - at < 6 * 86_400_000
    ? new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(at)
    : dayWords(at, timeZone);
}

/** A lake date the season stored (`YYYY-MM-DD`), as "Sat 3 Oct": a label, read in UTC. */
function isoDay(iso: string) {
  const at = Date.parse(`${iso}T12:00:00Z`);
  return Number.isFinite(at) ? dayWords(at, 'UTC') : iso;
}

function meterStat(meter: MeterFacts): ReactNode {
  const limits = W.meterLimits(
    OPEN_METEO_FREE_PER_DAY,
    OPEN_METEO_FREE_PER_HOUR,
    OPEN_METEO_FREE_PER_MINUTE,
  );
  return (
    <StatTile
      key="meter"
      data-slot="stat-meter"
      label={W.METER}
      value={meter.today === null ? '—' : count(meter.today)}
      unit={W.WEIGHTED_CALLS}
      {...(meter.tone !== 'default' && { tone: meter.tone })}
      sub={
        <span className="flex flex-col gap-(--space-1_5)">
          <span title={limits} className="block w-[9.375rem] pt-(--space-1) pb-(--space-0_5)">
            <Meter
              data-slot="weather-meter"
              aria-label={limits}
              value={meter.today}
              min={0}
              max={OPEN_METEO_FREE_PER_DAY}
              mark={OPEN_METEO_PAID_TRIGGER_PER_DAY}
              warnAt={OPEN_METEO_PAID_TRIGGER_PER_DAY}
              badAt={OPEN_METEO_FREE_PER_DAY}
            />
          </span>
          <span data-slot="meter-of">
            {W.meterOf(OPEN_METEO_FREE_PER_DAY, OPEN_METEO_PAID_TRIGGER_PER_DAY)}
          </span>
          {meter.history && (
            <span data-slot="meter-history">{W.meterHistoryLine(meter.yesterday, meter.peak)}</span>
          )}
          {meter.due !== null && <span data-slot="meter-due">{W.dueTodayLine(meter.due)}</span>}
        </span>
      }
    />
  );
}

function sentinelStat(facts: SentinelFacts): ReactNode {
  if (facts.kind !== 'value') {
    return (
      <StatTile
        key="sentinels"
        data-slot="stat-sentinels"
        label={W.SENTINELS}
        value={W.NO_RUN}
        tone="dim"
        sub={
          facts.kind === 'hidden'
            ? `${W.SENTINELS_HIDDEN} · ${W.SENTINELS_HIDDEN_SUB.charAt(0).toLowerCase()}${W.SENTINELS_HIDDEN_SUB.slice(1)}`
            : W.SENTINELS_NONE_SUB
        }
      />
    );
  }
  return (
    <StatTile
      key="sentinels"
      data-slot="stat-sentinels"
      label={W.SENTINELS}
      value={
        <span className="inline-flex items-baseline gap-(--space-3_5)">
          {facts.sites.map((s) => (
            <span
              key={s.key}
              data-slot="sentinel"
              title={s.name}
              className="inline-flex items-baseline gap-(--space-2)"
            >
              <span className="font-(family-name:--family-sans) text-[0.5625rem] font-medium tracking-[0.18em] text-fg3 uppercase">
                {s.short}
              </span>
              <span className={cn(s.f === null && 'text-fg3')}>{s.f === null ? '—' : s.f}</span>
            </span>
          ))}
        </span>
      }
      unit={W.DEGREES_F}
      sub={W.sentinelsSub(lakeNightWords(facts.night), facts.had, facts.of)}
    />
  );
}

function archiveStat(a: ArchiveFacts): ReactNode {
  const value =
    a.stored === null
      ? '—'
      : a.of === null
        ? count(a.stored)
        : `${count(a.stored)} / ${count(a.of)}`;
  return (
    <StatTile
      key="archive"
      data-slot="stat-archive"
      data-running={a.running ? '' : undefined}
      label={a.kicker}
      value={value}
      unit={a.running ? W.soFar(W.CELLS) : W.CELLS}
      {...(a.tone !== 'default' && { tone: a.tone })}
      sub={
        <span className={cn(a.tone === 'warn' && 'text-warn', a.tone === 'bad' && 'text-bad')}>
          {a.sub}
        </span>
      }
    />
  );
}
