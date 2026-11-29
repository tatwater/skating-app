/**
 * **The Chord re-fits lane's decision** (B01-7c, D324): `settleRefit`, one mutation — the capability
 * (`body.shape`, one literal gate), then the rule (`lib/corpusRules`, the one `corpusTasks`' `can`
 * asks: the lock; the bay gone, removed or answered since; what its review offers; the side row's
 * re-fit for `take: 'refit'` on a held-back review), then the `settle_refit` row and the bay's
 * snapshot (`auditSnapshots`: outline, mouth, review, stale note, `refitSettled`), then the task
 * decided and the write through `rederiveSubArea` — nothing refused after the first audit row (D270).
 * What each review offers (GR22):
 *
 * - `refit` — *Take the re-fit* on a `kept` review: the side row's re-fit and the current mouth (whose
 *   side already follows the re-fit) — `refit_taken`. On a `refitted` review it is *Keep the re-fit*,
 *   confirm-only: the outline stays, the review clears — also `refit_taken`.
 * - `drawn` — *Keep as drawn* on a `kept` review: the outline stays, the drawn side put back, and
 *   `refitSettled` stamped with the lake's outline stamp so the bay holds until its lake's shore moves
 *   again (GR21) — `kept_as_drawn`.
 * - `reclip` — *Keep the re-clipped outline* on a stale mouth: the mouth dropped, the bay free-drawn
 *   from here on (re-clipped plainly by later campaigns) — `reclip_kept`.
 * - `asIs` — *Keep as it is* on a review with no side row: the review cleared — `kept_as_drawn`.
 *
 * Its undo (`lib/undoHandlersCorpus.ts`) puts the snapshot back through `rederiveSubArea` and the
 * review back, and the undo engine's adoption reopens the task (GR7). Nothing here says or implies
 * anything about the ice (D3): a re-fit is a question about a bay's outline.
 */

import { refitOutcomeOf } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { mutation } from './_generated/server';
import { composed, writeAudit, writeSnapshot } from './lib/audit';
import { requireCapability } from './lib/auth';
import { outlineStamp } from './lib/bodyGeo';
import { assertCorpusVerb, type CorpusVerb } from './lib/corpusRules';
import { bayOfTask } from './lib/corpusRules/refits';
import { currentRefitRow, decideTask, NO_SUCH_TASK } from './lib/corpusTasks';
import { type CorpusDecisionResult, corpusDecisionResult } from './lib/decisionResult';
import { literals } from './lib/validators';
import { answerBayRefit, refitSettleSnapshotOf } from './subAreas';

/**
 * What `settleRefit` takes (GR22): the re-fit, the drawing, the re-clip, or the bay as it is. The verbs
 * the page draws (`takeRefit`, `keepAsDrawn`, `keepRefit`, `keepReclip`, `keepAsIs`) each send one.
 */
export const REFIT_TAKES = ['refit', 'drawn', 'reclip', 'asIs'] as const;
export type RefitTake = (typeof REFIT_TAKES)[number];

/**
 * **The verb a take is, on a bay's review** — the rule's name for it, so the rung's offers and
 * refusals answer the write as they answer the read: *Take the re-fit* on a held-back review, *Keep the
 * re-fit* on an applied one.
 */
export function verbOfTake(
  take: RefitTake,
  outcome: 'kept' | 'refitted' | 'stale' | null,
): CorpusVerb {
  switch (take) {
    case 'refit':
      return outcome === 'refitted' ? 'keepRefit' : 'takeRefit';
    case 'drawn':
      return 'keepAsDrawn';
    case 'reclip':
      return 'keepReclip';
    case 'asIs':
      return 'keepAsIs';
  }
}

/** The decision each take writes (GR22, GR30). */
const DECISION_OF: Record<RefitTake, 'refit_taken' | 'kept_as_drawn' | 'reclip_kept'> = {
  refit: 'refit_taken',
  drawn: 'kept_as_drawn',
  reclip: 'reclip_kept',
  asIs: 'kept_as_drawn',
};

/** The audit row's words for each take. */
function settleWords(take: RefitTake, outcome: string | null, bay: string) {
  if (take === 'refit') {
    return outcome === 'refitted'
      ? composed`Kept the re-fit of "${bay}"`
      : composed`Took the re-fit of "${bay}"`;
  }
  if (take === 'drawn') return composed`Kept "${bay}" as drawn`;
  if (take === 'reclip') return composed`Kept the trimmed outline of "${bay}"`;
  return composed`Kept "${bay}" as it is`;
}

/** Settle a re-fit task (GR22): one of the bay's review's answers. */
export const settleRefit = mutation({
  args: { taskId: v.id('corpusTasks'), take: literals(REFIT_TAKES) },
  handler: async (ctx, { taskId, take }): Promise<CorpusDecisionResult> => {
    const actor = await requireCapability(ctx, 'body.shape');
    const task = await ctx.db.get(taskId);
    if (task === null) throw new ConvexError(NO_SUCH_TASK);
    const lake = await ctx.db.get(task.waterBodyId);
    const found = task.lane === 'chordRefits' ? await bayOfTask(ctx, task) : null;
    const outcome = found === null ? null : refitOutcomeOf(found);
    await assertCorpusVerb(ctx, actor, task, lake, verbOfTake(take, outcome));
    // The rule refused a bay or lake that is gone, removed or answered, so from here both stand.
    const bay = found as Doc<'waterBodySubAreas'>;
    const parent = lake as Doc<'waterBodies'>;
    const row = await currentRefitRow(ctx, bay);
    const decision = DECISION_OF[take];
    const parentStamp = outlineStamp(parent);
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'settle_refit',
      targetType: 'waterBodySubArea',
      targetId: bay._id,
      reason: settleWords(take, outcome, bay.name),
      metadata: {
        waterBodyId: parent._id,
        taskId,
        take,
        decision,
        outcome,
        // The shore the answer was made against: its undo is refused once the lake has moved.
        parentStamp,
        prev: { snapshot: true },
      },
      createdAt: Date.now(),
    });
    await writeSnapshot(ctx, actionId, refitSettleSnapshotOf(bay));
    // Decided before the bay's write, whose sync would otherwise leave the question it answers.
    await decideTask(ctx, { task, decision, actionId, actorId: actor._id });
    await answerBayRefit(
      ctx,
      actor,
      bay,
      parent,
      nextOutline(take, bay, row, actionId, parentStamp),
    );
    return corpusDecisionResult(ctx, actor._id, taskId, actionId);
  },
});

/** The outline, mouth and settle each take keeps (the rule asked that what it needs is on record). */
function nextOutline(
  take: RefitTake,
  bay: Doc<'waterBodySubAreas'>,
  row: Doc<'subAreaRefits'> | null,
  actionId: Id<'moderationActions'>,
  parentStamp: string,
): Parameters<typeof answerBayRefit>[4] {
  const polygon = bay.polygon as unknown as Parameters<typeof answerBayRefit>[4]['polygon'];
  const mouth = bay.mouth ?? null;
  switch (take) {
    case 'refit':
      // A held-back re-fit's outline is the side row's; an applied one is the bay's already.
      return {
        polygon:
          bay.mouthReview?.outcome === 'kept' && row?.notKept !== undefined
            ? (row.notKept as unknown as typeof polygon)
            : polygon,
        mouth,
      };
    case 'drawn':
      return {
        polygon,
        mouth:
          mouth !== null && row?.drawnSide !== undefined
            ? { ...mouth, side: row.drawnSide }
            : mouth,
        refitSettled: { parentStamp, actionId, at: Date.now() },
      };
    case 'reclip':
      return { polygon, mouth: null };
    case 'asIs':
      return { polygon, mouth };
  }
}
