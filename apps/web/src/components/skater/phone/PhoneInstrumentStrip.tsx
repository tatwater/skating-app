import {
  reportEndMs,
  type SheetReport,
  sheetReducer,
  sheetSkateStart,
  silhouetteAround,
  updateReport,
} from '@skating/core';
import { useCallback, useMemo } from 'react';

import { updateSheet } from '@/lib/sheetStore';
import { cn } from '@/lib/utils';
import { BodySilhouette } from '../../BodySilhouette';
import { Button } from '../../kit/button';
import { dayLabel } from '../panels/panelTime';
import { AddTrack } from '../sheet/AddTrack';
import { LakePlaceLine } from '../sheet/LakePlaceLine';
import { useBayBehind, useNearBay } from '../sheet/useBayBehind';
import type { SheetBody } from '../sheet/useSheetBody';
import { useSkateWeather, useSkateWindowHours } from '../sheet/useSkateWeather';
import { PhoneWeather } from '../sheet/WeatherBand';

/**
 * The report sheet's instrument on a phone (boards 9.8, 9.9): the lake shrunk to its outline beside
 * its name and when you were there — the summary strip at the head of the one column, where the
 * desktop draws the map, the day's ruler and the weather band. No second map instance on a phone;
 * the When panel's chips below set the time the ruler would (D192's ladder, the keyboard path). The
 * weather is the band's one line, under both, with the same way to correct it.
 */
export function PhoneInstrumentStrip({
  report,
  body,
  inert,
  onChange,
  now = Date.now(),
}: {
  report: SheetReport;
  body: SheetBody | null;
  /** Posting, or a sent Post: shown, not offered. */
  inert: boolean;
  /** Change the lake (the one Report's): asks first, as the desktop tab's × does. Not given for a
   * lake that can't be. */
  onChange?: () => void;
  now?: number;
}) {
  const name = report.bodyName ?? body?.name ?? 'This lake';
  const timeZone = body?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const endMs = reportEndMs(report);
  const hours = useSkateWeather(body?.waterBodyId, endMs, timeZone);
  const windowHours = useSkateWindowHours(hours, endMs, sheetSkateStart(report.sheet));
  const dispatch = useCallback(
    (action: Parameters<typeof sheetReducer>[1]) =>
      updateSheet((p) =>
        updateReport(p, report.id, (r) => ({ ...r, sheet: sheetReducer(r.sheet, action) })),
      ),
    [report.id],
  );
  // On the bay they found the lake by, as the desktop's map opens (`useBayBehind`). The outline is all this one
  // draws, so the only thing of theirs that could be off it is a track.
  const bay = useBayBehind(body);
  const bayName = useNearBay(body)?.name;
  const onBay = useMemo(
    () =>
      body?.silhouette && body.polygon && bay !== undefined && report.activityId === undefined
        ? { ...body.silhouette, ...silhouetteAround(body.polygon, bay) }
        : undefined,
    [body?.silhouette, body?.polygon, bay, report.activityId],
  );
  return (
    <section
      data-slot="phone-instrument"
      aria-label="The lake and the day"
      inert={inert}
      className={cn(
        'flex shrink-0 flex-col gap-(--space-2_5) border-0 border-b border-solid border-line px-(--space-4) py-(--space-3_5)',
        inert && 'opacity-50',
      )}
    >
      <div className="flex items-stretch gap-(--space-3)">
        <div className="flex size-23 shrink-0 items-center justify-center border border-solid border-line bg-panel">
          {onBay !== undefined ? (
            // As big as the frame, which is what cuts the lake off.
            <BodySilhouette data={onBay} size={90} />
          ) : body?.silhouette ? (
            <BodySilhouette data={body.silhouette} size={82} />
          ) : (
            <span aria-hidden="true" className="text-assist text-fg3">
              …
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-(--space-1_5)">
          <h2 className="m-0 line-clamp-2 min-w-0 text-[1rem] leading-tight font-semibold tracking-head text-fg uppercase">
            {name}
          </h2>
          {/* The button goes under a long place, never into the name's room. */}
          <div className="flex flex-wrap items-center gap-x-(--space-3) gap-y-(--space-2)">
            <LakePlaceLine
              report={report}
              body={body}
              onBay={onBay !== undefined ? bayName : undefined}
              className="empty:hidden"
            />
            {onChange !== undefined && (
              <Button size="xs" data-attr="phone-instrument-change" onClick={onChange}>
                Change lake
              </Button>
            )}
          </div>
          <span
            data-slot="phone-instrument-when"
            className="font-(family-name:--family-mono) text-mono-sm text-fg1"
          >
            {whenLine(report, timeZone, now)}
          </span>
          {/* Under the when line, from its left edge: the import's own end alignment is the map's. Its
              link's text is set in from its box, so the box goes out by that; *Remove track* has a border. */}
          <AddTrack
            report={report}
            timeZone={timeZone}
            className="-ml-(--space-2) has-[[data-attr=remove-track]]:ml-0 flex flex-wrap gap-(--space-2) [&>fieldset]:items-start"
          />
        </div>
      </div>
      {body !== null ? (
        <PhoneWeather
          hours={hours}
          windowHours={windowHours}
          endMs={endMs}
          timeZone={timeZone}
          sun={endMs !== undefined ? body.sunAt(endMs) : null}
          report={report}
          dispatch={dispatch}
        />
      ) : null}
    </section>
  );
}

/**
 * "Today · 9:30–11:30 AM", "Yesterday · 4:10 PM", "Today · time not set yet" with the day alone, or the line
 * that says none of it is set yet.
 */
export function whenLine(report: SheetReport, timeZone: string, now: number): string {
  const end = reportEndMs(report);
  if (end === undefined) {
    const { endDayMs } = report.sheet;
    return endDayMs === undefined
      ? 'When: not set yet'
      : `${dayLabel(endDayMs, now, timeZone)} · time not set yet`;
  }
  const start = sheetSkateStart(report.sheet);
  const clock = (ms: number) =>
    new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(ms);
  const bare = (ms: number) => clock(ms).replace(/\s?[AP]M$/, '');
  // A start on another day than the end's says which: *8:00–9:00 AM* is an hour, and nothing else.
  const day = (ms: number) =>
    new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(ms);
  const from = (ms: number) =>
    day(ms) !== day(end)
      ? `${day(ms)} ${clock(ms)}`
      : samePeriod(ms, end, timeZone)
        ? bare(ms)
        : clock(ms);
  const span = start !== undefined && start < end ? `${from(start)}–${clock(end)}` : clock(end);
  return `${dayLabel(end, now, timeZone)} · ${span}`;
}

/** Whether two instants share AM or PM in the zone (the start drops its period when they do). */
function samePeriod(a: number, b: number, timeZone: string): boolean {
  const period = (ms: number) =>
    new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: true, timeZone })
      .formatToParts(ms)
      .find((p) => p.type === 'dayPeriod')?.value;
  return period(a) === period(b);
}
