/**
 * **Machinery › Corpus's and Enrichment's run reads** (D341, B01-8a; D351, B01-8d-2): the sidebar's
 * tails, each page's run list, the campaign page, one run (and the page it lists on), and a run's
 * log lines. A run lists on one page (`importRuns.listingOfRun`, core's `RUN_LISTING`).
 *
 * Each gated `machinery.read` (admin; a moderator's read throws, and the rail never draws the mode
 * for them), each taking the caller's `now` through `callerNow` (minute-rounded, clamped), as
 * `machineryHealth.summary` does: a run falling late is a change in the clock, not in any row. Every
 * verdict is core's `runLiveness` / `campaignLiveness`, so the page, the Overview's card and Inbox
 * Zero's line can't disagree. Every read is one `.paginate()` or a bounded `.take()`; `listedIn` and
 * `parentRunId` are optional, so their indexes are read with `eq` on a defined value only.
 *
 * **Every campaign is a stored row.** A campaign from before B01-8a has a reconstructed
 * `corpus_campaign` row (`campaign.reconstructed`, written by `importRunJobs`' backfill), drawn as
 * history: its liveness is always finished, its missing facts (flags, plan, exit status) absent, and
 * `recorded: false` on its views. Until that backfill has run, an old pass has neither a campaign
 * row nor `listedIn`, so it simply isn't listed — `listPage` says `indexed: false` — and no read
 * ever assembles a campaign from its runs. The switch is {@link isReconstructed}.
 *
 * **What each read touches** (a live campaign re-runs these on every flush and beat):
 * `lanes` — one `by_listed_started` row per page (three), for a campaign one `by_parent` range of at
 * most {@link CAMPAIGN_PASS_LIMIT}, and for the summer aerial's newest build one `by_campaign` range of
 * at most {@link CAMPAIGN_RUNS_LIMIT} ({@link aerialTail}). `listPage` — one `.paginate()` of at most {@link LIST_PAGE_SIZE},
 * one bounded range per campaign row on it, and for `indexed` one `by_listed_started` range of
 * {@link INDEXED_PROBE} rows and one row per kind of the page. `laneOf` — one point read. `campaign` — the row, one `by_parent` range, one
 * `by_campaign` range of {@link CAMPAIGN_RUNS_LIMIT}, the newest event of the running pass, and
 * at most two profiles. `run` — the row, its parent, its passes if it is a campaign, two
 * profiles. `events` — one `.paginate()` of at most {@link EVENTS_PAGE_SIZE}.
 */

import {
  type AerialRunFacts,
  aerialBuildState,
  aerialFailedAs,
  aerialStageOf,
  CORPUS_HAND_PASSES,
  CORPUS_RUN_PLAN,
  callerNow,
  campaignLiveness,
  chipOfKind,
  type EnrichmentPipeline,
  isAerialCampaignId,
  isAerialRefused,
  LEGACY_RETIRE_LABEL_PREFIX,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  offersCampaignMark,
  passOfRun,
  RUN_LISTING,
  type RunChip,
  type RunListing,
  type RunLiveness,
  type RunLivenessInput,
  runLiveness,
  stepOfRun,
} from '@skating/core';
import { type PaginationResult, paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { isDryRunRow, listingOfRun } from './importRuns';
import { requireCapability } from './lib/auth';
import { EVENTS_PAGE_SIZE } from './lib/runEventPage';
import { type ImageryLaneTail, imageryLaneTail } from './machineryImagery';
import { type WeatherLaneTail, weatherLaneTailOf } from './machineryWeather';

type RunState = Doc<'importRuns'>['status'];
/** Core's union, verbatim. */
export type LivenessView = RunLiveness;
export type PersonView = { id: Id<'profiles'>; name: string; avatarUrl: string | null };
export type ScopeView = { pass: string; states: string[] | null; complete: boolean } | null;

/** A row of the run list: a campaign, or a pass listed on its own. */
export type RunRowView = {
  id: Id<'importRuns'>;
  kind: 'campaign' | 'pass';
  /** The campaign id, or the pass's name. */
  title: string;
  campaignId: string | null;
  status: RunState;
  liveness: LivenessView;
  dryRun: boolean;
  /**
   * A by-hand pass that ran, wrote and was not marked: the list's *applied* (a script pass's is
   * *succeeded*). Always sent; optional so an older fixture still reads.
   */
  applied?: boolean;
  marked: boolean;
  scope: ScopeView;
  startedAt: number;
  finishedAt: number | null;
  /**
   * What core's rule reads to say this row's liveness — the row's own input and (a campaign) its
   * passes' — so a page re-reads it on its own clock by the same rule, and the list and the run page
   * never disagree. `null` for a row that can't come alive again (ended, marked, or rebuilt), whose
   * `liveness` is final. Always sent; optional so an older fixture still reads.
   */
  livenessInputs?: LivenessInputs | null;
  /**
   * An Enrichment row's step (core's `stepOfRun`: `EnrichmentStep.step`), its pipeline (the topic
   * chip) and a leftover kind's chip (`archive`, `derived`); `null` where none applies (every Corpus
   * row). Optional so an older fixture still reads.
   */
  step?: string | null;
  pipeline?: EnrichmentPipeline | null;
  chip?: RunChip | null;
  /**
   * The summer aerial build a stage row belongs to — its campaign id (B05-3, {@link buildOf}) — so a
   * page shown the row opens the whole build; `null` for every other row. Optional so an older
   * fixture still reads.
   */
  build?: string | null;
  /** The sub-line's facts; the words are the web's. */
  line:
    | {
        kind: 'campaign';
        passesDone: number;
        passesPlanned: number | null;
        current: string | null;
        stoppedAt: string | null;
        bodiesLoaded: number | null;
        recorded: boolean;
      }
    | { kind: 'pass'; headline: { name: string; value: number } | null };
};

/** A row's input to core's rule, and its passes' (a campaign's; none for a pass). */
export type LivenessInputs = { self: RunLivenessInput; passes: RunLivenessInput[] };

/**
 * The sidebar's tail for one lane. A live tail carries the inputs its verdict was read from, as a
 * list row does, so the sidebar re-reads them on the list's clock and never says *running* beside a
 * list row already *late*. `refused` and `checksFailed` are the summer aerial's only (B05, D370): its
 * build refused, or its verify's checks failed, by core's `aerialBuildState` as its page reads it
 * ({@link aerialTail}, core's `aerialFailedAs`); every other lane's failed run reads `failed`.
 */
export type LaneTail = {
  state: LivenessView['state'] | 'failed' | 'refused' | 'checksFailed' | 'ok' | 'never';
  at: number | null;
  kind?: RunRowView['kind'];
  livenessInputs?: LivenessInputs;
};

/** A row of the campaign page's *Passes* table: a planned pass merged with its run. */
export type PassRowView = {
  /** `corpusRunPlan`'s name. */
  pass: string;
  /** The board's *What it does*. */
  does: string;
  by: 'script' | 'hand';
  state:
    | 'done'
    | 'running'
    | 'late'
    | 'stalled'
    | 'waiting'
    | 'failed'
    | 'skipped'
    | 'notRun'
    | 'required'
    | 'dryRun';
  skipped: string | null;
  run: {
    id: Id<'importRuns'>;
    startedAt: number;
    finishedAt: number | null;
    inUp: { in: number; up: number } | null;
    failed: number;
  } | null;
};

/** A run marked failed in the console, and the loader's own close if one came after. */
export type MarkedView = {
  by: PersonView;
  at: number;
  reason: string;
  loaderFinish: Doc<'importRuns'>['loaderFinish'] | null;
};

/** A stalled run held by *Wait 30 minutes*. */
export type WaitingView = { by: PersonView; at: number; until: number };

/**
 * *Mark the campaign failed too*, while {@link campaignMarkOffered} holds: the campaign to mark, and
 * its newest pass, the one already marked, which the write names (`markRunFailed`'s `afterPass`).
 */
export type CampaignTooView = {
  campaign: { id: Id<'importRuns'>; title: string };
  afterPass: { id: Id<'importRuns'>; pass: string };
};

export type CampaignView = {
  row: RunRowView;
  /** false: assembled from its runs (no campaign row was kept). */
  recorded: boolean;
  flags: string[] | null;
  passes: PassRowView[];
  liveness: LivenessView;
  current: {
    runId: Id<'importRuns'>;
    pass: string;
    counts: { name: string; value: number }[];
    progressAt: number | null;
    batches: { applied: number; total: number | null } | null;
    failures: { stored: number; total: number; keys: string[] };
  } | null;
  /** The merge's. */
  path: Doc<'importRuns'>['stages'];
  marked: MarkedView | null;
  waiting: WaitingView | null;
  /** The offer to mark the campaign after its pass; `null` when it doesn't hold. Optional so an older fixture still reads. */
  campaignToo?: CampaignTooView | null;
  /** The newest line's `loggedAt − at`, when over a minute. */
  clockSkewMs: number | null;
  /** The deployment the campaign's row was written to, as its writer named it. */
  deployment?: string;
  isProd?: boolean;
};

export type RunView = {
  doc: Doc<'importRuns'>;
  /** The run wrote nothing (its notes end with `importRuns`' `DRY_RUN_NOTE`). */
  dryRun?: boolean;
  liveness: LivenessView;
  /** As a list row's. */
  livenessInputs?: LivenessInputs | null;
  /**
   * The campaign the run is a pass of, with its recorded flags (`null` for a reconstructed one, or
   * a parent that isn't a campaign row) so *Run it again* builds the pass's command as the campaign
   * ran it (B01-8d-1). The parent row is read anyway; the flags cost nothing more.
   */
  parent: { id: Id<'importRuns'>; title: string; flags: string[] | null } | null;
  marked: MarkedView | null;
  waiting: WaitingView | null;
  /** As the campaign page's: offered on the pass's own page when it is the one that holds it. */
  campaignToo?: CampaignTooView | null;
  /**
   * The page the run belongs to (`importRuns.listingOfRun`: a campaign's pass, its campaign's), so a
   * page shown a run listed elsewhere can send it there. Optional so an older fixture still reads.
   */
  listedIn?: RunListing | null;
  /** An Enrichment run's step and pipeline, as a list row's; `null` for a Corpus run. */
  step?: string | null;
  pipeline?: EnrichmentPipeline | null;
  /** As a list row's: the aerial build a stage row belongs to, else `null`. */
  build?: string | null;
};

export type RunEventView = {
  seq: number;
  loggedAt: number;
  kind: string;
  text: string;
  dropped: number | null;
};

// ── Bounds ─────────────────────────────────────────────────────────────────────────────────────

const MINUTE = 60_000;
/**
 * How far the caller's clock may sit from the server's: Machinery's read clock (ten minutes, the
 * floor the pages send, core's `machineryReadClock`) and a minute's skew (B01-8c-2, the free plan).
 */
export const CLOCK_SLACK_MS = MACHINERY_READ_SLACK_MS;
/** The run list's page. */
export const LIST_PAGE_SIZE = 25;
/** A log page. */
export { EVENTS_PAGE_SIZE };
/** A campaign's passes under it (`by_parent`): the script runs seven, so this is a loop gone wrong. */
export const CAMPAIGN_PASS_LIMIT = 20;
/** The rows carrying a campaign's id (`by_campaign`): its passes, the by-hand ones, retries. */
export const CAMPAIGN_RUNS_LIMIT = 50;
/** The newest unlisted rows `listPage` looks through to say whether the backfill has run. */
export const INDEXED_PROBE = 25;
/** The failure keys the campaign page names. */
export const FAILURE_KEYS = 5;
/** A writer's clock this far from the server's is named on the page. */
const CLOCK_SKEW_SHOWN_MS = MINUTE;

const HAND_PASSES: ReadonlySet<string> = new Set(CORPUS_HAND_PASSES);

// ── Facts of a row ─────────────────────────────────────────────────────────────────────────────

type Run = Doc<'importRuns'>;

/**
 * **The fork's switch**: a campaign row the backfill wrote for a campaign from before B01-8a
 * (`importRuns.campaign.reconstructed`). Only a stored `true` counts.
 */
export function isReconstructed(run: Pick<Run, 'campaign'>): boolean {
  return run.campaign?.reconstructed === true;
}

export const isCampaignRow = (run: Pick<Run, 'kind'>) => run.kind === 'corpus_campaign';

/**
 * The flags `run-corpus.sh` was given, as recorded on a campaign row; `null` for a reconstructed
 * campaign (never recorded), a row with none, or a row that isn't a campaign's.
 */
export function recordedFlagsOf(row: Pick<Run, 'kind' | 'campaign'>): string[] | null {
  if (!isCampaignRow(row) || isReconstructed(row) || row.campaign === undefined) return null;
  return row.campaign.flags;
}

/** A dry run's row (its notes end with `importRuns`' `DRY_RUN_NOTE`). */
export const isDryRun = isDryRunRow;

/** What core's rule reads of a row. */
export function livenessInput(run: Run): RunLivenessInput {
  return {
    kind: run.kind,
    status: run.status,
    ...(run.progressAt === undefined ? {} : { progressAt: run.progressAt }),
    ...(run.markedFailed === undefined ? {} : { markedFailed: run.markedFailed }),
    ...(run.stallWait === undefined ? {} : { stallWaitUntil: run.stallWait.until }),
  };
}

/** The rule's input as the web is sent it: a mark is only its presence. */
function wireInput(run: Run): RunLivenessInput {
  const { markedFailed, ...rest } = livenessInput(run);
  return markedFailed === undefined ? rest : { ...rest, markedFailed: true };
}

/**
 * The inputs that re-read to `liveness` ({@link livenessOfRun}, {@link livenessOfCampaign}), or
 * `null` for a row whose verdict is final: not running, marked, or a rebuilt campaign.
 */
export function livenessInputsOf(run: Run, passes: readonly Run[]): LivenessInputs | null {
  if (run.status !== 'running' || run.markedFailed !== undefined || isReconstructed(run)) {
    return null;
  }
  return {
    self: wireInput(run),
    passes: isCampaignRow(run) ? passes.map(wireInput) : [],
  };
}

/** One pass's liveness (a campaign row's is {@link livenessOfCampaign}). */
export function livenessOfRun(run: Run, now: number): RunLiveness {
  return runLiveness(livenessInput(run), now);
}

/** A campaign's (its running pass's, or its own between passes); a reconstructed one is history. */
export function livenessOfCampaign(row: Run, passes: readonly Run[], now: number): RunLiveness {
  if (isReconstructed(row)) return { state: 'finished' };
  return campaignLiveness(livenessInput(row), passes.map(livenessInput), now);
}

/** A campaign's newest pass under it, by start: one indexed read. */
export async function newestPassUnder(
  ctx: QueryCtx,
  campaignRunId: Id<'importRuns'>,
): Promise<Run | null> {
  return await ctx.db
    .query('importRuns')
    .withIndex('by_parent', (q) => q.eq('parentRunId', campaignRunId))
    .order('desc')
    .first();
}

/**
 * Whether `row`, a recorded campaign, offers *Mark the campaign failed too* after `newest`, its
 * newest pass: core's {@link offersCampaignMark}, read the same way by the pages and by the write.
 */
export function campaignMarkOffered(row: Run, newest: Run | null): boolean {
  if (!isCampaignRow(row) || isReconstructed(row)) return false;
  if (newest !== null && newest.parentRunId !== row._id) return false;
  return offersCampaignMark(
    {
      status: row.status,
      ...(row.markedFailed !== undefined && { markedFailed: row.markedFailed }),
      ...(row.progressAt !== undefined && { progressAt: row.progressAt }),
    },
    newest === null
      ? null
      : {
          markedAt: newest.markedFailed?.at ?? null,
          ...(newest.progressAt !== undefined && { progressAt: newest.progressAt }),
          loaderFinished: newest.loaderFinish !== undefined,
        },
  );
}

/** The offer's view, or `null` when it doesn't hold. */
function campaignTooOf(row: Run, newest: Run | null): CampaignTooView | null {
  if (newest === null || !campaignMarkOffered(row, newest)) return null;
  return {
    campaign: { id: row._id, title: titleOf(row) },
    afterPass: { id: newest._id, pass: titleOf(newest) },
  };
}

const countOf = (run: Run, name: string) => run.counts.find((c) => c.name === name)?.value;

/** A campaign's passes under it, oldest first. */
async function passesUnder(ctx: QueryCtx, row: Run): Promise<Run[]> {
  return await ctx.db
    .query('importRuns')
    .withIndex('by_parent', (q) => q.eq('parentRunId', row._id))
    .take(CAMPAIGN_PASS_LIMIT);
}

/**
 * The rows carrying a campaign row's id that are its own, oldest first: from its start up to the
 * next campaign row under that id (none when the row has no id). A campaign id can be run again, and
 * its earlier or later campaigns' by-hand passes are theirs, not this one's: a retire an earlier
 * campaign ran never reads as this one's.
 */
async function runsOfCampaign(ctx: QueryCtx, row: Run): Promise<Run[]> {
  const { campaignId } = row;
  if (campaignId === undefined) return [];
  const rows = await ctx.db
    .query('importRuns')
    .withIndex('by_campaign', (q) => q.eq('campaignId', campaignId).gte('startedAt', row.startedAt))
    .take(CAMPAIGN_RUNS_LIMIT);
  const next = rows.find((r) => r._id !== row._id && isCampaignRow(r));
  return next === undefined ? rows : rows.filter((r) => r.startedAt < next.startedAt);
}

/**
 * A campaign row's passes for its list row and its liveness: the rows under it; for a
 * reconstructed campaign (whose old passes may carry no parent), the script passes sharing its id.
 */
async function campaignPassesForRow(ctx: QueryCtx, row: Run): Promise<Run[]> {
  if (!isReconstructed(row)) return await passesUnder(ctx, row);
  const all = await ctx.db
    .query('importRuns')
    .withIndex('by_campaign', (q) => q.eq('campaignId', row.campaignId ?? ''))
    .take(CAMPAIGN_PASS_LIMIT);
  return all.filter((r) => isScriptPassOf(r, row));
}

/**
 * A run that is one of a campaign's script passes: under it, or — for a reconstructed campaign only,
 * whose old passes may carry no parent — sharing its id. A recorded campaign's passes are exactly the
 * rows under it, as its list row reads them ({@link campaignPassesForRow}), so the list and the page
 * judge it by the same passes: a by-hand re-run of a script pass, or a pass from an earlier campaign
 * under the same id, is never taken for its own.
 */
function isScriptPassOf(run: Run, row: Run): boolean {
  if (run._id === row._id || isCampaignRow(run)) return false;
  if (run.parentRunId !== undefined) return run.parentRunId === row._id;
  if (!isReconstructed(row)) return false;
  if (run.campaignId === undefined || run.campaignId !== row.campaignId) return false;
  const pass = passOfRun(run);
  return pass !== null && !HAND_PASSES.has(pass);
}

/** A row's title: the campaign id, the pass's name, or (a load by hand, an unknown kind) its label. */
export function titleOf(run: Run): string {
  if (isCampaignRow(run)) return run.campaignId ?? run.label;
  const known = run.campaignPass !== undefined && passOfRun(run) === run.campaignPass;
  // `run-canonical.sh`'s single-state loads are `canonical_water` with no pass: their label says
  // which state ("VT canonical water"), where *load* would not.
  if (
    !known &&
    run.kind === 'canonical_water' &&
    !run.label.startsWith(LEGACY_RETIRE_LABEL_PREFIX)
  ) {
    return run.label;
  }
  return passOfRun(run) ?? run.label;
}

/** The headline count of a pass's sub-line, by kind, the first one present. */
const HEADLINE: Readonly<Record<string, readonly string[]>> = {
  region_masks: ['maskFeatures', 'states'],
  corpus_merge: ['emitted', 'kept', 'groups'],
  canonical_water: ['retired', 'inserted', 'imported', 'bodiesRead'],
  sub_area_seed: ['created', 'baysRead'],
  landmark_match: ['bodiesWithLandmarks', 'corpusMatched'],
  landmark_seed: ['landmarksRead', 'namesRead', 'bodies'],
  floor_prune: ['demoted', 'scanned'],
  standing_seed: ['demoted', 'scanned'],
  absorbed_retire: ['retired', 'scanned'],
  prominence_backfill: ['rescored', 'scanned'],
  dedup_resolve: ['deleted', 'considered'],
  seed_destinations: ['applied', 'matched'],
};

/**
 * A row's headline count: a Corpus kind's first present from {@link HEADLINE}; an Enrichment run's
 * step's first stat (core's `ENRICHMENT_STEPS[].stats`), when the run counted it.
 */
export function headlineOf(run: Run): { name: string; value: number } | null {
  const names = HEADLINE[run.kind] ?? (stepOfRun(run)?.stats ?? []).map((s) => s.count);
  for (const name of names) {
    const value = countOf(run, name);
    if (value !== undefined) return { name, value };
  }
  return null;
}

/** An Enrichment run's step facts for its row and page; all `null` for a run no step records. */
export function stepFactsOf(run: Pick<Run, 'kind' | 'label'>): {
  step: string | null;
  pipeline: EnrichmentPipeline | null;
  chip: RunChip | null;
} {
  const step = stepOfRun(run);
  return {
    step: step?.step ?? null,
    pipeline: step?.pipeline ?? null,
    chip: chipOfKind(run.kind),
  };
}

/**
 * **The summer aerial build a row belongs to** (B05-3, D365): the campaign id of a stage row (core's
 * `aerialStageOf`) whose id is a campaign's (`naip-…`), else `null`. What a page opens the build page
 * from, and the id `machineryAerial.build` takes.
 */
export function buildOf(run: Pick<Run, 'kind' | 'label' | 'campaignId'>): string | null {
  if (aerialStageOf(run) === null || run.campaignId === undefined) return null;
  return isAerialCampaignId(run.campaignId) ? run.campaignId : null;
}

/**
 * **What core's build rule reads of a stage row** (`aerialBuildState`), `null` for a row that isn't a
 * stage's — the one reading the build page (`machineryAerial`), the sidebar's tail and Health's
 * verdict (`aerialTail`) all take, so they can't read a row two ways. Its notes included: verify's
 * report note is what tells a checks verdict from a crash (core's `aerialChecksVerdict`), and until
 * 2026-11-30 only the page's view added them, so the lane and Health read *failed* where the page
 * said *Checks failed*.
 */
export function aerialFactsOf(run: Run): (AerialRunFacts & { doc: Run }) | null {
  const stage = aerialStageOf(run);
  if (stage === null) return null;
  return {
    doc: run,
    stage,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? null,
    progressAt: run.progressAt ?? null,
    marked: run.markedFailed !== undefined,
    refused: isAerialRefused(run.notes),
    stallWaitUntil: run.stallWait === undefined ? null : run.stallWait.until,
    counts: run.counts,
    notes: run.notes ?? null,
  };
}

/**
 * A stage row's title where it is named outside its build (Health, the callouts): the stage and the
 * build (`select naip-20261201`), as tiles', assemble's and verify's own labels read — select's label
 * names neither. A row with no build keeps its label.
 */
export function aerialTitleOf(run: Pick<Run, 'kind' | 'label' | 'campaignId'>): string {
  const stage = aerialStageOf(run);
  const build = buildOf(run);
  return stage === null || build === null ? run.label : `${stage} ${build}`;
}

/** The rows carrying a campaign id, newest first, at most {@link CAMPAIGN_RUNS_LIMIT}. */
export async function rowsOfAerialBuild(ctx: QueryCtx, campaignId: string): Promise<Run[]> {
  return await ctx.db
    .query('importRuns')
    .withIndex('by_campaign', (q) => q.eq('campaignId', campaignId))
    .order('desc')
    .take(CAMPAIGN_RUNS_LIMIT);
}

/**
 * **The summer aerial entry's tail** (B05-3, D365/D366): the newest listed stage row's build, judged
 * whole by core's `aerialBuildState` — the row the build page leads with: its open row (the worst by
 * the stall rule, an older attempt a killed laptop left open included unless a later run of its stage
 * outlived it and succeeded: then it is abandoned, D370, and leads nothing), else the row its phase is
 * about (the failed stage's, or the last that finished). So the sidebar, Health, the rail badge and
 * the build page give one answer: a re-run going well never hides an earlier attempt left open and
 * still holding the build, an attempt a finished re-run let go never holds it, and a build that
 * failed reads failed though a later stage was run by hand. `failedAs` is what the build's phase says
 * beyond *failed* (core's `aerialFailedAs`): `refused` (its stage's refused note, unmarked) or
 * `checksFailed` (verify closed with its report, some check counting problems; a verify that crashed
 * is plain failed) — the lane and Health say so, as the page's badge does. One
 * `by_listed_started` row and one `by_campaign` range of at most {@link CAMPAIGN_RUNS_LIMIT} (the
 * abandoned check reads nothing more); a row with no build (no campaign id) is read alone, as any
 * listed row is.
 */
export async function aerialTail(
  ctx: QueryCtx,
  now: number,
): Promise<{
  run: Run;
  passes: Run[];
  liveness: RunLiveness;
  failedAs: 'refused' | 'checksFailed' | null;
} | null> {
  const newest = await ctx.db
    .query('importRuns')
    .withIndex('by_listed_started', (q) => q.eq('listedIn', 'aerial'))
    .order('desc')
    .first();
  if (newest === null) return null;
  const build = buildOf(newest);
  const facts =
    build === null
      ? []
      : (await rowsOfAerialBuild(ctx, build)).flatMap((r) => {
          const f = aerialFactsOf(r);
          return f === null ? [] : [f];
        });
  const state = aerialBuildState(facts, now);
  const run = (state.current ?? state.shown)?.doc ?? newest;
  return {
    run,
    passes: [],
    liveness: livenessOfRun(run, now),
    failedAs: aerialFailedAs(state.phase),
  };
}

/**
 * The summer aerial lane's tail: as any lane's ({@link laneTailOf}), and `refused` or `checksFailed`
 * where its build ended so (so the sidebar never says *failed* beside a page that says *Refused* or
 * *Checks failed*).
 */
export function aerialLaneTailOf(tail: {
  run: Run;
  liveness: RunLiveness;
  failedAs: 'refused' | 'checksFailed' | null;
}): LaneTail {
  const lane = laneTailOf(tail.run, tail.liveness);
  return tail.failedAs !== null && lane.state === 'failed'
    ? { ...lane, state: tail.failedAs }
    : lane;
}

/** Bodies a load wrote: inserted plus updated, `null` when it counted neither. */
function bodiesLoadedOf(load: Run | undefined): number | null {
  if (load === undefined) return null;
  const inserted = countOf(load, 'inserted');
  const updated = countOf(load, 'updated');
  if (inserted === undefined && updated === undefined) return null;
  return (inserted ?? 0) + (updated ?? 0);
}

export function scopeOf(run: Run): ScopeView {
  if (run.scope === undefined) return null;
  return { pass: run.scope.pass, states: run.scope.states ?? null, complete: run.scope.complete };
}

const isLive = (l: RunLiveness) => l.state !== 'finished';

/** The newest of the runs that are live, by start. */
function newestLive(passes: readonly Run[], now: number): Run | null {
  let found: Run | null = null;
  for (const p of passes) {
    if (isLive(livenessOfRun(p, now)) && (found === null || p.startedAt >= found.startedAt))
      found = p;
  }
  return found;
}

/** A by-hand pass that ran to its end, wrote, and was not marked failed. */
export function isAppliedHandPass(run: Run): boolean {
  if (isCampaignRow(run) || run.status !== 'succeeded' || run.markedFailed !== undefined) {
    return false;
  }
  if (isDryRun(run)) return false;
  return HAND_PASSES.has(passOfRun(run) ?? run.campaignPass ?? '');
}

/** A run list row. `passes` are a campaign row's (ignored for a pass). */
export function rowView(run: Run, passes: readonly Run[], now: number): RunRowView {
  const campaignRow = isCampaignRow(run);
  const base = {
    id: run._id,
    title: titleOf(run),
    campaignId: run.campaignId ?? null,
    status: run.status,
    dryRun: isDryRun(run),
    applied: isAppliedHandPass(run),
    marked: run.markedFailed !== undefined,
    scope: scopeOf(run),
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? null,
  };
  if (!campaignRow) {
    return {
      ...base,
      kind: 'pass',
      liveness: livenessOfRun(run, now),
      livenessInputs: livenessInputsOf(run, []),
      ...stepFactsOf(run),
      build: buildOf(run),
      line: { kind: 'pass', headline: headlineOf(run) },
    };
  }
  const reconstructed = isReconstructed(run);
  const plan = run.campaign?.plan;
  const current = reconstructed ? null : newestLive(passes, now);
  const load = [...passes].reverse().find((p) => passOfRun(p) === 'load');
  return {
    ...base,
    kind: 'campaign',
    step: null,
    pipeline: null,
    chip: null,
    build: null,
    liveness: livenessOfCampaign(run, passes, now),
    livenessInputs: livenessInputsOf(run, passes),
    line: {
      kind: 'campaign',
      passesDone: passes.filter((p) => p.status === 'succeeded' && p.markedFailed === undefined)
        .length,
      passesPlanned: reconstructed || plan === undefined || plan.length === 0 ? null : plan.length,
      current: current === null ? null : (passOfRun(current) ?? current.campaignPass ?? null),
      stoppedAt: run.status === 'failed' ? (run.campaign?.lastPass ?? null) : null,
      bodiesLoaded: bodiesLoadedOf(load),
      recorded: !reconstructed,
    },
  };
}

// ── People ─────────────────────────────────────────────────────────────────────────────────────

async function personOf(ctx: QueryCtx, id: Id<'profiles'>): Promise<PersonView> {
  const p = await ctx.db.get(id);
  const gone = p === null || p.status === 'deleted' || p.deletionRequestedAt !== undefined;
  return {
    id,
    name: p?.displayName ?? '',
    avatarUrl: gone ? null : (p.profileImageUrl ?? null),
  };
}

export async function markedOf(ctx: QueryCtx, run: Run): Promise<MarkedView | null> {
  if (run.markedFailed === undefined) return null;
  return {
    by: await personOf(ctx, run.markedFailed.byUserId),
    at: run.markedFailed.at,
    reason: run.markedFailed.reason,
    loaderFinish: run.loaderFinish ?? null,
  };
}

/** A wait still holding (`now < until`); an expired one is no longer the page's to show. */
export async function waitingOf(ctx: QueryCtx, run: Run, now: number): Promise<WaitingView | null> {
  if (run.stallWait === undefined || now >= run.stallWait.until) return null;
  return {
    by: await personOf(ctx, run.stallWait.byUserId),
    at: run.stallWait.at,
    until: run.stallWait.until,
  };
}

// ── The lane's tail (shared with the Overview's card) ──────────────────────────────────────────

/** The newest listed corpus run and its verdict, or `null` when nothing is listed. */
export async function corpusTail(
  ctx: QueryCtx,
  now: number,
): Promise<{ run: Run; passes: Run[]; liveness: RunLiveness } | null> {
  return await listedTail(ctx, 'corpus', now);
}

/**
 * The newest run listed on `listing`'s page and its verdict (a campaign's from its passes), or
 * `null` when nothing is listed there: one `by_listed_started` row, and a campaign's passes.
 */
export async function listedTail(
  ctx: QueryCtx,
  listing: RunListing,
  now: number,
): Promise<{ run: Run; passes: Run[]; liveness: RunLiveness } | null> {
  const run = await ctx.db
    .query('importRuns')
    .withIndex('by_listed_started', (q) => q.eq('listedIn', listing))
    .order('desc')
    .first();
  if (run === null) return null;
  const passes = isCampaignRow(run) ? await campaignPassesForRow(ctx, run) : [];
  const liveness = isCampaignRow(run)
    ? livenessOfCampaign(run, passes, now)
    : livenessOfRun(run, now);
  return { run, passes, liveness };
}

/**
 * A tail from a run and its verdict: a finished run is failed (a mark included) or ok; a live one
 * carries its inputs ({@link LaneTail}). Never `refused` or `checksFailed`: only the summer aerial's
 * tail says those ({@link aerialLaneTailOf}), from its build's phase.
 */
export function laneTailOf(run: Run, liveness: RunLiveness, passes: readonly Run[] = []): LaneTail {
  if (liveness.state === 'finished') {
    const failed = run.status === 'failed' || run.markedFailed !== undefined;
    return { state: failed ? 'failed' : 'ok', at: run.finishedAt ?? run.startedAt };
  }
  const inputs = livenessInputsOf(run, passes);
  return {
    state: liveness.state,
    at: run.progressAt ?? run.startedAt,
    ...(inputs !== null && {
      kind: isCampaignRow(run) ? ('campaign' as const) : ('pass' as const),
      livenessInputs: inputs,
    }),
  };
}

// ── The reads ──────────────────────────────────────────────────────────────────────────────────

/**
 * The sidebar's tail: one entry per built page — `corpus` (B01-8a), `enrichment` (B01-8d-2: the
 * newest listed enrichment run's, as `corpus`), `aerial` (B05-3: the newest summer aerial build's
 * lead row, judged whole as its page judges it — {@link aerialTail}), `imagery` (B01-8b-2: not started, paused, ended,
 * or running with its three crons; `ImageryLaneTail`) and `weather` (B01-8c-2: the season gate and
 * its seven crons with their open runs, the web reading a quiet lane as the season shut;
 * `WeatherLaneTail`). The imagery and weather tails also carry `health`, the worst of their crons by
 * core's one state rule (B01-8e-1, D356), read the same way as Health's `summary`.
 */
export const lanes = query({
  args: { now: v.optional(v.number()) },
  handler: async (
    ctx,
    args,
  ): Promise<{
    corpus: LaneTail;
    enrichment: LaneTail;
    aerial: LaneTail;
    imagery: ImageryLaneTail;
    weather: WeatherLaneTail;
  }> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), CLOCK_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    const tail = await corpusTail(ctx, now);
    const enrichment = await listedTail(ctx, 'enrichment', now);
    const aerial = await aerialTail(ctx, now);
    return {
      corpus:
        tail === null
          ? { state: 'never', at: null }
          : laneTailOf(tail.run, tail.liveness, tail.passes),
      enrichment:
        enrichment === null
          ? { state: 'never', at: null }
          : laneTailOf(enrichment.run, enrichment.liveness, enrichment.passes),
      aerial: aerial === null ? { state: 'never', at: null } : aerialLaneTailOf(aerial),
      imagery: await imageryLaneTail(ctx, now),
      weather: await weatherLaneTailOf(ctx, now),
    };
  },
});

/**
 * **The corpus lane's tail alone** — the Inbox's *Not in the inbox* line at zero (B01-8c-2). `lanes`
 * also walks the imagery and weather crons (and reruns on every weather chain's batch), which that
 * line throws away; this reads the corpus tail only, at the caller's minute (the Inbox draws the
 * server's state as sent).
 */
export const corpusLane = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<LaneTail> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), MINUTE);
    const tail = await corpusTail(ctx, now);
    return tail === null
      ? { state: 'never', at: null }
      : laneTailOf(tail.run, tail.liveness, tail.passes);
  },
});

/** Each page's kinds, from core's table: what that page's `indexed` probe reads. */
const kindsListedOn = (listing: RunListing) =>
  Object.keys(RUN_LISTING).filter((k) => RUN_LISTING[k] === listing) as Run['kind'][];
const KINDS_OF: Readonly<Record<RunListing, readonly Run['kind'][]>> = {
  corpus: kindsListedOn('corpus'),
  enrichment: kindsListedOn('enrichment'),
  aerial: kindsListedOn('aerial'),
};

/**
 * Whether the listing backfill has run for `listing`'s page: no row among the newest unlisted ones,
 * and no oldest row of one of the page's kinds, is a run of that page with no parent (every run
 * started after the deploy is listed by `start`; every older one by the backfill, which leaves an old
 * corpus pass either listed or under its reconstructed campaign). Reads {@link INDEXED_PROBE} rows
 * and one row per kind of the page (14 on Corpus, 17 on Enrichment).
 */
async function isIndexed(ctx: QueryCtx, listing: RunListing): Promise<boolean> {
  const kinds = KINDS_OF[listing];
  const ofPage = new Set<string>(kinds);
  const unlisted = await ctx.db
    .query('importRuns')
    .withIndex('by_listed_started', (q) => q.eq('listedIn', undefined))
    .order('desc')
    .take(INDEXED_PROBE);
  if (unlisted.some((r) => r.parentRunId === undefined && ofPage.has(r.kind))) return false;
  // And each kind's oldest row, from before the deploy, which only the backfill lists or parents:
  // the newest unlisted rows above can all be other pipelines' while that history waits.
  for (const kind of kinds) {
    const oldest = await ctx.db
      .query('importRuns')
      .withIndex('by_kind_started', (q) => q.eq('kind', kind))
      .first();
    if (oldest !== null && oldest.parentRunId === undefined && oldest.listedIn === undefined) {
      return false;
    }
  }
  return true;
}

/** A page of a lane's runs, newest first, 25 a page; `indexed` false until the backfill has run. */
export const listPage = query({
  args: {
    // The two pages runs list on (D351, core's `RunListing`).
    lane: v.union(v.literal('corpus'), v.literal('enrichment')),
    paginationOpts: paginationOptsValidator,
    now: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<PaginationResult<RunRowView> & { indexed: boolean }> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), CLOCK_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    const result = await ctx.db
      .query('importRuns')
      .withIndex('by_listed_started', (q) => q.eq('listedIn', args.lane))
      .order('desc')
      .paginate({
        ...args.paginationOpts,
        numItems: Math.max(1, Math.min(LIST_PAGE_SIZE, args.paginationOpts.numItems)),
      });
    const page: RunRowView[] = [];
    for (const run of result.page) {
      const passes = isCampaignRow(run) ? await campaignPassesForRow(ctx, run) : [];
      page.push(rowView(run, passes, now));
    }
    return { ...result, page, indexed: await isIndexed(ctx, args.lane) };
  },
});

/** The *Passes* table: the plan merged with the runs, then the by-hand passes. */
export function passRows(row: Run, runs: readonly Run[], now: number): PassRowView[] {
  const reconstructed = isReconstructed(row);
  const live = !reconstructed && isLive(livenessOfRun(row, now));
  const passOf = (r: Run) => passOfRun(r) ?? r.campaignPass ?? null;
  const newestOf = (pass: string): Run | null => {
    let found: Run | null = null;
    for (const r of runs) {
      if (passOf(r) === pass && (found === null || r.startedAt >= found.startedAt)) found = r;
    }
    return found;
  };

  // The script's passes: the stored plan, or (none stored) the passes found, in the script's order.
  const stored = row.campaign?.plan.filter((p) => p.by === 'script');
  const script =
    stored !== undefined && stored.length > 0
      ? stored.map((p) => ({ pass: p.pass, skipped: p.skipped ?? null }))
      : CORPUS_RUN_PLAN.filter((p) => p.by === 'script' && newestOf(p.pass) !== null).map((p) => ({
          pass: p.pass as string,
          skipped: null,
        }));

  const merge = newestOf('merge');
  const absorbed = merge === null ? 0 : (countOf(merge, 'absorbedPairs') ?? 0);
  const retired = runs.some(
    (r) => passOf(r) === 'retire-absorbed' && r.status === 'succeeded' && !isDryRun(r),
  );

  const view = (pass: string, by: 'script' | 'hand', skipped: string | null): PassRowView => {
    const run = newestOf(pass);
    const does = CORPUS_RUN_PLAN.find((p) => p.pass === pass)?.does ?? '';
    let state: PassRowView['state'];
    if (pass === 'retire-absorbed' && absorbed > 0 && !retired) state = 'required';
    else if (run === null)
      state = skipped !== null ? 'skipped' : by === 'script' && live ? 'waiting' : 'notRun';
    else state = passState(run, now);
    return {
      pass,
      does,
      by,
      state,
      skipped,
      run:
        run === null
          ? null
          : {
              id: run._id,
              startedAt: run.startedAt,
              finishedAt: run.finishedAt ?? null,
              inUp: inUpOf(run),
              failed: run.failuresTotal,
            },
    };
  };
  return [
    ...script.map((p) => view(p.pass, 'script', p.skipped)),
    ...CORPUS_HAND_PASSES.map((pass) => view(pass, 'hand', null)),
  ];
}

/**
 * A run's state in the table. A stall held by *Wait 30 minutes* still reads `stalled` here (the
 * table's `waiting` is a pass not started yet, the board's word); the wait is the page's head. A
 * running row with no heartbeat reads `late`: it needs a look, and nothing says it died.
 */
function passState(run: Run, now: number): PassRowView['state'] {
  const l = livenessOfRun(run, now);
  switch (l.state) {
    case 'finished':
      if (run.status === 'failed' || run.markedFailed !== undefined) return 'failed';
      return isDryRun(run) ? 'dryRun' : 'done';
    case 'waiting':
      return 'stalled';
    case 'notRecorded':
      return 'late';
    default:
      return l.state;
  }
}

function inUpOf(run: Run): { in: number; up: number } | null {
  const inserted = countOf(run, 'inserted');
  const updated = countOf(run, 'updated');
  if (inserted === undefined && updated === undefined) return null;
  return { in: inserted ?? 0, up: updated ?? 0 };
}

function currentOf(run: Run): NonNullable<CampaignView['current']> {
  const applied = countOf(run, 'batchesApplied');
  return {
    runId: run._id,
    pass: passOfRun(run) ?? run.campaignPass ?? run.label,
    counts: run.counts,
    progressAt: run.progressAt ?? null,
    batches:
      applied === undefined ? null : { applied, total: countOf(run, 'batchesTotal') ?? null },
    failures: {
      stored: run.failures.length,
      total: run.failuresTotal,
      keys: run.failures
        .flatMap((f) => (f.key === undefined ? [] : [f.key]))
        .slice(0, FAILURE_KEYS),
    },
  };
}

/** The newest line's writer clock against the server's, when they differ by over a minute. */
export async function clockSkewOf(ctx: QueryCtx, runId: Id<'importRuns'>): Promise<number | null> {
  const line = await ctx.db
    .query('runEvents')
    .withIndex('by_run_seq', (q) => q.eq('runId', runId))
    .order('desc')
    .first();
  if (line === null) return null;
  const skew = line.loggedAt - line.at;
  return Math.abs(skew) > CLOCK_SKEW_SHOWN_MS ? skew : null;
}

/**
 * The campaign row a campaign id names: its newest, when the script was run more than once under one
 * id. Read newest first: a re-run campaign id gathers rows run after run, and the oldest
 * {@link CAMPAIGN_RUNS_LIMIT} would hold only its first campaigns.
 */
async function campaignRowById(ctx: QueryCtx, campaignId: string): Promise<Run | null> {
  const rows = await ctx.db
    .query('importRuns')
    .withIndex('by_campaign', (q) => q.eq('campaignId', campaignId))
    .order('desc')
    .take(CAMPAIGN_RUNS_LIMIT);
  return rows.find(isCampaignRow) ?? null;
}

/**
 * **A campaign row's passes, as its page reads them** — the page's *Passes* table and liveness, and
 * Health's owed by-hand passes (`machineryHealth.summary`), so the two can't read one campaign two
 * ways. Its own passes (`by_parent`, at most {@link CAMPAIGN_PASS_LIMIT}), then what shares its id
 * without a parent (`by_campaign` from its start, at most {@link CAMPAIGN_RUNS_LIMIT}): the by-hand
 * passes and, for a reconstructed campaign, its old script passes.
 */
export async function campaignPassesOf(
  ctx: QueryCtx,
  row: Run,
  now: number,
): Promise<{ scriptPasses: Run[]; liveness: RunLiveness; passes: PassRowView[] }> {
  const under = await passesUnder(ctx, row);
  const byId = await runsOfCampaign(ctx, row);
  const seen = new Set(under.map((r) => r._id));
  const runs = [
    ...under,
    ...byId.filter((r) => !seen.has(r._id) && r.parentRunId === undefined && !isCampaignRow(r)),
  ];
  const scriptPasses = runs.filter((r) => isScriptPassOf(r, row));
  return {
    scriptPasses,
    liveness: livenessOfCampaign(row, scriptPasses, now),
    passes: passRows(row, runs, now),
  };
}

/** The campaign page, by its row or by its campaign id. `null` for no such campaign row. */
export const campaign = query({
  args: {
    runId: v.optional(v.id('importRuns')),
    campaignId: v.optional(v.string()),
    now: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<CampaignView | null> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), CLOCK_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    let row: Run | null = null;
    if (args.runId !== undefined) row = await ctx.db.get(args.runId);
    else if (args.campaignId !== undefined) row = await campaignRowById(ctx, args.campaignId);
    if (row === null || !isCampaignRow(row)) return null;

    const { scriptPasses, liveness, passes } = await campaignPassesOf(ctx, row, now);
    const reconstructed = isReconstructed(row);
    const running = reconstructed ? null : newestLive(scriptPasses, now);
    const shown =
      running ??
      scriptPasses.reduce<Run | null>(
        (a, r) => (a === null || r.startedAt >= a.startedAt ? r : a),
        null,
      );
    const merge = [...scriptPasses].reverse().find((r) => passOfRun(r) === 'merge');
    const heldBy = running ?? row;
    return {
      row: rowView(row, scriptPasses, now),
      recorded: !reconstructed,
      flags: recordedFlagsOf(row),
      passes,
      liveness,
      current: shown === null ? null : currentOf(shown),
      path: merge?.stages ?? [],
      marked: await markedOf(ctx, row),
      waiting: await waitingOf(ctx, heldBy, now),
      campaignToo: reconstructed ? null : campaignTooOf(row, await newestPassUnder(ctx, row._id)),
      clockSkewMs: running === null ? null : await clockSkewOf(ctx, running._id),
      deployment: row.deployment,
      isProd: row.isProd,
    };
  },
});

/** One run, whole, with its liveness, its parent, and the mark and wait. */
export const run = query({
  args: { runId: v.id('importRuns'), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<RunView | null> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), CLOCK_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    const doc = await ctx.db.get(args.runId);
    if (doc === null) return null;
    const passes = isCampaignRow(doc) ? await campaignPassesForRow(ctx, doc) : [];
    const liveness = isCampaignRow(doc)
      ? livenessOfCampaign(doc, passes, now)
      : livenessOfRun(doc, now);
    const parentDoc = doc.parentRunId === undefined ? null : await ctx.db.get(doc.parentRunId);
    const facts = stepFactsOf(doc);
    // Only a marked pass under an open campaign can hold the offer: the newest-pass read waits on that.
    const campaignToo =
      parentDoc !== null && doc.markedFailed !== undefined && parentDoc.status === 'running'
        ? campaignTooOf(parentDoc, await newestPassUnder(ctx, parentDoc._id))
        : null;
    return {
      doc,
      dryRun: isDryRun(doc),
      liveness,
      livenessInputs: livenessInputsOf(doc, passes),
      parent:
        parentDoc === null
          ? null
          : { id: parentDoc._id, title: titleOf(parentDoc), flags: recordedFlagsOf(parentDoc) },
      marked: await markedOf(ctx, doc),
      waiting: await waitingOf(ctx, doc, now),
      campaignToo: campaignToo?.afterPass.id === doc._id ? campaignToo : null,
      listedIn: listingOfRun(doc),
      step: facts.step,
      pipeline: facts.pipeline,
      build: buildOf(doc),
    };
  },
});

/**
 * **The page a run belongs to** (`importRuns.listingOfRun`), or `null` for a run that doesn't exist:
 * one point read, for a page or a redirect that was handed a run listed elsewhere (the retired imports
 * page's old `?run=` links, the Overview's feed).
 */
export const laneOf = query({
  args: { runId: v.id('importRuns') },
  handler: async (ctx, args): Promise<RunListing | null> => {
    await requireCapability(ctx, 'machinery.read');
    const doc = await ctx.db.get(args.runId);
    return doc === null ? null : listingOfRun(doc);
  },
});

/** A run's lines, newest first, 200 a page; the web reverses each page. */
export const events = query({
  args: { runId: v.id('importRuns'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<RunEventView>> => {
    await requireCapability(ctx, 'machinery.read');
    const result = await ctx.db
      .query('runEvents')
      .withIndex('by_run_seq', (q) => q.eq('runId', args.runId))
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
