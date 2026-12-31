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
  hoursToMs,
  isPassageExpired,
  isPassageMarker,
  MERGE_CHAIN_MAX_HOPS,
  middleOfDrawing,
  PASSAGE_EXPIRY_H,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Geometry } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { type Crossing, holds, stands } from './crossingShown';
import { foldedPins, resolveHazardSurvivor } from './hazardMerge';

/**
 * The ridge a crossing is on: the pin it was marked on, or the one that's been folded into since, with every
 * pin on the way still up. `null` when it isn't on the map.
 */
async function ridgeUnder(ctx: QueryCtx, crossing: Crossing): Promise<Doc<'hazards'> | null> {
  let ridge = crossing.crossesHazardId ? await ctx.db.get(crossing.crossesHazardId) : null;
  for (
    let hops = 0;
    ridge?.mergedIntoHazardId !== undefined &&
    stands(ridge, crossing) &&
    hops < MERGE_CHAIN_MAX_HOPS;
    hops++
  ) {
    ridge = await ctx.db.get(ridge.mergedIntoHazardId);
  }
  return holds(ridge, crossing) ? ridge : null;
}

/** Is this a crossing whose ridge isn't on the map, so that it isn't either? */
export async function ridgeGone(ctx: QueryCtx, hazard: Crossing): Promise<boolean> {
  return hazard.crossesHazardId !== undefined && (await ridgeUnder(ctx, hazard)) === null;
}

/** Off the map, whichever way it went: taken back, hidden, cleared, or a crossing past its time or its ridge. */
export async function isOffMap(
  ctx: QueryCtx,
  hazard: Doc<'hazards'>,
  now: number,
): Promise<boolean> {
  return (
    hazard.authorDeletedAt !== undefined ||
    hazard.moderationStatus !== 'visible' ||
    hazard.status !== 'active' ||
    isPassageExpired(hazard.type, hazard.lastConfirmedAt, now) ||
    (await ridgeGone(ctx, hazard))
  );
}

/** Do these two name one ridge on the map, whichever of the pins folded into it each of them is? */
export async function sameRidge(
  ctx: QueryCtx,
  a: Id<'hazards'> | undefined,
  b: Id<'hazards'> | undefined,
): Promise<boolean> {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  const [one, other] = [await resolveHazardSurvivor(ctx, a), await resolveHazardSurvivor(ctx, b)];
  return one !== null && one._id === other?._id;
}

/** Where a crossing stands and how big it is: one drawn as anything but a spot goes by its kind's size. */
export function crossingMarkOf(
  crossing: Pick<
    Doc<'hazards'>,
    'type' | 'geometryKind' | 'geometry' | 'radiusMeters' | 'bufferMeters'
  >,
): CrossingMark {
  return {
    ...middleOfDrawing(drawnShapeOf(crossing)),
    radiusMeters: crossing.radiusMeters ?? HAZARD_DEFAULT_RADIUS_M[crossing.type],
  };
}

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

/** One pin's own drawing, as a crossing is measured against it. */
const crossableOf = (pin: Doc<'hazards'>) => {
  const shape = drawnShapeOf(pin);
  return { id: pin._id, type: pin.type, shape: { ...shape, geometry: shape.geometry as Geometry } };
};

/**
 * What a crossing drawn as `shape` is tied to, given the ridge its author marked it on. That ridge is drawn as
 * every pin folded into it (`refreshMergedFootprint`), so it's measured against all of them, and **the tie names
 * the pin whose own line it stands on**: they read as one ridge while they're one, and if a moderator parts them
 * the crossing goes with the line it's on. Too far off to be on any of it, or never something anyone crosses,
 * it's a crossing of its own and tied to nothing. Refused in words when what it's on has come off the map since
 * they looked: put up anyway, it would be the crossing left standing alone.
 */
export async function tieFor(
  ctx: QueryCtx,
  crossing: Crossing,
  shape: HazardShape,
): Promise<Id<'hazards'> | undefined> {
  if (crossing.crossesHazardId === undefined || !isPassageMarker(crossing.type)) return undefined;
  const ridge = await resolveHazardSurvivor(ctx, crossing.crossesHazardId);
  // The ridge's own drawing first, so it has the crossing where two lie over each other.
  const pins = ridge === null ? [] : [ridge, ...(await foldedPins(ctx, ridge._id))];
  const on = crossingOnto(middleOfDrawing(shape), pins.map(crossableOf));
  if (ridge !== null && on === null) return undefined;
  if (ridge === null || !holds(ridge, crossing)) throw new ConvexError(CROSSING_RIDGE_GONE_WORDS);
  // One that was taken down itself is still in the outline, and would take the crossing down with it. So would
  // one folded into it, since the crossing is looked for along every pin between (`ridgeUnder`).
  const up = new Set([ridge._id]);
  for (const pin of pins)
    if (pin.mergedIntoHazardId && up.has(pin.mergedIntoHazardId) && stands(pin, crossing))
      up.add(pin._id);
  return pins.find((pin) => pin._id === on?.id && up.has(pin._id))?._id ?? ridge._id;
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
