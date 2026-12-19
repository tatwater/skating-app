/**
 * **Machinery › Summer aerial's reads** (B05-3, D365, D366): the list of builds and one build, each
 * drawn from the stage rows the summer aerial's stages write (`aerial_select`, `aerial_tiles`, and
 * `aerial_assemble` for both assemble and verify), grouped by their campaign id — no parent row, no
 * stored build (G-11). Every verdict is core's: a stage row's liveness is `runLiveness` by its kind's
 * gap (`RUN_QUIET_MS`), and the build's state is `aerialBuildState`, so this page, the sidebar's tail
 * (`machineryRuns.lanes`' `aerial`), Health's verdict and the rail badge can't disagree.
 *
 * Gated `machinery.read`, each taking the caller's `now` through `callerNow` on Machinery's read
 * clock, as `machineryRuns.run` does.
 *
 * **What each read touches.** `build` — at most one point read (a `runId` to its campaign id), one
 * `by_campaign` range (`eq` on a defined campaign id: the index is on an optional field, so `eq` is
 * its lower bound), newest first, at most {@link CAMPAIGN_RUNS_LIMIT} rows; at most two profiles; one
 * `runEvents` row for the writer's clock. `builds` — one `by_listed_started` range (`eq` on
 * `'aerial'`, a defined value) of at most {@link BUILDS_SCAN_LIMIT} rows, newest first, to find the
 * newest {@link BUILDS_LIMIT} campaign ids; then one `by_campaign` range of at most
 * {@link CAMPAIGN_RUNS_LIMIT} per build. At the bounds: 100 + 10 × 50 = 600 rows, 12 ranges.
 *
 * **A re-run** of a stage is another row under the same id: the newest (by start) is the stage, the
 * rest are its `attempts`. A campaign with more than {@link CAMPAIGN_RUNS_LIMIT} rows (a dozen
 * re-runs of every stage) has its oldest attempts left unread, and says so (`capped`). **Two
 * campaigns** are two builds: `build` reads exactly one id, `builds` lists each.
 */

import {
  type AerialBuildPhase,
  type AerialBuildStage,
  type AerialStageState,
  aerialBuildState,
  aerialPilotOfLabel,
  callerNow,
  isAerialCampaignId,
  isAerialPilotCampaign,
  MACHINERY_READ_AHEAD_MS,
  type RunLiveness,
} from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { query } from './_generated/server';
import { requireCapability } from './lib/auth';
import { flyAppOf } from './lib/fly';
import { imageryBucketOf } from './lib/r2';
import {
  aerialFactsOf,
  buildOf,
  CAMPAIGN_RUNS_LIMIT,
  CLOCK_SLACK_MS,
  clockSkewOf,
  FAILURE_KEYS,
  isDryRun,
  type LivenessInputs,
  livenessInputsOf,
  livenessOfRun,
  type MarkedView,
  markedOf,
  rowsOfAerialBuild,
  type ScopeView,
  scopeOf,
  type WaitingView,
  waitingOf,
} from './machineryRuns';

type Run = Doc<'importRuns'>;

/** The newest stage rows `builds` looks through for campaign ids. */
export const BUILDS_SCAN_LIMIT = 100;
/** The builds `builds` lists: a region build runs a few times a year, so this is years of them. */
export const BUILDS_LIMIT = 10;
export { CAMPAIGN_RUNS_LIMIT };

/** One stage row, as the build page draws it. Satisfies core's `AerialRunFacts`. */
export type AerialStageRun = {
  id: Id<'importRuns'>;
  stage: AerialBuildStage;
  /** The row's own label (`tiles naip-20261201`, a pilot's with ` (pilot <name>)`). */
  label: string;
  status: Run['status'];
  startedAt: number;
  finishedAt: number | null;
  progressAt: number | null;
  /** Core's rule at the read's `now`. */
  liveness: RunLiveness;
  /** What the rule reads, for the page's own clock; `null` once the verdict is final. */
  livenessInputs: LivenessInputs | null;
  marked: boolean;
  /** Its failed close carried core's `AERIAL_REFUSED_NOTE`: it refused after its row opened. */
  refused: boolean;
  dryRun: boolean;
  /** A *Wait 30 minutes* still on the row; `null` when none, or it ended. */
  stallWaitUntil: number | null;
  error: string | null;
  counts: { name: string; value: number }[];
  notes: string[];
  /** Its failures: how many it stored and counted, and the first few keys (work tiles). */
  failures: { stored: number; total: number; keys: string[] };
  scope: ScopeView;
};

/** One of the four stages: its newest row, its earlier attempts, and its state in the table. */
export type AerialStageView = {
  stage: AerialBuildStage;
  run: AerialStageRun | null;
  /** Earlier rows of the stage, newest first. */
  attempts: AerialStageRun[];
  /** Each earlier row's own state, in `attempts`' order (*abandoned* among them, D370). */
  attemptStates: AerialStageState[];
  runs: number;
  /** Its newest row started before an earlier stage's newest. */
  earlier: boolean;
  state: AerialStageState;
};

export type AerialBuildView = {
  campaignId: string;
  pilot: boolean;
  /** A pilot's name, from a stage label that carries it; `null` when none does. */
  pilotName: string | null;
  /** The deployment the newest row was written to, as its writer named it. */
  deployment: string;
  isProd: boolean;
  /** Select's scope, else tiles' (`complete: false` for a narrowed build): never assemble's. */
  scope: ScopeView;
  /** The four, in order. */
  stages: AerialStageView[];
  /** Core's `aerialBuildState` at the read's `now`. */
  phase: AerialBuildPhase;
  /** The stage the phase is about (core's `AerialBuildState.stage`). */
  phaseStage: AerialBuildStage | null;
  /** Between stages: the next one. */
  next: AerialBuildStage | null;
  /** The open stage, if one is. */
  current: AerialBuildStage | null;
  currentRunId: Id<'importRuns'> | null;
  /** The row the head reads: the open one, else the phase's stage's newest. */
  shownRunId: Id<'importRuns'> | null;
  /** The open row's, else finished. */
  liveness: RunLiveness;
  /** The shown row's mark and wait. */
  marked: MarkedView | null;
  waiting: WaitingView | null;
  /** No parent row, so never an offer to mark one (G-11). */
  campaignToo: null;
  /** The open row's newest line's `loggedAt − at`, when over a minute. */
  clockSkewMs: number | null;
  /** More rows carry the id than were read: the oldest attempts aren't counted. */
  capped: boolean;
  /**
   * The Fly app this deployment states (`FLY_APP`, unset read as production's only where this
   * deployment may use production's), for the page's Fly lines; `null` when it isn't an app's name
   * or is production's on a deployment that may not use it, and the page then prints none
   * (`lib/fly`'s `flyAppOf`). The deployment's own, not the build's: a build on another deployment
   * gets no run line here anyway (D474).
   */
  flyApp: string | null;
  /**
   * The bucket this deployment's imagery is in (`R2_BUCKET`, unset read as production's only where
   * this deployment may use production's), for the page's rclone lines; `null` when it isn't a
   * bucket's name or is production's on a deployment that may not use it, and the page then prints
   * none (`lib/r2`'s `imageryBucketOf`). The deployment's own, not the build's, as `flyApp` is.
   */
  imageryBucket: string | null;
};

/** A build in the list: what its row draws, the words the web's. */
export type AerialBuildRowView = {
  campaignId: string;
  pilot: boolean;
  pilotName: string | null;
  scope: ScopeView;
  deployment: string;
  isProd: boolean;
  phase: AerialBuildPhase;
  phaseStage: AerialBuildStage | null;
  next: AerialBuildStage | null;
  /** The furthest stage with a row that counts (core's rule), `null` for none. */
  stageReached: AerialBuildStage | null;
  /** The oldest row read's start. */
  startedAt: number;
  /** The newest beat any row reported. */
  lastHeartbeatAt: number | null;
  liveness: RunLiveness;
  /** The open row, to re-judge on the page's clock (`livenessInputs` through core's rule). */
  current: {
    id: Id<'importRuns'>;
    stage: AerialBuildStage;
    livenessInputs: LivenessInputs | null;
  } | null;
  runs: number;
  capped: boolean;
};

// ── Facts of rows ──────────────────────────────────────────────────────────────────────────────

/** A stage row's view; `null` for a row that isn't a stage's. Its facts are core's rule's reading. */
export function stageRunOf(run: Run, now: number): AerialStageRun | null {
  const facts = aerialFactsOf(run);
  if (facts === null) return null;
  const { doc: _doc, ...rule } = facts;
  return {
    ...rule,
    id: run._id,
    label: run.label,
    liveness: livenessOfRun(run, now),
    livenessInputs: livenessInputsOf(run, []),
    dryRun: isDryRun(run),
    error: run.error ?? null,
    counts: run.counts,
    notes: run.notes ?? [],
    failures: {
      stored: run.failures.length,
      total: run.failuresTotal,
      keys: run.failures
        .flatMap((f) => (f.key === undefined ? [] : [f.key]))
        .slice(0, FAILURE_KEYS),
    },
    scope: scopeOf(run),
  };
}

/** A build's facts from its rows (newest first), or `null` when none is a stage row. */
function buildFacts(campaignId: string, rows: readonly Run[], now: number) {
  const runs = rows.flatMap((r) => {
    const view = stageRunOf(r, now);
    return view === null ? [] : [{ view, doc: r }];
  });
  if (runs.length === 0) return null;
  const views = runs.map((r) => r.view);
  const state = aerialBuildState(views, now);
  const newest = runs[0] as { view: AerialStageRun; doc: Run };
  const pilotName =
    runs.map((r) => aerialPilotOfLabel(r.view.label)).find((p) => p !== null) ?? null;
  const reached = [...state.stages].reverse().find((e) => e.run !== null && !e.earlier);
  // The build's scope is what select was asked (`--states`, a pilot's cells), else tiles': assemble
  // and verify always write the whole region's, so the newest row would flip a narrowed build back.
  const scoped =
    state.stages.find((e) => e.stage === 'select')?.run ??
    state.stages.find((e) => e.stage === 'tiles')?.run ??
    newest.view;
  return {
    state,
    views,
    docOf: (id: Id<'importRuns'> | undefined) => runs.find((r) => r.view.id === id)?.doc ?? null,
    head: {
      campaignId,
      pilot: isAerialPilotCampaign(campaignId),
      pilotName,
      deployment: newest.doc.deployment,
      isProd: newest.doc.isProd,
      scope: scoped.scope,
    },
    stageReached: reached?.stage ?? null,
    capped: rows.length >= CAMPAIGN_RUNS_LIMIT,
  };
}

// ── The reads ──────────────────────────────────────────────────────────────────────────────────

/**
 * **One build**, by its campaign id or by one of its stage rows; `null` for an id that isn't a
 * campaign's, a row that isn't a stage's, or an id no stage row carries.
 */
export const build = query({
  args: {
    campaignId: v.optional(v.string()),
    runId: v.optional(v.id('importRuns')),
    now: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<AerialBuildView | null> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), CLOCK_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    let campaignId: string | null = null;
    if (args.runId !== undefined) {
      const doc = await ctx.db.get(args.runId);
      campaignId = doc === null ? null : buildOf(doc);
    } else if (args.campaignId !== undefined && isAerialCampaignId(args.campaignId)) {
      campaignId = args.campaignId;
    }
    if (campaignId === null) return null;
    const facts = buildFacts(campaignId, await rowsOfAerialBuild(ctx, campaignId), now);
    if (facts === null) return null;
    const { state } = facts;
    const shown = facts.docOf(state.shown?.id);
    const current = facts.docOf(state.current?.id);
    return {
      ...facts.head,
      stages: state.stages,
      phase: state.phase,
      phaseStage: state.stage,
      next: state.next,
      current: state.current?.stage ?? null,
      currentRunId: state.current?.id ?? null,
      shownRunId: state.shown?.id ?? null,
      liveness: state.liveness,
      marked: shown === null ? null : await markedOf(ctx, shown),
      waiting: shown === null ? null : await waitingOf(ctx, shown, now),
      campaignToo: null,
      clockSkewMs: current === null ? null : await clockSkewOf(ctx, current._id),
      capped: facts.capped,
      flyApp: flyAppOf(),
      imageryBucket: imageryBucketOf(),
    };
  },
});

/**
 * **The builds**, newest first (by each build's newest row): at most {@link BUILDS_LIMIT}, found in
 * the newest {@link BUILDS_SCAN_LIMIT} listed stage rows; `more` when the scan saw more builds than
 * it lists, or filled up (an older build may lie past it). A stage row with no campaign id, or one
 * that isn't a campaign's, makes no build (the stages refuse to start without one).
 */
export const builds = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ builds: AerialBuildRowView[]; more: boolean }> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), CLOCK_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    const scanned = await ctx.db
      .query('importRuns')
      .withIndex('by_listed_started', (q) => q.eq('listedIn', 'aerial'))
      .order('desc')
      .take(BUILDS_SCAN_LIMIT);
    const ids: string[] = [];
    for (const row of scanned) {
      const id = buildOf(row);
      if (id !== null && !ids.includes(id)) ids.push(id);
    }
    const out: AerialBuildRowView[] = [];
    for (const campaignId of ids.slice(0, BUILDS_LIMIT)) {
      const rows = await rowsOfAerialBuild(ctx, campaignId);
      const facts = buildFacts(campaignId, rows, now);
      if (facts === null) continue;
      const { state, views } = facts;
      const beats = views.flatMap((r) => (r.progressAt === null ? [] : [r.progressAt]));
      out.push({
        ...facts.head,
        phase: state.phase,
        phaseStage: state.stage,
        next: state.next,
        stageReached: facts.stageReached,
        startedAt: Math.min(...views.map((r) => r.startedAt)),
        lastHeartbeatAt: beats.length === 0 ? null : Math.max(...beats),
        liveness: state.liveness,
        current:
          state.current === null
            ? null
            : {
                id: state.current.id,
                stage: state.current.stage,
                livenessInputs: state.current.livenessInputs,
              },
        runs: views.length,
        capped: facts.capped,
      });
    }
    return {
      builds: out,
      more: ids.length > BUILDS_LIMIT || scanned.length >= BUILDS_SCAN_LIMIT,
    };
  },
});
