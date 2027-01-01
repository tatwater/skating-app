/**
 * Polymorphic helpful/unhelpful thumbs (D50 decision 4) — the manual, human-in-the-loop trust lever.
 * The **same** one-vote-per-user rule + UI drive ratings for both reports and hazards via a
 * `(targetType, targetId)` discriminator, so a hazard (which ships with only the three-tier confirmation
 * vote) also gets a thumb.
 *
 * The asymmetry is the whole point (D50/D3):
 *   - **helpful**   → `helpful_thumb` points to the target's author (+ badge recompute + `report_rated`
 *                     notice). A boost.
 *   - **unhelpful** → **never a public penalty, never hides the target** (visibility of safety content is
 *                     not score-gated, D3). It only accumulates; once a target crosses a net-unhelpful
 *                     threshold it's routed to the Phase-07 mod queue via an `auto_low_quality` content
 *                     flag — surfaced for a human, not auto-actioned.
 *
 * **Block-aware (founder call):** a thumbs-**down** from a user in a block relationship (either
 * direction) may be a grudge, so it's kept as theirs and never counted (`uncounted`, D730); a thumbs-**up**
 * always counts. Trust is otherwise global
 * (one score, not per-viewer). A rater can never rate their own content.
 *
 * **A rating can be taken back** (`takeBack`, D665): the row goes, with its points and a notice not yet sent.
 */

import { AUTO_LOW_QUALITY_NET_UNHELPFUL, type BadgeType, RATING_TARGET_TYPES } from '@skating/core';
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
import { fulfillBountyOnHelpful } from './bounties';
import { getCurrentProfile, requireContributor } from './lib/auth';
import { fileOrBumpAutoFlag } from './lib/autoFlag';
import { enqueueActorNotification } from './lib/notificationQueue';
import { blockedEitherWay, hasBlocked } from './lib/reportVisibility';
import {
  awardPointEvent,
  checkAndAwardBadges,
  takeBackHelpful,
  tallyThumbs,
} from './lib/reputation';
import { literals } from './lib/validators';

type RatingTargetType = Doc<'reportRatings'>['targetType'];

/** A rated thing's author (the earner of a helpful thumb) and whether it's shown; `null` once it's gone. */
async function findRatingTarget(
  ctx: QueryCtx,
  targetType: RatingTargetType,
  targetId: string,
): Promise<{ authorId: Id<'profiles'>; visible: boolean } | null> {
  if (targetType === 'report') {
    const id = ctx.db.normalizeId('reports', targetId);
    const report = id && (await ctx.db.get(id));
    if (!report) return null;
    return { authorId: report.authorId, visible: report.moderationStatus === 'visible' };
  }
  const id = ctx.db.normalizeId('hazards', targetId);
  const hazard = id && (await ctx.db.get(id));
  if (!hazard) return null;
  return { authorId: hazard.createdByUserId, visible: hazard.moderationStatus === 'visible' };
}

/** The target, or `null` if it can't be rated: a hidden/removed report/hazard isn't shown (D32). */
async function loadRatingTarget(
  ctx: QueryCtx,
  targetType: RatingTargetType,
  targetId: string,
): Promise<{ authorId: Id<'profiles'> } | null> {
  const target = await findRatingTarget(ctx, targetType, targetId);
  return target?.visible ? target : null;
}

/** This rater's existing vote on a target, if any (one row per `(rater, target)`, decision 4). */
async function findExistingRating(
  ctx: QueryCtx,
  raterId: Id<'profiles'>,
  targetType: RatingTargetType,
  targetId: string,
): Promise<Doc<'reportRatings'> | null> {
  return ctx.db
    .query('reportRatings')
    .withIndex('by_rater_target', (q) =>
      q.eq('raterId', raterId).eq('targetType', targetType).eq('targetId', targetId),
    )
    .unique();
}

/**
 * Route a target to the Phase-07 mod queue once its net-unhelpful (unhelpful − helpful) reaches the
 * threshold — a single `auto_low_quality` content flag, deduped per target (never one-per-downvoter),
 * attributed to the vote that crossed the line. **Never hides** the target (D3). No-op below threshold
 * or if the flag already exists.
 *
 * Returns the flag this vote was counted on, which the rating keeps: taking the rating back takes the
 * count back with it (`takeBack`).
 */
async function maybeAutoFlag(
  ctx: MutationCtx,
  targetType: RatingTargetType,
  targetId: string,
  triggeredByRaterId: Id<'profiles'>,
  /**
   * True when this rater had no prior vote here — i.e. a *person* newly pushed the target down,
   * rather than one who already voted changing their mind. See `countsAsOccurrence` below.
   */
  isFirstVoteByRater: boolean,
): Promise<Id<'contentFlags'> | undefined> {
  const { helpful, unhelpful } = await tallyThumbs(ctx, targetType, targetId);
  if (unhelpful - helpful < AUTO_LOW_QUALITY_NET_UNHELPFUL) return undefined;
  // Bundled (A02): a target that keeps crossing the threshold bumps one row's count rather than
  // filing an identical flag each time. The dedup used to live here, spelled out a second time in
  // `contradictions.ts` — see `lib/autoFlag.ts` for why the shared version never reopens a resolved
  // row.
  //
  // **Only a rater's first vote counts as an occurrence.** This function runs on every verdict
  // *change* to unhelpful, so without that, one person flipping helpful↔unhelpful on someone else's
  // report could run the count up indefinitely — and `occurrences` is what a moderator reads to
  // decide the D57 lever, so it has to be a fact about the content rather than something a rater can
  // author. Counting first votes only makes it "how many people pushed this over the line", which is
  // both meaningful and un-inflatable. A flag is still *filed* on a flip when none exists yet.
  //
  // A rating taken back and given again is a first vote too. Its count went with it, so it counts again,
  // except for whoever the open flag was filed over: theirs is the count that stayed.
  const open = await ctx.db
    .query('contentFlags')
    .withIndex('by_target_status_reason', (q) =>
      q
        .eq('targetType', targetType)
        .eq('targetId', targetId)
        .eq('status', 'open')
        .eq('reason', 'auto_low_quality'),
    )
    .first();
  const counts = isFirstVoteByRater && open?.flaggerId !== triggeredByRaterId;
  const { flagId, filed } = await fileOrBumpAutoFlag(ctx, {
    targetType,
    targetId,
    reason: 'auto_low_quality',
    flaggerId: triggeredByRaterId, // the downvote that crossed the line; `reason` marks it system-generated
    countsAsOccurrence: counts,
  });
  return counts || filed ? flagId : undefined;
}

/**
 * A rating that had been counted on an automatic flag, taken back or counted no more: one fewer person. The flag itself
 * stays for a moderator to answer, and the one it was filed over stays counted, since it takes one to ask.
 */
async function uncountOnFlag(ctx: MutationCtx, rating: Doc<'reportRatings'>): Promise<void> {
  if (rating.countedFlagId === undefined) return;
  const flag = await ctx.db.get(rating.countedFlagId);
  if (flag?.status !== 'open' || flag.flaggerId === rating.raterId) return;
  await ctx.db.patch(flag._id, { occurrences: Math.max(1, (flag.occurrences ?? 1) - 1) });
}

/** The badge the hazards someone has confirmed or rated count to. */
const WATCHDOG: BadgeType = 'watchdog';

/** How many of an author's newest bell rows are read for one that already told them of a rating. */
const TOLD_ROWS_READ = 50;

/** Whether the author's bell already says this person found this helpful. */
async function alreadyTold(
  ctx: MutationCtx,
  authorId: Id<'profiles'>,
  targetId: string,
  raterId: Id<'profiles'>,
): Promise<boolean> {
  const rows = await ctx.db
    .query('notifications')
    .withIndex('by_user', (q) => q.eq('userId', authorId))
    .order('desc')
    .take(TOLD_ROWS_READ);
  return rows.some((row) => {
    if (row.type !== 'report_rated') return false;
    const told = row.payload as { kind?: unknown; targetId?: unknown; actorIds?: unknown } | null;
    return (
      told?.kind === 'thumb' &&
      told.targetId === targetId &&
      Array.isArray(told.actorIds) &&
      told.actorIds.includes(raterId)
    );
  });
}

/**
 * Tell a target's author their content was thumbed helpful — via the settle queue (A08 / D169), so a
 * thumb retracted inside the window never sends, and five thumbs inside it become one row. The flush
 * re-reads each rater's verdict before delivering. Once per person and thing: pressing it on and off
 * isn't news each time.
 */
async function notifyHelpful(
  ctx: MutationCtx,
  authorId: Id<'profiles'>,
  targetType: RatingTargetType,
  targetId: string,
  raterId: Id<'profiles'>,
): Promise<void> {
  if (await alreadyTold(ctx, authorId, targetId, raterId)) return;
  await enqueueActorNotification(ctx, {
    recipientId: authorId,
    actorId: raterId,
    targetId,
    trigger: { kind: 'thumb', targetType, targetId, actorIds: [raterId] },
  });
}

/**
 * Cast (or change) a helpful/unhelpful thumb on a report or hazard. Returns the rating row id, whether or not
 * it's one that counts. Idempotent per verdict; changing your
 * verdict reconciles points honestly (a retracted helpful takes its award out of the ledger).
 *
 * **Whether a thumbs-down counts is settled when it's pressed** (D730). A block made after leaves a counted one
 * counted, and a block lifted after leaves an uncounted one as it is until it's pressed again.
 */
export const rate = mutation({
  args: {
    targetType: literals(RATING_TARGET_TYPES),
    targetId: v.string(),
    verdict: literals(['helpful', 'unhelpful'] as const),
    // Set when the rater is a bounty's requester rating a fulfilling report — carried through so the
    // bounty fulfillment check (Convex bounties, commit 3) can flip the bounty on a helpful rating.
    bountyId: v.optional(v.id('bounties')),
  },
  handler: async (ctx, { targetType, targetId, verdict, bountyId }) => {
    const rater = await requireContributor(ctx);

    const target = await loadRatingTarget(ctx, targetType, targetId);
    if (!target) throw new ConvexError('Rating target not found');
    if (target.authorId === rater._id) throw new ConvexError('You cannot rate your own content');

    // A thumbs-down across a block, either way (D32), is a possible grudge: theirs, and not counted. Nothing
    // in the answer says so, as the person voting may be the one who was blocked. Thumbs-up always counts.
    // Somebody who did the blocking isn't offered this one on the web (`summaryForTarget`'s `blockedByYou`, D647).
    const uncounted =
      verdict === 'unhelpful' && (await blockedEitherWay(ctx, rater._id, target.authorId));

    const existing = await findExistingRating(ctx, rater._id, targetType, targetId);
    // Pressed again with the block lifted since, an uncounted one is given for the first time.
    const countsNow = existing?.uncounted === true && !uncounted;
    if (existing?.verdict === verdict && !countsNow) {
      // A no-op re-vote normally short-circuits. But the requester may have already thumbed this report
      // helpful from the *feed* (where `ThumbControl` renders with no `bountyId`), then opened the bounty
      // page and clicked the already-active helpful button (this time *with* `bountyId`) to fulfill. The
      // verdict is unchanged — so we skip the points/badge/notify churn — but we must STILL run the
      // fulfillment check, or the bounty is left permanently un-fulfillable through that report. Safe to
      // call unconditionally: `fulfillBountyOnHelpful` is fully guarded (open + requester + attached) and
      // idempotent, so a plain re-click on an already-fulfilled bounty is a no-op.
      if (verdict === 'helpful' && bountyId !== undefined && targetType === 'report') {
        const reportId = ctx.db.normalizeId('reports', targetId);
        if (reportId) await fulfillBountyOnHelpful(ctx, { bountyId, reportId, raterId: rater._id });
      }
      return existing._id; // no-op re-vote (bounty fulfillment aside)
    }

    const now = Date.now();
    let ratingId: Id<'reportRatings'>;
    if (existing) {
      // Verdict change. If they retract a helpful (→ unhelpful), reverse the award honestly.
      if (existing.verdict === 'helpful') await takeBackHelpful(ctx, target.authorId, targetId);
      // One that isn't counted is on no flag either, and a switch from *Helpful* to it asks nobody: the next
      // one that counts does. Nor are the rater's own badges worked out at the press, as they never are here.
      if (uncounted) await uncountOnFlag(ctx, existing);
      await ctx.db.patch(existing._id, {
        verdict,
        createdAt: now,
        uncounted: uncounted ? true : undefined,
        ...(uncounted ? { countedFlagId: undefined } : {}),
      });
      ratingId = existing._id;
    } else {
      ratingId = await ctx.db.insert('reportRatings', {
        targetType,
        targetId,
        raterId: rater._id,
        ...(bountyId !== undefined ? { bountyId } : {}),
        verdict,
        createdAt: now,
        ...(uncounted ? { uncounted } : {}),
      });
    }

    if (verdict === 'helpful') {
      await awardPointEvent(ctx, {
        userId: target.authorId,
        reason: 'helpful_thumb',
        refId: targetId,
      });
      await notifyHelpful(ctx, target.authorId, targetType, targetId, rater._id);
      // A requester thumbing a fulfilling report helpful fulfills the bounty (Phase 06, decisions 10–11).
      if (bountyId !== undefined && targetType === 'report') {
        const reportId = ctx.db.normalizeId('reports', targetId);
        if (reportId) {
          await fulfillBountyOnHelpful(ctx, { bountyId, reportId, raterId: rater._id });
        }
      }
    } else if (!uncounted) {
      const countedFlagId = await maybeAutoFlag(
        ctx,
        targetType,
        targetId,
        rater._id,
        existing === null || countsNow,
      );
      if (countedFlagId !== undefined) await ctx.db.patch(ratingId, { countedFlagId });
    }
    // Recompute the target author's badges from live stats (a thumb feeds Appreciated / Trusted Reporter
    // / Hazard Spotter). Runs on both branches: a retracted helpful can drop a badge back below threshold.
    await checkAndAwardBadges(ctx, target.authorId);

    return ratingId;
  },
});

/**
 * Take a rating back (D665), and what it set going with it: the public count (a tally of the rows), the
 * author's points and badges, and a notice still settling, which the flush drops when it finds no thumb
 * behind it. A notice already sent stays. So does a bounty the thumb fulfilled: that was settled, and the
 * author earned it (`fulfillBountyOnHelpful`). So does an automatic flag, which a moderator has been asked.
 *
 * `verdict` is the answer the person saw as theirs. If that isn't it anymore (a second press, another
 * tab), nothing happens and it returns `false`, so nothing is taken back twice. What was rated may have
 * been hidden or deleted since, and a block may stand between the two by now: the rating is still
 * theirs to take back, and only ever one they gave.
 */
export const takeBack = mutation({
  args: {
    targetType: literals(RATING_TARGET_TYPES),
    targetId: v.string(),
    verdict: literals(['helpful', 'unhelpful'] as const),
  },
  handler: async (ctx, { targetType, targetId, verdict }) => {
    const rater = await requireContributor(ctx);
    const existing = await findExistingRating(ctx, rater._id, targetType, targetId);
    if (existing?.verdict !== verdict) return false;

    await ctx.db.delete(existing._id);
    await uncountOnFlag(ctx, existing);
    const target = await findRatingTarget(ctx, targetType, targetId);
    if (target) {
      if (verdict === 'helpful') await takeBackHelpful(ctx, target.authorId, targetId);
      await checkAndAwardBadges(ctx, target.authorId);
      // Rating other people's hazards counts to a badge of the rater's own, which one fewer can only lose
      // them. In a write of its own: each reads a whole history, and both in one could be too much for it.
      if (targetType === 'hazard' && rater.badges?.includes(WATCHDOG)) {
        await ctx.scheduler.runAfter(0, internal.ratings.refreshBadges, { userId: rater._id });
      }
    }
    return true;
  },
});

/** One person's badges, worked out again in a write of their own (`takeBack`). */
export const refreshBadges = internalMutation({
  args: { userId: v.id('profiles') },
  handler: (ctx, { userId }) => checkAndAwardBadges(ctx, userId),
});

/**
 * A target's thumb tallies plus the viewer's own verdict — the read behind the thumbs control. Public
 * counts (helpful/unhelpful); `mine` is the caller's current verdict, or `null` if they haven't voted. The
 * counts always have the caller's own answer in them, so one that isn't counted reads to them as any does
 * (D730).
 *
 * `blockedByYou`: the caller blocked its author, so a thumbs-down from them isn't counted and isn't worth
 * offering (D647). Only their own block, never one against them: this must not be how they find out.
 */
export const summaryForTarget = query({
  args: { targetType: literals(RATING_TARGET_TYPES), targetId: v.string() },
  handler: async (ctx, { targetType, targetId }) => {
    const counts = await tallyThumbs(ctx, targetType, targetId);
    const viewer = await getCurrentProfile(ctx);
    let mine: Doc<'reportRatings'>['verdict'] | null = null;
    let blockedByYou = false;
    if (viewer) {
      const existing = await findExistingRating(ctx, viewer._id, targetType, targetId);
      mine = existing?.verdict ?? null;
      if (existing?.uncounted) counts.unhelpful += 1;
      const target = await loadRatingTarget(ctx, targetType, targetId);
      blockedByYou = target !== null && (await hasBlocked(ctx, viewer._id, target.authorId));
    }
    return { ...counts, mine, blockedByYou };
  },
});
