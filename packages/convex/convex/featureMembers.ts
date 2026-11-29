/**
 * **A known feature's member pins, linked and cleared in steps** (B01-7d, the governor's ruling on the
 * decisions' member loops). A pattern can hold a lake's 2,000 pins, and a get and a patch for each
 * inside the decision's own transaction ran past a mutation's second: promoting a 2,000-pin pattern
 * timed out, and a demote or a reactivate of one took ~0.9 s.
 *
 * So a decision — a pattern's promotion (`recurrence.promoteFromRecurrenceImpl`), a demote or a
 * reactivate (`bodyFeatures.demoteImpl`, `reactivateImpl`) — writes in its own transaction its audit
 * row, the feature's and the pattern's state, the pattern's own pass task, and **the list of member
 * ids its job walks**, as its row's snapshot ({@link handMembersToJob}). The members' backlinks
 * (`hazards.promotedToFeatureId`) and their Promotion candidates tasks follow in this job: a page of
 * at most {@link MEMBER_PAGE} ids a run, one slice of the list per execution, the next page scheduled
 * until the list is walked.
 *
 * **One rule, from the feature as it stands** ({@link linkMembersPage}): a feature on the map links
 * every member that is free; one off it clears every member that points at it — each changed pin's
 * task re-synced with the decision's row (GR35, GR37), so `reopenTask` for that row finds them. A
 * page runs only while the feature's `linkActionId` names its decision: a later decision (an undo,
 * say) stamps its own and schedules its own job, which owns the pins from then on, and the earlier
 * job stops at its next page. Idempotent: a page walked twice changes nothing the first didn't.
 *
 * **The list is the promotion's** — the pattern's members as it was promoted, handed on from
 * decision to decision (a demote takes its last decision's list, a reactivate its demote's) — so
 * a pin that joined the pattern after its promotion (a recompute adds members and links none) is
 * never linked by a reactivate it was never cleared by. A feature from before this job keeps the old
 * walk: its patterns' members as they stand.
 *
 * **Until a page runs** the members read as they were: a promoted pattern's pins still free (their
 * tasks open for those moments), a demoted feature's pins still pointing at it — which no reader
 * takes as provenance without asking the feature (the skater drawer reads `feature.active`; a
 * withdrawal asks the same, `hazardWithdrawal.ts`).
 *
 * **A page that throws** — or reads past its own limits — rolls back alone and is recorded in
 * `jobFailures` (`featureMembers`, keyed by the feature, scoped by the decision's row), tried again
 * shortly from where it stood, and parked at the third failure in a row; the daily retry
 * (`recurringJobs.retryParkedDaily`) walks it from the start, which the rule makes safe. Nothing here
 * says anything about the ice (D3): a backlink is provenance about a record.
 */

import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, type QueryCtx } from './_generated/server';
import { readSnapshot, writeSnapshot } from './lib/audit';
import { syncPassTasks } from './lib/corpusPass';
import type { FeatureMembersSnapshot } from './lib/corpusRules/knownFeatures';
import {
  affords,
  asItem,
  clearFailure,
  failureOf,
  type Isolated,
  type ItemBudget,
  type Limits,
  MiB,
  recordFailure,
  runIsolated,
} from './lib/recurringWork';

/** Member ids one page walks at most (it stops sooner when its transaction runs low). */
export const MEMBER_PAGE = 500;

/**
 * What one page may spend, its nested transaction's own limits: well inside a transaction's (16 MiB
 * and 32,000 documents read, 4,096 ranges, 16,000 writes), so the run that drives it, or the daily
 * retry, always has room for it and the failure it may record.
 */
export const MEMBER_PAGE_LIMITS: Limits = {
  bytesRead: 12 * MiB,
  documentsRead: 12_000,
  databaseQueries: 3_000,
  documentsWritten: 4_000,
};

/**
 * One member's worst cost in the loop — the pin read at a whole document, and patched — and what the
 * page keeps back past it: the lake's standing (a lake weighs up to a mebibyte), the pass row and the
 * counts. The page asks before each member past the first, so a page of heavy pins stops early and its
 * next page goes on from there, never a page that fails at its limits.
 */
const MEMBER_COST: ItemBudget = {
  limits: { bytesRead: 1 * MiB, documentsRead: 2, databaseQueries: 2, documentsWritten: 1 },
  reserve: { bytesRead: 2 * MiB, documentsRead: 100, databaseQueries: 50, documentsWritten: 50 },
};

/**
 * What the sync after the loop spends for each pin the loop changed — the pin read again, its task
 * found by its key, read, patched and its counts moved — kept back as the loop goes (measured on a
 * real backend: about 4 documents, 3 ranges and one write a pin, past the loop's own). The bytes kept
 * back are what the loop itself has read: the sync reads each changed pin once more.
 */
const SYNC_PER_PIN = { documentsRead: 5, databaseQueries: 4, documentsWritten: 2 };

/**
 * What a cleared pin's sync adds: a task coming back from *promoted* asks its own newest rows whether
 * it was left hidden (one range, at most four small rows). A link never does — its task is decided.
 */
const SYNC_PER_CLEARED_PIN = { documentsRead: 4, databaseQueries: 1 };

/** {@link MEMBER_COST} with the sync's share for the pins changed so far kept back too. */
function memberBudget(loopBytes: number, changed: number, clearing: boolean): ItemBudget {
  const r = MEMBER_COST.reserve;
  const docs = SYNC_PER_PIN.documentsRead + (clearing ? SYNC_PER_CLEARED_PIN.documentsRead : 0);
  const queries =
    SYNC_PER_PIN.databaseQueries + (clearing ? SYNC_PER_CLEARED_PIN.databaseQueries : 0);
  return {
    limits: MEMBER_COST.limits,
    reserve: {
      bytesRead: r.bytesRead + loopBytes,
      documentsRead: r.documentsRead + docs * changed,
      databaseQueries: r.databaseQueries + queries * changed,
      documentsWritten: r.documentsWritten + SYNC_PER_PIN.documentsWritten * changed,
    },
  };
}

/**
 * The most a page's patches may write. A patch rewrites the whole pin, and a pin can weigh up to a
 * document: past this the page stops and its next page goes on, so a page of heavy pins stays far
 * inside a transaction's 16 MiB of writes — and inside a deployment's write rate (a local backend
 * refuses past 4 MiB a second, which a page of 500 pins of 1,000 vertices passed on the proof).
 */
export const MEMBER_PAGE_WRITE_BYTES = 2 * MiB;

/** After a page that wrote more than this, the next waits {@link HEAVY_PAGE_PAUSE_MS}: the write rate. */
const HEAVY_PAGE_BYTES = MiB;
const HEAVY_PAGE_PAUSE_MS = 1_000;

/** A failed page is tried again from where it stood after this long, until it is parked. */
export const MEMBER_RETRY_MS = 5 * 60_000;

/** One job's place: the feature, the decision that owns its pins, and the next id of the list. */
type JobArgs = {
  featureId: Id<'bodyFeatures'>;
  actionId: Id<'moderationActions'>;
  start: number;
};

/** What a page did: whether its decision still owns the feature, and where the next page starts. */
export type MemberPageOutcome = { current: boolean; next: number | null; wrote?: number };

/**
 * **In the decision's transaction**: the feature stamped with the decision's row (`linkActionId`),
 * the list of members its job walks written as that row's snapshot, and the job's first page
 * scheduled. A decision with no members to walk (a feature from a pin) stamps the row alone, so any
 * job still running for an earlier decision stops.
 */
export async function handMembersToJob(
  ctx: MutationCtx,
  featureId: Id<'bodyFeatures'>,
  actionId: Id<'moderationActions'>,
  members: readonly Id<'hazards'>[],
): Promise<void> {
  await ctx.db.patch(featureId, { linkActionId: actionId });
  if (members.length === 0) return;
  await writeSnapshot(ctx, actionId, { members: [...members] } satisfies FeatureMembersSnapshot);
  await ctx.scheduler.runAfter(0, internal.featureMembers.run, { featureId, actionId, start: 0 });
}

/** The member ids a decision handed its job — its row's snapshot — or none. */
export async function membersHandedBy(
  ctx: QueryCtx,
  actionId: Id<'moderationActions'>,
): Promise<Id<'hazards'>[]> {
  return (await readSnapshot<FeatureMembersSnapshot>(ctx, actionId))?.members ?? [];
}

/**
 * The list a demote hands on: the one the feature's last decision walked (the promotion's, passed
 * along), or `null` for a feature no decision of this job has touched — the caller then walks its
 * patterns' members as they stand, as the demote did before.
 */
export async function lastMemberList(
  ctx: QueryCtx,
  feature: Pick<Doc<'bodyFeatures'>, 'linkActionId'>,
): Promise<Id<'hazards'>[] | null> {
  if (feature.linkActionId === undefined) return null;
  return membersHandedBy(ctx, feature.linkActionId);
}

/**
 * **One page of a feature's members** (the job's whole rule): nothing when the feature has gone or a
 * later decision owns its pins; otherwise the next slice of the decision's list, each member linked
 * when the feature is on the map and the member is free, or cleared when the feature is off the map
 * and the member points at it — and each changed pin's pass task re-synced with the decision's row
 * and person. Stops before a member its transaction could no longer afford.
 */
export async function linkMembersPage(ctx: MutationCtx, args: JobArgs): Promise<MemberPageOutcome> {
  const feature = await ctx.db.get(args.featureId);
  if (feature === null || feature.linkActionId !== args.actionId) {
    return { current: false, next: null };
  }
  const list = await membersHandedBy(ctx, args.actionId);
  const end = Math.min(list.length, args.start + MEMBER_PAGE);
  const want = feature.active ? feature._id : undefined;
  const changed: Id<'hazards'>[] = [];
  let at = args.start;
  const from = await ctx.meta.getTransactionMetrics();
  let wrote = 0;
  for (; at < end; at++) {
    if (at > args.start) {
      const now = await ctx.meta.getTransactionMetrics();
      wrote = now.bytesWritten.used - from.bytesWritten.used;
      if (wrote >= MEMBER_PAGE_WRITE_BYTES) break;
      const loopBytes = now.bytesRead.used - from.bytesRead.used;
      if (!(await affords(ctx, memberBudget(loopBytes, changed.length, want === undefined)))) break;
    }
    const memberId = list[at] as Id<'hazards'>;
    const member = await ctx.db.get(memberId);
    if (member === null) continue;
    const moves =
      want === undefined
        ? member.promotedToFeatureId === feature._id
        : member.promotedToFeatureId === undefined;
    if (!moves) continue;
    await ctx.db.patch(memberId, { promotedToFeatureId: want });
    changed.push(memberId);
  }
  if (changed.length > 0) {
    const decision = await ctx.db.get(args.actionId);
    await syncPassTasks(ctx, 'candidate', changed, {
      actionId: args.actionId,
      ...(decision !== null ? { actorId: decision.actorId } : {}),
    });
  }
  return { current: true, next: at < list.length ? at : null, wrote };
}

/**
 * A page's outcome, recorded: progress clears the feature's failure (a superseded job clears only
 * its own), the next page is scheduled while there is one, and a failure counts — tried again from
 * where it stood shortly, parked at the third. `byDailyRetry` re-stamps a parked one as just tried.
 */
async function afterPage(
  ctx: MutationCtx,
  args: JobArgs,
  one: Isolated<MemberPageOutcome>,
  opts: { byDailyRetry?: boolean } = {},
): Promise<'freed' | 'failed'> {
  if (!one.ok) {
    // An earlier decision's failure on this feature is moot (its job stopped): this one counts anew.
    const prior = await failureOf(ctx, 'featureMembers', args.featureId);
    const mine = prior !== null && prior.scope === args.actionId;
    if (prior !== null && !mine) await ctx.db.delete(prior._id);
    // A job parked already waits for the daily retry, whichever run of it failed again.
    const wasParked = mine && prior.parkedAt !== undefined;
    const parked = await recordFailure(
      ctx,
      'featureMembers',
      args.featureId,
      one.errorClass,
      Date.now(),
      {
        scope: args.actionId,
        ...(opts.byDailyRetry ? { byDailyRetry: true } : {}),
      },
    );
    if (parked === 'failed' && !wasParked && !opts.byDailyRetry) {
      await ctx.scheduler.runAfter(MEMBER_RETRY_MS, internal.featureMembers.run, args);
    }
    return 'failed';
  }
  const failure = await failureOf(ctx, 'featureMembers', args.featureId);
  if (failure !== null && (one.value.current || failure.scope === args.actionId)) {
    await clearFailure(ctx, 'featureMembers', args.featureId);
  }
  if (one.value.next !== null) {
    const pause = (one.value.wrote ?? 0) > HEAVY_PAGE_BYTES ? HEAVY_PAGE_PAUSE_MS : 0;
    await ctx.scheduler.runAfter(pause, internal.featureMembers.run, {
      ...args,
      start: one.value.next,
    });
  }
  return 'freed';
}

const jobArgs = {
  featureId: v.id('bodyFeatures'),
  actionId: v.id('moderationActions'),
  start: v.number(),
};

/** One page, as its own nested transaction (the run's and the daily retry's item). */
export const page = internalMutation({
  args: jobArgs,
  handler: (ctx, args): Promise<MemberPageOutcome> =>
    asItem(args.featureId, () => linkMembersPage(ctx, args)),
});

/** **The job**: one page under its own limits, its outcome recorded, the next page scheduled. */
export const run = internalMutation({
  args: jobArgs,
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const one = await runIsolated<MemberPageOutcome>(
      ctx,
      internal.featureMembers.page,
      args,
      MEMBER_PAGE_LIMITS,
    );
    await afterPage(ctx, args, one);
    return null;
  },
});

/** What the daily retry keeps back past a page: the failure it records and its own walk's next. */
const RETRY_PAGE: ItemBudget = {
  limits: MEMBER_PAGE_LIMITS,
  reserve: { bytesRead: MiB, documentsRead: 200, databaseQueries: 100, documentsWritten: 100 },
};

/**
 * **The daily retry of a parked job** (`recurringJobs.retryParkedDaily`): the least recently tried
 * parked feature, its job walked again from the start — its first page here, as its own nested
 * transaction, and the rest scheduled. A feature gone, or owned by a later decision since (whose own
 * job walks its pins), has nothing left to try: its row is cleared. `defer` when this transaction
 * can't afford a page: the retry continues in a fresh one.
 */
export async function retryParkedFeatureMembers(
  ctx: MutationCtx,
  cutoff: number,
): Promise<'freed' | 'failed' | 'none' | 'defer'> {
  const row = await ctx.db
    .query('jobFailures')
    .withIndex('by_job_parked', (q) =>
      q.eq('job', 'featureMembers').gt('parkedAt', 0).lt('parkedAt', cutoff),
    )
    .first();
  if (row === null) return 'none';
  const featureId = ctx.db.normalizeId('bodyFeatures', row.key);
  const actionId =
    row.scope === undefined ? null : ctx.db.normalizeId('moderationActions', row.scope);
  const feature = featureId === null ? null : await ctx.db.get(featureId);
  if (featureId === null || actionId === null || feature?.linkActionId !== actionId) {
    await clearFailure(ctx, 'featureMembers', row.key);
    return 'freed';
  }
  if (!(await affords(ctx, RETRY_PAGE))) return 'defer';
  const args = { featureId, actionId, start: 0 };
  const one = await runIsolated<MemberPageOutcome>(
    ctx,
    internal.featureMembers.page,
    args,
    MEMBER_PAGE_LIMITS,
  );
  return afterPage(ctx, args, one, { byDailyRetry: true });
}
