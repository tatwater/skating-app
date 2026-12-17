/**
 * **Machinery › Lists's own reads** (B01-8i, board 6.12), beside the family scaffold's
 * (`machineryFamily.ts`) and Health's one summary. Both are `machinery.read`, answer on the caller's
 * clock (core's `callerNow` with Machinery's slack), and are paced at ten minutes by the page.
 *
 * - **`head({ now })`** — the page's head and its details' numbers, every read bounded:
 *   - the library queue: waiting and parked (`bodyLibraryQueue.by_parked_queued`, `eq(undefined)` and
 *     the lower-bounded `gt(0)` — the index is not sparse — each to {@link QUEUE_COUNT_CAP}, *500+*
 *     past it), with the oldest waiting entry's time;
 *   - the library drift's lap: the corpus it counts (`bodyLibraryCounts`, one row) and the oldest
 *     row's `refreshedAt` (`bodyLibraryRows.by_refreshed_at`, one `first()`);
 *   - the Corpus tasks lap: the repair's run row (`corpusTaskJobRuns`, one small row) as a part of
 *     the walk's parts;
 *   - the drain's last busy spell: its newest runs (`cronRuns.by_job_started`, at most
 *     {@link SPELL_RUNS} + 1), walked back while a minute's tick follows the next;
 *   - the Corpus tasks repair's newest run that found drift, and its counts by kind (at most
 *     {@link DRIFT_RUNS} runs).
 * - **`parked({ now })`** — the parked library bodies, oldest first, at most {@link PARKED_LISTED}:
 *   each its tries, its last error's class (never a message), when it parked, and its name from its
 *   library row. **Never the body document** (its polygon, up to a MiB) on a paced page: a body that
 *   has no row yet reads `name: null`, which the page says as *Not listed yet*. A library row's names
 *   and aliases are uncapped, so each is read as it weighs against one budget for the query
 *   ({@link CHARGED_QUERY_BUDGET}); the list stops before a row the budget can't hold, shorter than
 *   its count, never naming a body *Not listed yet* for want of room.
 *
 * Names are bodies' (public places), never people's. Nothing here says or implies anything about the
 * ice (D3): the queue is the console's own list, kept current.
 */

import {
  CORPUS_DRIFT_KEYS,
  callerNow,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  SCOPE_ALL,
} from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { BODY_PHASES } from './corpusTaskJobs';
import { requireCapability } from './lib/auth';
import { MAX_REFRESH_ATTEMPTS, QUEUE_COUNT_CAP, readCount } from './lib/bodyLibrary';
import { CHARGED_QUERY_BUDGET, ReadBudget } from './lib/readBudget';

export { QUEUE_COUNT_CAP };

/** Parked bodies the page lists at most (the board's *20+*). */
export const PARKED_LISTED = 20;
/** The drain's runs the busy spell walks back over at most: an hour of minute ticks. */
export const SPELL_RUNS = 60;
/** The longest quiet gap inside one busy spell: a tick missed or two, never a new burst. */
export const SPELL_GAP_MS = 5 * 60_000;
/** The Corpus tasks repair's newest runs read looking for one that found drift. */
export const DRIFT_RUNS = 10;

const DRAIN_JOB = 'drain the bodies library queue';
const CORPUS_JOB = 'repair corpus tasks drift';

/** A count read with one past its cap. */
export type CappedCount = { count: number; capped: boolean };

/** One busy spell of the drain: consecutive runs no more than {@link SPELL_GAP_MS} apart. */
export type DrainSpellView = {
  startedAt: number;
  /** The spell's newest run. */
  lastAt: number;
  runs: number;
  refreshed: number;
  failed: number;
  /** The read stopped at {@link SPELL_RUNS} before the spell's start: its sums are floors. */
  capped: boolean;
};

/** The Corpus tasks repair's newest run that found drift: when, and its counts by report key. */
export type CorpusDriftView = { at: number; counts: Record<string, number> };

export type ListsHeadView = {
  answeredAt: number;
  queue: {
    waiting: CappedCount;
    parked: CappedCount;
    /** The oldest waiting entry's `queuedAt` (the drain's next), or `null` with none waiting. */
    oldestQueuedAt: number | null;
  };
  library: {
    /** The corpus the library counts (its total row). */
    bodies: number;
    /** The row read longest ago (the drift repair's front), or `null` with no rows. */
    oldestRefreshedAt: number | null;
  };
  /** The Corpus tasks repair's lap: its part of the walk's parts, from its run row; `null` before one. */
  corpusLap: { part: number; parts: number; startedAt: number; done: boolean } | null;
  /** The drain's newest busy spell, or `null` before it has run. */
  drainSpell: DrainSpellView | null;
  corpusDrift: CorpusDriftView | null;
};

export type ListsParkedRow = {
  waterBodyId: Id<'waterBodies'>;
  /** Its library row's name, or `null` for a body with no row yet (*Not listed yet*). */
  name: string | null;
  /**
   * When its rows were last built from the body or checked against it (*Rows from Sat 10 Oct*), or
   * `null` with no row. With `rowsBefore`, only a bound: the drift repair moves a parked body's
   * `refreshedAt` on without reading it (`lib/bodyLibrary.markRead`), so past the queue entry's
   * creation — after which no refresh went through, or the entry would be gone — the rows are from
   * before then (*Rows from before Sat 10 Oct*).
   */
  rowsFrom: number | null;
  rowsBefore: boolean;
  attempts: number;
  lastErrorClass: string | null;
  /**
   * When it parked — or, once the daily retry has tried it (`attempts` past the drain's
   * {@link MAX_REFRESH_ATTEMPTS}), when that retry last failed: the retry re-stamps it.
   */
  parkedAt: number;
  /** Tries the daily retry has spent on it (attempts past the drain's own). */
  dailyTries: number;
};

export type ListsParkedView = {
  answeredAt: number;
  count: CappedCount;
  /** The oldest parked, to {@link PARKED_LISTED}; fewer than `count` only if the read's budget ran out. */
  rows: ListsParkedRow[];
  /** The drain's tries before a body parks. */
  maxTries: number;
};

const nowArg = { now: v.optional(v.number()) };

/** The read's instant: the caller's clock within Machinery's slack (core's `callerNow`). */
const nowOf = (sent: number | undefined): number =>
  callerNow(sent, Date.now(), MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS);

/** A finite count from a run's counts, else 0. */
const countOf = (counts: Record<string, number> | undefined, key: string): number => {
  const n = counts?.[key];
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
};

/**
 * **The drain's newest busy spell** from its runs, newest first: the newest run and every one before
 * it no more than {@link SPELL_GAP_MS} after the next older one. Pure, for the tests.
 */
export function drainSpellOf(
  newestFirst: readonly Pick<Doc<'cronRuns'>, 'startedAt' | 'counts'>[],
  cap: number = SPELL_RUNS,
): DrainSpellView | null {
  const first = newestFirst[0];
  if (first === undefined) return null;
  let startedAt = first.startedAt;
  let runs = 0;
  let refreshed = 0;
  let failed = 0;
  let ended = false;
  for (const [i, run] of newestFirst.entries()) {
    // The gap first, the bound after: the row past the bound continues the spell only when it is
    // close enough, so an older burst read as that row never makes a whole spell a floor.
    if (i > 0 && startedAt - run.startedAt > SPELL_GAP_MS) {
      ended = true;
      break;
    }
    if (i >= cap) break;
    startedAt = run.startedAt;
    runs++;
    refreshed += countOf(run.counts, 'refreshed');
    failed += countOf(run.counts, 'failed');
  }
  // Capped only when the read reached its bound with the spell still going.
  const capped = !ended && newestFirst.length > cap;
  return { startedAt, lastAt: first.startedAt, runs, refreshed, failed, capped };
}

async function counted(
  ctx: QueryCtx,
  parked: boolean,
): Promise<{ count: CappedCount; oldest: Doc<'bodyLibraryQueue'> | null }> {
  const rows = await ctx.db
    .query('bodyLibraryQueue')
    .withIndex('by_parked_queued', (q) =>
      parked ? q.gt('parkedAt', 0) : q.eq('parkedAt', undefined),
    )
    .take(QUEUE_COUNT_CAP + 1);
  return {
    count: { count: Math.min(rows.length, QUEUE_COUNT_CAP), capped: rows.length > QUEUE_COUNT_CAP },
    oldest: rows[0] ?? null,
  };
}

export const head = query({
  args: nowArg,
  handler: async (ctx, args): Promise<ListsHeadView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = nowOf(args.now);
    const waiting = await counted(ctx, false);
    const parked = await counted(ctx, true);
    const bodies = await readCount(ctx, 'all', SCOPE_ALL, 'total');
    const oldestRow = await ctx.db
      .query('bodyLibraryRows')
      .withIndex('by_refreshed_at')
      .order('asc')
      .first();
    const lapRow = await ctx.db
      .query('corpusTaskJobRuns')
      .withIndex('by_job', (q) => q.eq('job', 'repair'))
      .first();
    const phase = lapRow === null ? -1 : BODY_PHASES.indexOf(lapRow.phase);
    const drainRuns = await ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', DRAIN_JOB).lte('startedAt', now))
      .order('desc')
      .take(SPELL_RUNS + 1);
    const corpusRuns = await ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', CORPUS_JOB).lte('startedAt', now))
      .order('desc')
      .take(DRIFT_RUNS);
    const found = corpusRuns.find((r) => CORPUS_DRIFT_KEYS.some((k) => countOf(r.counts, k) > 0));
    return {
      answeredAt: now,
      queue: {
        waiting: waiting.count,
        parked: parked.count,
        oldestQueuedAt: waiting.oldest?.queuedAt ?? null,
      },
      library: { bodies, oldestRefreshedAt: oldestRow?.refreshedAt ?? null },
      corpusLap:
        lapRow === null
          ? null
          : {
              // A phase this build doesn't know (a lap begun by an older one) reads as its first.
              part: Math.max(0, phase) + 1,
              parts: BODY_PHASES.length,
              startedAt: lapRow.startedAt,
              done: lapRow.done,
            },
      drainSpell: drainSpellOf(drainRuns),
      corpusDrift:
        found === undefined
          ? null
          : {
              at: found.startedAt,
              counts: Object.fromEntries(
                CORPUS_DRIFT_KEYS.map((k) => [k, countOf(found.counts, k)]),
              ),
            },
    };
  },
});

export const parked = query({
  args: nowArg,
  handler: async (ctx, args): Promise<ListsParkedView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = nowOf(args.now);
    const rows = await ctx.db
      .query('bodyLibraryQueue')
      .withIndex('by_parked_queued', (q) => q.gt('parkedAt', 0))
      .take(PARKED_LISTED + 1);
    const budget = new ReadBudget(CHARGED_QUERY_BUDGET);
    const out: ListsParkedRow[] = [];
    for (const row of rows.slice(0, PARKED_LISTED)) {
      // The body's library row — never the body itself (its polygon) — read as it weighs; the list
      // stops before one the budget can't hold.
      const listed = await budget.measured('bodyLibraryRow', () =>
        ctx.db
          .query('bodyLibraryRows')
          .withIndex('by_body', (q) => q.eq('waterBodyId', row.waterBodyId).eq('scope', SCOPE_ALL))
          .first(),
      );
      if (listed === undefined) break;
      const attempts = row.attempts ?? 0;
      // A refresh that went through clears the entry, so nothing rebuilt the rows since it was made.
      const rowsBefore = listed !== null && listed.refreshedAt > row._creationTime;
      out.push({
        waterBodyId: row.waterBodyId,
        name: listed?.name ?? null,
        rowsFrom: listed === null ? null : rowsBefore ? row._creationTime : listed.refreshedAt,
        rowsBefore,
        attempts,
        lastErrorClass: row.lastErrorClass ?? null,
        parkedAt: row.parkedAt as number,
        dailyTries: Math.max(0, attempts - MAX_REFRESH_ATTEMPTS),
      });
    }
    return {
      answeredAt: now,
      count: {
        count: Math.min(rows.length, PARKED_LISTED),
        capped: rows.length > PARKED_LISTED,
      },
      rows: out,
      maxTries: MAX_REFRESH_ATTEMPTS,
    };
  },
});
