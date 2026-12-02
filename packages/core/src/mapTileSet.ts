/**
 * **What both skater maps do with their tiles** (B01-3x, D390, D391) — the pure half of the clients'
 * data layer, shared so web and mobile draw the same bodies from the same answers.
 *
 * - {@link mergeMapRows}: the bodies to draw — every tile's rows and the viewer's favorites, one row
 *   a body (where two answers hold one body, the later in order wins, then a favorite's), favorites
 *   only where their box meets the viewport (pinned at every zoom, D49).
 * - {@link outlinesWanted}: which outlines the device must still fetch for those rows, by
 *   `(id, stamp, lod)`, split into the tiles to ask (`mapTiles.mapOutlines`) and the bodies to ask
 *   alone (`mapTiles.outline`: past `OUTLINE_TILE_MAX_VERTICES`, or a favorite no tile holds).
 * - {@link outlineKey}: the one key an outline is kept under, on every device and in every store.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import type { BBox } from './geometry';
import type { MapRow } from './mapRow';
import { type MapTileKey, mapTileId, OUTLINE_TILE_MAX_VERTICES, type OutlineLod } from './mapTiles';

/** An outline as the map draws it. */
export type MapOutline = Polygon | MultiPolygon;

/**
 * How a client's drawing code asks for an outline it holds: by body id and the stamp its row carries,
 * at a level of detail; `undefined` until the device has it (the body is then not drawn yet, or drawn
 * from the other level while this one loads — the client's call). Both apps' data layers provide one.
 */
export type OutlineLookup = (id: string, stamp: string, lod: OutlineLod) => MapOutline | undefined;

/** The key an outline is kept under: a stamp names one outline for ever, so this never goes stale. */
export function outlineKey(id: string, stamp: string, lod: OutlineLod): string {
  return `${id}|${stamp}|${lod}`;
}

/** Whether two boxes share any point. */
function meets(a: BBox, b: BBox): boolean {
  return (
    a.minLng <= b.maxLng && a.maxLng >= b.minLng && a.minLat <= b.maxLat && a.maxLat >= b.minLat
  );
}

/**
 * **The bodies to draw**: each tile's rows (a tile not answered yet is `undefined` and adds nothing),
 * then each favorite whose box meets the viewport — one row a body. Where two answers hold one body,
 * the row from the later answer in `tiles` order wins, then a favorite's: a body's row is the same in
 * every answer but for a moment between a write and the next answer, and the newest is the truer.
 */
export function mergeMapRows<R extends MapRow>(
  tiles: readonly (readonly R[] | undefined)[],
  favorites: readonly R[] | undefined,
  viewport: BBox,
): R[] {
  const byId = new Map<string, R>();
  for (const rows of tiles) for (const row of rows ?? []) byId.set(row.id, row);
  for (const row of favorites ?? []) {
    if (meets(row.bbox, viewport)) byId.set(row.id, row);
  }
  return [...byId.values()];
}

/** What a device still has to fetch to draw `rows` at `lod`. */
export interface OutlinesWanted {
  /** Tiles whose outlines answer ({@link outlinesWanted}'s `tileOf` names each body's tile). */
  tiles: MapTileKey[];
  /** Bodies to fetch one at a time, by id and stamp. */
  alone: { id: string; stamp: string }[];
}

/**
 * **The outlines a device lacks**, and where to ask for each: a body held by a tile and small enough
 * to ride in it is asked through that tile (one `mapOutlines` call brings all of a tile's at once);
 * one too large at this level, or held by no tile (a favorite drawn outside its zoom), is asked alone.
 * `has` answers from the device's store; `tileOf` names the tile that returned a body (absent for a
 * favorite only).
 */
export function outlinesWanted(
  rows: readonly MapRow[],
  lod: OutlineLod,
  has: (key: string) => boolean,
  tileOf: (id: string) => MapTileKey | undefined,
): OutlinesWanted {
  const tiles = new Map<string, MapTileKey>();
  const alone: { id: string; stamp: string }[] = [];
  for (const row of rows) {
    if (has(outlineKey(row.id, row.stamp, lod))) continue;
    const vertices = lod === 'coarse' ? row.coarseVertices : row.fullVertices;
    const tile = tileOf(row.id);
    if (tile === undefined || vertices > OUTLINE_TILE_MAX_VERTICES) {
      alone.push({ id: row.id, stamp: row.stamp });
    } else {
      tiles.set(mapTileId(tile), tile);
    }
  }
  return { tiles: [...tiles.values()], alone };
}
