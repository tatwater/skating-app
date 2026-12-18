/**
 * **The geometry facts jobs** (B01-3b): recompute a body's touching bodies and places when they are
 * stale, in an action — the honest home for work whose cost grows with an outline (a query or a
 * mutation has one second; the largest dev lake's touching test alone took more). Reads go through
 * small internal queries, the answer through one mutation that keeps it only for the outline it was
 * computed for. See `lib/bodyGeo.ts`.
 *
 * ## After deploy, in order
 *
 * 1. `bodyGeo:seedAll` — marks every library body stale, paged and resumable.
 * 2. `bodyGeo:computeAll` — recomputes every stale body, chaining itself until none is left. Until a
 *    body is computed, its reads say `null` ("not computed").
 */

import {
  CRON_REPORT_MAX_LINES,
  type CronReport,
  type CronReportLine,
  countyKeyOfSubdivision,
  createReach,
  cronReportOf,
  GEOMETRY_COUNTS,
  type GeoColumn,
  type GeometryDriftKey,
  geoColumns,
  isUndefinedSubdivision,
  type Namesake,
  NEIGHBOR_TESTED,
  namesakeTells,
  REACH_PAD_DEG,
  rankNeighbors,
  townKindOf,
} from '@skating/core';
import { ConvexError, type ObjectType, v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import { kickMarks } from './geoWalk';
import { nextAttemptState } from './lib/attempts';
import {
  hasTownEntries,
  markGeoStale,
  namesakesOf,
  outlineStamp,
  PLACES_RULE,
  paddedBox,
  pinnedFactsFor,
  type TownCell,
  type TownColumn,
  touches,
  townCellPage,
  townColumnsOf,
} from './lib/bodyGeo';
import {
  type ShapeSync,
  shapeRowOf,
  syncWaterBodyShape,
  wouldSyncWaterBodyShape,
} from './lib/bodyShapes';
import type { FailingJob } from './lib/enums';
import { MARKS_RULE, MARKS_RULE_GEO, pinnedKeysOf, syncGeoPins } from './lib/geoMarks';
import { geoColumnV } from './lib/geoMarkValidators';
import { driftLapOf, walkRowOf, writeDriftLap } from './lib/geometryWalks';
import { markHolders } from './lib/geoStale';
import { isListed } from './lib/listing';
import { outlineRowFor, syncWaterBodyMapRow, wouldSyncWaterBodyMapRow } from './lib/mapRows';
import { ReadBudget, ROW_MAX, type Share, type WaveCost } from './lib/readBudget';
import {
  clearFailure,
  mirrorFailure,
  recordFailure as recordJobFailure,
} from './lib/recurringWork';
import { continuesHere } from './lib/sharedJobs';

type Geom = Polygon | MultiPolygon;
type Box = { minLat: number; minLng: number; maxLat: number; maxLng: number };
const boxV = v.object({
  minLat: v.number(),
  minLng: v.number(),
  maxLat: v.number(),
  maxLng: v.number(),
});

/** Above this many vertices a candidate's outline is not returned whole (only its samples count). */
const WHOLE_MAX_VERTICES = 20_000;
/** Town rows one cell may give, as `findContainingArea` reads them — past it the read throws. */
const AREA_CELL_CAP = 64;

// ── The reads the action makes ───────────────────────────────────────────────────────────────

/**
 * What the action needs of the body: its outline, box, stamp and place sample points — and its stale
 * mark as it stands now, so the store can tell a mark that arrives while the body is computed.
 */
export const inputs = internalQuery({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    const body = await ctx.db.get(waterBodyId);
    if (!body || body.dedupStatus === 'merged') return null;
    const facts = await ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
      .first();
    return {
      // The body's name, for the run's log line (B01-8i); never stored with the facts.
      name: body.name,
      stamp: outlineStamp(body),
      staleAt: facts?.staleAt ?? null,
      areasAt: await latestAreasMark(ctx),
      polygon: body.polygon,
      bbox: body.bbox,
      // Whether a cell index reaches it — what the global places mark still governs (D364).
      listed: isListed(body),
    };
  },
});

// ── The neighbor search over its own index (the geo index) ──────────────────────────────────

/** Column ranges one {@link geoCandidates} call reads at most. */
export const GEO_READ_COLUMNS = 400;
/** Index rows one {@link geoCandidates} call reads at most (about 150 bytes each). */
export const GEO_READ_ROWS = 2_000;
/** Rows one column read takes; a column holding more is paged on its own, across calls. */
export const GEO_COLUMN_ROWS = 256;

/** A body as the geo index returns it: its id and its box, from its cell row alone. */
export type GeoFound = { waterBodyId: Id<'waterBodies'>; bbox: Box };

/**
 * **One call's share of a search's column plan** over the geo index (`waterBodyGeoCells.by_cell`):
 * from the start of `columns` (a slice of core's `geoColumns` for the padded box), one index range a
 * column, until {@link GEO_READ_COLUMNS} ranges or {@link GEO_READ_ROWS} rows. Answers every row's
 * body and box (deduped by body), how many columns it finished (`done`), and `page` — a column to page
 * on: a column holding more than {@link GEO_COLUMN_ROWS} rows ends the call where it stands (`page:
 * ''`), and the next call reads it with this execution's one `.paginate()` from `page`, a page at a
 * time, as the mark walker does. **It never truncates**: the caller chains calls to the end of the plan
 * ({@link readGeoCandidates}). Nothing but the geo rows is read. `bytes` is what the call read.
 *
 * `columnRows` is a test seam (1 to {@link GEO_COLUMN_ROWS}).
 */
export const geoCandidates = internalQuery({
  args: {
    columns: v.array(geoColumnV),
    page: v.optional(v.string()),
    columnRows: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { columns, page, columnRows },
  ): Promise<{ bodies: GeoFound[]; done: number; page: string | null; bytes: number }> => {
    const take = seam(columnRows, GEO_COLUMN_ROWS);
    const plan = columns.slice(0, GEO_READ_COLUMNS);
    const found = new Map<string, GeoFound>();
    const keep = (rows: readonly Doc<'waterBodyGeoCells'>[]) => {
      for (const r of rows) {
        if (!found.has(r.waterBodyId)) {
          found.set(r.waterBodyId, { waterBodyId: r.waterBodyId, bbox: boxOf(r.bbox) });
        }
      }
    };
    const range = (c: GeoColumn) =>
      ctx.db
        .query('waterBodyGeoCells')
        .withIndex('by_cell', (q) => q.eq('z', c.z).eq('x', c.x).gte('y', c.minY).lte('y', c.maxY));
    const answer = async (done: number, next: string | null) => ({
      bodies: [...found.values()],
      done,
      page: next,
      bytes: (await ctx.meta.getTransactionMetrics()).bytesRead.used,
    });
    const head = plan[0];
    if (page !== undefined && head !== undefined) {
      // A crowded column, paged on its own: this execution's one paginated read, and its last.
      const res = await range(head).paginate({
        cursor: page === '' ? null : page,
        numItems: take,
      });
      keep(res.page);
      return answer(res.isDone ? 1 : 0, res.isDone ? null : res.continueCursor);
    }
    let rows = 0;
    for (const [k, c] of plan.entries()) {
      // The next column's read must fit the call's rows (the first always does).
      if (k > 0 && rows + take + 1 > GEO_READ_ROWS) return answer(k, null);
      const got = await range(c).take(take + 1);
      if (got.length > take) return answer(k, '');
      rows += got.length;
      keep(got);
    }
    return answer(plan.length, null);
  },
});

/** A box as plain numbers (a stored row's, less anything else it carries). */
function boxOf(b: Box): Box {
  return { minLat: b.minLat, minLng: b.minLng, maxLat: b.maxLat, maxLng: b.maxLng };
}

/**
 * **Every listed body whose cells cover `box`**, read from the geo index — {@link geoCandidates} chained
 * to the end of the box's column plan (core's `geoColumns`, every rung of `GEO_LADDER`). Complete:
 * every listed body whose box meets `box` is in it (theorem 1), and no call cuts a column short.
 * Answers the bodies by id, the calls it took and the bytes they read. Shared by the search and the
 * census, so the two read the same set.
 */
export async function readGeoCandidates(
  ctx: Pick<ActionCtx, 'runQuery'>,
  box: Box,
  { columnRows }: { columnRows?: number } = {},
): Promise<{ found: Map<string, GeoFound>; calls: number; bytes: number }> {
  const plan = geoColumns(box);
  const found = new Map<string, GeoFound>();
  let at = 0;
  let page: string | undefined;
  let calls = 0;
  let bytes = 0;
  while (at < plan.length) {
    const got = await ctx.runQuery(internal.bodyGeo.geoCandidates, {
      columns: plan.slice(at, at + GEO_READ_COLUMNS),
      ...(page === undefined ? {} : { page }),
      ...(columnRows === undefined ? {} : { columnRows }),
    });
    calls++;
    bytes += got.bytes;
    for (const b of got.bodies) if (!found.has(b.waterBodyId)) found.set(b.waterBodyId, b);
    // A call always moves on: it finishes a column, or starts or carries on paging one.
    if (got.done === 0 && got.page !== null && got.page === page) {
      throw new ConvexError('a geo candidates call did not move on');
    }
    at += got.done;
    page = got.page ?? undefined;
  }
  return { found, calls, bytes };
}

/**
 * **The tested candidates' shape rows** (D359) — name, stamp, kept ring and vertex count, a kilobyte
 * each, in `ids`' order; `null` for a body with none (unlisted or gone since the geo read). At most
 * {@link NEIGHBOR_TESTED} ids.
 */
export const testedShapes = internalQuery({
  args: { waterBodyIds: v.array(v.id('waterBodies')) },
  handler: async (ctx, { waterBodyIds }) => {
    if (waterBodyIds.length > NEIGHBOR_TESTED) {
      throw new ConvexError(`at most ${NEIGHBOR_TESTED} tested candidates`);
    }
    const rows = await Promise.all(waterBodyIds.map((id) => shapeRowOf(ctx, id)));
    return rows.map((r) =>
      r === null
        ? null
        : {
            name: r.name,
            stamp: r.stamp,
            ring: r.ring as [number, number][],
            vertexCount: r.vertexCount,
          },
    );
  },
});

/**
 * **A tested candidate's outline, from its `full` outline row** (B01-3x) — the body's outline and
 * nothing else of it, so a candidate's enrichment is never read. `null` with no row, or a row cut from
 * another outline than `stamp` (its stamp moved since its shape row was read): the action then fails
 * the attempt and mends the shape row.
 */
export const testedOutline = internalQuery({
  args: { waterBodyId: v.id('waterBodies'), stamp: v.string() },
  handler: async (ctx, { waterBodyId, stamp }) => {
    const row = await outlineRowFor(ctx, waterBodyId, 'full');
    if (row === null || row.stamp !== stamp) return null;
    return row.polygon;
  },
});

/**
 * **Whether a tested candidate's shape row says what its body says** (D359) — the body read whole,
 * nothing written: the read-only check's own test ({@link checkStored}), which a computation leaves to
 * the drift repair. The shape row and the `full` outline row are written together by one writer, so
 * {@link testedOutline} finds a stamp that moved between the two reads but never a write that skipped
 * the writer; only the body itself does.
 */
export const testedInStep = internalQuery({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    const body = await ctx.db.get(waterBodyId);
    const listed = body !== null && isListed(body) ? body : null;
    return (await wouldSyncWaterBodyShape(ctx, waterBodyId, listed)) === 'same';
  },
});

/**
 * Cells one town candidates page covers at most. Read a column at a time since B01-3p, so a page of
 * this many cells makes one call a column it meets (a few dozen to a few hundred), not one a cell.
 */
export const CANDIDATE_CELL_READS = 2_000;
/**
 * Cell rows (every level) one column read takes. A column that fills it is read again a cell at a
 * time, exactly as before B01-3p, so no cap ever cuts a column short.
 */
export const COLUMN_ROWS = 256;
/** A cell read's rows: one past {@link AREA_CELL_CAP}, to know a cell holds more. */
const CELL_TAKE = AREA_CELL_CAP + 1;
/**
 * Town boundaries one page reads. A boundary's polygon is uncapped, so each is charged at a whole
 * document (1 MiB): the read budget's twelve MiB (`lib/readBudget`, `TX_BUDGET`) holds eleven. The
 * real rows run to 98 KB on dev, so a page is in fact about a megabyte.
 */
export const TOWN_PAGE = 11;
/** County rows one page reads — charged as {@link TOWN_PAGE}'s are. */
export const COUNTY_PAGE = 11;

const cursorV = v.object({ z: v.number(), i: v.number() });

/**
 * **Every town whose cells meet `box`**, a page at a time: the town rows of each ladder rung's cells
 * covering the box, from `from` (a rung and a cell's place in its range) for at most
 * {@link CANDIDATE_CELL_READS} cells, with where to go on (`next: null` at the end). A town is indexed
 * by its bounding box, so every town whose box meets the body's padded box is a candidate. A cell holding
 * more rows than {@link AREA_CELL_CAP} throws rather than answer short.
 *
 * **Read by column, in waves** (B01-3p). Until B01-3p the page read its cells one after another, one
 * call each — up to 2,000 round trips, the 1.47 s measured on dev. Now each column of the page's cells
 * is one `by_cell` range (`townColumnsOf`) — every level's rows, of which the town rows are kept — and
 * the columns are read concurrently in {@link ReadBudget.waves}. A column that fills
 * {@link COLUMN_ROWS} is read again cell by cell, as before. The ids come back in the order the cell
 * walk always gave them, so the page is the same page. Should the budget run out (never on real
 * data), the page ends at its first unread cell and `next` starts there. `calls` and `waves` are what
 * the page spent, for the cost tests. `pageCells` and `columnRows` are test seams.
 */
export const townCandidates = internalQuery({
  args: {
    box: boxV,
    from: v.optional(cursorV),
    pageCells: v.optional(v.number()),
    columnRows: v.optional(v.number()),
  },
  handler: async (ctx, { box, from, pageCells, columnRows }) =>
    townCandidatesPage(ctx, box, from, {
      pageCells: seam(pageCells, CANDIDATE_CELL_READS),
      columnRows: seam(columnRows, COLUMN_ROWS),
    }),
});

/** A test seam's value: a whole number from 1 to `max`, else `max`. */
function seam(n: number | undefined, max: number): number {
  return n !== undefined && Number.isFinite(n) ? Math.min(max, Math.max(1, Math.floor(n))) : max;
}

/** One page of town candidates — {@link townCandidates}' work: its cells planned, then settled. */
export async function townCandidatesPage(
  ctx: QueryCtx,
  box: Box,
  from: { z: number; i: number } | undefined,
  opts: { pageCells: number; columnRows: number },
): Promise<TownPage> {
  const { cells, next: planned } = townCellPage(box, from, opts.pageCells);
  return settleTownPage(cells, planned, opts.columnRows, {
    column: (c, n) =>
      ctx.db
        .query('adminAreaCells')
        .withIndex('by_cell', (q) => q.eq('z', c.z).eq('x', c.x).gte('y', c.minY).lte('y', c.maxY))
        .take(n),
    cell: ({ z, x, y }, n) =>
      ctx.db
        .query('adminAreaCells')
        .withIndex('by_cell', (q) => q.eq('z', z).eq('x', x).eq('y', y).eq('level', 'town'))
        .take(n),
  });
}

/** A town candidates page's answer. */
export type TownPage = {
  ids: Id<'adminAreas'>[];
  next: { z: number; i: number } | null;
  calls: number;
  waves: number;
};

/** A cell index row as a column read returns it: its row, its level, its boundary. */
export type TownColumnRow = { y: number; level: string; adminAreaId: Id<'adminAreas'> };

/** The two reads a page makes of the cell index: a column's rows (every level), a cell's town rows. */
export interface TownCellReads {
  column(c: TownColumn, n: number): Promise<TownColumnRow[]>;
  cell(c: TownCell, n: number): Promise<{ adminAreaId: Id<'adminAreas'> }[]>;
}

/**
 * **Settle a page's cells**: read them by column, a full column again by cell, and answer the ids in
 * the cell walk's order with where the next page starts. The reads are `io`'s and the budget is
 * `reads` (a fresh transaction's unless a test hands a smaller one).
 */
export async function settleTownPage(
  cells: readonly TownCell[],
  planned: { z: number; i: number } | null,
  columnRows: number,
  io: TownCellReads,
  reads: ReadBudget = new ReadBudget(),
): Promise<TownPage> {
  // Each cell's town rows by its page index, as one cell read returns them.
  const townsOf = new Map<number, Id<'adminAreas'>[]>();
  // The first page index left unread when the budget ran out; the page ends there.
  let cut = cells.length;
  let calls = 0;
  let waves = 0;
  const counted = <R>(run: () => Promise<R>): Promise<R> => {
    calls++;
    return run();
  };
  // Every item of a wave starts before any settles, and the next wave waits for them all: an item
  // started with none in flight opens a wave.
  let inFlight = 0;
  const wave = <T, R>(
    items: readonly T[],
    cost: WaveCost,
    run: (item: T, share: Share) => Promise<R>,
  ): Promise<(R | typeof OVERFLOW)[]> =>
    reads.waves<T, R | typeof OVERFLOW>(
      items,
      () => cost,
      async (item, share) => {
        if (inFlight === 0) waves++;
        inFlight++;
        try {
          return await run(item, share);
        } finally {
          inFlight--;
        }
      },
      () => OVERFLOW,
    );

  const columns = townColumnsOf(cells);
  const columnCost = {
    bytes: columnRows * ROW_MAX.areaCell,
    reads: 1,
    docs: columnRows,
  };
  const cellCost = { bytes: CELL_TAKE * ROW_MAX.areaCell, reads: 1, docs: CELL_TAKE };
  const full: TownColumn[] = [];
  const settleColumn = (c: TownColumn, answer: readonly TownColumnRow[]) => {
    if (answer.length >= columnRows) {
      // Full: it may hold more rows than it returned, so its cells are read one at a time.
      full.push(c);
      return;
    }
    const byRow = new Map<number, Id<'adminAreas'>[]>();
    for (const row of answer) {
      if (row.level !== 'town') continue;
      const list = byRow.get(row.y);
      if (list === undefined) byRow.set(row.y, [row.adminAreaId]);
      else list.push(row.adminAreaId);
    }
    for (const index of c.cells) townsOf.set(index, byRow.get((cells[index] as TownCell).y) ?? []);
  };

  // **The first cell first** (Greptile on #143). Its column, and that column's own read of it if the
  // column is full, are held back before the other columns can spend — else they could spend all of
  // the budget, the first cell's read be refused, and the page end where it began. So every page
  // settles its first cell and its cursor moves on; a budget too small for that throws
  // `CannotAdvance` here, on the first call. Read alongside the other columns' first wave.
  const head = columns[0];
  let first: Promise<void> = Promise.resolve();
  // The head's reads one after another (its column, then perhaps its first cell), for `waves`.
  let headRounds = 0;
  if (head !== undefined) {
    reads.reserveFirst({
      bytes: columnCost.bytes + cellCost.bytes,
      reads: 2,
      docs: columnCost.docs + cellCost.docs,
    });
    first = (async () => {
      headRounds = 1;
      settleColumn(head, await counted(() => io.column(head, columnRows)));
      const own = head.first;
      if (!townsOf.has(own)) {
        headRounds = 2;
        const towns = await counted(() => io.cell(cells[own] as TownCell, CELL_TAKE));
        townsOf.set(
          own,
          towns.map((row) => row.adminAreaId),
        );
      }
    })();
  }
  const rest = columns.slice(1);
  // Settled together, not raced: a head that fails while the other columns are in flight is not an
  // unhandled rejection, and a column that fails leaves no head read running past the page. The
  // head's failure first, as it would be were it the first item of the columns' wave.
  const [headRead, columnRead] = await Promise.allSettled([
    first,
    wave(rest, columnCost, async (c, share) =>
      counted(() => share.take('areaCell', columnRows, () => io.column(c, columnRows))),
    ),
  ]);
  if (headRead.status === 'rejected') throw headRead.reason;
  if (columnRead.status === 'rejected') throw columnRead.reason;
  const columnAnswers = columnRead.value;
  // The head read beside the columns' waves: the rounds before the cells' wave are the longer run.
  waves = Math.max(waves, headRounds);
  for (const [k, answer] of columnAnswers.entries()) {
    const c = rest[k] as TownColumn;
    if (answer === OVERFLOW) cut = Math.min(cut, c.first);
    else settleColumn(c, answer);
  }

  // Every full column's cells but one already read (the first cell, on what was held for it).
  const lone = full
    .flatMap((c) => c.cells)
    .filter((index) => index < cut && !townsOf.has(index))
    .sort((a, b) => a - b);
  const cellAnswers = await wave(lone, cellCost, async (index, share) => {
    return counted(() =>
      share.take('areaCell', CELL_TAKE, () => io.cell(cells[index] as TownCell, CELL_TAKE)),
    );
  });
  for (const [k, answer] of cellAnswers.entries()) {
    const index = lone[k] as number;
    if (answer === OVERFLOW) cut = Math.min(cut, index);
    else
      townsOf.set(
        index,
        answer.map((row) => row.adminAreaId),
      );
  }

  // The ids in the cell walk's order, and a cell over its cap throws where the walk would have.
  const ids = new Set<Id<'adminAreas'>>();
  for (let index = 0; index < cut; index++) {
    const towns = townsOf.get(index) ?? [];
    if (towns.length > AREA_CELL_CAP) {
      const { z } = cells[index] as TownCell;
      throw new ConvexError(`a town cell holds more than ${AREA_CELL_CAP} rows (z ${z})`);
    }
    for (const id of towns) ids.add(id);
  }
  const stop = cells[cut];
  return {
    ids: [...ids],
    next: stop === undefined ? planned : { z: stop.z, i: stop.i },
    calls,
    waves,
  };
}

/** What {@link ReadBudget.waves} answers for an item the budget could not reach. */
const OVERFLOW = Symbol('overflow');

/** One page of candidate towns, whole — at most {@link TOWN_PAGE}; a row gone or not a town is left out. */
export const townPage = internalQuery({
  args: { ids: v.array(v.id('adminAreas')) },
  handler: async (ctx, { ids }) => {
    if (ids.length > TOWN_PAGE) throw new ConvexError(`at most ${TOWN_PAGE} towns a page`);
    // Read together (B01-3p), kept in the order asked.
    const rows = await Promise.all(ids.map((id) => ctx.db.get(id)));
    const out: {
      id: Id<'adminAreas'>;
      name: string;
      state: string;
      externalId: string;
      fullName?: string;
      polygon: unknown;
    }[] = [];
    for (const a of rows) {
      if (a === null || a.level !== 'town') continue;
      out.push({
        id: a._id,
        name: a.name,
        state: a.state,
        externalId: a.externalId,
        ...(a.fullName !== undefined ? { fullName: a.fullName } : {}),
        polygon: a.polygon,
      });
    }
    return out;
  },
});

/**
 * A town name's subdivisions in its state, with their kinds (B01-3l, B01-3m, B01-3p) — `namesakesOf`
 * on `by_level_state_name`. What decides what tells a town from them: its kind ("Plattsburgh
 * (city)") where a kind does, its county ("Clinton (Clinton County)") where it can't. One name a
 * query: each reads up to {@link NAMESAKES_READ} whole boundaries, each charged at a whole document,
 * so a second name would not fit the read budget's twelve (the one-name array before B01-3p was
 * this, in a list's clothes).
 */
export const townNamesShared = internalQuery({
  args: { state: v.string(), name: v.string() },
  handler: async (ctx, { state, name }): Promise<Namesake[]> => namesakesOf(ctx, state, name),
});

/** Counties by their boundary key (`tiger/<GEOID>`) — at most {@link COUNTY_PAGE}; one not loaded is left out. */
export const countyPage = internalQuery({
  args: { keys: v.array(v.string()) },
  handler: async (ctx, { keys }) => {
    if (keys.length > COUNTY_PAGE) throw new ConvexError(`at most ${COUNTY_PAGE} counties a page`);
    // Read together (B01-3p), kept in the order asked.
    const rows = await Promise.all(
      keys.map((key) =>
        ctx.db
          .query('adminAreas')
          .withIndex('by_external_id', (q) => q.eq('externalId', key))
          .first(),
      ),
    );
    const out: { key: string; name: string }[] = [];
    for (const [k, row] of rows.entries()) {
      if (row !== null && row.level === 'county')
        out.push({ key: keys[k] as string, name: row.name });
    }
    return out;
  },
});

// ── The pure work the action does ────────────────────────────────────────────────────────────

/** A town the rule placed the body in, as {@link townPage} returned it (its polygon no longer needed). */
export type ReachedTown = {
  id: Id<'adminAreas'>;
  name: string;
  state: string;
  externalId: string;
  /** TIGER's full name ("Plattsburgh city"), when the boundary carries one (B01-3l). */
  fullName?: string;
  /** The loaded subdivisions of its state sharing its name, with their kinds (itself among them). */
  namesakes?: Namesake[];
};

/** A town entry as the facts store it: keyed by its boundary, its kind when its name is shared. */
export type TownEntry = {
  name: string;
  state: string;
  id: Id<'adminAreas'>;
  kind?: string;
  /** Its county, where a namesake of its kind needs it to be told apart (B01-3m). */
  inCounty?: string;
};

/**
 * **The places a body lies in, from the towns holding its shoreline** (D266, `@skating/core`'s
 * `createReach`) — one rule for its towns, counties and states. `reached` is the rule's answer in its
 * order (the town holding the most shore first). A "County subdivisions not defined" water unit is
 * not a town and is never listed as one, but its county and state count. Counties follow from each
 * town's GEOID (`countyNames` by county key), states from the towns. Empty lists for a body in no
 * loaded town — computed and in none, which the reads tell from "not computed".
 */
export function placesFrom(
  reached: readonly ReachedTown[],
  countyNames: ReadonlyMap<string, string>,
): {
  towns: string[];
  townStates: string[];
  townIds: Id<'adminAreas'>[];
  townEntries: TownEntry[];
  counties: string[];
  states: string[];
} {
  const towns: string[] = [];
  // Each town's state, in the same order (B01-3c): a border lake's towns are in two states.
  const townStates: string[] = [];
  const townIds: Id<'adminAreas'>[] = [];
  // Keyed by boundary (B01-3l), never by name: Plattsburgh the town and Plattsburgh the city are two,
  // and so are a border lake's Franklin, VT and Franklin, NH. A name a state's subdivisions share
  // carries its kind, read from TIGER's full name, for the label (`townLabel`). `towns` stays keyed
  // on the name alone, as the pages written before read it.
  const townEntries: TownEntry[] = [];
  const counties: string[] = [];
  const states = new Set<string>();
  for (const area of reached) {
    states.add(area.state);
    const countyKey = countyKeyOfSubdivision(area.externalId);
    const county = countyKey === null ? undefined : countyNames.get(countyKey);
    if (county !== undefined && !counties.includes(county)) counties.push(county);
    if (isUndefinedSubdivision(area.externalId)) continue;
    if (!townEntries.some((e) => e.id === area.id)) {
      const own = townKindOf(area.name, area.fullName);
      const tells = namesakeTells(area.id, own ?? '', area.namesakes ?? []);
      const kind = tells.kind ? own : undefined;
      const inCounty = tells.county ? county : undefined;
      townEntries.push({
        name: area.name,
        state: area.state,
        id: area.id,
        ...(kind !== undefined ? { kind } : {}),
        ...(inCounty !== undefined ? { inCounty } : {}),
      });
    }
    if (!towns.includes(area.name)) {
      towns.push(area.name);
      townStates.push(area.state);
      townIds.push(area.id);
    }
  }
  return { towns, townStates, townIds, townEntries, counties, states: [...states].sort() };
}

/** Whether a candidates page's `next` is past where it started (a rung later, or a cell on). */
export function movedOn(
  from: { z: number; i: number } | undefined,
  next: { z: number; i: number },
): boolean {
  return from === undefined || next.z > from.z || (next.z === from.z && next.i > from.i);
}

/**
 * **A run's namesake reads, each name once** (B01-3p). A recompute asked `townNamesShared` for every
 * name of every body it computed, so a town on the shore of thirty ponds was read thirty times, eight
 * boundary polygons a time at most. One run (`computeDue`) now asks each name once and its bodies
 * share the answer — in flight too, so two bodies computed together wait on one read. Keyed by the
 * places-layer mark the body's inputs were read under (`areasAt`): a load that moves the layer moves
 * the mark, so a body computed after it reads afresh. A re-load that only adds full names moves no
 * mark, and its follow-up, `seedAll`, may mark bodies a run already in flight then takes — so a held
 * read is shared only with a body marked stale before that read started (`markedAt`, the body's
 * `staleAt`); a body marked since reads afresh, and the fresh read is held from then on. A read that
 * fails is forgotten, so the next body asks again.
 */
export class NamesakeReads {
  private readonly held = new Map<string, { since: number; read: Promise<Namesake[]> }>();
  /** Reads made, for the tests. */
  reads = 0;

  of(
    ctx: ActionCtx,
    areasAt: number,
    state: string,
    name: string,
    markedAt: number | null = null,
  ): Promise<Namesake[]> {
    const key = JSON.stringify([areasAt, state, name]);
    const held = this.held.get(key);
    if (held !== undefined && (markedAt === null || held.since >= markedAt)) return held.read;
    this.reads++;
    const entry = {
      since: Date.now(),
      read: ctx.runQuery(internal.bodyGeo.townNamesShared, { state, name }),
    };
    this.held.set(key, entry);
    entry.read.catch(() => {
      if (this.held.get(key) === entry) this.held.delete(key);
    });
    return entry.read;
  }
}

/**
 * **Which loaded towns hold this body's shoreline**, read and tested a page at a time: the candidates
 * by cell (paged, each page must move on), the towns {@link TOWN_PAGE} at a time into one run of the
 * rule, then the counties of the towns it placed the body in. Nothing here holds more than one page of town
 * polygons at once.
 */
async function computePlaces(
  ctx: ActionCtx,
  geom: Geom,
  bbox: Box,
  names: NamesakeReads,
  areasAt: number,
  staleAt: number | null,
): Promise<ReturnType<typeof placesFrom>> {
  const box = {
    minLat: bbox.minLat - REACH_PAD_DEG,
    maxLat: bbox.maxLat + REACH_PAD_DEG,
    minLng: bbox.minLng - REACH_PAD_DEG,
    maxLng: bbox.maxLng + REACH_PAD_DEG,
  };
  const ids: Id<'adminAreas'>[] = [];
  const seen = new Set<string>();
  let from: { z: number; i: number } | undefined;
  for (;;) {
    const page: { ids: Id<'adminAreas'>[]; next: { z: number; i: number } | null } =
      await ctx.runQuery(internal.bodyGeo.townCandidates, { box, ...(from ? { from } : {}) });
    for (const id of page.ids) {
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    if (page.next === null) break;
    // A page that hands back where it started would loop for ever: fail the body instead.
    if (!movedOn(from, page.next)) throw new Error('town candidates made no progress');
    from = page.next;
  }
  const run = createReach(geom);
  const byId = new Map<string, ReachedTown>();
  for (let k = 0; k < ids.length; k += TOWN_PAGE) {
    const rows = await ctx.runQuery(internal.bodyGeo.townPage, {
      ids: ids.slice(k, k + TOWN_PAGE),
    });
    run.add(rows.map((r) => ({ id: r.id, polygon: r.polygon as Geom })));
    for (const { polygon: _, ...town } of rows) byId.set(town.id, town);
  }
  const reached = run.result().ids.map((id) => byId.get(id) as ReachedTown);
  // Whether each reached town's name is shared in its state (B01-3l): each name asked once, and only
  // of a listed town whose full name gives a kind — with none there is nothing to show, so its
  // boundary reads would be wasted (every town, before the full names load). The run's names are
  // shared across its bodies (`names`, B01-3p): a town on the shore of thirty ponds is read once.
  const nameKey = (t: { state: string; name: string }) => JSON.stringify([t.state, t.name]);
  const asks = [
    ...new Map(
      reached
        .filter(
          (t) =>
            !isUndefinedSubdivision(t.externalId) && townKindOf(t.name, t.fullName) !== undefined,
        )
        .map((t) => [nameKey(t), { state: t.state, name: t.name }] as const),
    ).values(),
  ];
  const lists = await Promise.all(
    asks.map((t) => names.of(ctx, areasAt, t.state, t.name, staleAt)),
  );
  const sharedNames = new Map(asks.map((t, i) => [nameKey(t), lists[i] as Namesake[]]));
  for (const t of reached) {
    const namesakes = sharedNames.get(nameKey(t));
    if (namesakes !== undefined) t.namesakes = namesakes;
  }
  const keys = [
    ...new Set(
      reached
        .map((t) => countyKeyOfSubdivision(t.externalId))
        .filter((k): k is string => k !== null),
    ),
  ];
  const countyNames = new Map<string, string>();
  for (let k = 0; k < keys.length; k += COUNTY_PAGE) {
    for (const c of await ctx.runQuery(internal.bodyGeo.countyPage, {
      keys: keys.slice(k, k + COUNTY_PAGE),
    })) {
      countyNames.set(c.key, c.name);
    }
  }
  return placesFrom(reached, countyNames);
}

// ── The write ────────────────────────────────────────────────────────────────────────────────

const neighborV = v.object({
  waterBodyId: v.id('waterBodies'),
  name: v.string(),
  ring: v.array(v.array(v.number())),
  stamp: v.string(),
});

/** The newest places-layer mark (`geoInputMarks`), or 0 when the layer never changed since. */
export async function latestAreasMark(ctx: QueryCtx): Promise<number> {
  const mark = await ctx.db
    .query('geoInputMarks')
    .withIndex('by_input_at', (q) => q.eq('input', 'adminAreas'))
    .order('desc')
    .first();
  return mark?.at ?? 0;
}

/** Holders `markHolders` marks inline (`lib/geoStale.ts`). */
export { FANOUT_INLINE } from './lib/geoStale';

/** Holders one {@link fanOut} page marks. */
const FANOUT_PAGE = 200;
/**
 * The most links one body holds — one a neighbor, and a body holds at most the candidates its search
 * tests ({@link NEIGHBOR_TESTED}). (Twelve before the neighbor index; a row stored then holds fewer.)
 */
const LINKS_PER_BODY = NEIGHBOR_TESTED;

/** One page of a fan-out too wide to mark inline, chaining to the end. */
export const fanOut = internalMutation({
  args: { neighborId: v.id('waterBodies'), cursor: v.optional(v.string()) },
  handler: async (ctx, { neighborId, cursor }) => {
    const page = await ctx.db
      .query('bodyGeoLinks')
      .withIndex('by_neighbor', (q) => q.eq('neighborId', neighborId))
      .paginate({ cursor: cursor ?? null, numItems: FANOUT_PAGE });
    await markGeoStale(
      ctx,
      page.page.map((l) => l.waterBodyId),
    );
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.bodyGeo.fanOut, {
        neighborId,
        cursor: page.continueCursor,
      });
    }
    return { marked: page.page.length, isDone: page.isDone };
  },
});

/** Replace a body's links with the neighbors it now holds (at most {@link NEIGHBOR_TESTED}). */
async function writeLinks(
  ctx: MutationCtx,
  holder: Id<'waterBodies'>,
  neighbors: readonly { waterBodyId: Id<'waterBodies'>; stamp: string }[],
) {
  const old = await ctx.db
    .query('bodyGeoLinks')
    .withIndex('by_holder', (q) => q.eq('waterBodyId', holder))
    .take(LINKS_PER_BODY);
  const want = new Map(neighbors.map((n) => [n.waterBodyId as string, n.stamp]));
  for (const link of old) {
    if (want.get(link.neighborId) === link.neighborStamp) want.delete(link.neighborId);
    else await ctx.db.delete(link._id);
  }
  for (const [neighborId, neighborStamp] of want) {
    await ctx.db.insert('bodyGeoLinks', {
      waterBodyId: holder,
      neighborId: neighborId as Id<'waterBodies'>,
      neighborStamp,
    });
  }
}

/**
 * Store a body's computed facts — only if the outline they were computed for is still its own (else
 * it stays stale for the next run). A body whose relation to this one moved (newly touching, or no
 * longer) is marked stale, so the relation is kept on both sides. A mark that arrived after the inputs
 * were read (`staleAt` moved past the one they saw) keeps the body stale: the answer is stored and the
 * next run recomputes it. A body gone or merged loses its facts. Clears its attempts (progress).
 */
export const store = internalMutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    stamp: v.string(),
    /** The stale mark the inputs were read under (`inputs.staleAt`); `null` when there was none. */
    staleAt: v.union(v.number(), v.null()),
    neighbors: v.array(neighborV),
    neighborsCapped: v.boolean(),
    towns: v.array(v.string()),
    /** Each town's state, in `towns`' order. */
    townStates: v.optional(v.array(v.string())),
    /** Each town's boundary, in `towns`' order. */
    townIds: v.optional(v.array(v.id('adminAreas'))),
    /** The towns keyed by boundary, each with its kind when its name is shared (B01-3l). */
    townEntries: v.optional(
      v.array(
        v.object({
          name: v.string(),
          state: v.string(),
          id: v.id('adminAreas'),
          kind: v.optional(v.string()),
          /** Its county, where a namesake of its kind needs it told apart (B01-3m). */
          inCounty: v.optional(v.string()),
        }),
      ),
    ),
    counties: v.array(v.string()),
    states: v.array(v.string()),
    /** The places-layer mark the places were computed under (`inputs.areasAt`). */
    areasAt: v.number(),
    /**
     * The marking rule the answer was computed under (`Computed.marksV`): `MARKS_RULE_GEO`, the search
     * over the geo index — the only search since the narrow (Ma213). Absent for a gone body's store; an
     * answer stored without it is kept stale.
     */
    marksV: v.optional(v.literal(MARKS_RULE_GEO)),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', args.waterBodyId))
      .first();
    const body = await ctx.db.get(args.waterBodyId);
    if (!body || body.dedupStatus === 'merged') {
      if (row) {
        await markGeoStale(
          ctx,
          (row.neighbors ?? []).map((n) => n.waterBodyId),
          now,
        );
        await ctx.db.delete(row._id);
      }
      // Gone: its links go, and every body holding its outline drops it on recompute. Its failures
      // go too — no walk visits a body with no facts row or library row again, so a drift check or
      // a missing-row probe that failed on it would otherwise be counted by Machinery forever.
      await writeLinks(ctx, args.waterBodyId, []);
      await syncGeoPins(ctx, args.waterBodyId, []);
      for (const job of ['bodyGeo', 'geoDrift', 'geoMissing'] as const) {
        await clearFailure(ctx, job, args.waterBodyId);
      }
      await markHolders(ctx, args.waterBodyId, now);
      return { stored: false };
    }
    if (outlineStamp(body) !== args.stamp) return { stored: false };
    const before = new Set((row?.neighbors ?? []).map((n) => n.waterBodyId as string));
    const after = new Set(args.neighbors.map((n) => n.waterBodyId as string));
    const moved = [...before, ...after].filter((id) => before.has(id) !== after.has(id));
    const clear = nextAttemptState(row ?? {}, { kind: 'progress' }, now) ?? {};
    if (row?.attempts !== undefined || row?.parkedAt !== undefined) {
      await clearFailure(ctx, 'bodyGeo', args.waterBodyId);
    }
    // Marked again while this was computed: an outline or a neighbor's relation moved since the
    // inputs were read, so this answer may already be behind — kept stale for the next run. So is one
    // that names no rule.
    const marksV = args.marksV ?? MARKS_RULE;
    const markedSince =
      row?.staleAt !== undefined && (args.staleAt === null || row.staleAt > args.staleAt)
        ? row.staleAt
        : marksV !== MARKS_RULE_GEO || (await neighborsMovedSince(ctx, args.neighbors))
          ? now
          : undefined;
    const pinned = await pinnedFactsFor(ctx, body.moderatorTownKeys ?? []);
    const fields = {
      staleAt: markedSince,
      computedAt: now,
      checkedAt: now,
      areasAt: args.areasAt,
      placesRule: PLACES_RULE,
      marksV,
      stamp: args.stamp,
      neighbors: args.neighbors,
      neighborsCapped: args.neighborsCapped,
      towns: args.towns,
      townStates: args.townStates ?? [],
      townIds: args.townIds ?? [],
      townEntries: args.townEntries ?? [],
      // A moderator's pinned towns, rebuilt from the body's pins as they stand now (B01-3g).
      ...pinned,
      counties: args.counties,
      states: args.states,
      ...clear,
    };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert('bodyGeoFacts', { waterBodyId: args.waterBodyId, ...fields });
    await writeLinks(ctx, args.waterBodyId, args.neighbors);
    // The pinned towns by key, so a boundary change far away finds this body (D364).
    await syncGeoPins(ctx, args.waterBodyId, pinnedKeysOf(pinned));
    // Its outline changed since its last answer: every body that holds a copy of it is behind. Only
    // this body's own stamp moving fans out, so a holder's recompute (its stamp unchanged) ends there.
    if (row?.stamp !== undefined && row.stamp !== args.stamp) {
      await markHolders(ctx, args.waterBodyId, now);
    }
    // A neighbor whose relation moved is recomputed — unless it is gone or merged away, which has
    // no facts to keep (marking it would leave a stale row no computation clears).
    // Read together (B01-3p), the order kept: up to twice the tested count (`NEIGHBOR_TESTED` held
    // before and after), so each is its shape row first — a kilobyte, and a listed body is live and
    // unmerged — and the whole body only where it has none (unlisted, or gone).
    const ids = moved as Id<'waterBodies'>[];
    const shapes = await Promise.all(ids.map((id) => shapeRowOf(ctx, id)));
    const others = await Promise.all(ids.map((id, k) => (shapes[k] ? true : ctx.db.get(id))));
    const live = ids.filter((_, k) => {
      const other = others[k];
      return (
        other === true || (other !== null && other !== undefined && other.dedupStatus !== 'merged')
      );
    });
    await markGeoStale(ctx, live, now);
    return { stored: true };
  },
});

/**
 * **Whether a neighbor the answer holds moved while it was computed** (D364, Greptile on #208): renamed,
 * reshaped or unlisted after the computation read it but before this store — a holder's mark finds
 * only bodies whose links are stored, and this one's are not yet. Each held neighbor's shape row (a
 * kilobyte; the body itself only where it has none) against the name and stamp the answer carries.
 * Read in the store's own transaction, so a rename either lands before this read (seen here) or after
 * the links are written (its holder mark finds them).
 */
async function neighborsMovedSince(
  ctx: MutationCtx,
  neighbors: readonly { waterBodyId: Id<'waterBodies'>; name: string; stamp: string }[],
): Promise<boolean> {
  const rows = await Promise.all(neighbors.map((n) => shapeRowOf(ctx, n.waterBodyId)));
  for (const [k, n] of neighbors.entries()) {
    const shape = rows[k];
    if (shape !== null && shape !== undefined) {
      if (shape.name !== n.name || shape.stamp !== n.stamp) return true;
      continue;
    }
    const body = await ctx.db.get(n.waterBodyId);
    if (
      body === null ||
      !isListed(body) ||
      body.name !== n.name ||
      outlineStamp(body) !== n.stamp
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Record a failed computation (`lib/attempts.ts`): one more attempt, its class, parked at the last.
 * Answers whether this failure is the one that parked the body (`parked`: the run's count, B01-8i) —
 * never for a body already parked, which the daily retry only re-stamps.
 */
export const recordFailure = internalMutation({
  args: { waterBodyId: v.id('waterBodies'), errorClass: v.string(), byDailyRetry: v.boolean() },
  handler: async (ctx, { waterBodyId, errorClass, byDailyRetry }): Promise<{ parked: boolean }> => {
    const row = await ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
      .first();
    if (!row) return { parked: false };
    const now = Date.now();
    const next = nextAttemptState(
      row,
      { kind: 'failed', errorClass, ...(byDailyRetry ? { byDailyRetry } : {}) },
      now,
    );
    if (next) {
      await ctx.db.patch(row._id, next);
      // Mirrored for Machinery's health read, which counts small rows only (B01-3c, D258).
      await mirrorFailure(ctx, 'bodyGeo', waterBodyId, next, now);
    }
    return { parked: row.parkedAt === undefined && next?.parkedAt !== undefined };
  },
});

// ── The runs ─────────────────────────────────────────────────────────────────────────────────

/** Bodies due: unparked and stale, oldest first — or, for the daily retry, parked ones. */
export const due = internalQuery({
  args: { limit: v.number(), parked: v.boolean() },
  handler: async (ctx, { limit, parked }) => {
    const n = Math.min(200, Math.max(1, Math.floor(limit)));
    const rows = parked
      ? await ctx.db
          .query('bodyGeoFacts')
          .withIndex('by_parked', (q) => q.gt('parkedAt', 0))
          .take(n)
      : await ctx.db
          .query('bodyGeoFacts')
          .withIndex('by_parked_stale', (q) => q.eq('parkedAt', undefined).gt('staleAt', 0))
          .take(n);
    return rows.map((r) => r.waterBodyId);
  },
});

/** A body's facts as computed, before they are stored — what `store` takes, less the body's id. */
type Computed = {
  /** The body's name, for the run's log (B01-8i): stripped before the store, never compared. */
  name: string;
  stamp: string;
  staleAt: number | null;
  areasAt: number;
  /** Whether the body is listed (`inputs.listed`) — for the check; the store reads the body. */
  listed: boolean;
  /** The marking rule the answer was computed under: the geo index's. */
  marksV: typeof MARKS_RULE_GEO;
  neighbors: {
    waterBodyId: Id<'waterBodies'>;
    name: string;
    ring: [number, number][];
    stamp: string;
  }[];
  neighborsCapped: boolean;
} & ReturnType<typeof placesFrom>;

/**
 * **Compute one body's facts in the action**, without storing them — `null` for a body gone or merged.
 * Throws on a failure the caller records. `names` is the run's namesake reads, shared by its bodies.
 * `mend: false` (the read-only check) also holds each tested candidate's shape row to its body
 * ({@link testedInStep}), and fails a moved or behind candidate without mending its shape row, so a
 * row left behind by a writer stays there to be seen.
 */
async function computeFacts(
  ctx: ActionCtx,
  waterBodyId: Id<'waterBodies'>,
  names: NamesakeReads,
  { mend = true }: { mend?: boolean } = {},
): Promise<Computed | null> {
  const input = await ctx.runQuery(internal.bodyGeo.inputs, { waterBodyId });
  if (input === null) return null;
  const geom = input.polygon as unknown as Geom;
  const search = await geoNeighbors(ctx, waterBodyId, input.bbox, geom, mend);
  const places = await computePlaces(ctx, geom, input.bbox, names, input.areasAt, input.staleAt);
  return {
    name: input.name,
    stamp: input.stamp,
    staleAt: input.staleAt,
    areasAt: input.areasAt,
    listed: input.listed,
    marksV: MARKS_RULE_GEO,
    ...search,
    ...places,
  };
}

/** A search's answer: the neighbors found, and whether more came within reach than were tested. */
type NeighborSearch = Pick<Computed, 'neighbors' | 'neighborsCapped'>;

/** A failed attempt: the candidates that moved mended first (unless `mend` is off), then thrown. */
async function candidatesMoved(
  ctx: ActionCtx,
  moved: readonly Id<'waterBodies'>[],
  mend: boolean,
): Promise<never> {
  // A few a mutation: each mend reads a whole body and may rewrite its full outline row (up to a
  // mebibyte each way), and the geo path can find up to `NEIGHBOR_TESTED` moved at once.
  for (let i = 0; mend && i < moved.length; i += MEND_BATCH) {
    await ctx.runMutation(internal.bodyGeo.mendShapes, {
      waterBodyIds: moved.slice(i, i + MEND_BATCH),
    });
  }
  throw new Error('a candidate moved while its neighbors were computed');
}

/** Bodies one {@link mendShapes} call from a failed attempt mends. */
const MEND_BATCH = 4;

/**
 * **The neighbor search over the geo index** — every listed body whose box
 * meets the padded box, read from `waterBodyGeoCells` with no take and no truncation
 * ({@link readGeoCandidates}); pruned exactly and ranked nearest first, ties by id (core's
 * `rankNeighbors`: the prune never drops a body the touching test could find); the first
 * {@link NEIGHBOR_TESTED} tested — each one's shape row read ({@link testedShapes}), and its whole
 * outline from its `full` outline row where it is small enough ({@link testedOutline}). A tested body
 * whose shape row is gone, whose outline row is missing, or whose stamp moved between the two reads
 * fails the attempt (and is mended). `neighborsCapped` is `survivors > T`: real
 * crowding within 30 m, nothing else. No score, standing, boost or zoom is read.
 */
async function geoNeighbors(
  ctx: ActionCtx,
  waterBodyId: Id<'waterBodies'>,
  bbox: Box,
  geom: Geom,
  mend: boolean,
): Promise<NeighborSearch> {
  const padded = paddedBox(bbox);
  const { found } = await readGeoCandidates(ctx, padded);
  const rank = rankNeighbors(
    [...found.values()].map((b) => ({ id: b.waterBodyId, bbox: b.bbox })),
    waterBodyId,
    padded,
    geom,
  );
  const ids = rank.tested.map((c) => c.id as Id<'waterBodies'>);
  const shapes =
    ids.length === 0
      ? []
      : await ctx.runQuery(internal.bodyGeo.testedShapes, { waterBodyIds: ids });
  const gone = ids.filter((_, k) => shapes[k] === null || shapes[k] === undefined);
  if (gone.length > 0) await candidatesMoved(ctx, gone, mend);
  if (!mend) {
    // The read-only check holds each tested candidate's shape row to its body, one query each (a
    // body read whole): a row a writer left behind fails the check and stays there to be seen.
    const inStep = await Promise.all(
      ids.map((id) => ctx.runQuery(internal.bodyGeo.testedInStep, { waterBodyId: id })),
    );
    const behind = ids.filter((_, k) => !inStep[k]);
    if (behind.length > 0) await candidatesMoved(ctx, behind, mend);
  }
  const tested = ids.map((id, k) => {
    const s = shapes[k] as NonNullable<(typeof shapes)[number]>;
    return { id, ...s, whole: s.vertexCount <= WHOLE_MAX_VERTICES };
  });
  // Only the tested ones small enough to test whole are read whole, one outline row each, together.
  const outlines = await Promise.all(
    tested.map((b) =>
      b.whole
        ? ctx.runQuery(internal.bodyGeo.testedOutline, { waterBodyId: b.id, stamp: b.stamp })
        : Promise.resolve(null),
    ),
  );
  const moved = tested.filter((b, k) => b.whole && (outlines[k] ?? null) === null).map((b) => b.id);
  if (moved.length > 0) await candidatesMoved(ctx, moved, mend);
  const neighbors = tested
    .filter((b, k) =>
      touches(
        geom,
        (outlines[k] ?? { type: 'Polygon', coordinates: [b.ring] }) as unknown as Geom,
        b.whole,
      ),
    )
    .map((b) => ({ waterBodyId: b.id, name: b.name, ring: b.ring, stamp: b.stamp }));
  return { neighbors, neighborsCapped: rank.capped };
}

/**
 * Compute one body's facts and store them; answers the run's log line for it (B01-8i: *Mascoma Lake ·
 * 2 touching · Enfield, Lebanon · Grafton County · NH*). Throws on a failure the caller records.
 */
async function computeOne(
  ctx: ActionCtx,
  waterBodyId: Id<'waterBodies'>,
  names: NamesakeReads,
): Promise<string> {
  const computed = await computeFacts(ctx, waterBodyId, names);
  // The listing is the check's and the name the log's; the store reads the body itself.
  const facts = computed === null ? null : (({ listed: _, name: __, ...rest }) => rest)(computed);
  await ctx.runMutation(
    internal.bodyGeo.store,
    facts === null
      ? // Gone or merged: the store drops its facts.
        {
          waterBodyId,
          stamp: '',
          staleAt: null,
          neighbors: [],
          neighborsCapped: false,
          towns: [],
          counties: [],
          states: [],
          areasAt: 0,
        }
      : { waterBodyId, ...facts },
  );
  return computed === null ? GONE_LINE : computedLine(computed);
}

/** The log's line for a body gone or merged: its facts dropped. */
export const GONE_LINE = 'A body gone or merged · its facts dropped';
/** Towns a log line names before it counts the rest. */
const LINE_TOWNS = 4;

/** A computed body's log line: its name, how many it touches, and its places, each list short. */
export function computedLine(
  c: Pick<Computed, 'name' | 'neighbors' | 'towns' | 'counties' | 'states'>,
): string {
  const short = (xs: readonly string[], n: number) =>
    xs.length <= n ? xs.join(', ') : `${xs.slice(0, n).join(', ')} +${xs.length - n} more`;
  const parts = [c.name, `${c.neighbors.length} touching`];
  if (c.towns.length > 0) parts.push(short(c.towns, LINE_TOWNS));
  if (c.counties.length > 0) parts.push(short(c.counties, 2));
  if (c.states.length > 0) parts.push(c.states.join(', '));
  if (c.towns.length + c.counties.length + c.states.length === 0) parts.push('in no loaded town');
  return parts.join(' · ');
}

// ── The check: is a stored answer the one the code gives now? ───────────────────────────────────

/** The fields a check compares — every one the store writes from the computation. */
const CHECKED = [
  'neighbors',
  'neighborsCapped',
  'towns',
  'townStates',
  'townIds',
  'townEntries',
  'counties',
  'states',
] as const;
/** Bodies one check takes — a named handful, each computed in full. */
export const CHECK_MAX = 25;

/** A body's stored facts as the check compares them, or `null` with none computed. */
export const storedFacts = internalQuery({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    const row = await ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
      .first();
    if (row === null || row.computedAt === undefined) return null;
    return {
      stamp: row.stamp ?? null,
      areasAt: row.areasAt ?? null,
      placesRule: row.placesRule ?? null,
      marksV: row.marksV ?? null,
      stale: row.staleAt !== undefined,
      neighbors: row.neighbors ?? [],
      neighborsCapped: row.neighborsCapped ?? false,
      towns: row.towns ?? [],
      townStates: row.townStates ?? [],
      townIds: row.townIds ?? [],
      townEntries: row.townEntries ?? [],
      counties: row.counties ?? [],
      states: row.states ?? [],
    };
  },
});

/** A value written out with its object keys sorted — the same value, whatever order it was built in. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/**
 * **Whether each named body's stored facts are what the code computes now** (B01-3p) — computed in
 * full, compared field by field, and **nothing written**. The rollout check after a change meant to
 * leave every answer as it was: `same` for each, or the fields that differ. `behind` when the stored
 * answer was computed for another outline, places layer or rule (it is owed a recompute anyway);
 * `stale` says the row is marked for one — a neighbor's outline or relation moved since — so a
 * `differs` on a stale row may be that move, not the code. At most {@link CHECK_MAX} bodies a call.
 */
export const checkStored = internalAction({
  args: { waterBodyIds: v.array(v.id('waterBodies')) },
  handler: async (
    ctx,
    { waterBodyIds },
  ): Promise<
    {
      waterBodyId: Id<'waterBodies'>;
      status: 'same' | 'differs' | 'behind' | 'not computed' | 'gone';
      stale: boolean;
      differs: string[];
    }[]
  > => {
    if (waterBodyIds.length > CHECK_MAX) {
      throw new ConvexError(`at most ${CHECK_MAX} bodies a check`);
    }
    const names = new NamesakeReads();
    const out = [];
    for (const waterBodyId of waterBodyIds) {
      // Independent reads: the stored row and the fresh computation, together. Nothing written: a
      // tested candidate's shape row found behind its body (`testedInStep`, the body read whole) fails
      // the check rather than being mended under it (D359).
      const [stored, fresh] = await Promise.all([
        ctx.runQuery(internal.bodyGeo.storedFacts, { waterBodyId }),
        computeFacts(ctx, waterBodyId, names, { mend: false }),
      ]);
      const stale = stored?.stale ?? false;
      if (fresh === null) {
        out.push({ waterBodyId, status: 'gone' as const, stale, differs: [] });
        continue;
      }
      if (stored === null) {
        out.push({ waterBodyId, status: 'not computed' as const, stale, differs: [] });
        continue;
      }
      const differs = CHECKED.filter((f) => canonical(stored[f]) !== canonical(fresh[f]));
      // The global places mark makes a row behind only where no cell index reaches it — an unlisted
      // body — or on a row from before marks went by place (D364): a listed row's places are marked
      // stale by a boundary change near it, which `stale` reports.
      const behind =
        stored.stamp !== fresh.stamp ||
        ((!fresh.listed || stored.marksV === null) && stored.areasAt !== fresh.areasAt) ||
        stored.placesRule !== PLACES_RULE ||
        // Stored by the old search over the map's cells: owed its recompute, as the drift says.
        (stored.marksV ?? 0) < MARKS_RULE_GEO;
      out.push({
        waterBodyId,
        status: behind
          ? ('behind' as const)
          : differs.length === 0
            ? ('same' as const)
            : ('differs' as const),
        stale,
        differs: [...differs],
      });
    }
    return out;
  },
});

/** An error's class for the attempts record — its kind only, never its message. */
export function errorClassOf(err: unknown): string {
  if (err instanceof ConvexError) return 'ConvexError';
  if (err instanceof Error) return /^[A-Za-z]{1,40}$/.test(err.name) ? err.name : 'Error';
  return 'unknown';
}

/** Bodies one run takes, and how many at once. */
const RUN_BATCH = 60;
/** The most due bodies one pass looks through, past the ones this run already tried. */
const DUE_WINDOW = 200;
const CONCURRENCY = 6;
/** A run hands over before an action's limit. */
const RUN_MS = 4 * 60_000;

const computeDueArgs = { parked: v.optional(v.boolean()), chain: v.optional(v.boolean()) };

/**
 * **Recompute the due bodies**: up to {@link RUN_BATCH} a pass, {@link CONCURRENCY} at a time, each
 * isolated — a body that fails is recorded (`lib/attempts.ts`) and the rest go on; parked bodies wait
 * for the daily retry (`parked: true`), which walks them the same way. **A run tries each body at
 * most once**, so a failure counts one attempt per run, never three in a row; every pass tries at
 * least one body it hasn't, so a run always ends. With `chain`, a run past its time hands on to a
 * fresh one until none is due.
 *
 * `namesRead` is how many town names the run asked the layer about, each once (B01-3p).
 *
 * `done` is `false` when the run stopped with bodies still due: its time ran out, its batch filled
 * (without `chain`, and never for the daily retry, which walks every parked body while its time
 * lasts), or every due body it can see ({@link DUE_WINDOW}) already failed in this run — the next run
 * (the cron's, or the day's) takes them, a fresh attempt each.
 *
 * (Its body is exported as `computeDueHandler`, so the cron dispatcher runs it in-process:
 * `cronRuns.tickAction`, D347.)
 *
 * **Its report** (B01-8i, Machinery › Geometry): the compute cron's `computed`, `failed` and, of
 * those, the bodies this run `parked`; the daily retry's `tried`, `freed` and `failed` (core's
 * `GEOMETRY_COUNTS`) — a run whenever it tried a body. A run that stopped with bodies still due
 * (`done: false`) is `capped`: the next run picks up. Its log: a line a body (its name, how many it
 * touches, its places), a failure's class, and the run's close.
 */
export async function computeDueHandler(
  ctx: ActionCtx,
  { parked = false, chain = false }: ObjectType<typeof computeDueArgs>,
): Promise<ComputeDueResult> {
  // A chain's next run and the backfill's `computeAll` pass no dispatcher (B07 §2.3): each asks.
  if (!continuesHere(parked ? 'retry parked body geometry' : 'compute body geometry facts')) {
    return {
      computed: 0,
      failed: 0,
      done: true,
      namesRead: 0,
      parked: 0,
      cronReport: { worked: false },
    };
  }
  const started = Date.now();
  // The daily retry un-parks a parked mark walk too (F3), never stopping the bodies' retry if it fails.
  if (parked && !chain) {
    try {
      await ctx.runMutation(internal.geoWalk.retryParkedWalks, {});
    } catch (err) {
      // The un-park itself threw (before any walk ran, so no walk records it): said here, and the
      // bodies' retry goes on.
      console.error('bodyGeo.computeDue: the daily retry of parked mark walks threw', err);
    }
  }
  let computed = 0;
  let failed = 0;
  let newlyParked = 0;
  const tried = new Set<string>();
  const names = new NamesakeReads();
  const lines: CronReportLine[] = [];
  const log = (kind: CronReportLine['kind'], text: string) => {
    if (lines.length < CRON_REPORT_MAX_LINES - 1) lines.push({ kind, text, loggedAt: Date.now() });
  };
  const end = (done: boolean): ComputeDueResult => {
    const result = { computed, failed, done, namesRead: names.reads, parked: newlyParked };
    return { ...result, cronReport: computeReportOf(parked, result, lines) };
  };
  for (;;) {
    const ask = Math.min(DUE_WINDOW, RUN_BATCH + tried.size);
    const seen: Id<'waterBodies'>[] = await ctx.runQuery(internal.bodyGeo.due, {
      limit: ask,
      parked,
    });
    const ids = seen.filter((id) => !tried.has(id)).slice(0, RUN_BATCH);
    if (ids.length === 0) return end(seen.length < ask);
    for (let i = 0; i < ids.length; i += CONCURRENCY) {
      const slice = ids.slice(i, i + CONCURRENCY);
      for (const id of slice) tried.add(id);
      const results = await Promise.allSettled(slice.map((id) => computeOne(ctx, id, names)));
      for (const [j, r] of results.entries()) {
        if (r.status === 'fulfilled') {
          computed++;
          log('line', r.value);
        } else {
          failed++;
          const errorClass = errorClassOf(r.reason);
          const { parked: parkedNow } = await ctx.runMutation(internal.bodyGeo.recordFailure, {
            waterBodyId: slice[j] as Id<'waterBodies'>,
            errorClass,
            byDailyRetry: parked,
          });
          if (parkedNow) newlyParked++;
          log('fail', failedLine(errorClass, parked, parkedNow));
        }
      }
    }
    if (Date.now() - started > RUN_MS) {
      if (chain) await ctx.scheduler.runAfter(0, internal.bodyGeo.computeDue, { parked, chain });
      return end(false);
    }
    // The cron's run stops at a batch; the daily retry walks every parked body while its time lasts
    // (one it fails is re-stamped to the back, so each pass's due list starts with untried ones).
    if (!chain && !parked && computed + failed >= RUN_BATCH) return end(false);
  }
}

/** What a compute run answers: its tallies, and its report for the cron dispatcher. */
export type ComputeDueResult = {
  computed: number;
  failed: number;
  done: boolean;
  namesRead: number;
  /** Bodies this run parked (their third failure in a row). */
  parked: number;
  cronReport: CronReport;
};

/** A failed body's log line: its class, and what came of it. */
function failedLine(errorClass: string, retry: boolean, parkedNow: boolean): string {
  if (retry) return `A parked body failed again · ${errorClass} · still parked`;
  return parkedNow
    ? `A body failed · ${errorClass} · parked, out of tries`
    : `A body failed · ${errorClass} · tries again next run`;
}

/**
 * **A compute run's report** (core's `GEOMETRY_COUNTS`): the compute cron's or the daily retry's
 * counts, `capped` when it stopped with bodies still due, and its log closed with what it did.
 */
export function computeReportOf(
  retry: boolean,
  r: Pick<ComputeDueResult, 'computed' | 'failed' | 'done' | 'namesRead' | 'parked'>,
  lines: readonly CronReportLine[],
): CronReport {
  const counts: Record<string, number> = retry
    ? { tried: r.computed + r.failed, freed: r.computed, failed: r.failed }
    : { computed: r.computed, failed: r.failed, parked: r.parked };
  const job = retry ? 'retry parked body geometry' : 'compute body geometry facts';
  const close = retry
    ? `${r.computed + r.failed} tried · ${r.computed} freed · ${r.failed} still parked`
    : `${r.computed} computed · ${r.failed} failed · ${r.namesRead} town names read`;
  return cronReportOf(GEOMETRY_COUNTS[job], counts, {
    ...(!r.done && { outcome: 'capped' as const }),
    ...(r.computed + r.failed > 0 && {
      lines: [...lines, { kind: 'stage' as const, text: close, loggedAt: Date.now() }],
    }),
  });
}

export const computeDue = internalAction({ args: computeDueArgs, handler: computeDueHandler });

/** Every stale body, chained until none is due — the backfill's second step. */
export const computeAll = internalAction({
  args: {},
  handler: async (ctx): Promise<{ started: true }> => {
    await ctx.scheduler.runAfter(0, internal.bodyGeo.computeDue, { chain: true });
    return { started: true };
  },
});

/**
 * Library rows one seeding page reads. Each marks a facts row, read and rewritten whole — up to
 * {@link NEIGHBOR_TESTED} neighbors' rings, ~45 KB — so a page of re-seeded bodies stays a few megabytes
 * inside a mutation's 16 MiB read and write budgets. **100, not 250** (B01-3p): at 250 a page ran 1.1 s at p99 on dev, its
 * facts rows read one after another; now a page is 100 and its rows are read together
 * (`markGeoStale`). The chain marks the same bodies, in two and a half times the pages.
 */
export const SEED_PAGE = 100;

/**
 * Mark every library body stale, a page at a time, chaining itself — the backfill's first step.
 *
 * **`over: "shapes"`** pages `waterBodyShapes` instead — one row per listed body, the population the
 * geo index is filed from (the audit's `bodies` pass proves every listed body has one) — so a listed
 * body with no library row is marked too. The neighbor index's switch runs it this way: the library
 * pass would leave such a body to the drift repair, and a body with no facts row out of its reach
 * entirely (the drift walks facts rows; `repairMissing` pages the library). A shape row is about a
 * kilobyte, so a page reads about the same as a library page.
 *
 *   pnpm convex run bodyGeo:seedAll '{}'
 *   pnpm convex run bodyGeo:seedAll '{"over": "shapes"}'
 */
export const seedAll = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    /** What to page: the Bodies library's `*` rows (the default), or the shape rows. */
    over: v.optional(v.union(v.literal('library'), v.literal('shapes'))),
    /** A smaller page (at most {@link SEED_PAGE}) — for a test to reach the chain cheaply. */
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, { cursor, over = 'library', pageSize }) => {
    const size =
      pageSize !== undefined && Number.isFinite(pageSize)
        ? Math.min(SEED_PAGE, Math.max(1, Math.floor(pageSize)))
        : SEED_PAGE;
    const page =
      over === 'shapes'
        ? await ctx.db.query('waterBodyShapes').paginate({ cursor: cursor ?? null, numItems: size })
        : await ctx.db
            .query('bodyLibraryRows')
            .withIndex('by_scope_name', (q) => q.eq('scope', '*'))
            .paginate({ cursor: cursor ?? null, numItems: size });
    await markGeoStale(
      ctx,
      page.page.map((r) => r.waterBodyId),
    );
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.bodyGeo.seedAll, {
        cursor: page.continueCursor,
        ...(over === 'shapes' ? { over } : {}),
        ...(pageSize !== undefined ? { pageSize: size } : {}),
      });
    }
    return { marked: page.page.length, isDone: page.isDone };
  },
});

// ── The shape rows' backfill (D359) ─────────────────────────────────────────────────────────

/** Bodies one shape backfill page takes at most. */
export const SHAPES_PAGE = 200;
/**
 * Bytes one shape backfill page reads at most: the page stops at the body that crosses it (each body is
 * read whole — the one time this build reads every outline). A body's outline can weigh near 1 MiB,
 * so a page of {@link SHAPES_PAGE} giants would pass a mutation's 16 MiB read budget; 4 MiB keeps a
 * quarter of it, with room for a page that ends on the largest body.
 */
export const SHAPES_PAGE_BYTES = 4 * 1024 * 1024;

const shapeTally = v.object({
  examined: v.number(),
  inserted: v.number(),
  patched: v.number(),
  deleted: v.number(),
  same: v.number(),
});
type ShapeTally = ObjectType<{ t: typeof shapeTally }>['t'];

/**
 * **Every body's shape row, written once** (D359) — a page of `waterBodies` at a time, chaining itself
 * to the end: a listed body's row made to say what the body says, an unlisted body's removed, through
 * the one writer. Idempotent (a row that agrees is left alone, so a second run writes nothing) and
 * resumable (`cursor`); `dryRun` counts what it would write and writes nothing. Its tally rides the
 * chain, and the last page logs the run's total. It reads each body whole, once — the whole table's
 * bytes in all — which is what every later neighbor search stops paying.
 *
 * **Run `bodyGeo:backfillMapRows` first** (B01-3x): the shape writer now runs the map writer too, so a
 * body with no current map row costs a coarse outline cut and two outline writes here — the work the
 * map backfill pages at 50 bodies or 512 KiB for the 1 s limit, which this page size was not sized
 * for. Once the map rows are current, the map writer only reads a body's row here.
 *
 *   pnpm convex run bodyGeo:backfillShapes '{"dryRun": true}'
 *   pnpm convex run bodyGeo:backfillShapes '{}'
 */
export const backfillShapes = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    dryRun: v.optional(v.boolean()),
    /** A smaller page (at most {@link SHAPES_PAGE}) — for a test to reach the chain cheaply. */
    pageSize: v.optional(v.number()),
    tally: v.optional(shapeTally),
  },
  handler: async (ctx, { cursor, dryRun = false, pageSize, tally }) => {
    const size =
      pageSize !== undefined && Number.isFinite(pageSize)
        ? Math.min(SHAPES_PAGE, Math.max(1, Math.floor(pageSize)))
        : SHAPES_PAGE;
    const page = await ctx.db.query('waterBodies').paginate({
      cursor: cursor ?? null,
      numItems: size,
      maximumBytesRead: SHAPES_PAGE_BYTES,
    });
    const sum: ShapeTally = tally ?? { examined: 0, inserted: 0, patched: 0, deleted: 0, same: 0 };
    for (const body of page.page) {
      sum.examined++;
      const want = isListed(body) ? body : null;
      const did = dryRun
        ? await wouldSyncWaterBodyShape(ctx, body._id, want)
        : await syncWaterBodyShape(ctx, body._id, want);
      sum[did]++;
    }
    if (page.isDone) {
      // Named in a fixed order: a tally that rode the scheduler comes back with its keys reordered.
      const said = (['examined', 'inserted', 'patched', 'deleted', 'same'] as const)
        .map((k) => `${k} ${sum[k]}`)
        .join(', ');
      console.log(`backfillShapes${dryRun ? ' (dry run)' : ''}: ${said}`);
    } else {
      await ctx.scheduler.runAfter(0, internal.bodyGeo.backfillShapes, {
        cursor: page.continueCursor,
        dryRun,
        ...(pageSize !== undefined ? { pageSize: size } : {}),
        tally: sum,
      });
    }
    return { ...sum, isDone: page.isDone };
  },
});

// ── The map rows' backfill (B01-3x) ─────────────────────────────────────────────────────────

/**
 * Bodies one map-row backfill page takes at most. Smaller than the shape backfill's: each body new to
 * the map has its coarse outline computed and two outline rows written in the same execution, so a
 * page is bounded by its compute (Convex's 1 s) before its bytes. Measured on a local backend under
 * load: a page of 200 timed out at 1 s. 50 bodies or 512 KiB read — an import batch's size — and a body
 * past that read alone.
 */
export const MAP_ROWS_PAGE = 50;
/** Bytes one map-row backfill page reads at most (it stops at the body that crosses it). */
export const MAP_ROWS_PAGE_BYTES = 512 * 1024;

const mapTally = v.object({
  examined: v.number(),
  inserted: v.number(),
  patched: v.number(),
  deleted: v.number(),
  same: v.number(),
  /** Bodies whose two outline rows were written (or, dry, would be). */
  outlines: v.number(),
  /** Bytes this run read, summed over its pages (the backend's own count). */
  bytesRead: v.number(),
  /** Bytes it wrote. */
  bytesWritten: v.number(),
  /** The most one page read, and wrote — what stands between a page and its 16 MiB refusal. */
  maxPageRead: v.number(),
  maxPageWritten: v.number(),
});
type MapTally = ObjectType<{ t: typeof mapTally }>['t'];

/**
 * **Every body's map row and outlines, written once** (B01-3x, D381, D382) — {@link backfillShapes}'s
 * twin: a page of `waterBodies` at a time ({@link MAP_ROWS_PAGE} bodies or {@link MAP_ROWS_PAGE_BYTES}
 * read, whichever comes first), chaining itself to the end; a listed body's row made to say what the body
 * says and its two outline rows written, an unlisted body's removed, through the one writer.
 * Idempotent (a row that agrees is left alone, and an outline under the same stamp is never rewritten,
 * so a second run writes nothing) and resumable (`cursor`); `dryRun` counts what it would write and
 * writes nothing. Its tally — with the bytes each page read and wrote, from the backend's own
 * metrics — rides the chain, and the last page logs the run's total. It reads each body whole, once:
 * the whole table's bytes, which is what every later map read stops paying. A page writes at most its
 * bodies' outlines again (the full copy and the coarse cut), so at most about the bytes it read.
 *
 *   pnpm convex run bodyGeo:backfillMapRows '{"dryRun": true}'
 *   pnpm convex run bodyGeo:backfillMapRows '{}'
 */
export const backfillMapRows = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    dryRun: v.optional(v.boolean()),
    /** A smaller page (at most {@link MAP_ROWS_PAGE}) — for a test to reach the chain cheaply. */
    pageSize: v.optional(v.number()),
    tally: v.optional(mapTally),
  },
  handler: async (ctx, { cursor, dryRun = false, pageSize, tally }) => {
    const size =
      pageSize !== undefined && Number.isFinite(pageSize)
        ? Math.min(MAP_ROWS_PAGE, Math.max(1, Math.floor(pageSize)))
        : MAP_ROWS_PAGE;
    const page = await ctx.db.query('waterBodies').paginate({
      cursor: cursor ?? null,
      numItems: size,
      maximumBytesRead: MAP_ROWS_PAGE_BYTES,
    });
    const sum: MapTally = tally ?? {
      examined: 0,
      inserted: 0,
      patched: 0,
      deleted: 0,
      same: 0,
      outlines: 0,
      bytesRead: 0,
      bytesWritten: 0,
      maxPageRead: 0,
      maxPageWritten: 0,
    };
    for (const body of page.page) {
      sum.examined++;
      const want = isListed(body) ? body : null;
      const did = dryRun
        ? await wouldSyncWaterBodyMapRow(ctx, body._id, want)
        : await syncWaterBodyMapRow(ctx, body._id, want);
      sum[did.did]++;
      if (did.outlines) sum.outlines++;
    }
    const m = await ctx.meta.getTransactionMetrics();
    sum.bytesRead += m.bytesRead.used;
    sum.bytesWritten += m.bytesWritten.used;
    sum.maxPageRead = Math.max(sum.maxPageRead, m.bytesRead.used);
    sum.maxPageWritten = Math.max(sum.maxPageWritten, m.bytesWritten.used);
    if (page.isDone) {
      // Named in a fixed order: a tally that rode the scheduler comes back with its keys reordered.
      const said = (
        [
          'examined',
          'inserted',
          'patched',
          'deleted',
          'same',
          'outlines',
          'bytesRead',
          'bytesWritten',
          'maxPageRead',
          'maxPageWritten',
        ] as const
      )
        .map((k) => `${k} ${sum[k]}`)
        .join(', ');
      console.log(`backfillMapRows${dryRun ? ' (dry run)' : ''}: ${said}`);
    } else {
      await ctx.scheduler.runAfter(0, internal.bodyGeo.backfillMapRows, {
        cursor: page.continueCursor,
        dryRun,
        ...(pageSize !== undefined ? { pageSize: size } : {}),
        tally: sum,
      });
    }
    return { ...sum, isDone: page.isDone };
  },
});

// ── The drift repair ─────────────────────────────────────────────────────────────────────────

/** A walk's earlier failures one pass reads up front, to clear the items that now go through. */
const WALK_FAILURES_READ = 200;

/**
 * Clears a walk's item that went through, if it had been failing — from one read of the job's
 * failures up front rather than a read per item; past {@link WALK_FAILURES_READ} of them that read is
 * partial, so each item is then looked up on its own (a capped read never decides "not failing").
 */
export async function failureClearer(
  ctx: MutationCtx,
  job: FailingJob,
): Promise<(key: string) => Promise<void>> {
  const rows = await ctx.db
    .query('jobFailures')
    .withIndex('by_job_key', (q) => q.eq('job', job))
    .take(WALK_FAILURES_READ + 1);
  if (rows.length > WALK_FAILURES_READ) return (key) => clearFailure(ctx, job, key);
  const failing = new Set(rows.map((f) => f.key));
  return async (key) => {
    if (failing.has(key)) await clearFailure(ctx, job, key);
  };
}
/** Facts rows one drift tick checks at most. */
export const DRIFT_BATCH = 40;
/** Read budget a drift tick keeps back: each check reads a body, up to its 1 MiB outline. */
const DRIFT_BYTES_RESERVE = 2 * 1024 * 1024;
/** Library rows one missing-row page reads (small documents; one index probe each). */
export const MISSING_PAGE = 500;

/**
 * **The self-healing net** for a write the marks missed: the computed rows checked longest ago, each
 * against what it was computed from — the body (gone or merged, or its outline's stamp moved), the
 * places layer (a mark newer than `areasAt`), and each outline it holds a copy of (a neighbor's
 * current answer was cut from a different outline than the held ring). A row that is behind is marked
 * stale; every row checked is stamped `checkedAt`, so the tick walks the whole table and starts over.
 * Bounded by {@link DRIFT_BATCH} and the read budget; a row it can't afford is left for the next tick.
 *
 * **It mends the body's shape row too** (D359): a listed body's row is made to say what the body says,
 * an unlisted or gone body's removed — the net under the shape writer, as the stale marks'. So every
 * row checked reads its body, a stale or never-checked one included (those skipped the read before),
 * within the same {@link DRIFT_BYTES_RESERVE}; the row itself is about a kilobyte, and a write only
 * where one was wrong.
 *
 * **Its report** (B01-8i, Machinery › Geometry): rows `checked`, `behind` and `failed`, and `behind`
 * by reason (core's `GEOMETRY_DRIFT_KEYS`, the founder's call: *2 behind because neighbors moved* says
 * the marks work; *because the outline changed* says a writer missed its mark) — a run when one was
 * behind or failed, its log a line each. **Its lap** (`geometryWalks`, `lib/geometryWalks.ts`): the
 * rows checked since the walk last came round, kept by this tick alone.
 */
export const repairDrift = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const areasAt = await latestAreasMark(ctx);
    // The whole index, deliberately with no lower bound: a row never checked (`checkedAt` absent
    // sorts first) is either owed its first computation (skipped below, then stamped) or was computed
    // before the links and marks existed — behind by construction (`behindReason`).
    const rows = await ctx.db.query('bodyGeoFacts').withIndex('by_checked').take(DRIFT_BATCH);
    // The rows failing before, so one that goes through clears its failure.
    const cleared = await failureClearer(ctx, 'geoDrift');
    let checked = 0;
    let marked = 0;
    let failed = 0;
    let shapesMended = 0;
    const reasons: Record<GeometryDriftKey, number> = {
      outline: 0,
      neighbor: 0,
      places: 0,
      rule: 0,
      gone: 0,
    };
    const lines: CronReportLine[] = [];
    // The lap (B01-8i): the first row checked since it began says the walk has come round.
    const lapRow = await walkRowOf(ctx, 'drift');
    const lapStart = driftLapOf(lapRow)?.lapStartedAt ?? null;
    let wrapAt: number | null = null;
    // The net under the mark walker (D364): marks queued with no run holding them — a run that died,
    // past its lease — get a run.
    const marksKicked = await kickMarks(ctx, now);
    for (const row of rows) {
      const m = await ctx.meta.getTransactionMetrics();
      if (m.bytesRead.remaining < DRIFT_BYTES_RESERVE) break;
      if (
        wrapAt === null &&
        lapStart !== null &&
        row.checkedAt !== undefined &&
        row.checkedAt >= lapStart
      ) {
        wrapAt = checked;
      }
      checked++;
      // One row that throws never stops the tick (B01-3c): it is recorded, marked for recompute (the
      // conservative answer to "is it behind?"), and stamped so the next tick moves past it.
      let behind: boolean;
      try {
        const body = await ctx.db.get(row.waterBodyId);
        const reason =
          row.staleAt === undefined ? await behindReason(ctx, row, areasAt, body) : null;
        if ((await mendShape(ctx, row.waterBodyId, body)) !== 'same') shapesMended++;
        await cleared(row.waterBodyId);
        // Counted once nothing in the check can throw: a row is behind for a reason, or failed.
        behind = reason !== null;
        if (reason !== null) {
          reasons[reason]++;
          const name = body?.name ?? 'A body';
          driftLine(lines, 'line', `${name} · behind · ${DRIFT_REASON_LINE[reason]}`);
        }
      } catch (err) {
        const errorClass = errorClassOf(err);
        await recordJobFailure(ctx, 'geoDrift', row.waterBodyId, errorClass, now, {
          park: false,
        });
        failed++;
        behind = true;
        driftLine(lines, 'fail', `A check failed · ${errorClass} · marked for a recompute anyway`);
      }
      if (behind) {
        await markGeoStale(ctx, [row.waterBodyId], now);
        marked++;
      }
      await ctx.db.patch(row._id, { checkedAt: now });
    }
    await writeDriftLap(ctx, lapRow, { checked, wrapAt, now });
    const counts = { checked, behind: marked - failed, failed, ...reasons };
    const changed = marked > 0;
    const cronReport = cronReportOf(GEOMETRY_COUNTS['repair body geometry drift'], counts, {
      ...(changed && {
        lines: [
          ...lines,
          {
            kind: 'stage' as const,
            text: `${checked} checked · ${marked} marked for a recompute`,
            loggedAt: Date.now(),
          },
        ],
      }),
    });
    return { checked, marked, failed, shapesMended, marksKicked, cronReport };
  },
});

/** A drift log line, while the report has room for one more and its close. */
export function driftLine(
  lines: CronReportLine[],
  kind: CronReportLine['kind'],
  text: string,
): void {
  if (lines.length < CRON_REPORT_MAX_LINES - 1) lines.push({ kind, text, loggedAt: Date.now() });
}

/** A body's shape row made to say what the body says: kept while listed, gone otherwise (D359). */
function mendShape(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  body: Doc<'waterBodies'> | null,
): Promise<ShapeSync> {
  return syncWaterBodyShape(ctx, waterBodyId, body !== null && isListed(body) ? body : null);
}

/**
 * **Shape rows mended where a computation found them behind** (D359): each body read and its row made
 * to say it — at most {@link LINKS_PER_BODY} bodies, the candidates one computation tests.
 */
export const mendShapes = internalMutation({
  args: { waterBodyIds: v.array(v.id('waterBodies')) },
  handler: async (ctx, { waterBodyIds }) => {
    let mended = 0;
    for (const id of waterBodyIds.slice(0, LINKS_PER_BODY)) {
      if ((await mendShape(ctx, id, await ctx.db.get(id))) !== 'same') mended++;
    }
    return { mended };
  },
});

/**
 * **Why a computed row no longer matches its inputs**, or `null` while it does (see
 * {@link repairDrift}): one reason (core's `GEOMETRY_DRIFT_KEYS`), the first the check meets — the body
 * gone or merged, its outline changed, the places layer newer, an older rule (every rule and shape
 * change the code made since: links, the places rule, the town lists, the neighbor index's switch),
 * or a neighbor's outline it holds a copy of moved.
 */
async function behindReason(
  ctx: QueryCtx,
  row: Doc<'bodyGeoFacts'>,
  areasAt: number,
  body: Doc<'waterBodies'> | null,
): Promise<GeometryDriftKey | null> {
  if (!body || body.dedupStatus === 'merged') return 'gone';
  // Computed before every store stamped `checkedAt`: no links, no held stamps, no places mark.
  if (row.checkedAt === undefined) return 'rule';
  if (outlineStamp(body) !== row.stamp) return 'outline';
  // The global places mark (D364): since marks go by place it reaches only what no cell index does —
  // an unlisted body — and a row computed before D364, which may owe a mark from before.
  if ((!isListed(body) || row.marksV === undefined) && (row.areasAt ?? 0) < areasAt) {
    return 'places';
  }
  // Computed by the old search over the map's cells (or before D364, with no rule at all): behind by
  // construction — its neighbors may have been cut short, ranked by a score no mark carries now.
  if ((row.marksV ?? 0) < MARKS_RULE_GEO) return 'rule';
  // Places computed by an earlier rule (the sampled points before D266) are behind.
  if (row.placesRule !== PLACES_RULE) return 'rule';
  // Computed before towns carried their states and boundaries (B01-3c) — or stored without them —
  // is behind, so the drift fills them in: the lists must run beside `towns`, one entry per town.
  const townCount = (row.towns ?? []).length;
  if (
    townCount > 0 &&
    ((row.townStates ?? []).length !== townCount ||
      (row.townIds ?? []).length !== townCount ||
      // Keyed on name and state (B01-3d): the readers' own rule.
      !hasTownEntries(row))
  ) {
    return 'rule';
  }
  const links = await ctx.db
    .query('bodyGeoLinks')
    .withIndex('by_holder', (q) => q.eq('waterBodyId', row.waterBodyId))
    .take(LINKS_PER_BODY);
  for (const link of links) {
    const held = await ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', link.neighborId))
      .first();
    if (held === null) return 'neighbor';
    if (held.parkedAt !== undefined) {
      // A parked neighbor never lands an answer, so it never fans out: judge the held copy against
      // its outline as it stands — when the read budget still has room for one more outline.
      const m = await ctx.meta.getTransactionMetrics();
      if (m.bytesRead.remaining < DRIFT_BYTES_RESERVE) continue;
      const neighbor = await ctx.db.get(link.neighborId);
      if (!neighbor || outlineStamp(neighbor) !== link.neighborStamp) return 'neighbor';
      continue;
    }
    // The neighbor's own answer says which outline it is now; one still owed a recompute is judged
    // when it lands (its store fans out if its stamp moved).
    if (
      held.staleAt === undefined &&
      held.stamp !== undefined &&
      held.stamp !== link.neighborStamp
    ) {
      return 'neighbor';
    }
  }
  return null;
}

/** The drift log's words for a reason (the run's log, never the page's own words). */
const DRIFT_REASON_LINE: Readonly<Record<GeometryDriftKey, string>> = {
  outline: 'its outline changed',
  neighbor: 'a neighbor’s outline moved',
  places: 'the places layer is newer',
  rule: 'computed by an older rule',
  gone: 'the body is gone or merged',
};

/**
 * **The missing-row walk's old path, kept as a forwarder** (B01-8i): the walk moved to
 * `bodyGeoMissing.ts`, so the module the cron registry imports (this one, for `computeDueHandler`)
 * never writes through `cronRuns` (no import cycle). A page scheduled as `bodyGeo:repairMissing`
 * before that deploy still runs; this goes with the next narrow.
 */
export const repairMissing = internalMutation({
  args: { cursor: v.optional(v.string()), tickAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await ctx.scheduler.runAfter(0, internal.bodyGeoMissing.repairMissing, args);
  },
});
