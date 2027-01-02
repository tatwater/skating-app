import type * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useFreezeUpFrame } from '@/components/useFreezeUpFrame';
import { contourAttribution } from '@/lib/contourMap';
import { env } from '@/lib/env';
import { MAP_CONTAINER_CLASS, useMapCanvas } from '@/lib/mapCanvas';
import type { BBoxLike, MapSurface, Padding } from '@/lib/mapSurface';
import { DEMO_PMTILES_URL, MAP_FLAVORS } from '@/lib/waterMap';
import { useBathyContours } from './bathyContours';
import { boundsKeyOf, fenceOf, frameInRealBox, MAX_ZOOM } from './bodyMapFraming';
import { adminToken, type BodyMapMode, bodyMapPalette } from './bodyMapPalette';
import type { DrawnScene } from './bodyScene';
import { type AerialLoadView, useSummerAerial } from './consoleAerial';
import {
  DOT_SOURCE,
  glLayerIds,
  glLayers,
  LINE_SOURCE,
  OUTLINE_SOURCE,
  rasterAnchor,
} from './glLayers';
import { mapInkMode } from './mapInks';
import { summerAerialAvailable } from './summerAerial';

/**
 * The console map's own MapLibre instance (B03's recorded call: the skater map and the console map
 * are **two instances**, never one portaled between surfaces). Built on the shared shell
 * (`useMapCanvas`), so the basemap, the theme re-create and the teardown are the skater map's code.
 *
 * What bit the skater map, held here by construction:
 * - **The container is sized, never positioned** (`MAP_CONTAINER_CLASS`): MapLibre's stylesheet
 *   forces it `relative`, and an `absolute inset-0` box measures zero tall.
 * - **Every style write gates on `liveMap()`**, never on a state flag: a theme switch re-creates the
 *   map in the same commit that changes the palette, and a write to a map whose style hasn't loaded
 *   throws (B03 §8.5). `liveMap` is each effect's whole dependency, so a new map gets everything
 *   re-applied once it can take it.
 * - **No `idle` wait after a late source**: the sources are added inside `load`, and data is set on
 *   them directly; nothing here waits for `idle`.
 * - **The camera is held to the body**: it opens framed on the body inside the chrome's room, may
 *   zoom out one step past that and in to the street, and pans only within the body's reach. A
 *   theme switch keeps the operator's own view; only a new body frames it again.
 * - **Framed only in a real box** (`frameInRealBox`): on a narrow page the map's pane can be hidden
 *   while it loads or is re-created, its container zero. The fit then waits — owed — and is paid on
 *   the first resize into a real box (MapLibre's own observer fires it as the pane is shown), once
 *   per body; the floor follows every real size. Run on load and on the live map's `resize`.
 */

/**
 * The room the chrome takes from the map when it frames the body: the rack, the dock, the key. The
 * left clears the rack as every console map draws it (`RACK_WIDTHS.wide`, 10.5rem: it always holds
 * *Winter satellite*): its 20 px inset, its 168 px, and 12 px clear, as the 9rem rack had.
 */
export const FIT_PADDING: Padding = { top: 30, right: 70, bottom: 90, left: 200 };

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/** A camera the operator left, for the body it was left on (`boundsKeyOf`). */
interface SettledView {
  key: string;
  center: [number, number];
  zoom: number;
}

const viewOf = (map: maplibregl.Map, bbox: BBoxLike): SettledView => {
  const c = map.getCenter();
  return { key: boundsKeyOf(bbox), center: [c.lng, c.lat], zoom: map.getZoom() };
};

/** Whether the map's container has a box: a hidden pane measures zero. */
const inRealBox = (map: maplibregl.Map): boolean => {
  const box = map.getContainer();
  return box.clientWidth > 0 && box.clientHeight > 0;
};

export interface BodyMapCanvas {
  /** The element MapLibre draws into: put it first in the pane. */
  ground: ReactNode;
  /** The camera and projections for the chrome; `null` until the map has loaded. */
  surface: MapSurface | null;
  zoomIn: () => void;
  zoomOut: () => void;
  atMinZoom: boolean;
  atMaxZoom: boolean;
  /**
   * The deployment has a summer aerial archive (`VITE_NAIP_PMTILES_URL` set): the rack shows its row
   * only then, and without it `aerial` is ignored — no layer, no ground, no credit.
   */
  aerialAvailable: boolean;
  /** The summer aerial is on and drawn: what the map's chrome takes the dark map's inks for. */
  aerialOn: boolean;
  /**
   * The summer aerial's dates under the view while it is on ("NAIP Jun 2023", or a range); `null`
   * while off, while the dates aren't in, or where none apply (*Zoom in*, *None in view*).
   */
  aerialCredit: string | null;
  /** Where the summer aerial stands while it is on (loading, in, not all of it came); `null` off. */
  aerialLoad: AerialLoadView | null;
  /** The live map, or `null` while it is down: what a tool attaches to (`useMapToolEngine`). */
  liveMap: () => maplibregl.Map | null;
  /**
   * The mode the map draws its own inks in (`mapInkMode`): the page's, or the dark map's while the
   * summer aerial is on — what a tool's drafting lines take too.
   */
  inks: BodyMapMode;
}

export function useBodyMapCanvas({
  bbox,
  mode,
  drawn,
  padding = FIT_PADDING,
  reach: reachBox = null,
  stretch = null,
  aerial: aerialSwitch = false,
  maxZoom = MAX_ZOOM,
  zoomAbout = null,
}: {
  bbox: BBoxLike;
  /** The page's mode; the map's own inks follow it unless the summer aerial is on (`mapInks`). */
  mode: BodyMapMode;
  drawn: DrawnScene;
  /** The room the chrome takes when the camera frames `bbox`: the console's rack, dock and key. */
  padding?: Padding;
  /**
   * Where the operator may pan, if wider than `bbox` (an Inbox embed framed tight on two points on
   * a big body): fenced to this box's reach, and free to zoom out far enough to see it whole.
   * Without one, the fence is the frame's.
   */
  reach?: BBoxLike | null;
  /**
   * A wider reach that comes while the map is up (a tool's point past the fence). Unlike `reach` it
   * never re-creates the map: the fence and the floor move on the live one, the camera staying put.
   */
  stretch?: BBoxLike | null;
  /**
   * The summer aerial (`consoleAerial`) under the console's lines, while on — where the deployment
   * has an archive; with none it is never drawn, whatever the switch says.
   */
  aerial?: boolean;
  /** The camera's ceiling: the console's {@link MAX_ZOOM} unless a caller goes closer. */
  maxZoom?: number;
  /**
   * What the zoom buttons close in on, as `[lng, lat]`: it keeps its place on screen. Without one, or
   * with it out of view, they zoom on the middle.
   */
  zoomAbout?: readonly [number, number] | null;
}): BodyMapCanvas {
  // The basemap follows the page (a change of it re-creates the map); everything the console draws on
  // it follows the ink mode — over the summer aerial, the dark map's in either theme — and is
  // repainted in place, as is the ground the photograph lies on (`useAerialGround`).
  const aerialAvailable = summerAerialAvailable();
  const aerial = aerialSwitch && aerialAvailable;
  const inks = mapInkMode(mode, aerial);
  const flavor = mode === 'light' ? MAP_FLAVORS.light : MAP_FLAVORS.dark;
  const palette = useMemo(() => bodyMapPalette(inks), [inks]);
  const paletteRef = useRef(palette);
  paletteRef.current = palette;
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;

  const center: [number, number] = [
    (bbox.minLng + bbox.maxLng) / 2,
    (bbox.minLat + bbox.maxLat) / 2,
  ];
  // The bounds the camera was last framed on. A theme switch re-creates the map with the operator's
  // own pan and zoom (`useMapCanvas` restores it, clamped; `frame` below puts it back whole); only
  // new bounds frame it again.
  const framedRef = useRef<string | null>(null);
  // The body framing reads, from a resize long after the render that set it.
  const bboxRef = useRef(bbox);
  bboxRef.current = bbox;
  const paddingRef = useRef(padding);
  paddingRef.current = padding;
  const reachRef = useRef(stretch ?? reachBox);
  reachRef.current = stretch ?? reachBox;
  const maxZoomRef = useRef(maxZoom);
  maxZoomRef.current = maxZoom;
  // The operator's camera as the live map last settled it in a real box, and the one a re-created
  // map is owed. A theme switch re-creates the map under the shell's `maxBounds`, the body's own
  // fence, and MapLibre clamps the view it restores into that fence before `load` — at the
  // console's narrowest (316 × 830) two steps in, the body off the right edge — while the framing
  // widens the fence only on load or when the pane is shown. Once it has, the view is put back.
  const settledRef = useRef<SettledView | null>(null);
  const owedViewRef = useRef<SettledView | null>(null);
  const frame = (map: maplibregl.Map) => {
    const did = frameInRealBox(
      map,
      bboxRef.current,
      paddingRef.current,
      framedRef,
      reachRef.current,
      maxZoomRef.current,
    );
    if (did === 'owed') return;
    const owed = owedViewRef.current;
    owedViewRef.current = null;
    if (did === 'floor' && owed?.key === boundsKeyOf(bboxRef.current)) {
      map.jumpTo({ center: owed.center, zoom: owed.zoom });
    }
    // The camera as the framing left it is the operator's until they move it: a theme switch before
    // any pan or zoom is owed the framed view (no `moveend` reaches `settle` from a load's framing).
    settledRef.current = viewOf(map, bboxRef.current);
  };
  const frameRef = useRef(frame);
  frameRef.current = frame;
  // The Bathy layer's credit (`bathyContours`), in the map's own credits while its lines are drawn.
  const [contourCredit, setContourCredit] = useState<string | null>(null);
  const { containerRef, liveMap } = useMapCanvas({
    pmtilesUrl: env.pmtilesUrl || DEMO_PMTILES_URL,
    worldPmtilesUrl: env.worldPmtilesUrl,
    flavor,
    maxBounds: fenceOf(reachBox ?? bbox),
    initialCenter: center,
    initialZoom: 11,
    navigationControl: false,
    extraAttribution: contourAttribution(contourCredit),
    onLoad: (map) => {
      map.addSource(OUTLINE_SOURCE, { type: 'geojson', data: drawnRef.current.outlines });
      map.addSource(LINE_SOURCE, { type: 'geojson', data: drawnRef.current.lines });
      map.addSource(DOT_SOURCE, { type: 'geojson', data: drawnRef.current.dots });
      for (const layer of glLayers(paletteRef.current)) map.addLayer(layer);
      // Framed inside the chrome's room, then held there: one step and a half out, no further —
      // if its box is real; a hidden pane's fit waits for the resize below. A re-created map is
      // owed the view the last one settled.
      owedViewRef.current = settledRef.current;
      frameRef.current(map);
    },
  });

  // A fit owed by a load in a zero box is paid on the first resize into a real one, and the floor
  // follows each real size. On the live map only; asked once at once, in case the box became real
  // between the load and this effect.
  useEffect(() => {
    const map = liveMap();
    if (!map) return;
    const reframe = () => frameRef.current(map);
    // MapLibre measures a hidden pane as 400 × 300, clamps the camera to the fence at that size and
    // fires `moveend`: only a view settled in a real box is the operator's.
    const settle = () => {
      if (inRealBox(map)) settledRef.current = viewOf(map, bboxRef.current);
    };
    // A move on a hidden map before its owed view is paid (a tool's focus, asked from the tab pane)
    // is newer than the view owed, which is dropped. The pane's own resize as it is shown starts
    // its move in a real box.
    const moved = () => {
      if (!inRealBox(map)) owedViewRef.current = null;
    };
    reframe();
    map.on('resize', reframe);
    map.on('movestart', moved);
    map.on('moveend', settle);
    return () => {
      map.off('resize', reframe);
      map.off('movestart', moved);
      map.off('moveend', settle);
    };
  }, [liveMap]);

  // The fence stretched under the live map, before a tool's effects fly the camera into it.
  useEffect(() => {
    const map = liveMap();
    if (map && stretch !== null) frameRef.current(map);
  }, [stretch, liveMap]);

  // The scene's data, on the live map only.
  useEffect(() => {
    const map = liveMap();
    if (!map) return;
    (map.getSource(OUTLINE_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData(
      drawn.outlines ?? EMPTY,
    );
    (map.getSource(LINE_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData(
      drawn.lines ?? EMPTY,
    );
    (map.getSource(DOT_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData(
      drawn.dots ?? EMPTY,
    );
  }, [drawn, liveMap]);

  // The paint, on the live map only — a mode change re-creates the map, and this re-applies.
  useEffect(() => {
    const map = liveMap();
    if (!map) return;
    for (const layer of glLayers(palette)) {
      if (!map.getLayer(layer.id) || !('paint' in layer) || !layer.paint) continue;
      for (const [prop, value] of Object.entries(layer.paint)) {
        // Object.entries widens the keys of the typed paint spec to string.
        map.setPaintProperty(layer.id, prop as Parameters<typeof map.setPaintProperty>[1], value);
      }
    }
  }, [palette, liveMap]);

  // The Bathy layer, while the scene hands one: only the Body console's frame does (`withBathy`).
  useBathyContours({ liveMap, contours: drawn.contours, bbox, inks, onCredit: setContourCredit });

  useRaster(liveMap, drawn.raster);
  useAerialGround(liveMap, aerial);
  const summer = useSummerAerial({ liveMap, on: aerial });

  const surface = useLiveSurface(liveMap);

  const zoomAboutRef = useRef(zoomAbout);
  zoomAboutRef.current = zoomAbout;
  const zoomBy = useCallback(
    (step: 1 | -1) => {
      const map = liveMap();
      if (!map) return;
      const [lng, lat] = zoomAboutRef.current ?? [];
      if (lng === undefined || lat === undefined || !map.getBounds().contains([lng, lat])) {
        if (step === 1) map.zoomIn();
        else map.zoomOut();
        return;
      }
      const zoom = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), map.getZoom() + step));
      map.easeTo({ zoom, around: { lng, lat } });
    },
    [liveMap],
  );
  const zoomIn = useCallback(() => zoomBy(1), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(-1), [zoomBy]);
  const map = liveMap();
  const zoom = surface?.zoom ?? 0;
  return {
    ground: <div ref={containerRef} data-slot="body-map-canvas" className={MAP_CONTAINER_CLASS} />,
    surface,
    zoomIn,
    zoomOut,
    atMinZoom: map !== null && zoom <= map.getMinZoom() + 1e-6,
    atMaxZoom: map !== null && zoom >= map.getMaxZoom() - 1e-6,
    aerialAvailable,
    aerialOn: aerial,
    aerialCredit: summer?.credit ?? null,
    aerialLoad: summer === null ? null : aerialLoadOf(summer),
    liveMap,
    inks,
  };
}

/** The credit's state, without its dates: what `BodyMapPane` hands the credit as `state`. */
function aerialLoadOf({ load, onRetry, pending }: AerialLoadView): AerialLoadView {
  return {
    load,
    ...(onRetry !== undefined && { onRetry }),
    ...(pending !== undefined && { pending }),
  };
}

/**
 * The imagery pass (Imagery's lit pass) on the live map: the skater app's own reveal
 * (`useFreezeUpFrame` — two-lane leapfrog, no blank between dates, gated on its source's own
 * tiles), placed by the console's layer order (`MAP_BANDS`): over the body's fill, under the hazard
 * fields and every line — the photograph inside the shore, the shore drawn over it. The ref
 * it reads is the live map or nothing, re-read every render, so a re-created map is never written
 * to before it can take a write; while the map is down the hook forgets its lanes.
 */
function useRaster(liveMap: () => maplibregl.Map | null, raster: DrawnScene['raster']): void {
  const live = liveMap();
  const ref = useRef<maplibregl.Map | null>(live);
  ref.current = live;
  useFreezeUpFrame({
    mapRef: ref,
    loaded: live !== null,
    frame: raster === null ? null : { key: raster.key },
    season: raster?.season ?? null,
    anchor: consoleRasterAnchor,
  });
}

/** The summer aerial's ground: the dark map's earth, laid under the console's own layers. */
export const AERIAL_GROUND_LAYER = 'body-console-aerial-ground';

/**
 * **The ground under the summer aerial**, while it is on: the dark map's earth over the whole
 * basemap, under the console's fills (and so under the photograph, the fields and every line). The
 * inks over the photograph are light in either theme (`mapInks`), so wherever a cell is still
 * loading or didn't come they land on this dark ground, never on the light theme's basemap — and
 * the toggle repaints in place, without re-creating the map. The basemap's own roads and labels
 * already lie under the photograph; this covers them where it hasn't arrived.
 */
function useAerialGround(liveMap: () => maplibregl.Map | null, on: boolean): void {
  useEffect(() => {
    const map = liveMap();
    if (!map || !on) return;
    const ours = new Set(glLayerIds());
    const under = map.getLayersOrder().find((id) => ours.has(id));
    // Never without the console's layers to go under: on top of the style it would cover them all.
    if (under !== undefined && !map.getLayer(AERIAL_GROUND_LAYER)) {
      map.addLayer(
        {
          id: AERIAL_GROUND_LAYER,
          type: 'background',
          paint: { 'background-color': adminToken('dark', 'map-earth') },
        },
        under,
      );
    }
    return () => {
      // A map taken down with its style (a theme switch) has nothing to remove: write only to the
      // live one.
      if (liveMap() === map && map.getLayer(AERIAL_GROUND_LAYER))
        map.removeLayer(AERIAL_GROUND_LAYER);
    };
  }, [liveMap, on]);
}

/**
 * The live map as a {@link MapSurface}, re-read on every camera move and resize (at most once a
 * frame). Readiness comes from `liveMap`, so a re-created map is never read before it loads.
 */
function useLiveSurface(liveMap: () => maplibregl.Map | null): MapSurface | null {
  const [surface, setSurface] = useState<MapSurface | null>(null);
  useEffect(() => {
    const map = liveMap();
    if (!map) {
      setSurface(null);
      return;
    }
    let frame = 0;
    const read = () => {
      frame = 0;
      const canvas = map.getContainer();
      const c = map.getCenter();
      setSurface({
        width: canvas.clientWidth,
        height: canvas.clientHeight,
        zoom: map.getZoom(),
        center: { lng: c.lng, lat: c.lat },
        project: ([lng, lat]) => {
          const p = map.project([lng, lat]);
          return { x: p.x, y: p.y };
        },
        unproject: ({ x, y }) => {
          const ll = map.unproject([x, y]);
          return { lng: ll.lng, lat: ll.lat };
        },
      });
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(read);
    };
    read();
    map.on('move', schedule);
    map.on('resize', schedule);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      map.off('move', schedule);
      map.off('resize', schedule);
    };
  }, [liveMap]);
  return surface;
}

/**
 * Where a pass goes on the console's map: the layer contract's raster band. Read from the layers'
 * ids alone (`getLayersOrder`), never `getStyle()`, which serializes every layer and source on each
 * placement — and a scrub places a pass at every notch.
 */
function consoleRasterAnchor(map: maplibregl.Map): string | undefined {
  return rasterAnchor(map.getLayersOrder());
}
