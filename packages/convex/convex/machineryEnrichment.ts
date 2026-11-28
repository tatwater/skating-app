/**
 * **Machinery's *Afterwards on Convex*** (B01-8d-1, D353): what is left to do after a corpus or
 * enrichment load, read for the run page — the weather-cell walk the load asked for, region stats,
 * and catalog coverage — each with when it last happened. **The console presses none of them**
 * (the founder's fork 2 (c)): the walk runs on its schedule and after each load's request (D350, 8c's
 * fork 1), and region stats and catalog coverage are commands to copy (`REGION_STATS_COMMAND`,
 * `CATALOG_COVERAGE_COMMAND`, core).
 *
 * Gated `machinery.read`, taking the caller's `now` through `callerNow` on Machinery's ten-minute
 * read clock (core's `machineryReadClock`, B01-8c-2's free-plan cadence). B01-8d-2 adds Enrichment's
 * `head` and `steps` here.
 *
 * PLACEHOLDER (the seams, B01-8d-1): the shapes are the contract; S7 builds the reads — the two
 * `weatherCellSyncs` rows against `reconcileSatisfiedBy`, the newest `region_stats` run
 * (`by_kind_started`, `first()`), the newest `catalog_edh_coverage` snapshot (`by_metric_date`) —
 * and the test of each state.
 */

import {
  CATALOG_COVERAGE_COMMAND,
  callerNow,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  REGION_STATS_COMMAND,
  type RunLiveness,
} from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { query } from './_generated/server';
import { requireCapability } from './lib/auth';

/**
 * The weather-cell walk after this run: `synced` (a completed walk is newer than the run's close),
 * `waiting` (the run asked, nothing has answered yet), `notAsked` (a load that should have asked
 * didn't: it failed, or wrote nothing), `notInvalidating` (a kind that never asks: not in
 * `WEATHER_CELL_INVALIDATING_KINDS`). With no run, the walk's own last completion.
 */
export type AfterwardsCellsView = {
  state: 'synced' | 'waiting' | 'notAsked' | 'notInvalidating';
  /** The newest completed walk's end. */
  completedAt: number | null;
  /** When the load asked for the walk (the request this run left), if it did. */
  requestedAt: number | null;
  /** The facts behind `notAsked` (`failed`, `wroteNothing`); the words are the web's. */
  why: 'failed' | 'wroteNothing' | null;
};

/** Region stats' newest run, and the command to copy. No presser: nothing in the console starts one. */
export type AfterwardsRegionStatsView = {
  lastRun: {
    runId: Id<'importRuns'>;
    status: Doc<'importRuns'>['status'];
    /** Core's `runLiveness` at the caller's clock (its beats land in B01-8d-1, S7). */
    liveness: RunLiveness;
    startedAt: number;
    finishedAt: number | null;
    /** `statesWritten`, when the run counted it. */
    statesWritten: number | null;
  } | null;
  command: string;
};

/** Catalog coverage's newest snapshot, and the laptop command that takes the next. */
export type AfterwardsCatalogView = {
  /** The newest `catalog_edh_coverage` snapshot's date, as stored. */
  measuredAt: number | null;
  command: string;
};

export type AfterwardsView = {
  cells: AfterwardsCellsView;
  regionStats: AfterwardsRegionStatsView;
  catalog: AfterwardsCatalogView;
};

/**
 * The *Afterwards on Convex* lines, for a run's page (Corpus, and Enrichment in B01-8d-2) or, with
 * no run, for the page's head.
 */
export const afterwards = query({
  args: { runId: v.optional(v.id('importRuns')), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<AfterwardsView> => {
    await requireCapability(ctx, 'machinery.read');
    callerNow(args.now, Date.now(), MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    // PLACEHOLDER: S7 reads the record.
    return {
      cells: { state: 'notInvalidating', completedAt: null, requestedAt: null, why: null },
      regionStats: { lastRun: null, command: REGION_STATS_COMMAND },
      catalog: { measuredAt: null, command: CATALOG_COVERAGE_COMMAND },
    };
  },
});
