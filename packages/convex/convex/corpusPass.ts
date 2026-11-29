/**
 * **The Pre-Season Pass's decisions** (B01-7d, GR45): each one mutation — the rule first
 * (`lib/corpusRules`, the one `corpusTasks`' `can` asks: capability `corpus.preIce`; the lock; the
 * pattern or pin gone, hidden, merged, promoted or suppressed since the opening; a suppressed or stale
 * pattern refused promotion), then the write, nothing refused after the first audit row (D270). Every
 * result is `CorpusDecisionResult`.
 *
 * - `decidePattern` — *Promote* (through `promoteFromRecurrence`'s body, extracted as
 *   `promoteFromRecurrenceImpl`: the pattern's member pins promoted with it decide their own candidate
 *   tasks, GR37) or *Suppress* (`suppressImpl`'s). A reason is required to either.
 * - `decideCandidate` — *Promote* (through `bodyFeatures.promote`'s body, extracted as
 *   `promoteHazardImpl`; a reason required) or *Leave hidden* (a `leave_hidden` row on the task:
 *   nothing on the pin changes and nothing is taken away, so a reason is optional).
 * - `reopenCorpusTask` — *Leave hidden*'s inverse (`reopen_corpus_task`), the task open again while
 *   the pin still waits.
 *
 * The old editor's mutations stay as they are until it retires. Nothing here says or implies anything
 * about the ice (D3): a pattern is what was reported, a known feature is drawn until demoted, a
 * decision is about the record.
 *
 * PLACEHOLDER (S8, B01-7d): the seams' stubs — each gated as the rule gates it, then refused in words
 * until S8 writes it; no pass task is filed before then.
 */

import { BODY_FEATURE_TYPES, PASS_NOT_BUILT } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, mutation } from './_generated/server';
import { requireCapability } from './lib/auth';
import { resyncLakePage } from './lib/corpusPass';
import type { CorpusDecisionResult } from './lib/decisionResult';
import { literals } from './lib/validators';

/** What *Promote* and *Suppress* send for a pattern. */
export const PATTERN_VERBS = ['promote', 'suppress'] as const;
/** What *Promote* and *Leave hidden* send for a pin. */
export const CANDIDATE_VERBS = ['promote', 'leaveHidden'] as const;

/** Decide a Recurrence task. PLACEHOLDER (S8, B01-7d): gated on `corpus.preIce`, then refused. */
export const decidePattern = mutation({
  args: {
    taskId: v.id('corpusTasks'),
    verb: literals(PATTERN_VERBS),
    /** The feature's type on *Promote*; the pattern's suggestion when absent. */
    type: v.optional(literals(BODY_FEATURE_TYPES)),
    /** The note skaters see with the feature (*Shown with it*), on *Promote*. */
    note: v.optional(v.string()),
    reason: v.string(),
  },
  handler: async (ctx): Promise<CorpusDecisionResult> => {
    await requireCapability(ctx, 'corpus.preIce');
    throw new ConvexError(PASS_NOT_BUILT);
  },
});

/** Decide a Promotion candidates task. PLACEHOLDER (S8, B01-7d): gated on `corpus.preIce`, then refused. */
export const decideCandidate = mutation({
  args: {
    taskId: v.id('corpusTasks'),
    verb: literals(CANDIDATE_VERBS),
    /** The feature's type on *Promote*; `promotionTargetFor` the pin's when absent. */
    type: v.optional(literals(BODY_FEATURE_TYPES)),
    note: v.optional(v.string()),
    /** Required to promote; optional to leave hidden (it takes nothing away). */
    reason: v.optional(v.string()),
  },
  handler: async (ctx): Promise<CorpusDecisionResult> => {
    await requireCapability(ctx, 'corpus.preIce');
    throw new ConvexError(PASS_NOT_BUILT);
  },
});

/** Reopen a task left hidden. PLACEHOLDER (S8, B01-7d): gated on `corpus.preIce`, then refused. */
export const reopenCorpusTask = mutation({
  args: { taskId: v.id('corpusTasks'), reason: v.optional(v.string()) },
  handler: async (ctx): Promise<CorpusDecisionResult> => {
    await requireCapability(ctx, 'corpus.preIce');
    throw new ConvexError(PASS_NOT_BUILT);
  },
});

/**
 * **A body merge's or unmerge's lakes, their pass tasks re-synced** (GR35; `lib/corpusPass.ts`'
 * `schedulePassResync`): a page a run, one `.paginate()`, the next page scheduled until every lake's
 * every range is walked. Idempotent: a page walked twice changes nothing the first didn't.
 */
export const resyncLakes = internalMutation({
  args: {
    lakes: v.array(v.id('waterBodies')),
    phase: v.number(),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const next = await resyncLakePage(ctx, args);
    if (next !== null) {
      await ctx.scheduler.runAfter(0, internal.corpusPass.resyncLakes, {
        lakes: args.lakes,
        ...next,
      });
    }
    return null;
  },
});
