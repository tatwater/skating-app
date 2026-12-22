/**
 * **The sheet is open on a held skate**: stamp it, so no evening reminder follows for a skate the
 * person has already started a report from. Called once a skate answers *postable* and the sheet
 * opens on it, from the skate door or *Which lake?*.
 *
 * Fire and forget: the stamp only quiets a reminder, so a failed one (offline, say) is never the
 * person's problem and never stops the sheet.
 */

import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { ConvexReactClient } from 'convex/react';

export function markSkateSheetOpened(
  convex: Pick<ConvexReactClient, 'mutation'>,
  activityId: string,
): void {
  // The id came back from the server (`skateForSheet`, `myWatchSkates`) as a skate's own.
  convex
    .mutation(api.skateInvitations.markSkateSheetOpened, {
      activityId: activityId as Id<'gpsActivities'>,
    })
    .catch(() => {});
}
