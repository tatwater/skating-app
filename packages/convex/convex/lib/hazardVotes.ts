import {
  deriveHazardLifecycle,
  type HazardVoteRecord,
  isPassageMarker,
  lastSeenIn,
} from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

const recordOf = (vote: Doc<'hazardConfirmations'>): HazardVoteRecord => ({
  userId: vote.userId,
  verdict: vote.verdict,
  at: vote.createdAt,
  ...(vote.stillThereAt !== undefined ? { stillThereAt: vote.stillThereAt } : {}),
});

/** When this vote's skater last said it was there, if they ever have. */
export const lastSawIt = (vote: Doc<'hazardConfirmations'>): number | undefined =>
  lastSeenIn(recordOf(vote));

/** Every answer about one hazard, as `deriveHazardLifecycle` reads it: one row per skater. */
export async function hazardVotes(
  ctx: Pick<QueryCtx, 'db'>,
  hazardId: Id<'hazards'>,
): Promise<HazardVoteRecord[]> {
  const votes = await ctx.db
    .query('hazardConfirmations')
    .withIndex('by_hazard', (q) => q.eq('hazardId', hazardId))
    .collect();
  return votes.map(recordOf);
}

/** Answers one report can have given: the sheet offers a handful, and a skater holds one per hazard. */
export const REPORT_ANSWERS_READ = 100;

/**
 * An answer a report gave, dated `at` instead. The hazard's clock goes back with it only when this answer
 * was the one holding it, and never past anybody else's sighting or the day the hazard was first seen,
 * which isn't this write's to touch. So it can take back only the freshness it gave.
 */
export async function redateVote(
  ctx: MutationCtx,
  vote: Doc<'hazardConfirmations'>,
  at: number,
): Promise<void> {
  if (vote.createdAt === at) return;
  const held = lastSawIt(vote);
  await ctx.db.patch(vote._id, { createdAt: at });
  const hazard = await ctx.db.get(vote.hazardId);
  // One the community has cleared, or its author took back, is a closed record.
  if (hazard === null || hazard.status === 'archived' || hazard.authorDeletedAt !== undefined)
    return;
  const { lastConfirmedAt, healingState } = deriveHazardLifecycle(
    await hazardVotes(ctx, hazard._id),
    {
      authorId: hazard.createdByUserId,
      createdAt: hazard.firstReportedAt,
      priorStatus: hazard.status,
      isPassage: isPassageMarker(hazard.type),
    },
  );
  const clock =
    hazard.lastConfirmedAt === held
      ? lastConfirmedAt
      : Math.max(hazard.lastConfirmedAt, lastConfirmedAt);
  await ctx.db.patch(hazard._id, {
    healingState,
    ...(clock === hazard.lastConfirmedAt
      ? {}
      : {
          lastConfirmedAt: clock,
          // Added up over the days since the old date (`recomputeLifecycle` drops them the same way).
          decayMultiplier: undefined,
          snowHidden: undefined,
          weatherAdjustedAt: undefined,
        }),
  });
}

/** The names a report's answers can carry: its id, and its key for any that went ahead of it. */
export const answerKeys = (report: Pick<Doc<'reports'>, '_id' | 'idempotencyKey'>): string[] =>
  report.idempotencyKey === undefined ? [report._id] : [report._id, report.idempotencyKey];

/**
 * After an edit moves a report's day: the answers it gave about other hazards say the new one, as its own
 * hazards do (`followReport`). Never later than the answer was sent (`answeredAt`), since whoever gave it
 * had seen it by then. That isn't when the report went up: an answer can go ahead of it, or be added in an
 * edit long after.
 */
export async function followAnswers(
  ctx: MutationCtx,
  report: Pick<Doc<'reports'>, '_id' | 'authorId' | 'idempotencyKey' | 'skateEndTime'>,
  was: Pick<Doc<'reports'>, 'skateEndTime'>,
  now: number,
): Promise<void> {
  if (was.skateEndTime === report.skateEndTime) return;
  for (const key of answerKeys(report)) {
    const votes = await ctx.db
      .query('hazardConfirmations')
      // The key is the sender's word, so only the report's own author's answers are its to move.
      .withIndex('by_from_report_and_user', (q) =>
        q.eq('fromReport', key).eq('userId', report.authorId),
      )
      .take(REPORT_ANSWERS_READ);
    for (const vote of votes) {
      const sentAt = vote.answeredAt ?? vote.createdAt;
      await redateVote(ctx, vote, Math.min(report.skateEndTime, sentAt, now));
    }
  }
}
