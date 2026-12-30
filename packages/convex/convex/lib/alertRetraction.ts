/** **Taking an access alert back**, wherever it is asked for: the lake's page, the console, or an edit of its report. */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { refreshClockOf } from './eraseClock';
import { ReadBudget } from './readBudget';
import { syncWithdrawal } from './withdrawals';

/**
 * The retraction itself, the author's or a moderator's: the row moved to `retracted` by whom and when,
 * its erasure clock and its place on the author's Deleted list re-derived from the row as written.
 */
export async function applyRetraction(
  ctx: MutationCtx,
  alert: Doc<'accessAlerts'>,
  byUserId: Id<'profiles'>,
  now: number,
): Promise<void> {
  const retracted = {
    status: 'retracted' as const,
    retractedByUserId: byUserId,
    retractedAt: now,
    expiresAt: undefined,
  };
  await ctx.db.patch(alert._id, retracted);
  // Only an author's own retraction is a withdrawal with a clock (`lib/eraseClock`) — read off the
  // row as just written, without reading it again.
  await refreshClockOf(ctx, new ReadBudget(), 'accessAlert', { ...alert, ...retracted }, now);
  // The author's own retraction is on their record's Deleted list; a moderator's never is.
  await syncWithdrawal(ctx, 'accessAlert', alert._id, { ...alert, ...retracted });
}
