/**
 * **The listed bodies whose box meets a box, read from the geo index** (Ma214) — the one candidate
 * read behind coord resolution (`waterBodies.listedBodiesNearCoord`: reports, tracks, put-ins, access
 * points, hazards, Corpus requests) and an orphan bay's holders (`lib/bayHolders`).
 *
 * ## Why not the map's cells
 *
 * The old read walked the map's own index (`waterBodyCells`), whose rows carry no box: every body
 * filed in a cell the box touched was read whole — outline and all — only to be thrown out on the box
 * test. A pond's lookup beside Lake Champlain read Champlain's few hundred kilobytes for nothing. The
 * geo index (`waterBodyGeoCells`, `lib/geoCells`) files a listed body at its size rung only, each row
 * carrying the box, so the box test runs on the row and **only bodies whose box meets are read
 * whole**. Reading every rung's columns over the box finds every listed body whose box meets it
 * (core's `geoColumns`, theorem 1).
 *
 * ## The same answer
 *
 * The bodies, and their order, are the old read's: the listed bodies whose box meets `box`, most
 * prominent first by the map's own key (the body's `minVisibleZoom` as its cell rows carry it), ties
 * by id, at most `limit` kept. Each candidate's key is one small row (`waterBodyCells.by_body`, a
 * hundred bytes), read only for bodies whose box meets. Where the old read stopped short (its row and
 * cell budgets) this one reads on, so its answer is the old one's or a superset of it, never less
 * (`geoNear.test.ts` proves both against the old read).
 *
 * ## Bounded
 *
 * At most {@link NEAR_COLUMN_ROWS} geo rows a column and {@link NEAR_READ_ROWS} a lookup (about 150
 * bytes each); past either the answer is partial and says so (`truncated`, logged by the callers as
 * before, D5). Callers still pass `marginMeters` (CLAUDE.md: an unbounded lookup once read 105 GB):
 * the box's area is what the bodies read whole cost.
 */

import { type BBox, bboxIntersects, geoColumns } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { hydrateRanked, rankCandidates } from './cellScan';
import { isListed } from './listing';

/** Geo rows one column read takes; a column holding more ends the read partial. */
export const NEAR_COLUMN_ROWS = 256;
/** Geo rows one lookup reads at most, every column together. */
export const NEAR_READ_ROWS = 4_000;
/** Column reads in flight at once. */
const COLUMN_WAVE = 16;
/** Rank-key reads in flight at once. */
const KEY_WAVE = 64;
/**
 * The rank key of a body with no cell row (never written so: both indexes are written in one
 * transaction): after every real zoom, so it is still found, never first.
 */
const NO_CELL_KEY = 1_000;

/** What one lookup found. */
export interface MeetingBodies {
  /** The kept bodies, most prominent first (the map's `minVisibleZoom`, then id). */
  byId: Map<Id<'waterBodies'>, Doc<'waterBodies'>>;
  /** More met the box than were kept, or a column or the lookup's rows ran out. */
  truncated: boolean;
  /** Geo rows read. */
  rowsRead: number;
}

/**
 * **The listed bodies whose box meets `box`**, read from the geo index — the box tested on each geo
 * row, so only the bodies that meet are read whole: up to `limit` of them, most prominent first (ties
 * by id), `truncated` when more met or a bound cut the read short. See the module comment.
 */
export async function listedBodiesMeetingBox(
  ctx: QueryCtx,
  box: BBox,
  opts: { limit: number },
): Promise<MeetingBodies> {
  const plan = geoColumns(box);
  const meeting = new Set<Id<'waterBodies'>>();
  let rowsRead = 0;
  let truncated = false;
  for (let k = 0; k < plan.length && !truncated; k += COLUMN_WAVE) {
    const wave = plan.slice(k, k + COLUMN_WAVE);
    const reads = await Promise.all(
      wave.map((c) =>
        ctx.db
          .query('waterBodyGeoCells')
          .withIndex('by_cell', (q) =>
            q.eq('z', c.z).eq('x', c.x).gte('y', c.minY).lte('y', c.maxY),
          )
          .take(NEAR_COLUMN_ROWS + 1),
      ),
    );
    for (const got of reads) {
      if (got.length > NEAR_COLUMN_ROWS) truncated = true;
      const rows = got.slice(0, NEAR_COLUMN_ROWS);
      rowsRead += rows.length;
      for (const r of rows) if (bboxIntersects(r.bbox, box)) meeting.add(r.waterBodyId);
    }
    if (rowsRead >= NEAR_READ_ROWS && k + COLUMN_WAVE < plan.length) truncated = true;
  }
  // The map's own prominence key, from each meeting body's first cell row (all of a body's rows
  // carry the same `minVisibleZoom`): the order the old read ranked in.
  const ids = [...meeting];
  const keys = new Map<Id<'waterBodies'>, number>();
  for (let k = 0; k < ids.length; k += KEY_WAVE) {
    const wave = ids.slice(k, k + KEY_WAVE);
    const cells = await Promise.all(
      wave.map((id) =>
        ctx.db
          .query('waterBodyCells')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .first(),
      ),
    );
    for (const [j, id] of wave.entries()) keys.set(id, cells[j]?.minVisibleZoom ?? NO_CELL_KEY);
  }
  const hydrated = await hydrateRanked(
    rankCandidates(keys),
    opts.limit,
    (id) => ctx.db.get(id),
    // The body's own box and listing, as the old read tested them: the row's box is the shape row's,
    // which the audit holds equal to the body's, and an unlisted body has no rows.
    (body) => bboxIntersects(body.bbox, box) && isListed(body),
  );
  return {
    byId: new Map(hydrated.kept.map((body) => [body._id, body])),
    truncated: truncated || hydrated.truncated,
    rowsRead,
  };
}
