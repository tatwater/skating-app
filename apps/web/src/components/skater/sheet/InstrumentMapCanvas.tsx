import type { LatLng } from '@skating/core';
import type * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  leaveControls,
  MapOverlay,
  onFormsMark,
  onOpenMap,
} from '@/components/skater/map/MapOverlay';
import { hazardLayers, placeNameLayers } from '@/components/skater/map/mapLayers';
import { mapPalette } from '@/components/skater/map/mapPalette';
import { useTheme } from '@/components/theme-provider';
import { env } from '@/lib/env';
import { MAP_CONTAINER_CLASS, useMapCanvas } from '@/lib/mapCanvas';
import { DEMO_PMTILES_URL, INITIAL_CENTER, INITIAL_ZOOM, MAP_FLAVORS } from '@/lib/waterMap';
import { InstrumentDock } from './InstrumentDock';
import {
  boxHolds,
  EMPTY,
  framedBounds,
  type InstrumentInput,
  lakeBounds,
  lakeFeatures,
  reachOf,
  trackFeatures,
} from './instrumentFeatures';
import { fitRoom, useLakeLimits } from './useLakeLimits';

export const INSTRUMENT_SOURCES = {
  lake: 'instrument-lake',
  hazards: 'instrument-hazards',
  track: 'instrument-track',
  landmarks: 'instrument-landmarks',
  bays: 'instrument-bays',
} as const;

/**
 * The instrument's map (B03 §1.8): **a second, short-lived MapLibre instance**, created when the
 * report sheet opens and removed when it closes — never the region map, never portaled, so at most
 * two GL contexts are ever alive (the dimmed region map behind the scrim is the other). Built on the
 * shared `useMapCanvas` shell (protocol refcount, basemap style per theme, north up, compact
 * credits), framed on the one lake.
 *
 * A click on the map comes back as a coordinate (`onPick`) — where the sheet's sub-modes (where,
 * put-in, placing a photo) take their answer; their richer drawing is the second half's. The GL
 * draws the lake and the track; the marks are the region map's DOM marks, over it
 * (`InstrumentOverlay`), so the two maps speak one mark language.
 */
export default function InstrumentMapCanvas({
  input,
  onPick,
  onMap,
  aim = false,
  headRoom = 0,
  onWholeLake,
  children,
}: {
  input: InstrumentInput;
  onPick?: (coord: LatLng) => void;
  /** The live map once it has loaded, and `null` when it goes — for what draws over it (K). */
  onMap?: (map: maplibregl.Map | null) => void;
  /** The map wants a spot, so Enter on it answers with its middle, which a cross marks. */
  aim?: boolean;
  /** What lies over the map's top, px: the lake opens clear of it. */
  headRoom?: number;
  /** *Show the whole lake*, where that's more than fitting it: with the ring round it. Whether it could. */
  onWholeLake?: () => boolean;
  /** Drawn inside the map (`MapOverlay`), so a drag, a wheel or a pinch that begins on it is the map's. */
  children?: ReactNode;
}) {
  const { resolvedTheme } = useTheme();
  const flavor = resolvedTheme === 'light' ? MAP_FLAVORS.light : MAP_FLAVORS.dark;
  const palette = useMemo(() => mapPalette(flavor), [flavor]);
  const lakeBox = lakeBounds(input.polygon);
  const chosen = input.chosen ?? [];
  // Whose hand the camera is in: a frame that lands late (a slow bay) never takes the map from under it.
  const moved = useRef(false);
  // The latest pick handler, without re-binding the map's click on every render.
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const onMapRef = useRef(onMap);
  onMapRef.current = onMap;

  const { containerRef, liveMap, stopped } = useMapCanvas({
    pmtilesUrl: env.pmtilesUrl || DEMO_PMTILES_URL,
    worldPmtilesUrl: env.worldPmtilesUrl,
    flavor,
    initialCenter: INITIAL_CENTER,
    initialZoom: INITIAL_ZOOM,
    // The lake's, never its bay's: a change here builds the map again.
    fitBounds: lakeBox,
    navigationControl: false,
    onLoad: (map) => {
      for (const id of Object.values(INSTRUMENT_SOURCES)) {
        map.addSource(id, { type: 'geojson', data: EMPTY });
      }
      map.addLayer({
        id: 'instrument-lake-fill',
        type: 'fill',
        source: INSTRUMENT_SOURCES.lake,
        paint: { 'fill-color': palette.water.fill, 'fill-opacity': 1 },
      });
      map.addLayer({
        id: 'instrument-lake-line',
        type: 'line',
        source: INSTRUMENT_SOURCES.lake,
        paint: { 'line-color': palette.selected, 'line-width': 1.4 },
      });
      for (const layer of hazardLayers(palette, INSTRUMENT_SOURCES.hazards, 'instrument-')) {
        map.addLayer(layer);
      }
      map.addLayer({
        id: 'instrument-track',
        type: 'line',
        source: INSTRUMENT_SOURCES.track,
        paint: { 'line-color': palette.track, 'line-width': 2, 'line-dasharray': [2, 2] },
      });
      // The names its page's map has, so a cove is called the same thing where it's marked.
      const names = placeNameLayers(palette, {
        landmarks: { id: 'instrument-landmark-label', source: INSTRUMENT_SOURCES.landmarks },
        bays: { id: 'instrument-bay-label', source: INSTRUMENT_SOURCES.bays },
      });
      for (const layer of names) map.addLayer(layer);
      leaveControls(map, () => true);
      map.on('movestart', (e) => {
        if (e.originalEvent) moved.current = true;
      });
      map.on('click', (e: maplibregl.MapMouseEvent) => {
        // A press on what lies over the map is no answer to *where*, unless it's a mark on the lake.
        if (!onOpenMap(map, e.originalEvent) && !onFormsMark(e.originalEvent)) return;
        // The second half of a double click is the first one again: one spot, not two on top of each other.
        if (e.originalEvent.detail > 1) return;
        onPickRef.current?.({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      });
    },
  });

  const lake = useMemo(() => lakeFeatures(input.polygon), [input.polygon]);
  const track = useMemo(() => trackFeatures(input.track), [input.track]);
  const { hazardShapes, places } = input;

  useEffect(() => {
    const map = liveMap();
    if (map === null) return;
    const set = (id: string, data: unknown) =>
      (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(data as never);
    set(INSTRUMENT_SOURCES.lake, lake);
    set(INSTRUMENT_SOURCES.track, track);
    set(INSTRUMENT_SOURCES.hazards, hazardShapes ?? EMPTY);
    set(INSTRUMENT_SOURCES.landmarks, places?.landmarks ?? EMPTY);
    set(INSTRUMENT_SOURCES.bays, places?.bays ?? EMPTY);
  }, [liveMap, lake, track, hazardShapes, places]);

  useEffect(() => {
    onMapRef.current?.(liveMap());
    return () => onMapRef.current?.(null);
  }, [liveMap]);

  const reach = useMemo(
    () =>
      reachOf(lakeBounds(input.polygon), {
        pins: input.pins,
        ...(input.track !== undefined ? { track: input.track } : {}),
        ...(input.chosen !== undefined ? { chosen: input.chosen } : {}),
        photos: input.photos,
        ...(input.point !== undefined ? { point: input.point } : {}),
      }),
    [input.polygon, input.pins, input.track, input.chosen, input.photos, input.point],
  );
  // Before the framing below, so a new lake's hold is in place when it's framed.
  const { setFloor, alsoReach } = useLakeLimits(liveMap, lakeBox, reach, headRoom);

  // A lake picked after the map loaded: frame it. Its bay, landing after it, only where nobody has
  // moved the map since. What was just chosen comes into view wherever the map was, and a choice
  // that's in view already (a click on the map itself) moves nothing.
  const lakeKey = JSON.stringify(lakeBox);
  const frameKey = JSON.stringify(input.frame);
  const chosenKey = JSON.stringify(chosen);
  const framed = useRef<{ lake: string; frame: string | undefined; chosen: Set<string> } | null>(
    null,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: boxes and choices compare by their serialized keys.
  useEffect(() => {
    const map = liveMap();
    const bounds = framedBounds(lakeBox, input.frame, chosen);
    if (map === null || bounds === null) return;
    const was = framed.current;
    framed.current = {
      lake: lakeKey,
      frame: frameKey,
      chosen: new Set(chosen.map((at) => JSON.stringify(at))),
    };
    const reframe = () => {
      moved.current = false;
      map.fitBounds(bounds, { padding: fitRoom(map, headRoom), animate: false });
      setFloor(map);
    };
    if (was !== null && was.lake !== lakeKey) alsoReach(null);
    if (was === null || was.lake !== lakeKey) return reframe();
    const fresh = chosen.filter((at) => !was.chosen.has(JSON.stringify(at)));
    if (was.frame !== frameKey && !moved.current) return reframe();
    if (fresh.length === 0) return;
    const seen = map.getBounds().toArray();
    if (!fresh.every((at) => boxHolds(seen, at))) reframe();
  }, [liveMap, lakeKey, frameKey, chosenKey]);

  // A question that draws round the lake puts the map back as it was, so whose hand it was in goes back too.
  const ringed = onWholeLake !== undefined;
  const movedBefore = useRef<boolean | null>(null);
  useEffect(() => {
    if (ringed) movedBefore.current = moved.current;
    else if (movedBefore.current !== null) {
      moved.current = movedBefore.current;
      movedBefore.current = null;
    }
  }, [ringed]);

  // The weather coming up under the map takes its foot, and the lake's with it. One nobody has moved is
  // framed again for the pane it's in. Not while it's being asked something: a question frames the lake
  // its own way and puts the map back as it was, so what changed under it waits for that.
  const reframe = useRef(() => {});
  reframe.current = () => {
    const map = liveMap();
    const bounds = framedBounds(lakeBox, input.frame, chosen);
    if (map === null || bounds === null || moved.current) return;
    // The furthest out it goes was worked out for the pane as it was.
    setFloor(map);
    map.fitBounds(bounds, { padding: fitRoom(map, headRoom), animate: false });
  };
  const waits = useRef(false);
  const asked = useRef(aim);
  useEffect(() => {
    asked.current = aim;
    if (aim || !waits.current) return;
    waits.current = false;
    reframe.current();
  }, [aim]);
  useEffect(() => {
    const map = liveMap();
    if (map === null) return;
    const onResize = () => {
      if (asked.current) waits.current = true;
      else reframe.current();
    };
    map.on('resize', onResize);
    return () => {
      map.off('resize', onResize);
    };
  }, [liveMap]);

  // A click places something (D787): the crosshair, never MapLibre's grab hand, as on the staff maps.
  // On the canvas itself, since the library's own rule for its container outranks a class on ours.
  useEffect(() => {
    const canvas = aim ? liveMap()?.getCanvas() : undefined;
    if (canvas === undefined) return;
    canvas.style.cursor = 'crosshair';
    return () => {
      canvas.style.cursor = '';
    };
  }, [liveMap, aim]);

  // The pane says so in its place (`MapBoundary`).
  if (stopped) throw stopped;

  return (
    <>
      <div ref={containerRef} data-slot="instrument-canvas" className={MAP_CONTAINER_CLASS} />
      <MapOverlay map={liveMap()}>
        {aim ? (
          <Aim map={liveMap()} onMark={(at) => onPickRef.current?.({ lat: at.lat, lng: at.lng })} />
        ) : null}
        <InstrumentDock
          map={liveMap()}
          polygon={input.polygon}
          onMoved={() => {
            moved.current = true;
          }}
          onGoTo={alsoReach}
          onWholeLake={() => {
            const map = liveMap();
            // The lake, not the bay it was opened on, and what's been chosen off its water.
            const whole = framedBounds(lakeBox, undefined, chosen);
            if (map === null || whole === null) return;
            moved.current = true;
            // A pane too low for the ring still shows the lake.
            if (!onWholeLake?.()) map.fitBounds(whole, { padding: fitRoom(map, headRoom) });
          }}
        />
        {children}
      </MapOverlay>
    </>
  );
}

/**
 * Placing without a pointer: with the keyboard on the map its arrows move it, a cross marks its middle,
 * and Enter puts the spot there. Drawn only while the map is worked by keyboard, since a mouse has its own
 * cursor and a finger its own spot. A press on the map gives it the keyboard too, so **Enter marks only a
 * cross that's been seen**: with none up it brings it up, or someone tracing by mouse would have a point
 * put in the middle of the map.
 */
function Aim({
  map,
  onMark,
}: {
  map: maplibregl.Map | null;
  onMark: (at: maplibregl.LngLat) => void;
}) {
  const [shown, setShown] = useState(false);
  const mark = useRef(onMark);
  mark.current = onMark;
  const seen = useRef(shown);
  seen.current = shown;
  useEffect(() => {
    if (map === null) return;
    const canvas = map.getCanvas();
    const sync = () => setShown(canvas.matches(':focus-visible'));
    const byPointer = () => setShown(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key.startsWith('Arrow')) return setShown(true);
      if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat) return;
      e.preventDefault();
      if (seen.current) mark.current(map.getCenter());
      else setShown(true);
    };
    sync();
    canvas.addEventListener('focus', sync);
    canvas.addEventListener('blur', sync);
    canvas.addEventListener('pointerdown', byPointer);
    canvas.addEventListener('keydown', onKey);
    return () => {
      canvas.removeEventListener('focus', sync);
      canvas.removeEventListener('blur', sync);
      canvas.removeEventListener('pointerdown', byPointer);
      canvas.removeEventListener('keydown', onKey);
    };
  }, [map]);
  if (!shown) return null;
  return (
    <div
      data-slot="map-aim"
      className="pointer-events-none absolute inset-0 z-(--z-map-control) grid place-items-center"
    >
      <svg aria-hidden="true" width={28} height={28} viewBox="-14 -14 28 28" className="fill-none">
        <path
          d="M0 -13V-4M0 4V13M-13 0H-4M4 0H13"
          className="stroke-(--map-ground)"
          strokeWidth={5}
        />
        <path d="M0 -13V-4M0 4V13M-13 0H-4M4 0H13" className="stroke-fg" strokeWidth={2} />
      </svg>
      <span
        role="status"
        className="absolute top-[calc(50%+1.5rem)] rounded-control bg-map-plate px-(--space-2) py-(--space-1) text-assist text-fg inset-ring inset-ring-line2"
      >
        Arrow keys move the map. Enter marks the cross.
      </span>
    </div>
  );
}
