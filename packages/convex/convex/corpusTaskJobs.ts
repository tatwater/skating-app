/**
 * **The Corpus tasks: the backfill and the drift repair** (B01-7a). The tasks themselves are written
 * by `lib/corpusTasks.ts` beside every write that changes a body's questions; this module files them
 * for bodies written before the hooks (the backfill) and re-derives them on a slow walk (the repair).
 *
 * **Every pass is bounded on bytes as well as rows, and never wedges** (the Inbox's shape,
 * `inboxItems.ts`): a pass sizes its page by the `ReadBudget` — each body its worst case plus a whole
 * item's work ({@link ITEM_BYTES}) — and runs each body as its own nested transaction under
 * {@link ITEM_LIMITS} (`runIsolated`), so Convex itself holds the item to its bytes. A body that
 * throws, or reads past its limits, rolls back alone, is recorded in `jobFailures` (keyed by the job
 * and the body id, its error class, never its contents) and stepped past; the cursor always moves to
 * the page's end. The backfill's failures are retried by the repair's passes, and counted on
 * Machinery until they go through.
 *
 *   pnpm convex run corpusTaskJobs:backfill '{}'          # resumable; '{"restart":true}' re-runs it
 *   pnpm convex run corpusTaskJobs:repair '{"dryRun":true}'   # what one pass would fix; writes nothing
 */

import {
  CORPUS_TASK_ROW_LANES,
  type CorpusDriftKey,
  type CronReport,
  cronReportOf,
  isPassTaskKind,
  LISTS_COUNTS,
  REVIEW_REASONS,
  type ReviewReason,
  SCOPE_ALL,
} from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import { measureBayImpl } from './lib/bayHolders';
import { syncBodyNameKeys } from './lib/bodyNameKeys';
import { pairFieldsOf } from './lib/corpusTaskKinds/pairs';
import {
  bayTaskDrift,
  bodyTaskDrift,
  CORPUS_TASK_LANES_6A,
  type CorpusDriftKind,
  laneCountDrift,
  passTaskDrift,
  repairBayTasks,
  repairBodyTasks,
  repairLaneCounts,
  repairPassTask,
} from './lib/corpusTaskRepair';
import {
  corpusTaskBatch,
  goneBecause,
  reasonRankKey,
  syncBodyTasks,
  syncSubAreaTask,
} from './lib/corpusTasks';
import {
  placeNameCountDrift,
  placeNameSearchText,
  repairPlaceNameCount,
  writePlaceName,
  writePlaceNameCount,
} from './lib/placeNameRows';
import { ReadBudget, ROW_MAX, TX_BUDGET, traced } from './lib/readBudget';
import {
  affords,
  asItem,
  clearFailure,
  type ItemBudget,
  type Limits,
  MiB,
  recordFailure,
  runIsolated,
} from './lib/recurringWork';
import { literals } from './lib/validators';
import {
  type DedupFlagEvidence,
  holdsDuplicateSettle,
  MAX_DUPLICATE_OF,
  type PartnerIds,
  resolvePartner,
  stampResolvedPair,
} from './waterBodies';

/** What one body's sync may read and write — its nested transaction's own limits. */
export const ITEM_LIMITS: Limits = {
  bytesRead: 2 * MiB,
  documentsRead: 200,
  databaseQueries: 32,
  documentsWritten: 48,
};
/** A body's bytes, as a pass plans them. */
export const ITEM_BYTES = ITEM_LIMITS.bytesRead;
/** What one item costs a pass, and what the pass keeps back past it (the outcome's record). */
const ITEM: ItemBudget = {
  limits: ITEM_LIMITS,
  reserve: { bytesRead: MiB / 4, documentsRead: 20, databaseQueries: 8, documentsWritten: 8 },
};

/** What one lane's count check may read and write: every open task in the lane, and its rows. */
export const COUNT_LIMITS: Limits = {
  bytesRead: 8 * MiB,
  documentsRead: 10_200,
  databaseQueries: 16,
  documentsWritten: 128,
};
const COUNT_ITEM: ItemBudget = { limits: COUNT_LIMITS, reserve: ITEM.reserve };

/** Bodies a backfill pass reads at most; the budget may take fewer. */
export const BACKFILL_PAGE = 40;
/** Open tasks a repair pass re-checks at most, and bodies its lap reads at most. */
export const REPAIR_PAGE = 8;
/** Backfill failures a repair pass retries. */
export const RETRY_PAGE = 3;

/** The duplicate flags a body's pairs are filed from, walked after the reasons (B01-7b). */
const FLAGGED_STATUSES = ['near_certain', 'suspected_duplicate'] as const;

/**
 * The re-fit phases (B01-7c): every bay under review, through each review outcome
 * (`by_mouth_review`, `eq`) and a stale mouth (`by_mouth_stale`, `gt('')` — the field is optional, so
 * the index isn't sparse and a bare range would walk every bay without one). A bay both re-fitted and
 * stale is synced twice, idempotently.
 */
const REFIT_PHASES = ['refit:kept', 'refit:refitted', 'refit:stale'] as const;

/**
 * The phases of a walk over every body with a question: one per review reason, each through the
 * body's primary reason (`by_review_reason`) — so every body with any reason is met once, and the
 * sync files every reason it carries — then one per duplicate flag (`by_dedup_status`, B01-7b): a
 * body flagged with no reason (D36's match-on-create, the import's catalog-id flags) files its pairs
 * there. A body met in both is synced twice, idempotently. Then the bays under review (B01-7c), each
 * synced by its own sync: its re-fit task is never its lake's.
 */
export const BODY_PHASES: readonly string[] = [
  ...REVIEW_REASONS.map((r) => `reason:${r}`),
  ...FLAGGED_STATUSES.map((s) => `dedup:${s}`),
  ...REFIT_PHASES,
];

/** Whether a phase walks bays under review rather than bodies (B01-7c). */
export function isRefitPhase(phase: string): boolean {
  return (REFIT_PHASES as readonly string[]).includes(phase);
}

/** One page of the bays a re-fit phase walks. The pass's one `paginate`. */
function bayPage(ctx: QueryCtx, phase: string, cursor: string | null, n: number) {
  if (phase === 'refit:stale') {
    return ctx.db
      .query('waterBodySubAreas')
      .withIndex('by_mouth_stale', (q) => q.gt('mouthStale', ''))
      .paginate({ cursor, numItems: n });
  }
  const outcome = phase === 'refit:kept' ? 'kept' : 'refitted';
  return ctx.db
    .query('waterBodySubAreas')
    .withIndex('by_mouth_review', (q) => q.eq('mouthReview.outcome', outcome))
    .paginate({ cursor, numItems: n });
}

/** One page of the bodies the phase walks. The pass's one `paginate`. */
function bodyPage(ctx: QueryCtx, phase: string, cursor: string | null, n: number) {
  if (phase.startsWith('dedup:')) {
    const status = phase.slice('dedup:'.length) as (typeof FLAGGED_STATUSES)[number];
    return ctx.db
      .query('waterBodies')
      .withIndex('by_dedup_status', (q) => q.eq('dedupStatus', status))
      .paginate({ cursor, numItems: n });
  }
  const reason = phase.slice('reason:'.length) as ReviewReason;
  return ctx.db
    .query('waterBodies')
    .withIndex('by_review_reason', (q) => q.eq('reviewReason', reason))
    .paginate({ cursor, numItems: n });
}

/** Where a walk goes after a page: on in its phase, to the next phase, or done. */
function advance(
  phase: string,
  page: { isDone: boolean; continueCursor: string },
): { phase: string; cursor: string | null; done: boolean } {
  const index = Math.max(0, BODY_PHASES.indexOf(phase));
  if (!page.isDone) return { phase, cursor: page.continueCursor, done: false };
  const next = BODY_PHASES[index + 1];
  return next === undefined
    ? { phase: BODY_PHASES[0] as string, cursor: null, done: true }
    : { phase: next, cursor: null, done: false };
}

/** How many bodies a pass takes: each its worst case plus an item's work, at least one. */
function bodiesFor(budget: ReadBudget, cap: number): number {
  return Math.max(1, budget.rows('waterBody', cap, 0, ROW_MAX.waterBody + ITEM_BYTES));
}

/**
 * What reading a page of `n` bodies costs at its worst, with one body's whole item after it (so a
 * page read is never paid for with nothing left to visit) and the item's reserve past that.
 */
function lapPageBudget(n: number): ItemBudget {
  return {
    limits: {
      bytesRead: n * ROW_MAX.waterBody + ITEM_LIMITS.bytesRead,
      documentsRead: n + ITEM_LIMITS.documentsRead,
      databaseQueries: 1 + ITEM_LIMITS.databaseQueries,
      documentsWritten: ITEM_LIMITS.documentsWritten,
    },
    reserve: ITEM.reserve,
  };
}

/**
 * **The most of `planned` bodies whose page the transaction can still read**, from its live metrics
 * ({@link affords} over {@link lapPageBudget}) — 0 when not even one fits. The plan's `ReadBudget`
 * can't see what the nested items before the page really read (an open task's body near 1 MiB is
 * charged to this transaction, not to the plan), so a page sized by it alone can pass the limit.
 */
async function pageThatFits(ctx: QueryCtx, planned: number): Promise<number> {
  for (let n = planned; n > 0; n--) {
    if (await affords(ctx, lapPageBudget(n))) return n;
  }
  return 0;
}

/** One body's tasks synced from its fields, as its own transaction (the backfill's and the retry's). */
export const syncOne = internalMutation({
  args: { waterBodyId: v.id('waterBodies') },
  handler: (ctx, { waterBodyId }) => asItem(waterBodyId, () => syncBodyTasks(ctx, waterBodyId)),
});

/** One bay's re-fit synced from its review, as its own transaction (B01-7c: the backfill's, the retry's). */
export const syncBayOne = internalMutation({
  args: { subAreaId: v.id('waterBodySubAreas') },
  handler: (ctx, { subAreaId }) => asItem(subAreaId, () => syncSubAreaTask(ctx, subAreaId)),
});

/**
 * One bay's re-fit repaired (or, with `dryRun`, only checked), as its own transaction (B01-7c): its
 * visited open task (`taskId`) moved to the back of the walk, fixed or not.
 */
export const repairBayOne = internalMutation({
  args: {
    subAreaId: v.id('waterBodySubAreas'),
    taskId: v.optional(v.id('corpusTasks')),
    dryRun: v.optional(v.boolean()),
  },
  handler: (ctx, { subAreaId, taskId, dryRun }) =>
    asItem(subAreaId, async (): Promise<{ fixed: number; kinds: CorpusDriftKind[] }> => {
      if (dryRun === true) return { fixed: 0, kinds: await bayTaskDrift(ctx, subAreaId) };
      const now = Date.now();
      const result = await repairBayTasks(ctx, subAreaId, now);
      if (taskId !== undefined) {
        const task = await ctx.db.get(taskId);
        if (task?.status === 'open') await ctx.db.patch(taskId, { refreshedAt: now });
      }
      return result;
    }),
});

// ── The orphan bays' measure (B01-7b, D322, GR9) ──────────────────────────────────────────────────────

/**
 * **One orphan bay's holders measured and stored** (`lib/bayHolders`), with the outline they were
 * measured against, and its task re-synced (out of *not recorded*). Scheduled by the sync when it files
 * or refreshes an orphan bay's task whose holders are absent or were measured against another outline,
 * and by {@link measureBays} after a campaign. Never inside an import batch. Idempotent: a bay already
 * measured against its outline is skipped, unless `force` (a campaign may have moved a holder's).
 *
 *   pnpm convex run corpusTaskJobs:measureBay '{"waterBodyId":"…"}'
 */
export const measureBay = internalMutation({
  args: { waterBodyId: v.id('waterBodies'), force: v.optional(v.boolean()) },
  handler: (ctx, { waterBodyId, force }) =>
    traced('corpusTaskJobs:measureBay', { waterBodyId }, () =>
      measureBayImpl(ctx, waterBodyId, force === true ? { force } : {}),
    ),
});

/** Open orphan bays one {@link measureBays} pass schedules a measure for. */
export const MEASURE_PAGE = 10;
/** The gap between two scheduled measures: a few a minute, never a burst over the large lakes. */
export const MEASURE_SPACING_MS = 15_000;

/**
 * **Every open orphan bay re-measured, a few a minute** — after a campaign, which may have moved the
 * outlines around a bay as well as its own. A pass reads a page of the lane's open tasks (one
 * `.paginate()`), schedules each bay's {@link measureBay} spaced {@link MEASURE_SPACING_MS} apart, and
 * schedules the next pass after the last of them, until the lane is done. `force: false` measures only
 * the bays that owe one (the sync's rule). Its run row (`measureBays`) holds where it stands;
 * `restart` begins again.
 *
 *   pnpm convex run corpusTaskJobs:measureBays '{"restart":true}'
 */
export const measureBays = internalMutation({
  args: {
    restart: v.optional(v.boolean()),
    force: v.optional(v.boolean()),
    pageCap: v.optional(v.number()),
  },
  handler: (ctx, args) =>
    traced('corpusTaskJobs:measureBays', args, async () => {
      const now = Date.now();
      let run = await ctx.db
        .query('corpusTaskJobRuns')
        .withIndex('by_job', (q) => q.eq('job', 'measureBays'))
        .first();
      if (run === null || args.restart === true) {
        const fresh = {
          job: 'measureBays' as const,
          phase: 'open',
          cursor: null,
          done: false,
          startedAt: now,
          updatedAt: now,
        };
        if (run === null) await ctx.db.insert('corpusTaskJobRuns', fresh);
        else await ctx.db.patch(run._id, fresh);
        run = await ctx.db
          .query('corpusTaskJobRuns')
          .withIndex('by_job', (q) => q.eq('job', 'measureBays'))
          .first();
      }
      if (run === null) throw new Error('corpusTaskJobs:measureBays: the run row did not save');
      if (run.done) return { scheduled: 0, done: true };
      const page = await ctx.db
        .query('corpusTasks')
        .withIndex('by_status_lane_rank', (q) => q.eq('status', 'open').eq('lane', 'orphanBays'))
        .paginate({ cursor: run.cursor, numItems: args.pageCap ?? MEASURE_PAGE });
      const force = args.force !== false;
      let scheduled = 0;
      for (const task of page.page) {
        await ctx.scheduler.runAfter(
          scheduled * MEASURE_SPACING_MS,
          internal.corpusTaskJobs.measureBay,
          {
            waterBodyId: task.waterBodyId,
            ...(force ? { force } : {}),
          },
        );
        scheduled++;
      }
      await ctx.db.patch(run._id, {
        cursor: page.isDone ? null : page.continueCursor,
        done: page.isDone,
        updatedAt: now,
      });
      if (!page.isDone) {
        await ctx.scheduler.runAfter(
          scheduled * MEASURE_SPACING_MS,
          internal.corpusTaskJobs.measureBays,
          {
            ...(args.force !== undefined ? { force: args.force } : {}),
            ...(args.pageCap !== undefined ? { pageCap: args.pageCap } : {}),
          },
        );
      }
      return { scheduled, done: page.isDone };
    }),
});

/**
 * One body repaired (or, with `dryRun`, only checked), as its own transaction: what it fixed and the
 * kinds of drift. A visited open task (`taskId`) is moved to the back of the walk, fixed or not, so
 * the walk never re-reads one head forever.
 */
export const repairOne = internalMutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    taskId: v.optional(v.id('corpusTasks')),
    dryRun: v.optional(v.boolean()),
  },
  handler: (ctx, { waterBodyId, taskId, dryRun }) =>
    asItem(waterBodyId, async (): Promise<{ fixed: number; kinds: CorpusDriftKind[] }> => {
      if (dryRun === true) return { fixed: 0, kinds: await bodyTaskDrift(ctx, waterBodyId) };
      const now = Date.now();
      const result = await repairBodyTasks(ctx, waterBodyId, now);
      if (taskId !== undefined) {
        const task = await ctx.db.get(taskId);
        if (task?.status === 'open') await ctx.db.patch(taskId, { refreshedAt: now });
      }
      return result;
    }),
});

/**
 * Open tasks one `rankDrift` page reads. Each reads its body, a pair both, read once a page by id —
 * whole rows, outlines and all, and the index serves the most prominent (largest) lakes first, so a
 * page is up to 200 full bodies: the most `corpusStats` pages through the byte cap.
 */
const RANK_DRIFT_PAGE = 100;

/**
 * **Which open tasks rank by a score their body no longer has** (B01-7b) — the check the campaign's
 * last pass ends on, so its log says the queues are in order. A page of open tasks (`by_status_lane_
 * rank`, every lane but the pass's, whose rank is their subject's), each held to the rank its body's stored score gives it now (a reason task's
 * `reasonRankKey`, a pair's `pairFieldsOf`); returns the bodies of those that don't, for
 * `repairOne`. A read, paged by `cursor`.
 */
export const rankDrift = internalQuery({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query('corpusTasks')
      .withIndex('by_status_lane_rank', (q) => q.eq('status', 'open'))
      .paginate({ cursor: cursor ?? null, numItems: RANK_DRIFT_PAGE });
    const bodies = new Map<string, Doc<'waterBodies'> | null>();
    const body = async (id: Id<'waterBodies'>) => {
      if (!bodies.has(id)) bodies.set(id, await ctx.db.get(id));
      return bodies.get(id) ?? null;
    };
    const stale: Id<'waterBodies'>[] = [];
    for (const task of page.page) {
      // A pass task ranks by its pattern's or pin's priority, never its body's score (B01-7d).
      if (isPassTaskKind(task.kind)) continue;
      const a = await body(task.waterBodyId);
      if (a === null) continue;
      let want: number;
      if (task.kind === 'pair' && task.pairedWaterBodyId !== undefined) {
        const b = await body(task.pairedWaterBodyId);
        if (b === null) continue;
        want = pairFieldsOf(a, b).rankKey;
      } else {
        want = reasonRankKey(a.displayScore);
      }
      if (want !== task.rankKey && !stale.includes(task.waterBodyId)) stale.push(task.waterBodyId);
    }
    return { checked: page.page.length, stale, cursor: page.continueCursor, isDone: page.isDone };
  },
});

/**
 * One pass task repaired against its subject (or, with `dryRun`, only checked), as its own transaction
 * (B01-7d, GR36): the drift repair's pass lap. Moved to the back of the walk, fixed or not.
 */
export const repairPassOne = internalMutation({
  args: { taskId: v.id('corpusTasks'), dryRun: v.optional(v.boolean()) },
  handler: (ctx, { taskId, dryRun }) =>
    asItem(taskId, async (): Promise<{ fixed: number; kinds: CorpusDriftKind[] }> => {
      if (dryRun === true) return { fixed: 0, kinds: await passTaskDrift(ctx, taskId) };
      const now = Date.now();
      const result = await repairPassTask(ctx, taskId, now);
      const task = await ctx.db.get(taskId);
      if (task?.status === 'open') await ctx.db.patch(taskId, { refreshedAt: now });
      return result;
    }),
});

/** One lane's counts recounted (or, with `dryRun`, only checked), as its own transaction. */
export const repairCountsOne = internalMutation({
  // A task lane only (B01-7c, GR23): Place names' count is its own table's, recounted by its own lap.
  args: { lane: literals(CORPUS_TASK_ROW_LANES), dryRun: v.optional(v.boolean()) },
  handler: (ctx, { lane, dryRun }) =>
    asItem(`counts:${lane}`, async () =>
      dryRun === true ? (await laneCountDrift(ctx, lane)).length : repairLaneCounts(ctx, lane),
    ),
});

/** Place names' count recounted (or, with `dryRun`, only checked) from its open rows (B01-7c). */
export const repairPlaceNameCountOne = internalMutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: (ctx, { dryRun }) =>
    asItem('counts:placeNames', async () => {
      if (dryRun !== true) return repairPlaceNameCount(ctx);
      const drift = await placeNameCountDrift(ctx);
      return drift.stored === drift.tally ? 0 : 1;
    }),
});

/** Place names one {@link placeNameCount} pass reads (small rows: names, spellings, ids). */
export const PLACE_NAME_COUNT_PAGE = 500;

/** The running tally a {@link placeNameCount} walk keeps in its run row's `phase`. */
const tallyOf = (phase: string): number => {
  const n = Number(phase.startsWith('tally:') ? phase.slice('tally:'.length) : '0');
  return Number.isInteger(n) && n >= 0 ? n : 0;
};

/**
 * **Place names' count and search text, backfilled** (B01-7c, GR26): a paged walk over every place
 * name (one `.paginate()` a pass), each row's `searchText` stamped where it is missing or stale
 * (through `writePlaceName`, the one writer), the open ones tallied in the run row
 * (`placeNameCount`, its `phase` the running tally); the last page writes `open:placeNames`. Begun by
 * the backfill; a write that moves a status meanwhile is caught by the repair's recount. Idempotent.
 *
 *   pnpm convex run corpusTaskJobs:placeNameCount '{"restart":true}'
 */
export const placeNameCount = internalMutation({
  args: { restart: v.optional(v.boolean()), pageCap: v.optional(v.number()) },
  handler: (ctx, args) =>
    traced('corpusTaskJobs:placeNameCount', args, async () => {
      const now = Date.now();
      const find = () =>
        ctx.db
          .query('corpusTaskJobRuns')
          .withIndex('by_job', (q) => q.eq('job', 'placeNameCount'))
          .first();
      let run = await find();
      if (run === null || args.restart === true) {
        const fresh = {
          job: 'placeNameCount' as const,
          phase: 'tally:0',
          cursor: null,
          done: false,
          startedAt: now,
          updatedAt: now,
        };
        if (run === null) await ctx.db.insert('corpusTaskJobRuns', fresh);
        else await ctx.db.patch(run._id, fresh);
        run = await find();
      }
      if (run === null) throw new Error('corpusTaskJobs:placeNameCount: the run row did not save');
      if (run.done) return { read: 0, stamped: 0, open: tallyOf(run.phase), done: true };
      const page = await ctx.db
        .query('corpusPlaceNames')
        .paginate({ cursor: run.cursor, numItems: args.pageCap ?? PLACE_NAME_COUNT_PAGE });
      let open = tallyOf(run.phase);
      let stamped = 0;
      for (const row of page.page) {
        if (row.status === 'open') open++;
        if (row.searchText !== placeNameSearchText(row)) {
          await writePlaceName(ctx, row, {});
          stamped++;
        }
      }
      if (page.isDone) await writePlaceNameCount(ctx, open);
      await ctx.db.patch(run._id, {
        phase: `tally:${open}`,
        cursor: page.isDone ? null : page.continueCursor,
        done: page.isDone,
        updatedAt: now,
      });
      if (!page.isDone) {
        await ctx.scheduler.runAfter(0, internal.corpusTaskJobs.placeNameCount, {
          ...(args.pageCap !== undefined ? { pageCap: args.pageCap } : {}),
        });
      }
      return { read: page.page.length, stamped, open, done: page.isDone };
    }),
});

/** Library rows one {@link nameKeys} pass reads (small rows: names, aliases, states). */
export const NAME_KEYS_PAGE = 200;

/** The keys a {@link nameKeys} item would write, as its own transaction. */
export const nameKeysOne = internalMutation({
  args: { waterBodyId: v.id('waterBodies'), dryRun: v.boolean() },
  handler: (ctx, { waterBodyId, dryRun }) =>
    asItem(waterBodyId, async () => {
      const row = await ctx.db
        .query('bodyLibraryRows')
        .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId).eq('scope', SCOPE_ALL))
        .first();
      return syncBodyNameKeys(ctx, waterBodyId, row, { dryRun });
    }),
});

/**
 * **The bodies' folded name keys, backfilled** (B01-7c, D325 amended) — **dry unless `dryRun:
 * false`**: a paged walk over every body's library row (one `.paginate()` a pass), each body's keys
 * set from it through the one writer (`syncBodyNameKeys`), each as its own transaction; a body that
 * fails is owed in `jobFailures` (`nameKeysBackfill`) and the walk goes on. A wet walk's run row
 * (`nameKeys`) says when it is done, and until then — or while a body is owed — the namesake read
 * says it can't tell. Begun, wet, by the corpus tasks' backfill; a restart retries what was owed.
 * Idempotent: a body whose keys agree writes nothing.
 *
 *   pnpm convex run corpusTaskJobs:nameKeys '{"restart":true}'                  (dry: counts only)
 *   pnpm convex run corpusTaskJobs:nameKeys '{"restart":true,"dryRun":false}'
 */
export const nameKeys = internalMutation({
  args: {
    restart: v.optional(v.boolean()),
    dryRun: v.optional(v.boolean()),
    cursor: v.optional(v.union(v.string(), v.null())),
    pageCap: v.optional(v.number()),
  },
  handler: (ctx, args) =>
    traced('corpusTaskJobs:nameKeys', args, async () => {
      const now = Date.now();
      const dryRun = args.dryRun !== false;
      // A dry walk carries its own place in its args and never touches the run row.
      let cursor: string | null = args.cursor ?? null;
      let run: Doc<'corpusTaskJobRuns'> | null = null;
      if (!dryRun) {
        run = await runRow(ctx, 'nameKeys');
        if (run === null || args.restart === true) run = await freshRow(ctx, 'nameKeys', run, now);
        if (run.done) return { read: 0, inserted: 0, deleted: 0, failed: 0, done: true };
        cursor = run.cursor;
      }
      const page = await ctx.db
        .query('bodyLibraryRows')
        .withIndex('by_scope_name', (q) => q.eq('scope', SCOPE_ALL))
        .paginate({ cursor, numItems: args.pageCap ?? NAME_KEYS_PAGE });
      let inserted = 0;
      let deleted = 0;
      let failed = 0;
      for (const row of page.page) {
        const result = await runIsolated<{ inserted: number; deleted: number }>(
          ctx,
          internal.corpusTaskJobs.nameKeysOne,
          { waterBodyId: row.waterBodyId, dryRun },
          ITEM_LIMITS,
        );
        if (result.ok) {
          inserted += result.value.inserted;
          deleted += result.value.deleted;
          if (!dryRun) await clearFailure(ctx, 'nameKeysBackfill', row.waterBodyId);
        } else {
          failed++;
          if (!dryRun) {
            await recordFailure(ctx, 'nameKeysBackfill', row.waterBodyId, result.errorClass, now);
          }
        }
      }
      const next = page.isDone ? null : page.continueCursor;
      if (run !== null) {
        await ctx.db.patch(run._id, { cursor: next, done: page.isDone, updatedAt: now });
      }
      if (!page.isDone) {
        await ctx.scheduler.runAfter(0, internal.corpusTaskJobs.nameKeys, {
          dryRun,
          ...(dryRun ? { cursor: next } : {}),
          ...(args.pageCap !== undefined ? { pageCap: args.pageCap } : {}),
        });
      }
      return { read: page.page.length, inserted, deleted, failed, done: page.isDone };
    }),
});

export { corpusTasksPending } from './lib/corpusTasks';

const passArgs = {
  /** Test seams: a smaller page, and a smaller budget (a pass ends early, then reschedules). */
  pageCap: v.optional(v.number()),
  budgetBytes: v.optional(v.number()),
};

async function runRow(ctx: QueryCtx, job: 'backfill' | 'repair' | 'nameKeys') {
  return ctx.db
    .query('corpusTaskJobRuns')
    .withIndex('by_job', (q) => q.eq('job', job))
    .first();
}

/** The job's run row, made fresh (first run, `restart`, or a lap begun again). */
async function freshRow(
  ctx: MutationCtx,
  job: 'backfill' | 'repair' | 'nameKeys',
  row: Doc<'corpusTaskJobRuns'> | null,
  now: number,
): Promise<Doc<'corpusTaskJobRuns'>> {
  const fresh = {
    job,
    phase: BODY_PHASES[0] as string,
    cursor: null,
    done: false,
    startedAt: now,
    updatedAt: now,
  };
  if (row === null) await ctx.db.insert('corpusTaskJobRuns', fresh);
  else await ctx.db.patch(row._id, fresh);
  const saved = await runRow(ctx, job);
  if (saved === null) throw new Error(`corpusTaskJobs:${job}: the run row did not save`);
  return saved;
}

/**
 * The backfill, a pass at a time: one page of the current phase's bodies, each its own transaction,
 * then the cursor to the page's end and the next pass scheduled — until the last phase is done and
 * the reads stop answering `pending`. Idempotent from any cursor: a sync of a body already filed
 * changes nothing.
 */
export const backfill = internalMutation({
  args: { restart: v.optional(v.boolean()), ...passArgs },
  handler: (ctx, args) => traced('corpusTaskJobs:backfill', args, () => backfillPass(ctx, args)),
});

async function backfillPass(
  ctx: MutationCtx,
  args: { restart?: boolean; pageCap?: number; budgetBytes?: number },
): Promise<{ phase: string; read: number; failed: number; done: boolean }> {
  const now = Date.now();
  let run = await runRow(ctx, 'backfill');
  if (run === null || args.restart === true) {
    run = await freshRow(ctx, 'backfill', run, now);
    // Place names' count and search text (B01-7c, GR26): their own paged walk, begun with the backfill.
    await ctx.scheduler.runAfter(0, internal.corpusTaskJobs.placeNameCount, { restart: true });
    // The bodies' folded name keys (B01-7c, D325 amended): theirs too, written.
    await ctx.scheduler.runAfter(0, internal.corpusTaskJobs.nameKeys, {
      restart: true,
      dryRun: false,
    });
  }
  if (run.done) return { phase: run.phase, read: 0, failed: 0, done: true };
  const phase = BODY_PHASES.includes(run.phase) ? run.phase : (BODY_PHASES[0] as string);
  const cursor = phase === run.phase ? run.cursor : null;
  const budget = new ReadBudget(args.budgetBytes ?? TX_BUDGET);
  const n = bodiesFor(budget, args.pageCap ?? BACKFILL_PAGE);
  // The page is charged at its worst (a bay is charged as a body: its outline is uncapped too); the
  // items' own reads are their nested transactions'.
  const page = isRefitPhase(phase)
    ? await budget.page('waterBody', n, (k) => bayPage(ctx, phase, cursor, k))
    : await budget.page('waterBody', n, (k) => bodyPage(ctx, phase, cursor, k));
  let failed = 0;
  const bays = isRefitPhase(phase);
  for (const row of page.page) {
    const result = bays
      ? await runIsolated<unknown>(
          ctx,
          internal.corpusTaskJobs.syncBayOne,
          { subAreaId: row._id as Id<'waterBodySubAreas'> },
          ITEM_LIMITS,
        )
      : await runIsolated<unknown>(
          ctx,
          internal.corpusTaskJobs.syncOne,
          { waterBodyId: row._id as Id<'waterBodies'> },
          ITEM_LIMITS,
        );
    if (result.ok) await clearFailure(ctx, 'corpusTaskBackfill', row._id);
    else {
      failed++;
      await recordFailure(ctx, 'corpusTaskBackfill', row._id, result.errorClass, now);
    }
  }
  const next = advance(phase, page);
  await ctx.db.patch(run._id, { ...next, updatedAt: now });
  if (!next.done) {
    await ctx.scheduler.runAfter(0, internal.corpusTaskJobs.backfill, {
      ...(args.pageCap !== undefined ? { pageCap: args.pageCap } : {}),
      ...(args.budgetBytes !== undefined ? { budgetBytes: args.budgetBytes } : {}),
    });
  }
  return { phase, read: page.page.length, failed, done: next.done };
}

/** What one repair pass did (or, dry, would do). */
export type RepairAnswer = {
  dryRun: boolean;
  /** Open tasks whose bodies were re-checked, oldest refresh first. */
  checked: number;
  /** Bodies the lap re-checked, and where it stands after them. */
  lapped: number;
  lap: { phase: string; cursor: string | null; done: boolean };
  /** Rows fixed (0 on a dry run), and the drift found by kind (bodies; lanes for `counts`). */
  fixed: number;
  drift: Partial<Record<CorpusDriftKind, number>>;
  /** Items that threw or read past their limits (recorded, unless dry). */
  failed: number;
  /** Backfill failures retried (none on a dry run). */
  retried: number;
  /** Retried backfill failures that went through. */
  freed: number;
  /**
   * The Lists page's report (not on a dry run): a run only when it fixed a row, freed a failure, or
   * an item failed — a lap that finds every body current is a quiet tick.
   */
  cronReport?: CronReport;
};

/** The repair's drift kinds under the Lists report's keys (core's `CORPUS_DRIFT_KEYS`). */
export const CORPUS_DRIFT_REPORT_KEY: Readonly<Record<CorpusDriftKind, CorpusDriftKey>> = {
  task_without_question: 'orphanTask',
  question_without_task: 'missingTask',
  stale_facet: 'staleTask',
  pass_drift: 'passDrift',
  counts: 'laneCounts',
};

/** A repair answer's counts as the Lists report keeps them. */
export function corpusRepairCounts(answer: RepairAnswer): Record<string, number> {
  const counts: Record<string, number> = {
    checked: answer.checked,
    lapped: answer.lapped,
    fixed: answer.fixed,
    failed: answer.failed,
    retried: answer.retried,
    freed: answer.freed,
  };
  for (const [kind, key] of Object.entries(CORPUS_DRIFT_REPORT_KEY)) {
    counts[key] = answer.drift[kind as CorpusDriftKind] ?? 0;
  }
  return counts;
}

/**
 * **The drift repair** (the cron, hourly since D465): the oldest-refreshed open tasks' bodies, a page
 * of the lap over every body with a question, and each lane's counts — each its own transaction, a
 * failure recorded and stepped past — then a few of the backfill's failures retried.
 *
 * **`dryRun`**: every check, no fix, no record, no lap moved — what this pass would fix. It reads the
 * lap from `lap` when given (the answer's `lap` is the next position), so a whole corpus can be read
 * dry, pass by pass, without the cron's position moving.
 */
export const repair = internalMutation({
  args: {
    ...passArgs,
    dryRun: v.optional(v.boolean()),
    lap: v.optional(v.object({ phase: v.string(), cursor: v.union(v.string(), v.null()) })),
  },
  handler: (ctx, args) => traced('corpusTaskJobs:repair', args, () => repairPass(ctx, args)),
});

async function repairPass(
  ctx: MutationCtx,
  args: {
    pageCap?: number;
    budgetBytes?: number;
    dryRun?: boolean;
    lap?: { phase: string; cursor: string | null };
  },
): Promise<RepairAnswer> {
  const now = Date.now();
  const dry = args.dryRun === true;
  const budget = new ReadBudget(args.budgetBytes ?? TX_BUDGET);
  const cap = args.pageCap ?? REPAIR_PAGE;
  const answer: RepairAnswer = {
    dryRun: dry,
    checked: 0,
    lapped: 0,
    lap: { phase: BODY_PHASES[0] as string, cursor: null, done: false },
    fixed: 0,
    drift: {},
    failed: 0,
    retried: 0,
    freed: 0,
  };
  const seen = new Set<string>();

  /**
   * One body through `repairOne`, or one bay through `repairBayOne` (B01-7c: a re-fit is its bay's):
   * its drift counted, its failure recorded (unless dry).
   */
  const visit = async (
    item:
      | { waterBodyId: Id<'waterBodies'> }
      | { subAreaId: Id<'waterBodySubAreas'> }
      | { passTaskId: Id<'corpusTasks'> },
    taskId?: Id<'corpusTasks'>,
  ) => {
    const key =
      'subAreaId' in item
        ? item.subAreaId
        : 'passTaskId' in item
          ? item.passTaskId
          : item.waterBodyId;
    seen.add(key);
    const extra = {
      ...(taskId !== undefined ? { taskId } : {}),
      ...(dry ? { dryRun: true } : {}),
    };
    const result =
      'passTaskId' in item
        ? await runIsolated<{ fixed: number; kinds: CorpusDriftKind[] }>(
            ctx,
            internal.corpusTaskJobs.repairPassOne,
            { taskId: item.passTaskId, ...(dry ? { dryRun: true } : {}) },
            ITEM_LIMITS,
          )
        : 'subAreaId' in item
          ? await runIsolated<{ fixed: number; kinds: CorpusDriftKind[] }>(
              ctx,
              internal.corpusTaskJobs.repairBayOne,
              { subAreaId: item.subAreaId, ...extra },
              ITEM_LIMITS,
            )
          : await runIsolated<{ fixed: number; kinds: CorpusDriftKind[] }>(
              ctx,
              internal.corpusTaskJobs.repairOne,
              { waterBodyId: item.waterBodyId, ...extra },
              ITEM_LIMITS,
            );
    if (result.ok) {
      answer.fixed += result.value.fixed;
      for (const k of result.value.kinds) answer.drift[k] = (answer.drift[k] ?? 0) + 1;
      if (!dry) await clearFailure(ctx, 'corpusTaskRepair', key);
      return;
    }
    answer.failed++;
    if (dry) return;
    await recordFailure(ctx, 'corpusTaskRepair', key, result.errorClass, now);
    // Its refresh rolled back with it: moved to the back here, so the walk goes on past it.
    if (taskId !== undefined) await ctx.db.patch(taskId, { refreshedAt: now });
  };

  // 1. The oldest-refreshed open tasks: a task whose question went, or whose tab moved, unhooked.
  const open = await budget.take('small', budget.rows('small', cap), (k) =>
    ctx.db
      .query('corpusTasks')
      .withIndex('by_refreshed_at', (q) => q.eq('status', 'open'))
      .take(k),
  );
  for (const task of open) {
    // Started only while the transaction can still pay an item's whole limits: a heavy body is never
    // starved into failing by the ones before it, and the rest wait for the next pass.
    if (!(await affords(ctx, ITEM))) break;
    answer.checked++;
    // A pass task is checked against its subject (B01-7d, GR36: the pass lap), never its lake.
    if (isPassTaskKind(task.kind)) {
      await visit({ passTaskId: task._id }, task._id);
      continue;
    }
    // A re-fit is checked against its bay (B01-7c), never its lake: the lake's sync never sees it.
    const bayId =
      task.kind === 'refit' ? ctx.db.normalizeId('waterBodySubAreas', task.subjectId) : null;
    const key = bayId ?? task.waterBodyId;
    if (seen.has(key)) {
      if (!dry) await ctx.db.patch(task._id, { refreshedAt: now });
      continue;
    }
    await visit(
      bayId !== null ? { subAreaId: bayId } : { waterBodyId: task.waterBodyId },
      task._id,
    );
  }

  // 2. A page of the lap over every body with a question: a question with no task is found only here.
  const row = await runRow(ctx, 'repair');
  let lapAt = args.lap ?? (row && !row.done ? { phase: row.phase, cursor: row.cursor } : null);
  if (lapAt === null || !BODY_PHASES.includes(lapAt.phase)) {
    lapAt = { phase: BODY_PHASES[0] as string, cursor: null };
  }
  const at = lapAt;
  // Sized by the plan, then held to what the transaction has really left after step 1's items: a
  // page that doesn't fit is skipped for this pass, and the lap stays where it was.
  const n = await pageThatFits(ctx, Math.min(cap, bodiesFor(budget, cap)));
  if (n === 0) {
    answer.lap = { ...at, done: false };
  } else {
    // The lap's re-fit phases walk the bays under review (B01-7c): a review with no task is found here.
    const bays = isRefitPhase(at.phase);
    const page = bays
      ? await budget.page('waterBody', n, (k) => bayPage(ctx, at.phase, at.cursor, k))
      : await budget.page('waterBody', n, (k) => bodyPage(ctx, at.phase, at.cursor, k));
    for (const row of page.page) {
      if (!(await affords(ctx, ITEM))) break;
      answer.lapped++;
      if (seen.has(row._id)) continue;
      await visit(
        bays
          ? { subAreaId: row._id as Id<'waterBodySubAreas'> }
          : { waterBodyId: row._id as Id<'waterBodies'> },
      );
    }
    // A lap cut short by the transaction resumes at the same page: the bodies it did are idempotent.
    const finished = answer.lapped === page.page.length;
    answer.lap = finished ? advance(at.phase, page) : { ...at, done: false };
  }
  if (!dry) {
    if (row === null || row.done) {
      const fresh = await freshRow(ctx, 'repair', row, now);
      await ctx.db.patch(fresh._id, { ...answer.lap, updatedAt: now });
    } else {
      await ctx.db.patch(row._id, { ...answer.lap, updatedAt: now });
    }
  }

  // 3. Each lane's counts against its open tasks.
  for (const lane of CORPUS_TASK_LANES_6A) {
    if (!(await affords(ctx, COUNT_ITEM))) break;
    const result = await runIsolated<number>(
      ctx,
      internal.corpusTaskJobs.repairCountsOne,
      { lane, ...(dry ? { dryRun: true } : {}) },
      COUNT_LIMITS,
    );
    if (result.ok) {
      if (result.value > 0) answer.drift.counts = (answer.drift.counts ?? 0) + 1;
      if (!dry) {
        answer.fixed += result.value;
        await clearFailure(ctx, 'corpusTaskRepair', `counts:${lane}`);
      }
    } else {
      answer.failed++;
      if (!dry) {
        await recordFailure(ctx, 'corpusTaskRepair', `counts:${lane}`, result.errorClass, now);
      }
    }
  }

  // 3b. Place names' count against its open rows (B01-7c, GR26): its own table, one transaction.
  if (await affords(ctx, COUNT_ITEM)) {
    const result = await runIsolated<number>(
      ctx,
      internal.corpusTaskJobs.repairPlaceNameCountOne,
      dry ? { dryRun: true } : {},
      COUNT_LIMITS,
    );
    if (result.ok) {
      if (result.value > 0) answer.drift.counts = (answer.drift.counts ?? 0) + 1;
      if (!dry) {
        answer.fixed += result.value;
        await clearFailure(ctx, 'corpusTaskRepair', 'counts:placeNames');
      }
    } else {
      answer.failed++;
      if (!dry) {
        await recordFailure(ctx, 'corpusTaskRepair', 'counts:placeNames', result.errorClass, now);
      }
    }
  }

  // 4. The backfill's failures, retried a few at a time until they go through (or park, by the rule)
  // — read past the parked ones by index (`eq(parkedAt, undefined)`, the equality the non-sparse
  // index answers), so parked rows never hold the head.
  if (!dry) {
    const owed = await budget.take('small', budget.rows('small', RETRY_PAGE), (k) =>
      ctx.db
        .query('jobFailures')
        .withIndex('by_job_parked', (q) =>
          q.eq('job', 'corpusTaskBackfill').eq('parkedAt', undefined),
        )
        .take(k),
    );
    for (const failure of owed) {
      if (!(await affords(ctx, ITEM))) break;
      // A body's failure, or a bay's from the re-fit phases (B01-7c).
      const id = ctx.db.normalizeId('waterBodies', failure.key);
      const bayId = id === null ? ctx.db.normalizeId('waterBodySubAreas', failure.key) : null;
      if (id === null && bayId === null) {
        await clearFailure(ctx, 'corpusTaskBackfill', failure.key);
        continue;
      }
      answer.retried++;
      const result =
        bayId !== null
          ? await runIsolated<unknown>(
              ctx,
              internal.corpusTaskJobs.syncBayOne,
              { subAreaId: bayId },
              ITEM_LIMITS,
            )
          : await runIsolated<unknown>(
              ctx,
              internal.corpusTaskJobs.syncOne,
              { waterBodyId: id as Id<'waterBodies'> },
              ITEM_LIMITS,
            );
      if (result.ok) {
        answer.freed++;
        await clearFailure(ctx, 'corpusTaskBackfill', failure.key);
      } else await recordFailure(ctx, 'corpusTaskBackfill', failure.key, result.errorClass, now);
    }
  }
  if (answer.fixed > 0) console.info(`corpusTaskJobs:repair: fixed ${answer.fixed} drifted row(s)`);
  if (!dry) {
    answer.cronReport = cronReportOf(
      LISTS_COUNTS['repair corpus tasks drift'],
      corpusRepairCounts(answer),
    );
  }
  return answer;
}

// ── The partner backfill (B01-7b, GR3, D320) ─────────────────────────────────────────────────────────

/** One half of a pair the merge found, as the CLI reads it off `master.ndjson`. */
const pairHalf = v.object({
  /** The record's name (`''` for an unnamed pond), for the report's unresolved list only. */
  name: v.string(),
  /** Every catalog id in the merged group (`sources`): one of them is the id the import stored. */
  ids: v.array(v.object({ source: literals(['osm', 'nhd', '3dhp'] as const), id: v.string() })),
});

/** Pairs a page of the backfill stamps at most; a test seam lowers it (`pageSize`). */
export const STAMP_PAGE = 25;
/** Unresolved halves a call names at most (the rest are counted). */
export const STAMP_UNRESOLVED_NAMED = 50;

/** What one call of `stampPartners` found (dry) or did (applied). */
export type StampAnswer = {
  dryRun: boolean;
  /** Pairs this call read. */
  considered: number;
  /** Pairs flagged by this call (dry: that would be). */
  written: number;
  /** Pairs both halves of which already list each other with the merge's reason. */
  alreadyFlagged: number;
  /** Pairs held by a settled `duplicate-candidate` on both halves (D306). */
  held: number;
  /** Halves no stored body resolves, by the record's name (at most `STAMP_UNRESOLVED_NAMED`). */
  unresolved: { name: string; key: string }[];
  unresolvedCount: number;
  /** Where the next page starts; `null` when this call read the last. */
  next: number | null;
};

const ID_FIELD = { osm: 'osmId', nhd: 'nhdId', '3dhp': 'threeDhpId' } as const;

/** The one stored body a half's catalog ids name: the first id that resolves to exactly one row. */
async function resolveHalf(
  ctx: MutationCtx,
  half: { ids: { source: 'osm' | 'nhd' | '3dhp'; id: string }[] },
): Promise<Doc<'waterBodies'> | null> {
  for (const { source, id } of half.ids) {
    const found = await resolvePartner(ctx, { [ID_FIELD[source]]: id } as PartnerIds);
    if (found !== null && found.dedupStatus !== 'merged') return found;
  }
  return null;
}

/** A body's stored catalog ids, as a partner's `duplicateOf` entry names them. */
function storedIdsOf(body: Doc<'waterBodies'>): PartnerIds {
  return {
    ...(body.osmId ? { osmId: body.osmId } : {}),
    ...(body.nhdId ? { nhdId: body.nhdId } : {}),
    ...(body.threeDhpId ? { threeDhpId: body.threeDhpId } : {}),
  };
}

/** `duplicateOf` with `partner` in it (once, by its ids), or `null` when it already names it. */
function withPartner(body: Doc<'waterBodies'>, partner: PartnerIds): PartnerIds[] | null {
  const key = (p: PartnerIds) => JSON.stringify([p.osmId ?? '', p.nhdId ?? '', p.threeDhpId ?? '']);
  const now = body.duplicateOf ?? [];
  if (now.some((p) => key(p) === key(partner))) return null;
  return [...now, partner].slice(0, MAX_DUPLICATE_OF);
}

/** Whether `a` already lists `b` with the merge's own reason. */
function listsByMerge(a: Doc<'waterBodies'>, b: Doc<'waterBodies'>): boolean {
  return (
    (a.duplicateCandidateIds ?? []).includes(b._id) &&
    (a.dedupEvidence ?? []).some((e) => e.otherId === b._id && e.reason === 'import-overlap')
  );
}

/**
 * **The partner backfill** (B01-7b, GR3): the pairs tonight's merge queued as `duplicate-candidate`,
 * read off its `master.ndjson` by `pnpm --filter @skating/etl pair-duplicates`, stamped exactly as the
 * next campaign's import will — each half's `duplicateOf` gains the other's stored catalog ids, then
 * the pair is flagged (`import-overlap`, with the merge's IoU where the CLI read one) unless both
 * halves hold a settled `duplicate-candidate` (D306). A half no stored body resolves is named, never
 * guessed. Never re-measured: the merge made the verdict.
 *
 * **Dry by default** (`apply` absent): reads and reports, writes nothing. Paged: a call takes
 * `STAMP_PAGE` pairs from `from`; applied, it schedules itself for the rest and keeps its place on the
 * `stampPartners` run row; dry, the caller pages (`next`). Idempotent: a pair already stamped writes
 * nothing again. It runs no paginated query.
 */
export const stampPartners = internalMutation({
  args: {
    pairs: v.array(v.object({ a: pairHalf, b: pairHalf, iou: v.optional(v.number()) })),
    apply: v.optional(v.boolean()),
    from: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: (ctx, args) =>
    traced('corpusTaskJobs:stampPartners', { from: args.from, apply: args.apply }, () =>
      stampPass(ctx, args),
    ),
});

async function stampPass(
  ctx: MutationCtx,
  args: {
    pairs: {
      a: { name: string; ids: { source: 'osm' | 'nhd' | '3dhp'; id: string }[] };
      b: { name: string; ids: { source: 'osm' | 'nhd' | '3dhp'; id: string }[] };
      iou?: number;
    }[];
    apply?: boolean;
    from?: number;
    pageSize?: number;
  },
): Promise<StampAnswer> {
  const now = Date.now();
  const apply = args.apply === true;
  const from = Math.max(0, args.from ?? 0);
  const size = Math.max(1, Math.min(STAMP_PAGE, args.pageSize ?? STAMP_PAGE));
  const page = args.pairs.slice(from, from + size);
  const answer: StampAnswer = {
    dryRun: !apply,
    considered: page.length,
    written: 0,
    alreadyFlagged: 0,
    held: 0,
    unresolved: [],
    unresolvedCount: 0,
    next: from + page.length < args.pairs.length ? from + page.length : null,
  };
  const unresolvedHalf = (half: { name: string; ids: { source: string; id: string }[] }) => {
    answer.unresolvedCount++;
    if (answer.unresolved.length < STAMP_UNRESOLVED_NAMED) {
      const first = half.ids[0];
      answer.unresolved.push({ name: half.name, key: first ? `${first.source}:${first.id}` : '' });
    }
  };
  await corpusTaskBatch(ctx, async () => {
    for (const pair of page) {
      const a = await resolveHalf(ctx, pair.a);
      const b = await resolveHalf(ctx, pair.b);
      if (a === null) unresolvedHalf(pair.a);
      if (b === null) unresolvedHalf(pair.b);
      if (a === null || b === null || a._id === b._id) continue;
      const evidence: DedupFlagEvidence = {
        reason: 'import-overlap',
        ...(pair.iou !== undefined ? { iou: pair.iou } : {}),
      };
      // A half resolved to a body removed since: the stamp flags no pair on it (`stampResolvedPair`
      // answers `unresolved`), so it is named as unresolved — never counted as written or dropped.
      const goneHalves = () => {
        if (goneBecause(a) !== null) unresolvedHalf(pair.a);
        if (goneBecause(b) !== null) unresolvedHalf(pair.b);
      };
      if (!apply) {
        if (goneBecause(a) !== null || goneBecause(b) !== null) {
          goneHalves();
          continue;
        }
        // Read as the apply would decide it, on the evidence the apply would write first.
        const aAfter = { ...a, duplicateOf: withPartner(a, storedIdsOf(b)) ?? a.duplicateOf };
        const bAfter = { ...b, duplicateOf: withPartner(b, storedIdsOf(a)) ?? b.duplicateOf };
        if (holdsDuplicateSettle(aAfter) && holdsDuplicateSettle(bAfter)) answer.held++;
        else if (listsByMerge(a, b) && listsByMerge(b, a)) answer.alreadyFlagged++;
        else answer.written++;
        continue;
      }
      // The partners first, as the import writes `duplicateOf` before it stamps: the settle is then
      // held to the evidence the record carries (D306).
      for (const [self, other] of [
        [a, b],
        [b, a],
      ] as const) {
        const next = withPartner(self, storedIdsOf(other));
        if (next !== null) {
          await ctx.db.patch(self._id, { duplicateOf: next });
          await syncBodyTasks(ctx, self._id, { now, body: { ...self, duplicateOf: next } });
        }
      }
      const outcome = await stampResolvedPair(
        ctx,
        (await ctx.db.get(a._id)) as Doc<'waterBodies'>,
        (await ctx.db.get(b._id)) as Doc<'waterBodies'>,
        evidence,
      );
      if (outcome === 'flagged') answer.written++;
      else if (outcome === 'held') answer.held++;
      else if (outcome === 'alreadyFlagged') answer.alreadyFlagged++;
      else goneHalves();
    }
  });
  if (apply) {
    const run = await ctx.db
      .query('corpusTaskJobRuns')
      .withIndex('by_job', (q) => q.eq('job', 'stampPartners'))
      .first();
    const row = {
      job: 'stampPartners' as const,
      phase: 'pairs',
      cursor: answer.next === null ? null : String(answer.next),
      done: answer.next === null,
      updatedAt: now,
    };
    if (run === null) await ctx.db.insert('corpusTaskJobRuns', { ...row, startedAt: now });
    else await ctx.db.patch(run._id, { ...row, ...(from === 0 ? { startedAt: now } : {}) });
    if (answer.next !== null) {
      await ctx.scheduler.runAfter(0, internal.corpusTaskJobs.stampPartners, {
        pairs: args.pairs,
        apply: true,
        from: answer.next,
        ...(args.pageSize !== undefined ? { pageSize: args.pageSize } : {}),
      });
    }
  }
  return answer;
}
