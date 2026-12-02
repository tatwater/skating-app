/**
 * **The walker of the marks by place** (D364, hardened with the neighbor index) — the queue and its
 * rules are `lib/geoMarks.ts`; this drains it, marking the bodies a change can reach
 * (`markForPlace`).
 *
 * ## The shape of a run
 *
 * {@link drainMarks} is an action that holds the walk's lease and runs its pages, each one internal
 * mutation ({@link walkPage}), until the walk ends or the run's budget passes, then hands on to a
 * fresh run. An action, because a mutation can neither record its own throw (its writes roll back
 * with it) nor time itself (`Date.now()` is frozen inside one):
 *
 * - **A page that throws** is recorded by {@link recordWalkFailure}: the walk's page is halved
 *   (`pageScale`: columns, bodies, rows a read and the bytes a page may read all scale with it), down
 *   to {@link MIN_PAGE_SCALE} — one column, or one paginated read of one. Only there does a failure
 *   count, by the shared rule (`lib/attempts`): retrying, then **parked** at the third, mirrored into
 *   `jobFailures` as `geoMarks` so Health reads it under *retry parked body geometry* (amber while it
 *   retries, red once parked, with its error class).
 * - **A page that goes through** clears the count and the mirror and doubles the page back toward a
 *   full one. A page that ran past {@link SLOW_PAGE_MS} of wall time halves the next one, unrecorded.
 * - **A parked walk is out of the way**: it is no longer `active`, so the next run folds the queued
 *   rows into a new walk around it (see {@link drainMarks} for why that never hides a mark). The daily
 *   retry ({@link retryParkedWalks}) puts the oldest back to work at the smallest page.
 *
 * ## Which index a walk reads
 *
 * Fixed when it is folded (`source`): the neighbor search's own index (`waterBodyGeoCells`, each row
 * carrying its body's box, so no body or shape row is read) once its gate is set (`geoIndexReady`),
 * else the map's cells (`waterBodyCells`, each body's box read from its shape row) as before. A walk
 * keeps its index to its end: the two ladders' rungs differ, so a walk switched halfway through a box
 * could step past bodies filed at a rung it had already passed.
 *
 * `bodyGeo.drainMarks` still exists, as a forwarder to {@link drainMarks} here, so a run scheduled
 * under the old path before this deploy still starts the walk; it goes with the later narrow.
 */

import { type BBox, bboxIntersects, cellRangeCovering, GEO_LADDER } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from './_generated/server';
import { failedAttempt, nextAttemptState } from './lib/attempts';
import { WATER_BODY_LADDER } from './lib/cellIndex';
import { geoIndexReady } from './lib/geoCells';
import { coalesceBoxes, type MarkBox, type NamesakeKey, reachBox } from './lib/geoMarks';
import { errorClassOf } from './lib/readBudget';
import { asItem, clearFailure, mirrorFailure } from './lib/recurringWork';

/** Queued rows one fold takes at most. */
export const FOLD_ROWS = 100;
/** Entries one fold gathers at most (it stops at the row that would pass it; one row always). */
export const FOLD_ENTRIES = 4_000;
/** How long a run holds the walk past its last page before another run may take it over. */
export const MARKS_LEASE_MS = 2 * 60_000;
/** Cell columns a full page reads at most (a column is one index range, every cell of it). */
export const WALK_COLUMNS = 200;
/** Bodies a full page examines at most (a page always finishes the column it started). */
export const WALK_BODIES = 300;
/** Cell rows one column read takes on a full page; a column holding more is paged on its own. */
export const WALK_CELL_ROWS = 128;
/** Bytes a full page reads before it stops at the next column. */
export const WALK_PAGE_BYTES = 4 * 1024 * 1024;
/** Facts rows read together, at most, in one wave (`Promise.all`). */
export const FACTS_WAVE = 64;
/**
 * The smallest page, as a fraction of a full one: every bound above scaled by it floors to one — one
 * column a page, one row a read. Eight halvings from a full page.
 */
export const MIN_PAGE_SCALE = 1 / 256;
/** A page that ran longer than this (wall time, measured by the action) halves the next one. */
export const SLOW_PAGE_MS = 500;
/** How long one run walks before it hands on to a fresh one. */
export const RUN_BUDGET_MS = 60_000;
/** How long a run waits after a failed page before trying again (it keeps the lease meanwhile). */
export const FAILURE_PAUSE_MS = 30_000;
/** Towns one namesake page reads (whole boundaries), and its byte cap. */
const NAMESAKE_PAGE = 16;
const NAMESAKE_PAGE_BYTES = 4 * 1024 * 1024;
/** Pin rows one pin page reads. */
const PIN_PAGE = 200;
/** Parked walks the daily retry reads to choose the one parked longest. */
export const PARKED_READ = 50;
/** What a walk page keeps back, whatever its scale, for the column it is about to read. */
const WALK_BYTES_RESERVE = 4 * 1024 * 1024;

type MarkRow = Doc<'bodyGeoMarkQueue'>;
type Box = { minLat: number; minLng: number; maxLat: number; maxLng: number };

/** A bound at a page's scale: never below one. */
export function scaled(n: number, scale: number): number {
  return Math.max(1, Math.floor(n * scale));
}

/** The page after a failure or a slow page: half, but never below {@link MIN_PAGE_SCALE}. */
export function halved(scale: number): number {
  return Math.max(MIN_PAGE_SCALE, scale / 2);
}

/** The page after one that went through: double, back toward a full page. */
export function doubled(scale: number): number {
  return Math.min(1, scale * 2);
}

/** Whether a walk's page is already the smallest: only there does a failure count. */
export function atSmallest(scale: number): boolean {
  return scale <= MIN_PAGE_SCALE;
}

/** Up to {@link FACTS_WAVE} reads at once, wave after wave, answers in order. */
async function inWaves<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let k = 0; k < items.length; k += FACTS_WAVE) {
    out.push(...(await Promise.all(items.slice(k, k + FACTS_WAVE).map(read))));
  }
  return out;
}

function factsRowsOf(
  ctx: MutationCtx,
  ids: readonly Id<'waterBodies'>[],
): Promise<(Doc<'bodyGeoFacts'> | null)[]> {
  return inWaves(ids, (waterBodyId) =>
    ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
      .first(),
  );
}

/**
 * **Mark a body for a change by place** (D364): its facts row (`row`, as just read) moved to stale —
 * every body for an `all` box, only a capped search for a `capped` one (a row queued before the
 * neighbor index's marks; nothing new writes one), or a row being recomputed (stale), whose
 * computation may store it capped from the ranks it read. A row marked since the walker first read the
 * change (`staleAt` past `seenAt`, the walk's own marks included) needs no second mark: any
 * computation that read the old inputs read a mark older than the change, which that later mark
 * already moved past (`store` keeps it stale). A body with no row is owed its first computation —
 * given a row, as `markGeoStale` does.
 */
async function markRow(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  row: Doc<'bodyGeoFacts'> | null,
  cappedOnly: boolean,
  seenAt: number,
  now: number,
): Promise<number> {
  // The stored flag is the last answer's: a stale row's next answer may be capped, read from the old
  // ranks, so it is marked past the change as well — else its store would clear it.
  if (cappedOnly && (row === null || (row.neighborsCapped !== true && row.staleAt === undefined))) {
    return 0;
  }
  // Always past `seenAt`, even in the run that first read the change: so a body this walk already
  // marked is passed by the walk's later visits, whatever page they fall in.
  const at = Math.max(now, seenAt + 1);
  if (row === null) {
    await ctx.db.insert('bodyGeoFacts', { waterBodyId, staleAt: at });
    return 1;
  }
  if (row.staleAt !== undefined && row.staleAt > seenAt) return 0;
  await ctx.db.patch(row._id, { staleAt: at });
  return 1;
}

/** {@link markRow} for each of `ids`, their facts rows read together first. */
async function markAll(
  ctx: MutationCtx,
  ids: readonly Id<'waterBodies'>[],
  cappedOnly: boolean,
  seenAt: number,
  now: number,
): Promise<number> {
  // One body can come twice (a county's pins: one row per town it pins); read and marked once.
  const unique = [...new Set(ids)];
  const rows = await factsRowsOf(ctx, unique);
  let marked = 0;
  for (const [k, id] of unique.entries()) {
    marked += await markRow(ctx, id, rows[k] ?? null, cappedOnly, seenAt, now);
  }
  return marked;
}

/**
 * **Fold the queued marks into one walk**: up to {@link FOLD_ROWS} rows, oldest first, their lists
 * joined and their overlapping boxes merged (`coalesceBoxes`), written as the one `active` row this run
 * holds, the rows folded in deleted. `seenAt` is now: every change folded committed before this read.
 * Its index is fixed here (`source`), and kept to the walk's end.
 */
async function foldQueued(
  ctx: MutationCtx,
  now: number,
  me: string,
): Promise<Id<'bodyGeoMarkQueue'> | null> {
  const queued = await ctx.db
    .query('bodyGeoMarkQueue')
    .withIndex('by_stage_at', (q) => q.eq('stage', 'queued'))
    .take(FOLD_ROWS);
  const taken: MarkRow[] = [];
  let entries = 0;
  for (const row of queued) {
    const size =
      row.all.length +
      row.capped.length +
      row.namesakes.length +
      row.pins.length +
      row.pinCounties.length;
    if (taken.length > 0 && entries + size > FOLD_ENTRIES) break;
    taken.push(row);
    entries += size;
  }
  const first = taken[0];
  if (first === undefined) return null;
  const namesakes = new Map<string, NamesakeKey>();
  for (const row of taken) {
    for (const n of row.namesakes) namesakes.set(JSON.stringify([n.state, n.name]), n);
  }
  const id = await ctx.db.insert('bodyGeoMarkQueue', {
    stage: 'active',
    at: first.at,
    all: coalesceBoxes(taken.flatMap((r) => r.all)),
    capped: coalesceBoxes(taken.flatMap((r) => r.capped)),
    namesakes: [...namesakes.values()],
    pins: [...new Set(taken.flatMap((r) => r.pins))],
    pinCounties: [...new Set(taken.flatMap((r) => r.pinCounties))],
    seenAt: now,
    step: { phase: 'namesakes', index: 0 },
    chain: me,
    chainUntil: now + MARKS_LEASE_MS,
    source: (await geoIndexReady(ctx)) ? 'geo' : 'cells',
  });
  for (const row of taken) await ctx.db.delete(row._id);
  return id;
}

/** One cell row found in a column: its body, and its box when the row carries it (the geo index). */
type Found = { waterBodyId: Id<'waterBodies'>; bbox?: Box };

/** One column's range in the index the walk reads. */
type Column = { z: number; x: number; minY: number; maxY: number };

/** A column read whole, up to `n` rows. */
async function takeColumn(ctx: MutationCtx, geo: boolean, c: Column, n: number): Promise<Found[]> {
  if (geo) {
    const rows = await ctx.db
      .query('waterBodyGeoCells')
      .withIndex('by_cell', (q) => q.eq('z', c.z).eq('x', c.x).gte('y', c.minY).lte('y', c.maxY))
      .take(n);
    return rows.map((r) => ({ waterBodyId: r.waterBodyId, bbox: r.bbox }));
  }
  const rows = await ctx.db
    .query('waterBodyCells')
    .withIndex('by_cell', (q) => q.eq('z', c.z).eq('x', c.x).gte('y', c.minY).lte('y', c.maxY))
    .take(n);
  return rows.map((r) => ({ waterBodyId: r.waterBodyId }));
}

/** One page of a crowded column: the execution's one paginated read. */
async function pageColumn(
  ctx: MutationCtx,
  geo: boolean,
  c: Column,
  cursor: string | null,
  numItems: number,
): Promise<{ found: Found[]; isDone: boolean; continueCursor: string }> {
  if (geo) {
    const res = await ctx.db
      .query('waterBodyGeoCells')
      .withIndex('by_cell', (q) => q.eq('z', c.z).eq('x', c.x).gte('y', c.minY).lte('y', c.maxY))
      .paginate({ cursor, numItems });
    return {
      found: res.page.map((r) => ({ waterBodyId: r.waterBodyId, bbox: r.bbox })),
      isDone: res.isDone,
      continueCursor: res.continueCursor,
    };
  }
  const res = await ctx.db
    .query('waterBodyCells')
    .withIndex('by_cell', (q) => q.eq('z', c.z).eq('x', c.x).gte('y', c.minY).lte('y', c.maxY))
    .paginate({ cursor, numItems });
  return {
    found: res.page.map((r) => ({ waterBodyId: r.waterBodyId })),
    isDone: res.isDone,
    continueCursor: res.continueCursor,
  };
}

/**
 * The box of each body found by the map's cells: its shape row's, or — a listed body with no shape row
 * yet (before the backfill) — the body's own. The geo index's rows carry theirs, so it reads nothing.
 */
async function boxesOf(ctx: MutationCtx, found: readonly Found[]): Promise<(Box | undefined)[]> {
  const shapes = await inWaves(found, (f) =>
    f.bbox !== undefined
      ? Promise.resolve(null)
      : ctx.db
          .query('waterBodyShapes')
          .withIndex('by_body', (q) => q.eq('waterBodyId', f.waterBodyId))
          .first(),
  );
  const known = found.map((f, k) => f.bbox ?? shapes[k]?.bbox);
  const unknown = found.filter((_, k) => known[k] === undefined).map((f) => f.waterBodyId);
  const bodies = await inWaves(unknown, (id) => ctx.db.get(id));
  let u = 0;
  return known.map((box) => box ?? bodies[u++]?.bbox);
}

/**
 * **One page of the walk**: the namesakes first (each name's towns, a page at a time, each town's box
 * and key added to the marks), then the pins (each key's or county's pinning bodies, marked), then the
 * boxes (the index's cells covering each, every rung, a column of cells an index range: each body
 * found whose box meets the box is marked). One `.paginate()` at most an execution: a namesake or pin
 * page, or a column holding more than a read's rows, each read alone. Every bound is the full page's
 * scaled by `scale`. The row is deleted when walked.
 */
async function walkStep(
  ctx: MutationCtx,
  row: MarkRow,
  now: number,
  me: string,
  scale: number,
  settle: Partial<MarkRow>,
): Promise<{ done: boolean; marked: number }> {
  let step = row.step ?? { phase: 'namesakes' as const, index: 0 };
  const seenAt = row.seenAt ?? now;
  const lease = { chain: me, chainUntil: now + MARKS_LEASE_MS };
  const cellRows = scaled(WALK_CELL_ROWS, scale);
  const queriesReserve = 2 * cellRows + 16;
  let marked = 0;
  // A phase with nothing left falls through to the next in the same execution; a paginated read
  // ends the execution (one `.paginate()` each).
  let all = row.all;

  let pins = row.pins;
  // Bytes a phase keeps back before reading another key's rows (whole boundaries, for namesakes).
  const roomFor = async (reserve: number) => {
    const m = await ctx.meta.getTransactionMetrics();
    return (
      m.bytesRead.remaining >= reserve &&
      m.bytesRead.used < WALK_PAGE_BYTES * scale &&
      m.databaseQueries.remaining >= queriesReserve
    );
  };
  const save = (next: NonNullable<MarkRow['step']>) =>
    ctx.db.patch(row._id, { ...settle, ...lease, all, pins, step: next });

  if (step.phase === 'namesakes') {
    // Each name's towns: one read a name, as many names as the page holds; a name with more towns
    // than one read is paged on its own (the execution's one `.paginate()`, and its last read).
    const townsRead = scaled(NAMESAKE_PAGE, scale);
    let reads = 0;
    const found = (towns: readonly Doc<'adminAreas'>[]) => {
      all = [...all, ...towns.map((a): MarkBox => reachBox(a.bbox))];
      pins = [...new Set([...pins, ...towns.map((a) => a.externalId)])];
    };
    for (;;) {
      const key = row.namesakes[step.index];
      if (key === undefined) break;
      const towns = ctx.db
        .query('adminAreas')
        .withIndex('by_level_state_name', (q) =>
          q.eq('level', 'town').eq('state', key.state).eq('name', key.name),
        );
      if (step.page !== undefined) {
        const page = await towns.paginate({
          cursor: step.page === '' ? null : step.page,
          numItems: townsRead,
          maximumBytesRead: NAMESAKE_PAGE_BYTES,
        });
        found(page.page);
        await save(
          page.isDone
            ? { phase: 'namesakes', index: step.index + 1 }
            : { phase: 'namesakes', index: step.index, page: page.continueCursor },
        );
        return { done: false, marked };
      }
      if (reads > 0 && !(await roomFor(NAMESAKE_PAGE_BYTES + WALK_BYTES_RESERVE))) {
        await save(step);
        return { done: false, marked };
      }
      const got = await towns.take(townsRead + 1);
      reads++;
      if (got.length > townsRead) {
        await save({ phase: 'namesakes', index: step.index, page: '' });
        return { done: false, marked };
      }
      found(got);
      step = { phase: 'namesakes', index: step.index + 1 };
    }
    // The towns found were added unmerged; merged once here, before the walk reads them.
    all = coalesceBoxes(all);
    step = { phase: 'pins', index: 0 };
  }

  if (step.phase === 'pins') {
    const entries = [
      ...pins.map((key) => ({ key, county: false })),
      ...row.pinCounties.map((key) => ({ key, county: true })),
    ];
    const pinRead = scaled(PIN_PAGE, scale);
    let reads = 0;
    for (;;) {
      const entry = entries[step.index];
      if (entry === undefined) break;
      if (reads > 0 && !(await roomFor(WALK_BYTES_RESERVE))) {
        await save(step);
        return { done: false, marked };
      }
      const pinning = ctx.db.query('bodyGeoPins').withIndex('by_key', (q) =>
        // A county's towns are its key and five digits more (`tiger/SSCCC` → `tiger/SSCCCsssss`).
        entry.county ? q.gt('key', entry.key).lt('key', `${entry.key}:`) : q.eq('key', entry.key),
      );
      if (step.page !== undefined) {
        // A key pinned by more bodies than one read: paged on its own, the execution's last read.
        const page = await pinning.paginate({
          cursor: step.page === '' ? null : step.page,
          numItems: pinRead,
        });
        marked += await markAll(
          ctx,
          page.page.map((p) => p.waterBodyId),
          false,
          seenAt,
          now,
        );
        await save(
          page.isDone
            ? { phase: 'pins', index: step.index + 1 }
            : { phase: 'pins', index: step.index, page: page.continueCursor },
        );
        return { done: false, marked };
      }
      const got = await pinning.take(pinRead + 1);
      reads++;
      if (got.length > pinRead) {
        await save({ phase: 'pins', index: step.index, page: '' });
        return { done: false, marked };
      }
      marked += await markAll(
        ctx,
        got.map((p) => p.waterBodyId),
        false,
        seenAt,
        now,
      );
      step = { phase: 'pins', index: step.index + 1 };
    }
    step = { phase: 'boxes', index: 0 };
  }

  const boxes = [
    ...all.map((box) => ({ box, capped: false })),
    // A row queued before the neighbor index's marks may still carry capped boxes: walked the same way.
    ...row.capped.map((box) => ({ box, capped: true })),
  ];
  const geo = (row.source ?? 'cells') === 'geo';
  const ladder = geo ? GEO_LADDER : WATER_BODY_LADDER;
  const maxColumns = scaled(WALK_COLUMNS, scale);
  const maxBodies = scaled(WALK_BODIES, scale);
  let { index } = step;
  let z = step.z ?? ladder.minZ;
  // The column within the rung's range (`step.i`): each column of the box's cells is one index range.
  let i = step.i ?? 0;
  let page = step.page;
  let columns = 0;
  let bodies = 0;
  let examined = new Set<string>();
  // Each body found in a column: its box tested against the walked box, and marked if it meets it.
  const visit = async (entry: { box: MarkBox; capped: boolean }, found: readonly Found[]) => {
    const fresh = found.filter((f) => {
      if (f.waterBodyId === entry.box.skip || examined.has(f.waterBodyId)) return false;
      examined.add(f.waterBodyId);
      return true;
    });
    bodies += fresh.length;
    const boxesFound = await boxesOf(ctx, fresh);
    const meeting = fresh
      .filter((_, k) => {
        const box = boxesFound[k];
        return box !== undefined && bboxIntersects(box as BBox, entry.box);
      })
      .map((f) => f.waterBodyId);
    marked += await markAll(ctx, meeting, entry.capped, seenAt, now);
  };
  for (;;) {
    const entry = boxes[index];
    if (entry === undefined) {
      await ctx.db.delete(row._id);
      return { done: true, marked };
    }
    if (z > ladder.maxZ) {
      index++;
      z = ladder.minZ;
      i = 0;
      examined = new Set();
      continue;
    }
    const range = cellRangeCovering(entry.box, z);
    if (i > range.maxX - range.minX) {
      z++;
      i = 0;
      continue;
    }
    if (columns >= maxColumns || bodies >= maxBodies) break;
    if (columns > 0 && !(await roomFor(WALK_BYTES_RESERVE))) break;
    const column: Column = { z, x: range.minX + i, minY: range.minY, maxY: range.maxY };
    if (page !== undefined) {
      // A crowded column, paged on its own: the one paginated read of this execution, and its last.
      const res = await pageColumn(ctx, geo, column, page === '' ? null : page, cellRows);
      columns++;
      await visit(entry, res.found);
      if (res.isDone) {
        page = undefined;
        i++;
      } else page = res.continueCursor;
      break;
    }
    const rows = await takeColumn(ctx, geo, column, cellRows + 1);
    columns++;
    if (rows.length > cellRows) {
      // Too many for one read: the next execution pages this column from its start.
      page = '';
      break;
    }
    await visit(entry, rows);
    i++;
  }
  await save({ phase: 'boxes', index, z, i, ...(page !== undefined ? { page } : {}) });
  return { done: false, marked };
}

/** What one page did, for the run that drives it. */
export type PageState = 'held' | 'idle' | 'folded' | 'walking' | 'walked';
export interface PageResult {
  state: PageState;
  marked: number;
  /** What the page read, from its own metrics: so a run can log its heaviest page. */
  read: { bytes: number; documents: number; queries: number };
}

/**
 * **One page of the walk, in its own transaction** — run by {@link drainMarks}. The run holding the
 * `active` row walks one page of it; a run finding it held by another, its lease fresh, stops at once.
 * With no active row the page folds the queued rows into one and holds it — and walks nothing yet, so
 * a walk whose first page throws exists to record the failure against. `slow`: the last page ran past
 * {@link SLOW_PAGE_MS}, so this one is half the size. A page that goes through clears the walk's
 * failures (and their mirror) and doubles its page back toward a full one.
 *
 * Its reads are the active row, the walked columns and their bodies' facts rows — never the queued
 * range once a walk is folded: whether more waits behind it is {@link drainMarks}' own query, after
 * the page, so a writer queueing a change never conflicts with a page.
 */
export const walkPage = internalMutation({
  args: { chain: v.string(), slow: v.optional(v.boolean()) },
  handler: async (ctx, { chain: me, slow }): Promise<PageResult> => {
    const now = Date.now();
    const metrics = async () => {
      const m = await ctx.meta.getTransactionMetrics();
      return {
        bytes: m.bytesRead.used,
        documents: m.documentsRead.used,
        queries: m.databaseQueries.used,
      };
    };
    const row = await ctx.db
      .query('bodyGeoMarkQueue')
      .withIndex('by_stage_at', (q) => q.eq('stage', 'active'))
      .first();
    if (row !== null && row.chain !== me && (row.chainUntil ?? 0) > now) {
      return { state: 'held', marked: 0, read: await metrics() };
    }
    if (row === null) {
      const id = await foldQueued(ctx, now, me);
      return { state: id === null ? 'idle' : 'folded', marked: 0, read: await metrics() };
    }
    const scale = slow ? halved(row.pageScale ?? 1) : (row.pageScale ?? 1);
    // Going through is progress, by the shared rule: the count, its class and any parking cleared.
    const progress = nextAttemptState(row, { kind: 'progress' }, now);
    // A slow page's half sticks until a page runs quick again; a quick one doubles back.
    const settle = { pageScale: slow ? scale : doubled(scale), ...(progress ?? {}) };
    // The one seam a test makes a page fail by (`asItem`, keyed by the walk's row): its class crosses.
    const r = await asItem(row._id, () => walkStep(ctx, row, now, me, scale, settle));
    if (progress !== null) await clearFailure(ctx, 'geoMarks', row._id);
    return { state: r.done ? 'walked' : 'walking', marked: r.marked, read: await metrics() };
  },
});

/**
 * **A page threw: record it on the walk** (the founder's ruling F3) — run by {@link drainMarks} after
 * a {@link walkPage} that threw, whose writes rolled back. Above the smallest page the walk's page is
 * halved and nothing is counted (a failure from size resolves itself as the page shrinks). At the
 * smallest, the failure counts by the shared rule (`lib/attempts`), mirrored as `geoMarks` for Health:
 * the third in a row parks the walk (`stage: 'parked'`, its lease let go), and a failure while the
 * daily retry has it keeps it parked. `gone`: no walk this run holds (another took it over, or it
 * ended), so nothing is recorded.
 */
export const recordWalkFailure = internalMutation({
  args: { chain: v.string(), errorClass: v.string() },
  handler: async (ctx, { chain, errorClass }): Promise<'gone' | 'halved' | 'failed' | 'parked'> => {
    const now = Date.now();
    const row = await ctx.db
      .query('bodyGeoMarkQueue')
      .withIndex('by_stage_at', (q) => q.eq('stage', 'active'))
      .first();
    // A walk this run took over from a run whose lease lapsed still names the old chain: the page
    // that would have written this one's rolled back with its throw. Recorded all the same, and
    // adopted; only a walk another run holds under a live lease is not this run's.
    if (row === null || (row.chain !== chain && (row.chainUntil ?? 0) > now)) return 'gone';
    const scale = row.pageScale ?? 1;
    // The lease runs on through the pause before the run tries again.
    const lease = { chain, chainUntil: now + MARKS_LEASE_MS };
    if (!atSmallest(scale)) {
      await ctx.db.patch(row._id, { ...lease, pageScale: halved(scale) });
      return 'halved';
    }
    // Un-parked by the daily retry and not yet through a page: its failure is the retry's.
    const byDailyRetry = row.parkedAt !== undefined && row.retriedAt !== undefined;
    const { next } = failedAttempt(row, errorClass, now, byDailyRetry);
    const parked = next.parkedAt !== undefined;
    await ctx.db.patch(row._id, {
      ...next,
      ...(parked ? { stage: 'parked', chain: undefined, chainUntil: undefined } : lease),
    });
    await mirrorFailure(ctx, 'geoMarks', row._id, next, now);
    return parked ? 'parked' : 'failed';
  },
});

/** Whether changes wait in the queue — the run's own small read, after a walk ends. */
export const queuedWaiting = internalQuery({
  args: {},
  handler: async (ctx): Promise<boolean> =>
    (await ctx.db
      .query('bodyGeoMarkQueue')
      .withIndex('by_stage_at', (q) => q.eq('stage', 'queued'))
      .first()) !== null,
});

/**
 * **The walker of the marks by place** (D364, `lib/geoMarks.ts`): an action holding the walk's lease,
 * running its pages ({@link walkPage}) one transaction each until the walk ends and nothing waits
 * behind it, or {@link RUN_BUDGET_MS} passes and a fresh run takes over. A run finding the walk held by
 * another stops at once — so the one run a transaction every writer schedules, however many, comes to
 * a single walk. A run that dies leaves its lease to lapse ({@link MARKS_LEASE_MS}); the next scheduled
 * run, or the drift repair's (`kickMarks`), takes the walk on where it stood. Idempotent: walking a box
 * again marks nothing new (`markRow`).
 *
 * A page that throws is recorded ({@link recordWalkFailure}) and tried again after
 * {@link FAILURE_PAUSE_MS} by a fresh run holding the same lease — smaller, until it parks.
 *
 * **Why a later walk may pass a parked one** (the founder's ruling F3): a mark only ever moves a facts
 * row's `staleAt` forward, never back, and whether a body needs a mark is judged per walk, against that
 * walk's own `seenAt` (`markRow`'s skip). So a later walk marking a body first can't make the parked
 * walk's mark unneeded: when the parked walk runs again it compares the row against *its* `seenAt`,
 * which is older, and the later walk's mark — made after it — already sits past that, so the body was
 * marked after the parked walk's change committed, which is all its mark was for. And a body the later
 * walk never reaches keeps waiting for the parked walk, stale or not as it was: overtaking adds marks,
 * it never removes one. What a parked walk owes is owed until it is walked (the daily retry) — and
 * Health reads red meanwhile.
 */
export const drainMarks = internalAction({
  args: { chain: v.optional(v.string()) },
  handler: async (
    ctx,
    { chain },
  ): Promise<{
    state: PageState | 'handed on' | 'halved' | 'failed' | 'parked' | 'gone';
    pages: number;
    marked: number;
  }> => {
    const started = Date.now();
    const me = chain ?? `${started}-${Math.random().toString(36).slice(2, 10)}`;
    let pages = 0;
    let marked = 0;
    let slow = false;
    let slowest = 0;
    let heaviest = { bytes: 0, documents: 0, queries: 0 };
    const done = (state: PageState | 'handed on' | 'halved' | 'failed' | 'parked' | 'gone') => {
      if (pages > 0) {
        console.log(
          `geoWalk.drainMarks: ${pages} pages, ${marked} marked, slowest ${slowest} ms, heaviest ${heaviest.bytes} B / ${heaviest.documents} docs / ${heaviest.queries} queries (${state})`,
        );
      }
      return { state, pages, marked };
    };
    for (;;) {
      if (pages > 0 && Date.now() - started >= RUN_BUDGET_MS) {
        await ctx.scheduler.runAfter(0, internal.geoWalk.drainMarks, { chain: me });
        return done('handed on');
      }
      const t0 = Date.now();
      let r: PageResult;
      try {
        r = await ctx.runMutation(internal.geoWalk.walkPage, {
          chain: me,
          ...(slow ? { slow: true } : {}),
        });
      } catch (err) {
        const outcome = await ctx.runMutation(internal.geoWalk.recordWalkFailure, {
          chain: me,
          errorClass: errorClassOf(err),
        });
        if (outcome === 'gone') return done(outcome);
        // Parked: out of the way, so the next run folds whatever waits behind it at once.
        await ctx.scheduler.runAfter(
          outcome === 'parked' ? 0 : FAILURE_PAUSE_MS,
          internal.geoWalk.drainMarks,
          { chain: me },
        );
        return done(outcome);
      }
      const ms = Date.now() - t0;
      pages++;
      marked += r.marked;
      slowest = Math.max(slowest, ms);
      if (r.read.bytes > heaviest.bytes) heaviest = r.read;
      slow = ms > SLOW_PAGE_MS;
      if (r.state === 'held' || r.state === 'idle') return done(r.state);
      if (r.state === 'walked' && !(await ctx.runQuery(internal.geoWalk.queuedWaiting, {}))) {
        return done(r.state);
      }
    }
  },
});

/**
 * The drift repair's net under the walker: queued marks with no walk, or a walk whose run died (its
 * lease lapsed), get a run. A parked walk alone gets none: it waits for the daily retry, and kicking it
 * every half hour would only fail it again. (`by_stage_at` sorts `active`, `parked`, `queued`, so
 * each stage is read on its own.)
 */
export async function kickMarks(ctx: MutationCtx, now: number): Promise<boolean> {
  const active = await ctx.db
    .query('bodyGeoMarkQueue')
    .withIndex('by_stage_at', (q) => q.eq('stage', 'active'))
    .first();
  if (active !== null) {
    if ((active.chainUntil ?? 0) > now) return false;
  } else {
    const queued = await ctx.db
      .query('bodyGeoMarkQueue')
      .withIndex('by_stage_at', (q) => q.eq('stage', 'queued'))
      .first();
    if (queued === null) return false;
  }
  await ctx.scheduler.runAfter(0, internal.geoWalk.drainMarks, {});
  return true;
}

/**
 * **The daily retry of a parked walk** (the founder's ruling F3) — run by *retry parked body geometry*
 * (`bodyGeo.computeDue` with `parked`). The oldest parked walk goes back to work at the smallest page,
 * held by a run scheduled here, when no other walk is active (one walk at a time: the walker holds the
 * one active row). A failure there keeps it parked (`recordWalkFailure`, as the daily retry's); a page
 * that goes through clears it like any progress, and a walk that finishes clears its mirror.
 */
export const retryParkedWalks = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ unparked: number }> => {
    const now = Date.now();
    const active = await ctx.db
      .query('bodyGeoMarkQueue')
      .withIndex('by_stage_at', (q) => q.eq('stage', 'active'))
      .first();
    if (active !== null) return { unparked: 0 };
    // The one parked longest: a failure re-stamps `parkedAt`, so a walk that fails every retry goes
    // to the back and never starves the others (the queue's own order, `at`, never moves).
    const candidates = await ctx.db
      .query('bodyGeoMarkQueue')
      .withIndex('by_stage_at', (q) => q.eq('stage', 'parked'))
      .take(PARKED_READ);
    const parked = candidates.reduce<MarkRow | null>(
      (best, r) => (best === null || (r.parkedAt ?? r.at) < (best.parkedAt ?? best.at) ? r : best),
      null,
    );
    if (parked === null) return { unparked: 0 };
    const chain = `retry-${now}-${Math.random().toString(36).slice(2, 10)}`;
    await ctx.db.patch(parked._id, {
      stage: 'active',
      pageScale: MIN_PAGE_SCALE,
      retriedAt: now,
      chain,
      chainUntil: now + MARKS_LEASE_MS,
    });
    await ctx.scheduler.runAfter(0, internal.geoWalk.drainMarks, { chain });
    return { unparked: 1 };
  },
});
