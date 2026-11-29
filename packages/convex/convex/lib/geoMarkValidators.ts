/**
 * The validators of `bodyGeoMarkQueue`'s entries (D364) — apart from `lib/geoMarks.ts`, which reads
 * the database and schedules the walker, so the schema imports nothing that imports the API.
 */

import { v } from 'convex/values';

/**
 * A box the walker marks around: a body whose own box meets it is marked. `skip` is a body the box
 * must not mark — the body whose own change it is, which its writer marks itself where its own answer
 * can move (`syncWaterBodyCells`: its search counts its own cell rows).
 */
export const markBoxV = v.object({
  minLat: v.number(),
  minLng: v.number(),
  maxLat: v.number(),
  maxLng: v.number(),
  skip: v.optional(v.id('waterBodies')),
});

/** A town name's key: every town of `name` in `state` is a namesake input of the bodies near any. */
export const namesakeV = v.object({ state: v.string(), name: v.string() });
