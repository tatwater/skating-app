/**
 * **What a decision's lever was drawn against, for the tests** (Co40; test-only — its name has two
 * dots, so Convex never deploys it). Every decision that settles takes the task's evidence as drawn
 * (`lib/corpusRules`' `drawnEvidenceOf`); a test deciding on the task as it stands reads it here,
 * the way the item serves it, so a test that means to decide on stale evidence says so by passing
 * its own.
 */

import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { drawnEvidenceOf } from './lib/corpusRules';

/** What a test harness offers: `t.run`. */
type Runs = { run: <T>(fn: (ctx: MutationCtx) => Promise<T>) => Promise<T> };

/** The task's evidence as the item would serve it now (`''` for a task with none, or gone). */
export async function evidenceNow(t: Runs, taskId: Id<'corpusTasks'>): Promise<string> {
  return t.run(async (ctx) => {
    const task = await ctx.db.get(taskId);
    const body = task === null ? null : await ctx.db.get(task.waterBodyId);
    if (task === null || body === null) return '';
    const partner =
      task.pairedWaterBodyId === undefined ? null : await ctx.db.get(task.pairedWaterBodyId);
    return drawnEvidenceOf(task, body, partner) ?? '';
  });
}

/** `args` with the task's evidence as drawn now (`evidence` already given is kept). */
export async function drawnNow<A extends { taskId: Id<'corpusTasks'>; evidence?: string }>(
  t: Runs,
  args: A,
): Promise<A & { evidence: string }> {
  return { ...args, evidence: args.evidence ?? (await evidenceNow(t, args.taskId)) };
}
