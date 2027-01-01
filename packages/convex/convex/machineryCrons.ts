/**
 * **The crons' reads** (D343, D346, D347, B01-8b): every cron's verdict, a cron's ticks over a range,
 * its runs, and one run's log — what Machinery's cron cards, runs drawer and lanes read, and later
 * Health (8e) and Weather (8c).
 *
 * Each gated `machinery.read`, each taking the caller's `now` through `callerNow` where a verdict
 * depends on the clock (a cron falling late is a change in the clock, not in any row). Every verdict
 * is core's `cronLiveness`, sent with its inputs so the web re-reads it on its own clock. Bounds:
 * `jobs` at most one heartbeat point read per registry entry; `strip` one `by_job_bucket` range,
 * `take(200)`; `runsPage` one `.paginate()` of 25 over `by_job_started` (or, for *Failed*, four
 * bounded `take()` ranges over `by_job_outcome_started`, two per outcome, merged: Ma29); `runLog` one
 * `.paginate()` of 200 over `by_cron_run_seq`, newest first; `work` what Health
 * counts for the named crons (`cronWorkOf`), and the same `jobFailures` ranges again for the why.
 *
 * Every view carries the entry's `record` mode: a `sparse` cron's strip holds one quiet tick an hour
 * (what was recorded), and its verdict's *E* is floored at an hour (`cronQuietFloorMs`).
 */

import {
  type ChainState,
  type CronCauseTally,
  type CronLiveness,
  type CronLivenessInput,
  type CronSchedule,
  callerNow,
  cronLiveness,
  cronQuietFloorMs,
  failStreakOf,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  redactSample,
  unpackTick,
} from '@skating/core';
import { type PaginationResult, paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import {
  CRON_JOBS,
  CRON_RECORDS_JOB,
  type CronJobEntry,
  type CronRecordMode,
  cronJob,
  cronRunsHere,
  cronScheduleOf,
  scheduleMoved,
  scheduleSinceOf,
} from './cronJobs';
import { requireCapability } from './lib/auth';
import { type CronWorkGroup, cronWorkOf, workGroupsOf, workOf } from './lib/cronJobState';
import { EVENTS_PAGE_SIZE } from './lib/runEventPage';
import { literals } from './lib/validators';
import type { PersonView, RunEventView } from './machineryRuns';

/** A cron as its card and lane read it. */
export type CronJobView = {
  job: string;
  title: string;
  pipeline: string;
  /** How the recorder writes its quiet ticks: a `sparse` strip holds one an hour. */
  record: CronRecordMode;
  schedule: CronSchedule;
  liveness: CronLiveness;
  /** The rule's inputs, so the web re-reads the verdict on its ticking clock. */
  inputs: CronLivenessInput;
  /**
   * The heartbeat's half of core's `HealthFacts` (B01-8e, D356): failures in a row (`failStreakOf`)
   * and the last failure. The job's parked and failing work are the page's own reads.
   */
  facts: CronHeartbeatFacts;
  lastRun: {
    id: Id<'cronRuns'>;
    startedAt: number;
    outcome: Doc<'cronRuns'>['outcome'];
    counts: Record<string, number> | null;
    /** The run's headline (`cronRuns.detail`, at most `RUN_DETAIL_MAX` characters), or `null`. */
    detail: string | null;
  } | null;
};

/**
 * What a cron's heartbeat says toward core's `healthState` (its `HealthFacts` less the work counts),
 * and for a chained job its closed runs in a row that failed or were cut off (core's
 * `chainFailStreakOf`, from the runs its read already holds; absent for every other job).
 */
export type CronHeartbeatFacts = {
  failStreak: number;
  lastFailedAt: number | null;
  chainFailStreak?: number;
  /** The last tick that didn't fail (core's `HealthFacts.lastOkAt`), or `null`. */
  lastOkAt?: number | null;
  /** A chained job's newest chain's start (core's `HealthFacts.chainNewestAt`), or `null`. */
  chainNewestAt?: number | null;
};

/** A heartbeat's facts: its failures in a row (a row from before the widen derived) and last failure. */
export function cronHeartbeatFactsOf(hb: Doc<'cronHeartbeats'> | null): CronHeartbeatFacts {
  return {
    failStreak: hb === null ? 0 : failStreakOf(hb),
    lastFailedAt: hb?.lastFailedAt ?? null,
    lastOkAt: hb?.lastOkAt ?? null,
  };
}

/**
 * A chained run's progress as the reads send it (D349): the stored `cronRuns.chain` with
 * `linesDropped` read as 0 when absent, so it is a `ChainState` core's `chainLiveness` takes. `open`
 * is the branches still running (0 = closed); `progressAt` the last step's end (a UTC instant).
 */
export type RunChainView = ChainState & { linesDropped: number };

/**
 * A row of a cron's runs list. **A chained run** (8c-1's appends, gap repair and registry walk)
 * carries its `chain`; while it is open (`chain.open > 0`) its `durationMs` is `null` (its stored
 * `finishedAt` is its `startedAt` then, which is no end: draw none). `chain` is `null` for every run
 * that isn't chained (every row before 8c-1, a busy row, a tick beside a live chain, every other
 * job's run). `causes` is the run's failures by cause (core's `mergeCauseTallies` order, at most one
 * entry each, each sample redacted again here by core's `redactSample`), `[]` when none.
 */
export type CronRunView = {
  id: Id<'cronRuns'>;
  job: string;
  startedAt: number;
  finishedAt: number;
  outcome: Doc<'cronRuns'>['outcome'];
  trigger: Doc<'cronRuns'>['trigger'];
  /** A manual run's presser. */
  by: PersonView | null;
  season: string | null;
  detail: string | null;
  error: string | null;
  counts: Record<string, number> | null;
  /**
   * How long it ran — a chained run's whole chain, once closed — or `null`: a mutation job (see
   * {@link durationOf}), or a chain still open.
   */
  durationMs: number | null;
  chain: RunChainView | null;
  causes: CronCauseTally[];
  /**
   * Work the run still waits on (`cronRuns.owed`, D387: a Notifications tick's delivery batches and
   * receipt checks), and when the last of it must have reported by (`owedUntil`); both `null` when
   * nothing is owed. A run still owed is waiting, never cut off.
   */
  owed: number | null;
  owedUntil: number | null;
};

/**
 * One tick on the strip: when, its outcome's code (core's `CRON_TICK_CODES`), and how long — `null`
 * for a mutation job (see {@link durationOf}).
 */
export type CronTickView = { at: number; code: number; ms: number | null };

/**
 * A recorded duration as the reads send it. **A mutation job's is always 0 ms as stored** —
 * `Date.now()` is frozen for the whole of a mutation, the nested job's included — so it is `null`
 * here (not measured), never a real 0. An action job's is its measured time. A job no longer in the
 * registry keeps what was stored.
 */
export function durationOf(job: string, ms: number): number | null {
  return cronJob(job)?.kind === 'mutation' ? null : ms;
}

/**
 * The runs list's filter: every run, or the failed ones — `failed` and `killed` (Ma29: a killed run is
 * a failure to the card and the rule, so *Failed* lists it too).
 */
export const CRON_RUNS_FILTERS = ['all', 'failed'] as const;

/** The outcomes *Failed* lists. */
export const FAILED_OUTCOMES = ['failed', 'killed'] as const;

// ── Bounds ─────────────────────────────────────────────────────────────────────────────────────

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/**
 * How far the caller's clock may sit from the server's: Machinery's read clock (ten minutes, the
 * floor the pages send, core's `machineryReadClock`) and a minute's skew (B01-8c-2, the free plan).
 */
const CLOCK_SLACK_MS = MACHINERY_READ_SLACK_MS;
/** The tick rows one strip reads, newest first. */
export const STRIP_ROWS = 200;
/** The ticks one strip returns, newest kept: well under the 8,192-item array cap. */
export const STRIP_MAX_TICKS = 5_000;
/** The largest tick bucket (a UTC day): a row starting this long before `from` may hold ticks in it. */
const MAX_BUCKET_MS = DAY;
/** The runs list's page. */
export const RUNS_PAGE_SIZE = 25;

// ── The rule's inputs ─────────────────────────────────────────────────────────────────────────

/**
 * What core's rule reads for an entry: its heartbeat's three facts and the entry's quiet floor —
 * the one place a read builds them, so the jobs read, the Overview and the web's clock agree. A read
 * passes `keptAt` ({@link cronLivenessInput} does) so a move not yet seen is judged from when it
 * landed (Ma250); without it, from the last tick.
 *
 * **A job that doesn't run on this deployment** (a `production` job where the deployment doesn't
 * write shared data, B07 §2.3) is `notRunHere` and nothing else: the rule reads it *not run here*,
 * never late, stalled or failed, whatever its heartbeat kept from when it did run.
 */
export function cronLivenessInputOf(
  entry: Pick<CronJobEntry, 'record' | 'schedule' | 'runsOn'>,
  hb: Doc<'cronHeartbeats'> | null,
  keptAt?: number,
): CronLivenessInput {
  if (!cronRunsHere(entry)) return { notRunHere: true };
  const floor = cronQuietFloorMs(entry.record);
  const scheduleSince = scheduleSinceOf(entry, hb, keptAt);
  return {
    ...(hb?.lastTickAt === undefined ? {} : { lastTickAt: hb.lastTickAt }),
    ...(hb?.lastOutcome === undefined ? {} : { lastOutcome: hb.lastOutcome }),
    ...(hb?.runningSince === undefined ? {} : { runningSince: hb.runningSince }),
    // Who started the run under way (Ma27 (b)): carried for the card's words, never read by the rule.
    // A manual run with no presser (one job chaining another, the poll's follow-on pump) was pressed
    // by no one, so the card isn't told it was: it reads as the cron's own run.
    ...(hb?.runningSince === undefined ||
    hb.runningTrigger === undefined ||
    (hb.runningTrigger === 'manual' && hb.runningByUserId === undefined)
      ? {}
      : { runningTrigger: hb.runningTrigger }),
    ...(floor > 0 ? { quietFloorMs: floor } : {}),
    // When recording began for a cron that has never ticked (Ma157): the rule reads it only then.
    ...(hb?.watchedSince === undefined ? {} : { watchedSince: hb.watchedSince }),
    // When a move of its schedule began to apply (Ma250): the rule judges from it, not an older tick.
    ...(scheduleSince === undefined ? {} : { scheduleSince }),
  };
}

/**
 * The cron records' last good tick, read once per query (Ma250): a read of many moved crons — Health
 * reads every cron — shares one point read. Keyed by the query's own `db`, so no query sees another's.
 */
const keptAtByQuery = new WeakMap<object, Promise<number | undefined>>();
export function recordsKeptAt(ctx: QueryCtx): Promise<number | undefined> {
  let kept = keptAtByQuery.get(ctx.db);
  if (kept === undefined) {
    kept = heartbeatOf(ctx, CRON_RECORDS_JOB).then((hb) => hb?.lastOkAt);
    keptAtByQuery.set(ctx.db, kept);
  }
  return kept;
}

/**
 * {@link cronLivenessInputOf} as a read builds it: with the cron records' last good tick, read
 * ({@link recordsKeptAt}, once a query) only when the heartbeat holds another schedule — a move the
 * records' daily tick hasn't seen yet (Ma250).
 */
export async function cronLivenessInput(
  ctx: QueryCtx,
  entry: Pick<CronJobEntry, 'record' | 'schedule' | 'runsOn'>,
  hb: Doc<'cronHeartbeats'> | null,
): Promise<CronLivenessInput> {
  const keptAt = scheduleMoved(entry, hb?.scheduleKey) ? await recordsKeptAt(ctx) : undefined;
  return cronLivenessInputOf(entry, hb, keptAt);
}

/** A cron's heartbeat: one point read (`by_job`). */
export async function heartbeatOf(
  ctx: QueryCtx,
  job: string,
): Promise<Doc<'cronHeartbeats'> | null> {
  return await ctx.db
    .query('cronHeartbeats')
    .withIndex('by_job', (q) => q.eq('job', job))
    .first();
}

/** A cron's name as a title: its registered name, capitalized. */
const titleOf = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/**
 * The views of the named crons, in the order asked: each registry name once, unknown names dropped,
 * so the read is at most two point reads (the heartbeat, its last run) per registry entry, and one
 * more a query for the cron records' heartbeat when a schedule moved (Ma250).
 */
export async function cronJobViews(
  ctx: QueryCtx,
  names: readonly string[],
  now: number,
): Promise<CronJobView[]> {
  const seen = new Set<string>();
  const views: CronJobView[] = [];
  for (const name of names) {
    if (seen.has(name)) continue;
    seen.add(name);
    const entry = cronJob(name);
    if (entry === null) continue;
    const hb = await heartbeatOf(ctx, name);
    const schedule = cronScheduleOf(entry.schedule);
    const inputs = await cronLivenessInput(ctx, entry, hb);
    const run = hb?.lastRunId === undefined ? null : await ctx.db.get(hb.lastRunId);
    views.push({
      job: name,
      title: titleOf(name),
      pipeline: entry.pipeline,
      record: entry.record,
      schedule,
      liveness: cronLiveness(inputs, schedule, now),
      inputs,
      facts: cronHeartbeatFactsOf(hb),
      lastRun:
        run === null
          ? null
          : {
              id: run._id,
              startedAt: run.startedAt,
              outcome: run.outcome,
              counts: run.counts ?? null,
              // The run's headline as stored (trimmed by the recorder, `RUN_DETAIL_MAX`): the card's
              // *6 new*.
              detail: run.detail ?? null,
            },
    });
  }
  return views;
}

/** A stored chain as the reads send it, `linesDropped` read as 0 ({@link RunChainView}). */
export function chainViewOf(chain: Doc<'cronRuns'>['chain']): RunChainView | null {
  if (chain === undefined) return null;
  return {
    open: chain.open,
    steps: chain.steps,
    progressAt: chain.progressAt,
    lines: chain.lines,
    linesDropped: chain.linesDropped ?? 0,
  };
}

/**
 * A run's causes as the reads send them: each sample redacted again (core's `redactSample`, the
 * recorder's own rule, idempotent) so no query string or credential reaches a page even from a row
 * written around the recorder.
 */
export function causesViewOf(causes: Doc<'cronRuns'>['causes']): CronCauseTally[] {
  return (causes ?? []).map((c) => ({
    cause: c.cause,
    count: c.count,
    ...(c.sampleKey !== undefined ? { sampleKey: redactSample(c.sampleKey) } : {}),
    sampleText: redactSample(c.sampleText),
    sampleAt: c.sampleAt,
  }));
}

/** One run as its row reads it ({@link CronRunView}): one profile read for a pressed run. */
export async function cronRunViewOf(ctx: QueryCtx, run: Doc<'cronRuns'>): Promise<CronRunView> {
  const chain = chainViewOf(run.chain);
  return {
    id: run._id,
    job: run.job,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    outcome: run.outcome,
    trigger: run.trigger,
    by: run.byUserId === undefined ? null : await personOf(ctx, run.byUserId),
    season: run.season ?? null,
    detail: run.detail ?? null,
    error: run.error ?? null,
    counts: run.counts ?? null,
    durationMs:
      chain !== null && chain.open > 0 ? null : durationOf(run.job, run.finishedAt - run.startedAt),
    chain,
    causes: causesViewOf(run.causes),
    owed: run.owed ?? null,
    owedUntil: run.owedUntil ?? null,
  };
}

export async function personOf(ctx: QueryCtx, id: Id<'profiles'>): Promise<PersonView> {
  const p = await ctx.db.get(id);
  const gone = p === null || p.status === 'deleted' || p.deletionRequestedAt !== undefined;
  return { id, name: p?.displayName ?? '', avatarUrl: gone ? null : (p.profileImageUrl ?? null) };
}

/** Every registry name, in the registry's order (Health's read, later). */
export const CRON_JOB_NAMES: readonly string[] = CRON_JOBS.map((j) => j.name);

// ── The reads ──────────────────────────────────────────────────────────────────────────────────

/** Every named cron's verdict, in the order asked; a name not in the registry is left out. */
export const jobs = query({
  args: { names: v.array(v.string()), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<CronJobView[]> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), CLOCK_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    return await cronJobViews(ctx, args.names, now);
  },
});

/**
 * One cron's failing and parked work, as the runs drawer explains it: Health's own count, and the
 * groups that say why. Work kept outside `jobFailures` is counted and has no group.
 */
export type CronWorkView = {
  job: string;
  parked: number;
  failing: number;
  capped: boolean;
  groups: CronWorkGroup[];
};

/**
 * **What the named crons have failing or parked, and why**: how many, as Health counts them
 * (`cronWorkOf`, so the two never disagree), and for each kind (`workGroupsOf`) what it is, the
 * class of its last failure, how many times and since when. Counts and classes only, never whose. A
 * name not in the registry is left out.
 */
export const work = query({
  args: { names: v.array(v.string()) },
  handler: async (ctx, { names }): Promise<CronWorkView[]> => {
    await requireCapability(ctx, 'machinery.read');
    const known = [...new Set(names)].filter((job) => cronJob(job) !== null);
    const counts = await cronWorkOf(ctx, known);
    const views: CronWorkView[] = [];
    for (const job of known) {
      const { parked, failing, capped } = workOf(counts, job);
      views.push({ job, parked, failing, capped, groups: await workGroupsOf(ctx, job) });
    }
    return views;
  },
});

/**
 * A cron's ticks between `from` and `to` (inclusive), oldest first. One `by_job_bucket` range,
 * newest rows first, at most {@link STRIP_ROWS} rows and {@link STRIP_MAX_TICKS} ticks; `truncated`
 * when either bound cut the oldest off. A `sparse` cron's strip is what was recorded: one quiet
 * tick an hour, every failure and every tick that worked.
 */
export const strip = query({
  args: { job: v.string(), from: v.number(), to: v.number() },
  handler: async (ctx, args): Promise<{ ticks: CronTickView[]; truncated: boolean }> => {
    await requireCapability(ctx, 'machinery.read');
    if (!Number.isFinite(args.from) || !Number.isFinite(args.to) || args.to < args.from) {
      return { ticks: [], truncated: false };
    }
    const rows = await ctx.db
      .query('cronTicks')
      .withIndex('by_job_bucket', (q) =>
        q
          .eq('job', args.job)
          .gt('bucketStart', args.from - MAX_BUCKET_MS)
          .lte('bucketStart', args.to),
      )
      .order('desc')
      .take(STRIP_ROWS + 1);
    // Cut only if the newest row left out reaches `from`: the range reads a day of rows before it
    // (a row may start up to a day early), and an hour row ending before `from` holds no tick in it.
    const cut = rows[STRIP_ROWS];
    let truncated = cut !== undefined && cut.bucketStart + cut.bucketMs > args.from;
    const newestFirst: CronTickView[] = [];
    for (const row of rows.slice(0, STRIP_ROWS)) {
      const inRow: CronTickView[] = [];
      const n = Math.min(row.ticks.length, row.ms.length);
      for (let i = 0; i < n; i++) {
        const { offsetSec, code } = unpackTick(row.ticks[i] as number);
        const at = row.bucketStart + offsetSec * 1000;
        if (at < args.from || at > args.to) continue;
        inRow.push({ at, code, ms: durationOf(args.job, row.ms[i] as number) });
      }
      inRow.sort((a, b) => b.at - a.at);
      for (const tick of inRow) {
        if (newestFirst.length >= STRIP_MAX_TICKS) {
          truncated = true;
          break;
        }
        newestFirst.push(tick);
      }
      // Stop only once a tick has been left out: a bound filled exactly at a row's end says
      // nothing yet, so the older rows (already read) are still looked at for one more tick.
      if (truncated && newestFirst.length >= STRIP_MAX_TICKS) break;
    }
    return { ticks: newestFirst.reverse(), truncated };
  },
});

/** A cron's runs, newest first, 25 a page. */
export const runsPage = query({
  args: {
    job: v.string(),
    filter: literals(CRON_RUNS_FILTERS),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args): Promise<PaginationResult<CronRunView>> => {
    await requireCapability(ctx, 'machinery.read');
    const opts = {
      ...args.paginationOpts,
      numItems: Math.max(1, Math.min(RUNS_PAGE_SIZE, args.paginationOpts.numItems)),
    };
    const result =
      args.filter === 'failed'
        ? await failedRunsPage(ctx, args.job, opts)
        : await ctx.db
            .query('cronRuns')
            .withIndex('by_job_started', (q) => q.eq('job', args.job))
            .order('desc')
            .paginate(opts);
    const page: CronRunView[] = [];
    for (const run of result.page) page.push(await cronRunViewOf(ctx, run));
    return { ...result, page };
  },
});

// ── *Failed*: two outcomes, one list (Ma29) ─────────────────────────────────────────────────────

/** A place in the *Failed* list, newest first: a run's start and creation time (its tie-break). */
export type FailedCursor = { startedAt: number; creationTime: number };

/** The cursor's string, as the page chain carries it. */
export function failedCursorText(c: FailedCursor): string {
  return `f:${c.startedAt}:${c.creationTime}`;
}

/** A cursor read back; `null` for the list's start, or for one this list didn't write. */
export function parseFailedCursor(text: string | null | undefined): FailedCursor | null {
  if (typeof text !== 'string') return null;
  const m = /^f:(-?\d+(?:\.\d+)?):(-?\d+(?:\.\d+)?)$/.exec(text);
  if (m === null) return null;
  const startedAt = Number(m[1]);
  const creationTime = Number(m[2]);
  return Number.isFinite(startedAt) && Number.isFinite(creationTime)
    ? { startedAt, creationTime }
    : null;
}

/** Newest first: a later start first, then a later creation. */
const newerFirst = (a: Doc<'cronRuns'>, b: Doc<'cronRuns'>) =>
  b.startedAt - a.startedAt || b._creationTime - a._creationTime;

/** `run` is strictly after `c` in the list (older). */
const after = (run: Doc<'cronRuns'>, c: FailedCursor) =>
  run.startedAt < c.startedAt ||
  (run.startedAt === c.startedAt && run._creationTime < c.creationTime);

/**
 * How many rows a pinned page (`endCursor`: the page covers `(cursor, end]`) may read per range: a
 * pinned page held at most {@link RUNS_PAGE_SIZE} when it was cut, and failures that land inside it
 * since are new runs at its top — the first page only.
 */
export const FAILED_PINNED_MAX = 4 * RUNS_PAGE_SIZE;

/**
 * **One page of a cron's failed and killed runs**, newest first, as Convex's own pages read (Ma29).
 * One `.paginate()` can't read two outcomes, so this reads, per outcome, the runs strictly after the
 * cursor in two bounded ranges of `by_job_outcome_started` — those at the cursor's start with an
 * earlier creation (`eq(startedAt).lt(_creationTime)`), and those that started before it — each
 * `take(n + 1)`, merges the four, and keeps the newest `n`. Its cursor is the last row's start and
 * creation ({@link failedCursorText}), so no run is listed twice or skipped, whatever lands meanwhile.
 * A pinned page (`endCursor`, the web's page chain) reads down to its end, at most
 * {@link FAILED_PINNED_MAX} a range. No schema change.
 */
export async function failedRunsPage(
  ctx: QueryCtx,
  job: string,
  opts: { numItems: number; cursor: string | null; endCursor?: string | null },
): Promise<PaginationResult<Doc<'cronRuns'>>> {
  const from = parseFailedCursor(opts.cursor);
  const end = parseFailedCursor(opts.endCursor ?? null);
  const n = end === null ? opts.numItems : FAILED_PINNED_MAX;
  const rows: Doc<'cronRuns'>[] = [];
  for (const outcome of FAILED_OUTCOMES) {
    if (from !== null) {
      rows.push(
        ...(await ctx.db
          .query('cronRuns')
          .withIndex('by_job_outcome_started', (q) =>
            q
              .eq('job', job)
              .eq('outcome', outcome)
              .eq('startedAt', from.startedAt)
              .lt('_creationTime', from.creationTime),
          )
          .order('desc')
          .take(n + 1)),
      );
    }
    rows.push(
      ...(await ctx.db
        .query('cronRuns')
        .withIndex('by_job_outcome_started', (q) => {
          const r = q.eq('job', job).eq('outcome', outcome);
          return from === null ? r : r.lt('startedAt', from.startedAt);
        })
        .order('desc')
        .take(n + 1)),
    );
  }
  const merged = rows.filter((r) => from === null || after(r, from)).sort(newerFirst);
  if (end !== null) {
    // The pinned range `(cursor, end]`: every run down to the end, the end included.
    const inRange = merged.filter((r) => !after(r, end));
    const page = inRange.slice(0, FAILED_PINNED_MAX);
    const last = page.at(-1);
    const cut = inRange.length > FAILED_PINNED_MAX && last !== undefined;
    return {
      page,
      isDone: false,
      continueCursor: cut
        ? failedCursorText({ startedAt: last.startedAt, creationTime: last._creationTime })
        : (opts.endCursor as string),
    };
  }
  const page = merged.slice(0, n);
  const last = page.at(-1);
  return {
    page,
    isDone: merged.length <= n,
    continueCursor:
      last === undefined
        ? (opts.cursor ?? failedCursorText({ startedAt: Number.MAX_SAFE_INTEGER, creationTime: 0 }))
        : failedCursorText({ startedAt: last.startedAt, creationTime: last._creationTime }),
  };
}

/** A cron run's lines, newest first, 200 a page; the web reverses each page. */
export const runLog = query({
  args: { runId: v.id('cronRuns'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<RunEventView>> => {
    await requireCapability(ctx, 'machinery.read');
    const result = await ctx.db
      .query('runEvents')
      .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', args.runId))
      .order('desc')
      .paginate({
        ...args.paginationOpts,
        numItems: Math.max(1, Math.min(EVENTS_PAGE_SIZE, args.paginationOpts.numItems)),
      });
    return {
      ...result,
      page: result.page.map((e) => ({
        seq: e.seq,
        loggedAt: e.loggedAt,
        kind: e.kind,
        text: e.text,
        dropped: e.dropped ?? null,
      })),
    };
  },
});
