import { api } from '@skating/convex/api';
import { useQuery } from 'convex/react';

/**
 * The device a Report's linked skate came from — "Garmin fēnix 8" — when it's one of the person's
 * skates from their watch, else `null`: a GPX import or the phone's own recording says nothing.
 * Read from the person's own watch skates, which list the posted ones too, so an edit keeps it.
 */
export function useSkateCredit(activityId: string | undefined): string | null {
  const skates = useQuery(api.deliveries.myWatchSkates, activityId !== undefined ? {} : 'skip');
  if (activityId === undefined) return null;
  return skates?.find((s) => s.activityId === activityId)?.credit || null;
}
