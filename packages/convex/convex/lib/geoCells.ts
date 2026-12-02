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

import { type BBox, type GridCell, geoCellsFor } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

/** What {@link syncGeoCells} did: rows inserted, deleted, and kept rows whose box it rewrote. */
export interface GeoCellSync {
  inserted: number;
  deleted: number;
  patched: number;
}

/**
 * A body's stored geo rows one sync reads at most — a stated bound on a read inside the shape writer.
 * A body has at most four (theorem 2); one wider than a z6 cell (clamped to the coarsest rung, none in
 * the corpus) has a few more, and would need a box over 40° on a side to reach this. A box that would
 * file more is refused ({@link planGeoCells}): past the bound a sync would read a partial set and
 * insert rows it already has.
 */
export const GEO_ROWS_TAKE = 64;

const cellKey = (c: GridCell) => `${c.z}/${c.x}/${c.y}`;

/** Whether two boxes say the same thing, field by field (a stored object's keys come back reordered). */
export function sameBox(a: BBox, b: BBox): boolean {
  return (
    a.minLat === b.minLat && a.minLng === b.minLng && a.maxLat === b.maxLat && a.maxLng === b.maxLng
  );
}

/** A box copied field by field: only the four fields, whatever else the caller's object carries. */
function boxOf(b: BBox): BBox {
  return { minLat: b.minLat, minLng: b.minLng, maxLat: b.maxLat, maxLng: b.maxLng };
}

/** What a sync has to write: rows to delete (gone cells and second rows for one cell), cells to
 *  insert, and kept rows whose box moved. */
interface GeoCellPlan {
  remove: Doc<'waterBodyGeoCells'>[];
  insert: GridCell[];
  patch: Doc<'waterBodyGeoCells'>[];
}

/** A body's stored rows, read by `by_body`, bounded by {@link GEO_ROWS_TAKE}. */
function storedRows(ctx: QueryCtx, waterBodyId: Id<'waterBodies'>) {
  return ctx.db
    .query('waterBodyGeoCells')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(GEO_ROWS_TAKE);
}

/**
 * The plan that makes `stored` say `bbox` (`null`: no rows). Pure. A second row for one cell (never
 * written so) is folded: the first kept, the rest deleted.
 */
export function planGeoCells(stored: Doc<'waterBodyGeoCells'>[], bbox: BBox | null): GeoCellPlan {
  const seen = new Set<string>();
  const unique: Doc<'waterBodyGeoCells'>[] = [];
  const extra: Doc<'waterBodyGeoCells'>[] = [];
  for (const row of stored) {
    const k = cellKey(row);
    if (seen.has(k)) extra.push(row);
    else {
      seen.add(k);
      unique.push(row);
    }
  }
  // `lib/cellIndex.ts`' `diffCells`, inline: importing it would close an import cycle
  // (`cellIndex` → `bodyShapes` → here), which `packages/guards`' `importCycles` refuses.
  const desired = bbox === null ? [] : geoCellsFor(bbox);
  if (desired.length > GEO_ROWS_TAKE) {
    throw new Error(
      `A box covering ${desired.length} cells of the geo index (more than ${GEO_ROWS_TAKE}): refused rather than filed — a box that wide is a broken outline`,
    );
  }
  const want = new Set(desired.map(cellKey));
  const insert = desired.filter((c) => !seen.has(cellKey(c)));
  const remove = unique.filter((r) => !want.has(cellKey(r)));
  const patch =
    bbox === null ? [] : unique.filter((r) => want.has(cellKey(r)) && !sameBox(r.bbox, bbox));
  return { remove: [...remove, ...extra], insert, patch };
}

/**
 * **The one writer** of `waterBodyGeoCells`: make a body's rows say `bbox` — the cells
 * `geoCellsFor(bbox)` names, each carrying `bbox` — or, for `null` (the body unlisted or about to be
 * deleted), remove them. Diffs the desired cells against the stored ones (at most four each side),
 * deletes the gone, inserts the new and rewrites the box on a kept row whose box moved; writes
 * nothing when they agree. A second row for one cell (never written so) is folded into one.
 */
export async function syncGeoCells(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  bbox: BBox | null,
): Promise<GeoCellSync> {
  const plan = planGeoCells(await storedRows(ctx, waterBodyId), bbox);
  for (const row of plan.remove) await ctx.db.delete(row._id);
  if (bbox !== null) {
    for (const row of plan.patch) await ctx.db.patch(row._id, { bbox: boxOf(bbox) });
    for (const cell of plan.insert) {
      await ctx.db.insert('waterBodyGeoCells', {
        waterBodyId,
        z: cell.z,
        x: cell.x,
        y: cell.y,
        bbox: boxOf(bbox),
      });
    }
  }
  return { inserted: plan.insert.length, deleted: plan.remove.length, patched: plan.patch.length };
}

/**
 * What {@link syncGeoCells} would do, writing nothing — the backfill's dry run. The same rows read and
 * the same answer.
 */
export async function wouldSyncGeoCells(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  bbox: BBox | null,
): Promise<GeoCellSync> {
  const plan = planGeoCells(await storedRows(ctx, waterBodyId), bbox);
  return { inserted: plan.insert.length, deleted: plan.remove.length, patched: plan.patch.length };
}

/**
 * **Whether the neighbor search and the mark walker read the geo index** — true once the backfill
 * filled it and `geoIndex:setGeoIndexReady` wrote the gate's row. One small read.
 */
export async function geoIndexReady(ctx: QueryCtx): Promise<boolean> {
  const row = await ctx.db.query('bodyGeoIndexState').first();
  return row !== null && row.readyAt !== undefined;
}
