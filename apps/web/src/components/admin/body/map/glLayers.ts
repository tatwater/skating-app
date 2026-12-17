import type { LayerSpecification } from 'maplibre-gl';
import { CONTOUR_LAYER_ID } from '@/lib/contourMap';
import { type BodyMapPalette, FIELD_DOT_RADIUS, OUTLINE_STYLES } from './bodyMapPalette';
import { LINE_ORDER, OUTLINE_ORDER } from './bodyScene';

/**
 * The console map's own MapLibre layers, from the palette — pure, so the order and the paint are
 * tested without a canvas. Two GeoJSON sources (the scene's outlines and its lines, `drawScene`'s
 * collections) and one layer per style, because a dash can't follow a feature's property:
 *
 * the order is {@link MAP_BANDS}'s. A dot's opacity is its own (`hazardField.ts`: dimmed by
 * freshness, never zero).
 */

export const OUTLINE_SOURCE = 'body-console-outlines';
export const LINE_SOURCE = 'body-console-lines';
export const DOT_SOURCE = 'body-console-dots';

/**
 * **The console map's layer order, bottom to top — the one contract** between the frame (which adds
 * the layers) and every tab's scene (which only says what to draw). Each band's layers are added in
 * this order and nowhere else, so no call picks its own "before" id:
 *
 * 1. `basemap` — the style's own layers (water, roads, its labels): under everything of the console's.
 * 2. `fills` — every style with a fill: the body's water and the footprints (the opaque raise the
 *    shoreline sits on), then a hazard's area over the water.
 * 3. `raster` — an imagery pass (Imagery's lit pass, by the skater app's reveal), **above the body's
 *    fill and under every line**, as the Imagery board draws it: the photograph inside the shore,
 *    the shore drawn over it. Anchored before the first layer of the next band (`rasterAnchor`).
 * 4. `contours` — the Bathy layer's contour lines (`bathyContours`), added only while it is on:
 *    over the fills and any picture, under the hazard fields (contours are decoration, D82) and
 *    every line the console draws.
 * 5. `fields` — the hazards' dot fields, over a pass and the fills.
 * 6. `outlines` — outline lines in `OUTLINE_ORDER` (bays, the dimmed neighbors, footprints, the
 *    shore last).
 * 7. `lines` — lines in `LINE_ORDER` (town lines, dividers, mouths, approaches).
 * 8. `lit` — the lit item's fill and lines, over every other line.
 * 9. `marks` — not GL layers: the points, labels, dimensions and measures are drawn in the DOM over
 *    the canvas, so over every band.
 */
export const MAP_BANDS = [
  'basemap',
  'fills',
  'raster',
  'contours',
  'fields',
  'outlines',
  'lines',
  'lit',
  'marks',
] as const;
export type MapBand = (typeof MAP_BANDS)[number];

/** Every layer id this module adds, in order — what a re-paint walks. */
export function glLayerIds(): string[] {
  return glLayers(null).map((l) => l.id);
}

const styleIs = (style: string) => ['==', ['get', 'style'], style];

/** The GL layers of one band, painted from `palette` (or unpainted, for their ids alone). */
function bandLayers(band: MapBand, palette: BodyMapPalette | null): LayerSpecification[] {
  switch (band) {
    case 'fills':
      // Every style with a fill: the water, the footprints, a hazard's area (over the water).
      return OUTLINE_ORDER.filter((style) => OUTLINE_STYLES[style].fill !== null).map(
        (style): LayerSpecification => {
          const p = palette?.outline[style];
          return {
            id: `body-console-fill-${style}`,
            type: 'fill',
            source: OUTLINE_SOURCE,
            filter: styleIs(style) as never,
            paint: p?.fill != null ? { 'fill-color': p.fill } : {},
          };
        },
      );
    case 'fields':
      return [
        {
          id: 'body-console-field-dots',
          type: 'circle',
          source: DOT_SOURCE,
          paint: palette
            ? {
                'circle-radius': FIELD_DOT_RADIUS,
                'circle-color': [
                  'match',
                  ['get', 'tone'],
                  'healing',
                  palette.field.healing,
                  palette.field.hazard,
                ] as never,
                'circle-opacity': ['get', 'opacity'] as never,
              }
            : {},
        },
      ];
    case 'outlines':
      return OUTLINE_ORDER.map((style): LayerSpecification => {
        const p = palette?.outline[style];
        return {
          id: `body-console-outline-${style}`,
          type: 'line',
          source: OUTLINE_SOURCE,
          filter: styleIs(style) as never,
          layout: { 'line-join': 'round' },
          paint: p
            ? {
                'line-color': p.line,
                'line-width': p.width,
                ...(p.dash ? { 'line-dasharray': [...p.dash] } : {}),
              }
            : {},
        };
      });
    case 'lines':
      return LINE_ORDER.map((style): LayerSpecification => {
        const p = palette?.line[style];
        return {
          id: `body-console-line-${style}`,
          type: 'line',
          source: LINE_SOURCE,
          filter: styleIs(style) as never,
          layout: { 'line-join': 'round' },
          paint: p
            ? {
                'line-color': p.line,
                'line-width': p.width,
                ...(p.dash ? { 'line-dasharray': [...p.dash] } : {}),
              }
            : {},
        };
      });
    case 'lit': {
      const lit = palette?.lit;
      const litFilter = ['==', ['get', 'lit'], true] as never;
      return [
        {
          id: 'body-console-lit-fill',
          type: 'fill',
          source: OUTLINE_SOURCE,
          filter: litFilter,
          paint: lit?.fill != null ? { 'fill-color': lit.fill } : {},
        },
        {
          id: 'body-console-lit-outline',
          type: 'line',
          source: OUTLINE_SOURCE,
          filter: litFilter,
          paint: lit ? { 'line-color': lit.line, 'line-width': lit.width } : {},
        },
        {
          id: 'body-console-lit-line',
          type: 'line',
          source: LINE_SOURCE,
          filter: litFilter,
          paint: lit ? { 'line-color': lit.line, 'line-width': lit.width } : {},
        },
      ];
    }
    // The style's own layers, a pass (added by the reveal), the contours (added while Bathy is on,
    // `ON_DEMAND`), and the DOM's marks: no GL layer here at load.
    // Named, not a `default`, so a band added to `MAP_BANDS` has to say what it draws.
    case 'basemap':
    case 'raster':
    case 'contours':
    case 'marks':
      return [];
  }
}

/**
 * The console's layers that are added only while asked for, never at load, by band: the Bathy
 * layer's contour lines (`bathyContours`). They keep their band's place all the same — a pass goes
 * under them, whichever was added first.
 */
const ON_DEMAND: Partial<Record<MapBand, readonly string[]>> = { contours: [CONTOUR_LAYER_ID] };

/** Each band's layer ids, read once: they never depend on the palette. */
const BAND_IDS = {} as Record<MapBand, readonly string[]>;
for (const band of MAP_BANDS) {
  BAND_IDS[band] = [...(ON_DEMAND[band] ?? []), ...bandLayers(band, null).map((l) => l.id)];
}

/** The console's layers above a band, bottom to top: what that band's layers go under. */
const above = (band: MapBand) =>
  MAP_BANDS.slice(MAP_BANDS.indexOf(band) + 1).flatMap((b) => BAND_IDS[b]);
const ABOVE_RASTER = above('raster');
const ABOVE_CONTOURS = above('contours');

/**
 * The layers added at load, every band in `MAP_BANDS` order, painted from `palette` (or unpainted).
 * The on-demand ones (`ON_DEMAND`) are their adders'.
 */
export function glLayers(palette: BodyMapPalette | null): LayerSpecification[] {
  return MAP_BANDS.flatMap((band) => bandLayers(band, palette));
}

/** The band a console layer belongs to; `null` for a layer that isn't the console's. */
export function bandOf(layerId: string): MapBand | null {
  return MAP_BANDS.find((band) => BAND_IDS[band].includes(layerId)) ?? null;
}

/**
 * Where an imagery pass is added: before the first console layer above the `raster` band that the
 * map holds — over the fills, under the fields and every line. `undefined` before the console's
 * layers are in (the reveal then falls back to its own anchor, under the basemap's roads).
 */
export function rasterAnchor(layerIds: readonly string[]): string | undefined {
  const held = new Set(layerIds);
  return ABOVE_RASTER.find((id) => held.has(id));
}

/**
 * Where the Bathy layer's contour lines are added: before the first console layer above the
 * `contours` band that the map holds — over the fills and any picture, under the fields and every
 * line. `undefined` before the console's layers are in.
 */
export function contourAnchor(layerIds: readonly string[]): string | undefined {
  const held = new Set(layerIds);
  return ABOVE_CONTOURS.find((id) => held.has(id));
}
