import { ConvexError } from 'convex/values';

/** The water body a skate belongs on after all, and what to tell the skater about it. */
export interface KnownWater {
  waterBodyId: string;
  message: string;
}

/**
 * `waterBodies.create`'s refusal to draw over water we already have, or `null` for any other error:
 * it's on the map (`known_water`), or it was and was taken off (`removed_water`). Either way the
 * server names the water body, so the skate can go on a report there.
 */
export function knownWaterIn(error: unknown): KnownWater | null {
  if (!(error instanceof ConvexError)) return null;
  const data = error.data as Partial<KnownWater> & { code?: unknown };
  if (data?.code !== 'known_water' && data?.code !== 'removed_water') return null;
  if (!data.waterBodyId || !data.message) return null;
  return { waterBodyId: data.waterBodyId, message: data.message };
}
