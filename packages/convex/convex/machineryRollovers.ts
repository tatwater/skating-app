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
 * **Cost**, measured on a throwaway local backend (B01-8h-2, S-B's proof; the half bound is ~16,000
 * documents, ~8 MiB, well under 4,096 ranges, 1 s):
 *
 * - `seasons`: five seasons × (the pass row, its run row, two `importRuns` rows and, for a walk that
 *   kept pages, its first page — for its `order`), and ≤ 5 seed rows → at most 36 documents and 32
 *   ranges. Typical ~15–50 KB; with every walk failed at its 200-failure sample and its first page at
 *   500 worst-case entries, 3.52 MB and 32 documents (nine walks, four passes): the first pages are
 *   ~90% of it. One call a page open; it changes only in July and on a press.
 * - `dormantPage`: the run's row and one page — at 500 worst-case entries 314 KB, 3 documents.
 * - `dryRunStanding`: two `importRuns` rows (the newest dry run, this season's July pass) — at their
 *   200-failure worst 101 KB, 3 documents; writes its run row and the audit row; schedules one.
 * - `resumePass`: the pass row, its run, one queue row, and the July path's run record — 2.3 KB, 8
 *   documents, 5 written.
 */

import {
  DORMANT_ORDERS,
  DRY_RUN_COOLDOWN_MS,
  INACTIVE_SEASONS,
  ROLLOVER_RECURRENCE_JOB,
  ROLLOVER_REFUSALS,
  ROLLOVER_STANDING_JOB,
  rolloverCountdown,
  STANDING_STALE_MS,
  seasonOf,
  standingWindow,
} from '@skating/core';
import { ConvexError, type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation, type QueryCtx, query } from './_generated/server';
import { passOf, rollover } from './corpusPasses';
import { isDryRunRow } from './importRuns';
import { composed, writeAudit } from './lib/audit';
import { requireCapability } from './lib/auth';
import { isProdDeployment } from './lib/deployment';
import { literals } from './lib/validators';
import { rolloverCampaignId } from './standing';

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

// ── Reading a row as the page does ──────────────────────────────────────────────────────────────

/** A failed walk's error, as the page reads it: cut, so one long stack can't fill the answer. */
export const ERROR_MAX = 500;
/** A seed's named tallies the page reads, at most. */
export const SEED_COUNTS_MAX = 16;

type ImportRun = Doc<'importRuns'>;

/** A run row's named count, or `null` when the run never wrote it (never a zero for "not recorded"). */
function countOf(run: ImportRun, name: string): number | null {
  return run.counts.find((c) => c.name === name)?.value ?? null;
}

const RETAINED_BY = 'retainedBy.';

/** A failed walk's error, cut to {@link ERROR_MAX} characters with an ellipsis. */
function cutError(error: string | undefined): string | null {
  if (error === undefined) return null;
  const chars = Array.from(error);
  return chars.length <= ERROR_MAX ? error : `${chars.slice(0, ERROR_MAX - 1).join('')}…`;
}

/**
 * A standing walk's row as {@link standingRunView}: counts by name (`demoted` for the July pass,
 * `wouldDemote` for a dry run, read as `dormant`), `active` as the row has it or else the three it
 * is the sum of, every `retainedBy.*` present, and the order of its stored pages (the first page's,
 * one point read, only when it kept any). Never `markedFailed.byUserId` or any other person.
 */
async function standingRunOf(
  ctx: QueryCtx,
  run: ImportRun,
  applied: boolean,
): Promise<Infer<typeof standingRunView>> {
  const dormant = countOf(run, applied ? 'demoted' : 'wouldDemote');
  const retained = countOf(run, 'retained');
  const failed = countOf(run, 'failed');
  const active =
    countOf(run, 'active') ??
    (dormant !== null && retained !== null && failed !== null ? dormant + retained + failed : null);
  const retainedBy: Record<string, number> = {};
  for (const c of run.counts) {
    if (c.name.startsWith(RETAINED_BY)) retainedBy[c.name.slice(RETAINED_BY.length)] = c.value;
  }
  const dormantPages = countOf(run, 'dormantPages') ?? 0;
  const first =
    dormantPages > 0
      ? await ctx.db
          .query('rolloverDormantPages')
          .withIndex('by_run_page', (q) => q.eq('runId', run._id).eq('page', 0))
          .first()
      : null;
  return {
    runId: run._id,
    applied,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? null,
    progressAt: run.progressAt ?? null,
    markedFailed: run.markedFailed !== undefined,
    stallWaitUntil: run.stallWait?.until ?? null,
    counts: {
      pages: countOf(run, 'pages'),
      scanned: countOf(run, 'scanned'),
      active,
      dormant,
      retained,
      failed,
    },
    retainedBy,
    dormantPages,
    dormantOrder: first?.order ?? null,
    error: cutError(run.error),
  };
}

/** A season's walk under its campaign id — the July pass or its newest dry run — newest first. */
async function newestWalk(
  ctx: QueryCtx | MutationCtx,
  season: number,
  applied: boolean,
): Promise<ImportRun | null> {
  return await ctx.db
    .query('importRuns')
    .withIndex('by_campaign', (q) => q.eq('campaignId', rolloverCampaignId(season, applied)))
    .order('desc')
    .first();
}

/** A pass row and its run's facts as {@link passView}: no clock, no verdict, never who decided. */
async function passOfRow(
  ctx: QueryCtx,
  pass: Doc<'corpusPasses'>,
): Promise<Infer<typeof passView>> {
  const run = pass.runId !== undefined ? await ctx.db.get(pass.runId) : null;
  return {
    state: pass.state,
    startedAt: pass.startedAt,
    computedAt: pass.computedAt ?? null,
    openedAt: pass.openedAt ?? null,
    doneAt: pass.doneAt ?? null,
    endedAt: pass.endedAt ?? null,
    endedOpen: pass.endedOpen ?? null,
    total: pass.total,
    decided: pass.decided,
    oneWinter: pass.oneWinter,
    skippedBodies: pass.skippedBodies,
    run:
      run === null
        ? null
        : {
            runId: run._id,
            startedAt: run.startedAt,
            finishedAt: run.finishedAt,
            outcome: run.outcome,
            trigger: run.trigger,
            chainOpen: run.chain?.open ?? null,
            progressAt: run.chain?.progressAt ?? null,
            steps: run.chain?.steps ?? null,
          },
  };
}

/** A standing seed's row as {@link standingSeedView}: its own tallies, cut, and whether it applied. */
function seedOf(run: ImportRun): Infer<typeof standingSeedView> {
  return {
    runId: run._id,
    label: run.label,
    campaignId: run.campaignId ?? null,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? null,
    // A seed that ran dry says so in its notes; one that hasn't finished has said nothing yet.
    applied: isDryRunRow(run) ? false : run.status === 'running' ? null : true,
    counts: run.counts.slice(0, SEED_COUNTS_MAX).map((c) => ({ name: c.name, value: c.value })),
  };
}

// ── The reads ───────────────────────────────────────────────────────────────────────────────────

export const seasons = query({
  args: { season: v.number() },
  returns: rolloverSeasonsView,
  handler: async (ctx, { season }) => {
    await requireCapability(ctx, 'machinery.read');
    if (!Number.isInteger(season)) throw new Error('machineryRollovers.seasons: a whole season');
    const out: Infer<typeof rolloverSeasonView>[] = [];
    for (let s = season + 1; s >= season - SEASONS_BACK; s--) {
      const pass = await ctx.db
        .query('corpusPasses')
        .withIndex('by_season', (q) => q.eq('season', s))
        .first();
      const standing = await newestWalk(ctx, s, true);
      const dryRun = await newestWalk(ctx, s, false);
      out.push({
        season: s,
        pass: pass === null ? null : await passOfRow(ctx, pass),
        standing: standing === null ? null : await standingRunOf(ctx, standing, true),
        dryRun: dryRun === null ? null : await standingRunOf(ctx, dryRun, false),
      });
    }
    const seeds = await ctx.db
      .query('importRuns')
      .withIndex('by_kind_started', (q) => q.eq('kind', 'standing_seed'))
      .order('desc')
      .take(SEEDS_READ);
    return { seasons: out, seeds: seeds.map(seedOf) };
  },
});

export const dormantPage = query({
  args: { runId: v.id('importRuns'), page: v.number() },
  /** `null` when the run kept no such page (none written, or swept past its `keepUntil`). */
  returns: v.union(dormantPageView, v.null()),
  handler: async (ctx, { runId, page }) => {
    await requireCapability(ctx, 'machinery.read');
    if (!Number.isInteger(page) || page < 0) {
      throw new Error(`machineryRollovers.dormantPage: page ${page} is not a whole number from 0`);
    }
    const run = await ctx.db.get(runId);
    if (run === null) return null;
    const row = await ctx.db
      .query('rolloverDormantPages')
      .withIndex('by_run_page', (q) => q.eq('runId', runId).eq('page', page))
      .first();
    if (row === null) return null;
    return {
      runId,
      season: row.season,
      applied: row.applied,
      page,
      // The run's count, or — while a walk is between its page and its next beat — this page's place.
      pages: Math.max(countOf(run, 'dormantPages') ?? 0, page + 1),
      order: row.order,
      entries: row.entries,
    };
  },
});

// ── The presses ─────────────────────────────────────────────────────────────────────────────────

/**
 * **The dry run's `importRuns.start`, as the walk opens one** (`standing.runStandingRollover`): the
 * same kind, label, campaign id, scope and stage, so a run the press opened reads exactly as one the
 * walk opened itself. Kept beside the walk's by a test (`machineryRollovers.test.ts`).
 */
export function dryRunStartArgs(season: number) {
  return {
    kind: 'standing_rollover' as const,
    label: `standing rollover into ${season} (dry)`,
    campaignId: rolloverCampaignId(season, false),
    deployment: process.env.CONVEX_CLOUD_URL ?? 'unknown',
    isProd: isProdDeployment(),
    scope: { pass: 'rollover' as const, complete: true },
    stages: [
      {
        name: 'rollover',
        detail: `demoteInactiveBodies — active bodies with nothing in the last ${INACTIVE_SEASONS} seasons and no boost, favorite or saved put-in become dormant`,
      },
    ],
  };
}

/** Whether a standing walk is going: `running` and its last beat (else its start) inside the stale bound. */
function walkIsGoing(run: ImportRun | null, now: number): boolean {
  return (
    run !== null &&
    run.status === 'running' &&
    now - (run.progressAt ?? run.startedAt) < STANDING_STALE_MS
  );
}

/**
 * Why *Dry run now* is refused at `now`, or `null`: inside 1–14 July; a dry run into `next` (or this
 * season's July pass) going; the newest dry run into `next` succeeded within the cooldown.
 */
async function dryRunRefusal(ctx: MutationCtx, now: number, next: number): Promise<string | null> {
  if (standingWindow(now).inWindow) return ROLLOVER_REFUSALS.dryRunInWindow;
  const dry = await newestWalk(ctx, next, false);
  if (walkIsGoing(dry, now) || walkIsGoing(await newestWalk(ctx, seasonOf(now), true), now)) {
    return ROLLOVER_REFUSALS.dryRunRunning;
  }
  if (
    dry !== null &&
    dry.status === 'succeeded' &&
    dry.finishedAt !== undefined &&
    now - dry.finishedAt < DRY_RUN_COOLDOWN_MS
  ) {
    return ROLLOVER_REFUSALS.dryRunRecent;
  }
  return null;
}

export const dryRunStanding = mutation({
  args: {},
  /** The dry run's record and the season it previews (the coming July's). */
  returns: v.object({ runId: v.id('importRuns'), season: v.number() }),
  handler: async (ctx) => {
    const me = await requireCapability(ctx, 'machinery.rollovers');
    const now = Date.now();
    const { next } = rolloverCountdown(now);
    const refusal = await dryRunRefusal(ctx, now, next);
    if (refusal !== null) throw new ConvexError(refusal);
    // The press opens the run, in its own transaction: a second press landing beside this one read
    // the same campaign range, so it conflicts, retries, and reads this row running — one run.
    const runId: Id<'importRuns'> = await ctx.runMutation(
      internal.importRuns.start,
      dryRunStartArgs(next),
    );
    await writeAudit(ctx, {
      actorId: me._id,
      action: 'dry_run_rollover',
      targetType: 'cronJob',
      targetId: ROLLOVER_STANDING_JOB,
      reason: composed`Started a dry run of next July's standing pass`,
      // Counts only: the season it previews.
      metadata: { season: next },
      createdAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.standing.runStandingRollover, {
      season: next,
      apply: false,
      runId,
    });
    return { runId, season: next };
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
    const me = await requireCapability(ctx, 'machinery.rollovers');
    const now = Date.now();
    const season = seasonOf(now);
    // Never `begin`: a pass that doesn't exist is the window tick's (or `startNow`'s) to start.
    if ((await passOf(ctx, season)) === null) {
      throw new ConvexError(ROLLOVER_REFUSALS.passNotStopped);
    }
    // The July path's one gate decides the rest (`corpusPasses.rollover`, its run's liveness by
    // `passRunLiveness`): a `computing` pass whose run stopped, closed or has none on record resumes;
    // `busy` (its run live) and `none` (open, done, ended) wrote nothing and are refused.
    const { action } = await rollover(ctx, now, { trigger: 'manual', ignoreWindow: true });
    if (action !== 'restart' && action !== 'beginOpening' && action !== 'resumeOpening') {
      throw new ConvexError(ROLLOVER_REFUSALS.passNotStopped);
    }
    await writeAudit(ctx, {
      actorId: me._id,
      action: 'resume_rollover_pass',
      targetType: 'cronJob',
      targetId: ROLLOVER_RECURRENCE_JOB,
      reason: composed`Resumed this season's stopped hazard recurrence pass`,
      metadata: { season, action },
      createdAt: now,
    });
    return { action, season };
  },
});
