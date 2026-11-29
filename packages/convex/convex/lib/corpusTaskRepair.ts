/**
 * **What the Corpus tasks' drift repair checks, and how it fixes it** (B01-7a). The one writer
 * (`lib/corpusTasks.ts`) keeps every task beside the write that changed its body; this is the net
 * for a write that didn't call it. Two checks, each read only (the dry run) or fixing (the repair):
 *
 * - **A body's tasks against its fields** — the writer's own rule, `planBodyTasks`: an open task
 *   whose question is gone (or a second one on its key), a live question with no open task, a task
 *   whose tab, rank or search text its body's facts have moved. Fixed by the writer's sync, which is
 *   what any hook would have written.
 * - **A bay's re-fit against its review** (B01-7c): the bay's own rule, `planSubAreaTask` — an open
 *   re-fit whose bay asks nothing (or a second one on its key), a bay under review with no open task,
 *   a task whose tab, rank, search text or lake moved. Fixed by the bay's sync.
 * - **A lane's counts against its tasks**: every `open:<lane>` and `open:<lane>:<facet>` row equal to
 *   the tally of the lane's open tasks, and none left standing for a tab with none. Fixed by writing
 *   the tally.
 *
 * Only kinds cross into what the jobs record and return, never a body's name or a task's contents.
 */

import { CORPUS_REASON_LANE, type CorpusTaskRowLane } from '@skating/core';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { passOfSeason, passTaskDrifts, syncPassTaskRow } from './corpusPass';
import {
  CORPUS_TASK_REASONS,
  countKeysOf,
  leaveTask,
  planBodyTasks,
  planSubAreaTask,
  syncBodyTasks,
  syncSubAreaTask,
} from './corpusTasks';

/** What the repair found wrong — kinds only, never contents. */
export type CorpusDriftKind =
  | 'task_without_question'
  | 'question_without_task'
  /** A task's tab, rank or search text behind its body's facts. */
  | 'stale_facet'
  | 'counts'
  /** A pass task behind its subject (B01-7d, GR36): a pin hidden or merged, a lake removed. */
  | 'pass_drift';

/**
 * The lanes the writer files tasks in, and so the lanes whose counts the repair checks — each once,
 * from the writer's own filed reasons (B01-7b's lanes join as their reasons do), and Chord re-fits,
 * whose tasks are its bays' (B01-7c).
 */
export const CORPUS_TASK_LANES_6A: readonly CorpusTaskRowLane[] = [
  ...new Set<CorpusTaskRowLane>([
    ...Object.entries(CORPUS_REASON_LANE)
      .filter(([reason]) => (CORPUS_TASK_REASONS as readonly string[]).includes(reason))
      .map(([, lane]) => lane),
    'chordRefits',
    // The Pre-Season Pass's (B01-7d): their counts move with the pass's own sync.
    'recurrence',
    'promotion',
  ]),
];

/** What a body's sync would fix, by kind; empty when its tasks are what its fields say. */
export async function bodyTaskDrift(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<CorpusDriftKind[]> {
  const plan = await planBodyTasks(ctx, waterBodyId);
  const kinds: CorpusDriftKind[] = [];
  if (plan.leave.length > 0) kinds.push('task_without_question');
  // A live pair with no open task is a question without its task too (B01-7b).
  if (plan.file.length > 0 || plan.filePairs.length > 0) kinds.push('question_without_task');
  if (plan.refresh.length > 0) kinds.push('stale_facet');
  return kinds;
}

/** A body's tasks re-synced from its fields: how many it fixed, and the kinds. */
export async function repairBodyTasks(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  now: number,
): Promise<{ fixed: number; kinds: CorpusDriftKind[] }> {
  const kinds = await bodyTaskDrift(ctx, waterBodyId);
  if (kinds.length === 0) return { fixed: 0, kinds };
  const outcome = await syncBodyTasks(ctx, waterBodyId, { now });
  return { fixed: outcome.filed + outcome.refreshed + outcome.left, kinds };
}

/** What a bay's sync would fix, by kind; empty when its re-fit is what its review says (B01-7c). */
export async function bayTaskDrift(
  ctx: QueryCtx,
  subAreaId: Id<'waterBodySubAreas'>,
): Promise<CorpusDriftKind[]> {
  const plan = await planSubAreaTask(ctx, subAreaId);
  const kinds: CorpusDriftKind[] = [];
  if (plan.leave.length > 0) kinds.push('task_without_question');
  if (plan.file !== null) kinds.push('question_without_task');
  if (plan.refresh !== null) kinds.push('stale_facet');
  return kinds;
}

/** A bay's re-fit re-synced from its review: how many rows it fixed, and the kinds. */
export async function repairBayTasks(
  ctx: MutationCtx,
  subAreaId: Id<'waterBodySubAreas'>,
  now: number,
): Promise<{ fixed: number; kinds: CorpusDriftKind[] }> {
  const kinds = await bayTaskDrift(ctx, subAreaId);
  if (kinds.length === 0) return { fixed: 0, kinds };
  const outcome = await syncSubAreaTask(ctx, subAreaId, { now });
  return { fixed: outcome.filed + outcome.refreshed + outcome.left, kinds };
}

/**
 * **A pass task against its subject** (B01-7d, GR36): what the drift repair's pass lap checks — the
 * hooks catch every person's decision at once, and moderation's paths (a pin hidden, withdrawn, erased
 * or auto-merged; a lake removed) are caught here. Its kinds: `pass_drift`, or none.
 */
export async function passTaskDrift(
  ctx: QueryCtx,
  taskId: Id<'corpusTasks'>,
): Promise<CorpusDriftKind[]> {
  const task = await ctx.db.get(taskId);
  return task !== null && (await passTaskDrifts(ctx, task)) ? ['pass_drift'] : [];
}

/** A pass task re-synced from its subject: how many rows it fixed, and the kinds. */
export async function repairPassTask(
  ctx: MutationCtx,
  taskId: Id<'corpusTasks'>,
  now: number,
): Promise<{ fixed: number; kinds: CorpusDriftKind[] }> {
  const kinds = await passTaskDrift(ctx, taskId);
  const task = await ctx.db.get(taskId);
  if (kinds.length === 0 || task === null) return { fixed: 0, kinds };
  if (task.season !== undefined && (await passOfSeason(ctx, task.season))?.state === 'ended') {
    // Still open on a pass that ended (D328): it leaves as its leaving job would have left it.
    await leaveTask(ctx, task, 'ended', { now });
    return { fixed: 1, kinds };
  }
  const outcome = await syncPassTaskRow(ctx, task, { now });
  return { fixed: outcome.refreshed + outcome.left, kinds };
}

/**
 * The most open tasks one lane's count check reads. Its transaction's limits (`COUNT_LIMITS` in
 * `corpusTaskJobs.ts`) hold it; a lane past this is recorded as a failure on Machinery, never
 * miscounted.
 */
export const COUNT_SCAN = 10_000;

/** A lane whose open tasks are past {@link COUNT_SCAN}: too many to count in one transaction. */
export class LaneTooLarge extends Error {}

/** Each count row of `lane` that differs from its tally: its key, what's stored, what it should be. */
export async function laneCountDrift(
  ctx: QueryCtx,
  lane: CorpusTaskRowLane,
): Promise<{ key: string; stored: number; tally: number; rowId?: Id<'corpusTaskCounts'> }[]> {
  const open = await ctx.db
    .query('corpusTasks')
    .withIndex('by_status_lane_rank', (q) => q.eq('status', 'open').eq('lane', lane))
    .take(COUNT_SCAN + 1);
  if (open.length > COUNT_SCAN) throw new LaneTooLarge(`lane ${lane} is past its count scan`);
  const tally = new Map<string, number>();
  for (const task of open) {
    for (const key of countKeysOf(task)) tally.set(key, (tally.get(key) ?? 0) + 1);
  }
  // The lane's rows: `open:<lane>` and every `open:<lane>:<facet>` (`;` sorts just after `:`).
  const lead = `open:${lane}`;
  const rows = await ctx.db
    .query('corpusTaskCounts')
    .withIndex('by_key', (q) => q.gte('key', lead).lt('key', `${lead};`))
    .collect();
  const drift: { key: string; stored: number; tally: number; rowId?: Id<'corpusTaskCounts'> }[] =
    [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.key !== lead && !row.key.startsWith(`${lead}:`)) continue;
    const want = tally.get(row.key) ?? 0;
    // A second row on one key is drift too: the first takes the tally, the next goes to zero.
    const expected = seen.has(row.key) ? 0 : want;
    seen.add(row.key);
    if (row.count !== expected) {
      drift.push({ key: row.key, stored: row.count, tally: expected, rowId: row._id });
    }
  }
  for (const [key, count] of tally) {
    if (!seen.has(key)) drift.push({ key, stored: 0, tally: count });
  }
  return drift;
}

/** A lane's count rows set to their tallies: how many rows it wrote. */
export async function repairLaneCounts(ctx: MutationCtx, lane: CorpusTaskRowLane): Promise<number> {
  const drift = await laneCountDrift(ctx, lane);
  for (const d of drift) {
    if (d.rowId !== undefined) await ctx.db.patch(d.rowId, { count: d.tally });
    else await ctx.db.insert('corpusTaskCounts', { key: d.key, count: d.tally });
  }
  return drift.length;
}
