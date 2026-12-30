import { type HazardVoteRecord, saysStillPresent } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

/** When this vote's skater last said it was there, if they ever have. */
export const lastSawIt = (vote: Doc<'hazardConfirmations'>): number | undefined =>
  saysStillPresent(vote.verdict) ? vote.createdAt : vote.stillThereAt;

/** Every answer about one hazard, as `deriveHazardLifecycle` reads it: one row per skater. */
export async function hazardVotes(
  ctx: Pick<QueryCtx, 'db'>,
  hazardId: Id<'hazards'>,
): Promise<HazardVoteRecord[]> {
  const votes = await ctx.db
    .query('hazardConfirmations')
    .withIndex('by_hazard', (q) => q.eq('hazardId', hazardId))
    .collect();
  return votes.map((v) => ({
    userId: v.userId,
    verdict: v.verdict,
    at: v.createdAt,
    ...(v.stillThereAt !== undefined ? { stillThereAt: v.stillThereAt } : {}),
  }));
}
