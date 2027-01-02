/**
 * A lake's live landmarks, in a file of their own: what names a launch reads them and writes nothing, and
 * `landmarkRows.ts` beside them reaches the audit log, the library and so the launches again.
 */

import { MAX_LANDMARKS_PER_BODY } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

/**
 * The live rows alone — what the map, a moderator's write checks and the bay retirement read, so a
 * removal never costs them a read (or wakes a subscribed label layer).
 */
export async function liveLandmarksForBody(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'bodyLandmarks'>[]> {
  return ctx.db
    .query('bodyLandmarks')
    .withIndex('by_water_body_removed', (q) =>
      q.eq('waterBodyId', waterBodyId).eq('removedAt', undefined),
    )
    .take(MAX_LANDMARKS_PER_BODY);
}
