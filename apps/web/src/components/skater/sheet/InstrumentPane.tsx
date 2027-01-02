import { api } from '@skating/convex/api';
import {
  asksForPlace,
  dayStartOf,
  type LatLng,
  latestDaylightDay,
  lengthGiven,
  noonOf,
  reportEndMs,
  type SheetReport,
  selectedValues,
  sheetReducer,
  sheetSeenOffIce,
  sheetSkateStart,
  startForEnd,
  timelineFraction,
  timelineModel,
  unlistedAt,
  updateReport,
  waterMeant,
} from '@skating/core';
import { useQuery } from 'convex/react';
import type * as maplibregl from 'maplibre-gl';
import { useCallback, useMemo, useState } from 'react';
import { MapOverlay } from '@/components/skater/map/MapOverlay';
import { forgetRefusedSpot, sayRefusedSpot } from '@/components/skater/refusedSpot';
import { updateSheet } from '@/lib/sheetStore';
import { useSheetTracks } from '@/lib/sheetTracks';
import { useUnits } from '@/lib/units';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { useMinuteNow } from '@/lib/useMinuteNow';
import { cn } from '@/lib/utils';
import { AddTrack, INSTRUMENT_ADD_TRACK, INSTRUMENT_TRACK_ROOM } from './AddTrack';
import { type ConsoleMode, useConsoleMode } from './ConsoleMode';
import { guessedEndMs } from './endGuess';
import { INSTRUMENT_BOX } from './InstrumentDock';
import { HEAD_ROOM_PX, InstrumentHead, questionRoomPx } from './InstrumentHead';
import { InstrumentMap } from './InstrumentMap';
import { frameRing, InstrumentOverlay } from './InstrumentOverlay';
import { type InstrumentInput, instrumentHazards, middleOf } from './instrumentFeatures';
import { useInstrumentHeld } from './instrumentLease';
import { atKnownBay, PIN_SNAP_PX, PIN_SNAP_TOUCH_PX, pickOnInstrument } from './instrumentPick';
import { mapProjection } from './instrumentProjection';
import { LakePlaceLine } from './LakePlaceLine';
import { putInPins } from './pinList';
import { placedSpots, spotsBeside } from './placedSpots';
import { endChips } from './reportCalendar';
import { Timeline } from './Timeline';
import { useArrivedAt } from './useArrivedAt';
import { useBayBehind } from './useBayBehind';
import { useMovedSightings } from './useMovedSightings';
import type { SheetBody } from './useSheetBody';
import { useSkateCredit } from './useSkateCredit';
import { useSkateWeather, useSkateWindowHours } from './useSkateWeather';
import { WeatherBand } from './WeatherBand';
import { withoutMapWords } from './withoutMap';

/** What a question of where asks of the map, by what's left to say. */
function whereHint(mode: Extract<ConsoleMode, { kind: 'where' }>, body: SheetBody | null): string {
  const meant = mode.marksWater ? waterMeant(mode.where, body) : null;
  if (meant !== null) return `Click ${meant}`;
  if (asksForPlace(body)) return 'Find the place beside the map, or click the spot on the lake';
  // The map has gone to the bay, and there's no ring round that.
  return atKnownBay(body?.bays, mode.where)
    ? 'Click the spot on the lake, or pick a part of the bay beside the map'
    : 'Click the spot on the lake, or pick a whole part of it on the ring or beside the map';
}

/**
 * The left pane (5.1): the lake on its own map, edge to edge with its name over it, the day's ruler under
 * that, the weather you had under that. In a sub-mode (where, put-in, placing a photo) a bar with the
 * question takes the name's place, the map takes
 * the click, and the ruler and weather step back; a sub-mode is left by a click (Done), never Esc —
 * Esc is the sheet's (one Esc per screen).
 */
export function InstrumentPane({
  report,
  ordered,
  body,
  elsewhere = false,
  editing = false,
  inert,
}: {
  report: SheetReport;
  /** The Post's Reports in time order, numbered as their tabs are. */
  ordered: readonly SheetReport[];
  body: SheetBody | null;
  /** Up for a photo from another lake than the open tab's, so the question says which this is. */
  elsewhere?: boolean;
  /** The report is up already: what the ruler offers is held to no week. */
  editing?: boolean;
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
  const startMs = sheetSkateStart(sheet);
  const offIce = sheetSeenOffIce(sheet);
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
  // The day they've said it was, before they say when: the ruler is that day's (`endDayMs`). With none
  // said it's the last there was daylight on, the day *When* shows (D785): before sunrise, yesterday.
  const shownDay = useMemo(() => {
    const day = latestDaylightDay(now, timeZone, (ms) => body?.sunAt(ms) ?? null);
    return day === dayStartOf(now, timeZone) ? undefined : noonOf(day, timeZone);
  }, [now, timeZone, body]);
  const dayMs = endMs === undefined ? (sheet.endDayMs ?? shownDay) : undefined;
  const sun = useMemo(() => body?.sunAt(endMs ?? dayMs ?? now) ?? null, [body, endMs, dayMs, now]);
  // D192's ladder as the ruler's ticks: the When panel's chips, the same instants (founder, 2026-11-07).
  const mobile = useCoarsePointer();
  const guessed = guessedEndMs(report) !== undefined;
  const ladder = useMemo(() => {
    if (gps) return [];
    const { chips } = endChips({
      arrivedAt,
      now,
      dayStartMs: dayStartOf(endMs ?? dayMs ?? now, timeZone),
      timeZone,
      sunAt: (ms) => body?.sunAt(ms) ?? null,
      coarsePointer: mobile,
      chosenMs: guessed ? undefined : endMs,
      editing,
    });
    return chips.map((c) => ({ ms: c.ms, pinned: c.pinned }));
  }, [gps, dayMs, endMs, guessed, arrivedAt, now, timeZone, body, mobile, editing]);
  const model = useMemo(() => {
    const others = ordered.flatMap((r, i) => {
      const e = r.id === report.id ? undefined : reportEndMs(r);
      if (e === undefined) return [];
      const start = sheetSkateStart(r.sheet);
      return [
        {
          id: r.id,
          label: `${i + 1} · ${(r.bodyName ?? 'lake').toUpperCase()}`,
          ...(start !== undefined ? { startMs: start } : {}),
          endMs: e,
          offIce: sheetSeenOffIce(r.sheet),
        },
      ];
    });
    return timelineModel({
      timeZone,
      nowMs: now,
      ...(endMs !== undefined ? { endMs } : {}),
      ...(startMs !== undefined ? { startMs } : {}),
      ...(dayMs !== undefined ? { dayMs } : {}),
      offIce,
      sun,
      others,
      ladder,
    });
  }, [ordered, report.id, timeZone, now, endMs, startMs, dayMs, offIce, sun, ladder]);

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
  const moved = useMovedSightings();
  const input: InstrumentInput = useMemo(() => {
    const pins = [...putInPins(body), ...(body?.parking ?? [])];
    const spots = placedSpots(sheet, units, moved);
    const shown = spotsBeside(spots, mode);
    const { putInId, parkingAreaId, point } = sheet.scalars;
    const chosenPinId = putInId ?? unlistedAt(body?.spots ?? [], point)?.id ?? parkingAreaId;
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
      ...(chosenPinId !== undefined ? { chosenPinId } : {}),
      // Whatever's being asked: they may be about to mark one that's up already.
      hazards: instrumentHazards(body?.hazards),
      photos,
      ...(track !== undefined ? { track } : {}),
      ...(body?.places ? { places: body.places } : {}),
      ...(body?.hazardShapes ? { hazardShapes: body.hazardShapes } : {}),
      ...(point !== undefined ? { point } : {}),
      ...(shown.length > 0 || mode === null ? { spots: shown } : {}),
    };
  }, [body, bay, sheet, mode, report.photos, track, units, moved]);

  // A sub-mode's answer is a click on the map (`pickOnInstrument`: a spot, a snap to a launch).
  const onPick = (coord: LatLng) => {
    forgetRefusedSpot();
    pickOnInstrument(mode, coord, {
      ...(glMap !== null ? { projection: mapProjection(glMap) } : {}),
      silhouette: body?.silhouette ?? null,
      pins: input.pins,
      landmarks: body?.landmarks ?? [],
      bays: body?.bays ?? [],
      reach: mobile ? PIN_SNAP_TOUCH_PX : PIN_SNAP_PX,
      outline: body?.polygon ?? null,
      onRefuse: sayRefusedSpot,
    });
  };

  const name = report.bodyName ?? body?.name ?? 'This lake';
  const silhouette = body?.silhouette ?? null;
  // The watch it came from, beside the lake, when the linked skate is one from a watch.
  const credit = useSkateCredit(report.activityId);
  const question =
    mode?.kind === 'where'
      ? {
          t: mode.question,
          s: whereHint(mode, body),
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

  const head = (
    <InstrumentHead
      name={name}
      credit={credit}
      place={<LakePlaceLine report={report} body={body} />}
      question={question}
      onDone={exit}
    />
  );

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
      <div className={cn('relative min-h-60 flex-1', INSTRUMENT_BOX, INSTRUMENT_TRACK_ROOM)}>
        {/* In the map once there is one, as a hazard's bar is: a wheel or a drag over it is the map's. */}
        {glMap !== null && !held ? <MapOverlay map={glMap}>{head}</MapOverlay> : head}
        {body?.polygon ? (
          <InstrumentMap
            input={input}
            onPick={onPick}
            onMap={setGlMap}
            aim={asking}
            suspended={held}
            headRoom={HEAD_ROOM_PX}
            {...(mode?.kind === 'where' &&
            glMap !== null &&
            silhouette !== null &&
            !asksForPlace(body)
              ? {
                  onWholeLake: () => frameRing(glMap, silhouette, questionRoomPx) !== null,
                }
              : {})}
            label={`${name}, with your put-in and any photos you placed`}
            without={withoutMapWords(mode)}
            className="absolute inset-0"
          >
            <InstrumentOverlay
              map={held ? null : glMap}
              mode={mode}
              silhouette={body?.silhouette ?? null}
              lake={body}
              {...(body?.frame ? { nearShoreM: body.frame.nearShoreM } : {})}
              marks={input}
              highlightPinId={highlightPinId}
              headRoom={questionRoomPx}
            />
          </InstrumentMap>
        ) : (
          <p className="m-0 px-(--space-4) pt-(--space-20) text-assist text-fg3">
            Drawing the lake…
          </p>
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
          offIce={offIce}
          pair={!offIce && lengthGiven(sheet) !== undefined}
          {...(!gps
            ? {
                onSetEnd: (ms: number) => {
                  const start = startForEnd(sheet, ms, timeZone);
                  dispatch({
                    type: 'select',
                    field: 'endTime',
                    key: 'chosen',
                    value: { ms, precision: 'minute' },
                  });
                  if (start !== null) dispatch(start);
                },
                // A look has no start to place.
                ...(offIce
                  ? {}
                  : {
                      onSetStart: (ms: number) =>
                        dispatch({ type: 'setScalar', key: 'skateStartTime', value: ms }),
                    }),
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
