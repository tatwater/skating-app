/**
 * **The skater map's tiles** (B01-3x, D390–D392) — the keys both clients subscribe to instead of one
 * read per settled viewport, and the level of detail they draw outlines at.
 *
 * ## Why tiles
 *
 * The retired viewport read (`listInViewport`) took the exact bounds of every settled pan and read the viewer's
 * favorites, so Convex cached it per person and per pan, and almost never reused an answer: every pan
 * of every map was a fresh read of up to a thousand whole bodies, and every report on a lake in view
 * re-ran it for every open map (the report patches the body's `summary`). A tile is a fixed square of
 * the A01 cell grid at a fixed integer zoom, the same for every viewer, so one answer serves everyone
 * looking at that square at that zoom, and a pan inside the tiles already held reads nothing.
 *
 * ## The grid
 *
 * The tiles are the cell grid's own squares (`spatialCells`: 360° / 2^level a side, equal-angle,
 * columns east from −180°, rows north from −90°), never Web Mercator: the server's walk already
 * speaks this grid, a tile's box is exact in degrees, and the poles need no clamp. A map at integer
 * zoom `zoom` reads tiles at level `zoom − 2`: MapLibre draws a 512-pixel world tile, so one tile is
 * about 1,024–2,048 screen pixels a side at that zoom (wider at higher latitudes), and a desktop or
 * phone viewport covers two to six of them. Fewer, larger tiles mean fewer queries and more sharing;
 * smaller ones mean less read per pan. Two levels is the measured middle (the phase doc's B01-3x).
 *
 * ## The zooms
 *
 * Only `MAP_TILE_MIN_ZOOM`–`MAP_TILE_MAX_ZOOM`. Below D49's widest zoom nothing draws, so no tile is
 * read; past the dormant rung (z16) every listed body already draws, so a deeper zoom would only
 * re-read the same bodies under a new key — a map at z18 reads z16's tiles.
 */

import { MIN_VISIBLE_ZOOM_WIDEST } from './display';
import type { BBox } from './geometry';
import { cellSizeDeg } from './spatialCells';
import { DORMANT_MIN_VISIBLE_ZOOM } from './standing';

/** The first zoom any body draws at (D49): below it the map reads no tile. */
export const MAP_TILE_MIN_ZOOM = MIN_VISIBLE_ZOOM_WIDEST;
/** The last zoom whose answer differs from the one before it: every listed body draws by z16. */
export const MAP_TILE_MAX_ZOOM = DORMANT_MIN_VISIBLE_ZOOM;
/** A tile's grid level is the map's integer zoom less this. */
export const MAP_TILE_LEVEL_OFFSET = 2;
/**
 * The most tiles one viewport may ask for. A coherent viewport covers at most ~6 (a 3,840-pixel
 * window: 3 × 2); more means a box far wider than its zoom (a hand-built call, a wrapped world), and
 * the client reads the coarser zoom instead of hundreds of tiles.
 */
export const MAX_MAP_TILES = 16;

/** One tile: the map's integer zoom (which also fixes the D49 cutoff) and its column and row. */
export interface MapTileKey {
  zoom: number;
  x: number;
  y: number;
}

/** The tile zoom a map at `mapZoom` reads, or `null` below the widest zoom (nothing draws there). */
export function mapTileZoom(mapZoom: number): number | null {
  if (!Number.isFinite(mapZoom)) return null;
  const z = Math.floor(mapZoom);
  if (z < MAP_TILE_MIN_ZOOM) return null;
  return Math.min(MAP_TILE_MAX_ZOOM, z);
}

/** The grid level of a tile at integer zoom `zoom`. */
export function mapTileLevel(zoom: number): number {
  return zoom - MAP_TILE_LEVEL_OFFSET;
}

/** Whether a key is one {@link mapTileKeys} can produce — what the server checks before reading. */
export function isMapTileKey(key: MapTileKey): boolean {
  const { zoom, x, y } = key;
  if (![zoom, x, y].every(Number.isInteger)) return false;
  if (zoom < MAP_TILE_MIN_ZOOM || zoom > MAP_TILE_MAX_ZOOM) return false;
  const level = mapTileLevel(zoom);
  return x >= 0 && x < 2 ** level && y >= 0 && y < 2 ** (level - 1);
}

/** A tile's box in degrees, closed: `[minLng, maxLng] × [minLat, maxLat]`. */
export function mapTileBox(key: MapTileKey): BBox {
  const size = cellSizeDeg(mapTileLevel(key.zoom));
  return {
    minLng: -180 + key.x * size,
    maxLng: -180 + (key.x + 1) * size,
    minLat: -90 + key.y * size,
    maxLat: -90 + (key.y + 1) * size,
  };
}

/**
 * A tile's box as the server walks it: its far edges pulled in by a hair, so the walk at a coarser
 * rung — whose cell edges a tile's edges always sit on — looks up only the one cell the tile is in,
 * not that cell and its neighbor across the shared edge. A body touching only the far edge belongs to
 * the next tile, which reads it.
 */
export function mapTileScanBox(key: MapTileKey): BBox {
  const box = mapTileBox(key);
  const hair = cellSizeDeg(mapTileLevel(key.zoom)) * 1e-9;
  return { ...box, maxLng: box.maxLng - hair, maxLat: box.maxLat - hair };
}

/** A string key, for maps and sets on the client: `zoom/x/y`. */
export function mapTileId(key: MapTileKey): string {
  return `${key.zoom}/${key.x}/${key.y}`;
}

/**
 * **The tiles covering a viewport at a map zoom** — every tile whose box meets the viewport, so the
 * tiles' union holds it whole (property-tested at every zoom, across the antimeridian and at the
 * poles). Empty below the widest zoom.
 *
 * The viewport is a map's bounds as MapLibre reports them, so its longitudes may run past ±180° (a
 * pan across the antimeridian, a world copy) or arrive with `minLng > maxLng` (a box that crosses
 * it): both are wrapped onto the grid, split at the antimeridian when they cross it, and a span of
 * 360° or more is the whole world. Latitudes are clamped to ±90°. Sorted and deduplicated, so the same
 * view yields the same keys in the same order. Never more than {@link MAX_MAP_TILES}: past that the
 * keys of the next zoom out are tried, and the widest zoom's are returned as they are.
 */
export function mapTileKeys(viewport: BBox, mapZoom: number): MapTileKey[] {
  let zoom = mapTileZoom(mapZoom);
  if (zoom === null) return [];
  for (;;) {
    const keys = keysAt(viewport, zoom);
    if (keys.length <= MAX_MAP_TILES || zoom === MAP_TILE_MIN_ZOOM) return keys;
    zoom--;
  }
}

/** The longitude spans a viewport covers on the grid's [−180°, 180°], split at the antimeridian. */
export function viewportLngSpans(viewport: BBox): [number, number][] {
  const { minLng, maxLng } = viewport;
  if (!Number.isFinite(minLng) || !Number.isFinite(maxLng)) return [];
  const span = maxLng >= minLng ? maxLng - minLng : maxLng + 360 - minLng;
  if (span >= 360) return [[-180, 180]];
  const west = ((((minLng + 180) % 360) + 360) % 360) - 180;
  const east = west + span;
  if (east <= 180) return [[west, east]];
  return [
    [west, 180],
    [-180, east - 360],
  ];
}

function keysAt(viewport: BBox, zoom: number): MapTileKey[] {
  const level = mapTileLevel(zoom);
  const size = cellSizeDeg(level);
  const lastX = 2 ** level - 1;
  const lastY = 2 ** (level - 1) - 1;
  const lo = Math.max(-90, Math.min(90, Math.min(viewport.minLat, viewport.maxLat)));
  const hi = Math.max(-90, Math.min(90, Math.max(viewport.minLat, viewport.maxLat)));
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  const minY = Math.min(lastY, Math.floor((lo + 90) / size));
  const maxY = Math.min(lastY, Math.floor((hi + 90) / size));
  const seen = new Set<string>();
  const keys: MapTileKey[] = [];
  for (const [w, e] of viewportLngSpans(viewport)) {
    const minX = Math.min(lastX, Math.floor((w + 180) / size));
    const maxX = Math.min(lastX, Math.floor((e + 180) / size));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const key = { zoom, x, y };
        const id = mapTileId(key);
        if (seen.has(id)) continue;
        seen.add(id);
        keys.push(key);
      }
    }
  }
  return keys.sort((a, b) => a.y - b.y || a.x - b.x);
}

// ── Level of detail ─────────────────────────────────────────────────────────────────────────────

/** The two levels of detail an outline is stored and drawn at (D391). */
export const OUTLINE_LODS = ['coarse', 'full'] as const;
export type OutlineLod = (typeof OUTLINE_LODS)[number];

/**
 * The first integer zoom that draws the full outline. Below it the coarse one: simplified to
 * {@link COARSE_OUTLINE_TOLERANCE_M}, under one screen pixel at z10.99 at 45°N (MapLibre's 512-pixel
 * tiles: ~27 m a pixel there), so the map at z6–z10 looks as it does today.
 */
export const FULL_OUTLINE_MIN_ZOOM = 11;
/** The coarse outline's simplification tolerance, in meters (see {@link FULL_OUTLINE_MIN_ZOOM}). */
export const COARSE_OUTLINE_TOLERANCE_M = 25;
/**
 * An outline past this many positions is left out of a tile's outlines and fetched alone, once, by
 * id and stamp (`waterBodies.outline`), so a great lake is never repeated in every tile it spans.
 */
export const OUTLINE_TILE_MAX_VERTICES = 2_000;

/** The level of detail a map at integer tile zoom `zoom` draws. */
export function outlineLodFor(zoom: number): OutlineLod {
  return zoom >= FULL_OUTLINE_MIN_ZOOM ? 'full' : 'coarse';
}
