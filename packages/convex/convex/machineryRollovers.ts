/**
 * **Machinery › Rollovers' own reads and presses** (B01-8h-2, provisional D420–D428), beside Health's
 * one summary (the two crons' verdicts, schedules and last ticks), the family scaffold's days and the
 * runs reads (`machineryCrons.runsPage` / `runLog`: the recurrence pass's chained runs, the standing
 * tick's reports).
 *
 * - **`seasons({ season })`** — per season, from the one after `season` (the coming July's preview)
 *   back to {@link SEASONS_BACK} before it: the Pre-Season Pass row (`corpusPasses.by_season`, `eq`,
 *   `first()`) and its run's facts (`cronRuns`, a point read); the July standing pass and the newest
 *   dry run into the season (`importRuns.by_campaign`, `eq` on `standing.rolloverCampaignId`, desc,
 *   `first()`, two a season). **No clock**: every liveness (the pass run's `chainLiveness`, the walk's
 *   `runLiveness`) and the countdown are core's, judged on the browser's clock from the facts here, so
 *   the read re-runs only when one of its rows changes (in July, and on a press).
 * - **`dormantPage({ runId, page })`** — one stored page of a walk's going-dormant list (the founder's
 *   V2 (c)): `rolloverDormantPages.by_run_page`, `eq`/`eq`, `first()`. Read only while a season's
 *   detail shows the list.
 * - **`dryRunStanding({})`** — *Dry run now* (V1 (a)): next July's standing pass, dry. Opens the run
 *   (the `importRuns` row, under the dry campaign id, so two presses can't both start one) and
 *   schedules the walk with it; one audit row (`dry_run_rollover`). Refused, each a toast (core's
 *   `ROLLOVER_REFUSALS`): inside 1–14 July; while a dry run (or the July pass) is running; within
 *   `DRY_RUN_COOLDOWN_MS` of the last dry run's finish. **A dry run changes nothing but its own
 *   record**: its run row, its going-dormant pages, the audit row and its scheduled functions.
 * - **`resumePass({})`** — *Resume the pass* (V4 (a)): this season's Pre-Season Pass, when it is
 *   `computing` and its run has stopped (or has none), resumed through the July path
 *   (`corpusPasses.rollover`, `trigger: 'manual'`, the window waived). One audit row
 *   (`resume_rollover_pass`). Refused otherwise (`ROLLOVER_REFUSALS.passNotStopped`). Never starts a
 *   pass that doesn't exist: that is the window tick's (or `startNow`'s).
 *
 * The reads are `machinery.read`, the presses `machinery.rollovers` (both admin-only). Counts and
 * kinds, and a lake's name where the list names lakes: never a person's name or content, so neither
 * read returns who pressed (the audit row keeps that).
 *
 * **Cost.** `seasons`: five seasons × (one pass row ~1 KB, its run row ~2–5 KB, two `importRuns` rows
 * — light on a walk, whose `failures` sample stays empty unless pages threw: up to 200 × ~200 B), and
 * ≤ 5 seed rows → ≤ 25 documents and ≤ 21 index ranges; ~15–50 KB typical, ~0.9 MB with every
 * `importRuns` row at its sample's worst. One call a page open (it changes only in July and on a
 * press): well under 10 MB a month. `dormantPage`: one row
 * of ≤ 500 entries (~75 KB typical at ~150 B an entry, ~320 KB at the entry's worst) and the run's row,
 * per page opened.
 *
 * **The seams**: argument and return validators are final; bodies throw `not built yet` until S-B.
 */

import { DORMANT_ORDERS } from '@skating/core';
import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { requireCapability } from './lib/auth';
import { literals } from './lib/validators';

const NOT_BUILT = 'not built yet';

/** Seasons before the asked one that `seasons` reads (the asked one and the next are always read). */
export const SEASONS_BACK = 3;
/** Standing seeds `seasons` lists for *By hand*, newest first. */
export const SEEDS_READ = 5;

/** A standing walk (`importRuns`, `standing_rollover`), as the page reads it: counts, never people. */
export const standingRunView = v.object({
  runId: v.id('importRuns'),
  /** `false` for a dry run. */
  applied: v.boolean(),
  status: v.union(v.literal('running'), v.literal('succeeded'), v.literal('failed')),
  startedAt: v.number(),
  finishedAt: v.union(v.number(), v.null()),
  /** The walk's last beat (core's `runLiveness` judges it against `standing_rollover`'s gap). */
  progressAt: v.union(v.number(), v.null()),
  /** Marked failed in the console (D342); its liveness is then `finished`. */
  markedFailed: v.boolean(),
  /** *Wait 30 minutes*' end, when one is set (D342). */
  stallWaitUntil: v.union(v.number(), v.null()),
  /**
   * The walk's counts so far (at its last beat) or at its finish: `pages` walked, bodies `scanned`
   * (the July pass: every stored body; a dry run: the library's active lane), `active` among them
   * (`dormant + retained + failed`), `dormant` (made dormant, or for a dry run would be), `retained`,
   * `failed` (left active, tried again daily). A count the run never wrote is `null` (a run from before
   * B01-8h-2 kept no `pages`).
   */
  counts: v.object({
    pages: v.union(v.number(), v.null()),
    scanned: v.union(v.number(), v.null()),
    active: v.union(v.number(), v.null()),
    dormant: v.union(v.number(), v.null()),
    retained: v.union(v.number(), v.null()),
    failed: v.union(v.number(), v.null()),
  }),
  /** What kept each retained body, first reason first (core's `RETENTION_REASONS`, each present). */
  retainedBy: v.record(v.string(), v.number()),
  /** Going-dormant pages kept (`rolloverDormantPages`), and their order; `0` and `null` for none. */
  dormantPages: v.number(),
  dormantOrder: v.union(literals(DORMANT_ORDERS), v.null()),
  /** The error that ended a failed walk, cut; `null` otherwise. */
  error: v.union(v.string(), v.null()),
});

/** A Pre-Season Pass row's facts and its run's (core's `chainLiveness` reads `chainOpen`, `progressAt`). */
export const passView = v.object({
  state: v.union(v.literal('computing'), v.literal('open'), v.literal('done'), v.literal('ended')),
  startedAt: v.number(),
  computedAt: v.union(v.number(), v.null()),
  openedAt: v.union(v.number(), v.null()),
  doneAt: v.union(v.number(), v.null()),
  endedAt: v.union(v.number(), v.null()),
  endedOpen: v.union(v.number(), v.null()),
  total: v.number(),
  decided: v.number(),
  oneWinter: v.number(),
  skippedBodies: v.number(),
  /** The pass's run, or `null` when it has none on record (an unrecorded start or resume). */
  run: v.union(
    v.object({
      runId: v.id('cronRuns'),
      startedAt: v.number(),
      finishedAt: v.number(),
      outcome: v.union(
        v.literal('ok'),
        v.literal('capped'),
        v.literal('refused'),
        v.literal('failed'),
        v.literal('killed'),
      ),
      trigger: v.union(v.literal('cron'), v.literal('manual')),
      /** The chain's open branches and its last step (`null`s for a run with no chain record). */
      chainOpen: v.union(v.number(), v.null()),
      progressAt: v.union(v.number(), v.null()),
      steps: v.union(v.number(), v.null()),
    }),
    v.null(),
  ),
});

/** One season's two rollovers: the season they roll into, its pass, its July walk, its newest dry run. */
export const rolloverSeasonView = v.object({
  season: v.number(),
  pass: v.union(passView, v.null()),
  standing: v.union(standingRunView, v.null()),
  dryRun: v.union(standingRunView, v.null()),
});

/** A standing seed (`importRuns`, `standing_seed`, by the laptop's script): the *By hand* list's rows. */
export const standingSeedView = v.object({
  runId: v.id('importRuns'),
  label: v.string(),
  campaignId: v.union(v.string(), v.null()),
  status: v.union(v.literal('running'), v.literal('succeeded'), v.literal('failed')),
  startedAt: v.number(),
  finishedAt: v.union(v.number(), v.null()),
  /** Whether it applied what it decided (a dry seed changed nothing): its `applied` note, or `null`. */
  applied: v.union(v.boolean(), v.null()),
  /** Its named tallies as the script wrote them (`demoted`, `scanned`, …), at most 16. */
  counts: v.array(v.object({ name: v.string(), value: v.number() })),
});

/**
 * `seasons`' answer, newest season first: the asked season + 1 down to the asked − SEASONS_BACK; and
 * the newest standing seeds (`importRuns.by_kind_started`, `eq('standing_seed')`, desc, at most
 * {@link SEEDS_READ}), for *By hand*. Dry runs are on their seasons (`dryRun`).
 */
export const rolloverSeasonsView = v.object({
  seasons: v.array(rolloverSeasonView),
  seeds: v.array(standingSeedView),
});

/** One stored page of a walk's going-dormant list. */
export const dormantPageView = v.object({
  runId: v.id('importRuns'),
  season: v.number(),
  applied: v.boolean(),
  page: v.number(),
  /** Pages the run kept in all (`counts.dormantPages`), so the page can say *page 3 of 48*. */
  pages: v.number(),
  order: literals(DORMANT_ORDERS),
  entries: v.array(
    v.object({
      waterBodyId: v.id('waterBodies'),
      name: v.string(),
      states: v.array(v.string()),
      areaSqM: v.union(v.number(), v.null()),
      completeHave: v.union(v.number(), v.null()),
      completeOf: v.union(v.number(), v.null()),
    }),
  ),
});

export const seasons = query({
  args: { season: v.number() },
  returns: rolloverSeasonsView,
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.read');
    throw new Error(NOT_BUILT);
  },
});

export const dormantPage = query({
  args: { runId: v.id('importRuns'), page: v.number() },
  /** `null` when the run kept no such page (none written, or swept past its `keepUntil`). */
  returns: v.union(dormantPageView, v.null()),
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.read');
    throw new Error(NOT_BUILT);
  },
});

export const dryRunStanding = mutation({
  args: {},
  /** The dry run's record and the season it previews (the coming July's). */
  returns: v.object({ runId: v.id('importRuns'), season: v.number() }),
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.rollovers');
    throw new Error(NOT_BUILT);
  },
});

export const resumePass = mutation({
  args: {},
  /** What the July path did (`corpusPasses.RolloverAction`, a starting one) and the season. */
  returns: v.object({
    action: v.union(v.literal('restart'), v.literal('beginOpening'), v.literal('resumeOpening')),
    season: v.number(),
  }),
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.rollovers');
    throw new Error(NOT_BUILT);
  },
});
