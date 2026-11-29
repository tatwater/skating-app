/**
 * **The Pre-Season Pass's record, the rollover's gate, and the opening** (B01-7d; GR32–GR34, GR39;
 * D327 proposed, D328).
 *
 * A season's pass is one `corpusPasses` row. **The rollover gates on that row alone** (GR33): the
 * daily tick, inside 1–7 July UTC (core's `rolloverWindow`), starts the season's run when the row is
 * absent, resumes it while the row is `computing` and its run has stopped, and does nothing once the
 * row is `open`, `done` or `ended`. Nothing a recompute writes is read by the gate — the old gate took
 * any `hazardRecurrence` row stamped with the season as "already run", so a body merge or a
 * *Recompute* press on 2 July before the first tick made the year's run skip itself (the register's
 * bug). `startNow` is the same path outside the window.
 *
 * **The run** is `recurrence.ts`' three phases — discovery (paged), the drain (one body a call) — and
 * then this module's opening (paged): the patterns the run computed for the season, then last
 * winter's pins. Each page tallies what it files into the row and writes its place (`opening`) in the
 * same transaction, so a run killed at any page resumes where it stopped and counts nothing twice.
 * The last page flips the row to `open`, or to `done` when there was nothing to file (GR43).
 *
 * **The run's record** (D349). The rollover is a *mutation* job, so it can't use
 * `lib/chainRun.openChainRun` (action-shaped, and the dispatcher drops a mutation report's run id, so
 * a mutation head can't merge into its run). Instead:
 *
 * - **open** — the transaction that starts (or resumes) the run calls `cronRuns.openRun` as a nested
 *   mutation ({@link openPassRun}), under the cron's own name, so Machinery's Crons page lists it with
 *   the cron's ticks. `openRun` closes a stopped earlier run of the job `killed` first. The run's one
 *   open branch (the head's, in `openRun`'s model) is handed to the first batch: the head schedules
 *   that batch and never steps itself, so the tick records quiet (no second run row) unless the open
 *   failed, when it reports the start as its own run, as an unrecorded chain's head does.
 * - **step** — every batch, in its own transaction, sends `cronRuns.chainStep` as a nested mutation
 *   ({@link stepPassRun}): `closed: 1` for itself, `opened: 1` for the continuation it schedules,
 *   with its counts and lines. The step commits with the batch's work or not at all, so a killed batch
 *   leaves no half-counted step; a recorder that throws is caught (its nested transaction rolls back
 *   alone) and the work goes on.
 * - **close** — the opening's last page steps `closed: 1` and opens nothing, and the run closes `ok`.
 *
 * **A stopped run is visible** as the row's run going quiet and then `stopped` (core's
 * `chainLiveness`, past the action limit and a minute): `passVisibility` reads a `computing` row over
 * a stopped (or closed) run as the red *not computed* state, and Machinery's run reads the same. The
 * next window tick (or `startNow`) resumes the pass under a new run, and `openRun` closes the stopped
 * one `killed` (*No word after step N*).
 */

import {
  type ChainLiveness,
  type CronReportLine,
  chainLiveness,
  formatSeason,
  promotionPriority,
  rolloverWindow,
  type Season,
  seasonOf,
  seasonStartMs,
} from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { fileOpening } from './lib/corpusPass';
import { corpusTaskBatch, leaveTask } from './lib/corpusTasks';
import { failureOf } from './lib/recurringWork';

/** The rollover cron's registered name (`cronJobs.ts`): its runs are recorded under it. */
export const ROLLOVER_JOB = 'recompute hazard recurrence at the rollover';

/**
 * Pattern rows read per opening page. A row carries its members' ids and dates and a shape, and a
 * pattern can hold a whole lake's 2,000 hazards; each filed pattern also looks up its last-winter
 * pins' candidate tasks (at most `LINK_SCAN`, 25) and marks each. Measured on a throwaway local
 * backend (B01-7d §4.15) with the worst page — every row 2,000 members and a 500-vertex shape, each
 * linking 25 candidates: 3.50 MB read, 1,651 documents, 840 written at 30 rows; 5.84 MB at 50; 10.74 MB
 * at 92; refused ("Too many bytes read") by 100. Thirty keeps B01-7a's margin of about 3×. A
 * 1,000-pattern lake of lighter rows read 0.60 MB a page at 50 (§4.13's 1.07 MB at 100, counted only).
 */
export const PATTERN_PAGE = 30;
/**
 * Hazard rows read per opening page (last winter's pins, by `by_first_reported`): 2.10 MB at 200 pins
 * with 500-vertex shapes, measured beside the pattern page — about 8× under the limit.
 */
export const CANDIDATE_PAGE = 200;
/**
 * Older passes the opening reads to end (D328). Each opening ends every unfinished pass before it, so
 * the unfinished ones are only those since the last opening — one, in a year that ran.
 */
export const PRIOR_PASSES_READ = 4;

type Trigger = 'cron' | 'manual';

/** The season's pass row, or `null`. */
export async function passOf(
  ctx: MutationCtx,
  season: Season,
): Promise<Doc<'corpusPasses'> | null> {
  return await ctx.db
    .query('corpusPasses')
    .withIndex('by_season', (q) => q.eq('season', season))
    .first();
}

/** The liveness of a pass's run (core's `chainLiveness`), or `null` when it has none on record. */
export async function passRunLiveness(
  ctx: Pick<MutationCtx, 'db'>,
  pass: Pick<Doc<'corpusPasses'>, 'runId'>,
  now: number,
): Promise<ChainLiveness | null> {
  if (pass.runId === undefined) return null;
  const run = await ctx.db.get(pass.runId);
  return run?.chain === undefined ? null : chainLiveness(run.chain, now);
}

/**
 * How the opening counts a pattern (GR34, fork 9): a **task** when it was seen in two or more
 * winters and is still waiting (neither suppressed nor promoted) and not stale; **one winter** when it
 * was seen in one and is still waiting (read-only, tallied); otherwise nothing.
 */
export function patternTally(
  row: Pick<
    Doc<'hazardRecurrence'>,
    'seasonsObserved' | 'suppressedAt' | 'promotedToFeatureId' | 'staleSince'
  >,
): 'task' | 'oneWinter' | 'none' {
  if (row.suppressedAt !== undefined || row.promotedToFeatureId !== undefined) return 'none';
  if (row.staleSince !== undefined) return 'none';
  if (row.seasonsObserved.length >= 2) return 'task';
  return row.seasonsObserved.length === 1 ? 'oneWinter' : 'none';
}

/**
 * Whether a pin of last winter is a promotion candidate (GR34): visible, not merged away, not already
 * promoted, and ranking above zero (core's `promotionPriority`, the rule `rankPromotionCandidates`
 * drops zeroes by — a type with no permanent equivalent never is one).
 */
export function isPromotionCandidate(hazard: Doc<'hazards'>): boolean {
  return (
    hazard.moderationStatus === 'visible' &&
    hazard.mergedIntoHazardId === undefined &&
    hazard.promotedToFeatureId === undefined &&
    promotionPriority(hazard) > 0
  );
}

// ─── The run's record (D349) ────────────────────────────────────────────────────────────────────

/** What one batch adds to the run: `cronRuns.chainStep`'s arguments, less the run. */
export interface PassRunStep {
  opened?: number;
  closed?: number;
  counts?: Record<string, number>;
  lines?: CronReportLine[];
}

/**
 * Open the pass's run (`cronRuns.openRun`, nested): the run's id, or `undefined` when the recorder
 * threw or another run of the job is still live — the run then goes on unrecorded, as every chain
 * does when its record fails.
 */
async function openPassRun(
  ctx: MutationCtx,
  season: Season,
  now: number,
  trigger: Trigger,
  resumed: boolean,
): Promise<Id<'cronRuns'> | undefined> {
  const label = formatSeason(season);
  try {
    const opened = await ctx.runMutation(internal.cronRuns.openRun, {
      job: ROLLOVER_JOB,
      startedAt: now,
      trigger,
      season: label,
      detail: resumed
        ? `Hazard recurrence for ${label}, resumed after the last run stopped, then the Pre-Season Pass`
        : `Hazard recurrence recomputed for ${label}, then the Pre-Season Pass opened`,
    });
    if ('busy' in opened) {
      console.warn(
        `corpusPasses: run ${opened.busy} of the rollover is still live; this run goes unrecorded`,
      );
      return undefined;
    }
    return opened.runId;
  } catch (err) {
    console.error(`corpusPasses: openRun failed, the run goes on unrecorded: ${messageOf(err)}`);
    return undefined;
  }
}

/**
 * One step of the pass's run, in the batch's own transaction (`cronRuns.chainStep`, nested): nothing
 * without a run; a recorder that throws is logged and its nested transaction rolled back alone, so the
 * batch's work commits. Never resent — inside one transaction there is no lost write conflict to
 * retry (a conflict retries the whole batch, step and all).
 */
export async function stepPassRun(
  ctx: MutationCtx,
  runId: Id<'cronRuns'> | undefined,
  step: PassRunStep,
): Promise<void> {
  if (runId === undefined) return;
  try {
    await ctx.runMutation(internal.cronRuns.chainStep, { runId, ...step });
  } catch (err) {
    console.error(
      `corpusPasses: chainStep failed on run ${runId}, the work goes on: ${messageOf(err)}`,
    );
  }
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A line for the run's log. */
export function runLine(kind: CronReportLine['kind'], text: string, now: number): CronReportLine {
  return { kind, text, loggedAt: now };
}

// ─── The gate ───────────────────────────────────────────────────────────────────────────────────

/**
 * What a tick (or `startNow`) does:
 *
 * - `outsideWindow` — not 1–7 July (a tick only; no read at all);
 * - `begin` — no row for the season: insert it `computing` and start the run;
 * - `restart` — `computing`, its run stopped, discovery unfinished or bodies still queued: the run
 *   again from the top (discovery dedups, a body done is done again identically: today's rule, kept);
 * - `beginOpening` — `computing`, its run stopped, every body computed but the opening never begun;
 * - `resumeOpening` — `computing`, its run stopped mid-opening: the opening from its stored place;
 * - `busy` — `computing` and its run still live: nothing (it is running);
 * - `none` — `open`, `done` or `ended`: nothing.
 */
export type RolloverAction =
  | 'outsideWindow'
  | 'begin'
  | 'restart'
  | 'beginOpening'
  | 'resumeOpening'
  | 'busy'
  | 'none';

/** The actions that start or resume work. */
export const STARTING_ACTIONS: ReadonlySet<RolloverAction> = new Set([
  'begin',
  'restart',
  'beginOpening',
  'resumeOpening',
]);

/**
 * **The rollover's one gate** (GR33), for the cron's tick and `startNow`: the pass row decides, by
 * {@link RolloverAction}. `ignoreWindow` is `startNow`'s; `dryRun` answers without writing.
 * `unrecorded` is true when work started without a run on record.
 */
export async function rollover(
  ctx: MutationCtx,
  now: number,
  opts: { trigger: Trigger; ignoreWindow?: boolean; dryRun?: boolean },
): Promise<{ action: RolloverAction; pass: Doc<'corpusPasses'> | null; unrecorded: boolean }> {
  const window = rolloverWindow(now);
  if (!opts.ignoreWindow && !window.inWindow) {
    return { action: 'outsideWindow', pass: null, unrecorded: false };
  }
  const season = window.season;
  const pass = await passOf(ctx, season);
  if (pass === null) {
    if (opts.dryRun) return { action: 'begin', pass, unrecorded: false };
    const runId = await beginPass(ctx, season, now, opts.trigger);
    return { action: 'begin', pass: await passOf(ctx, season), unrecorded: runId === undefined };
  }
  if (pass.state !== 'computing') return { action: 'none', pass, unrecorded: false };
  const live = await passRunLiveness(ctx, pass, now);
  if (live === 'running' || live === 'quiet') return { action: 'busy', pass, unrecorded: false };

  let action: RolloverAction;
  if (pass.opening !== undefined) action = 'resumeOpening';
  else if (pass.discoveredAt !== undefined && !(await anyUnskipped(ctx, season))) {
    action = 'beginOpening';
  } else action = 'restart';
  if (opts.dryRun) return { action, pass, unrecorded: false };

  const runId = await openPassRun(ctx, season, now, opts.trigger, true);
  // A stopped run's id would keep the row red after the resume; an unrecorded resume clears it.
  await ctx.db.patch(pass._id, {
    runId,
    ...(action === 'restart' ? { discoveredAt: undefined } : {}),
    ...(action === 'beginOpening' ? { opening: { phase: FIRST_PHASE, cursor: null } } : {}),
  });
  if (action === 'restart') {
    await ctx.scheduler.runAfter(0, internal.recurrence.startRecurrenceRun, {
      season,
      ...(runId !== undefined ? { runId } : {}),
    });
  } else {
    await ctx.scheduler.runAfter(0, internal.corpusPasses.openPass, {
      passId: pass._id,
      ...(runId !== undefined ? { runId } : {}),
    });
  }
  return { action, pass: await ctx.db.get(pass._id), unrecorded: runId === undefined };
}

/** Any queue row of the season's run not yet stepped over (`processNextBody`'s index). */
async function anyUnskipped(ctx: MutationCtx, season: Season): Promise<boolean> {
  const row = await ctx.db
    .query('recurrenceQueue')
    .withIndex('by_season_skipped_claimed', (q) =>
      q.eq('runForSeason', season).eq('skippedAt', undefined),
    )
    .first();
  return row !== null;
}

/**
 * Start a season's pass: end the unfinished passes before it (D328), open the run, insert the row
 * `computing`, and schedule the run's first batch — one transaction. Returns the run's id.
 */
async function beginPass(
  ctx: MutationCtx,
  season: Season,
  now: number,
  trigger: Trigger,
): Promise<Id<'cronRuns'> | undefined> {
  await endPriorPasses(ctx, season, now);
  const runId = await openPassRun(ctx, season, now, trigger, false);
  await ctx.db.insert('corpusPasses', {
    season,
    state: 'computing',
    startedAt: now,
    ...(runId !== undefined ? { runId } : {}),
    total: 0,
    decided: 0,
    oneWinter: 0,
    skippedBodies: 0,
  });
  await ctx.scheduler.runAfter(0, internal.recurrence.startRecurrenceRun, {
    season,
    ...(runId !== undefined ? { runId } : {}),
  });
  return runId;
}

/**
 * **What becomes of an unfinished pass when the next season's opens — D328, the one place the rule
 * lives** (the founder's FQ6, option (a), 2026-11-28). Every earlier pass still `open` (or still
 * `computing`, a run that never finished in its year) **ends**: `ended`, with `endedAt` and
 * `endedOpen` — the tasks it left undecided, so its line reads *Ended with N undecided* and nothing
 * reads as finished that wasn't. A `done` pass stays done. Its waiting patterns are asked again by the
 * new pass anyway (the July run recomputes every body); its undecided pins drop out of every
 * cross-lake queue, each keeping its record.
 *
 * Runs in the new pass's first transaction (`beginPass`), before its row exists. The ended pass's
 * open *tasks* leave (reason `ended`) in jobs of their own ({@link leaveEndedTasks}, scheduled here):
 * a pass can hold thousands. Its `total` and `decided` stay as it ended — the record of what it
 * held (`endedOpen` is what it left) — and nothing syncs an ended pass's tasks again.
 */
export async function endPriorPasses(
  ctx: MutationCtx,
  season: Season,
  now: number,
): Promise<number> {
  const older = await ctx.db
    .query('corpusPasses')
    .withIndex('by_season', (q) => q.lt('season', season))
    .order('desc')
    .take(PRIOR_PASSES_READ);
  let ended = 0;
  for (const prior of older) {
    if (prior.state !== 'open' && prior.state !== 'computing') continue;
    await ctx.db.patch(prior._id, {
      state: 'ended',
      endedAt: now,
      endedOpen: Math.max(0, prior.total - prior.decided),
      opening: undefined,
    });
    await ctx.scheduler.runAfter(0, internal.corpusPasses.leaveEndedTasks, {
      season: prior.season,
    });
    ended++;
  }
  return ended;
}

/** An ended pass's open tasks one {@link leaveEndedTasks} run leaves, per lane at most. */
export const ENDED_PAGE = 400;

/**
 * **An ended pass's open tasks leave, `ended`** (D328), a page a run: each pass lane's open tasks of
 * the season (`by_season_lane_status`, `eq` on all three — never a bare range: the field is optional),
 * each left through the writer (its counts fall; nothing reads it as decided), the next page
 * scheduled while a lane filled its page. Re-reads from the top each run (a task left is out of the
 * range), so no cursor and no `.paginate()`. Only an `ended` pass's: anything else changes nothing.
 */
export const leaveEndedTasks = internalMutation({
  args: { season: v.number() },
  returns: v.object({ left: v.number(), more: v.boolean() }),
  handler: async (ctx, { season }) => {
    const pass = await passOf(ctx, season);
    if (pass === null || pass.state !== 'ended') return { left: 0, more: false };
    const now = Date.now();
    let left = 0;
    let more = false;
    await corpusTaskBatch(ctx, async () => {
      for (const lane of ['recurrence', 'promotion'] as const) {
        const open = await ctx.db
          .query('corpusTasks')
          .withIndex('by_season_lane_status', (q) =>
            q.eq('season', season).eq('lane', lane).eq('status', 'open'),
          )
          .take(ENDED_PAGE);
        for (const task of open) await leaveTask(ctx, task, 'ended', { now });
        left += open.length;
        if (open.length === ENDED_PAGE) more = true;
      }
    });
    if (more) await ctx.scheduler.runAfter(0, internal.corpusPasses.leaveEndedTasks, { season });
    return { left, more };
  },
});

// ─── The run's hooks into the pass (called from `recurrence.ts`) ────────────────────────────────

/**
 * Whether a run of `season` may still recompute: its pass is absent (a run started by hand) or still
 * `computing`. Once the pass has opened — or ended, when the next season's began over an unfinished
 * run (D328) — a batch still alive from it stops, so a late batch of last season's run can never
 * restamp a body's patterns over the new season's (the model-based property found it).
 */
export async function runMayRecompute(ctx: MutationCtx, season: Season): Promise<boolean> {
  const pass = await passOf(ctx, season);
  return pass === null || pass.state === 'computing';
}

/** Discovery read its last page: the pass's drain can be told from a discovery that died. */
export async function markDiscovered(ctx: MutationCtx, season: Season, now: number): Promise<void> {
  const pass = await passOf(ctx, season);
  if (pass?.state === 'computing') await ctx.db.patch(pass._id, { discoveredAt: now });
}

/**
 * **The drain stepped over a body** (GR39): counted on the pass, and parked — a `jobFailures` row
 * (`recurrencePass`, keyed by the body, scoped by the season), so Machinery lists it and the daily
 * retry (`recurringJobs.retryParkedDaily`) recomputes it while its season lasts. The pass opens
 * without it; a body recomputed later joins no pass (fork 8) — its patterns wait on its Hazards tab.
 */
export async function countSkippedBody(
  ctx: MutationCtx,
  season: Season,
  waterBodyId: Id<'waterBodies'>,
  attempts: number,
  now: number,
): Promise<void> {
  const pass = await passOf(ctx, season);
  if (pass?.state === 'computing') {
    await ctx.db.patch(pass._id, { skippedBodies: pass.skippedBodies + 1 });
  }
  const failure = await failureOf(ctx, 'recurrencePass', waterBodyId);
  const parked = {
    attempts,
    errorClass: SKIPPED_BODY,
    lastFailedAt: now,
    parkedAt: now,
    scope: String(season),
  };
  if (failure !== null) await ctx.db.patch(failure._id, parked);
  else {
    await ctx.db.insert('jobFailures', {
      job: 'recurrencePass',
      key: waterBodyId,
      firstFailedAt: now,
      ...parked,
    });
  }
}

/** The class a stepped-over body is parked under: its recompute never committed. */
export const SKIPPED_BODY = 'SteppedOver';

/**
 * **The drain found no body left** (`processNextBody`): begin the opening, once — a `computing` row
 * with no `opening` gets one and the opening's first page is scheduled, in this transaction; any
 * other row (another chain began it, or there is no pass: a run started by hand) ends this chain.
 * Steps the run either way.
 */
export async function beginOpening(
  ctx: MutationCtx,
  season: Season,
  now: number,
  runId: Id<'cronRuns'> | undefined,
): Promise<boolean> {
  const pass = await passOf(ctx, season);
  if (pass === null || pass.state !== 'computing' || pass.opening !== undefined) {
    await stepPassRun(ctx, runId, { closed: 1 });
    return false;
  }
  await ctx.db.patch(pass._id, { opening: { phase: FIRST_PHASE, cursor: null }, computedAt: now });
  await ctx.scheduler.runAfter(0, internal.corpusPasses.openPass, {
    passId: pass._id,
    ...(runId !== undefined ? { runId } : {}),
  });
  await stepPassRun(ctx, runId, {
    closed: 1,
    opened: 1,
    lines: [
      runLine(
        'stage',
        pass.skippedBodies > 0
          ? `Every body recomputed but ${pass.skippedBodies} stepped over; opening the pass`
          : 'Every body recomputed; opening the pass',
        now,
      ),
    ],
  });
  return true;
}

// ─── The opening (GR34) ─────────────────────────────────────────────────────────────────────────

/**
 * The opening's first phase: last winter's pins, **then** the patterns (B01-7d, GR37) — so a pattern
 * filed finds its candidates' tasks by key and links them (*Also a pattern*, *Also a candidate*),
 * never reading a lake's patterns from a candidates page (a lake's thousand rows would pass a
 * transaction's bytes).
 */
export const FIRST_PHASE = 'candidates' as const;

/**
 * **One page of the opening**, self-scheduling, one `.paginate()` a run. Its place is the row's
 * `opening`, never an argument, so two chains on one pass (a resume beside a run thought dead)
 * serialize on the row and page on from each other's place: a page is counted once.
 *
 * - `candidates` (first): last winter's pins (`hazards.by_first_reported` over
 *   `[seasonStartMs(season − 1), seasonStartMs(season))`) — each candidate filed.
 * - `patterns`: the season's rows (`by_computed_season_and_priority`, `eq(season)`, highest first) —
 *   each two-or-more-winter waiting pattern filed (its pins' candidate tasks linked), each one-winter
 *   waiting one tallied.
 *
 * The last page flips the row to `open`, or to `done` once nothing is owed — nothing filed (GR43:
 * `doneByUserId` absent), or every task filed already decided or gone mid-opening — and closes the
 * run.
 */
export const openPass = internalMutation({
  args: { passId: v.id('corpusPasses'), runId: v.optional(v.id('cronRuns')) },
  returns: v.null(),
  handler: async (ctx, { passId, runId }) => {
    const now = Date.now();
    const pass = await ctx.db.get(passId);
    if (pass === null || pass.state !== 'computing' || pass.opening === undefined) {
      await stepPassRun(ctx, runId, { closed: 1 });
      return null;
    }
    const { phase, cursor } = pass.opening;

    if (phase === 'candidates') {
      const page = await ctx.db
        .query('hazards')
        .withIndex('by_first_reported', (q) =>
          q
            .gte('firstReportedAt', seasonStartMs(pass.season - 1))
            .lt('firstReportedAt', seasonStartMs(pass.season)),
        )
        .paginate({ cursor, numItems: CANDIDATE_PAGE });
      let filed = 0;
      for (const hazard of page.page) {
        if (!isPromotionCandidate(hazard)) continue;
        if ((await fileOpening(ctx, pass, { kind: 'candidate', hazard })) === 'filed') filed++;
      }
      await ctx.db.patch(passId, {
        total: pass.total + filed,
        opening: page.isDone
          ? { phase: 'patterns', cursor: null }
          : { phase: 'candidates', cursor: page.continueCursor },
      });
      await ctx.scheduler.runAfter(0, internal.corpusPasses.openPass, {
        passId,
        ...(runId !== undefined ? { runId } : {}),
      });
      await stepPassRun(ctx, runId, { closed: 1, opened: 1, counts: { candidatesFiled: filed } });
      return null;
    }

    const page = await ctx.db
      .query('hazardRecurrence')
      .withIndex('by_computed_season_and_priority', (q) => q.eq('computedForSeason', pass.season))
      .order('desc')
      .paginate({ cursor, numItems: PATTERN_PAGE });
    let filed = 0;
    let oneWinter = 0;
    for (const row of page.page) {
      const tally = patternTally(row);
      if (tally === 'oneWinter') oneWinter++;
      else if (tally === 'task') {
        if ((await fileOpening(ctx, pass, { kind: 'pattern', row })) === 'filed') filed++;
      }
    }
    const total = pass.total + filed;
    const counts = { patternsFiled: filed, oneWinterPatterns: oneWinter };
    if (!page.isDone) {
      await ctx.db.patch(passId, {
        total,
        oneWinter: pass.oneWinter + oneWinter,
        opening: { phase: 'patterns', cursor: page.continueCursor },
      });
      await ctx.scheduler.runAfter(0, internal.corpusPasses.openPass, {
        passId,
        ...(runId !== undefined ? { runId } : {}),
      });
      await stepPassRun(ctx, runId, { closed: 1, opened: 1, counts });
      return null;
    }

    // Decisions may land mid-opening (a filed task is in its lane at once): nothing owed is done.
    const settled = pass.decided >= total;
    await ctx.db.patch(passId, {
      state: settled ? 'done' : 'open',
      total,
      oneWinter: pass.oneWinter + oneWinter,
      opening: undefined,
      openedAt: now,
      computedAt: pass.computedAt ?? now,
      ...(settled ? { doneAt: now } : {}),
    });
    await stepPassRun(ctx, runId, {
      closed: 1,
      counts,
      lines: [
        runLine(
          'stage',
          total === 0
            ? 'The pass opened with nothing to decide'
            : `The pass opened with ${total} to decide`,
          now,
        ),
      ],
    });
    return null;
  },
});

// ─── startNow ───────────────────────────────────────────────────────────────────────────────────

/**
 * **Start (or resume) this season's pass now, outside the window** (GR34) — dev's step after the
 * merge and the prod cutover's: `convex run corpusPasses:startNow '{"season":2026}'` answers what it
 * would do; `'{"season":2026,"dryRun":false}'` does it. The same path as the tick (`rollover`), only
 * the window waived. Only the season `now` is in: an older season's pass would open beside the
 * newer one, and a future one's run would compute a winter that hasn't begun.
 */
export const startNow = internalMutation({
  args: { season: v.number(), dryRun: v.optional(v.boolean()) },
  returns: v.object({
    wouldStart: v.boolean(),
    action: v.string(),
    state: v.union(
      v.literal('computing'),
      v.literal('open'),
      v.literal('done'),
      v.literal('ended'),
      v.null(),
    ),
  }),
  handler: async (ctx, { season, dryRun = true }) => {
    const now = Date.now();
    const current = seasonOf(now);
    if (season !== current) {
      throw new Error(
        `corpusPasses.startNow: only this season's pass can be started (${current}, ${formatSeason(current)}), not ${season}`,
      );
    }
    const { action, pass } = await rollover(ctx, now, {
      trigger: 'manual',
      ignoreWindow: true,
      dryRun,
    });
    return { wouldStart: STARTING_ACTIONS.has(action), action, state: pass?.state ?? null };
  },
});
