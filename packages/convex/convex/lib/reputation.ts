/**
 * Reputation ledger + denormalized counters + badge awarding (D50, Phase 06).
 *
 * `pointEvents` is the **audit ledger** (append-only, one row per earning event); `profiles`
 * `reputationPoints` / `bountyPoints` are the **denormalized running totals**, bumped in lockstep the
 * way `bumpContributionCount` maintains `reportCount`. Every point award goes through `awardPointEvent`,
 * which inserts the ledger row *and* bumps the right counter — trust reasons feed `reputationPoints`;
 * `bounty_fulfilled` is a separate currency feeding `bountyPoints` (decision 11), so the trust model
 * stays purely about report/hazard accuracy.
 *
 * Because the ledger is the source of truth, `backfillReputation` (see `reputation.ts`) can recompute
 * every counter + badge from it — so a mid-alpha weight change in `reputationConfig` is a replay, not a
 * migration (D40). The point weights live in `@skating/core` (the single Phase-07 tuning surface).
 */

import {
  type BadgeStats,
  deriveEarnedBadges,
  deriveTrustClass,
  POINT_WEIGHTS,
  type TrustClass,
} from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { notePoints } from './peopleRows';
import { takeCapped } from './scan';

/** Thumbs tallied for one report/hazard. A single item drawing more than this is a story in itself. */
const THUMB_TALLY_CAP = 500;
/**
 * Rows read from one user's *lifetime* history per badge family. These sets never stop growing for a
 * prolific contributor, so they need a bound; badges are cosmetic (D17), so a capped count can only
 * withhold a badge, never invent one — and the log names whose history outgrew it (A01).
 */
const USER_HISTORY_CAP = 1000;

type PointReason = Doc<'pointEvents'>['reason'];

/**
 * The cosmetic trust class for a profile, derived server-side for the **multi-author read surfaces**
 * (feed cards, comments, report/hazard/bounty authors). We return the derived class *string* — never the
 * raw number — from those queries so the "no raw score in the UI, except to admins" rule (D50 decision 5)
 * holds without every author payload shipping `reputationPoints` + a creation time. The single-author
 * profile read still returns raw points alongside this (the admin-visible number). `now` is threaded so
 * one query stamps every author against a single clock. `null` ⇒ no ring (below `trusted`, past the New
 * window). Boost-only ⇒ points never negative in Phase 06.
 */
export function trustClassFor(profile: Doc<'profiles'>, now: number): TrustClass | null {
  return deriveTrustClass(profile.reputationPoints, now - profile.createdAt);
}

/** True for the reasons whose delta is single-sourced in `POINT_WEIGHTS` (all bump `reputationPoints`). */
function isTrustReason(reason: PointReason): reason is keyof typeof POINT_WEIGHTS {
  return reason in POINT_WEIGHTS;
}

/** Adjust a profile's `reputationPoints` by `delta`, clamped at 0. A missing profile is a no-op. */
export async function bumpReputation(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  delta: number,
): Promise<void> {
  if (delta === 0) return;
  const profile = await ctx.db.get(userId);
  if (!profile) return;
  const reputationPoints = Math.max(0, profile.reputationPoints + delta);
  await ctx.db.patch(userId, { reputationPoints });
  // The People list's copy, so it can show the trust class without reading the profile.
  await notePoints(ctx, userId, reputationPoints);
}

/** Adjust a profile's `bountyPoints` by `delta`, clamped at 0 (absent ⇒ treated as 0). No-op if missing. */
export async function bumpBountyPoints(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  delta: number,
): Promise<void> {
  if (delta === 0) return;
  const profile = await ctx.db.get(userId);
  if (!profile) return;
  await ctx.db.patch(userId, { bountyPoints: Math.max(0, (profile.bountyPoints ?? 0) + delta) });
}

/**
 * The single entry point for awarding points: insert the `pointEvents` ledger row and bump the matching
 * counter. Trust reasons default their delta from `POINT_WEIGHTS` (the single-sourced weight);
 * `bounty_fulfilled` has no fixed weight — it's valued per-bounty, so the caller **must** pass `delta`
 * (`bounties.rewardPoints`), and it routes to `bountyPoints` rather than `reputationPoints`.
 *
 * An explicit `delta` overrides the default even for a trust reason. `backfillReputation` recomputes from
 * the net sum, so a negative row (what a retracted helpful thumb wrote before {@link takeBackHelpful}) replays
 * correctly.
 */
export async function awardPointEvent(
  ctx: MutationCtx,
  args: { userId: Id<'profiles'>; reason: PointReason; refId?: string; delta?: number },
): Promise<void> {
  const trust = isTrustReason(args.reason);
  let delta = args.delta;
  if (delta === undefined && isTrustReason(args.reason)) delta = POINT_WEIGHTS[args.reason];
  if (delta === undefined) {
    throw new Error(`awardPointEvent: reason "${args.reason}" requires an explicit delta`);
  }
  await ctx.db.insert('pointEvents', {
    userId: args.userId,
    delta,
    reason: args.reason,
    ...(args.refId !== undefined ? { refId: args.refId } : {}),
    createdAt: Date.now(),
  });
  if (trust) await bumpReputation(ctx, args.userId, delta);
  else await bumpBountyPoints(ctx, args.userId, delta);
}

/**
 * A helpful thumb taken back or switched: **its award's row goes**, and the points with it.
 *
 * It used to add a negative row, two for each time around, and what reads a thing's ledger rows stops at a
 * cap or doesn't stop at all (the recommended strip, *Corroborations* in the Inbox, an author's badges). So one person
 * pressing on and off could bury what other people had said about a report. Given and taken back any number
 * of times, it leaves nothing now.
 *
 * Awards don't say whose thumb they were for, so it is the newest one on this target. With none to find, the
 * points go by a negative row, as before.
 */
export async function takeBackHelpful(
  ctx: MutationCtx,
  authorId: Id<'profiles'>,
  targetId: string,
): Promise<void> {
  const award = await ctx.db
    .query('pointEvents')
    .withIndex('by_ref', (q) => q.eq('refId', targetId))
    .order('desc')
    .filter((q) =>
      q.and(
        q.eq(q.field('reason'), 'helpful_thumb'),
        q.eq(q.field('userId'), authorId),
        q.gt(q.field('delta'), 0),
      ),
    )
    .first();
  if (award === null) {
    const delta = -POINT_WEIGHTS.helpful_thumb;
    await awardPointEvent(ctx, {
      userId: authorId,
      reason: 'helpful_thumb',
      refId: targetId,
      delta,
    });
    return;
  }
  await ctx.db.delete(award._id);
  await bumpReputation(ctx, authorId, -award.delta);
}

/** One thing's thumbs, added up. One given across a block counts for nothing (D730). */
export function countThumbs(
  ratings: readonly Pick<Doc<'reportRatings'>, 'verdict' | 'uncounted'>[],
): { helpful: number; unhelpful: number } {
  const counted = ratings.filter((r) => !r.uncounted);
  const helpful = counted.filter((r) => r.verdict === 'helpful').length;
  return { helpful, unhelpful: counted.length - helpful };
}

/** Helpful / unhelpful thumb counts for one polymorphic rating target (reports + hazards, decision 4). */
export async function tallyThumbs(
  ctx: QueryCtx,
  targetType: Doc<'reportRatings'>['targetType'],
  targetId: string,
): Promise<{ helpful: number; unhelpful: number }> {
  const ratings = await takeCapped(
    ctx.db
      .query('reportRatings')
      .withIndex('by_target', (q) => q.eq('targetType', targetType).eq('targetId', targetId)),
    THUMB_TALLY_CAP,
    `tallyThumbs(${targetType}:${targetId})`,
  );
  return countThumbs(ratings);
}

/**
 * Recompute a user's badge stats from live rows (decision 6). Every field is a *quality-gated* count, so
 * `deriveEarnedBadges` in `@skating/core` is a pure threshold check over the result.
 *
 * **Scan cost.** This reads the user's whole ledger + their reports + their hazards (each with a thumb
 * tally) + their confirmations + their hazard thumbs — five *lifetime* histories, so it grows forever
 * for a prolific contributor rather than settling. A01 caps each at `USER_HISTORY_CAP` with a log; the
 * degradation is benign because badges are cosmetic (D17) — a capped count can only *withhold* a badge,
 * never invent one, and the log says whose history outgrew the cap. The real fix is incremental
 * counters or a scheduled recompute (the Phase 04 `contributionCounts` pattern), still deferred.
 * Kept a pure read so `backfillReputation` and the live paths share it.
 */
export async function computeBadgeStats(
  ctx: QueryCtx,
  userId: Id<'profiles'>,
): Promise<BadgeStats> {
  // Ledger-derived families — one `by_user` scan (helpful thumbs received, corroborations, measured
  // reports, bounties fulfilled all map 1:1 to a ledger reason).
  const events = await takeCapped(
    ctx.db.query('pointEvents').withIndex('by_user', (q) => q.eq('userId', userId)),
    USER_HISTORY_CAP,
    `computeBadgeStats.pointEvents(${userId})`,
  );
  let helpfulThumbsReceived = 0;
  let reportsCorroborated = 0;
  let measuredReports = 0;
  let bountiesFulfilled = 0;
  for (const e of events) {
    // Count **net** events, not rows. A retracted helpful once wrote a *compensating* negative-delta
    // `helpful_thumb` ledger row (`takeBackHelpful`), so a given-then-retracted thumb must net to zero
    // — counting rows would tally it as two and inflate the `Appreciated` badge (and the backfill,
    // which shares this fn). The other reasons never carry a negative delta today, so `unit` is a no-op
    // for them, but it keeps every family correct if reversals are added later.
    const unit = e.delta < 0 ? -1 : 1;
    if (e.reason === 'helpful_thumb') helpfulThumbsReceived += unit;
    else if (e.reason === 'report_corroborated') reportsCorroborated += unit;
    else if (e.reason === 'measured_thickness') measuredReports += unit;
    else if (e.reason === 'bounty_fulfilled') bountiesFulfilled += unit;
  }

  // Author's reports: `trusted_reporter` (≥2 helpful thumbs) and `straight_shooter` (a helpful
  // "don't skate" report — proxied by `skateQuality: 'poor'`, the strongest negative signal we store).
  const reports = await takeCapped(
    ctx.db.query('reports').withIndex('by_author', (q) => q.eq('authorId', userId)),
    USER_HISTORY_CAP,
    `computeBadgeStats.reports(${userId})`,
  );
  let reportsWithHelpfulThumbs = 0;
  let negativeReportsHelpful = 0;
  for (const r of reports) {
    if (r.moderationStatus !== 'visible') continue;
    const { helpful } = await tallyThumbs(ctx, 'report', r._id);
    if (helpful >= 2) reportsWithHelpfulThumbs++;
    if (r.skateQuality === 'poor' && helpful >= 1) negativeReportsHelpful++;
  }

  // Author's hazards: `hazard_spotter` = confirmed by ≥2 peers AND thumbed helpful by ≥2.
  const hazards = await takeCapped(
    ctx.db
      .query('hazards')
      .withIndex('by_author_and_water_body', (q) => q.eq('createdByUserId', userId)),
    USER_HISTORY_CAP,
    `computeBadgeStats.hazards(${userId})`,
  );
  let hazardsConfirmedHelpful = 0;
  for (const h of hazards) {
    if (h.moderationStatus !== 'visible') continue;
    const { helpful } = await tallyThumbs(ctx, 'hazard', h._id);
    if (h.confirmCount >= 2 && helpful >= 2) hazardsConfirmedHelpful++;
  }

  // `watchdog` = distinct hazards **reported by other people** that this user confirmed or thumbed.
  const actedOthersHazards = new Set<string>();
  const myConfirms = await takeCapped(
    ctx.db.query('hazardConfirmations').withIndex('by_user', (q) => q.eq('userId', userId)),
    USER_HISTORY_CAP,
    `computeBadgeStats.confirmations(${userId})`,
  );
  for (const c of myConfirms) {
    const h = await ctx.db.get(c.hazardId);
    if (h && h.createdByUserId !== userId) actedOthersHazards.add(c.hazardId);
  }
  const myRatings = await takeCapped(
    ctx.db.query('reportRatings').withIndex('by_rater', (q) => q.eq('raterId', userId)),
    USER_HISTORY_CAP,
    `computeBadgeStats.ratingsGiven(${userId})`,
  );
  // What they did themselves, so one that isn't in a hazard's count is in this as any is (D730).
  for (const rt of myRatings) {
    if (rt.targetType !== 'hazard') continue;
    const hid = ctx.db.normalizeId('hazards', rt.targetId);
    if (!hid) continue;
    const h = await ctx.db.get(hid);
    if (h && h.createdByUserId !== userId) actedOthersHazards.add(rt.targetId);
  }

  return {
    reportsWithHelpfulThumbs,
    bountiesFulfilled,
    helpfulThumbsReceived,
    hazardsConfirmedHelpful,
    othersHazardsActedOn: actedOthersHazards.size,
    reportsCorroborated,
    negativeReportsHelpful,
    measuredReports,
  };
}

/**
 * Recompute a user's earned badges from live stats and patch `profiles.badges` if the set changed.
 * Idempotent + backfillable — the stored set is always exactly `deriveEarnedBadges(stats)` in the stable
 * `BADGE_TYPES` order, so re-running never duplicates and a Phase-07 threshold change replays cleanly.
 */
export async function checkAndAwardBadges(ctx: MutationCtx, userId: Id<'profiles'>): Promise<void> {
  const profile = await ctx.db.get(userId);
  if (!profile) return;
  const earned = deriveEarnedBadges(await computeBadgeStats(ctx, userId));
  const current = profile.badges ?? [];
  if (earned.length === current.length && earned.every((b, i) => b === current[i])) return;
  await ctx.db.patch(userId, { badges: earned });
}
