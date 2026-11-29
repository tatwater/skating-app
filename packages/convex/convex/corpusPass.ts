/**
 * **The Pre-Season Pass's decisions** (B01-7d, GR45): each one mutation — the rule first
 * (`lib/corpusRules`, the one `corpusTasks`' `can` asks: capability `corpus.preIce`; the lock; the
 * pattern or pin gone, hidden, merged, promoted or suppressed since the opening; a suppressed or stale
 * pattern refused promotion), then the write, nothing refused after the first audit row (D270). Every
 * result is `CorpusDecisionResult`.
 *
 * - `decidePattern` — *Promote* (through `promoteFromRecurrenceImpl`: the pattern's member pins'
 *   tasks decided with it, GR37) or *Suppress* (`suppressImpl`). A reason is required to either.
 * - `decideCandidate` — *Promote* (through `promoteHazardImpl`; a reason required) or *Leave hidden*
 *   (a `leave_hidden` row on the task: nothing on the pin changes and nothing is taken away, so a
 *   reason is optional).
 * - `reopenCorpusTask` — *Leave hidden*'s inverse (`reopen_corpus_task`), the task open again while
 *   the pin still waits. Each is the other's undo (`lib/undoHandlersCorpus.ts`).
 *
 * The old editor's mutations stay as they are until it retires (their bodies are the impls here
 * called). Nothing here says or implies anything about the ice (D3): a pattern is what was reported,
 * a known feature is drawn until demoted, a decision is about the record.
 */

import {
  BODY_FEATURE_TYPES,
  LEFT_HIDDEN_RECORD,
  PASS_NO_SUCH_TAB,
  PASS_NO_TYPE,
  PASS_NOT_LEFT_HIDDEN,
  PASS_REASON_REQUIRED,
  promotionTargetFor,
  REOPENED_RECORD,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { promoteHazardImpl } from './bodyFeatures';
import { writeAudit } from './lib/audit';
import { requireCapability } from './lib/auth';
import { passOfSeason, resyncLakePage, syncPassTaskRow } from './lib/corpusPass';
import { assertCorpusVerb } from './lib/corpusRules';
import { pinRung } from './lib/corpusRules/promotion';
import { passOfTaskIsCurrent } from './lib/corpusRules/recurrence';
import { patternOf, pinOf } from './lib/corpusTaskKinds/pass';
import { NO_SUCH_TASK, TASK_LEFT } from './lib/corpusTasks';
import { passSeasonOfTabs } from './lib/corpusViews/promotion';
import { type CorpusDecisionResult, corpusDecisionResult } from './lib/decisionResult';
import { literals } from './lib/validators';
import { promoteFromRecurrenceImpl, suppressImpl } from './recurrence';

/** What *Promote* and *Suppress* send for a pattern. */
export const PATTERN_VERBS = ['promote', 'suppress'] as const;
/** What *Promote* and *Leave hidden* send for a pin. */
export const CANDIDATE_VERBS = ['promote', 'leaveHidden'] as const;

/** The task, or the refusal a missing one is told. */
async function taskOf(ctx: QueryCtx, taskId: Id<'corpusTasks'>): Promise<Doc<'corpusTasks'>> {
  const task = await ctx.db.get(taskId);
  if (task === null) throw new ConvexError(NO_SUCH_TASK);
  return task;
}

/** A reason a person must give, trimmed, or the refusal. */
function required(reason: string | undefined): string {
  const trimmed = (reason ?? '').trim();
  if (trimmed.length === 0) throw new ConvexError(PASS_REASON_REQUIRED);
  return trimmed;
}

/** Decide a Recurrence task: *Promote* (with its type and note) or *Suppress*. */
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
  handler: async (ctx, args): Promise<CorpusDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    const task = await taskOf(ctx, args.taskId);
    const body = await ctx.db.get(task.waterBodyId);
    await assertCorpusVerb(
      ctx,
      actor,
      task,
      body,
      args.verb === 'promote' ? 'promotePattern' : 'suppressPattern',
    );
    const reason = required(args.reason);
    // The rule refused a pattern gone, decided since, or (for *Promote*) stale: from here it waits.
    const row = (await patternOf(ctx, task.subjectId)) as Doc<'hazardRecurrence'>;
    if (args.verb === 'promote') {
      const type = args.type ?? row.suggestedFeatureType;
      if (type === undefined) throw new ConvexError(PASS_NO_TYPE);
      const note = args.note?.trim();
      const { actionId } = await promoteFromRecurrenceImpl(ctx, actor, {
        recurrenceId: row._id,
        type,
        ...(note ? { note } : {}),
        reason,
      });
      return corpusDecisionResult(ctx, actor._id, task._id, actionId);
    }
    await suppressImpl(ctx, actor, { recurrenceId: row._id, reason });
    // The suppression's own sync decided the task with its row.
    const decided = (await ctx.db.get(task._id)) as Doc<'corpusTasks'>;
    return corpusDecisionResult(
      ctx,
      actor._id,
      task._id,
      decided.decisionActionId as Id<'moderationActions'>,
    );
  },
});

/** Decide a Promotion candidates task: *Promote* (with its type and note) or *Leave hidden*. */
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
  handler: async (ctx, args): Promise<CorpusDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    const task = await taskOf(ctx, args.taskId);
    const body = await ctx.db.get(task.waterBodyId);
    await assertCorpusVerb(
      ctx,
      actor,
      task,
      body,
      args.verb === 'promote' ? 'promoteCandidate' : 'leaveHidden',
    );
    // The rule refused a pin gone, hidden, merged or promoted since: from here it waits.
    const hazard = (await pinOf(ctx, task.subjectId)) as Doc<'hazards'>;
    if (args.verb === 'promote') {
      const reason = required(args.reason);
      const type = args.type ?? promotionTargetFor(hazard.type) ?? undefined;
      if (type === undefined) throw new ConvexError(PASS_NO_TYPE);
      const note = args.note?.trim();
      const { actionId } = await promoteHazardImpl(ctx, actor, {
        hazardId: hazard._id,
        type,
        ...(note ? { note } : {}),
        reason,
      });
      return corpusDecisionResult(ctx, actor._id, task._id, actionId);
    }
    const actionId = await leaveHiddenImpl(ctx, actor, task, args.reason);
    return corpusDecisionResult(ctx, actor._id, task._id, actionId);
  },
});

/**
 * *Leave hidden*'s write (the decision's, and undoing a reopen): the `leave_hidden` row on the task,
 * then the task decided so with it. Nothing on the pin changes. The caller asked the rule.
 */
export async function leaveHiddenImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  reason: string | undefined,
): Promise<Id<'moderationActions'>> {
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'leave_hidden',
    targetType: 'corpusTask',
    targetId: task._id,
    reason: reason?.trim() || LEFT_HIDDEN_RECORD,
    metadata: { hazardId: task.subjectId, season: task.season, waterBodyId: task.waterBodyId },
    createdAt: Date.now(),
  });
  await syncPassTaskRow(ctx, task, { leaveHidden: true, actionId, actorId: actor._id });
  return actionId;
}

/**
 * Why a task can't be reopened now (`null`: it can): it must be a pin the current pass left hidden,
 * and the pin must still wait — the rung's own words otherwise. The write and the undo's offer ask it.
 */
export async function reopenRefusal(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'> | null,
): Promise<string | null> {
  if (task === null) return NO_SUCH_TASK;
  if (task.status === 'left') return TASK_LEFT[task.leftBecause ?? 'notAsserted'];
  if (task.status !== 'decided' || task.decision !== 'left_hidden') return PASS_NOT_LEFT_HIDDEN;
  if (!(await passOfTaskIsCurrent(ctx, task))) return TASK_LEFT.ended;
  return pinRung(await pinOf(ctx, task.subjectId)).refusal('promoteCandidate');
}

/**
 * *Reopen*'s write (the decision's, and undoing a *Leave hidden*): the `reopen_corpus_task` row, then
 * the task open again (its own decision taken back, the pass reopened with it, fork 13).
 */
export async function reopenCorpusTaskImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  reason: string | undefined,
): Promise<Id<'moderationActions'>> {
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'reopen_corpus_task',
    targetType: 'corpusTask',
    targetId: task._id,
    reason: reason?.trim() || REOPENED_RECORD,
    metadata: {
      hazardId: task.subjectId,
      season: task.season,
      waterBodyId: task.waterBodyId,
      leftHiddenBy: task.decisionActionId,
    },
    createdAt: Date.now(),
  });
  await syncPassTaskRow(ctx, task, { dropOwn: 'any', actorId: actor._id });
  return actionId;
}

/** Reopen a task left hidden: the pin, still waiting, is asked again. */
export const reopenCorpusTask = mutation({
  args: { taskId: v.id('corpusTasks'), reason: v.optional(v.string()) },
  handler: async (ctx, args): Promise<CorpusDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    const task = await ctx.db.get(args.taskId);
    const refused = await reopenRefusal(ctx, task);
    if (refused !== null) throw new ConvexError(refused);
    const open = task as Doc<'corpusTasks'>;
    const actionId = await reopenCorpusTaskImpl(ctx, actor, open, args.reason);
    return corpusDecisionResult(ctx, actor._id, open._id, actionId);
  },
});

/** A tab's count read to a cap: `capped` when the count is a floor (*100+*). */
export type CappedCount = { count: number; capped: boolean };

/**
 * **One pass lane's tab count** (GR40), beside `lanes`' open counts: Recurrence's *1 winter* (the pass
 * row's tally at its opening, exact), *Suppressed*, *Promoted* and *Stale* (corpus-wide, every season,
 * read to {@link TAB_COUNT_CAP} + 1 rows); Promotion candidates' *Promoted* and *Left hidden* (the
 * season's decided tasks, read to twice the cap together — `capped` when that read filled).
 */
export type PassTabCount = CappedCount & { season: number | null };

/** A tab's count reads at most this many rows and one more (*100+* past it, as the boards draw). */
export const TAB_COUNT_CAP = 100;

/**
 * The pass lanes' tab counts (GR40), **one tab a query**, for the lanes' tab strips. Off `lanes`' read
 * (the sidebar's re-runs on every task's change), and one tab a query because Recurrence's read
 * pattern rows, each up to a lake's 2,000 member ids and a 500-vertex shape (~95 kB): three tabs of
 * 101 such rows in one transaction would pass its 16 MiB read, where one tab reads under 10 MB.
 */
export const tabCount = query({
  args: { lane: literals(['recurrence', 'promotion'] as const), tab: v.string() },
  handler: async (ctx, { lane, tab }): Promise<PassTabCount> => {
    await requireCapability(ctx, 'corpus.read');
    const capped = (n: number): CappedCount => ({
      count: Math.min(n, TAB_COUNT_CAP),
      capped: n > TAB_COUNT_CAP,
    });
    const season = await passSeasonOfTabs(ctx);
    if (lane === 'recurrence') {
      switch (tab) {
        case 'oneWinter': {
          const pass = season === null ? null : await passOfSeason(ctx, season);
          return { season, count: pass?.oneWinter ?? 0, capped: false };
        }
        case 'suppressed': {
          const rows = await ctx.db
            .query('hazardRecurrence')
            .withIndex('by_suppressed', (q) => q.gt('suppressedAt', 0))
            .take(TAB_COUNT_CAP + 1);
          return { season, ...capped(rows.length) };
        }
        case 'promoted': {
          const rows = await ctx.db
            .query('hazardRecurrence')
            .withIndex('by_promoted', (q) => q.gt('promotedToFeatureId', '' as Id<'bodyFeatures'>))
            .take(TAB_COUNT_CAP + 1);
          return { season, ...capped(rows.length) };
        }
        case 'stale': {
          const rows = await ctx.db
            .query('hazardRecurrence')
            .withIndex('by_stale', (q) => q.gt('staleSince', 0))
            .take(TAB_COUNT_CAP + 1);
          return { season, ...capped(rows.length) };
        }
      }
    } else if (tab === 'promoted' || tab === 'leftHidden') {
      if (season === null) return { season, count: 0, capped: false };
      const decided = await ctx.db
        .query('corpusTasks')
        .withIndex('by_season_lane_status', (q) =>
          q.eq('season', season).eq('lane', 'promotion').eq('status', 'decided'),
        )
        .take(2 * TAB_COUNT_CAP + 1);
      const decision = tab === 'promoted' ? 'promoted' : 'left_hidden';
      const n = decided.filter((t) => t.decision === decision).length;
      return {
        season,
        count: Math.min(n, TAB_COUNT_CAP),
        capped: decided.length > 2 * TAB_COUNT_CAP || n > TAB_COUNT_CAP,
      };
    }
    throw new ConvexError(PASS_NO_SUCH_TAB);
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
