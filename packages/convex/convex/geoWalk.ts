/**
 * **The walker of the marks by place** (D364) — moved out of `bodyGeo.ts` at the neighbor index's
 * seams, so the walk and the search can change in separate hands. The queue and its rules are
 * `lib/geoMarks.ts`; this drains it: one page a run, under a lease, marking the bodies a change can
 * reach (`markForPlace`).
 *
 * `bodyGeo.drainMarks` still exists, as a forwarder to {@link drainMarks} here, so a run scheduled
 * under the old path before this deploy still starts the walk; it goes with the later narrow.
 */

import { bboxIntersects, cellRangeCovering } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { WATER_BODY_LADDER } from './lib/cellIndex';
import { coalesceBoxes, type MarkBox, type NamesakeKey, reachBox } from './lib/geoMarks';

/** Queued rows one fold takes at most. */
export const FOLD_ROWS = 100;
/** Entries one fold gathers at most (it stops at the row that would pass it; one row always). */
export const FOLD_ENTRIES = 4_000;
/** How long a run holds the walk past its last page before another run may take it over. */
export const MARKS_LEASE_MS = 2 * 60_000;
/** Cell columns one walk page reads at most (a column is one index range, every cell of it). */
export const WALK_COLUMNS = 400;
/** Bodies one walk page examines at most (a shape row and a facts row each, perhaps a write). */
export const WALK_BODIES = 300;
/** Cell rows one column read takes; a column holding more is paged on its own. */
export const WALK_CELL_ROWS = 128;
/** Towns one namesake page reads (whole boundaries), and its byte cap. */
const NAMESAKE_PAGE = 16;
const NAMESAKE_PAGE_BYTES = 4 * 1024 * 1024;
/** Pin rows one pin page reads. */
const PIN_PAGE = 200;
/** What a walk page keeps back for the cell it is about to read: its rows' shape and facts rows. */
const WALK_BYTES_RESERVE = 4 * 1024 * 1024;
const WALK_QUERIES_RESERVE = 3 * WALK_CELL_ROWS + 16;

type MarkRow = Doc<'bodyGeoMarkQueue'>;

/**
 * **Mark a body for a change by place** (D364): its facts row moved to stale — every body for an `all`
 * box, only a capped search for a `capped` one, or a row being recomputed (stale), whose computation
 * may store it capped from the ranks it read. A row marked since the walker first read the change
 * (`staleAt` past `seenAt`, the walk's own marks included) needs no second mark: any computation that read the old inputs read a
 * mark older than the change, which that later mark already moved past (`store` keeps it stale). A
 * body with no row is owed its first computation — given a row, as `markGeoStale` does.
 */
async function markForPlace(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  cappedOnly: boolean,
  seenAt: number,
  now: number,
): Promise<number> {
  const row = await ctx.db
    .query('bodyGeoFacts')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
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

/**
 * **Fold the queued marks into one walk**: up to {@link FOLD_ROWS} rows, oldest first, their lists
 * joined and their overlapping boxes merged (`coalesceBoxes`), written as the one `active` row this run
 * holds, the rows folded in deleted. `seenAt` is now: every change folded committed before this read.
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
  });
  for (const row of taken) await ctx.db.delete(row._id);
  return id;
}

/**
 * **One page of the walk**: the namesakes first (each name's towns, a page at a time, each town's box
 * and key added to the marks), then the pins (each key's or county's pinning bodies, marked), then the
 * boxes (the water-body cells covering each, every rung, a column of cells an index range: each body
 * found whose box meets the box is marked). One `.paginate()` at most an execution: a namesake or pin
 * page, or a column holding more than {@link WALK_CELL_ROWS} rows, each read alone. The row is
 * deleted when walked.
 */
async function walkStep(
  ctx: MutationCtx,
  row: MarkRow,
  now: number,
  me: string,
): Promise<{ done: boolean; marked: number }> {
  let step = row.step ?? { phase: 'namesakes' as const, index: 0 };
  const seenAt = row.seenAt ?? now;
  const lease = { chain: me, chainUntil: now + MARKS_LEASE_MS };
  let marked = 0;
  // A phase with nothing left falls through to the next in the same execution; a paginated read
  // ends the execution (one `.paginate()` each).
  let all = row.all;

  let pins = row.pins;
  // Bytes a phase keeps back before reading another key's rows (whole boundaries, for namesakes).
  const roomFor = async (reserve: number) => {
    const m = await ctx.meta.getTransactionMetrics();
    return m.bytesRead.remaining >= reserve && m.databaseQueries.remaining >= WALK_QUERIES_RESERVE;
  };
  const save = (next: NonNullable<MarkRow['step']>) =>
    ctx.db.patch(row._id, { ...lease, all, pins, step: next });

  if (step.phase === 'namesakes') {
    // Each name's towns: one read a name, as many names as the page holds; a name with more towns
    // than one read is paged on its own (the execution's one `.paginate()`, and its last read).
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
          numItems: NAMESAKE_PAGE,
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
      const got = await towns.take(NAMESAKE_PAGE + 1);
      reads++;
      if (got.length > NAMESAKE_PAGE) {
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
          numItems: PIN_PAGE,
        });
        for (const pin of page.page) {
          marked += await markForPlace(ctx, pin.waterBodyId, false, seenAt, now);
        }
        await save(
          page.isDone
            ? { phase: 'pins', index: step.index + 1 }
            : { phase: 'pins', index: step.index, page: page.continueCursor },
        );
        return { done: false, marked };
      }
      const got = await pinning.take(PIN_PAGE + 1);
      reads++;
      if (got.length > PIN_PAGE) {
        await save({ phase: 'pins', index: step.index, page: '' });
        return { done: false, marked };
      }
      for (const pin of got) marked += await markForPlace(ctx, pin.waterBodyId, false, seenAt, now);
      step = { phase: 'pins', index: step.index + 1 };
    }
    step = { phase: 'boxes', index: 0 };
  }

  const boxes = [
    ...all.map((box) => ({ box, capped: false })),
    ...row.capped.map((box) => ({ box, capped: true })),
  ];
  const minZ = WATER_BODY_LADDER.minZ;
  let { index } = step;
  let z = step.z ?? minZ;
  // The column within the rung's range (`step.i`): each column of the box's cells is one index range.
  let i = step.i ?? 0;
  let page = step.page;
  let columns = 0;
  let bodies = 0;
  let examined = new Set<string>();
  // Each body found in a column: its box tested against the walked box, and marked if it meets it.
  const visit = async (
    entry: { box: MarkBox; capped: boolean },
    found: readonly Id<'waterBodies'>[],
  ) => {
    for (const id of found) {
      if (id === entry.box.skip || examined.has(id)) continue;
      examined.add(id);
      bodies++;
      const shape = await ctx.db
        .query('waterBodyShapes')
        .withIndex('by_body', (q) => q.eq('waterBodyId', id))
        .first();
      // A listed body with no shape row yet (before the backfill) is read whole for its box.
      const box = shape?.bbox ?? (await ctx.db.get(id))?.bbox;
      if (box === undefined || !bboxIntersects(box, entry.box)) continue;
      marked += await markForPlace(ctx, id, entry.capped, seenAt, now);
    }
  };
  for (;;) {
    const entry = boxes[index];
    if (entry === undefined) {
      await ctx.db.delete(row._id);
      return { done: true, marked };
    }
    if (z > WATER_BODY_LADDER.maxZ) {
      index++;
      z = minZ;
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
    if (columns >= WALK_COLUMNS || bodies >= WALK_BODIES) break;
    if (columns > 0) {
      const m = await ctx.meta.getTransactionMetrics();
      if (
        m.bytesRead.remaining < WALK_BYTES_RESERVE ||
        m.databaseQueries.remaining < WALK_QUERIES_RESERVE
      ) {
        break;
      }
    }
    const x = range.minX + i;
    const column = () =>
      ctx.db
        .query('waterBodyCells')
        .withIndex('by_cell', (q) =>
          q.eq('z', z).eq('x', x).gte('y', range.minY).lte('y', range.maxY),
        );
    if (page !== undefined) {
      // A crowded column, paged on its own: the one paginated read of this execution, and its last.
      const res = await column().paginate({
        cursor: page === '' ? null : page,
        numItems: WALK_CELL_ROWS,
      });
      columns++;
      await visit(
        entry,
        res.page.map((r) => r.waterBodyId),
      );
      if (res.isDone) {
        page = undefined;
        i++;
      } else page = res.continueCursor;
      break;
    }
    const rows = await column().take(WALK_CELL_ROWS + 1);
    columns++;
    if (rows.length > WALK_CELL_ROWS) {
      // Too many for one read: the next execution pages this column from its start.
      page = '';
      break;
    }
    await visit(
      entry,
      rows.map((r) => r.waterBodyId),
    );
    i++;
  }
  await save({ phase: 'boxes', index, z, i, ...(page !== undefined ? { page } : {}) });
  return { done: false, marked };
}

/**
 * **The walker of the marks by place** (D364, `lib/geoMarks.ts`): one page a run, chaining itself while
 * work is left. The run holding the `active` row walks it; a run finding it held by another, its lease
 * fresh, stops at once — so the one run a transaction every writer schedules, however many, folds into
 * a single walk. With no active row the run folds the queued rows into one, holds it and walks its
 * first page. A
 * run that dies leaves its lease to lapse ({@link MARKS_LEASE_MS}); the next scheduled run, or the drift
 * repair's (`kickMarks`), takes the walk on where it stood. Idempotent: walking a box again marks
 * nothing new (`markForPlace`).
 */
export const drainMarks = internalMutation({
  args: { chain: v.optional(v.string()) },
  handler: async (
    ctx,
    { chain },
  ): Promise<{ state: 'held' | 'idle' | 'folded' | 'walking' | 'walked'; marked: number }> => {
    const now = Date.now();
    const me = chain ?? `${now}-${Math.random().toString(36).slice(2, 10)}`;
    const active = await ctx.db
      .query('bodyGeoMarkQueue')
      .withIndex('by_stage_at', (q) => q.eq('stage', 'active'))
      .first();
    let row = active;
    if (row !== null && row.chain !== me && (row.chainUntil ?? 0) > now) {
      return { state: 'held', marked: 0 };
    }
    let folded = false;
    if (row === null) {
      const id = await foldQueued(ctx, now, me);
      if (id === null) return { state: 'idle', marked: 0 };
      row = (await ctx.db.get(id)) as MarkRow;
      folded = true;
    }
    const r = await walkStep(ctx, row, now, me);
    // More to do — this walk, or changes queued behind it — chains on; else the run ends here.
    const more =
      !r.done ||
      (await ctx.db
        .query('bodyGeoMarkQueue')
        .withIndex('by_stage_at', (q) => q.eq('stage', 'queued'))
        .first()) !== null;
    if (more) await ctx.scheduler.runAfter(0, internal.geoWalk.drainMarks, { chain: me });
    return { state: r.done ? 'walked' : folded ? 'folded' : 'walking', marked: r.marked };
  },
});

/** The drift repair's net under the walker: marks queued with no live run get one. */
export async function kickMarks(ctx: MutationCtx, now: number): Promise<boolean> {
  const head = await ctx.db.query('bodyGeoMarkQueue').withIndex('by_stage_at').first();
  if (head === null) return false;
  if (head.stage === 'active' && (head.chainUntil ?? 0) > now) return false;
  await ctx.scheduler.runAfter(0, internal.geoWalk.drainMarks, {});
  return true;
}

/**
 * **The daily retry of a parked walk** (the founder's ruling F3) — run by *retry parked body
 * geometry* (`bodyGeo.computeDue` with `parked`). A seam: it un-parks nothing yet; the walker's
 * hardening fills it.
 */
export const retryParkedWalks = internalMutation({
  args: {},
  handler: async (): Promise<{ unparked: number }> => ({ unparked: 0 }),
});
