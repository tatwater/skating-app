/**
 * **The old whole-body read over the map's cells, kept as the suite's oracle** (Ma214). Until Ma214
 * it was `waterBodies.bodiesCoveringBox`, production's one read of cell rows for a box: the map's old
 * viewport read and, with no zoom, the candidate lookup behind coord resolution
 * (`listedBodiesNearCoord`) and an orphan bay's holders. Those two read the geo index now
 * (`lib/geoNear.ts`); the map reads tiles of map rows (`mapRowsCoveringBox`, the same walk). Nothing
 * in production calls this; the tests that prove the new reads give its answers do:
 * `geoNear.test.ts` (coord lookups and bays), `mapTiles.test.ts` and `standing.test.ts` (the map's
 * tiles), and the cell walk's own cases in `waterBodies.test.ts`.
 *
 * **Two passes, because prominence is a global order.** Pass 1 walks the ladder rungs and the cells
 * covering the box, collecting candidate *rows* — cheap, since `minVisibleZoom` is denormalized onto
 * the cell row, so ranking costs no document read. Pass 2 sorts those candidates by prominence
 * (`rankCandidates`: `minVisibleZoom`, then id) and hydrates in that order until `limit` are kept,
 * each candidate read whole and refined against the real bbox and the listing. The walk's own rules
 * (whole-rung admission, the fair-share row budget, the probe-one-past truncation flag) are
 * `lib/cellScan.ts`'.
 *
 * `zoom` present ⇒ scan rungs up to that zoom and apply D49's cutoff as an index range (the map).
 * `zoom` absent ⇒ scan every rung with no cutoff (a containment lookup). `maxRows` overrides the row
 * budget for one call, so a test can reach the budget-bound branches without seeding 1,500 rows.
 */

import { bboxIntersects } from '@skating/core';
import type { Doc, Id } from '../convex/_generated/dataModel';
import type { QueryCtx } from '../convex/_generated/server';
import { hydrateRanked, rankCandidates } from '../convex/lib/cellScan';
import { isListed } from '../convex/lib/listing';
import { scanBodyCells } from '../convex/waterBodies';

export async function bodiesCoveringBox(
  ctx: QueryCtx,
  box: { minLat: number; minLng: number; maxLat: number; maxLng: number },
  opts: { zoom?: number; limit: number; maxRows?: number },
): Promise<{
  byId: Map<Id<'waterBodies'>, Doc<'waterBodies'>>;
  truncated: boolean;
  rowsRead: number;
  cellsScanned: number;
}> {
  const scan = await scanBodyCells(ctx, box, opts);
  const hydrated = await hydrateRanked(
    rankCandidates(scan.candidates),
    opts.limit,
    (waterBodyId) => ctx.db.get(waterBodyId),
    (body) => bboxIntersects(body.bbox, box) && isListed(body),
  );
  return {
    byId: new Map(hydrated.kept.map((body) => [body._id, body])),
    truncated: scan.truncated || hydrated.truncated,
    rowsRead: scan.rowsRead,
    cellsScanned: scan.cellsScanned,
  };
}

/** The old coord lookup (`listedBodiesNearCoord` before Ma214), its margins and its limit as they were. */
export async function oldListedBodiesNearCoord(
  ctx: QueryCtx,
  coord: { lat: number; lng: number },
  marginMeters?: number,
): Promise<{ byId: Map<Id<'waterBodies'>, Doc<'waterBodies'>>; truncated: boolean }> {
  const latMargin = marginMeters === undefined ? 0.01 : marginMeters / 111_320;
  const lngMargin =
    marginMeters === undefined
      ? 0.01
      : marginMeters / (111_320 * Math.max(0.1, Math.cos((coord.lat * Math.PI) / 180)));
  const { byId, truncated } = await bodiesCoveringBox(
    ctx,
    {
      minLat: coord.lat - latMargin,
      maxLat: coord.lat + latMargin,
      minLng: coord.lng - lngMargin,
      maxLng: coord.lng + lngMargin,
    },
    { limit: 1000 },
  );
  return { byId, truncated };
}
