import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { activitiesMatch, type PostSheet } from '@skating/core';
import type { ConvexReactClient } from 'convex/react';
import { accountScoped } from '@/lib/accountScoped';
import { sheetTracks } from '@/lib/sheetTracks';

/** One of the person's own skates, as far as telling it from another goes. */
export interface OwnSkate {
  activityId: string;
  startTime: number;
  endTime?: number | undefined;
  waterBodyId?: string | undefined;
  waterBodyIds?: readonly string[] | undefined;
}

/**
 * The person's skates this tab has heard of. What a Report holds is an activity's id, and nothing on
 * it says when that was: the author can change the times.
 */
const heardOf = new Map<string, OwnSkate>();
accountScoped(() => heardOf.clear());

export function hearOfSkates(skates: readonly OwnSkate[]): void {
  // Only what telling them apart takes: a row off the server has its whole track with it.
  for (const { activityId, startTime, endTime, waterBodyId, waterBodyIds } of skates) {
    heardOf.set(activityId, { activityId, startTime, endTime, waterBodyId, waterBodyIds });
  }
}

/** One on a draft restored since is known by its track's times, which came back with it. */
function skateOf(activityId: string): OwnSkate | undefined {
  const known = heardOf.get(activityId);
  if (known !== undefined) return known;
  const points = sheetTracks()[activityId];
  const [first, last] = [points?.[0], points?.at(-1)];
  if (first === undefined || last === undefined) return undefined;
  return { activityId, startTime: first.timestamp, endTime: last.timestamp };
}

/**
 * Ask the server about the skates on the Post that nothing here says the time of: a draft can come
 * back without its tracks. A read that fails leaves them unknown, and so no copy of anything.
 */
export async function learnSkatesOn(
  convex: Pick<ConvexReactClient, 'query'>,
  post: PostSheet | null | undefined,
): Promise<void> {
  const activityIds = (post?.reports ?? []).flatMap(({ activityId }) =>
    activityId === undefined || skateOf(activityId) !== undefined
      ? []
      : [activityId as Id<'gpsActivities'>],
  );
  if (activityIds.length === 0) return;
  await convex.query(api.gpsActivities.mineByIds, { activityIds }).then(hearOfSkates, () => {});
}

/**
 * Whether this skate is on the Post already, from this source or another: the same file, a watch's
 * copy of it, another device's. `activitiesMatch` decides, as it does on the server. `listed` are
 * others the caller knows, whose copies may be the ones on the Post.
 */
export function isOnPost(
  post: PostSheet,
  skate: OwnSkate,
  listed: readonly OwnSkate[] = [],
): boolean {
  return post.reports.some(({ activityId }) => {
    if (activityId === undefined) return false;
    if (activityId === skate.activityId) return true;
    const other = listed.find((s) => s.activityId === activityId) ?? skateOf(activityId);
    return other !== undefined && activitiesMatch(asRow(skate), asRow(other));
  });
}

/** All of them are the signed-in person's, and which source is the better one isn't asked. */
const asRow = (s: OwnSkate) => ({
  id: s.activityId,
  userId: '',
  provider: '',
  startTime: s.startTime,
  ...(s.endTime !== undefined ? { endTime: s.endTime } : {}),
  ...(s.waterBodyId !== undefined ? { waterBodyId: s.waterBodyId } : {}),
  ...(s.waterBodyIds !== undefined ? { waterBodyIds: s.waterBodyIds } : {}),
});
