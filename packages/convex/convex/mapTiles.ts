/**
 * **The skater map's reads** (B01-3x, D381–D384) — what both clients subscribe to in place of
 * the retired whole-body viewport read (`listInViewport`).
 *
 * - {@link mapTile}: a tile's bodies as map rows (`@skating/core`'s `mapRow.ts`), subscribed.
 * - {@link mapOutlines}: a tile's outlines at the tile zoom's level of detail, fetched once per tile
 *   whose rows hold an outline the device doesn't have (by `(id, stamp, lod)`).
 * - {@link outline}: one body's outline by id and stamp — the bodies a tile's outlines leave out
 *   (past `OUTLINE_TILE_MAX_VERTICES`, so a great lake is never repeated in every tile it spans) and
 *   a favorite pinned outside its zoom. A stamp names one outline for ever, so an answer never goes
 *   stale and the device keeps it; this is the one read a later build could serve from a file.
 * - `waterBodyFavorites.mapRowsForUser`: the viewer's favorites, pinned at every zoom (D49), the only
 *   per-person read.
 *
 * **No sign-in, and the same answer for everyone.** None reads who is asking, so Convex caches one
 * answer a tile and serves it to every viewer on that tile at that zoom: a pan over tiles already held
 * reads nothing, and a popular tile is read once until something on it changes. What each returns is
 * only what a signed-out visitor already sees on the map: listed bodies, their standing as active,
 * dormant or removed (never why, or by whom), the public-access verdict, and outlines.
 *
 * **What re-runs one.** A tile reads its cell rows and its bodies' map rows, nothing else: it re-runs
 * when a body on it is listed, unlisted, moved, re-ranked, renamed, reclassed, re-stood, redrawn or
 * re-measured. A report, a hazard, a confirmation — each patches the body's `summary` — re-run
 * nothing here; their counts have their own reads.
 */

import {
  isMapTileKey,
  MAP_STANDINGS,
  mapTileScanBox,
  OUTLINE_LODS,
  OUTLINE_TILE_MAX_VERTICES,
  type OutlineLod,
  outlineLodFor,
  WATER_BODY_CLASSES,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { internalQuery, type QueryCtx, query } from './_generated/server';
import { PUBLIC_ACCESS_VERDICTS } from './lib/enums';
import { isListed } from './lib/listing';
import { coarseOf, mapRowFor, outlineGeomOf, outlineRowFor } from './lib/mapRows';
import { outlineStamp } from './lib/outline';
import { bbox, latLng, literals, outlineGeometry } from './lib/validators';
import { MAP_TILE_LIMIT, mapRowsCoveringBox } from './waterBodies';

/** A tile as the clients name it (`@skating/core`'s `MapTileKey`). */
export const mapTileKey = v.object({ zoom: v.number(), x: v.number(), y: v.number() });

/** A map row as served: the body's id and `MapRowFields`. */
export const mapRowV = v.object({
  id: v.id('waterBodies'),
  name: v.string(),
  type: literals(WATER_BODY_CLASSES),
  standing: literals(MAP_STANDINGS),
  access: v.optional(literals(PUBLIC_ACCESS_VERDICTS)),
  anchor: latLng,
  centroid: latLng,
  surfaceAreaSqM: v.optional(v.number()),
  maxDepthM: v.optional(v.number()),
  states: v.optional(v.array(v.string())),
  bbox,
  stamp: v.string(),
  coarseVertices: v.number(),
  fullVertices: v.number(),
});

/** Refuse a key no client can produce: past the zoom range, off the grid, or not whole numbers. */
function tileOrThrow(tile: { zoom: number; x: number; y: number }) {
  if (!isMapTileKey(tile)) throw new ConvexError('That is not a map tile.');
  return tile;
}

/**
 * **A tile's bodies, as map rows** — every listed body whose box meets the tile and that draws at the
 * tile's zoom (D49), most prominent first, at most `MAP_TILE_LIMIT`; `truncated` when one was left out
 * (logged, D5). The viewer's favorites are not here: they are `waterBodyFavorites.mapRowsForUser`.
 */
export const mapTile = query({
  args: { tile: mapTileKey },
  returns: v.object({ rows: v.array(mapRowV), truncated: v.boolean() }),
  handler: async (ctx, { tile }) => {
    const key = tileOrThrow(tile);
    const { rows, truncated, rowsRead } = await mapRowsCoveringBox(ctx, mapTileScanBox(key), {
      zoom: key.zoom,
      limit: MAP_TILE_LIMIT,
    });
    if (truncated) {
      console.warn(
        `mapTile ${key.zoom}/${key.x}/${key.y} stopped early with ${rows.length} bodies (limit ${MAP_TILE_LIMIT}, ${rowsRead} cell rows read); the least prominent were omitted (D5/D49).`,
      );
    }
    return { rows: rows.map(({ id, row }) => ({ id, ...row })), truncated };
  },
});

/** An outline as served. */
const outlineV = v.object({ id: v.id('waterBodies'), stamp: v.string(), polygon: outlineGeometry });

/**
 * **A tile's outlines, once** — the outline of every body {@link mapTile} returns for the same tile,
 * at the tile zoom's level of detail (`outlineLodFor`: coarse to z10, full from z11), each with the
 * stamp it was cut under. A body past `OUTLINE_TILE_MAX_VERTICES` at that level is named in `alone`
 * instead, for {@link outline}. Meant to be fetched once a tile (not subscribed): the device keeps
 * each outline by `(id, stamp, lod)` and asks again only for a tile whose rows carry a stamp it lacks.
 */
export const mapOutlines = query({
  args: { tile: mapTileKey },
  returns: v.object({
    lod: literals(OUTLINE_LODS),
    outlines: v.array(outlineV),
    alone: v.array(v.object({ id: v.id('waterBodies'), stamp: v.string() })),
  }),
  handler: async (ctx, { tile }) => {
    const key = tileOrThrow(tile);
    const lod = outlineLodFor(key.zoom);
    const { rows } = await mapRowsCoveringBox(ctx, mapTileScanBox(key), {
      zoom: key.zoom,
      limit: MAP_TILE_LIMIT,
    });
    const outlines: { id: Id<'waterBodies'>; stamp: string; polygon: Outline }[] = [];
    const alone: { id: Id<'waterBodies'>; stamp: string }[] = [];
    for (const { id, row, body } of rows) {
      const vertices = lod === 'coarse' ? row.coarseVertices : row.fullVertices;
      if (vertices > OUTLINE_TILE_MAX_VERTICES) {
        alone.push({ id, stamp: row.stamp });
        continue;
      }
      const polygon = await outlineOf(ctx, id, lod, row.stamp, body);
      if (polygon !== null) outlines.push({ id, stamp: row.stamp, polygon });
    }
    return { lod, outlines, alone };
  },
});

type Outline = Doc<'waterBodyOutlines'>['polygon'];

/** A body's outline at `lod`, cut from the body as the writer cuts it. */
function cutOutline(body: Doc<'waterBodies'>, lod: OutlineLod): Outline {
  const geom = outlineGeomOf(body) as Outline;
  return lod === 'full' ? geom : (coarseOf(geom) as Outline);
}

/**
 * A body's outline at `lod` under `stamp`: its outline row, or — before the backfill reaches it, or
 * where a row drifted from its body (the drift repair mends it) — cut from the body, read whole.
 * `null` when the body no longer holds that outline.
 */
async function outlineOf(
  ctx: QueryCtx,
  id: Id<'waterBodies'>,
  lod: OutlineLod,
  stamp: string,
  read: Doc<'waterBodies'> | null,
): Promise<Outline | null> {
  if (read === null) {
    const row = await outlineRowFor(ctx, id, lod);
    if (row !== null && row.stamp === stamp) return row.polygon;
  }
  // A body the tile's walk just read (`read`) was cut to the row whose stamp is asked: current by
  // construction. One read here is checked by its stamp alone — never by cutting a whole row, which
  // would simplify the outline only to throw the cut away.
  const body = read ?? (await ctx.db.get(id));
  if (body === null || !isListed(body)) return null;
  if (read === null && outlineStamp(body) !== stamp) return null;
  return cutOutline(body, lod);
}

/**
 * **One body's outline, by id and stamp** — `ok` with the outline cut under that stamp; `moved` with
 * the current stamp when the outline was redrawn since (the asker's row is behind; its tile's next
 * answer carries the new stamp); `gone` when the body is not listed. Because a stamp names one outline
 * for ever, an `ok` answer is true for ever and a device keeps it.
 */
export const outline = query({
  args: { id: v.id('waterBodies'), stamp: v.string(), lod: literals(OUTLINE_LODS) },
  returns: v.union(
    v.object({ status: v.literal('ok'), stamp: v.string(), polygon: outlineGeometry }),
    v.object({ status: v.literal('moved'), stamp: v.string() }),
    v.object({ status: v.literal('gone') }),
  ),
  handler: async (ctx, { id, stamp, lod }) => {
    const row = await mapRowFor(ctx, id);
    if (row !== null && row.stamp !== stamp) return { status: 'moved' as const, stamp: row.stamp };
    if (row === null) {
      // Before the backfill a listed body has no row: read it whole, once.
      const body = await ctx.db.get(id);
      if (body === null || !isListed(body)) return { status: 'gone' as const };
      const current = outlineStamp(body);
      if (current !== stamp) return { status: 'moved' as const, stamp: current };
      return { status: 'ok' as const, stamp, polygon: cutOutline(body, lod) };
    }
    const polygon = await outlineOf(ctx, id, lod, stamp, null);
    return polygon === null
      ? { status: 'gone' as const }
      : { status: 'ok' as const, stamp, polygon };
  },
});

/**
 * Internal: what one tile read costs — the retired `viewportReadStats`'s successor, for the region
 * runbook's read-count spot check (`docs/adding-a-region.md`):
 * `pnpm exec convex run mapTiles:tileReadStats '{"tile": {"zoom": 10, "x": 75, "y": 95}}'` (Burlington at z10).
 * `cellRowsRead` is the walk's index rows; `approxDocumentReads` adds one map row (or, before the
 * backfill, one whole body) a body — the read Convex's 4,096-range and 16 MiB limits count;
 * `bodiesReadWhole` is how many had no map row yet.
 */
export const tileReadStats = internalQuery({
  args: { tile: mapTileKey },
  returns: v.object({
    bodies: v.number(),
    cellRowsRead: v.number(),
    approxDocumentReads: v.number(),
    bodiesReadWhole: v.number(),
    truncated: v.boolean(),
  }),
  handler: async (ctx, { tile }) => {
    const key = tileOrThrow(tile);
    const { rows, truncated, rowsRead } = await mapRowsCoveringBox(ctx, mapTileScanBox(key), {
      zoom: key.zoom,
      limit: MAP_TILE_LIMIT,
    });
    return {
      bodies: rows.length,
      cellRowsRead: rowsRead,
      approxDocumentReads: rowsRead + rows.length,
      bodiesReadWhole: rows.filter((r) => r.body !== null).length,
      truncated,
    };
  },
});
