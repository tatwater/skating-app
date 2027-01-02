import { safeReturnPath } from '../../inbox/inboxSearch';
import { ID_SHAPE } from '../../reads/readArgs';

/**
 * Where the camera places lane is, in the URL: `?lane=camera-places`, the camera on screen (`item`), and
 * the lake's page to go back to (`from`) when it was opened from one.
 */
export const CAMERA_PLACES_LANE = 'camera-places';

export interface PlacingQuery {
  /** The camera on screen; `null` is the first one waiting. */
  item: string | null;
  /** The lake's page this camera was opened from. With one, it's that camera alone and not the queue. */
  from: string | null;
}

export type PlacingSearch = { lane: string; item?: string; from?: string };

/** A body's own page and nothing else, so a link can't send anybody off the console. */
function bodyPageOf(from: unknown): string | null {
  const path = safeReturnPath(from);
  return path?.startsWith('/admin/body/') ? path : null;
}

export function placingQueryOf(search: {
  lane?: unknown;
  item?: unknown;
  from?: unknown;
}): PlacingQuery | null {
  if (search.lane !== CAMERA_PLACES_LANE) return null;
  const { item, from } = search;
  const camera = typeof item === 'string' && ID_SHAPE.test(item) ? item : null;
  return {
    item: camera,
    from: camera === null ? null : bodyPageOf(from),
  };
}

export const placingSearchFor = ({ item, from }: PlacingQuery): PlacingSearch => ({
  lane: CAMERA_PLACES_LANE,
  ...(item !== null && { item }),
  ...(from !== null && { from }),
});
