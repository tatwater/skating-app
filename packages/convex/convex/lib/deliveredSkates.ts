/**
 * **Deleting a watch maker's delivered skate on a live account** (B09 §4.3): the one function every
 * way it goes takes, so each takes the same leftovers with it.
 *
 * - its held times (`heldTrackTimes`);
 * - every `supersededByActivityId` naming it, cleared: a copy it had out-ranked (an imported file
 *   of the same skate) is the person's own again, rather than pointing at a row that isn't there;
 * - the person's bell rows naming it, in a job after the delete ({@link dropBellRows} in
 *   `deliveries.ts`): deleted, or handed to the copy that stayed when it lost the dedup. The queue's
 *   flush already drops a notification whose skate is gone.
 *
 * Account deletion's tracks stage deletes these rows on its own (D485): the account and everything
 * pointing at its rows are going anyway.
 */

import { ACTIVITY_DEDUP_START_WINDOW_MS } from '@skating/core';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

/** Rows of the person's read around the skate's start for pointers to it: one skate's copies. */
const POINTER_WINDOW_CAP = 50;

export async function deleteDeliveredSkate(
  ctx: MutationCtx,
  row: Doc<'gpsActivities'>,
  opts: { handTo?: Id<'gpsActivities'> } = {},
): Promise<void> {
  for (const times of await ctx.db
    .query('heldTrackTimes')
    .withIndex('by_activity', (q) => q.eq('activityId', row._id))
    .take(4)) {
    await ctx.db.delete(times._id);
  }
  // A copy that names it was the same skate, so it started inside the dedup's window of it.
  const near = await ctx.db
    .query('gpsActivities')
    .withIndex('by_user_start_time', (q) =>
      q
        .eq('userId', row.userId)
        .gte('startTime', row.startTime - ACTIVITY_DEDUP_START_WINDOW_MS)
        .lte('startTime', row.startTime + ACTIVITY_DEDUP_START_WINDOW_MS),
    )
    .take(POINTER_WINDOW_CAP);
  for (const other of near) {
    if (other.supersededByActivityId === row._id) {
      await ctx.db.patch(other._id, { supersededByActivityId: undefined });
    }
  }
  await ctx.db.delete(row._id);
  // Only ids and Gli's own arrival time ride in the job: nothing the maker sent.
  await ctx.scheduler.runAfter(0, internal.deliveries.dropBellRows, {
    userId: row.userId,
    activityId: row._id,
    since: row._creationTime,
    ...(opts.handTo !== undefined ? { handTo: opts.handTo } : {}),
  });
}
