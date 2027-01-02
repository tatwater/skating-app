/**
 * Which lakes are in the wide tiles: the ones whose page opens with the map wider than zoom 9 (D790).
 *
 * Contours are drawn for the open lake alone (D81), so a wide tile is only ever asked for by a lake that
 * needs one. Every lake in it would be megabytes carried across a phone's signal to draw one of them.
 */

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
