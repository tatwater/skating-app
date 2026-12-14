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
 * The ranking is the old read's: the listed bodies whose box meets `box`, most prominent first by the
 * map's own key (the body's `minVisibleZoom` as its cell rows carry it), ties by id, at most `limit`
 * kept. Each candidate's key is one small row (`waterBodyCells.by_body`, a hundred bytes), read only
 * for bodies whose box meets. **Where the old read was complete, the answer is equal to it** — the
 * same bodies in the same order. Where the old read stopped short (its cell and row budgets), this
 * one is the complete ranked set cut at `limit`, so the two can differ in membership: a more
 * prominent body the old walk never reached can take a place at the cut that the old answer gave
 * to another (`geoNear.test.ts` proves both, against the old read and a brute force).
 *
 * ## Bounded, and never a throw
 *
 * A throw here refuses a skater's report or track, so the read keeps inside a {@link NearBudget} of
 * its own — index ranges and geo rows — counted before each read, never after: a column is read only
 * when its range and its rows fit, and a body that meets is kept only while its rank key and its
 * document (one range and one document each) still fit. The budget is the smaller of the caller's
 * and what the transaction has left past {@link NEAR_RESERVE}, so however many lookups one
 * transaction runs, none takes it past Convex's 4,096 ranges or 32,000 documents. Past any bound the
 * answer is partial and says so (`truncated`, logged by the callers as before, D5).
 *
 * The plan reads coarse rungs first, so when a budget binds it is the finest rungs — the smallest
 * bodies — that go unread; one overfull column is cut at {@link NEAR_COLUMN_ROWS} and the read goes
 * on to the finer rungs. The old read cut the same way (its ranking dropped the least prominent, its
 * rung guard the finest rungs), and it had no transaction-wide bound at all.
 *
 * Bytes are bounded by the box: four callers pass `marginMeters`, and five (coord resolution, a
 * drawn body's dedup scoring, the track's samples, the depth and bathymetry loaders) take
 * `listedBodiesNearCoord`'s default box of ±0.01° (about 2.2 × 1.6 km). Either way the box's area is
 * what the bodies read whole cost (CLAUDE.md: an unbounded lookup once read 105 GB).
 */

import { type BBox, bboxIntersects, geoColumns } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { hydrateRanked, rankCandidates } from './cellScan';
import { isListed } from './listing';

/** Geo rows one column read keeps; a column holding more is cut there and marks the answer partial. */
export const NEAR_COLUMN_ROWS = 256;
/** Column reads in flight at once. */
const COLUMN_WAVE = 16;
/** Rank-key reads in flight at once. */
const KEY_WAVE = 64;
/**
 * The rank key of a body with no cell row (never written so: both indexes are written in one
 * transaction): after every real zoom, so it is still found, never first.
 */
const NO_CELL_KEY = 1_000;

/**
 * What one lookup may spend: index ranges (each column read, and for each body kept its rank key and
 * its document) and geo rows (documents; each body kept adds two more, counted against `queries`).
 */
export interface NearBudget {
  /** Index ranges: one per column read, two per body kept. */
  queries: number;
  /** Geo rows read, every column together (the row past a column's cut included). */
  rows: number;
}

/**
 * **A coord lookup's budget**, sized for the most lookups one transaction runs. A track resolves up
 * to 24 sampled points in one mutation (`gpsActivities`' `SPAN_SAMPLE_POINTS`), the bathymetry
 * loader 20 lakes a batch (`scripts/bathymetry` `BATCH`), the depth and access loaders 8: at 128
 * ranges and 1,024 rows a lookup, 24 lookups spend at most 24 × 128 = 3,072 ranges — with the start cost
 * (96, `vitest.config.ts`) 3,168 of 4,096, leaving 928 for the mutation's own reads and writes — and
 * 24 × (1,024 + 128) = 27,648 documents of 32,000. The default box is 18 columns, so 128 ranges keep
 * up to 55 bodies meeting it: more than any 2 × 2 km of real water holds. A batch run past these
 * sizes (a loader's `--batch`) never throws either: past the reserve its later lookups come back
 * partial and logged, where the first cut of this read threw.
 */
export const NEAR_COORD_BUDGET: NearBudget = { queries: 128, rows: 1_024 };

/**
 * **An orphan bay's budget**: one lookup a transaction, over a box the bay's own diagonal wider — a bay
 * 0.1° across reads a box 0.36° across, 273 columns. Half the transaction's ranges, so the measure's
 * own reads and writes after it (the holders, the task's sync) keep the other half.
 */
export const NEAR_BAY_BUDGET: NearBudget = { queries: 2_048, rows: 4_096 };

/**
 * What a lookup leaves the transaction, whatever its budget: it never spends past the point where
 * fewer than this remain, so the caller's own reads and writes after it still fit.
 */
export const NEAR_RESERVE: NearBudget = { queries: 256, rows: 2_048 };

/** What one lookup found. */
export interface MeetingBodies {
  /** The kept bodies, most prominent first (the map's `minVisibleZoom`, then id). */
  byId: Map<Id<'waterBodies'>, Doc<'waterBodies'>>;
  /** More met the box than were kept, or a column, the rows or the ranges ran out. */
  truncated: boolean;
  /** Geo rows read. */
  rowsRead: number;
}

/**
 * The budget this lookup may spend: the caller's, or less where the transaction has less left past
 * the reserve (its documents also pay each kept body's two reads, at most `queries`).
 */
async function budgetLeft(ctx: QueryCtx, asked: NearBudget): Promise<NearBudget> {
  const m = await ctx.meta.getTransactionMetrics();
  const queries = Math.min(asked.queries, m.databaseQueries.remaining - NEAR_RESERVE.queries);
  return {
    queries,
    rows: Math.min(
      asked.rows,
      m.documentsRead.remaining - NEAR_RESERVE.rows - Math.max(0, queries),
    ),
  };
}

/**
 * **The listed bodies whose box meets `box`**, read from the geo index — the box tested on each geo
 * row, so only the bodies that meet are read whole: up to `limit` of them, most prominent first (ties
 * by id), `truncated` when more met or a bound cut the read short. Never past `budget` (default
 * {@link NEAR_COORD_BUDGET}) nor the transaction's reserve. See the module comment.
 */
export async function listedBodiesMeetingBox(
  ctx: QueryCtx,
  box: BBox,
  opts: { limit: number; budget?: NearBudget },
): Promise<MeetingBodies> {
  const budget = await budgetLeft(ctx, opts.budget ?? NEAR_COORD_BUDGET);
  const plan = geoColumns(box);
  const meeting = new Set<Id<'waterBodies'>>();
  let columnsRead = 0;
  let rowsRead = 0;
  let truncated = false;
  /** Ranges still free once every body kept so far has its key and document read. */
  const rangesFree = () => budget.queries - columnsRead - 2 * meeting.size;
  let k = 0;
  while (k < plan.length) {
    // A column read keeps `take` rows and reads one more to learn it was cut; `take + 1` rows a
    // column, a wave of columns no more than the rows and ranges left afford.
    const rowsLeft = budget.rows - rowsRead;
    const take = Math.min(NEAR_COLUMN_ROWS, rowsLeft - 1);
    const wide = Math.min(
      COLUMN_WAVE,
      plan.length - k,
      rangesFree(),
      Math.floor(rowsLeft / (take + 1)),
    );
    if (take < 1 || wide < 1) break;
    const wave = plan.slice(k, k + wide);
    k += wave.length;
    columnsRead += wave.length;
    const reads = await Promise.all(
      wave.map((c) =>
        ctx.db
          .query('waterBodyGeoCells')
          .withIndex('by_cell', (q) =>
            q.eq('z', c.z).eq('x', c.x).gte('y', c.minY).lte('y', c.maxY),
          )
          .take(take + 1),
      ),
    );
    let full = false;
    for (const got of reads) {
      rowsRead += got.length;
      // An overfull column: its first `take` rows count, and the finer rungs are still read.
      if (got.length > take) truncated = true;
      for (const r of got.slice(0, take)) {
        if (meeting.has(r.waterBodyId) || !bboxIntersects(r.bbox, box)) continue;
        if (rangesFree() < 2) {
          full = true;
          break;
        }
        meeting.add(r.waterBodyId);
      }
    }
    // No range left for another body: the columns still unread could only find bodies past it.
    if (full) {
      truncated = true;
      break;
    }
  }
  if (k < plan.length) truncated = true;
  // The map's own prominence key, from each meeting body's first cell row (all of a body's rows
  // carry the same `minVisibleZoom`): the order the old read ranked in.
  const ids = [...meeting];
  const keys = new Map<Id<'waterBodies'>, number>();
  for (let j = 0; j < ids.length; j += KEY_WAVE) {
    const wave = ids.slice(j, j + KEY_WAVE);
    const cells = await Promise.all(
      wave.map((id) =>
        ctx.db
          .query('waterBodyCells')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .first(),
      ),
    );
    for (const [i, id] of wave.entries()) keys.set(id, cells[i]?.minVisibleZoom ?? NO_CELL_KEY);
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
