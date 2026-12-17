/**
 * **Where geometry's two slow nets are** (B01-8i, Machinery › Geometry): the drift check's lap and
 * the weekly missing-row walk, one `geometryWalks` row each, written by its own cron alone
 * (`bodyGeo.repairDrift`, `bodyGeoMissing.repairMissing`). One writer a row, so a count kept here never
 * contends with another writer and never drifts from one it missed — unlike the *Due* and *Not
 * computed* counts, whose field a dozen writers move, which the page reads bounded instead
 * (`machineryGeometry.overview`).
 *
 * The rules are pure ({@link nextDriftLap}, {@link nextMissingWalk}); the two writers below read the
 * row, apply them and write it back.
 */

import type { Doc } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

export type GeometryWalkKind = Doc<'geometryWalks'>['kind'];

/** The row of one walk, or `null` before its cron first wrote it. */
export function walkRowOf(
  ctx: QueryCtx,
  kind: GeometryWalkKind,
): Promise<Doc<'geometryWalks'> | null> {
  return ctx.db
    .query('geometryWalks')
    .withIndex('by_kind', (q) => q.eq('kind', kind))
    .first();
}

// ── The drift check's lap ─────────────────────────────────────────────────────────────────────

/** A drift lap as the row keeps it. */
export type DriftLap = {
  lapStartedAt: number;
  lapChecked: number;
  lastLapRows?: number;
  lastLapMs?: number;
};

/**
 * **The lap after one drift tick.** The check walks its facts rows checked longest ago first, so the
 * walk has come round exactly when it reads a row checked since this lap began: `wrapAt` is how many
 * rows the tick checked before that one (`null`: it read none). Then the lap closes — its rows those it
 * had plus the tick's before the wrap, its length from its start to now — and a new one begins now,
 * holding every row the tick checked (each was stamped now, inside the new lap). Otherwise the tick's
 * rows are added. Before the first tick there is no lap: one begins.
 *
 * A lap's row count is the facts rows' count give or take one tick's (the rows checked before the
 * wrap close one lap and open the next): *about*, never a census.
 */
export function nextDriftLap(
  prev: DriftLap | null,
  tick: { checked: number; wrapAt: number | null; now: number },
): DriftLap {
  const { checked, wrapAt, now } = tick;
  if (prev === null) return { lapStartedAt: now, lapChecked: checked };
  if (wrapAt === null) return { ...prev, lapChecked: prev.lapChecked + checked };
  return {
    lapStartedAt: now,
    lapChecked: checked,
    lastLapRows: prev.lapChecked + wrapAt,
    lastLapMs: Math.max(0, now - prev.lapStartedAt),
  };
}

/** A drift lap from its row, or `null` for none yet. */
export function driftLapOf(row: Doc<'geometryWalks'> | null): DriftLap | null {
  if (row === null || row.lapStartedAt === undefined) return null;
  return {
    lapStartedAt: row.lapStartedAt,
    lapChecked: row.lapChecked ?? 0,
    ...(row.lastLapRows !== undefined && { lastLapRows: row.lastLapRows }),
    ...(row.lastLapMs !== undefined && { lastLapMs: row.lastLapMs }),
  };
}

/** The drift tick's write: its lap moved on by {@link nextDriftLap}. */
export async function writeDriftLap(
  ctx: MutationCtx,
  row: Doc<'geometryWalks'> | null,
  tick: { checked: number; wrapAt: number | null; now: number },
): Promise<void> {
  const next = nextDriftLap(driftLapOf(row), tick);
  if (row === null) {
    await ctx.db.insert('geometryWalks', { kind: 'drift', ...next, updatedAt: tick.now });
  } else {
    await ctx.db.patch(row._id, { ...next, updatedAt: tick.now });
  }
}

// ── The weekly missing-row walk ────────────────────────────────────────────────────────────────

/** A missing-row walk as the row keeps it. */
export type MissingWalk = {
  walkStartedAt: number;
  pages: number;
  checked: number;
  missing: number;
  failed: number;
  done: boolean;
  /** Cut short where the deployment stopped writing shared data (B07 §2.3): not done, not walking. */
  stopped?: boolean;
  lastFoundAt?: number;
  lastFound?: number;
};

/** One page of the walk, as it ends. */
export type MissingPage = {
  /** The walk's tick (its first page's clock), which every page carries. */
  tickAt: number;
  /** The tick's own page: a new walk begins. */
  first: boolean;
  checked: number;
  missing: number;
  failed: number;
  /** The library's last page: the walk is done. */
  isDone: boolean;
  /**
   * The switch cut the walk here (B07 §2.3): no page was read, so nothing is counted — the walk is
   * marked stopped as it stood, unfinished, and never reads as done.
   */
  stopped?: boolean;
};

/**
 * **The walk after one page.** The tick's page begins a walk (what the last one found kept); a later
 * page adds to the walk its tick began — and to no other (`null`: a page of an earlier walk, still
 * running when a new one began, writes nothing). A walk done with bodies missing is the last that
 * found any.
 */
export function nextMissingWalk(prev: MissingWalk | null, page: MissingPage): MissingWalk | null {
  const kept = {
    ...(prev?.lastFoundAt !== undefined && { lastFoundAt: prev.lastFoundAt }),
    ...(prev?.lastFound !== undefined && { lastFound: prev.lastFound }),
  };
  // A stop reads nothing: it marks the walk its tick began stopped, every count as it stood — no
  // page added, never done, never the last that found any (B07 §2.3).
  if (page.stopped === true) {
    if (prev === null || prev.walkStartedAt !== page.tickAt) return null;
    return { ...prev, done: false, stopped: true };
  }
  let walk: MissingWalk;
  if (page.first) {
    walk = {
      walkStartedAt: page.tickAt,
      pages: 1,
      checked: page.checked,
      missing: page.missing,
      failed: page.failed,
      done: page.isDone,
      ...kept,
    };
  } else {
    if (prev === null || prev.walkStartedAt !== page.tickAt) return null;
    walk = {
      ...prev,
      pages: prev.pages + 1,
      checked: prev.checked + page.checked,
      missing: prev.missing + page.missing,
      failed: prev.failed + page.failed,
      done: page.isDone,
    };
  }
  delete walk.stopped;
  if (walk.done && walk.missing > 0) {
    walk.lastFoundAt = walk.walkStartedAt;
    walk.lastFound = walk.missing;
  }
  return walk;
}

/** A missing-row walk from its row, or `null` for none yet. */
export function missingWalkOf(row: Doc<'geometryWalks'> | null): MissingWalk | null {
  if (row === null || row.walkStartedAt === undefined) return null;
  return {
    walkStartedAt: row.walkStartedAt,
    pages: row.pages ?? 0,
    checked: row.checked ?? 0,
    missing: row.missing ?? 0,
    failed: row.failed ?? 0,
    done: row.done ?? false,
    ...(row.stopped === true && { stopped: true }),
    ...(row.lastFoundAt !== undefined && { lastFoundAt: row.lastFoundAt }),
    ...(row.lastFound !== undefined && { lastFound: row.lastFound }),
  };
}

/** One page's write: the walk moved on by {@link nextMissingWalk} (nothing for an earlier walk's page). */
export async function writeMissingWalk(
  ctx: MutationCtx,
  page: MissingPage,
  now: number,
): Promise<void> {
  const row = await walkRowOf(ctx, 'missing');
  const next = nextMissingWalk(missingWalkOf(row), page);
  if (next === null) return;
  if (row === null) {
    await ctx.db.insert('geometryWalks', { kind: 'missing', ...next, updatedAt: now });
  } else {
    // A walk that isn't stopped clears the mark an earlier one left (`undefined` removes it).
    await ctx.db.patch(row._id, { ...next, stopped: next.stopped, updatedAt: now });
  }
}
