/**
 * The skater map's GL sources and layers, re-skinned per the boards (rows 1–3).
 *
 * **Same ids as the old `MapView`.** The contour helpers in `@skating/core` name these layers —
 * `water-fill`, `sub-area-outline`, `hazard-fill`, … — so keeping them is what lets that code run
 * on this map unchanged. (The community tracks are `track-marks-<level>-<fill|ring>` since D488.)
 *
 * What moved off the GL canvas: lake labels, put-ins and hazard *marks* are DOM (`MapMarksLayer`,
 * `LakeLabelLayer`), because a fixed 45° leader with a mirrored lockup, and a 16 px mark with a
 * ground-colored halo in token colors, aren't things a symbol layer draws. The hazard *footprints*
 * stay here: the shape on screen is the shape the proximity math measures against.
 *
 * Kept as data (`skaterLayers`) so the style-spec validator can check every layer in a test: an
 * invalid layer doesn't throw, it just never draws.
 */

import {
  APPROACH_LAYER_ID,
  APPROACH_SOURCE_ID,
  approachLinePaint,
  trackMarkLayers,
  withAccessDim,
} from '@skating/core';
import type { LayerSpecification, SourceSpecification } from 'maplibre-gl';
import {
  CONTOUR_FADE_MS,
  CONTOUR_LAYER_ID,
  CONTOUR_MIN_ZOOM,
  CONTOUR_SOURCE_ID,
  CONTOUR_SOURCE_LAYER,
  contourFilter,
  contourSourceSpec,
} from '@/lib/contourMap';
import { BANDS_FADE_MS, BANDS_LAYER_ID, BANDS_SOURCE_LAYER, bandsFilter } from '@/lib/depthBands';
import {
  CONFIRMED_HAZARD_FILTER,
  hazardColorExpression,
  hazardFillOpacityExpression,
  PROVISIONAL_DASH_ARRAY,
  PROVISIONAL_HAZARD_FILTER,
} from '@/lib/hazardMap';
import { MAP_FONTS } from '@/lib/mapFonts';
import { LANDMARK_SOURCE_ID, OSM_ATTRIBUTION } from '@/lib/waterMap';
import {
  bandFillColor,
  contourColorByBand,
  contourWidthByBand,
  type DepthRamp,
  type MapPalette,
  shoreOpacityByZoom,
} from './mapPalette';
import type { MapOverlayName, SpecLayer } from './mapSpec';

export const EMPTY_FEATURES: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

/** Every GeoJSON source the map feeds, by what it holds. */
export const SOURCES = {
  water: 'water',
  subAreas: 'sub-areas',
  /** The way each of the open lake's cameras looks. */
  camViews: 'cam-views',
  /** The open bay's lake, less the bay. */
  bayScrim: 'bay-scrim',
  landmarks: LANDMARK_SOURCE_ID,
  approach: APPROACH_SOURCE_ID,
  hazards: 'hazards',
  bodyFeatures: 'body-features',
  tracks: 'tracks',
  track: 'overlay-track',
  draft: 'hazard-draft',
  samples: 'weather-samples',
} as const;

/** A view's overlays, by the source each one feeds. A report's photos and readings have none: they're marks (`MapMarksLayer`). */
export const OVERLAY_SOURCES: Record<Exclude<MapOverlayName, 'photos' | 'readings'>, string> = {
  track: SOURCES.track,
  draft: SOURCES.draft,
  samples: SOURCES.samples,
};

export const WATER_FILL_LAYER = 'water-fill';
export const WATER_HOVER_LAYER = 'water-hover';
export const WATER_SELECTED_LAYER = 'water-selected';
export const SUB_AREA_SCRIM_LAYER = 'sub-area-scrim';
export const SUB_AREA_SELECTED_LAYER = 'sub-area-selected';
export const HAZARD_FILL_LAYER = 'hazard-fill';
/** One report's own path. */
export const REPORT_TRACK_LAYER = 'overlay-track';
/** The way a camera looks: its fill, then its edge. */
export const CAM_VIEW_LAYERS = ['cam-view-fill', 'cam-view-outline'] as const;
export const WALK_LABEL_LAYER = 'approach-label';
export const SAMPLE_RING_LAYER = 'weather-sample-ring';
/**
 * The community tracks' layers, a fill and a ring per lattice, coarsest first (D488). One report's
 * own path is `overlay-track`, a line.
 */
export const TRACK_MARK_LAYERS: readonly string[] = trackMarkLayers('#000').map((l) => l.id);

/**
 * The GL layers behind each spec layer. Labels and favorites are DOM only, and the put-in marks are
 * DOM with the walk in from the car here. Hazards have no entry because nothing hides them.
 */
export const LAYER_GROUPS: Record<SpecLayer, readonly string[]> = {
  depth: [BANDS_LAYER_ID, CONTOUR_LAYER_ID],
  places: ['sub-area-outline', 'sub-area-label', 'landmark-label'],
  putIns: [APPROACH_LAYER_ID, WALK_LABEL_LAYER],
  tracks: TRACK_MARK_LAYERS,
  labels: [],
  favorites: [],
};

/** A filter that matches no feature: a highlight layer's resting state. */
export const MATCH_NONE: unknown[] = ['==', ['get', '_id'], ''];

/** Matches the one body (or, for a bay, the one sub-area) with this id. */
export function matchId(id: string | null | undefined, property = '_id'): unknown[] {
  return id ? ['==', ['get', property], id] : MATCH_NONE;
}

/**
 * The water's fill: the app's one color, gray when inactive, and the shallowest band's fill under
 * the focused lake while its depth is drawn — so the rings read as depth, not as lines on ice. With
 * band polygons on top it is the ground they lie on: any sliver between the pipeline's band edge and
 * this outline reads as the shallowest band, not as a seam of plain water.
 */
export function waterFillColor(palette: MapPalette, depthGroundBodyId: string | null): unknown[] {
  return [
    'case',
    ['==', ['get', 'inactive'], true],
    palette.inactive.fill,
    ['==', ['get', '_id'], depthGroundBodyId ?? ''],
    palette.depth.fills[0],
    palette.water.fill,
  ];
}

export function waterFillOpacity(
  /** The lake a satellite picture is painted over: its fill stands down so the picture shows (D81). */
  underImageryBodyId: string | null = null,
): unknown[] {
  return withAccessDim(['case', ['==', ['get', '_id'], underImageryBodyId ?? ''], 0, 1]);
}

/**
 * The sources the map is created with. The depth archive only when the deployment has one; it holds
 * the contour lines and the band polygons both, on two layers of one source.
 */
export function skaterSources(contourArchiveUrl: string): Record<string, SourceSpecification> {
  const geojson = (attribution?: string): SourceSpecification => ({
    type: 'geojson',
    data: EMPTY_FEATURES,
    ...(attribution ? { attribution } : {}),
  });
  return {
    [SOURCES.water]: geojson(OSM_ATTRIBUTION),
    ...(contourArchiveUrl ? { [CONTOUR_SOURCE_ID]: contourSourceSpec(contourArchiveUrl) } : {}),
    [SOURCES.bayScrim]: geojson(),
    [SOURCES.subAreas]: geojson(),
    [SOURCES.camViews]: geojson(),
    [SOURCES.landmarks]: geojson(),
    [SOURCES.approach]: geojson(),
    [SOURCES.tracks]: geojson(),
    [SOURCES.bodyFeatures]: geojson(),
    [SOURCES.hazards]: geojson(),
    [SOURCES.track]: geojson(),
    [SOURCES.draft]: geojson(),
    [SOURCES.samples]: geojson(),
  };
}

/**
 * **The contour lines' layer** (A06b): each line in its band's line, an index line a touch heavier,
 * transparent until the open lake's lines are readable (the map fades them in to `CONTOUR_OPACITY`).
 * The skater map's is hidden and filtered to no lake until one opens; the console's Bathy layer
 * (`bathyContours`) is the same layer added for one lake, shown, from the archive's own floor.
 */
export function contourLinesLayer(
  ramp: DepthRamp,
  {
    filter = contourFilter(null),
    minzoom = CONTOUR_MIN_ZOOM,
    visible = false,
  }: { filter?: unknown[]; minzoom?: number; visible?: boolean } = {},
): LayerSpecification {
  return {
    id: CONTOUR_LAYER_ID,
    type: 'line',
    source: CONTOUR_SOURCE_ID,
    'source-layer': CONTOUR_SOURCE_LAYER,
    minzoom,
    filter: filter as never,
    layout: { 'line-join': 'round', 'line-cap': 'round', visibility: visible ? 'visible' : 'none' },
    paint: {
      'line-color': contourColorByBand(ramp) as never,
      'line-width': contourWidthByBand() as never,
      'line-opacity': 0,
      'line-opacity-transition': { duration: CONTOUR_FADE_MS, delay: 0 },
    },
  };
}

/**
 * **The names on a lake**, as every map of one writes them: the region map here, and the maps a report
 * and a hazard are placed on (`InstrumentMapCanvas`), where the same names are what tell one bay from
 * the next. Landmarks under the bay names, so a bay wins a crowded spot (D202).
 */
export function placeNameLayers(
  palette: MapPalette,
  {
    landmarks,
    bays,
  }: { landmarks: { id: string; source: string }; bays: { id: string; source: string } },
): LayerSpecification[] {
  return [
    {
      id: landmarks.id,
      type: 'symbol',
      source: landmarks.source,
      filter: ['<=', ['get', 'minZoom'], ['zoom']],
      layout: {
        'text-field': ['get', 'name'],
        'text-size': 11,
        'text-font': [MAP_FONTS.regular],
        'text-max-width': 8,
        'symbol-sort-key': ['get', 'sortKey'],
        'text-allow-overlap': false,
        'text-optional': true,
      },
      paint: {
        'text-color': palette.places.landmark,
        'text-halo-color': palette.places.halo,
        'text-halo-width': 1.4,
      },
    },
    // Bay names in caps, spaced and turned along their bay (mock `mascomaOverlay`'s bay names).
    {
      id: bays.id,
      type: 'symbol',
      source: bays.source,
      filter: ['==', ['get', 'label'], true],
      layout: {
        'text-field': ['get', 'name'],
        'text-size': 11,
        'text-font': [MAP_FONTS.medium],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.27,
        // Saira's capitals run about 3% wider than Noto's, which these were spaced for, so at the
        // default 10 ems a name Noto set on one line (MALLETTS BAY) wrapped. Half an em more keeps
        // every name on the line it had.
        'text-max-width': 10.5,
        'text-rotate': ['coalesce', ['get', 'angle'], 0],
        'text-rotation-alignment': 'viewport',
        'text-allow-overlap': false,
        'text-optional': true,
        // The bay whose page this is keeps its name where two won't fit.
        'symbol-sort-key': ['case', ['==', ['get', 'chosen'], true], 0, 1],
      },
      paint: {
        'text-color': [
          'case',
          ['==', ['get', 'chosen'], true],
          palette.selected,
          palette.places.label,
        ],
        'text-halo-color': palette.places.halo,
        'text-halo-width': 1.5,
      },
    },
  ];
}

/**
 * **Hazard footprints**, as every map of a lake draws them: approximate by design, dashed while
 * provisional (D54), fading with age but floored, since a stale hazard never reads as an all-clear (D3).
 */
export function hazardLayers(
  palette: MapPalette,
  source: string,
  prefix = '',
): LayerSpecification[] {
  const hazardColor = hazardColorExpression(palette.hazard) as never;
  return [
    {
      id: `${prefix}${HAZARD_FILL_LAYER}`,
      type: 'fill',
      source,
      paint: {
        'fill-color': hazardColor,
        'fill-opacity': hazardFillOpacityExpression() as never,
      },
    },
    {
      id: `${prefix}hazard-outline-provisional`,
      type: 'line',
      source,
      filter: PROVISIONAL_HAZARD_FILTER as never,
      paint: {
        'line-color': hazardColor,
        'line-width': 1.4,
        'line-dasharray': [...PROVISIONAL_DASH_ARRAY],
      },
    },
    {
      id: `${prefix}hazard-outline-confirmed`,
      type: 'line',
      source,
      filter: CONFIRMED_HAZARD_FILTER as never,
      paint: { 'line-color': hazardColor, 'line-width': 1.4 },
    },
  ];
}

/**
 * The layers, bottom to top. The order is the safety argument as much as the look: depth is
 * decoration under everything (D82) — the band fills on the water, the contour lines on the bands —
 * then the community tracks' marks, the lake's names, the walk, one report's own track, and the
 * hazard footprints over all of them, with the hazard being drawn last.
 */
export function skaterLayers(palette: MapPalette, withContours: boolean): LayerSpecification[] {
  const hazardColor = hazardColorExpression(palette.hazard) as never;
  const layers: LayerSpecification[] = [
    {
      id: WATER_FILL_LAYER,
      type: 'fill',
      source: SOURCES.water,
      paint: {
        'fill-color': waterFillColor(palette, null) as never,
        'fill-opacity': waterFillOpacity() as never,
      },
    },
  ];
  // The band fills (B03 §2): on the water, under the contour lines (which are real data, and whose
  // index lines are the ones a reader counts), and under the imagery wash. The same archive as the
  // lines, on its own source-layer; an archive without that layer just draws no fill. Hidden and
  // filtered to no lake until a lake opens; the canvas fades them in once the open lake's polygons
  // are readable. Bands exist from z9, but they floor at the contours' z11 so the two arrive together.
  if (withContours) {
    layers.push({
      id: BANDS_LAYER_ID,
      type: 'fill',
      source: CONTOUR_SOURCE_ID,
      'source-layer': BANDS_SOURCE_LAYER,
      minzoom: CONTOUR_MIN_ZOOM,
      filter: bandsFilter(null) as never,
      // Deeper over shallower, whether the pipeline cut annuli or stacked whole shapes.
      layout: { visibility: 'none', 'fill-sort-key': ['to-number', ['get', 'bandIndex'], 0] },
      paint: {
        'fill-color': bandFillColor(palette.depth) as never,
        'fill-opacity': 0,
        'fill-opacity-transition': { duration: BANDS_FADE_MS, delay: 0 },
      },
    });
  }
  if (withContours) {
    layers.push(contourLinesLayer(palette.depth));
  }
  // The community tracks as hexagons on a lattice fixed to the ground (D488): where posted skates
  // went in the last ten days, sized by how many and how lately, wholly on the water, over the depth
  // and under its shore line, the names, the walk and every hazard. A fill and a ring per lattice,
  // each in its own zoom range (`trackMarks`, `trackMarkLayers`).
  for (const spec of trackMarkLayers(palette.track)) {
    layers.push({ ...spec, source: SOURCES.tracks } as never);
  }
  layers.push(
    // The shore: ice at rest, a gray hairline on an inactive body, soft at region zooms.
    {
      id: 'water-outline',
      type: 'line',
      source: SOURCES.water,
      paint: {
        'line-color': [
          'case',
          ['==', ['get', 'inactive'], true],
          palette.inactive.shore,
          palette.water.shore,
        ] as never,
        'line-opacity': shoreOpacityByZoom(withAccessDim) as never,
        'line-width': 1,
      },
    },
    {
      id: WATER_HOVER_LAYER,
      type: 'line',
      source: SOURCES.water,
      filter: MATCH_NONE as never,
      paint: { 'line-color': palette.hovered, 'line-width': 1.4 },
    },
    {
      id: WATER_SELECTED_LAYER,
      type: 'line',
      source: SOURCES.water,
      filter: MATCH_NONE as never,
      paint: { 'line-color': palette.selected, 'line-width': 1.6 },
    },
    // A framed bay (board 1.10): the rest of its lake recedes under the scrim, the bay's own edge is
    // drawn solid.
    {
      id: SUB_AREA_SCRIM_LAYER,
      type: 'fill',
      source: SOURCES.bayScrim,
      paint: { 'fill-color': palette.scrim, 'fill-opacity': 0.75 },
    },
    {
      id: 'sub-area-outline',
      type: 'line',
      source: SOURCES.subAreas,
      filter: ['!=', ['get', 'label'], true],
      paint: {
        'line-color': palette.places.outline,
        'line-width': 1,
        'line-opacity': 0.7,
        'line-dasharray': [4, 3],
      },
    },
    {
      id: SUB_AREA_SELECTED_LAYER,
      type: 'line',
      source: SOURCES.subAreas,
      filter: MATCH_NONE as never,
      paint: { 'line-color': palette.selected, 'line-width': 2 },
    },
    // The way each camera looks, under every name and every hazard: it says where a camera points,
    // never that anything in it is clear.
    {
      id: CAM_VIEW_LAYERS[0],
      type: 'fill',
      source: SOURCES.camViews,
      paint: {
        'fill-color': palette.selected,
        'fill-opacity': ['case', ['==', ['get', 'open'], true], 0.34, 0.13] as never,
        'fill-antialias': false,
      },
    },
    {
      id: CAM_VIEW_LAYERS[1],
      type: 'line',
      source: SOURCES.camViews,
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': palette.selected,
        'line-opacity': ['case', ['==', ['get', 'open'], true], 0.95, 0.45] as never,
        'line-width': ['case', ['==', ['get', 'open'], true], 1.4, 1] as never,
      },
    },
    ...placeNameLayers(palette, {
      landmarks: { id: 'landmark-label', source: SOURCES.landmarks },
      bays: { id: 'sub-area-label', source: SOURCES.subAreas },
    }),
    {
      id: APPROACH_LAYER_ID,
      type: 'line',
      source: SOURCES.approach,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: approachLinePaint(palette.hazard.healing) as never,
    },
    // The walk's length beside it, "0.3 mi on foot" (board 1.5), in the line's own color.
    {
      id: WALK_LABEL_LAYER,
      type: 'symbol',
      source: SOURCES.approach,
      filter: ['has', 'walkLabel'],
      layout: {
        'symbol-placement': 'line-center',
        'text-field': ['get', 'walkLabel'],
        'text-size': 12,
        'text-font': [MAP_FONTS.medium],
        'text-offset': [0, -1],
        'text-optional': true,
      },
      paint: {
        'text-color': palette.hazard.healing,
        'text-halo-color': palette.places.halo,
        'text-halo-width': 2,
      },
    },
    {
      id: REPORT_TRACK_LAYER,
      type: 'line',
      source: SOURCES.track,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': palette.track, 'line-width': 3 },
    },
    {
      id: 'body-feature-fill',
      type: 'fill',
      source: SOURCES.bodyFeatures,
      paint: { 'fill-color': palette.hazard.feature, 'fill-opacity': 0.22 },
    },
    {
      id: 'body-feature-outline',
      type: 'line',
      source: SOURCES.bodyFeatures,
      paint: {
        'line-color': palette.hazard.feature,
        'line-width': 1.4,
        'line-dasharray': [4, 2],
      },
    },
    ...hazardLayers(palette, SOURCES.hazards),
    // The Weather tab's sample points (board 1.7): a ring on a ground halo, the one being read lit
    // with a center dot, each named in the bay-name register.
    {
      id: 'weather-sample-halo',
      type: 'circle',
      source: SOURCES.samples,
      paint: { 'circle-radius': 7, 'circle-color': palette.ground },
    },
    {
      id: SAMPLE_RING_LAYER,
      type: 'circle',
      source: SOURCES.samples,
      paint: {
        'circle-radius': 5,
        'circle-opacity': 0,
        'circle-stroke-width': 1.5,
        'circle-stroke-color': [
          'case',
          ['==', ['get', 'lit'], true],
          palette.selected,
          palette.places.label,
        ] as never,
      },
    },
    {
      id: 'weather-sample-dot',
      type: 'circle',
      source: SOURCES.samples,
      filter: ['==', ['get', 'lit'], true],
      paint: { 'circle-radius': 2, 'circle-color': palette.selected },
    },
    {
      id: 'weather-sample-label',
      type: 'symbol',
      source: SOURCES.samples,
      layout: {
        'text-field': ['upcase', ['get', 'name']],
        'text-size': 10,
        'text-font': [MAP_FONTS.medium],
        'text-letter-spacing': 0.2,
        'text-anchor': 'left',
        'text-offset': [1.2, 0],
        'text-optional': true,
      },
      paint: {
        'text-color': palette.places.label,
        'text-halo-color': palette.places.halo,
        'text-halo-width': 1.5,
      },
    },
    {
      id: 'hazard-draft-fill',
      type: 'fill',
      source: SOURCES.draft,
      paint: { 'fill-color': hazardColor, 'fill-opacity': 0.3 },
    },
    {
      id: 'hazard-draft-outline',
      type: 'line',
      source: SOURCES.draft,
      paint: { 'line-color': hazardColor, 'line-width': 2 },
    },
    {
      id: 'hazard-draft-vertices',
      type: 'circle',
      source: SOURCES.draft,
      filter: ['==', ['get', 'role'], 'vertex'],
      paint: {
        'circle-radius': 5,
        'circle-color': hazardColor,
        'circle-stroke-color': palette.ground,
        'circle-stroke-width': 2,
      },
    },
  );
  return layers;
}

/** What `addSkaterLayers` needs of a map: enough to fake in a test. */
export interface LayerHost {
  addSource(id: string, spec: SourceSpecification): unknown;
  addLayer(spec: LayerSpecification): unknown;
}

/** Adds every source and layer, in order. Called once per map instance, inside `load`. */
export function addSkaterLayers(map: LayerHost, palette: MapPalette, contourArchiveUrl: string) {
  for (const [id, spec] of Object.entries(skaterSources(contourArchiveUrl))) {
    map.addSource(id, spec);
  }
  for (const layer of skaterLayers(palette, contourArchiveUrl !== '')) map.addLayer(layer);
}
