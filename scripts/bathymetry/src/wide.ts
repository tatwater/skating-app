/**
 * Which lakes are in the wide tiles: the ones whose page opens with the map wider than zoom 9 (D790).
 *
 * Contours are drawn for the open lake alone (D81), so a wide tile is only ever asked for by a lake that
 * needs one. Every lake in it would be megabytes carried across a phone's signal to draw one of them.
 */

import { BAND_SOURCE_LAYER } from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import { boundsOfPolygon } from './render';

/** Where the wide tiles start. The clients' `CONTOUR_MIN_ZOOM`; `tile.test.ts` holds the two the same. */
export const WIDE_MIN_ZOOM = 6;
/** Where every lake's tiles start, which is where the wide ones stop. */
export const ALL_LAKES_MIN_ZOOM = 9;

/**
 * What's left of the smallest phone's map to frame a lake in, px: 320 by 568, less the sheet over its foot,
 * the bars and the padding (the web app's `fitPaddingFor`). The smaller the frame, the wider a lake opens.
 */
const SMALLEST_FRAME = { width: 224, height: 146 };
/** What's shown around a lake, as a share of its own size on each side (the web app's `boundsForBody`). */
const MARGIN = 0.15;
/** A MapLibre tile, px. */
const TILE_PX = 512;

function mercatorY(lat: number): number {
  return Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
}

/** The zoom a lake's page opens at on the smallest phone. */
export function widestOpeningZoom(outline: Polygon | MultiPolygon): number {
  const { minLng, minLat, maxLng, maxLat } = boundsOfPolygon(outline);
  const lng = (maxLng - minLng) * MARGIN;
  const lat = (maxLat - minLat) * MARGIN;
  const width = (maxLng - minLng + 2 * lng) / 360;
  const height = mercatorY(maxLat + lat) - mercatorY(minLat - lat);
  return Math.log2(
    Math.min(SMALLEST_FRAME.width / width, SMALLEST_FRAME.height / height) / TILE_PX,
  );
}

/** The ids of the lakes that need the wide tiles. */
export function wideLakes(
  outlines: Iterable<readonly [id: string, outline: Polygon | MultiPolygon]>,
): Set<string> {
  const wide = new Set<string>();
  for (const [id, outline] of outlines)
    if (widestOpeningZoom(outline) < ALL_LAKES_MIN_ZOOM) wide.add(id);
  return wide;
}

/** Whether an archive has the depth bands, by the metadata `pmtiles show --metadata` prints. */
export function archiveHasBands(metadata: string): boolean {
  const layers = (JSON.parse(metadata) as { vector_layers?: { id: string }[] }).vector_layers;
  // A guess of "none" would let lines be joined onto an archive that has them.
  if (!Array.isArray(layers)) throw new Error('that archive doesn’t say which layers it has');
  return layers.some(({ id }) => id === BAND_SOURCE_LAYER);
}

/**
 * Whether the wide tiles are to have bands too. Without any built they're lines only, as the rest of a full
 * build is, and as an archive with no bands is. Joined onto one that has them, a lake would lose its depth colors
 * from zoom 9 out, so that stops.
 */
export function wantsWideBands(built: boolean, ontoHasBands: boolean): boolean {
  if (!built && ontoHasBands)
    throw new Error(
      'that archive has depth bands and bands.geojsonl is missing or empty — run build-bands for the wide lakes first',
    );
  return built;
}
