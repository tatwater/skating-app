/**
 * **The skater map's tile subscriptions** (B01-3x, D390): one `mapTiles.mapTile` subscription per
 * tile covering the viewport, in place of the one `listInViewport` read per settled pan.
 *
 * A tile is the same square for every viewer, so its answer is shared, and a pan that stays inside the
 * tiles already held changes no key and re-runs nothing. A tile that leaves the view is unsubscribed
 * at once; its last answer is held only until every tile now in view has answered, so a pan into a
 * new tile, or a zoom to a new tile level, never blinks the map (today's `useRetained`, per tile).
 *
 * Nothing is subscribed while the pane is hidden or the region is off screen (`enabled`), as before.
 */

import { api } from '@skating/convex/api';
import {
  type BBox,
  bboxIntersects,
  MAP_TILE_MIN_ZOOM,
  type MapRow,
  type MapTileKey,
  mapTileId,
  mapTileKeys,
  mapTileZoom,
  mergeMapRows,
  type OutlineLod,
  outlineLodFor,
} from '@skating/core';
import { useQueries } from 'convex/react';
import { useEffect, useMemo, useRef } from 'react';

/** A settled viewport and its zoom (`useSkaterMapData`'s `ViewportQuery`). */
export interface TileViewport {
  viewport: BBox;
  zoom: number;
}

/** A tile's answer, as `mapTiles.mapTile` returns it. */
export interface MapTileAnswer {
  rows: MapRow[];
  truncated: boolean;
}

export interface MapTiles {
  /**
   * The bodies to draw: the answered tiles' rows whose box meets the viewport and the favorites in
   * view, one row a body; `undefined` while disabled, or before anything has answered.
   */
  rows: MapRow[] | undefined;
  /**
   * The rows whose outlines are worth fetching: the subscribed tiles' (all of each, past the view
   * too: a tile's outlines come in one answer) and the favorites in view — never a departed tile's,
   * held only until its successor answers (at another level, perhaps).
   */
  outlineRows: MapRow[] | undefined;
  /** The tile now in view that returned a body (absent for a favorite no tile holds). */
  tileOf: (id: string) => MapTileKey | undefined;
  /** The level of detail this zoom draws. */
  lod: OutlineLod;
  /** The tiles subscribed now. */
  tiles: MapTileKey[];
}

/** The tile answers held: the subscribed tiles' last answers, and departed ones still covering. */
type Held = ReadonlyMap<string, MapTileAnswer>;

const NO_TILES: MapTileKey[] = [];
const EMPTY_HELD: Held = new Map();

/** A refused tile's answer: no rows, one object, so an unchanged refusal keeps what is held. */
const REFUSED: MapTileAnswer = { rows: [], truncated: false };

/** Tiles already reported as refused, so a tile says so once a session. */
const toldRefused = new Set<string>();

/** Log a refused tile to the console, once, in development only (the server logs its own error). */
export function noteRefused(id: string, error: Error, dev: boolean = import.meta.env.DEV) {
  if (!dev || toldRefused.has(id)) return;
  toldRefused.add(id);
  console.warn(`Map tile ${id} was refused; nothing is drawn for it. ${error.message}`);
}

/** Tiles already reported as truncated, so a tile says so once a session. */
const toldTruncated = new Set<string>();

/**
 * Log a truncated tile to the console, once, in development only (never PostHog: the server's own log
 * is the record, D5). Exported for the test.
 */
export function noteTruncated(id: string, rowCount: number, dev: boolean = import.meta.env.DEV) {
  if (!dev || toldTruncated.has(id)) return;
  toldTruncated.add(id);
  console.warn(
    `Map tile ${id} was truncated at ${rowCount} bodies; the least prominent are not drawn (D5/D49).`,
  );
}

/**
 * The answers to keep: every subscribed tile's answer (its new one, else its last), and — only while
 * some subscribed tile has not answered yet — the departed tiles' last answers, so the bodies they
 * drew stay until the view is covered again. Pure, so a double render agrees with itself.
 */
export function nextHeld(
  previous: Held,
  ids: readonly string[],
  answers: readonly (MapTileAnswer | undefined)[],
): Held {
  const next = new Map<string, MapTileAnswer>();
  let covered = true;
  ids.forEach((id, i) => {
    const answer = answers[i] ?? previous.get(id);
    if (answer === undefined) covered = false;
    else next.set(id, answer);
  });
  if (!covered) {
    for (const [id, answer] of previous) if (!next.has(id)) next.set(id, answer);
  }
  return next;
}

/** The whole world: the favorites handed to a merge are already the ones in view. */
const WORLD: BBox = { minLng: -180, minLat: -90, maxLng: 180, maxLat: 90 };

/** Whether two row lists hold the same rows, in order, by identity. */
function sameRows(a: readonly MapRow[] | undefined, b: readonly MapRow[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((row, i) => row === b[i]);
}

/** Whether two held maps hold the same answers (by identity), so a re-render keeps its rows. */
function sameHeld(a: Held, b: Held): boolean {
  if (a.size !== b.size) return false;
  for (const [id, answer] of a) if (b.get(id) !== answer) return false;
  return true;
}

/**
 * **The map's tiles and favorites, merged.** `favorites` is `waterBodyFavorites.mapRowsForUser`'s
 * answer (pinned at every zoom, D49): merged where its box meets the viewport.
 */
export function useMapTiles(
  query: TileViewport | null,
  enabled: boolean,
  favorites?: readonly MapRow[] | undefined,
): MapTiles {
  const on = enabled && query !== null;
  const tileKeys = on ? mapTileKeys(query.viewport, query.zoom) : NO_TILES;
  // Keyed on the ids, so a pan inside the same tiles hands `useQueries` the same object and the
  // subscriptions are left as they are.
  const idKey = tileKeys.map(mapTileId).join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the tiles' ids, not identity.
  const tiles = useMemo(() => tileKeys, [idKey]);
  const requests = useMemo(
    () =>
      Object.fromEntries(
        tiles.map((tile) => [
          mapTileId(tile),
          {
            query: api.mapTiles.mapTile,
            args: { tile: { zoom: tile.zoom, x: tile.x, y: tile.y } },
          },
        ]),
      ),
    [tiles],
  );
  const results = useQueries(requests) as Record<string, MapTileAnswer | Error | undefined>;

  const ids = useMemo(() => tiles.map(mapTileId), [tiles]);
  const committed = useRef<Held>(EMPTY_HELD);
  // A refused tile (an Error stays one until its reads change, so it may never answer) counts as
  // answered: its last answer if it had one, else nothing — so the view is covered and the tiles it
  // left behind are let go, rather than the last view's bodies drawn under it for good.
  const answers = ids.map((id) => {
    const value = results[id];
    if (!(value instanceof Error)) return value;
    noteRefused(id, value);
    return committed.current.get(id) ?? REFUSED;
  });

  const computed = on ? nextHeld(committed.current, ids, answers) : EMPTY_HELD;
  const held = sameHeld(computed, committed.current) ? committed.current : computed;
  useEffect(() => {
    committed.current = held;
  }, [held]);

  useEffect(() => {
    for (const [id, answer] of held) {
      if (answer.truncated) noteTruncated(id, answer.rows.length);
    }
  }, [held]);

  // The favorites in view, keyed on which they are, so a pan that brings none in or out keeps the
  // rows' identity (and everything built from them).
  const viewport = on ? query.viewport : null;
  const inView = viewport && favorites ? mergeMapRows([], favorites, viewport) : undefined;
  const inViewKey = inView?.map((r) => `${r.id}|${r.stamp}`).join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on which favorites are in view.
  const favoritesInView = useMemo(() => inView, [inViewKey, favorites]);

  const merged = useMemo(() => {
    if (!on) return undefined;
    // Departed tiles first, so a subscribed tile's newer row for the same body wins.
    const departed = [...held].filter(([id]) => !ids.includes(id)).map(([, a]) => a.rows);
    const current = ids.map((id) => held.get(id)?.rows);
    const anything = departed.length > 0 || current.some((r) => r !== undefined);
    if (!anything && (ids.length > 0 || favoritesInView === undefined)) return undefined;
    // A tile is wider than the screen (2–6 of them cover it), so its rows reach past the view: only
    // the bodies whose box meets the viewport are the map's — the set the old viewport read returned,
    // what the In view list shows, and what the label budget is spent on.
    const inViewport = viewport;
    return mergeMapRows([...departed, ...current], favoritesInView, WORLD).filter(
      (row) => inViewport !== null && bboxIntersects(row.bbox, inViewport),
    );
  }, [on, held, ids, favoritesInView, viewport]);
  // The same rows, row for row, keep the last array: a pan that brings no body in or out hands on
  // the same rows (and everything built from them — features, labels, the list — stays put). A row
  // is a tile answer's own object, so a renamed or redrawn body is a new one and passes through.
  const keptRows = useRef<MapRow[] | undefined>(undefined);
  const rows = sameRows(keptRows.current, merged) ? keptRows.current : merged;
  useEffect(() => {
    keptRows.current = rows;
  }, [rows]);

  const outlineRows = useMemo(
    () =>
      rows === undefined
        ? undefined
        : mergeMapRows(
            ids.map((id) => held.get(id)?.rows),
            favoritesInView,
            WORLD,
          ),
    [rows, held, ids, favoritesInView],
  );

  const tileOf = useMemo(() => {
    const byId = new Map<string, MapTileKey>();
    tiles.forEach((tile, i) => {
      const id = ids[i] as string;
      for (const row of held.get(id)?.rows ?? []) byId.set(row.id, tile);
    });
    return (id: string) => byId.get(id);
  }, [held, tiles, ids]);

  const tileZoom = tiles[0]?.zoom ?? (on ? mapTileZoom(query.zoom) : null) ?? MAP_TILE_MIN_ZOOM;
  const lod = outlineLodFor(tileZoom);

  return { rows, outlineRows, tileOf, lod, tiles };
}
