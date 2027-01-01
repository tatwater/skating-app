/**
 * **The listed bodies whose box meets a box, read from the geo index** (Ma214) — the one candidate
 * read behind coord resolution (`listedBodiesNearCoord`: reports, tracks, put-ins, access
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
 * ## The answer
 *
 * The ranking is the old read's: the listed bodies whose box meets `box`, most prominent first by the
 * map's own key (the body's `minVisibleZoom` as its cell rows carry it), ties by id, at most `limit`
 * kept. Each candidate's key is one small row (`waterBodyCells.by_body`, a hundred bytes), read only
 * for bodies whose box meets. **When the answer is not `truncated` it is complete**: every listed body
 * whose box meets, which is the old read's answer wherever the old read was complete, and the brute
 * force's always (`geoNear.test.ts`). A `truncated` answer is only what the read reached, and says
 * which bound cut it (`bound`); a caller must not take its nearest or best body as the nearest or
 * best there is (`vouchedNearest`, below).
 *
 * ## The point's own cells first
 *
 * Given `point`, the read first reads the point's own cell at every rung (about 11 ranges, core's
 * `geoColumns` of the point) and keeps every body whose box contains the point before anything else:
 * a listed body is filed in every cell its box covers at its size rung, so those cells hold every body
 * that could contain the point. When that pass is whole (`pointComplete`), a body found to contain the
 * point is trustworthy however the rest of the read went: no body the read missed contains it too.
 *
 * ## Bounded, and never a throw
 *
 * A throw here refuses a skater's report or track, so the read spends inside a budget of its own —
 * index ranges and geo rows — counted before each read, never after: a column is read only when its
 * range and its rows fit, and a body that meets is kept only while its rank key and its document
 * (one range and one document each) still fit. A lone lookup's budget is what the transaction has
 * left past {@link NEAR_RESERVE}; a caller making several lookups in one transaction says so with
 * `share` (the lookups still to run), and each gets its part of what is left. Bytes are guarded
 * transaction-wide: a wave of body reads is only as wide as the transaction's bytes left past
 * {@link NEAR_BYTES_RESERVE} allow at Convex's 1 MiB a document, so no wave can pass the 16 MiB limit
 * whatever the bodies weigh. The arithmetic: a fresh transaction has 16 − 2 = 14 MiB free, so its
 * first wave reads at most 14 bodies, and every later wave is sized from what the transaction then
 * reports having read. However many bodies a lookup keeps and however many lookups a transaction runs
 * (a track's 24), every wave is checked against that one count, so together they cannot pass it
 * either. At real sizes it seldom binds
 * (Champlain, the largest outline, is a few hundred kilobytes; a pond a few), but it does not lean on
 * that. Past any bound the answer is `truncated` and logged by the callers (D5).
 *
 * Which bodies a binding budget leaves out — the finest rungs, the far columns — no longer decides an
 * answer: the callers resolve only what the read vouches for, and return none otherwise.
 */

import {
  type BBox,
  bboxIntersects,
  distanceToPolygonMeters,
  geoColumns,
  type LatLng,
  nearestBodyForPoint,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { rankCandidates } from './cellScan';
import { isListed } from './listing';

/** Geo rows one column read keeps; a column holding more is cut there and marks the answer partial. */
export const NEAR_COLUMN_ROWS = 256;
/** Column reads in flight at once. */
const COLUMN_WAVE = 16;
/** Rank-key reads in flight at once. */
const KEY_WAVE = 64;
/** Body reads in flight at once, at most (fewer when the transaction's bytes are short). */
const BODY_WAVE = 64;
/**
 * The rank key of a body with no cell row (never written so: both indexes are written in one
 * transaction): after every real zoom, so it is still found, never first.
 */
const NO_CELL_KEY = 1_000;
/** Convex's largest document: what a body read is charged at before it is read. */
const DOC_MAX_BYTES = 1024 * 1024;
/** A geo row at its largest (ids, the cell, the box: about 150 bytes), charged before it is read. */
const GEO_ROW_BYTES = 512;
/**
 * Geo rows one lookup reads at most, whatever the transaction has left: 4 MiB at {@link GEO_ROW_BYTES}
 * a row. The default box is 18 columns, so this is past 18 full columns (4,626 rows).
 */
export const NEAR_MAX_ROWS = 8_192;

/** What one lookup may spend: index ranges and documents. */
export interface NearBudget {
  /** Index ranges: one per column read, two per body kept (its rank key, its document). */
  queries: number;
  /** Geo rows read, every column together (the row past a column's cut included). */
  rows: number;
}

/**
 * **An orphan bay's cap**: one lookup a transaction, over a box the bay's own diagonal wider — a bay
 * 0.1° across reads a box 0.36° across, 273 columns. Half the transaction's ranges, so the measure's
 * own reads and writes after it (the holders, the task's sync) keep the other half.
 */
export const NEAR_BAY_BUDGET: NearBudget = { queries: 2_048, rows: 4_096 };

/**
 * What a lookup leaves the transaction, whatever its budget: it never spends past the point where
 * fewer than this remain, so the caller's own reads and writes after it still fit.
 */
export const NEAR_RESERVE: NearBudget = { queries: 256, rows: 2_048 };
/** Bytes a lookup leaves the transaction (the caller's writes after it; the geo rows' slack). */
export const NEAR_BYTES_RESERVE = 2 * 1024 * 1024;

/**
 * Which bound cut a read short: `transaction` — the lookup's budget ran out (its share of what the
 * transaction had left: fewer lookups a transaction would have read on); `density` — a column held
 * more than {@link NEAR_COLUMN_ROWS} rows, or more bodies met than `limit` (a fresh transaction would
 * stop there too).
 */
export type NearBound = 'transaction' | 'density';

/** What one lookup found. */
export interface MeetingBodies {
  /**
   * The kept bodies, most prominent first (the map's `minVisibleZoom`, then id): at most `limit`,
   * and every body found to contain `point` even past it.
   */
  byId: Map<Id<'waterBodies'>, Doc<'waterBodies'>>;
  /** The read did not reach every listed body whose box meets: `bound` says why. */
  truncated: boolean;
  /** Why it is `truncated` (`transaction` when both bound); `null` when complete. */
  bound: NearBound | null;
  /**
   * Every listed body whose box contains `point` was read and kept (always so when not `truncated`;
   * never without a `point`).
   */
  pointComplete: boolean;
  /** Geo rows read. */
  rowsRead: number;
}

/** The lookup's budget: its share of what the transaction has left past the reserve, capped. */
async function budgetLeft(ctx: QueryCtx, share: number, cap?: NearBudget): Promise<NearBudget> {
  const m = await ctx.meta.getTransactionMetrics();
  const parts = Math.max(1, Math.floor(share));
  const queries = Math.min(
    cap?.queries ?? Number.POSITIVE_INFINITY,
    Math.floor((m.databaseQueries.remaining - NEAR_RESERVE.queries) / parts),
  );
  // Documents also pay each kept body's two reads: at most `queries` of them.
  const rows = Math.min(
    cap?.rows ?? Number.POSITIVE_INFINITY,
    NEAR_MAX_ROWS,
    Math.floor((m.documentsRead.remaining - NEAR_RESERVE.rows) / parts) - Math.max(0, queries),
  );
  return { queries, rows };
}

/** Bytes the transaction has left past the reserve. */
async function bytesFree(ctx: QueryCtx): Promise<number> {
  return (await ctx.meta.getTransactionMetrics()).bytesRead.remaining - NEAR_BYTES_RESERVE;
}

/**
 * **The listed bodies whose box meets `box`**, read from the geo index — the box tested on each geo
 * row, so only the bodies that meet are read whole: up to `limit` of them, most prominent first (ties
 * by id), `truncated` when more met or a bound cut the read short. With `point` (inside `box`), the
 * point's own cells are read first and every body containing it kept. `share` is how many lookups
 * this transaction still runs, this one included (default 1); `cap` bounds the budget further. See
 * the module comment.
 */
export async function listedBodiesMeetingBox(
  ctx: QueryCtx,
  box: BBox,
  opts: { limit: number; point?: LatLng; share?: number; cap?: NearBudget },
): Promise<MeetingBodies> {
  const budget = await budgetLeft(ctx, opts.share ?? 1, opts.cap);
  const meeting = new Set<Id<'waterBodies'>>();
  const containing = new Set<Id<'waterBodies'>>();
  let columnsRead = 0;
  let rowsRead = 0;
  let bound: NearBound | null = null;
  const bind = (b: NearBound) => {
    if (bound !== 'transaction') bound = b;
  };
  /** Ranges still free once every body kept so far has its key and document read. */
  const rangesFree = () => budget.queries - columnsRead - 2 * meeting.size;

  /**
   * Read `cols` a wave at a time, handing each kept row to `keep`; `whole: false` when the budget
   * stopped it (`keep` returning `false` means no room for another body, and a column cut below
   * {@link NEAR_COLUMN_ROWS} was cut by the budget's rows). `overfull`: a column held more than
   * {@link NEAR_COLUMN_ROWS} rows, which no budget reads past.
   */
  async function readColumns(
    cols: readonly { z: number; x: number; minY: number; maxY: number }[],
    keep: (r: Doc<'waterBodyGeoCells'>) => boolean,
  ): Promise<{ whole: boolean; overfull: boolean }> {
    let overfull = false;
    let starved = false;
    let k = 0;
    while (k < cols.length) {
      // A column read keeps `take` rows and reads one more to learn it was cut; `take + 1` rows a
      // column, a wave of columns no wider than the rows, the ranges and the bytes left afford.
      const rowsLeft = budget.rows - rowsRead;
      const take = Math.min(NEAR_COLUMN_ROWS, rowsLeft - 1);
      const wide = Math.min(
        COLUMN_WAVE,
        cols.length - k,
        rangesFree(),
        Math.floor(rowsLeft / (take + 1)),
        Math.floor((await bytesFree(ctx)) / (GEO_ROW_BYTES * (take + 1))),
      );
      if (take < 1 || wide < 1) return { whole: false, overfull };
      const wave = cols.slice(k, k + wide);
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
        // A cut column: its first `take` rows count, and the other columns are still read. Cut at the
        // column's own ceiling it is overfull (density); cut lower, the budget's rows cut it.
        if (got.length > take) {
          if (take === NEAR_COLUMN_ROWS) overfull = true;
          else starved = true;
        }
        for (const r of got.slice(0, take)) if (!full && !keep(r)) full = true;
      }
      // No range left for another body: the columns still unread could only find bodies past it.
      if (full) return { whole: false, overfull };
    }
    return { whole: !starved, overfull };
  }

  /** Keep a body if its key and document still fit; `false` when they don't. */
  const admit = (id: Id<'waterBodies'>): boolean => {
    if (meeting.has(id)) return true;
    if (rangesFree() < 2) return false;
    meeting.add(id);
    return true;
  };

  // 1. The point's own cells, every rung: every body whose box contains the point, before any other.
  let pointPass = false;
  const point = opts.point;
  if (point !== undefined) {
    const own = await readColumns(
      geoColumns({ minLat: point.lat, maxLat: point.lat, minLng: point.lng, maxLng: point.lng }),
      (r) => {
        if (!contains(r.bbox, point)) return true;
        if (!admit(r.waterBodyId)) return false;
        containing.add(r.waterBodyId);
        return true;
      },
    );
    pointPass = own.whole && !own.overfull;
    if (!own.whole) bind('transaction');
    if (own.overfull) bind('density');
  }

  // 2. Every column over the box, coarse rungs first and, in each, the columns nearest the point (or
  // the box's middle) first.
  const midX = point?.lng ?? (box.minLng + box.maxLng) / 2;
  const plan = geoColumns(box)
    .map((c, i) => ({ c, i, off: Math.abs((c.x + 0.5) / 2 ** c.z - (midX + 180) / 360) }))
    .sort((a, b) => a.c.z - b.c.z || a.off - b.off || a.i - b.i)
    .map((p) => p.c);
  const all = await readColumns(plan, (r) => !bboxIntersects(r.bbox, box) || admit(r.waterBodyId));
  if (!all.whole) bind('transaction');
  if (all.overfull) bind('density');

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
  const ranked = rankCandidates(keys);
  // The body's own box and listing, as the old read tested them: the row's box is the shape row's,
  // which the audit holds equal to the body's, and an unlisted body has no rows.
  const keep = (body: Doc<'waterBodies'>) => bboxIntersects(body.bbox, box) && isListed(body);
  const kept: Doc<'waterBodies'>[] = [];
  const read = new Set<Id<'waterBodies'>>();
  /** Read `wave` whole, keeping what is still listed and meets. */
  const hydrate = async (wave: readonly Id<'waterBodies'>[]) => {
    for (const doc of await Promise.all(wave.map((id) => ctx.db.get(id)))) {
      if (doc !== null && keep(doc)) kept.push(doc);
    }
    for (const id of wave) read.add(id);
  };
  let next = 0;
  while (next < ranked.length) {
    if (kept.length >= opts.limit) {
      bind('density');
      break;
    }
    const room = Math.min(
      BODY_WAVE,
      Math.ceil(opts.limit - kept.length) || 1,
      Math.floor((await bytesFree(ctx)) / DOC_MAX_BYTES),
    );
    if (room < 1) {
      bind('transaction');
      break;
    }
    await hydrate(ranked.slice(next, next + room));
    next += room;
  }
  // Every body found to contain the point is kept, past the limit too, while the bytes allow.
  let pointKept = pointPass;
  for (const id of ranked) {
    if (!containing.has(id) || read.has(id)) continue;
    if ((await bytesFree(ctx)) < DOC_MAX_BYTES) {
      bind('transaction');
      pointKept = false;
      break;
    }
    await hydrate([id]);
  }
  const rank = new Map(ranked.map((id, i) => [id, i]));
  kept.sort((a, b) => (rank.get(a._id) ?? 0) - (rank.get(b._id) ?? 0));
  return {
    byId: new Map(kept.map((body) => [body._id, body])),
    truncated: bound !== null,
    bound,
    pointComplete: point !== undefined && (bound === null || pointKept),
    rowsRead,
  };
}

/** Whether `box` contains `p` (edges included). */
function contains(box: BBox, p: LatLng): boolean {
  return p.lat >= box.minLat && p.lat <= box.maxLat && p.lng >= box.minLng && p.lng <= box.maxLng;
}

/**
 * Meters per degree of latitude, as core's distances measure them (`distanceToPolygonMeters`' local
 * projection, on a 6,371,008.8 m sphere): a box drawn `r` meters around a coord at this scale holds
 * every point within `r` meters of it, by the same ruler the resolvers measure with.
 */
export const METERS_PER_DEG_LAT = (6_371_008.8 * Math.PI) / 180;

/** A coord lookup's answer: the bodies, how far the read reached, and what it vouches for. */
export interface NearCoord extends MeetingBodies {
  /** The coord the box was drawn around. */
  coord: LatLng;
  /** The box read. */
  box: BBox;
  /** The box's half-width in meters on its narrower axis: a buffer up to this lies inside it. */
  reachMeters: number;
}

/**
 * **Whether a coord lookup vouches for a pick** `pickMeters` from its coord (0 inside it; `null`
 * for no pick) under a `bufferMeters` rule: a complete read whose box holds the whole buffer
 * vouches for any answer, none included; a partial one only for a body containing the coord, and
 * only when every body containing the coord was read (no missed body could be smaller, or nearer).
 */
export function vouches(near: NearCoord, pickMeters: number | null, bufferMeters: number): boolean {
  // A hair of slack for the float round trip: a box drawn at exactly the buffer holds it.
  if (!near.truncated && bufferMeters <= near.reachMeters * (1 + 1e-9)) return true;
  return near.pointComplete && pickMeters === 0;
}

/**
 * **The body nearest `near.coord` within `bufferMeters`** (core's `nearestBodyForPoint`: inside
 * first, then nearest, then smallest), or `null` — and `sure`, whether the lookup vouches for that
 * answer ({@link vouches}). A caller resolving a skater's coordinate takes the body only when `sure`,
 * and otherwise takes its "no body" path: never a neighbor the partial read happened to reach.
 */
export function vouchedNearest(
  near: NearCoord,
  bufferMeters: number,
): { body: Doc<'waterBodies'> | null; sure: boolean } {
  const pick = nearestBodyForPoint(
    near.coord,
    [...near.byId.values()].map((b) => ({
      ref: b._id,
      polygon: b.polygon as unknown as Polygon | MultiPolygon,
      surfaceAreaSqM: b.surfaceAreaSqM ?? 0,
    })),
    bufferMeters,
  );
  const body = pick === null ? null : (near.byId.get(pick) ?? null);
  const meters =
    body === null
      ? null
      : distanceToPolygonMeters(near.coord, body.polygon as unknown as Polygon | MultiPolygon);
  return { body, sure: vouches(near, meters, bufferMeters) };
}

/**
 * Half-width (degrees) of the box searched around a coord, ~1.1 km — comfortably wider than the
 * `AUTOSELECT_BUFFER_M` parking-approach buffer the caller then measures against, so the ranking
 * step never has to reject a candidate the lookup should have offered it.
 */
const NEAR_COORD_MARGIN_DEG = 0.01;

/** Most bodies one coord's lookup keeps: the map's own viewport limit. */
const NEAR_COORD_LIMIT = 1000;

/**
 * The listed bodies worth testing a single coord against — the candidate lookup shared by
 * `resolveBodyForCoord` and the Phase 08 track resolver (D44).
 *
 * One small box, **no zoom cutoff** — a body you are standing on must be found however unprominent
 * it is. Read from the geo index since Ma214 (this file's read): every listed body whose box meets
 * the box, the box tested on each index row, so only those are read whole — where the map's cells,
 * which carry no box, read every body filed in a cell the box touched. When not `truncated`, every
 * listed body whose box meets, most prominent first (that read's answer wherever it was complete).
 * The coord's own cells are read first, so every body whose box contains it is kept
 * (`pointComplete`) unless the transaction itself is nearly spent. Bounded by what the transaction
 * has left: a caller making several lookups in one transaction passes `share` (the lookups it still
 * runs), and never throws on the read's account. **A `truncated` answer is not the nearest body
 * there is**: resolve through `vouchedNearest` (or `vouches`), and take the "no
 * body" path when it is not sure. Its predecessor needed
 * a second tier scanning every `isLarge` body (Champlain's centroid is nowhere near most of its
 * shoreline); a bbox-covering index makes size a non-issue, so that scan is gone.
 */
export async function listedBodiesNearCoord(
  ctx: QueryCtx,
  coord: { lat: number; lng: number },
  /**
   * How far from `coord` a body may be and still be a candidate, in meters.
   *
   * **Pass this whenever you know it.** Convex has no projection — reading a candidate reads its
   * whole document, `polygon` included — so the box's *area* is the read bill (every body whose
   * box meets it is read whole), and the default margin is ~1,113 m because that is what coord→lake
   * resolution needs. A caller testing 250 m that accepts the default reads **20× the area it
   * needs**; one testing 30 m reads **1,377×**.
   *
   * That is not hypothetical. A06d's parking pass ran 95,294 lookups on the default and spent
   * **104.95 GB of database I/O — 1.1 MB per lot** — enough to disable the deployment, because
   * Champlain's ~300 KB polygon was re-read for every lot within a kilometer of it.
   *
   * Safe to tighten to exactly the radius you test: the lookup matches on **bbox**
   * intersection, and a polygon within *r* of a point always has a bbox within *r* of it. Omit it
   * only when you genuinely want the resolution-grade net.
   */
  marginMeters?: number,
  /** How many lookups this transaction still runs, this one included. */
  opts: { share?: number } = {},
): Promise<NearCoord> {
  // Longitude degrees shrink with latitude, so the two axes are converted separately — a symmetric
  // degree margin is ~40% wider in latitude than longitude at 44°N, which is harmless when it is
  // generous and a missed body when it is tight.
  const latMargin =
    marginMeters === undefined ? NEAR_COORD_MARGIN_DEG : marginMeters / METERS_PER_DEG_LAT;
  const lngMargin =
    marginMeters === undefined
      ? NEAR_COORD_MARGIN_DEG
      : marginMeters / (METERS_PER_DEG_LAT * Math.max(0.1, Math.cos((coord.lat * Math.PI) / 180)));

  const box = {
    minLat: coord.lat - latMargin,
    maxLat: coord.lat + latMargin,
    minLng: coord.lng - lngMargin,
    maxLng: coord.lng + lngMargin,
  };
  const near = await listedBodiesMeetingBox(ctx, box, {
    limit: NEAR_COORD_LIMIT,
    point: coord,
    ...opts,
  });
  if (near.truncated) {
    // Never where: the point may be where somebody is standing (D535).
    console.warn(
      `listedBodiesNearCoord stopped early with ${near.byId.size} candidates (${near.bound}${near.pointComplete ? ', the bodies under it whole' : ''}); a nearer body may have been missed (A01, Ma214).`,
    );
  }
  const reachMeters =
    METERS_PER_DEG_LAT *
    Math.min(latMargin, lngMargin * Math.max(0.1, Math.cos((coord.lat * Math.PI) / 180)));
  return { ...near, coord, box, reachMeters };
}
