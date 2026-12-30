/**
 * The hazard pins a Report's located sightings imply (D210), written with the Report.
 *
 * `sightingHazardShape` (core) decides the shape; this reads what it needs — the body's outline and
 * only the bays the sightings name, so the read is bounded by the Report — and writes through
 * `insertHazard` + `tryAutoMerge`, the path every in-report hazard takes, with the Report as
 * provenance. A derived pin the author already drew (same type, under the tap or covering the rest —
 * `drawnCoversDerived`) is skipped; one they drew only part of is written, beside what they drew, and
 * folds only into somebody else's (`shouldAutoMerge`). Create derives from every sighting; an edit only from the sightings it adds,
 * since a pin already filed has its own lifecycle (confirmations, decay) that an edit must not
 * restart, and takes back the pins of the ones it takes off.
 */

import {
  describeSighting,
  drawnCoversDerived,
  type HazardShape,
  hazardOnWater,
  type LocatedSighting,
  sightingHazardShape,
  sightingKey,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { HAZARD_MAX_PER_REPORT, insertHazard, isUserVisibleHazard, toShape } from '../hazards';
import { hazardWithdrawRefusal, withdrawHazard } from '../hazardWithdrawal';
import { resolveHazardSurvivor, tryAutoMerge } from './hazardMerge';
import { PINS_READ } from './reportPins';

type DrawnHazard = { type: Doc<'hazards'>['type']; shape: HazardShape };

/** A hazard sent with a Report, or one on the map already, in the shape it is stored as (`toShape`). */
export function drawnHazardOf(h: {
  type: Doc<'hazards'>['type'];
  geometryKind: Doc<'hazards'>['geometryKind'];
  geometry: unknown;
  radiusMeters?: number;
  bufferMeters?: number;
}): DrawnHazard {
  return { type: h.type, shape: toShape(h) };
}

/** The sightings an edit adds — the ones the stored row did not already say, where and all. */
export function addedSightings(
  before: readonly LocatedSighting[] | undefined,
  after: readonly LocatedSighting[] | undefined,
): LocatedSighting[] {
  const had = new Set((before ?? []).map(sightingKey));
  return (after ?? []).filter((s) => !had.has(sightingKey(s)));
}

/**
 * The author's own pins on this Report, in the shapes they were drawn, for `drawnCoversDerived`. Not the
 * ones its other answers made: each of those goes with its own answer, and would leave this one's place
 * with no warning on it. Only what still warns: one taken back, hidden or cleared stands in for nothing,
 * and one folded into another does while that one is up.
 */
export async function pinsDrawnIn(
  ctx: MutationCtx,
  report: Pick<Doc<'reports'>, '_id' | 'authorId'>,
): Promise<DrawnHazard[]> {
  const pins = await ctx.db
    .query('hazards')
    .withIndex('by_origin_report', (q) => q.eq('originReportId', report._id))
    .take(PINS_READ);
  const drawn: DrawnHazard[] = [];
  for (const pin of pins) {
    if (pin.createdByUserId !== report.authorId || pin.moderationStatus !== 'visible') continue;
    if (pin.fromSighting !== undefined) continue;
    const shown = await resolveHazardSurvivor(ctx, pin._id);
    if (isUserVisibleHazard(shown) && shown.status === 'active') drawn.push(drawnHazardOf(pin));
  }
  return drawn;
}

/**
 * The pins made from sightings an edit took off, taken back with them: the author never drew them, and may
 * not know they're up. Held to every rule a person's own take-back is (`hazardWithdrawRefusal`), so one
 * someone else has confirmed, or that has been folded into another, is everyone's now and stays. The
 * caller refreshes the lake's card.
 */
export async function takeBackSightingPins(
  ctx: MutationCtx,
  report: Pick<Doc<'reports'>, '_id' | 'authorId'>,
  dropped: readonly LocatedSighting[],
  now: number,
): Promise<void> {
  if (dropped.length === 0) return;
  const gone = new Set(dropped.map(sightingKey));
  const pins = await ctx.db
    .query('hazards')
    .withIndex('by_origin_report', (q) => q.eq('originReportId', report._id))
    .take(PINS_READ);
  for (const pin of pins) {
    if (pin.fromSighting === undefined || !gone.has(pin.fromSighting)) continue;
    if (pin.authorDeletedAt !== undefined || !isUserVisibleHazard(pin)) continue;
    if ((await hazardWithdrawRefusal(ctx, pin, report.authorId)) !== null) continue;
    await withdrawHazard(ctx, pin, now);
  }
}

/**
 * Write the pins `sightings` imply on `body`, skipping any the author drew; returns the surviving
 * hazard ids (after auto-merge, deduped). At most `budget` new pins — the per-report hazard cap
 * bounds the write fan-out here as it does for drawn ones.
 */
export async function deriveSightingHazards(
  ctx: MutationCtx,
  args: {
    body: Doc<'waterBodies'>;
    sightings: readonly LocatedSighting[];
    drawn: readonly DrawnHazard[];
    authorId: Id<'profiles'>;
    /** The Report that said them; absent for a Post's pins filed on their own (`posts.fileSightingPins`). */
    reportId?: Id<'reports'>;
    now: number;
    /** The key of the Report they're for, when it isn't posted yet: it dates them once it is. */
    drawnInReport?: string;
    /** When they were seen: the Report's end time. The pins are dated, and fade, from then. */
    seenAt?: number;
    budget?: number;
    /** Inside a Post: file on `body` as held, standing left to the Post (`insertHazard`'s `lake`). */
    inPost?: boolean;
    /** The idempotency key each pin is filed under, by the sighting that implies it. */
    keyOf?: (sighting: LocatedSighting) => string;
    /** A sighting whose pin is filed already (bundled under its `sightingPinKey`): not derived again. */
    filed?: (sighting: LocatedSighting) => boolean;
    /**
     * With `keyOf`: what became of each keyed sighting this pass looked at — its pin's surviving id,
     * or `null` when it needed none (no shape, a drawn hazard covers it, or no room was left).
     */
    settled?: Map<string, Id<'hazards'> | null>;
  },
): Promise<Id<'hazards'>[]> {
  const { body } = args;
  if (body.polygon.type !== 'Polygon' && body.polygon.type !== 'MultiPolygon') return [];
  const budget = Math.max(0, args.budget ?? HAZARD_MAX_PER_REPORT);
  const bays: Record<string, Polygon | MultiPolygon> = {};
  const bayNames: Record<string, string> = {};
  for (const id of new Set(
    args.sightings.flatMap((s) => (s.where?.subAreaId ? [s.where.subAreaId] : [])),
  )) {
    const bay = await ctx.db.get(id as Id<'waterBodySubAreas'>);
    if (!bay || bay.waterBodyId !== body._id) continue;
    bays[id] = bay.polygon as unknown as Polygon | MultiPolygon;
    bayNames[id] = bay.name;
  }
  // A landmark chosen by name sits on its label point — land, often — so its point pins nothing
  // (D202). The core rule (`landmarkChosenByName`) reads the picker's `byName`, and pins anyway
  // once the point no longer sits on the label these points give.
  const landmarkPoints: Record<string, { lat: number; lng: number }> = {};
  for (const id of new Set(
    args.sightings.flatMap((s) => (s.where?.point?.landmarkId ? [s.where.point.landmarkId] : [])),
  )) {
    const normalized = ctx.db.normalizeId('bodyLandmarks', id);
    const landmark = normalized ? await ctx.db.get(normalized) : null;
    if (landmark && landmark.waterBodyId === body._id) landmarkPoints[id] = landmark.point;
  }
  const geometry = {
    outline: body.polygon as unknown as Polygon | MultiPolygon,
    ...(body.interiorPoint ? { interiorPoint: body.interiorPoint } : {}),
    bays,
    landmarkPoints,
  };
  const out: Id<'hazards'>[] = [];
  let written = 0;
  /** Keys already filed in this pass: a sighting said twice is one pin, under one key. */
  const keyed = new Set<string>();
  for (const sighting of args.sightings) {
    if (args.filed?.(sighting)) continue;
    const key = args.keyOf?.(sighting);
    if (key !== undefined) {
      if (keyed.has(key)) continue;
      keyed.add(key);
    }
    if (written >= budget) {
      if (key !== undefined) args.settled?.set(key, null);
      continue;
    }
    const derived = sightingHazardShape(sighting, geometry);
    // One nowhere near the water (D508) stays a line on the card, as one with no shape does: a
    // refusal here would refuse the whole Report for a spot tapped on the bank.
    if (
      !derived ||
      hazardOnWater(derived.shape, geometry.outline) === null ||
      drawnCoversDerived(derived, args.drawn)
    ) {
      if (key !== undefined) args.settled?.set(key, null);
      continue;
    }
    const hazardId = await insertHazard(
      ctx,
      {
        waterBodyId: body._id,
        type: derived.type,
        geometryKind: derived.shape.geometryKind,
        geometry: derived.shape.geometry,
        ...(derived.shape.radiusMeters !== undefined
          ? { radiusMeters: derived.shape.radiusMeters }
          : {}),
        description: `Seen, not skated: ${describeSighting(sighting, bayNames)}`,
        ...(args.seenAt !== undefined ? { seenAt: args.seenAt } : {}),
        ...(args.drawnInReport !== undefined ? { drawnInReport: args.drawnInReport } : {}),
        ...(key !== undefined ? { idempotencyKey: key } : {}),
        fromSighting: sightingKey(sighting),
      },
      args.authorId,
      args.now,
      args.reportId,
      args.inPost ? body : undefined,
    );
    written++;
    const { survivorId } = await tryAutoMerge(ctx, hazardId);
    if (key !== undefined) args.settled?.set(key, survivorId);
    if (!out.includes(survivorId)) out.push(survivorId);
  }
  return out;
}
