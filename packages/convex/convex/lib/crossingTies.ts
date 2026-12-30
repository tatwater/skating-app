/**
 * **A crossing is the ridge's it was marked on** (D546). `hazards.crossesHazardId` names that ridge (or
 * heave, or crack), and the one rule this module keeps is that such a crossing is on the map only while its
 * ridge is: left up alone, it would read as a way across with nothing to cross.
 *
 * **Asked at every read, never written.** A ridge leaves the map five ways (its author takes it back, a
 * moderator hides or removes it, skaters say it's gone, its account is erased, its lake is put right), and
 * three of them can be undone. So nothing about the crossing is changed when its ridge goes, by whoever's
 * hand, and it's back when the ridge is, if it's still within its own time.
 *
 * A ridge that only fades is still drawn, so its crossing is too, until its own 72 hours (D64). A crossing
 * with no tie, from the phone or from before this, stands by itself as it always has.
 */

import {
  CROSSING_RIDGE_GONE_WORDS,
  CROSSINGS_FOLLOWED,
  type CrossingMark,
  crossedName,
  crossingOnto,
  HAZARD_DEFAULT_RADIUS_M,
  type HazardShape,
  hazardBbox,
  hoursToMs,
  isPassageMarker,
  type LatLng,
  PASSAGE_EXPIRY_H,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Geometry } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { type Crossing, holds } from './crossingShown';
import { resolveHazardSurvivor } from './hazardMerge';

/** Is this a crossing whose ridge isn't on the map, so that it isn't either? */
export async function ridgeGone(ctx: QueryCtx, hazard: Crossing): Promise<boolean> {
  if (hazard.crossesHazardId === undefined) return false;
  return !holds(await resolveHazardSurvivor(ctx, hazard.crossesHazardId), hazard);
}

/** Where a crossing stands: the middle of the ground it marks. */
export function markOf(shape: HazardShape): LatLng {
  const { minLat, maxLat, minLng, maxLng } = hazardBbox(shape);
  return { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
}

/** Where a crossing stands and how big it is: one drawn as anything but a spot goes by its kind's size. */
export function crossingMarkOf(
  crossing: Pick<
    Doc<'hazards'>,
    'type' | 'geometryKind' | 'geometry' | 'radiusMeters' | 'bufferMeters'
  >,
): CrossingMark {
  return {
    ...markOf(drawnShapeOf(crossing)),
    radiusMeters: crossing.radiusMeters ?? HAZARD_DEFAULT_RADIUS_M[crossing.type],
  };
}

/** A ridge as a crossing is measured against it: the line its author drew. */
export const ridgeOf = (
  ridge: Pick<Doc<'hazards'>, 'type' | 'geometryKind'>,
  shape: HazardShape,
) => ({
  type: ridge.type,
  shape: { ...shape, geometry: shape.geometry as Geometry },
});

/** The shape a hazard's row was drawn as. */
export function drawnShapeOf(
  hazard: Pick<Doc<'hazards'>, 'geometryKind' | 'geometry' | 'radiusMeters' | 'bufferMeters'>,
): HazardShape {
  return {
    geometryKind: hazard.geometryKind,
    geometry: hazard.geometry as HazardShape['geometry'],
    ...(hazard.radiusMeters !== undefined ? { radiusMeters: hazard.radiusMeters } : {}),
    ...(hazard.bufferMeters !== undefined ? { bufferMeters: hazard.bufferMeters } : {}),
  };
}

/**
 * The ridge a crossing drawn as `shape` is tied to, given the one its author marked it on: that ridge, or
 * the one it's been folded into. Too far off to be on it, or never something anyone crosses, it's a
 * crossing of its own and tied to nothing. Refused in words when what it's on has come off the map since
 * they looked: put up anyway, it would be the crossing left standing alone.
 */
export async function tieFor(
  ctx: QueryCtx,
  crossing: Crossing,
  shape: HazardShape,
): Promise<Id<'hazards'> | undefined> {
  if (crossing.crossesHazardId === undefined || !isPassageMarker(crossing.type)) return undefined;
  const ridge = await resolveHazardSurvivor(ctx, crossing.crossesHazardId);
  if (ridge !== null && crossingOnto(markOf(shape), ridgeOf(ridge, drawnShapeOf(ridge))) === null)
    return undefined;
  if (ridge === null || !holds(ridge, crossing)) throw new ConvexError(CROSSING_RIDGE_GONE_WORDS);
  return ridge._id;
}

/**
 * Has another skater marked where they got across this? It says the ridge was there as plainly as an answer
 * does, so it holds the ridge up and where it is, however long ago it was. Not one they've since taken back,
 * or that a moderator took down.
 */
export async function othersCross(ctx: QueryCtx, ridge: Doc<'hazards'>): Promise<boolean> {
  if (crossedName(ridge.type) === null) return false;
  const theirs = await ctx.db
    .query('hazards')
    .withIndex('by_crosses', (q) => q.eq('crossesHazardId', ridge._id))
    .filter((q) =>
      q.and(
        q.neq(q.field('createdByUserId'), ridge.createdByUserId),
        q.eq(q.field('authorDeletedAt'), undefined),
        q.neq(q.field('moderationStatus'), 'removed' as const),
      ),
    )
    .first();
  return theirs !== null;
}

/**
 * How many of its author's crossings come off the map with this ridge: past {@link CROSSINGS_FOLLOWED} it's
 * only ever said as "more than one". Never anyone else's, since one of those keeps the ridge up
 * ({@link othersCross}).
 */
export async function crossingsShownOn(
  ctx: QueryCtx,
  ridge: Doc<'hazards'>,
  now: number,
): Promise<number> {
  if (crossedName(ridge.type) === null) return 0;
  const rows = await ctx.db
    .query('hazards')
    .withIndex('by_crosses', (q) =>
      q.eq('crossesHazardId', ridge._id).eq('createdByUserId', ridge.createdByUserId),
    )
    .filter((q) =>
      q.and(
        q.eq(q.field('moderationStatus'), 'visible'),
        q.eq(q.field('status'), 'active'),
        // Asked of the rows, not of what's taken: twenty-five past their time would hide one that isn't.
        q.gt(q.field('lastConfirmedAt'), now - hoursToMs(PASSAGE_EXPIRY_H)),
      ),
    )
    .take(CROSSINGS_FOLLOWED);
  return rows.length;
}

/**
 * The crossings a ridge's own author marked on it and hasn't taken back, and whether there are more than
 * {@link CROSSINGS_FOLLOWED}, past which they're not all here.
 */
export async function ownCrossings(
  ctx: QueryCtx,
  ridge: Doc<'hazards'>,
): Promise<{ crossings: Doc<'hazards'>[]; more: boolean }> {
  if (crossedName(ridge.type) === null) return { crossings: [], more: false };
  const rows = await ctx.db
    .query('hazards')
    .withIndex('by_crosses', (q) =>
      q.eq('crossesHazardId', ridge._id).eq('createdByUserId', ridge.createdByUserId),
    )
    .filter((q) => q.eq(q.field('authorDeletedAt'), undefined))
    .take(CROSSINGS_FOLLOWED + 1);
  return {
    crossings: rows.slice(0, CROSSINGS_FOLLOWED),
    more: rows.length > CROSSINGS_FOLLOWED,
  };
}
