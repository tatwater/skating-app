/**
 * **The mobile map's tiles** (B01-3x, D390–D394) — what `MapView` reads in place of the old
 * whole-body viewport read: one `mapTiles.mapTile` subscription per tile in view (core's
 * `mapTileKeys`), the viewer's favorites (`waterBodyFavorites.mapRowsForUser`), and the outlines the
 * device keeps (`outlineStore.ts`). The pure parts are here and tested; the hooks at the bottom are
 * the React glue over them.
 *
 * - {@link holdTiles} keeps each tile's last answer while it stays in view, and the rows drawn when
 *   every tile last answered, so a pan or a zoom never blanks the map while the new tiles load (as
 *   the old viewport read kept its last features).
 * - {@link rowsInView} is what to draw and what to fetch outlines for.
 * - {@link bodyCacheSeeds} is the offline body cache's feed (D394): a row and its **full** outline,
 *   at zoom 11 and closer, once per body and stamp a session.
 */

import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  type BBox,
  type DimmableBody,
  type MapOutline,
  type MapRow,
  type MapTileKey,
  mapTileId,
  mapTileKeys,
  mergeMapRows,
  type OutlineLod,
  outlineKey,
  outlineLodFor,
} from '@skating/core';
import { type ConvexReactClient, useQueries } from 'convex/react';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { CacheableBody } from './bodyCache';
import {
  type OutlineSource,
  OutlineStore,
  openOutlineSql,
  sqliteOutlineDisk,
} from './outlineStore';

/** The zoom the offline body cache is seeded from (the old `CACHE_SEED_MIN_ZOOM`, unchanged). */
export const CACHE_SEED_MIN_ZOOM = 11;

// ── Tiles held ────────────────────────────────────────────────────────────────────────────────────

/** Each tile's last answer, and the rows drawn the last time every tile in view had answered. */
export interface HeldTiles {
  byTile: ReadonlyMap<string, readonly MapRow[]>;
  /** The tiles' rows at the last moment every tile in view had answered. */
  settled: readonly MapRow[];
  /** Whether every tile in view has answered. */
  complete: boolean;
}

export const NO_TILES: HeldTiles = { byTile: new Map(), settled: [], complete: true };

/** A refused tile's rows: one object, so an unchanged refusal keeps what is held. */
const NO_ROWS: readonly MapRow[] = [];

const WORLD: BBox = { minLng: -180, minLat: -90, maxLng: 180, maxLat: 90 };

/** A `mapTile` answer, as `useQueries` hands it back (`undefined` loading, an `Error` refused). */
function rowsOf(answer: unknown): readonly MapRow[] | undefined {
  const rows = (answer as { rows?: unknown } | undefined)?.rows;
  return Array.isArray(rows) ? (rows as MapRow[]) : undefined;
}

/**
 * **Fold this render's tile answers into what is held.** A tile in view keeps its last answer until a
 * new one arrives (Convex answers `undefined` while a subscription re-keys); a tile out of view is
 * let go. When every tile in view has answered, their rows become `settled` — what is drawn under
 * the next view's tiles until those answer too.
 */
export function holdTiles(
  held: HeldTiles,
  keys: readonly MapTileKey[],
  answers: Readonly<Record<string, unknown>>,
): HeldTiles {
  const byTile = new Map<string, readonly MapRow[]>();
  let complete = true;
  for (const key of keys) {
    const id = mapTileId(key);
    const answer = answers[id];
    // A refused tile (an Error stays one until its reads change) counts as answered: its last rows if
    // it had any, else none — so the view is covered and the tiles left behind are let go.
    const rows =
      rowsOf(answer) ?? held.byTile.get(id) ?? (answer instanceof Error ? NO_ROWS : undefined);
    if (rows === undefined) complete = false;
    else byTile.set(id, rows);
  }
  const same =
    byTile.size === held.byTile.size && [...byTile].every(([id, r]) => held.byTile.get(id) === r);
  // Unchanged answers keep the same object, so everything memoized on it stays put.
  if (same && complete === held.complete) return held;
  const settled = complete ? mergeMapRows([...byTile.values()], undefined, WORLD) : held.settled;
  return { byTile, settled, complete };
}

/** What the map draws, and what it fetches outlines for. */
export interface RowsInView {
  /** Drawn: the tiles in view (and, while one is loading, the rows last settled), and favorites. */
  draw: MapRow[];
  /** Fetched for: the tiles in view and favorites only — never the rows of a view left behind. */
  current: MapRow[];
  /** The tile that returned a body (absent for a favorite no tile in view holds). */
  tileOf: (id: string) => MapTileKey | undefined;
  /** The level of detail this view draws (fixed by its tiles' zoom). */
  lod: OutlineLod;
}

/**
 * **The rows to draw and to fetch for**: each tile in view's rows merged with the favorites whose box
 * meets the viewport (core's `mergeMapRows`, pinned at every zoom, D49). While a tile in view has not
 * answered, the rows last settled are drawn under the answers so far, so nothing blinks off.
 */
export function rowsInView(
  held: HeldTiles,
  keys: readonly MapTileKey[],
  favorites: readonly MapRow[] | undefined,
  viewport: BBox,
  mapZoom: number,
): RowsInView {
  const tiles = keys.map((k) => held.byTile.get(mapTileId(k)));
  const loading = tiles.some((t) => t === undefined);
  const current = mergeMapRows(tiles, favorites, viewport);
  const draw = loading ? mergeMapRows([held.settled, ...tiles], favorites, viewport) : current;
  const owner = new Map<string, MapTileKey>();
  keys.forEach((key, i) => {
    for (const row of tiles[i] ?? []) owner.set(row.id, key);
  });
  const zoom = keys[0]?.zoom ?? Math.floor(mapZoom);
  return { draw, current, tileOf: (id) => owner.get(id), lod: outlineLodFor(zoom) };
}

/** One `mapTile` subscription as `useQueries` takes it. */
interface TileRequest {
  query: typeof api.mapTiles.mapTile;
  args: { tile: { zoom: number; x: number; y: number } };
}

/** The `useQueries` request: one `mapTile` per key, named by its id. */
export function tileRequests(keys: readonly MapTileKey[]): Record<string, TileRequest> {
  const out: Record<string, TileRequest> = {};
  for (const key of keys) {
    out[mapTileId(key)] = {
      query: api.mapTiles.mapTile,
      args: { tile: { zoom: key.zoom, x: key.x, y: key.y } },
    };
  }
  return out;
}

/** The tiles to subscribe to: none while the region is off screen (nothing we hold is there). */
export function viewTileKeys(viewport: BBox, mapZoom: number, regionOffscreen: boolean) {
  return regionOffscreen ? [] : mapTileKeys(viewport, mapZoom);
}

/** A row as the weather dim reads a body: its anchor is the body's `interiorPoint ?? … ?? centroid`. */
export function dimmableOf(row: MapRow): DimmableBody {
  return { _id: row.id, centroid: row.centroid, interiorPoint: row.anchor };
}

/** The outline keys a set of rows draws from (both levels: a row draws from the other while loading). */
export function drawnOutlineKeys(rows: readonly MapRow[]): Set<string> {
  const keys = new Set<string>();
  for (const r of rows) {
    keys.add(outlineKey(r.id, r.stamp, 'coarse'));
    keys.add(outlineKey(r.id, r.stamp, 'full'));
  }
  return keys;
}

// ── The offline body cache's feed (D394) ──────────────────────────────────────────────────────────

/** Whether two boxes share any point (the old viewport read's own test). */
function meets(a: BBox, b: BBox): boolean {
  return (
    a.minLng <= b.maxLng && a.maxLng >= b.minLng && a.minLat <= b.maxLat && a.maxLat >= b.minLat
  );
}

/** Whether an outline has a ring to stand inside (a non-areal body's outline is served empty). */
function hasArea(outline: MapOutline): boolean {
  return outline.type === 'Polygon'
    ? outline.coordinates.length > 0
    : outline.coordinates.some((p) => p.length > 0);
}

/**
 * **A row and its full outline as the offline body cache keeps a body** — every field `cacheBody`
 * wrote from the whole body before, with the same meaning: the row's `name`, `states`, `centroid` and
 * `surfaceAreaSqM` are cut from the body by core's `mapRowFieldsOf` (absent stays absent), and the
 * full outline is the body's stored polygon (`outlineGeomOf`).
 */
export function cacheableFromRow(row: MapRow, full: MapOutline): CacheableBody {
  return {
    waterBodyId: row.id,
    name: row.name,
    ...(row.states !== undefined ? { states: row.states } : {}),
    polygon: full,
    centroid: row.centroid,
    ...(row.surfaceAreaSqM !== undefined ? { surfaceAreaSqM: row.surfaceAreaSqM } : {}),
  };
}

/**
 * **The bodies to seed the offline body cache with now** (Phase 09a §Mobile, D394): at zoom 11 and
 * closer, every body in view — a tile's or a favorite's row whose box meets the viewport, the set the
 * old viewport read returned — whose **full** outline under its current stamp is held. A body whose
 * full outline hasn't landed is seeded when it does; a coarse outline never seeds (on-ice detection
 * reads the shoreline it was always given). `seeded` dedupes per session by body and stamp, so a
 * stationary pan writes nothing and a redrawn lake is written once more with its new shore.
 */
export function bodyCacheSeeds(
  rows: readonly MapRow[],
  viewport: BBox,
  mapZoom: number,
  outlineOf: (id: string, stamp: string, lod: OutlineLod) => MapOutline | undefined,
  seeded: Set<string>,
): CacheableBody[] {
  if (Math.floor(mapZoom) < CACHE_SEED_MIN_ZOOM) return [];
  const out: CacheableBody[] = [];
  for (const row of rows) {
    if (!meets(row.bbox, viewport)) continue;
    const key = `${row.id}|${row.stamp}`;
    if (seeded.has(key)) continue;
    const full = outlineOf(row.id, row.stamp, 'full');
    if (full === undefined || !hasArea(full)) continue;
    seeded.add(key);
    out.push(cacheableFromRow(row, full));
  }
  return out;
}

// ── The glue ──────────────────────────────────────────────────────────────────────────────────────

/** The two outline reads, bound to a client. Queries, not subscriptions: an answer is kept for ever. */
export function convexOutlineSource(convex: ConvexReactClient): OutlineSource {
  return {
    outline: (id, stamp, lod) =>
      convex.query(api.mapTiles.outline, { id: id as Id<'waterBodies'>, stamp, lod }),
    tileOutlines: (tile) =>
      convex.query(api.mapTiles.mapOutlines, { tile: { zoom: tile.zoom, x: tile.x, y: tile.y } }),
  };
}

const stores = new WeakMap<ConvexReactClient, OutlineStore>();

/** The app's one outline store for a client, over the device's outline file. */
export function outlineStoreFor(convex: ConvexReactClient): OutlineStore {
  let store = stores.get(convex);
  if (store === undefined) {
    store = new OutlineStore(
      convexOutlineSource(convex),
      sqliteOutlineDisk(() => openOutlineSql()),
    );
    stores.set(convex, store);
  }
  return store;
}

/**
 * **One outline, by id, stamp and level** — the client function every single-outline fetch goes
 * through (Ma207); memory, then the device's file, then `mapTiles.outline`.
 */
export function fetchOutline(
  convex: ConvexReactClient,
  id: string,
  stamp: string,
  lod: OutlineLod,
) {
  return outlineStoreFor(convex).fetchOutline(id, stamp, lod);
}

/** The tiles in view, subscribed one a key, held across re-keys (see {@link holdTiles}). */
export function useHeldTiles(keys: readonly MapTileKey[]): HeldTiles {
  // The same request object until the keys change: Convex's `useQueries` re-subscribes on the
  // object's identity and sets state during render when it changes, so a new object every render
  // is "Too many re-renders" (the caller hands stable `keys`).
  const requests = useMemo(() => tileRequests(keys), [keys]);
  const answers = useQueries(requests);
  const heldRef = useRef<HeldTiles>(NO_TILES);
  // Folded during render on purpose: a held answer is derived state of this render's answers, and
  // folding in an effect would draw one frame of the new view with nothing in it.
  const next = holdTiles(heldRef.current, keys, answers);
  heldRef.current = next;
  return next;
}

/**
 * The store's outlines for `rows`: fetches what is missing whenever the rows or the level change,
 * re-renders when outlines land, and lets memory go past its cap (never what is drawn).
 */
export function useOutlines(
  store: OutlineStore,
  view: RowsInView,
): { outlineOf: OutlineStore['lookup']; outlineVersion: number } {
  const outlineVersion = useSyncExternalStore(
    useCallback((onChange: () => void) => store.subscribe(onChange), [store]),
    () => store.version,
  );
  const { current, lod, tileOf, draw } = view;
  useEffect(() => {
    void store.load(current, lod, tileOf);
  }, [store, current, lod, tileOf]);
  const keep = useMemo(() => drawnOutlineKeys(draw), [draw]);
  useEffect(() => {
    store.prune(keep);
  }, [store, keep]);
  return { outlineOf: store.lookup, outlineVersion };
}
