/**
 * **The neighbor search's own index** (`waterBodyGeoCells`) — the Convex half of core's `geoIndex.ts`.
 *
 * Each listed body has one row per cell its box covers at its **size rung only** (`geoCellsFor`), each
 * carrying the box, so a search reads a body's box from its cell row and nothing else. Unlike the
 * map's `waterBodyCells`, a row never depends on the body's score, standing or `minVisibleZoom`: an
 * activation, a boost or a rollover moves no row and reaches no search.
 *
 * ## One writer
 *
 * {@link syncGeoCells} is the only code that writes the table. It runs from the shape writer
 * (`lib/bodyShapes.ts`'s `syncWaterBodyShapeDiff`), which every write of a body's box, outline or
 * listing already reaches (the cell sync, the deletes, the renames, the drift repair's mend), so the
 * rows exist exactly while the body is listed, as its shape row does.
 *
 * ## The gate
 *
 * The rows are written from the deploy on, but the search and the mark walker read them only once
 * the backfill has filled them and someone has said so ({@link geoIndexReady}, set by
 * `geoIndex:setGeoIndexReady`). Until then both read the map's cells as before: an index missing a
 * body would give an answer that looks complete and isn't.
 */

import type { BBox } from '@skating/core';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

/** What {@link syncGeoCells} did: rows inserted, deleted, and kept rows whose box it rewrote. */
export interface GeoCellSync {
  inserted: number;
  deleted: number;
  patched: number;
}

/**
 * **The one writer** of `waterBodyGeoCells`: make a body's rows say `bbox` — the cells
 * `geoCellsFor(bbox)` names, each carrying `bbox` — or, for `null` (the body unlisted or about to be
 * deleted), remove them. Diffs the desired cells against the stored ones (at most four each side) and
 * writes nothing when they agree.
 *
 * A seam: it writes nothing yet. The writer's territory fills it.
 */
export async function syncGeoCells(
  _ctx: MutationCtx,
  _waterBodyId: Id<'waterBodies'>,
  _bbox: BBox | null,
): Promise<GeoCellSync> {
  return { inserted: 0, deleted: 0, patched: 0 };
}

/**
 * What {@link syncGeoCells} would do, writing nothing — the backfill's dry run. A seam, as above.
 */
export async function wouldSyncGeoCells(
  _ctx: QueryCtx,
  _waterBodyId: Id<'waterBodies'>,
  _bbox: BBox | null,
): Promise<GeoCellSync> {
  return { inserted: 0, deleted: 0, patched: 0 };
}

/**
 * **Whether the neighbor search and the mark walker read the geo index** — true once the backfill
 * filled it and `geoIndex:setGeoIndexReady` wrote the gate's row. One small read.
 */
export async function geoIndexReady(ctx: QueryCtx): Promise<boolean> {
  const row = await ctx.db.query('bodyGeoIndexState').first();
  return row !== null && row.readyAt !== undefined;
}
