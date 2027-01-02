/**
 * The web contour layer's palette (A06b).
 *
 * Everything else — the D81 filter, the depth ramp, the zoom floor, the drawer credit — lives in
 * `@skating/core/contourLayer`, shared with mobile. Same split as the hazard layers: *what gets
 * drawn* is decided once, and only the colors are per-app, because they come from the design tokens.
 *
 * ## The one styling rule that carries real weight
 *
 * > **D82** — *"The contour palette must not resemble the hazard palette, which is the one styling
 * > rule that carries real weight here: a blue-to-navy depth ramp that a skater could mistake for a
 * > severity scale would reintroduce, through color, exactly the claim we just declined to make in
 * > words."*
 *
 * So the ramp is drawn from **`ice`** — the brand hue — and varies only in lightness. The hazard
 * palette is `danger` (red), `warning` (amber) and `success` (green); a cyan line cannot be read as a
 * point on that scale. Deliberately *not* a multi-hue ramp, however much more legible a
 * green→yellow→red depth scale would be: legibility is not the constraint being optimized here, and
 * the most readable version of this layer is the one that most looks like a severity scale.
 *
 * ## Why the ramp direction flips between themes
 *
 * Lightness encodes **prominence**, not depth, and the basemap decides which direction that runs. On
 * the pale basemap a dark line is the prominent one, so deep water is dark; on the dark basemap a
 * dark line is invisible, so deep water is bright. In both, the deepest contour is the one that
 * stands out most — which is the reading a skater would take anyway, and the alternative is a layer
 * that disappears in one of the two themes.
 */

import {
  CONTOUR_SOURCE_ID,
  type ContourFeatureProperties,
  type ContourPalette,
  contourCredit,
  formatContourCredit,
  type Units,
} from '@skating/core';
import { ice } from '@skating/design';
import type * as maplibregl from 'maplibre-gl';

export {
  CONTOUR_EVERY_LAKE_ZOOM,
  CONTOUR_FADE_MS,
  CONTOUR_LAYER_ID,
  CONTOUR_MIN_ZOOM,
  CONTOUR_OPACITY,
  CONTOUR_SOURCE_ID,
  CONTOUR_SOURCE_LAYER,
  CONTOUR_SOURCE_TERMS,
  type ContourFeatureProperties,
  type ContourPalette,
  contourBodyKey,
  contourColorExpression,
  contourCredit,
  contourFilter,
  contourSourceSpec,
  contourWidthExpression,
  formatContourCredit,
  maxContourDepthFt,
} from '@skating/core';

/**
 * The contours' credit as the map's credits show it — trimmed, its first letter capitalized — or
 * `null` when no contours are drawn. `formatContourCredit` writes it to follow *"Contours:"* in the
 * layers popover, so it can open lowercase (*"depth contours, interpolated…"*); in the ⓘ it stands
 * alone between the other credits.
 */
export function contourAttribution(contourCredit: string | null): string | null {
  const credit = contourCredit?.trim();
  if (!credit) return null;
  return credit.charAt(0).toUpperCase() + credit.slice(1);
}

/**
 * The credit line for the contour lines read off the tiles, or `null` when they carry none — what
 * every map that draws the lines hands `contourAttribution` (the skater map through its store, the
 * console's Bathy layer directly).
 */
export function contourCreditOf(
  lines: readonly Partial<ContourFeatureProperties>[],
  units: Units = 'us',
): string | null {
  return formatContourCredit(contourCredit(lines), units) || null;
}

/** What reading the contour archive needs of a map. */
export type ContourSourceHost = Pick<maplibregl.Map, 'on' | 'off' | 'querySourceFeatures'>;

/**
 * The properties of the archive's features on one of its layers that pass `filter`, from the tiles
 * the map holds — lines (`CONTOUR_SOURCE_LAYER`) or bands (`BANDS_SOURCE_LAYER`).
 */
export function contourSourceProps<T>(
  map: ContourSourceHost,
  sourceLayer: string,
  filter: unknown,
): T[] {
  return map
    .querySourceFeatures(CONTOUR_SOURCE_ID, {
      sourceLayer,
      filter: filter as maplibregl.FilterSpecification,
    })
    .map((f) => f.properties as T);
}

/**
 * Runs `read` now and again on every `sourcedata` event for the contour archive; returns the
 * unsubscribe. **`sourcedata` for this source, never `idle`**, which may never fire after a source
 * added late (A06b) — and both maps that draw the lines add it late or read it while it loads.
 * `read` is handed the event (none on the first call), so a reader can tell a tile's arrival apart.
 */
export function onContourData(
  map: ContourSourceHost,
  read: (e?: maplibregl.MapSourceDataEvent) => void,
): () => void {
  const onData = (e: maplibregl.MapSourceDataEvent) => {
    if (e.sourceId === CONTOUR_SOURCE_ID) read(e);
  };
  map.on('sourcedata', onData);
  read();
  return () => {
    map.off('sourcedata', onData);
  };
}

/**
 * Depth ramp per theme, within the brand hue.
 *
 * Not routed through the semantic theme roles (`primary`, `danger`, …) the way the hazard palette is,
 * because these lines are not semantic — they carry no meaning to map to a role. They are furniture,
 * and taking the raw scale says that more honestly than borrowing `primary` would.
 */
export const CONTOUR_PALETTE: Record<'white' | 'dark', ContourPalette> = {
  white: {
    shallow: ice[300],
    deep: ice[900],
  },
  dark: {
    shallow: ice[800],
    deep: ice[300],
  },
};
