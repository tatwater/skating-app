/**
 * **The Duplicates lane's decisions** (B01-7b, D320): one mutation, the capability first, then the
 * rule (`lib/corpusRules`, the one `corpusTasks`' `can` asks), nothing refused after the first audit
 * row (D270).
 *
 * - `keepA` / `keepB`: the merge as built (`mergePairRefusal` asked by the rule, `assertMergeFits`,
 *   `mergeBodyInto` with `decides`), then `settlePair` — `merged`; undone by the unmerge, which
 *   reopens the pair (GR7) (`corpus.duplicates`). A is the task's body (the lesser id), B its paired
 *   body.
 * - `notDuplicates`: both flags cleared through `clearDuplicateFlag`, each body's flags as they stood
 *   recorded as `prev`, `dismiss_duplicate`, then `settlePair` — `dismissed`; undone by
 *   `redup_bodies` ({@link redupBodiesImpl}) (`corpus.duplicates`).
 * - `looksRight`: a solo or a *Catalog twice* task settled as 7a's *Keep* is
 *   (`settle_review_reason`, `kept`; `corpus.intake`), undone by `unsettle_review_reason`.
 *
 * Nothing here says or implies anything about the ice (D3): a duplicate is a question about the
 * record.
 */

import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation } from './_generated/server';
import { composed, writeAudit } from './lib/audit';
import { requireCapability } from './lib/auth';
import { linkAuditRow, queueLibraryRefresh } from './lib/bodyLibrary';
import { assertCorpusVerb } from './lib/corpusRules';
import {
  goneBecause,
  keepMissedPairs,
  NO_SUCH_TASK,
  reasonOfTask,
  settlePair,
  settleReason,
  syncBodyTasks,
  withPairSettling,
} from './lib/corpusTasks';
import { type CorpusDecisionResult, corpusDecisionResult } from './lib/decisionResult';
import { inSnapshotOrder } from './lib/dedupQueue';
import { bodySource, rekey } from './lib/inboxItems';
import { literals } from './lib/validators';
import {
  assertMergeFits,
  clearDuplicateFlag,
  mergeBodyInto,
  mergePairRefusal,
} from './waterBodies';

/** The Duplicates lane's verbs, as `decideDuplicate` takes them. */
export const DUPLICATE_VERBS = ['keepA', 'keepB', 'notDuplicates', 'looksRight'] as const;

/** One body's duplicate flags as a dismissal found them: what `redup_bodies` puts back. */
export type DedupPrev = {
  id: Id<'waterBodies'>;
  dedupStatus: Doc<'waterBodies'>['dedupStatus'];
  duplicateCandidateIds: Id<'waterBodies'>[] | null;
  dedupEvidence: NonNullable<Doc<'waterBodies'>['dedupEvidence']> | null;
};

/** A dismissal written before B01-7b recorded no `prev`, so its undo has nothing to put back. */
export const DISMISSED_BEFORE_UNDO =
  'This was dismissed before undo existed, and nothing records what it replaced.';
/** A body the dismissal cleared has since been merged away or removed. */
export const REDUP_BODY_GONE =
  'One of these bodies has been merged or removed since, so they can’t be flagged again.';

/**
 * Decide a Duplicates task: the verb's capability first (one literal gate each, so the capability
 * guard sees them), then the rule — with the task's evidence as drawn, so a pair whose catalogs'
 * partners changed since is refused rather than settled on what nobody saw (Co40) — then the write.
 */
export const decideDuplicate = mutation({
  args: {
    taskId: v.id('corpusTasks'),
    verb: literals(DUPLICATE_VERBS),
    reason: v.optional(v.string()),
    /** The task's evidence as its lever was drawn (`drawnEvidenceOf`, Co40). */
    evidence: v.string(),
  },
  handler: async (ctx, { taskId, verb, reason, evidence }): Promise<CorpusDecisionResult> => {
    const actor =
      verb === 'looksRight'
        ? await requireCapability(ctx, 'corpus.intake')
        : await requireCapability(ctx, 'corpus.duplicates');
    const task = await ctx.db.get(taskId);
    if (task === null) throw new ConvexError(NO_SUCH_TASK);
    const body = await ctx.db.get(task.waterBodyId);
    // A pair's evidence is both bodies' (each settle records its own): the partner read for it.
    const partner = task.pairedWaterBodyId ? await ctx.db.get(task.pairedWaterBodyId) : null;
    await assertCorpusVerb(ctx, actor, task, body, verb, { evidence, partner });
    // The rule refuses a body that is gone, so from here it stands.
    const a = body as Doc<'waterBodies'>;
    if (verb === 'looksRight') return looksRight(ctx, actor, task, a);
    const b = await partnerOf(ctx, task);
    if (verb === 'notDuplicates') return notDuplicates(ctx, actor, task, a, b, reason);
    const [survivor, loser] = verb === 'keepA' ? [a, b] : [b, a];
    return keep(ctx, actor, task, survivor, loser, reason);
  },
});

/** A pair task's other body (the rule asked it stands). */
async function partnerOf(ctx: MutationCtx, task: Doc<'corpusTasks'>): Promise<Doc<'waterBodies'>> {
  const partner = task.pairedWaterBodyId ? await ctx.db.get(task.pairedWaterBodyId) : null;
  if (partner === null) throw new Error('corpusDuplicates: the rule let a pair with no partner by');
  return partner;
}

/** *Keep A* / *Keep B*: the merge as built, deciding the pair with its row, then the settle. */
async function keep(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  survivor: Doc<'waterBodies'>,
  loser: Doc<'waterBodies'>,
  reason: string | undefined,
): Promise<CorpusDecisionResult> {
  // The rule asked `mergePairRefusal` both ways; asked again here for the write's own words, in
  // case the client's verb named the side the rule found refused.
  const refused = mergePairRefusal(survivor, loser, actor._id);
  if (refused !== null) throw new ConvexError(refused.refusal);
  // Past one transaction it is refused here, before any write, by the preview's own answer.
  await assertMergeFits(ctx, loser, survivor);
  // No solo question is filed for either body between the merge and the settle (`withPairSettling`).
  const { actionId } = await withPairSettling(ctx, [survivor._id, loser._id], () =>
    mergeBodyInto(ctx, {
      survivor,
      loser,
      actorId: actor._id,
      reason: reason?.trim() || composed`Merged into ${survivor.name}`,
      decides: { taskId: task._id, decision: 'merged' },
    }),
  );
  await settlePair(ctx, { task, decision: 'merged', actionId, actorId: actor._id });
  return corpusDecisionResult(ctx, actor._id, task._id, actionId);
}

/** One body's flags as they stand, for `prev`. */
function dedupPrevOf(body: Doc<'waterBodies'>): DedupPrev {
  return {
    id: body._id,
    dedupStatus: body.dedupStatus,
    duplicateCandidateIds: body.duplicateCandidateIds ?? null,
    dedupEvidence: body.dedupEvidence ?? null,
  };
}

/** *Not duplicates*: both flags cleared (each naming the other), recorded, the pair settled. */
async function notDuplicates(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  a: Doc<'waterBodies'>,
  b: Doc<'waterBodies'>,
  reason: string | undefined,
): Promise<CorpusDecisionResult> {
  const prev = [dedupPrevOf(a), dedupPrevOf(b)];
  // No solo question is filed for either body between the clears and the settle.
  await withPairSettling(ctx, [a._id, b._id], async () => {
    await clearDuplicateFlag(ctx, a, new Set([b._id]));
    await clearDuplicateFlag(ctx, b, new Set([a._id]));
  });
  const now = Date.now();
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'dismiss_duplicate',
    targetType: 'waterbody',
    targetId: a._id,
    reason: reason?.trim() || 'Reviewed and judged distinct bodies',
    metadata: { taskId: task._id, waterBodyIds: [a._id, b._id], prev },
    createdAt: now,
  });
  // On both bodies' History: the decision covers the pair.
  await linkAuditRow(
    ctx,
    {
      actionId,
      action: 'dismiss_duplicate',
      targetType: 'waterbody',
      targetId: a._id,
      createdAt: now,
      actorId: actor._id,
    },
    [b._id],
  );
  await settlePair(ctx, { task, decision: 'dismissed', actionId, actorId: actor._id });
  return corpusDecisionResult(ctx, actor._id, task._id, actionId);
}

/**
 * *Looks right*: a solo `duplicate-candidate` or a *Catalog twice* settled, as 7a's *Keep* is — no
 * domain write; the settle is the decision, recorded as `settle_review_reason`.
 */
async function looksRight(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  body: Doc<'waterBodies'>,
): Promise<CorpusDecisionResult> {
  const reviewReason = reasonOfTask(task);
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'settle_review_reason',
    targetType: 'waterbody',
    targetId: body._id,
    reason:
      reviewReason === 'same-source-duplicate'
        ? composed`Kept ${body.name} as one body`
        : composed`Kept ${body.name} as it is`,
    metadata: {
      taskId: task._id,
      lane: task.lane,
      reviewReason,
      decision: 'kept',
      prev: { reviewReasons: body.reviewReasons ?? [], reviewReason: body.reviewReason ?? null },
    },
  });
  await settleReason(ctx, { task, decision: 'kept', actionId, actorId: actor._id });
  return corpusDecisionResult(ctx, actor._id, task._id, actionId);
}

/** The `prev` a dismissal recorded, or `null` for one written before B01-7b. */
export function dismissalPrevOf(row: Doc<'moderationActions'>): DedupPrev[] | null {
  const prev = (row.metadata as { prev?: unknown } | undefined)?.prev;
  return Array.isArray(prev) && prev.length > 0 ? (prev as DedupPrev[]) : null;
}

/**
 * Why `redup_bodies` can't run now, or `null`: a dismissal with no `prev` (before B01-7b), or a body
 * it cleared merged away, removed or deleted since. The offer and the run ask it alike.
 */
export function redupRefusal(
  prev: DedupPrev[] | null,
  bodies: readonly (Doc<'waterBodies'> | null)[],
): string | null {
  if (prev === null) return DISMISSED_BEFORE_UNDO;
  return bodies.some((b) => goneBecause(b) !== null) ? REDUP_BODY_GONE : null;
}

/**
 * **`redup_bodies`: a dismissal undone** — each body flagged again from the `prev` it recorded: the
 * link to the pair's other half and its evidence back (only what the dismissal cleared — never a
 * link a later decision on another pair cleared), beside any flagged since (a union: a later flag
 * is never lost), each where `prev` had it; its status back where the dismissal cleared it to `clean`. Each body's Inbox item re-keyed and its
 * tasks synced — inside the undo engine's `withReopening`, so the pair task the dismissal decided
 * reopens instead of a twin being filed (GR7). Recorded as `redup_bodies` on the first body.
 */
export async function redupBodiesImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { row: Doc<'moderationActions'>; reason: string },
): Promise<Id<'moderationActions'>> {
  const prev = dismissalPrevOf(args.row);
  const bodies = await Promise.all((prev ?? []).map((p) => ctx.db.get(p.id)));
  const refused = redupRefusal(prev, bodies);
  if (refused !== null) throw new ConvexError(refused);
  const now = Date.now();
  for (const [i, before] of (prev as DedupPrev[]).entries()) {
    const body = bodies[i] as Doc<'waterBodies'>;
    // Only the links this dismissal cleared — each body's to the pair's other half. `prev` holds the
    // body's whole list as it stood, which may name a body whose link a later decision cleared on its
    // own (a *Not duplicates* on another pair): that one is never put back.
    const pairIds = new Set((prev as DedupPrev[]).map((p) => p.id).filter((id) => id !== body._id));
    const cleared = (before.duplicateCandidateIds ?? []).filter((id) => pairIds.has(id));
    const order = (before.duplicateCandidateIds ?? []) as string[];
    const ids = inSnapshotOrder(
      [...new Set([...(body.duplicateCandidateIds ?? []), ...cleared])].filter(
        (id) => id !== body._id,
      ),
      order,
      (id) => id,
    );
    // Evidence is never pruned here: a clear keeps an entry for a partner it drops (an unmerge
    // reads it back), so only the pair's own entry is added where it is missing.
    const evidence = inSnapshotOrder(
      [
        ...(body.dedupEvidence ?? []),
        ...(before.dedupEvidence ?? []).filter(
          (e) =>
            pairIds.has(e.otherId) &&
            !(body.dedupEvidence ?? []).some((x) => x.otherId === e.otherId),
        ),
      ],
      (before.dedupEvidence ?? []).map((e) => e.otherId as string),
      (e) => e.otherId,
    );
    const status = body.dedupStatus === 'clean' ? before.dedupStatus : body.dedupStatus;
    await ctx.db.patch(body._id, {
      dedupStatus: status,
      duplicateCandidateIds: ids.length > 0 ? ids : undefined,
      dedupEvidence: evidence.length > 0 ? evidence : undefined,
    });
    await rekey(ctx, bodySource(body._id));
  }
  for (const before of prev as DedupPrev[]) await syncBodyTasks(ctx, before.id, { now });
  // A flag back on a drawing in review again files no pair: remembered, so its approval asks.
  for (const before of prev as DedupPrev[]) await keepMissedPairs(ctx, before.id, { now });
  await queueLibraryRefresh(
    ctx,
    (prev as DedupPrev[]).map((p) => p.id),
    now,
  );
  const first = (prev as DedupPrev[])[0] as DedupPrev;
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'redup_bodies',
    targetType: 'waterbody',
    targetId: first.id,
    reason: args.reason,
    metadata: { waterBodyIds: (prev as DedupPrev[]).map((p) => p.id) },
    createdAt: now,
  });
  await linkAuditRow(
    ctx,
    {
      actionId,
      action: 'redup_bodies',
      targetType: 'waterbody',
      targetId: first.id,
      createdAt: now,
      actorId: actor._id,
    },
    (prev as DedupPrev[]).slice(1).map((p) => p.id),
  );
  return actionId;
}
