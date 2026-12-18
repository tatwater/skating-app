/**
 * **Machinery › Geometry's own reads** (B01-8i, board 6.14), beside the family scaffold's
 * (`machineryFamily.ts`) and Health's one summary. Both `machinery.read`, both bounded, both paced at
 * ten minutes on the web; neither reads a `waterBodies` document (its polygon).
 *
 * - **`overview({ now })`** — the head's counts and what the rows and details say beyond the scaffold:
 *   - *Due for a recompute*: facts rows stale and not parked (`bodyGeoFacts.by_parked_stale`,
 *     `parkedAt` absent and `staleAt > 0`), read to {@link GEOMETRY_DUE_CAP} and one past it (*200+*);
 *   - *Not computed yet*: of those and of the parked facts rows (`by_parked`, to
 *     {@link GEOMETRY_PARKED_CAP} and one past it), the rows never computed (`computedAt` absent) — a
 *     floor once either read is capped — over the library's body count (`bodyLibraryCounts`, one row);
 *   - *Parked*: the computation's parked mirror rows (`jobFailures.by_job_parked`, `bodyGeo`, small),
 *     to {@link GEOMETRY_PARKED_CAP} and one past it (*20+*), Health's own cap;
 *   - the drift check's pace (the code's: {@link DRIFT_BATCH} a half hour) and lap, and the weekly
 *     walk's last walk (`geometryWalks`, two rows, each kept by its own cron);
 *   - the retry's and the drift check's newest run rows (counts only), for the retry's sub-line and
 *     *Why they were behind*'s last run.
 *
 *   **Why *Due* and *Not computed* are read, not counted at the write** (6.14's question 3): a dozen
 *   writers move `staleAt` (`markGeoStale` from every body creation, outline import, merge, boundary
 *   change, mark walk and seed; the store; the drift; the walk) across five modules. A counter beside
 *   them would be one hot row every corpus-load mutation and the compute's six concurrent stores
 *   contend on, and a writer it missed would leave it wrong for good, with nothing to bring it back. A
 *   capped read of the index is right by construction: about 200 rows, small while a load is fresh
 *   (a new body's row holds only its mark), every ten minutes while the page is open. A row count is
 *   not a byte bound, though — a computed row holds its neighbors' rings, uncapped in count — so both
 *   facts reads are `lib/readBudget` {@link RangeWalk}s against one budget for the query
 *   ({@link CHARGED_QUERY_BUDGET}), each row charged what it weighs: each range's first row first
 *   (room for both at the document limit), then *Due* to its cap, then the parked facts. A range the
 *   budget stopped is capped (*N+*), as one past its cap is.
 * - **`parked({ now })`** — the parked bodies, oldest parked first, to {@link GEOMETRY_PARKED_LISTED}:
 *   each mirror row's tries, class, clocks, and the body's name and states from its body-wide library
 *   row (`bodyLibraryRows.by_body`; its names and aliases are uncapped, so each is read as it weighs
 *   against the query's budget, and the list stops, saying *more*, before one the budget can't hold)
 *   — bodies aren't personal, so they are named. Mounted only with the *Parked* section.
 *
 * Both answer on the caller's clock (core's `callerNow` with Machinery's slack), so a paced read
 * re-runs only when the caller asks again.
 */

import {
  ALL_LANE,
  callerNow,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  SCOPE_ALL,
  TOTAL_KEY,
} from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { DRIFT_BATCH, MISSING_PAGE } from './bodyGeo';
import { requireCapability } from './lib/auth';
import { readCount } from './lib/bodyLibrary';
import { driftLapOf, missingWalkOf, walkRowOf } from './lib/geometryWalks';
import { CHARGED_QUERY_BUDGET, RangeWalk, ReadBudget, readAfterTie } from './lib/readBudget';

/** Due rows the overview reads at most, plus one to say *200+*. */
export const GEOMETRY_DUE_CAP = 200;
/** Parked bodies the overview counts at most, plus one to say *20+* (Health's cap). */
export const GEOMETRY_PARKED_CAP = 20;
/** Parked bodies the parked read lists at most. */
export const GEOMETRY_PARKED_LISTED = 50;

/** The drift check's ticks a day: every 30 minutes. */
const DRIFT_TICKS_A_DAY = 48;

/** A count read with one past its cap. */
export type CappedCount = { n: number; capped: boolean };

/** A run row as the page reads it: when, and its counts. */
export type GeometryRunView = { startedAt: number; counts: Record<string, number> };

export type GeometryOverview = {
  answeredAt: number;
  due: CappedCount;
  /** Never computed, of the due and parked rows read: a floor when either read is capped. */
  notComputed: CappedCount;
  /** Bodies in the library (its `all` lane's total) — what *not computed* is out of. */
  libraryBodies: number;
  parked: CappedCount;
  drift: {
    /** Rows a tick checks, and a day's ticks' worth: the code's pace. */
    batch: number;
    perDay: number;
    /** The lap under way, and the last whole one's rows and length; `null` before the first tick. */
    lap: {
      startedAt: number;
      checked: number;
      lastLapRows: number | null;
      lastLapMs: number | null;
    } | null;
  };
  /** The weekly walk's last walk; `null` before the first. */
  walk: {
    startedAt: number;
    pages: number;
    checked: number;
    missing: number;
    failed: number;
    done: boolean;
    /** Cut short where this deployment stopped writing shared data (B07 §2.3): never `done`. */
    stopped: boolean;
    pageSize: number;
    lastFoundAt: number | null;
    lastFound: number | null;
  } | null;
  /** The newest run rows (a run is a tick that changed something). */
  lastRuns: {
    retry: GeometryRunView | null;
    drift: GeometryRunView | null;
  };
};

export type GeometryParkedBody = {
  waterBodyId: Id<'waterBodies'>;
  /** From its library row; `null` for a body the library no longer holds. */
  name: string | null;
  states: string[];
  attempts: number;
  errorClass: string;
  /** When it parked, or (once the daily retry tried it) when that last tried it. */
  parkedAt: number;
  firstFailedAt: number;
  /** When the daily retry last tried it; `null` before it has. */
  retriedAt: number | null;
};

export type GeometryParkedView = {
  answeredAt: number;
  bodies: GeometryParkedBody[];
  /** More parked than listed. */
  more: boolean;
};

const nowArg = { now: v.optional(v.number()) };

/** The read's instant: the caller's clock within Machinery's slack (core's `callerNow`). */
const nowOf = (sent: number | undefined): number =>
  callerNow(sent, Date.now(), MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS);

/** `rows` read with one past `cap`, as a count. */
function cappedOf(read: number, cap: number): CappedCount {
  return { n: Math.min(read, cap), capped: read > cap };
}

/** A job's newest run row, counts only. */
async function lastRunOf(ctx: QueryCtx, job: string): Promise<GeometryRunView | null> {
  const run = await ctx.db
    .query('cronRuns')
    .withIndex('by_job_started', (q) => q.eq('job', job))
    .order('desc')
    .first();
  return run === null ? null : { startedAt: run.startedAt, counts: run.counts ?? {} };
}

export const overview = query({
  args: nowArg,
  handler: async (ctx, args): Promise<GeometryOverview> => {
    await requireCapability(ctx, 'machinery.read');
    const now = nowOf(args.now);
    const budget = new ReadBudget(CHARGED_QUERY_BUDGET);
    const facts = () => ctx.db.query('bodyGeoFacts');
    // Stale and not parked: `parkedAt` absent sorts first under `eq(undefined)`, and `gt(0)` keeps
    // every row without a mark out of the range (an index on an optional field isn't sparse).
    const due = new RangeWalk<Doc<'bodyGeoFacts'>>(
      'bodyGeoFacts',
      GEOMETRY_DUE_CAP + 1,
      (last, n) =>
        readAfterTie(
          n,
          last,
          () =>
            facts().withIndex('by_parked_stale', (q) =>
              q.eq('parkedAt', undefined).gt('staleAt', 0),
            ),
          (l) =>
            facts().withIndex('by_parked_stale', (q) =>
              q
                .eq('parkedAt', undefined)
                .eq('staleAt', l.staleAt)
                .gt('_creationTime', l._creationTime),
            ),
          (l) =>
            facts().withIndex('by_parked_stale', (q) =>
              q.eq('parkedAt', undefined).gt('staleAt', l.staleAt ?? 0),
            ),
        ),
    );
    // A body parked before it was ever computed is not computed either: its facts row leaves the due
    // range when it parks. Parked rows are few and Health's cap bounds the read (a computed one can
    // hold its rings), so past it the count is a floor.
    const parkedFacts = new RangeWalk<Doc<'bodyGeoFacts'>>(
      'bodyGeoFacts',
      GEOMETRY_PARKED_CAP + 1,
      (last, n) =>
        readAfterTie(
          n,
          last,
          () => facts().withIndex('by_parked', (q) => q.gt('parkedAt', 0)),
          (l) =>
            facts().withIndex('by_parked', (q) =>
              q.eq('parkedAt', l.parkedAt).gt('_creationTime', l._creationTime),
            ),
          (l) => facts().withIndex('by_parked', (q) => q.gt('parkedAt', l.parkedAt ?? 0)),
        ),
    );
    // Each range's first row (room for both at the document limit), then each as far as it goes.
    await due.first(budget);
    await parkedFacts.first(budget);
    await due.drain(budget);
    await parkedFacts.drain(budget);
    const dueCount = due.counted(GEOMETRY_DUE_CAP);
    const parkedCount = parkedFacts.counted(GEOMETRY_PARKED_CAP);
    const never = [
      ...due.rows.slice(0, GEOMETRY_DUE_CAP),
      ...parkedFacts.rows.slice(0, GEOMETRY_PARKED_CAP),
    ].filter((r) => r.computedAt === undefined).length;
    const parked = await ctx.db
      .query('jobFailures')
      .withIndex('by_job_parked', (q) => q.eq('job', 'bodyGeo').gt('parkedAt', 0))
      .take(GEOMETRY_PARKED_CAP + 1);
    const lap = driftLapOf(await walkRowOf(ctx, 'drift'));
    const walk = missingWalkOf(await walkRowOf(ctx, 'missing'));
    return {
      answeredAt: now,
      due: dueCount,
      notComputed: { n: never, capped: dueCount.capped || parkedCount.capped },
      libraryBodies: await readCount(ctx, ALL_LANE, SCOPE_ALL, TOTAL_KEY),
      parked: cappedOf(parked.length, GEOMETRY_PARKED_CAP),
      drift: {
        batch: DRIFT_BATCH,
        perDay: DRIFT_BATCH * DRIFT_TICKS_A_DAY,
        lap:
          lap === null
            ? null
            : {
                startedAt: lap.lapStartedAt,
                checked: lap.lapChecked,
                lastLapRows: lap.lastLapRows ?? null,
                lastLapMs: lap.lastLapMs ?? null,
              },
      },
      walk:
        walk === null
          ? null
          : {
              startedAt: walk.walkStartedAt,
              pages: walk.pages,
              checked: walk.checked,
              missing: walk.missing,
              failed: walk.failed,
              done: walk.done,
              stopped: walk.stopped === true,
              pageSize: MISSING_PAGE,
              lastFoundAt: walk.lastFoundAt ?? null,
              lastFound: walk.lastFound ?? null,
            },
      lastRuns: {
        retry: await lastRunOf(ctx, 'retry parked body geometry'),
        drift: await lastRunOf(ctx, 'repair body geometry drift'),
      },
    };
  },
});

export const parked = query({
  args: nowArg,
  handler: async (ctx, args): Promise<GeometryParkedView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = nowOf(args.now);
    const rows = await ctx.db
      .query('jobFailures')
      .withIndex('by_job_parked', (q) => q.eq('job', 'bodyGeo').gt('parkedAt', 0))
      .take(GEOMETRY_PARKED_LISTED + 1);
    const listed = rows.slice(0, GEOMETRY_PARKED_LISTED);
    const budget = new ReadBudget(CHARGED_QUERY_BUDGET);
    const bodies: GeometryParkedBody[] = [];
    let stopped = false;
    for (const row of listed) {
      const waterBodyId = ctx.db.normalizeId('waterBodies', row.key);
      // A key that isn't a body id can't be one of the computation's (its key is the body's id).
      if (waterBodyId === null) continue;
      // Read as it weighs; the list stops before a row the budget can't hold (and says there's more).
      const library = await budget.measured('bodyLibraryRow', () =>
        ctx.db
          .query('bodyLibraryRows')
          .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId).eq('scope', SCOPE_ALL))
          .first(),
      );
      if (library === undefined) {
        stopped = true;
        break;
      }
      bodies.push({
        waterBodyId,
        name: library?.name ?? null,
        states: library?.states ?? [],
        attempts: row.attempts,
        errorClass: row.errorClass,
        parkedAt: row.parkedAt as number,
        firstFailedAt: row.firstFailedAt,
        retriedAt: row.retriedAt ?? null,
      });
    }
    return { answeredAt: now, bodies, more: stopped || rows.length > GEOMETRY_PARKED_LISTED };
  },
});
