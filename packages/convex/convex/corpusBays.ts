/**
 * **The Orphan bays lane's read and decisions** (B01-7b, D321, D322, D323): `bayParents` (every body
 * that could hold the bay, each answered as the write would), and four ways out, each one mutation
 * with the capabilities first, then the rule, and nothing refused after the first audit row (D270):
 *
 * - `makeBay`: the child bay created on the parent (the bay's outline clipped to the parent's, its
 *   names), then the orphan merged into the parent with the fold recorded — `made_bay`; undone by the
 *   unmerge, which removes the child first (`corpus.duplicates` and `body.shape`).
 * - `bayToLandmark`: the same with a bay-kind landmark at a point inside the water the parent holds —
 *   `made_landmark` (`corpus.duplicates` and `body.places`).
 * - `notABay`: the class set (`setClassImpl`, which settles the reason — `reclassed` — as every
 *   reclass off bay does, Co39) (`body.identity`).
 * - `foldIntoBay`: the orphan merged into the lake holding a bay it already is (D323) — the merge
 *   alone, no new child, the lake's reports re-stamped so the orphan's land in that bay — `folded`
 *   (`corpus.duplicates`).
 *
 * **One fold, one undo** (D321, GR8): the child is created through its own impl (its own
 * `create_sub_area` / `create_landmark` row), then `mergeBodyInto` runs with `decides` (the task
 * decided with the merge's own row, GR6) and `metadata.fold` (what the unmerge reads to remove the
 * child, `lib/foldUndo`). The toast's *Undo* is the merge row's; no verb of its own.
 *
 * Every write asks the rule a write of its kind asks — the frame (`lib/corpusRules/baysFrame`), then
 * the whole rule for the parent or the bay it names (`lib/corpusRules/bays`) — never the rung, which
 * answers for the suggested parent alone.
 */

import { bodyLabel, measureBayCandidate, WATER_BODY_CLASSES } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation, query } from './_generated/server';
import { createLandmarkImpl } from './landmarks';
import { capturingAudit, composed } from './lib/audit';
import { requireCapability } from './lib/auth';
import { outlineOf } from './lib/bayHolders';
import { assertCorpusVerb } from './lib/corpusRules';
import {
  bayChildArgs,
  foldIntoRefusal,
  foldParentRefusal,
  landmarkChildArgs,
  notABayClassRefusal,
} from './lib/corpusRules/bays';
import { bayVerbFrameRefusal } from './lib/corpusRules/baysFrame';
import { NO_SUCH_TASK } from './lib/corpusTasks';
import { type BayParentsView, bayParentsOf } from './lib/corpusViews/bays';
import { type CorpusDecisionResult, corpusDecisionResult } from './lib/decisionResult';
import { listedBaysOf } from './lib/requestDecisions';
import { literals } from './lib/validators';
import { createSubAreaImpl, scheduleRestamp } from './subAreas';
import { mergeBodyInto, setClassImpl } from './waterBodies';

/**
 * The task and its bay as they stand (`null`: the bay is gone, which the rule refuses) — read after
 * the capabilities, so a bad id is never told apart from a missing capability (Co12).
 */
async function taskAndBay(
  ctx: MutationCtx,
  taskId: Id<'corpusTasks'>,
): Promise<{ task: Doc<'corpusTasks'>; bay: Doc<'waterBodies'> | null }> {
  const task = await ctx.db.get(taskId);
  if (!task) throw new ConvexError(NO_SUCH_TASK);
  return { task, bay: await ctx.db.get(task.waterBodyId) };
}

/** Throw the rule's sentence, if it refused. */
function refuse(refused: string | null): void {
  if (refused !== null) throw new ConvexError(refused);
}

/**
 * Every listed body in the bay's box grown by its diagonal, at most twelve by prominence, each
 * answered as `makeBay`, `bayToLandmark` and `foldIntoBay` would answer it (`corpus.read`).
 * `candidates: []` for a task that isn't an orphan bay's, or whose bay is gone.
 */
export const bayParents = query({
  args: { taskId: v.id('corpusTasks'), now: v.optional(v.number()) },
  handler: async (ctx, { taskId }): Promise<BayParentsView> => {
    const viewer = await requireCapability(ctx, 'corpus.read');
    const task = await ctx.db.get(taskId);
    if (task === null || task.lane !== 'orphanBays') return { candidates: [], capped: false };
    return bayParentsOf(ctx, viewer, task, await ctx.db.get(task.waterBodyId));
  },
});

/** The bay `task` asks about, past the frame and the parent's whole rule, or the rule's sentence. */
async function foldTarget(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  taskId: Id<'corpusTasks'>,
  parentId: Id<'waterBodies'>,
  verb: 'makeBay' | 'bayToLandmark',
): Promise<{ task: Doc<'corpusTasks'>; bay: Doc<'waterBodies'>; parent: Doc<'waterBodies'> }> {
  const { task, bay } = await taskAndBay(ctx, taskId);
  refuse(await bayVerbFrameRefusal(ctx, actor, task, bay, verb));
  // The frame refuses a bay that is gone, so from here it stands.
  const live = bay as Doc<'waterBodies'>;
  const parent = await ctx.db.get(parentId);
  // The share the job and the read measure by, measured fresh against the parent named.
  const measure =
    parent === null
      ? { share: 0, touching: false }
      : measureBayCandidate(outlineOf(live), outlineOf(parent));
  refuse(await foldParentRefusal(ctx, actor, { bay: live, parent, measure, verb, taskId }));
  return { task, bay: live, parent: parent as Doc<'waterBodies'> };
}

/**
 * *Make a bay of …*: the orphan becomes a bay of `parentId` — the sub-area first (its own
 * `create_sub_area` row), then the merge that decides the task `made_bay` with the fold recorded.
 */
export const makeBay = mutation({
  args: { taskId: v.id('corpusTasks'), parentId: v.id('waterBodies') },
  handler: async (ctx, { taskId, parentId }): Promise<CorpusDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.duplicates');
    await requireCapability(ctx, 'body.shape');
    const { bay, parent } = await foldTarget(ctx, actor, taskId, parentId, 'makeBay');
    const name = bodyLabel(bay);
    const { subAreaId } = await createSubAreaImpl(ctx, actor, {
      ...bayChildArgs(bay, parent, taskId),
      reason: composed`Made "${name}" a bay of ${parent.name}`,
    });
    const { actionId } = await mergeBodyInto(ctx, {
      survivor: parent,
      loser: bay,
      actorId: actor._id,
      reason: composed`Made ${name} a bay of ${parent.name}`,
      decides: { taskId, decision: 'made_bay' },
      metadata: { fold: { as: 'bay', childId: subAreaId, taskId } },
    });
    return corpusDecisionResult(ctx, actor._id, taskId, actionId);
  },
});

/**
 * *Demote to landmark*: the orphan becomes a bay-kind landmark on `parentId` — the landmark first
 * (its own `create_landmark` row), then the merge that decides the task `made_landmark`.
 */
export const bayToLandmark = mutation({
  args: { taskId: v.id('corpusTasks'), parentId: v.id('waterBodies') },
  handler: async (ctx, { taskId, parentId }): Promise<CorpusDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.duplicates');
    await requireCapability(ctx, 'body.places');
    const { bay, parent } = await foldTarget(ctx, actor, taskId, parentId, 'bayToLandmark');
    const name = bodyLabel(bay);
    const { landmarkId } = await createLandmarkImpl(ctx, actor, {
      ...landmarkChildArgs(bay, parent, taskId),
      reason: composed`Made "${name}" a landmark on ${parent.name}`,
    });
    const { actionId } = await mergeBodyInto(ctx, {
      survivor: parent,
      loser: bay,
      actorId: actor._id,
      reason: composed`Made ${name} a landmark on ${parent.name}`,
      decides: { taskId, decision: 'made_landmark' },
      metadata: { fold: { as: 'landmark', childId: landmarkId, taskId } },
    });
    return corpusDecisionResult(ctx, actor._id, taskId, actionId);
  },
});

/**
 * *Not a bay*: the class it is instead, through the Body console's own `setClassImpl` (its
 * `set_class` row the decision's), which settles the reason on the bay's outline — `reclassed`.
 * `shown`: the class the menu was drawn against, and `evidence` the task's as drawn; a body
 * reclassed or refreshed since refuses (`drawnRefusal`), so a stale pick never writes over the
 * newer class.
 */
export const notABay = mutation({
  args: {
    taskId: v.id('corpusTasks'),
    bodyClass: literals(WATER_BODY_CLASSES),
    shown: literals(WATER_BODY_CLASSES),
    evidence: v.string(),
  },
  handler: async (ctx, { taskId, bodyClass, shown, evidence }): Promise<CorpusDecisionResult> => {
    const actor = await requireCapability(ctx, 'body.identity');
    const { task, bay } = await taskAndBay(ctx, taskId);
    await assertCorpusVerb(ctx, actor, task, bay, 'notABay', { cls: shown, evidence });
    // The rule refuses a bay that is gone, so from here it stands.
    const live = bay as Doc<'waterBodies'>;
    refuse(notABayClassRefusal(live, bodyClass));
    // The reclass settles the task itself (`setClassImpl`'s `settleOrphanOnReclass`, Co39): every
    // class a person sets off bay does, so this lane's lever and the Body console's can't differ.
    const { rows } = await capturingAudit(ctx, () =>
      setClassImpl(ctx, actor, { waterBodyId: live._id, bodyClass, orphan: 'reclassed' }),
    );
    const row = [...rows].reverse().find((r) => r.action === 'set_class');
    if (!row) throw new Error('corpusBays: setClassImpl recorded no set_class row');
    if ((await ctx.db.get(taskId))?.decisionActionId !== row.actionId) {
      throw new Error('corpusBays: the reclass left the orphan bay undecided');
    }
    return corpusDecisionResult(ctx, actor._id, taskId, row.actionId);
  },
});

/**
 * *Fold into <lake>'s <bay>* (D323): the orphan merged into the lake holding `subAreaId`, a bay it
 * already is (by name, or overlapping it) — no new child; the lake's reports re-stamped, so the
 * orphan's that lie in the bay take its name. Decided `folded`.
 */
export const foldIntoBay = mutation({
  args: { taskId: v.id('corpusTasks'), subAreaId: v.id('waterBodySubAreas') },
  handler: async (ctx, { taskId, subAreaId }): Promise<CorpusDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.duplicates');
    const { task, bay } = await taskAndBay(ctx, taskId);
    refuse(await bayVerbFrameRefusal(ctx, actor, task, bay, 'foldIntoBay'));
    const live = bay as Doc<'waterBodies'>;
    const existing = await ctx.db.get(subAreaId);
    const parent = existing === null ? null : await ctx.db.get(existing.waterBodyId);
    const parentBays = parent === null ? [] : await listedBaysOf(ctx, parent._id);
    const share =
      parent === null ? 0 : measureBayCandidate(outlineOf(live), outlineOf(parent)).share;
    refuse(await foldIntoRefusal(ctx, actor, { bay: live, existing, parent, share, parentBays }));
    const lake = parent as Doc<'waterBodies'>;
    const into = existing as Doc<'waterBodySubAreas'>;
    const { actionId } = await mergeBodyInto(ctx, {
      survivor: lake,
      loser: live,
      actorId: actor._id,
      reason: composed`Folded ${bodyLabel(live)} into ${lake.name}’s ${into.name}`,
      decides: { taskId, decision: 'folded' },
      metadata: { fold: { as: 'existingBay', childId: into._id, taskId } },
    });
    // The orphan's reports are the lake's now: the bay they sit in names them.
    await scheduleRestamp(ctx, lake._id);
    return corpusDecisionResult(ctx, actor._id, taskId, actionId);
  },
});
