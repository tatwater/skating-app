import { api } from '@skating/convex/api';
import {
  dayStartOf,
  isPassageMarker,
  type LatLng,
  reportEndMs,
  type SheetReport,
  selectedValues,
  sheetReducer,
  timelineFraction,
  timelineModel,
  updateReport,
} from '@skating/core';
import { useQuery } from 'convex/react';
import type * as maplibregl from 'maplibre-gl';
import { useCallback, useMemo, useState } from 'react';
import { DeviceCredit } from '@/components/skater/credit/DeviceCredit';
import { forgetRefusedSpot, sayRefusedSpot } from '@/components/skater/refusedSpot';
import { updateSheet } from '@/lib/sheetStore';
import { useSheetTracks } from '@/lib/sheetTracks';
import { useUnits } from '@/lib/units';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { useMinuteNow } from '@/lib/useMinuteNow';
import { cn } from '@/lib/utils';
import { AddTrack, INSTRUMENT_ADD_TRACK } from './AddTrack';
import { useConsoleMode } from './ConsoleMode';
import { guessedEndMs } from './endGuess';
import { InstrumentMap } from './InstrumentMap';
import { InstrumentOverlay } from './InstrumentOverlay';
import { type InstrumentInput, middleOf } from './instrumentFeatures';
import { useInstrumentHeld } from './instrumentLease';
import { PIN_SNAP_PX, PIN_SNAP_TOUCH_PX, pickOnInstrument } from './instrumentPick';
import { mapProjection } from './instrumentProjection';
import { LakePlaceLine } from './LakePlaceLine';
import { placedSpots } from './placedSpots';
import { endChips } from './reportCalendar';
import { Timeline } from './Timeline';
import { useArrivedAt } from './useArrivedAt';
import { useBayBehind } from './useBayBehind';
import type { SheetBody } from './useSheetBody';
import { useSkateCredit } from './useSkateCredit';
import { useSkateWeather, useSkateWindowHours } from './useSkateWeather';
import { WeatherBand } from './WeatherBand';

/**
 * The left pane (5.1): the lake on its own map, the day's ruler under it, the weather you had under
 * that. In a sub-mode (where, put-in, placing a photo) the header becomes the question, the map takes
 * the click, and the ruler and weather step back; a sub-mode is left by a click (Done), never Esc —
 * Esc is the sheet's (one Esc per screen).
 */
export function InstrumentPane({
  report,
  ordered,
  body,
  elsewhere = false,
  inert,
}: {
  report: SheetReport;
  /** The Post's Reports in time order, numbered as their tabs are. */
  ordered: readonly SheetReport[];
  body: SheetBody | null;
  /** Up for a photo from another lake than the open tab's, so the question says which this is. */
  elsewhere?: boolean;
  /** Posting, or a sent Post: shown, not offered. */
  inert: boolean;
}) {
  const { mode, exit, highlightPinId } = useConsoleMode();
  // *look* points at a hazard the map already draws: they all stay, the others stepped back.
  const asking = mode !== null && mode.kind !== 'look';
  const held = useInstrumentHeld();
  const [glMap, setGlMap] = useState<maplibregl.Map | null>(null);
  const sheet = report.sheet;
  const timeZone = body?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [end] = selectedValues(sheet, 'endTime');
  const endMs = end?.ms;
  const startMs = sheet.scalars.skateStartTime;
  const gps = end?.precision === 'gps';
  const dispatch = useCallback(
    (action: Parameters<typeof sheetReducer>[1]) =>
      updateSheet((p) =>
        updateReport(p, report.id, (r) => ({ ...r, sheet: sheetReducer(r.sheet, action) })),
      ),
    [report.id],
  );

  const hours = useSkateWeather(body?.waterBodyId, endMs, timeZone);
  const windowHours = useSkateWindowHours(hours, endMs, startMs);
  const [arrivedAt] = useArrivedAt();
  // The ruler's *now* keeps time; what there is to tap on it was settled as they came to the sheet.
  const now = Math.max(useMinuteNow(), arrivedAt);
  // The day they've said it was, before they say when: the ruler is that day's (`endDayMs`).
  const dayMs = endMs === undefined ? sheet.endDayMs : undefined;
  const sun = useMemo(() => body?.sunAt(endMs ?? dayMs ?? now) ?? null, [body, endMs, dayMs, now]);
  // D192's ladder as the ruler's ticks: the When panel's chips, the same instants (founder, 2026-11-07).
  const mobile = useCoarsePointer();
  const guessed = guessedEndMs(report) !== undefined;
  const ladder = useMemo(() => {
    if (gps) return [];
    const { chips } = endChips({
      arrivedAt,
      now,
      dayStartMs: dayStartOf(endMs ?? dayMs ?? arrivedAt, timeZone),
      timeZone,
      sunAt: (ms) => body?.sunAt(ms) ?? null,
      coarsePointer: mobile,
      chosenMs: guessed ? undefined : endMs,
    });
    return chips.map((c) => ({ ms: c.ms, pinned: c.pinned }));
  }, [gps, dayMs, endMs, guessed, arrivedAt, now, timeZone, body, mobile]);
  const model = useMemo(() => {
    const others = ordered.flatMap((r, i) => {
      const e = r.id === report.id ? undefined : reportEndMs(r);
      if (e === undefined) return [];
      return [
        {
          id: r.id,
          label: `${i + 1} · ${(r.bodyName ?? 'lake').toUpperCase()}`,
          ...(r.sheet.scalars.skateStartTime !== undefined
            ? { startMs: r.sheet.scalars.skateStartTime }
            : {}),
          endMs: e,
        },
      ];
    });
    return timelineModel({
      timeZone,
      nowMs: now,
      ...(endMs !== undefined ? { endMs } : {}),
      ...(startMs !== undefined ? { startMs } : {}),
      ...(dayMs !== undefined ? { dayMs } : {}),
      sun,
      others,
      ladder,
    });
  }, [ordered, report.id, timeZone, now, endMs, startMs, dayMs, sun, ladder]);

  // The linked track, when a server activity is attached (an import, an unreported skate).
  const mine = useQuery(api.gpsActivities.listMine, report.activityId !== undefined ? {} : 'skip');
  const timedTracks = useSheetTracks();
  const track = useMemo(() => {
    const path = mine?.find((a) => a.activityId === report.activityId)?.path;
    if (path?.type === 'LineString') return path.coordinates as number[][];
    // `listMine` is the newest twenty, and the watch card offers older skates than that: one it
    // doesn't name still draws from the timed points this tab holds for it (an import, a watch skate).
    const points = report.activityId !== undefined ? timedTracks[report.activityId] : undefined;
    return points !== undefined && points.length >= 2
      ? points.map((p) => [p.lng, p.lat])
      : undefined;
  }, [mine, timedTracks, report.activityId]);

  const units = useUnits();
  const bay = useBayBehind(body);
  const input: InstrumentInput = useMemo(() => {
    const pins = [...(body?.putIns ?? []), ...(body?.parking ?? [])];
    const spots = placedSpots(sheet, units);
    const { putInId, parkingAreaId, point } = sheet.scalars;
    const photos = report.photos.flatMap((p) =>
      p.placeOnMap && p.coord !== undefined ? [{ id: p.id, coord: p.coord }] : [],
    );
    return {
      polygon: body?.polygon ?? null,
      // A track may leave the bay, and it's the skate.
      ...(bay !== undefined && track === undefined ? { frame: bay } : {}),
      // Not by the question that's up: one asked and left has chosen nothing new. *See on map* has.
      chosen: [
        ...pins.flatMap((p) => (p.id === putInId || p.id === parkingAreaId ? [p.coord] : [])),
        ...(point !== undefined ? [point] : []),
        ...spots.map((s) => s.point.coord),
        ...photos.map((p) => p.coord),
        ...(body?.hazards ?? []).flatMap((h) =>
          mode?.kind === 'look' && h.id === mode.hazardId ? [middleOf(h)] : [],
        ),
      ],
      pins,
      ...(putInId !== undefined || parkingAreaId !== undefined
        ? { chosenPinId: putInId ?? parkingAreaId }
        : {}),
      hazards: asking
        ? []
        : (body?.hazards ?? []).map((h) => ({
            id: h.id,
            bbox: h.bbox,
            passage: isPassageMarker(h.type),
            ...(h.healing ? { healing: true } : {}),
          })),
      photos,
      ...(track !== undefined ? { track } : {}),
      ...(body?.places ? { places: body.places } : {}),
      ...(body?.hazardShapes && !asking ? { hazardShapes: body.hazardShapes } : {}),
      ...(point !== undefined ? { point } : {}),
      // While a question has the map, only its own answer is on it.
      ...(mode === null ? { spots } : {}),
    };
  }, [body, bay, sheet, mode, asking, report.photos, track, units]);

  // A sub-mode's answer is a click on the map (`pickOnInstrument`: a spot, a snap to a launch).
  const onPick = (coord: LatLng) => {
    forgetRefusedSpot();
    pickOnInstrument(mode, coord, {
      ...(glMap !== null ? { projection: mapProjection(glMap) } : {}),
      silhouette: body?.silhouette ?? null,
      pins: input.pins,
      landmarks: body?.landmarks ?? [],
      reach: mobile ? PIN_SNAP_TOUCH_PX : PIN_SNAP_PX,
      outline: body?.polygon ?? null,
      onRefuse: sayRefusedSpot,
    });
  };

  const name = report.bodyName ?? body?.name ?? 'This lake';
  // The watch it came from, beside the lake, when the linked skate is one from a watch.
  const credit = useSkateCredit(report.activityId);
  const question =
    mode?.kind === 'where'
      ? {
          t: `Where is the ${mode.label.toLowerCase()}?`,
          s: 'Click the spot on the lake, or pick a whole part of it on the ring or beside the map',
        }
      : mode?.kind === 'place'
        ? {
            t: 'Where was this photo taken?',
            s: elsewhere
              ? `On ${name}. Click the water where you took it`
              : 'Click the water where you took it',
          }
        : mode?.kind === 'putIn'
          ? { t: 'Where did you get on?', s: 'Click a launch, or the shore for somewhere else' }
          : mode?.kind === 'look'
            ? { t: mode.label, s: 'Where it was reported' }
            : null;

  return (
    <section
      data-slot="instrument"
      aria-label="The lake and the day"
      inert={inert}
      className={cn(
        // A pane too short or narrow for all three scrolls, and the map keeps a size worth reading.
        'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto border-0 border-r border-solid border-line *:shrink-0',
        inert && 'opacity-50',
      )}
    >
      {question ? (
        <div
          data-slot="instrument-mode"
          className="flex items-center gap-(--space-3) px-(--space-6) pt-(--space-4_5)"
        >
          <i aria-hidden className="size-2 bg-acc" />
          <span className="text-kick leading-none font-semibold tracking-head text-fg uppercase">
            {question.t}
          </span>
          <span className="text-assist text-fg2">{question.s}</span>
          <button
            type="button"
            data-attr="instrument-mode-done"
            onClick={exit}
            className="ml-auto h-btn-xs cursor-pointer rounded-control border-0 bg-inv-bg px-(--space-3) text-kick font-semibold tracking-head text-inv-fg uppercase outline-none focus-visible:shadow-focus"
          >
            Done
          </button>
        </div>
      ) : (
        <InstrumentTitle name={name} credit={credit} />
      )}
      {/* Unseen while the map asks a question, and its room kept: the map mustn't change size then. */}
      <LakePlaceLine
        report={report}
        body={body}
        className={cn('min-h-4 px-(--space-6) pt-(--space-1_5)', question !== null && 'invisible')}
      />
      <div className="relative mx-(--space-6) mt-(--space-1_5) min-h-60 flex-1">
        {body?.polygon ? (
          <InstrumentMap
            input={input}
            onPick={onPick}
            onMap={setGlMap}
            aim={asking}
            suspended={held}
            keyDim={mode !== null}
            label={`${name}, with your put-in and any photos you placed`}
            className="absolute inset-0"
          >
            <InstrumentOverlay
              map={held ? null : glMap}
              mode={mode}
              silhouette={body?.silhouette ?? null}
              {...(body?.frame ? { nearShoreM: body.frame.nearShoreM } : {})}
              marks={input}
              highlightPinId={highlightPinId}
            />
          </InstrumentMap>
        ) : (
          <p className="m-0 pt-(--space-6) text-assist text-fg3">Drawing the lake…</p>
        )}
        {mode === null ? (
          <AddTrack report={report} timeZone={timeZone} className={INSTRUMENT_ADD_TRACK} />
        ) : null}
      </div>
      <div className={cn('border-0 border-t border-solid border-line', mode && 'opacity-30')}>
        <Timeline
          model={model}
          dim={mode !== null}
          endLocked={gps}
          {...(!gps
            ? {
                onSetEnd: (ms: number) =>
                  dispatch({
                    type: 'select',
                    field: 'endTime',
                    key: 'chosen',
                    value: { ms, precision: 'minute' },
                  }),
                onSetStart: (ms: number) =>
                  dispatch({ type: 'setScalar', key: 'skateStartTime', value: ms }),
              }
            : {})}
        />
      </div>
      <div className={cn(mode && 'opacity-30')}>
        <WeatherBand
          hours={hours}
          windowHours={windowHours}
          endMs={endMs}
          timeZone={timeZone}
          sun={sun}
          fractionOf={(ms) => timelineFraction(model, ms)}
          report={report}
          dispatch={dispatch}
          dim={mode !== null}
        />
      </div>
    </section>
  );
}

/**
 * The instrument's title: the lake, and for a skate from a watch the watch beside it after a
 * hairline, by its own name in its own case (the lake is set in caps; the device never is).
 */
export function InstrumentTitle({ name, credit }: { name: string; credit: string | null }) {
  return (
    <div className="flex items-center gap-(--space-3_5) px-(--space-6) pt-(--space-4_5)">
      <h2 className="m-0 text-disp leading-none font-semibold tracking-kick text-fg uppercase">
        {name}
      </h2>
      {credit !== null ? (
        <>
          <i aria-hidden className="block h-4 w-px bg-line2" />
          <DeviceCredit
            credit={credit}
            lead="none"
            className="text-assist leading-none font-medium tracking-[0.02em] text-fg1"
          />
        </>
      ) : null}
    </div>
  );
}
