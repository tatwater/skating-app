import { isRegionOffscreen } from '@skating/core';
import { useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import type * as maplibregl from 'maplibre-gl';
import { useUnits } from '@/lib/units';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapModeBar } from '@/components/kit/map-controls';
import { MapKey } from '@/components/kit/map-key';
import { toast } from '@/components/kit/toast';
import { useTheme } from '@/components/theme-provider';
import {
  CONTOUR_LAYER_ID,
  CONTOUR_OPACITY,
  CONTOUR_SOURCE_LAYER,
  type ContourFeatureProperties,
  contourAttribution,
  contourBodyKey,
  contourCreditOf,
  contourFilter,
  contourSourceProps,
  onContourData,
} from '@/lib/contourMap';
import {
  BANDS_LAYER_ID,
  BANDS_OPACITY,
  BANDS_SOURCE_LAYER,
  type BandFeatureProperties,
  type LegendBand,
  lakeBands,
  sameBands,
} from '@/lib/depthBands';
import { env } from '@/lib/env';
import type { LabelPlacement, Rect } from '@/lib/lakeLabelLayout';
import { MAP_CONTAINER_CLASS, useMapCanvas } from '@/lib/mapCanvas';
import { useIsPhone } from '@/lib/usePhoneLayout';
import {
  boundsForBody,
  DEMO_PMTILES_URL,
  frameForCoord,
  INITIAL_CENTER,
  INITIAL_ZOOM,
  MAP_FLAVORS,
} from '@/lib/waterMap';
import { effectiveMapSpec, useSkaterMapStore } from '@/stores/skaterMapStore';
import { camsHref } from '../cams/camsNav';
import { askForPutIn } from '../lake/access/putInAsked';
import { useLakeSides } from '../lake/useLakeSides';
import { pinLinkState } from '../panels/panelNavigation';
import { footLine, LOADING_MAP } from '../panels/pictureModel';
import { camMarks, camViewFeatures, camZoom } from './camMarks';
import { camPan } from './camPan';
import { DepthKeyEntry } from './DepthLegend';
import { type Flights, keepFlights } from './flight';
import { HazardChooser } from './HazardChooser';
import { standsFor, wayIn } from './hazardCrowds';
import { MapDockControls } from './MapDockControls';
import { inWindow, MapMarksLayer, type PutInMarkModel } from './MapMarksLayer';
import { leaveControls, MapOverlay, onOpenMap, stepZoom } from './MapOverlay';
import { coveredFoot, fitPaddingFor, middleOver, useMapCover } from './mapCover';
import {
  hazardsInView,
  hitProperty,
  isUnlistedWater,
  labelAt,
  nearestBody,
  type RenderedHit,
  skaterMapKeyKinds,
  TOUCH_SLOP,
  waterBetween,
} from './mapDerive';
import {
  addSkaterLayers,
  HAZARD_FILL_LAYER,
  LAYER_GROUPS,
  matchId,
  OVERLAY_SOURCES,
  REPORT_TRACK_LAYER,
  SOURCES,
  SUB_AREA_SELECTED_LAYER,
  WATER_FILL_LAYER,
  WATER_HOVER_LAYER,
  WATER_SELECTED_LAYER,
  waterFillColor,
  waterFillOpacity,
} from './mapLayers';
import { mapPalette } from './mapPalette';
import {
  bodyFit,
  chosenAt,
  diffMapSpec,
  fitKey,
  type MapFit,
  type MapInteractions,
  type MapSpec,
  type MapSpecOp,
  mapClickAction,
  resolveMapSpec,
} from './mapSpec';
import { forgetPress, pressOpened } from './openedPress';
import { photoPinsOf } from './photoPins';
import { onReading, type PlacedTag, readingsOf } from './readingSpots';
import { onceStill, showOnMap } from './showOnMap';
import { activeMapHandlers, publishMapInstance, useLatest } from './useMapSpec';
import { useSkaterMapData, type ViewportQuery } from './useSkaterMapData';

/**
 * The persistent region map's canvas: one MapLibre instance for the life of the skater layout.
 * Loaded lazily by `SkaterMap` the first time a view shows the map, and never unmounted after.
 *
 * It applies the spec in force by diffing it against the last one applied (`diffMapSpec`); the data
 * effects below push what the reads return into the sources. A theme switch re-creates the instance
 * (the basemap style is per flavor, inherited from `useMapCanvas`), and then the whole spec is applied
 * again from nothing — except the fit, which already ran once for its key.
 */

/** How long the camera must rest before it's written to the store (and so to sessionStorage). */
export const CAMERA_WRITE_DELAY_MS = 300;
/** The least height of map, px, that still has room for the zoom pair beside a lake. */
const CRAMPED_MAP = 220;
/** The open camera's mark with its brackets, px from its point. */
const CAM_MARK = 16;
/** Round the open camera at the map's edges, px, and on the little of it a phone's sheet leaves. */
const CAM_EDGE = 40;
const CAM_EDGE_COVERED = 24;
/** Between the open camera and the map's buttons, or anything else there's little room beside, px. */
const CAM_SNUG = 16;
/** How long the map takes to slide to the next camera. MapLibre is there at once for anyone who asks for less motion. */
const CAM_PAN_MS = 450;
/** What lies over the map besides the dock and the foot's plates: its key, its credits, a mode's bar, the imagery timeline. */
const MAPS_OWN =
  '[data-slot="map-key"], .maplibregl-ctrl-attrib, [data-slot="map-mode-bar"], [data-slot="map-float-slot"] > *';
/** How often the labels' "today" is re-read against the clock. */
export const LABEL_CLOCK_MS = 60_000;
/**
 * The two depth layers the canvas scopes to the open lake and fades in, bottom to top: two layers of
 * the one contour archive. A lake can have lines and no bands (an older archive, a lake the band
 * pipeline dropped), and its lines still draw.
 */
const DEPTH_LAYERS = [
  {
    layer: BANDS_LAYER_ID,
    sourceLayer: BANDS_SOURCE_LAYER,
    opacityProperty: 'fill-opacity',
    opacity: BANDS_OPACITY,
  },
  {
    layer: CONTOUR_LAYER_ID,
    sourceLayer: CONTOUR_SOURCE_LAYER,
    opacityProperty: 'line-opacity',
    opacity: CONTOUR_OPACITY,
  },
] as const;

function setVisibility(map: maplibregl.Map, ids: readonly string[], on: boolean) {
  for (const id of ids) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }
}

const keysMoveMap = ({ pan, zoom }: MapInteractions) => pan || zoom;

function setInteractions(map: maplibregl.Map, interactions: MapInteractions) {
  const toggle = (handler: { enable(): void; disable(): void }, on: boolean) =>
    on ? handler.enable() : handler.disable();
  toggle(map.dragPan, interactions.pan);
  toggle(map.keyboard, keysMoveMap(interactions));
  toggle(map.scrollZoom, interactions.zoom);
  toggle(map.doubleClickZoom, interactions.zoom);
  toggle(map.boxZoom, interactions.zoom);
  toggle(map.touchZoomRotate, interactions.zoom);
  map.getCanvas().style.cursor = interactions.click === 'capture' ? 'crosshair' : '';
}

export default function SkaterMapCanvas() {
  const units = useUnits();
  const navigate = useNavigate();
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const specs = useSkaterMapStore((s) => s.specs);
  const toggles = useSkaterMapStore((s) => s.layers);
  const hoveredBodyId = useSkaterMapStore((s) => s.hoveredBodyId);
  const spec = useMemo(() => resolveMapSpec(effectiveMapSpec(specs), toggles), [specs, toggles]);
  const specRef = useLatest(spec);

  const { resolvedTheme } = useTheme();
  const flavor = resolvedTheme === 'light' ? MAP_FLAVORS.light : MAP_FLAVORS.dark;
  const palette = useMemo(() => mapPalette(flavor), [flavor]);
  const contourArchive = env.bathymetryPmtilesUrl;

  const [query, setQuery] = useState<ViewportQuery | null>(null);
  // The labels' clock. This canvas lives for the whole session, so a `now` taken once at mount would
  // keep calling yesterday's report "today" past midnight (D3: never fresher than it is).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), LABEL_CLOCK_MS);
    return () => clearInterval(id);
  }, []);
  const data = useSkaterMapData({ query, spec, now });
  const { focusBody } = data;
  const contourCreditLine = useSkaterMapStore((s) => s.contourCredit);

  const placedLabels = useRef<ReadonlyMap<string, LabelPlacement>>(new Map());
  const placedReadings = useRef<readonly PlacedTag[]>([]);
  const initialCamera = useSkaterMapStore.getState().camera;
  const cameraTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [zoomBounds, setZoomBounds] = useState({ atMax: false, atMin: false });

  const { containerRef, mapRef, loaded, liveMap, stopped } = useMapCanvas({
    pmtilesUrl: env.pmtilesUrl || DEMO_PMTILES_URL,
    worldPmtilesUrl: env.worldPmtilesUrl,
    flavor,
    initialCenter: initialCamera?.center ?? INITIAL_CENTER,
    initialZoom: initialCamera?.zoom ?? INITIAL_ZOOM,
    navigationControl: false,
    // The contours' credit rides in the map's own ⓘ beside the basemap's, while they're drawn; the
    // Tracks layer's, while a maker's skate is among its marks.
    extraAttribution: [contourAttribution(contourCreditLine), data.trackCredit].filter(
      (c): c is string => c !== null,
    ),
    onViewport: (view) => {
      setQuery(view);
      const store = useSkaterMapStore.getState();
      const away = isRegionOffscreen(view.viewport);
      if (store.awayFromRegion !== away) store.setAwayFromRegion(away);
    },
    onLoad: (map) => {
      addSkaterLayers(map, palette, contourArchive);
      bindHandlers(map);
    },
  });

  /** A camera's mark, or several on one spot: the lake's page opens them, and elsewhere it's gone to. */
  function openCams(ids: readonly string[]) {
    const { onOpenCams } = activeMapHandlers();
    if (onOpenCams) return onOpenCams(ids);
    const bodyId = focusBody?._id;
    if (bodyId === undefined) return;
    // Its own page keeps the bay and the tab it's on; from a card, the bay the card is in.
    const { pathname, searchStr } = router.latestLocation;
    const page = `/water/${bodyId}`;
    const bay = spec.focus?.subAreaId;
    const search = pathname === page ? searchStr : bay === undefined ? '' : `?sub=${bay}`;
    // It was pressed on the map, so the map is where they want it: its lake isn't framed afresh.
    lastFitKey.current = fitKey(bodyFit(bodyId, bay));
    kept.current = true;
    router.history.push(camsHref(page, search, ids));
  }

  function openHazard(id: string) {
    // Where the router is headed, not what's drawn: a second press lands before the first one's card.
    const page = router.latestLocation;
    // Its card is open already, and pressing its pin again isn't another page to go back through.
    if (page.pathname === `/hazard/${id}`) return;
    // A lake's page not drawn yet still has the last view's focus on the map: not its lake.
    const drawn = router.state.resolvedLocation?.pathname === page.pathname;
    const focus = drawn ? (useSkaterMapStore.getState().specs.view?.focus ?? null) : null;
    navigate({ to: '/hazard/$id', params: { id }, state: pinLinkState(page, focus) });
  }

  /** One press meant several hazards: which of them, and where in the window it was. */
  const [choice, setChoice] = useState<{
    ids: readonly string[];
    at: { x: number; y: number };
    spread: boolean;
  } | null>(null);
  // Asked on a page that has gone, it's nothing to do with the next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page's change is the cue.
  useEffect(() => setChoice(null), [pathname]);
  const marksRef = useLatest(data.hazardMarks);
  // The list that was open as this press began: it puts the list away itself, before anything hears of a click.
  const choiceRef = useLatest(choice);
  const openAtPress = useRef<typeof choice>(null);
  useEffect(() => {
    const began = (e: Event) => {
      // A key that presses nothing has no press to remember it for: Escape has put the list away for good.
      const presses = !(e instanceof KeyboardEvent) || e.key === 'Enter' || e.key === ' ';
      openAtPress.current = presses ? choiceRef.current : null;
    };
    // Over once everything has heard of it: a screen reader's press has nothing before its click to begin it.
    const over = () => {
      openAtPress.current = null;
    };
    for (const event of ['pointerdown', 'keydown'] as const)
      document.addEventListener(event, began, true);
    document.addEventListener('click', over);
    return () => {
      for (const event of ['pointerdown', 'keydown'] as const)
        document.removeEventListener(event, began, true);
      document.removeEventListener('click', over);
    };
  }, [choiceRef]);
  function chooseHazard(ids: readonly string[], at: { x: number; y: number }, spread = false) {
    // Pressed again, a number puts its own list away, as anything else that opens a list does.
    const was = openAtPress.current?.ids;
    openAtPress.current = null;
    // Another number may share a hazard with it, where three lie over each other in pairs.
    if (was !== undefined && was.length === ids.length && was.every((id) => ids.includes(id)))
      return setChoice(null);
    const map = liveMap();
    const marks = marksRef.current.filter((mark) => ids.includes(mark.id));
    // Not together, or on several lakes, they're places to go to: closer in, each has its own mark.
    const way = map ? wayIn(map, marks, spread) : null;
    if (map && way) {
      const [lngs, lats] = [marks.map((m) => m.lng), marks.map((m) => m.lat)];
      map.fitBounds(
        [
          [Math.min(...lngs), Math.min(...lats)],
          [Math.max(...lngs), Math.max(...lats)],
        ],
        {
          padding: fitPaddingFor(useMapCover.getState().bottom),
          // As far in as parts them and no further: the lake around them is what says where they are.
          ...way,
        },
      );
      return;
    }
    setChoice({ ids, at, spread });
  }

  // ── Handlers, bound once per instance; they read the spec at event time ───────────────────
  function bindHandlers(map: maplibregl.Map) {
    // A click's canvas point, in the viewport: where a dialog about it can open.
    const screenOf = (point: { x: number; y: number }) => {
      const box = map.getContainer().getBoundingClientRect();
      return { x: box.left + point.x, y: box.top + point.y };
    };
    const hitsAt = (point: maplibregl.PointLike): RenderedHit[] =>
      map.queryRenderedFeatures(point).map((f) => ({
        source: f.source,
        sourceLayer: f.sourceLayer,
        layerId: f.layer?.id,
        properties: f.properties,
      }));
    // What a finger meant, where it missed: the label it pressed, or the lake it landed beside. At a
    // region's zoom a pond is a few px across and its name is the thing there is to press. Water we
    // don't list, right under the finger, is what it meant: a lake across some land isn't.
    const nearby = (
      point: { x: number; y: number },
      onLake: string | undefined,
      onUnlisted: boolean,
    ) => {
      if (!window.matchMedia('(pointer: coarse)').matches) return onLake;
      const pressed = labelAt(placedLabels.current, point) ?? onLake;
      if (pressed !== undefined) return pressed;
      const { x, y } = point;
      const around = map.queryRenderedFeatures(
        [
          [x - TOUCH_SLOP, y - TOUCH_SLOP],
          [x + TOUCH_SLOP, y + TOUCH_SLOP],
        ],
        { layers: [WATER_FILL_LAYER] },
      );
      const near = nearestBody(around, (lngLat) => map.project(lngLat), point);
      if (!onUnlisted) return near?.id ?? labelAt(placedLabels.current, point, TOUCH_SLOP);
      const isWater = (at: { x: number; y: number }) => isUnlistedWater(hitsAt([at.x, at.y]));
      return near && waterBetween(point, near.shore, isWater) ? near.id : undefined;
    };
    // On or beside a pin, a reading or the track the view draws for itself, by what's pressing.
    const onReportsOwn = (at: { x: number; y: number }): boolean => {
      const { photos, track } = specRef.current.overlays;
      const finger = window.matchMedia('(pointer: coarse)').matches;
      const pin = finger ? 2 * TOUCH_SLOP : TOUCH_SLOP;
      if (onReading(placedReadings.current, at, pin)) return true;
      const near = photoPinsOf(photos).some(({ lng, lat }) => {
        const { x, y } = map.project([lng, lat]);
        return Math.hypot(x - at.x, y - at.y) <= pin;
      });
      if (near || track === null) return near;
      const by = finger ? TOUCH_SLOP : TOUCH_SLOP / 2;
      return map
        .queryRenderedFeatures(
          [
            [at.x - by, at.y - by],
            [at.x + by, at.y + by],
          ],
          { layers: [REPORT_TRACK_LAYER] },
        )
        .some((hit) => hit.layer?.id === REPORT_TRACK_LAYER);
    };
    // What lies over the map is inside it (`MapOverlay`), so its presses come here too.
    leaveControls(map, () => keysMoveMap(specRef.current.interactions));
    const flights = keepFlights(map, () => {
      movedByHand.current = true;
      takenInHand();
    });
    flightsRef.current = flights;
    // Aimed at a map on its way somewhere, a press is of whatever slid under it. So is the second of a quick two
    // over a search's list, which the first has put away, before the lake it chose is even known.
    const aimless = ({ detail }: MouseEvent) =>
      specRef.current.interactions.click === 'navigate' &&
      (flights.pressedInFlight() || (aboutToFit.current && detail > 1));
    map.on('click', (e) => {
      if (!onOpenMap(map, e.originalEvent) || aimless(e.originalEvent)) return;
      const current = specRef.current;
      const hits = hitsAt(e.point);
      const ours = (layer: string) => hits.filter((h) => h.layerId === layer);
      const hazardIds = [
        ...new Set(ours(HAZARD_FILL_LAYER).map((h) => String(h.properties?.hazardId))),
      ];
      const onUnlistedWater = isUnlistedWater(hits);
      const action = mapClickAction(current.interactions, {
        hazardId: hitProperty(ours(HAZARD_FILL_LAYER), 'hazardId'),
        bodyId: nearby(e.point, hitProperty(ours(WATER_FILL_LAYER), '_id'), onUnlistedWater),
        onUnlistedWater,
      });
      const coord = { lng: e.lngLat.lng, lat: e.lngLat.lat };
      // A miss beside what the open report has on the map isn't a press of the lake under it, which would put
      // the report away.
      const under =
        action.kind === 'request' ||
        (action.kind === 'body' && action.bodyId === current.focus?.bodyId);
      if (under && onReportsOwn(e.point)) return;
      switch (action.kind) {
        case 'capture':
          activeMapHandlers().onCapture?.(coord);
          break;
        // A hazard's area or a lake, pressed twice: the second is no press of what slid under it.
        case 'hazard':
          pressOpened(e.originalEvent, () => inWindow(map, [coord.lng, coord.lat]));
          // Where the areas of several lie over each other, only the top one would ever open.
          if (hazardIds.length > 1) chooseHazard(hazardIds, screenOf(e.point));
          else openHazard(action.hazardId);
          break;
        case 'body':
          pressOpened(e.originalEvent, () => inWindow(map, [coord.lng, coord.lat]));
          navigate({ to: '/water/$id', params: { id: action.bodyId } });
          break;
        case 'request':
          useSkaterMapStore.getState().setPendingMapClick({ ...coord, screen: screenOf(e.point) });
          break;
        case 'none':
          break;
      }
    });
    // Right-click works too (Review 2): anywhere the view takes requests, the request flow resolves
    // the coordinate itself, a dormant body under it included.
    map.on('contextmenu', (e) => {
      if (!onOpenMap(map, e.originalEvent)) return;
      const current = specRef.current.interactions;
      if (!current.requestLake || current.click !== 'navigate' || flights.underWay()) return;
      e.preventDefault();
      useSkaterMapStore.getState().setPendingMapClick({
        lng: e.lngLat.lng,
        lat: e.lngLat.lat,
        screen: screenOf(e.point),
      });
    });
    map.on('mousemove', WATER_FILL_LAYER, (e) => {
      if (!onOpenMap(map, e.originalEvent)) return;
      const id = e.features?.[0]?.properties?._id;
      const store = useSkaterMapStore.getState();
      const next = typeof id === 'string' ? id : null;
      if (store.hoveredBodyId !== next) store.setHoveredBodyId(next);
      if (specRef.current.interactions.click === 'navigate')
        map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', WATER_FILL_LAYER, () => {
      useSkaterMapStore.getState().setHoveredBodyId(null);
      if (specRef.current.interactions.click === 'navigate') map.getCanvas().style.cursor = '';
    });
    map.on('movestart', (e) => {
      // What was pressed isn't there any more.
      setChoice(null);
      // On its way to a lake, it's theirs only once they mean it (`keepFlights`).
      if (e.originalEvent && !flights.underWay()) {
        movedByHand.current = true;
        takenInHand();
      }
    });
    // Taken hold of on its way somewhere. Heard before the map stops for it, and so before anything that waited
    // for it to stop.
    for (const hold of ['mousedown', 'touchstart', 'wheel'] as const)
      map.on(hold, () => {
        if (map.isMoving() && !flights.underWay()) takenInHand();
      });
    // Camera → store, once it rests: this session's view, never the URL (D242).
    map.on('moveend', () => {
      if (cameraTimer.current) clearTimeout(cameraTimer.current);
      cameraTimer.current = setTimeout(() => {
        const c = map.getCenter();
        useSkaterMapStore.getState().setCamera({ center: [c.lng, c.lat], zoom: map.getZoom() });
      }, CAMERA_WRITE_DELAY_MS);
      setZoomBounds({
        atMax: map.getZoom() >= map.getMaxZoom(),
        atMin: map.getZoom() <= map.getMinZoom(),
      });
    });
  }

  useEffect(
    () => () => {
      if (cameraTimer.current) clearTimeout(cameraTimer.current);
    },
    [],
  );

  // The instance, for the two imperative tools allowed to hold it (see `useMapInstance`). They add
  // their own sources, so they get the map only while its style can take one.
  useEffect(() => {
    const live = liveMap();
    publishMapInstance(live, live !== null);
    return () => publishMapInstance(null, false);
  }, [liveMap]);

  // ── The spec, applied as a diff ──────────────────────────────────────────────────────────────
  const appliedRef = useRef<MapSpec | null>(null);
  const lastFitKey = useRef<string | null>(null);
  const movedByHand = useRef(false);
  /** Beside a column, where somebody had the map on a lake's page before a card took it in to its part: that page's again after. */
  const leftAt = useRef<{ fit: string; center: [number, number]; zoom: number } | null>(null);
  /** Its lake's cameras have been opened over this frame, which is then left as it was (`keep`). */
  const kept = useRef(false);
  /** How often somebody has moved the map themselves, or stopped it on its way. */
  const hands = useRef(0);
  /** The map last sent to a frame, which it may still be on its way to. */
  const framing = useRef<maplibregl.Map | null>(null);
  const flightsRef = useRef<Flights | null>(null);
  const [pendingFit, setPendingFit] = useState<MapFit | null>(null);
  const pendingFitRef = useLatest(pendingFit);
  /** The last choice of a lake that framed it (`MapFit`'s `chosen`), so going Back to it doesn't again. */
  const lastChosen = useRef(0);
  /** The same, as of this commit rather than the next. */
  const aboutToFit = useRef(false);
  /** The hazard the map is to show, and over how much of a sheet it last did. */
  const reveal = useRef<{ hazardId: string | null; over: number | null }>({
    hazardId: null,
    over: null,
  });
  /** Somebody has moved the map since this page was opened, while it loaded too: where it is now is where they want it. */
  const leftToThem = useRef(false);
  const takenInHand = () => {
    leftToThem.current = true;
    hands.current += 1;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page's change is the cue.
  useEffect(() => {
    leftToThem.current = false;
  }, [pathname]);

  useEffect(() => {
    const map = liveMap();
    if (!map) {
      appliedRef.current = null;
      // Taken down on its way there, the map would come back wherever it had got to: the next frames it.
      if (framing.current?.isMoving() && !movedByHand.current) lastFitKey.current = null;
      framing.current = null;
      return;
    }
    if (spec.fit?.kind === 'body' && spec.fit.keep && fitKey(spec.fit) === lastFitKey.current)
      kept.current = true;
    const ops: MapSpecOp[] = diffMapSpec(appliedRef.current, spec);
    for (const op of ops) {
      switch (op.kind) {
        case 'visible':
          // A pane that was hidden may have been resized while it was.
          if (op.visible) map.resize();
          break;
        case 'focus':
          map.setFilter(WATER_SELECTED_LAYER, matchId(op.focus?.bodyId) as never);
          map.setFilter(SUB_AREA_SELECTED_LAYER, [
            'all',
            ['!=', ['get', 'label'], true],
            matchId(op.focus?.subAreaId),
          ] as never);
          break;
        case 'layer':
          setVisibility(map, LAYER_GROUPS[op.layer], op.on);
          break;
        case 'interaction':
          setInteractions(map, op.interactions);
          break;
        case 'fit': {
          const key = fitKey(op.fit);
          const waiting = pendingFitRef.current;
          if (key === null) lastFitKey.current = null;
          if (
            key !== null &&
            (key !== lastFitKey.current || chosenAt(op.fit) > lastChosen.current)
          ) {
            aboutToFit.current = true;
            setPendingFit(op.fit);
          } else if (waiting !== null && fitKey(waiting) !== key) {
            // Still waiting for a lake they've since left for the one the map is on.
            aboutToFit.current = false;
            setPendingFit(null);
          }
          break;
        }
        case 'overlay': {
          // A report's photos and readings are marks, drawn by the React tree below.
          if (op.name === 'photos' || op.name === 'readings') break;
          const source = map.getSource(OVERLAY_SOURCES[op.name]) as
            | maplibregl.GeoJSONSource
            | undefined;
          source?.setData(op.overlay?.data ?? { type: 'FeatureCollection', features: [] });
          break;
        }
        case 'id':
        case 'trackKey':
        case 'hazardWords':
        case 'countsHazards':
        case 'mode':
        case 'dock':
          // Read straight off the spec by the React tree below.
          break;
      }
    }
    appliedRef.current = spec;
  }, [spec, liveMap, pendingFitRef]);

  // A fit runs once its target is known: a body fit waits for the focus read.
  const { bayOnLake } = data;
  useEffect(() => {
    const map = liveMap();
    if (!map || !pendingFit) return;
    const key = fitKey(pendingFit);
    const first = lastFitKey.current === null && !useSkaterMapStore.getState().camera;
    let animate = !first;
    // A phone's sheet covers the foot of the map: what's framed is framed in the part that shows.
    const cover = useMapCover.getState().bottom;
    const padding = fitPaddingFor(cover);
    const offset = middleOver(cover);
    let go: () => void;
    switch (pendingFit.kind) {
      case 'body': {
        if (!focusBody || specRef.current.focus?.bodyId !== pendingFit.bodyId) return;
        const bay = bayOnLake(pendingFit.subAreaId);
        if (bay === undefined) return;
        const back = leftAt.current;
        leftAt.current = null;
        const bounds = boundsForBody((bay ?? focusBody).bbox);
        // Chosen by name, it's the lake they asked for, not where they'd wandered off to before the card.
        const byName = chosenAt(pendingFit) > lastChosen.current;
        if (!byName && cover === 0 && back?.fit === fitKey(bodyFit(focusBody._id, bay?._id)))
          go = () => map.flyTo({ center: back.center, zoom: back.zoom, animate });
        else go = () => map.fitBounds(bounds, { padding, animate });
        break;
      }
      case 'bounds':
        // One card after another leaves it be. Not over a phone's sheet, whose height was part of it, nor on its
        // way somewhere, which is nowhere anybody left it.
        if (cover > 0 || lastFitKey.current?.startsWith('body:')) {
          const { lng, lat } = map.getCenter();
          leftAt.current =
            cover > 0 || lastFitKey.current === null || map.isMoving()
              ? null
              : { fit: lastFitKey.current, center: [lng, lat], zoom: map.getZoom() };
        }
        go = () => map.fitBounds(pendingFit.bounds, { padding, animate });
        break;
      case 'point': {
        const zoom = pendingFit.zoom ?? map.getZoom();
        go = () =>
          map.flyTo({
            center: [pendingFit.lng, pendingFit.lat],
            zoom,
            ...(offset ? { offset } : {}),
            animate,
          });
        break;
      }
      case 'region':
        go = () => map.flyTo({ center: INITIAL_CENTER, zoom: INITIAL_ZOOM, animate });
        break;
    }
    flightsRef.current?.begin(() => {
      // What a brush of the map did on the way is undone by going on.
      movedByHand.current = false;
      go();
      animate = true;
    });
    // A body's frame is kept under its survivor's id, which is what the view names it by next; and one
    // asked of a bay that isn't there, as the lake's.
    lastFitKey.current =
      pendingFit.kind === 'body' && focusBody
        ? fitKey(bodyFit(focusBody._id, bayOnLake(pendingFit.subAreaId)?._id))
        : key;
    lastChosen.current = Math.max(lastChosen.current, chosenAt(pendingFit));
    framing.current = map;
    movedByHand.current = false;
    kept.current = pendingFit.kind === 'body' && pendingFit.keep === true;
    aboutToFit.current = false;
    setPendingFit(null);
  }, [pendingFit, focusBody, bayOnLake, liveMap, specRef]);

  // A phone's sheet can grow after the lake was framed over it (an alert arrives), or go as the phone
  // turns on its side: the lake is framed again, unless the skater has moved the map since.
  const cover = useMapCover((s) => s.bottom);
  const phone = useIsPhone();
  const wasPhone = useRef(phone);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the sheet's change is the cue; the fit is read then.
  useEffect(() => {
    const turned = wasPhone.current !== phone;
    wasPhone.current = phone;
    // The map hears its new size only in a while, and would go to the lake or its camera for the old one.
    if (turned) liveMap()?.resize();
    const { fit } = specRef.current;
    if ((cover === 0 && !turned) || movedByHand.current || fit?.kind !== 'body') return;
    if (kept.current) return;
    if (lastFitKey.current !== fitKey(fit)) return;
    setPendingFit(fit);
  }, [cover, phone]);

  // On first open of a view with no framing of its own and no camera this session, frame on the
  // skater's own water when the device says they're in the region (D12/D20). Never stored.
  //
  // The answer can take up to eight seconds. If the camera moved meanwhile — a pan, a zoom, a lake
  // opened and framed — or the view in force now frames itself, the answer is stale and is dropped:
  // it must never pull the skater back from where they've since gone.
  const geolocated = useRef(false);
  useEffect(() => {
    const map = liveMap();
    if (!map || geolocated.current) return;
    geolocated.current = true;
    if (useSkaterMapStore.getState().camera || spec.fit !== null || !spec.visible) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    let moved = false;
    const onMove = () => {
      moved = true;
    };
    map.on('movestart', onMove);
    const stillWanted = () => {
      map.off('movestart', onMove);
      const now = specRef.current;
      return (
        !moved &&
        now.fit === null &&
        now.visible &&
        !useSkaterMapStore.getState().camera &&
        liveMap() === map
      );
    };
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!stillWanted()) return;
        const frame = frameForCoord({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        if (frame) map.jumpTo(frame);
      },
      () => {
        map.off('movestart', onMove);
      },
      { timeout: 8000, maximumAge: 60_000 },
    );
  }, [spec.fit, spec.visible, liveMap, specRef]);

  // ── Data → sources ───────────────────────────────────────────────────────────────────────────
  // Memoized on `liveMap`, so its identity carries readiness: every effect below lists `setSource`
  // alone and re-runs — re-filling its source — once a map that can take the write exists.
  const setSource = useCallback(
    (id: string, fc: GeoJSON.FeatureCollection) => {
      (liveMap()?.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(fc);
    },
    [liveMap],
  );
  useEffect(() => {
    setSource(SOURCES.water, data.water);
  }, [data.water, setSource]);
  useEffect(() => {
    setSource(SOURCES.subAreas, data.subAreaFeatures);
    setSource(SOURCES.bayScrim, data.bayScrim);
  }, [data.subAreaFeatures, data.bayScrim, setSource]);
  useEffect(() => {
    setSource(SOURCES.hazards, data.hazardFeatures);
    setSource(SOURCES.bodyFeatures, data.bodyFeatureFeatures);
  }, [data.hazardFeatures, data.bodyFeatureFeatures, setSource]);
  useEffect(() => {
    setSource(SOURCES.approach, data.approachFeatures);
    setSource(SOURCES.landmarks, data.landmarkFeatures);
    setSource(SOURCES.tracks, data.trackFeatures);
  }, [data.approachFeatures, data.landmarkFeatures, data.trackFeatures, setSource]);

  // The lake's cameras: a mark to a spot as the map has it now, and wedges that keep their size on
  // screen. Nothing of theirs while the map's presses belong to something being placed on it.
  const [camsZoom, setCamsZoom] = useState(() => camZoom(initialCamera?.zoom ?? INITIAL_ZOOM));
  useEffect(() => {
    const map = liveMap();
    if (!map) return;
    const read = () => setCamsZoom(camZoom(map.getZoom()));
    read();
    map.on('zoom', read);
    return () => {
      map.off('zoom', read);
    };
  }, [liveMap]);
  const camsShown = spec.visible && spec.interactions.click === 'navigate';
  const camSpots = useMemo(
    () => (camsShown ? camMarks(data.cams, camsZoom) : []),
    [camsShown, data.cams, camsZoom],
  );
  const openCamId = spec.focus?.camId ?? null;
  const camViews = useMemo(
    () => camViewFeatures(camSpots, camsZoom, openCamId),
    [camSpots, camsZoom, openCamId],
  );
  useEffect(() => {
    setSource(SOURCES.camViews, camViews);
  }, [camViews, setSource]);

  // The sidebar's In view list reads the rows the map is drawing, and the outlines it holds for its
  // silhouettes (no second subscription, no outline read of its own).
  useEffect(() => {
    const store = useSkaterMapStore.getState();
    if (!spec.visible || query === null || data.offscreen) store.setViewportLakes(null);
    else if (data.rows !== undefined) store.setViewportLakes(data.rows, data.outlineOf);
  }, [data.rows, data.outlineOf, data.offscreen, query, spec.visible]);

  // Hover, both ways: the sidebar's row and the map's water share `hoveredBodyId`.
  useEffect(() => {
    liveMap()?.setFilter(WATER_HOVER_LAYER, matchId(hoveredBodyId) as never);
  }, [hoveredBodyId, liveMap]);

  // ── Depth: the focused lake's band fills and contours, and the credit the tiles carry ─────
  const [contoursDrawn, setContoursDrawn] = useState(false);
  // The open lake's bands as the tiles bound them — the legend reads their real depths.
  const [bands, setBands] = useState<readonly LegendBand[]>([]);
  const contourKey =
    focusBody && spec.focus ? contourBodyKey(focusBody.externalId, focusBody._id) : null;
  const depthOn = spec.layers.depth && contourKey !== null && contourArchive !== '';
  useEffect(() => {
    const map = liveMap();
    if (!map) return;
    const layers = DEPTH_LAYERS.filter((l) => map.getLayer(l.layer));
    if (layers.length === 0) return;
    // One filter for both: the bands are stamped with the contours' own key.
    const filter = contourFilter(depthOn ? contourKey : null) as maplibregl.FilterSpecification;
    for (const l of layers) {
      map.setFilter(l.layer, filter);
      map.setPaintProperty(l.layer, l.opacityProperty, 0);
    }
    setContoursDrawn(false);
    setBands([]);
    useSkaterMapStore.getState().setContourCredit(null);
    if (!depthOn) return;
    const read = () => {
      const found = layers.map((l) => ({
        l,
        props: contourSourceProps<Record<string, unknown>>(map, l.sourceLayer, filter),
      }));
      for (const { l, props } of found) {
        if (props.length === 0) continue;
        // Fade in once any of this lake's features are readable (A06b: popping in reads as a bug).
        map.setPaintProperty(l.layer, l.opacityProperty, l.opacity);
        if (l.layer === BANDS_LAYER_ID) {
          const next = lakeBands(props as Partial<BandFeatureProperties>[]);
          setBands((prev) => (sameBands(prev, next) ? prev : next));
        } else {
          setContoursDrawn(true);
        }
      }
      // The credit is the lines', as before: bands carry provenance (`lane`), not an agency.
      const lines = (found.find((f) => f.l.layer === CONTOUR_LAYER_ID)?.props ??
        []) as Partial<ContourFeatureProperties>[];
      if (lines.length === 0) return;
      const credit = contourCreditOf(lines, units);
      if (useSkaterMapStore.getState().contourCredit !== credit) {
        useSkaterMapStore.getState().setContourCredit(credit);
      }
    };
    // `sourcedata` for this source, not `idle`, which never fires after a late source (A06b).
    return onContourData(map, read);
  }, [depthOn, contourKey, liveMap, units]);

  // Under drawn depth the lake takes the shallowest band's fill: the ground the band polygons lie
  // on, or — for a lake with contour lines and no polygons — what makes the rings read as depth.
  // While a satellite picture is up, the lake it's painted over drops its fill altogether — the same
  // stand-down depth makes under imagery (D81) — so the water color never covers the picture.
  const depthDrawn = (contoursDrawn || bands.length > 0) && spec.layers.depth;
  const imageryOn = toggles.imagery;
  useEffect(() => {
    const map = liveMap();
    if (!map) return;
    const lakeId = focusBody?._id ?? null;
    const ground = depthDrawn ? lakeId : null;
    map.setPaintProperty(WATER_FILL_LAYER, 'fill-color', waterFillColor(palette, ground) as never);
    map.setPaintProperty(
      WATER_FILL_LAYER,
      'fill-opacity',
      waterFillOpacity(imageryOn ? lakeId : null) as never,
    );
  }, [depthDrawn, focusBody, imageryOn, palette, liveMap]);

  // ── The dock's camera actions ─────────────────────────────────────────────────────────────────
  /** One of the map's own buttons moves it: as much somebody's own move as a drag. */
  const byButton = (move: (map: maplibregl.Map) => void) => {
    if (!mapRef.current) return;
    takenInHand();
    move(mapRef.current);
  };
  const [locating, setLocating] = useState(false);
  const locate = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      toast({ title: 'Your location isn’t available in this browser.' });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const frame = frameForCoord({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        if (frame) byButton((map) => map.flyTo(frame));
        else toast({ title: 'You’re outside the area Gli covers, so the map stayed put.' });
      },
      () => {
        setLocating(false);
        toast({ title: 'Couldn’t get your location.' });
      },
      { timeout: 8000, maximumAge: 60_000 },
    );
  };

  // The mode bar's Esc: one Esc per screen, and while a mode is up it's the mode's.
  useEffect(() => {
    if (!spec.mode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') activeMapHandlers().onExitMode?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [spec.mode]);

  const dockRef = useRef<HTMLDivElement | null>(null);
  /** The boxes of what `selector` finds, in map px. */
  const boxesIn = useCallback(
    (root: Element | null, selector: string): Rect[] => {
      const host = containerRef.current?.getBoundingClientRect();
      if (!host) return [];
      return [...(root?.querySelectorAll(selector) ?? [])]
        .map((el) => el.getBoundingClientRect())
        .filter((box) => box.width > 0)
        .map((box) => ({
          left: box.left - host.left,
          top: box.top - host.top,
          right: box.right - host.left,
          bottom: box.bottom - host.top,
        }));
    },
    [containerRef],
  );
  // Whether the open lake has been drawn, by its id. Once is enough: off the edge of the map it isn't loading.
  const [drawnLake, setDrawnLake] = useState<string | null>(null);
  const lakeId = focusBody?._id;
  const lakeDrawn = drawnLake !== null && drawnLake === lakeId;
  /** How many of its hazards there are while none can be seen. */
  const [unseen, setUnseen] = useState(0);
  const countsHazards = spec.countsHazards;
  const hazardWords =
    // Nothing is said of a lake's hazards over an empty field with no lake on it.
    countsHazards && !lakeDrawn
      ? LOADING_MAP
      : (spec.hazardWords ?? footLine({ shown: 0, outside: unseen, unsure: false }, 'view'));
  // The map's own controls: the plates are see-through, and a name under one reads as a bug. Asked again
  // when the depth key or the words on hazards come or go, so what was kept clear of them has the room back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: both put a box on the map.
  const controlBoxes = useCallback(
    (selector: string) => boxesIn(dockRef.current, selector),
    [boxesIn, depthDrawn, hazardWords],
  );
  const reserved = useMemo(
    () => (): Rect[] => {
      const host = containerRef.current?.getBoundingClientRect();
      const boxes = controlBoxes(
        '[data-slot="map-dock"], [data-slot="map-cams"], [data-slot="map-foot-controls"] > *',
      );
      if (!host) return boxes;
      // Under a phone's sheet, and the key along its top edge: half a name there reads as a bug.
      const { bottom } = useMapCover.getState();
      if (bottom > 0) {
        const top = host.height - bottom - coveredFoot();
        boxes.push({ left: 0, top, right: host.width, bottom: host.height });
      }
      return boxes;
    },
    [containerRef, controlBoxes],
  );
  // All of what lies over the map, for a mark to be shown clear of.
  const covers = useCallback((): Rect[] => {
    const frame = containerRef.current?.closest('[data-slot="map-frame-map"]') ?? null;
    return boxesIn(frame, MAPS_OWN).concat(reserved());
  }, [containerRef, boxesIn, reserved]);
  // A hazard opened from a report, the lake's own list or a link, off the map as it stands or under something: the map goes to it,
  // once whatever frame the page asked for is in. In plain view already, nothing moves. Asked again where a
  // phone's sheet grows over it, as its card comes in; never once somebody has moved the map themselves.
  const openedHazard = spec.focus?.reveal ? (spec.focus.hazardId ?? null) : null;
  useEffect(() => {
    if (reveal.current.hazardId !== openedHazard)
      reveal.current = { hazardId: openedHazard, over: null };
    const { over } = reveal.current;
    const map = liveMap();
    const mark = data.hazardMarks.find((m) => standsFor(m, openedHazard));
    if (!map || !mark || over === cover || pendingFit || aboutToFit.current) return;
    return onceStill(map, () => {
      if (leftToThem.current) return;
      reveal.current.over = cover;
      showOnMap(map, map.project([mark.lng, mark.lat]), covers());
    });
  }, [openedHazard, data.hazardMarks, pendingFit, liveMap, covers, cover]);

  // The camera that's open: the map slides to it once for each one opened, whatever it's shown in, after
  // the page's own frame. Then it stays put, however its picture, its age or the map's rows change.
  // Somebody who moves the map before it has gone is left to it.
  const camDrawn = useLatest({ spots: camSpots, views: camViews });
  const camShown = useRef<{ key: string; hands: number; done: boolean } | null>(null);
  const camKey = openCamId === null ? null : `${openCamId}:${phone}`;
  useEffect(() => {
    const map = liveMap();
    if (camKey === null) camShown.current = null;
    if (!map || camKey === null || data.camCount === 0 || pendingFit || aboutToFit.current) return;
    if (camShown.current?.key !== camKey)
      camShown.current = { key: camKey, hands: hands.current, done: false };
    const showing = camShown.current;
    if (showing.done) return;
    return onceStill(map, () => {
      showing.done = true;
      const mark = camDrawn.current.spots.find(({ cams }) => cams.some((c) => c.id === openCamId));
      const host = containerRef.current?.getBoundingClientRect();
      if (showing.hands !== hands.current || !mark || !host || host.width === 0) return;
      const wedge = camDrawn.current.views.features.find((f) => f.properties?.id === openCamId);
      const ring = (wedge?.geometry as GeoJSON.Polygon | undefined)?.coordinates[0] ?? [];
      const at = map.project([mark.lng, mark.lat]);
      const face = {
        left: at.x - CAM_MARK,
        top: at.y - CAM_MARK,
        right: at.x + CAM_MARK,
        bottom: at.y + CAM_MARK,
      };
      const reach = ring.map(([lng, lat]) => map.project([lng as number, lat as number]));
      const frame = containerRef.current?.closest('[data-slot="map-frame-map"]') ?? null;
      const over = useMapCover.getState().bottom;
      const [plate] = boxesIn(frame, '[data-slot="map-float"]');
      const edge = over > 0 ? CAM_EDGE_COVERED : CAM_EDGE;
      const dock = Math.min(...controlBoxes('[data-slot="map-dock"]').map((box) => box.left));
      const by = camPan(
        {
          mark: face,
          view: {
            left: Math.min(face.left, ...reach.map((p) => p.x)),
            top: Math.min(face.top, ...reach.map((p) => p.y)),
            right: Math.max(face.right, ...reach.map((p) => p.x)),
            bottom: Math.max(face.bottom, ...reach.map((p) => p.y)),
          },
        },
        {
          free: {
            left: edge,
            top: edge,
            right: Math.min(host.width - edge, dock - CAM_SNUG),
            bottom: host.height - coveredFoot() - CAM_SNUG,
          },
          card:
            over > 0
              ? { left: 0, top: host.height - over, right: host.width, bottom: host.height }
              : (plate ?? null),
          least: over > 0 ? coveredFoot() + CAM_SNUG : CAM_SNUG,
        },
      );
      if (by) map.panBy([0 - by[0], 0 - by[1]], { duration: CAM_PAN_MS });
    });
  }, [
    camKey,
    openCamId,
    data.camCount,
    pendingFit,
    liveMap,
    containerRef,
    boxesIn,
    controlBoxes,
    camDrawn,
  ]);

  // How many of the open lake's hazards there are while none can be seen, for a report whose map went in to a part
  // of it with none. Asked of where the map has stopped, and again wherever it's moved to.
  const { hazardFeatures, hazardMarks } = data;
  useEffect(() => {
    const map = liveMap();
    const marks = countsHazards ? hazardMarks.filter((m) => m.bodyId === lakeId) : [];
    if (!map || marks.length === 0) return setUnseen(0);
    const look = () => {
      const { clientWidth: width, clientHeight: height } = map.getContainer();
      const from = map.unproject([0, 0]);
      const to = map.unproject([width, Math.max(0, height - cover)]);
      const view = { minLng: from.lng, maxLng: to.lng, minLat: to.lat, maxLat: from.lat };
      const all = marks.reduce((n, mark) => n + (mark.memberIds?.length ?? 1), 0);
      setUnseen(hazardsInView(marks, hazardFeatures, view) ? 0 : all);
    };
    map.on('moveend', look);
    const callOff = pendingFit || aboutToFit.current ? undefined : onceStill(map, look);
    return () => {
      map.off('moveend', look);
      callOff?.();
    };
  }, [countsHazards, hazardMarks, hazardFeatures, lakeId, pendingFit, liveMap, cover]);

  useEffect(() => {
    if (lakeId === undefined || !loaded) return;
    if (data.water.features.some((f) => f.properties?._id === lakeId)) setDrawnLake(lakeId);
  }, [data.water, lakeId, loaded]);

  // The key names what is drawn: the put-ins under their switch, the hazards by tone, the
  // community tracks' marks, and one report's own track.
  const putInsShown = spec.layers.putIns && data.putInMarks.length > 0;
  const camsDrawn = camSpots.length > 0;
  const tracksShown = spec.layers.tracks && data.trackFeatures.features.length > 0;
  const trackShown = (spec.overlays.track?.data.features.length ?? 0) > 0;
  const keyKinds = useMemo(
    () =>
      skaterMapKeyKinds({
        putIns: putInsShown,
        cams: camsDrawn,
        hazards: data.hazardMarks,
        tracks: tracksShown,
        track: trackShown,
      }),
    [putInsShown, camsDrawn, data.hazardMarks, tracksShown, trackShown],
  );

  // Under a phone's sheet on a small screen the zoom pair would be half the map that's left: there a
  // pinch does it.
  const room = (containerRef.current?.clientHeight ?? 0) - cover;
  const cramped = cover > 0 && room < CRAMPED_MAP;
  const dock = cramped && spec.dock.zoom ? { ...spec.dock, zoom: false } : spec.dock;

  const chosen = choice
    ? data.hazardMarks.filter((mark) => choice.ids.some((id) => standsFor(mark, id)))
    : [];
  // The open lake's places say nothing of another lake's hazards.
  const onOpenLake = chosen.length > 0 && chosen.every((h) => h.bodyId === focusBody?._id);
  const frame = useLakeSides(focusBody);
  const map = mapRef.current;
  const photoPins = useMemo(() => photoPinsOf(spec.overlays.photos), [spec.overlays.photos]);
  const readings = useMemo(() => readingsOf(spec.overlays.readings), [spec.overlays.readings]);
  const handlers = activeMapHandlers();
  const focusId = spec.focus?.bodyId;
  const focusSub = spec.focus?.subAreaId;

  // The pane says so in its place (`MapBoundary`).
  if (stopped) throw stopped;

  return (
    <>
      <div ref={containerRef} className={MAP_CONTAINER_CLASS} data-slot="map-canvas" />
      <MapOverlay map={liveMap()}>
        {map && loaded && spec.visible && (
          <MapMarksLayer
            map={map}
            labels={data.labels}
            putIns={spec.layers.putIns ? data.putInMarks : []}
            photos={photoPins}
            readings={readings}
            onOpenPhoto={(id, pin) => activeMapHandlers().onOpenPhoto?.(id, pin)}
            cams={camSpots}
            openCamId={openCamId}
            onOpenCams={openCams}
            hazards={data.hazardMarks}
            selectedHazardId={spec.focus?.hazardId ?? null}
            onOpenHazard={openHazard}
            onChooseHazard={chooseHazard}
            {...(focusId !== undefined
              ? {
                  onOpenPutIn: (putIn: PutInMarkModel) => {
                    askForPutIn(putIn);
                    navigate({
                      to: '/water/$id',
                      params: { id: focusId },
                      search: {
                        tab: 'access',
                        ...(focusSub !== undefined ? { sub: focusSub } : {}),
                      },
                    });
                  },
                }
              : {})}
            reserved={reserved}
            covers={covers}
            page={pathname}
            imagery={imageryOn}
            placedLabels={placedLabels}
            placedReadings={placedReadings}
          />
        )}
        {map && loaded && spec.visible && (
          <MapKey
            kinds={keyKinds}
            // Whose it is, and that its ends are hidden: beside a column the card over the map says so.
            track={phone ? spec.trackKey?.title : undefined}
            // Along itself under one finger, where it's longer than the map; never the page's pinch.
            className="touch-pan-x bottom-[var(--map-cover,0px)]"
          >
            {phone && dock.legend && depthDrawn && <DepthKeyEntry bands={bands} />}
          </MapKey>
        )}
        {spec.mode && (
          <MapModeBar
            mode={spec.mode.mode}
            step={spec.mode.step}
            exitLabel={spec.mode.exitLabel ?? 'Cancel'}
            onExit={() => activeMapHandlers().onExitMode?.()}
          >
            {spec.mode.line}
          </MapModeBar>
        )}
        {chosen.length > 0 && choice && spec.visible ? (
          <HazardChooser
            hazards={chosen}
            spread={choice.spread}
            at={choice.at}
            openId={spec.focus?.hazardId ?? null}
            now={now}
            // Not before its names are in: one by a bridge would say a side of the lake, and then change.
            place={onOpenLake && data.landmarks ? { landmarks: data.landmarks, frame } : undefined}
            onChoose={(id, press) => {
              // The list goes, so a second press would be on whatever it was over.
              if (press.detail === 0) forgetPress();
              else pressOpened(press, () => null);
              setChoice(null);
              openHazard(id);
            }}
            onClose={() => setChoice(null)}
          />
        ) : null}
        <div ref={dockRef}>
          <MapDockControls
            controls={dock}
            onZoomIn={() => byButton((map) => stepZoom(map, 1, middleOver(cover)))}
            onZoomOut={() => byButton((map) => stepZoom(map, -1, middleOver(cover)))}
            atMaxZoom={zoomBounds.atMax}
            atMinZoom={zoomBounds.atMin}
            onLocate={locate}
            locating={locating}
            onOpenImagery={handlers.onOpenImagery}
            camCount={data.camCount}
            {...(handlers.onOpenCams
              ? { onOpenCams: () => activeMapHandlers().onOpenCams?.() }
              : {})}
            depthShown={depthDrawn}
            depthBands={bands}
            trackKey={spec.trackKey}
            hazardWords={hazardWords}
            onReturnToRegion={() =>
              byButton((map) =>
                map.flyTo({ center: INITIAL_CENTER, zoom: INITIAL_ZOOM, duration: 900 }),
              )
            }
            lakeName={focusBody?.name ?? null}
            contourCredit={contourCreditLine}
          />
        </div>
      </MapOverlay>
    </>
  );
}
