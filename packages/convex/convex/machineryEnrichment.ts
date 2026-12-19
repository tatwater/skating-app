/**
 * **Machinery's *Afterwards on Convex*** (B01-8d-1, D353): what is left to do after a corpus or
 * enrichment load, read for the run page — the weather-cell walk the load asked for, region stats,
 * and catalog coverage — each with when it last happened. **The console presses none of them**
 * (the founder's fork 2 (c)): the walk runs on its schedule and after each load's request (D350, 8c's
 * fork 1), and region stats and catalog coverage are commands to copy (`regionStatsCommand`,
 * `catalogCoverageCommand`, core, on this deployment's tier; none when it states no tier).
 *
 * Gated `machinery.read`, taking the caller's `now` through `callerNow` on Machinery's ten-minute
 * read clock (core's `machineryReadClock`, B01-8c-2's free-plan cadence). B01-8d-2 adds Enrichment's
 * `head` (the same clock, read paced) and `steps` (no clock: it computes nothing from the time, so it
 * reruns only when a row it read changes).
 *
 * **What it touches: five point reads** — the run (when named), the two `weatherCellSyncs` rows
 * (`by_tier`), the newest `region_stats` run (`by_kind_started`, `first()`), and the newest
 * `catalog_edh_coverage` snapshot (`by_metric_date`, `first()`). None of the three after-step rows
 * moves per batch of a load: a walk writes its tier's row as it begins and as it ends, a recompute
 * beats its own row once per page (~25 a run), and a snapshot is written once a measure. The run
 * named is the one row that moves with its load's flushes, so a page holds the id back until its run
 * has closed (a running run has asked nothing yet, below), and the read then re-runs only on the
 * clock and on those rows' rare writes.
 */

import {
  ALL_LANE,
  COUNT_KEYS_CAP,
  CURRENT_COVERAGE_KEYS,
  callerNow,
  catalogCoverageCommand,
  DEPTH_SOURCES,
  type DepthSource,
  type EnrichmentPipeline,
  type EnrichmentStep,
  facetKey,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  type RunLiveness,
  regionStatsCommand,
  SCOPE_ALL,
  stepOfRun,
  stepsOfPipeline,
  TOTAL_KEY,
  WEATHER_TIERS,
} from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { isDryRunRow, markChangedBodies } from './importRuns';
import { requireCapability } from './lib/auth';
import { readCount } from './lib/bodyLibrary';
import { deploymentTier } from './lib/deployment';
import { WEATHER_CELL_INVALIDATING_KINDS } from './lib/enums';
import { jobRunsHere } from './lib/sharedJobs';
import { type LivenessInputs, livenessInputsOf, livenessOfRun } from './machineryRuns';
import { type CellSyncState, reconcileSatisfiedBy } from './weatherArchive';

/** The metric `measure-3dhp` records (`analytics.recordCatalogSnapshot`). */
export const CATALOG_COVERAGE_METRIC = 'catalog_edh_coverage';

/**
 * The weather-cell walk after this run: `synced` (a completed walk is newer than the run's close),
 * `waiting` (the run asked, nothing has answered yet), `notAsked` (a load that should have asked
 * didn't: it failed, or wrote nothing; or, with `why: null`, it is still open and asks when it
 * closes), `notInvalidating` (a kind that never asks: not in `WEATHER_CELL_INVALIDATING_KINDS`).
 * With no run, `notInvalidating` and the walk's own last completion.
 */
export type AfterwardsCellsView = {
  state: 'synced' | 'waiting' | 'notAsked' | 'notInvalidating';
  /** The newest walk that completed both tiers: its end. `null` while a tier is mid-walk or never walked. */
  completedAt: number | null;
  /** When the load asked for the walk (the request this run left), if it did. */
  requestedAt: number | null;
  /**
   * The facts behind `notAsked` (`failed`: the loader closed it failed; `wroteNothing`: a dry run,
   * or a run marked failed before it applied a batch); `null` on a run still open. The words are
   * the web's.
   */
  why: 'failed' | 'wroteNothing' | null;
};

/** Region stats' newest run, and the command to copy. No presser: nothing in the console starts one. */
export type AfterwardsRegionStatsView = {
  lastRun: {
    runId: Id<'importRuns'>;
    status: Doc<'importRuns'>['status'];
    /** Core's `runLiveness` at the caller's clock; the page re-reads it on its own from `livenessInputs`. */
    liveness: RunLiveness;
    /** What core's rule reads (as a list row's, 8a's); `null` once the run is closed or marked. */
    livenessInputs: LivenessInputs | null;
    startedAt: number;
    finishedAt: number | null;
    /** `statesWritten`, when the run counted it (at its close). */
    statesWritten: number | null;
  } | null;
  /** The command to copy, on this deployment's tier; `null` when it states none it can trust (D474). */
  command: string | null;
};

/** Catalog coverage's newest snapshot, and the laptop command that takes the next. */
export type AfterwardsCatalogView = {
  /**
   * The newest `catalog_edh_coverage` snapshot's own date (`YYYY-MM-DD`, UTC), the day the chart's
   * newest point measures; `null` when none is recorded. Not its `updatedAt`: `measure-3dhp` takes
   * `--date=`, so a snapshot corrected for an earlier day is written after a newer day's, and its
   * write time would date a measure older than the newest. Nothing else is claimed: the measure
   * runs on the laptop and no run of it is read.
   */
  measuredOn: string | null;
  /** The command to copy, on this deployment's tier; `null` when it states none it can trust (D474). */
  command: string | null;
};

export type AfterwardsView = {
  cells: AfterwardsCellsView;
  regionStats: AfterwardsRegionStatsView;
  catalog: AfterwardsCatalogView;
};

type Run = Doc<'importRuns'>;

/** A run's ask for the walk, as {@link cellAskOf} reads it. */
export type CellAsk =
  | { ask: 'notInvalidating' }
  | { ask: 'open' }
  | { ask: 'asked'; requestedAt: number }
  | { ask: 'notAsked'; why: 'failed' | 'wroteNothing' };

/**
 * **Whether, and when, a run asked for the weather-cell walk** — read off the row by the two code
 * paths that ask (`importRuns.finish`, `machineryWrites.markRunFailedImpl`), so the line says what
 * the code did, not what it should have:
 *
 * - the loader's own close **succeeded** and applied (not a dry run): asked at its `finishedAt`;
 * - a load **closed failed** by its loader: never asks (a failed run is retried, and the retry asks);
 * - **marked failed** in the console: asked at the mark when it changed bodies (`markChangedBodies`:
 *   not a dry run, and a batch applied or none counted), and again at the loader's late close when
 *   that close succeeded and applied (`loaderFinish`); the newest ask is the one a walk must answer;
 * - **still running**: nothing asked yet — it asks when it closes.
 *
 * What the row can't say: a run marked, then reopened, keeps no trace of its mark's ask (the walk
 * that answered it still ran); it reads by its current state.
 */
export function cellAskOf(
  run: Pick<
    Run,
    | 'kind'
    | 'status'
    | 'finishedAt'
    | 'progressAt'
    | 'notes'
    | 'counts'
    | 'markedFailed'
    | 'loaderFinish'
  >,
): CellAsk {
  if (!WEATHER_CELL_INVALIDATING_KINDS.includes(run.kind)) return { ask: 'notInvalidating' };
  const mark = run.markedFailed;
  if (mark !== undefined) {
    const asks: number[] = [];
    if (markChangedBodies(run)) asks.push(mark.at);
    const late = run.loaderFinish;
    if (late !== undefined && late.status === 'succeeded' && late.applied !== false) {
      asks.push(late.at);
    }
    return asks.length > 0
      ? { ask: 'asked', requestedAt: Math.max(...asks) }
      : { ask: 'notAsked', why: 'wroteNothing' };
  }
  if (run.status === 'running') return { ask: 'open' };
  if (run.status === 'failed') return { ask: 'notAsked', why: 'failed' };
  if (isDryRunRow(run)) return { ask: 'notAsked', why: 'wroteNothing' };
  // `finish` stamps `finishedAt` and `progressAt` together; a row `restamp`ed without a finish time
  // keeps its last beat.
  return { ask: 'asked', requestedAt: run.finishedAt ?? run.progressAt ?? 0 };
}

/** When every tier last completed a walk: the newest end, or `null` while one is mid-walk or unwalked. */
export function walkCompletedAt(states: readonly CellSyncState[]): number | null {
  if (states.length === 0) return null;
  let at = 0;
  for (const s of states) {
    if (s.startedAt === null || s.completedAt === null) return null;
    at = Math.max(at, s.completedAt);
  }
  return at;
}

/**
 * The cells line from the run's ask and the two tiers' rows. *Synced* is the debounce's own rule
 * (`reconcileSatisfiedBy`: a walk that **started** at or after the ask saw the load's writes) held to
 * walks that completed: an answer still in flight reads *waiting* until both tiers finish.
 */
export function cellsViewOf(
  ask: CellAsk | null,
  states: readonly CellSyncState[],
  now: number,
): AfterwardsCellsView {
  const completedAt = walkCompletedAt(states);
  if (ask === null || ask.ask === 'notInvalidating') {
    return { state: 'notInvalidating', completedAt, requestedAt: null, why: null };
  }
  if (ask.ask === 'open') return { state: 'notAsked', completedAt, requestedAt: null, why: null };
  if (ask.ask === 'notAsked') {
    return { state: 'notAsked', completedAt, requestedAt: null, why: ask.why };
  }
  const synced = completedAt !== null && reconcileSatisfiedBy(states, ask.requestedAt, now);
  return {
    state: synced ? 'synced' : 'waiting',
    completedAt,
    requestedAt: ask.requestedAt,
    why: null,
  };
}

async function cellSyncStates(ctx: QueryCtx): Promise<CellSyncState[]> {
  const out: CellSyncState[] = [];
  for (const tier of WEATHER_TIERS) {
    const row = await ctx.db
      .query('weatherCellSyncs')
      .withIndex('by_tier', (q) => q.eq('tier', tier))
      .first();
    out.push({ tier, startedAt: row?.startedAt ?? null, completedAt: row?.completedAt ?? null });
  }
  return out;
}

function regionStatsRunView(run: Run | null, now: number): AfterwardsRegionStatsView['lastRun'] {
  if (run === null) return null;
  const written = run.counts.find((c) => c.name === 'statesWritten');
  return {
    runId: run._id,
    status: run.status,
    liveness: livenessOfRun(run, now),
    livenessInputs: livenessInputsOf(run, []),
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? null,
    statesWritten: written?.value ?? null,
  };
}

/**
 * The *Afterwards on Convex* lines, for a run's page (Corpus, and Enrichment in B01-8d-2) or, with
 * no run, for the page's head. A run id that names no row reads as no run.
 */
export const afterwards = query({
  args: { runId: v.optional(v.id('importRuns')), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<AfterwardsView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    const run = args.runId === undefined ? null : await ctx.db.get(args.runId);
    const states = await cellSyncStates(ctx);
    const lastRegionStats = await ctx.db
      .query('importRuns')
      .withIndex('by_kind_started', (q) => q.eq('kind', 'region_stats'))
      .order('desc')
      .first();
    const snapshot = await ctx.db
      .query('metricSnapshots')
      .withIndex('by_metric_date', (q) => q.eq('metric', CATALOG_COVERAGE_METRIC))
      .order('desc')
      .first();
    // On this deployment's own console: `--prod` on production's, and none at all on one that
    // states no tier it can trust, since a pasted command could then reach the other (D474).
    const tier = deploymentTier();
    return {
      cells: cellsViewOf(run === null ? null : cellAskOf(run), states, now),
      regionStats: {
        lastRun: regionStatsRunView(lastRegionStats, now),
        command: tier === null ? null : regionStatsCommand(tier),
      },
      catalog: {
        measuredOn: snapshot?.date ?? null,
        command: tier === null ? null : catalogCoverageCommand(tier),
      },
    };
  },
});

// ── Enrichment's head and steps (B01-8d-2, D352) ─────────────────────────────────────────────

/**
 * **The page's head**: coverage from the Bodies library's stored counts (`bodyLibraryCounts`, the
 * coverage keys of core's `COVERAGE_COUNT_KEYS`), never a read of the corpus. Every figure is `null`
 * until the counts are whole: while `counted` is short of `listed` the head reads *Counting · N of M
 * bodies so far* and draws no share (never a partial share drawn as the corpus's).
 */
export type EnrichmentHeadView = {
  /** Every lane but Removed: the `all` lane's total less the `removed` lane's, at scope `*`. */
  listed: number | null;
  /**
   * Bodies counted under the current coverage version so far (its `counted` key, all lanes but
   * Removed). Short of `listed` while the drift repair fills the counts (about seven days after a
   * deploy or a version bump): the page reads *Counting · N of M bodies so far*.
   */
  counted: number | null;
  /** Listed bodies with an elevation on file; `null` while counting. */
  elevation: number | null;
  /** Listed bodies with a wind rose on file. */
  wind: number | null;
  /** Listed bodies with a depth on file (mean or max). */
  depth: number | null;
  /** Listed bodies with contours on file. */
  contours: number | null;
  /**
   * The `active` lane's `curation:enrichment`: active bodies still awaiting elevation, wind or depth.
   * A facet counted since B01-3, so whole even while the coverage keys are counting; `null` only with
   * no counts at all.
   */
  waiting: number | null;
  /** Listed bodies per stored depth source (the ladder's *Bodies*); `null` while counting. */
  depthBySource: Partial<Record<DepthSource, number>> | null;
  /**
   * Whether the Bodies library's drift repair — the lap that fills the counts — runs here (B07
   * §2.3: production-only). Where it doesn't, the page never promises the counts will fill.
   */
  driftRunsHere: boolean;
};

/** The drift repair that fills the library's counts, a lap at a time. */
const LIBRARY_DRIFT_JOB = 'repair bodies library drift';

/** The lane Removed's counts sit under: *listed* is every lane but it. */
const REMOVED_LANE = 'removed';
/** The lane *Waiting* reads: active bodies still awaiting elevation, wind or depth. */
const ACTIVE_LANE = 'active';

/**
 * The head from three reads of the stored counts (pure, so the counting rule is tested apart): the
 * `all` and `removed` lanes' counts at scope `*` (key → count) and the active lane's
 * `curation:enrichment`. **Listed** is `all` less `removed`; **counted** the same of the current
 * version's `counted` key. The figures are drawn only once `counted` reaches `listed` — while short,
 * each is `null` and the page reads *Counting · N of M bodies so far*. *Waiting* is a facet the
 * library has counted since B01-3, whole whatever the coverage fill: it is always sent. With no
 * counts at all (a library never built), everything is `null`.
 */
export function headOfCounts(
  all: ReadonlyMap<string, number>,
  removed: ReadonlyMap<string, number>,
  waiting: number,
): Omit<EnrichmentHeadView, 'driftRunsHere'> {
  if (all.size === 0) {
    return {
      listed: null,
      counted: null,
      elevation: null,
      wind: null,
      depth: null,
      contours: null,
      waiting: null,
      depthBySource: null,
    };
  }
  const net = (key: string) => Math.max(0, (all.get(key) ?? 0) - (removed.get(key) ?? 0));
  const keys = CURRENT_COVERAGE_KEYS;
  const listed = net(TOTAL_KEY);
  const counted = net(keys.counted);
  const whole = counted >= listed;
  const bySource: Partial<Record<DepthSource, number>> = {};
  for (const source of DEPTH_SOURCES) {
    const n = net(keys.source(source));
    if (n > 0) bySource[source] = n;
  }
  return {
    listed,
    counted,
    elevation: whole ? net(keys.cover.elevation) : null,
    wind: whole ? net(keys.cover.wind) : null,
    depth: whole ? net(keys.cover.depth) : null,
    contours: whole ? net(keys.cover.contours) : null,
    waiting,
    depthBySource: whole ? bySource : null,
  };
}

/**
 * **Enrichment's head** from the Bodies library's stored counts: two lane ranges at scope `*` (`all`
 * and `removed`, each at most `COUNT_KEYS_CAP` small rows — ~40 today) and one point read (the
 * active lane's `curation:enrichment`); never a read of the corpus. On Machinery's ten-minute clock;
 * the counts move with every library refresh, so the web reads it paced (`usePacedRead`).
 */
export const head = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<EnrichmentHeadView> => {
    await requireCapability(ctx, 'machinery.read');
    callerNow(args.now, Date.now(), MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    const laneCounts = async (lane: string) => {
      const rows = await ctx.db
        .query('bodyLibraryCounts')
        .withIndex('by_lane_scope_key', (q) => q.eq('lane', lane).eq('scope', SCOPE_ALL))
        .take(COUNT_KEYS_CAP);
      return new Map(rows.map((r) => [r.key, r.count]));
    };
    const all = await laneCounts(ALL_LANE);
    const removed = await laneCounts(REMOVED_LANE);
    const waiting = await readCount(
      ctx,
      ACTIVE_LANE,
      SCOPE_ALL,
      facetKey('curation', 'enrichment'),
    );
    return {
      ...headOfCounts(all, removed, waiting),
      driftRunsHere: jobRunsHere(LIBRARY_DRIFT_JOB),
    };
  },
});

/** One row of a run's *Steps* table: a step of its pipeline and its newest run at or before this one. */
export type EnrichmentStepRowView = {
  /** Core's `EnrichmentStep.step`. */
  step: string;
  does: string;
  /** The step's newest run at or before this one (same campaign id when the run has one); `null`: none. */
  runId: Id<'importRuns'> | null;
  status: Doc<'importRuns'>['status'] | null;
  startedAt: number | null;
  /** The step's headline in / out figures, as words the web draws (`64 / 67`); `null`: none counted. */
  inOut: string | null;
  failed: number | null;
  /** `false` for a step that records no row (core's `kind: null`): *no row recorded*. */
  recorded: boolean;
  /**
   * The step's run's verdict (core's `runLiveness`), read at the server's clock when the table was
   * read — `steps` takes no clock, so a page re-reads an open run's verdict on its own clock from
   * `livenessInputs` (`null` once the run is closed or marked, when `liveness` is final). `null` with
   * no run.
   */
  liveness: RunLiveness | null;
  livenessInputs: LivenessInputs | null;
  /** The step's run was marked failed in the console. */
  marked: boolean;
  /**
   * `false` when no run of the step turned up but the search stopped at its bound
   * ({@link STEP_SCAN}) before the kind's history ran out: an older run may exist, so the page says
   * so rather than *no run yet*. `true` otherwise (found, or the history read to its end).
   */
  searchedAll: boolean;
};

export type EnrichmentStepsView = {
  /** The run's pipeline (core's `stepOfRun`); `null` for a run no step records. */
  pipeline: EnrichmentPipeline | null;
  rows: EnrichmentStepRowView[];
};

/**
 * The most runs of its kind one step's search reads, newest first at or before the run, stopping at
 * the first that is that step: a step shares its kind with its pipeline's other steps (elevation's
 * snapshot and load), so a kind-wide cut could hide an older step behind newer runs of another.
 */
export const STEP_SCAN = 25;
/** The rows of the run's campaign `steps` reads instead, when the run has a campaign id. */
export const STEP_CAMPAIGN_READ = 50;

const formatCount = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** A step's headline figures from its run's counts — `64 / 67`, or `64` — or `null` when uncounted. */
export function inOutOf(step: EnrichmentStep, run: Pick<Run, 'counts'>): string | null {
  const stat = step.stats[0];
  if (stat === undefined) return null;
  const count = run.counts.find((c) => c.name === stat.count)?.value;
  if (count === undefined) return null;
  const of = stat.of === undefined ? undefined : run.counts.find((c) => c.name === stat.of)?.value;
  return of === undefined ? formatCount(count) : `${formatCount(count)} / ${formatCount(of)}`;
}

/**
 * The *Steps* rows from the run and the candidate runs read (pure): each step of the run's pipeline,
 * in order, with its newest run at or before this one — of the same campaign when the run has a
 * campaign id — told apart by core's `stepOfRun`. A step that records no row (`kind: null`) reads
 * `recorded: false`; one filed under another step (the contour sources' archive fetch, `filedUnder`)
 * can't be told apart from other archives, so it reads recorded with no run (Ma62).
 */
export function stepRowsOf(
  run: Run,
  candidates: readonly Run[],
  now: number = Date.now(),
  /** Steps whose search stopped at its bound with nothing found (`searchedAll: false`). */
  cutShort: ReadonlySet<string> = new Set(),
): EnrichmentStepsView {
  const own = stepOfRun(run);
  if (own === null) return { pipeline: null, rows: [] };
  const rows = stepsOfPipeline(own.pipeline).map((step): EnrichmentStepRowView => {
    const base = { step: step.step, does: step.does };
    const none = {
      runId: null,
      status: null,
      startedAt: null,
      inOut: null,
      failed: null,
      liveness: null,
      livenessInputs: null,
      marked: false,
      searchedAll: true,
    };
    if (step.kind === null) return { ...base, ...none, recorded: false };
    let found: Run | null = null;
    for (const r of candidates) {
      if (r.startedAt > run.startedAt) continue;
      if (run.campaignId !== undefined && r.campaignId !== run.campaignId) continue;
      if (stepOfRun(r)?.step !== step.step) continue;
      if (found === null || r.startedAt > found.startedAt) found = r;
    }
    if (found === null) {
      return { ...base, ...none, recorded: true, searchedAll: !cutShort.has(step.step) };
    }
    return {
      ...base,
      runId: found._id,
      status: found.status,
      startedAt: found.startedAt,
      inOut: inOutOf(step, found),
      failed: found.failuresTotal,
      recorded: true,
      liveness: livenessOfRun(found, now),
      livenessInputs: livenessInputsOf(found, []),
      marked: found.markedFailed !== undefined,
      searchedAll: true,
    };
  });
  return { pipeline: own.pipeline, rows };
}

/**
 * **A run's *Steps* table**: the run, then the runs its pipeline's steps could be — with a campaign
 * id, one `by_campaign` range at or before it ({@link STEP_CAMPAIGN_READ}); without, one
 * `by_kind_started` search per step at or before it, stopping at the step's newest run and reading
 * at most {@link STEP_SCAN} rows (depth's seven searched steps at most 175 rows, most a handful). A search
 * that stops at its bound with nothing found says so (`searchedAll: false`).
 * **No clock**: it computes nothing from the time, so it reruns only when a row it read changes (a
 * finished run never does; the run itself, while open, moves at each flush — the open run's own page
 * is the one reader that should follow it).
 */
export const steps = query({
  args: { runId: v.id('importRuns') },
  handler: async (ctx, args): Promise<EnrichmentStepsView> => {
    await requireCapability(ctx, 'machinery.read');
    const run = await ctx.db.get(args.runId);
    if (run === null) return { pipeline: null, rows: [] };
    const own = stepOfRun(run);
    if (own === null) return { pipeline: null, rows: [] };
    const candidates: Run[] = [];
    const cutShort = new Set<string>();
    const campaignId = run.campaignId;
    if (campaignId !== undefined) {
      candidates.push(
        ...(await ctx.db
          .query('importRuns')
          .withIndex('by_campaign', (q) =>
            q.eq('campaignId', campaignId).lte('startedAt', run.startedAt),
          )
          .order('desc')
          .take(STEP_CAMPAIGN_READ)),
      );
    } else {
      // One search per step, newest first at or before the run, stopping at the step's first run.
      for (const step of stepsOfPipeline(own.pipeline)) {
        if (step.kind === null || step.filedUnder !== undefined) continue;
        const kind = step.kind as Run['kind'];
        let read = 0;
        let hit = false;
        const rows = ctx.db
          .query('importRuns')
          .withIndex('by_kind_started', (q) => q.eq('kind', kind).lte('startedAt', run.startedAt))
          .order('desc');
        for await (const r of rows) {
          read++;
          if (stepOfRun(r)?.step === step.step) {
            candidates.push(r);
            hit = true;
            break;
          }
          if (read >= STEP_SCAN) break;
        }
        if (!hit && read >= STEP_SCAN) cutShort.add(step.step);
      }
    }
    if (!candidates.some((r) => r._id === run._id)) candidates.push(run);
    return stepRowsOf(run, candidates, Date.now(), cutShort);
  },
});
