/**
 * The hazard pins a Report's located sightings imply (D210), written with the Report.
 *
 * `sightingPin` (core) decides the shape, by the rule the sheet promises it by; this reads what it needs — the body's outline and
 * only the bays the sightings name, so the read is bounded by the Report — and writes through
 * `insertHazard`, the path every in-report hazard takes, with the Report as provenance. A derived pin
 * the author already drew (same type, under the tap or covering the rest — `drawnCoversDerived`) is
 * skipped; one they drew only part of is written, beside what they drew. Create derives from every
 * sighting; an edit only from the sightings it adds, since a pin already filed has its own lifecycle
 * (confirmations, decay) that an edit must not restart, and takes back the pins of the ones it takes off.
 *
 * **A sighting is a hazard of its own unless its author says which one it is.** One that lies on
 * somebody else's hazard is asked about (`hazardsToAskAbout`), and only their *yes* (`sameAs`) leaves it
 * without a pin: nothing here reads a sighting as word of another person's hazard because it's near.
 */

import {
  answerPinWords,
  type BBox,
  bboxIntersects,
  DUPLICATE_MATCH_METERS,
  describeSighting,
  drawnCoversDerived,
  expandBBox,
  type HazardShape,
  hazardFootprint,
  isInSeason,
  isWholeLakeOpen,
  type LocatedSighting,
  type MappedHazard,
  mayBeSameHazard,
  pickedPlace,
  polygonBBox,
  REPORT_MAX_CHIPS_PER_FIELD,
  type SaidSame,
  SIGHTING_HAZARD_TYPE,
  type SightingGeometryContext,
  seasonOf,
  sightingKey,
  sightingPin,
} from '@skating/core';
import { v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { HAZARD_MAX_PER_REPORT, insertHazard, isUserVisibleHazard } from '../hazards';
import { hazardWithdrawRefusal, withdrawHazard } from '../hazardWithdrawal';
import { resolveSurvivor } from './bodies';
import { resolveHazardSurvivor, storedShapeOf } from './hazardMerge';
import { PINS_READ } from './reportPins';

/** `ReportInput.sameAs` at the wire. A string for an id, as `putInId` is: one that names nothing is ignored. */
export const saidSame = v.array(v.object({ sighting: v.string(), hazardId: v.string() }));

type DrawnHazard = { type: Doc<'hazards'>['type']; shape: HazardShape };

/** A hazard on the map, as it was drawn. */
export function drawnHazardOf(h: Doc<'hazards'>): DrawnHazard {
  return { type: h.type, shape: storedShapeOf(h) };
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
 * The sightings an edit takes off, whose pins go with them. Open water changed to the whole lake takes none
 * (D695): that the lake has no ice on it doesn't say the water they found first isn't there, and a warning
 * taken down is harder to get back than one left up.
 */
export function droppedSightings(
  before: readonly LocatedSighting[] | undefined,
  after: readonly LocatedSighting[] | undefined,
): LocatedSighting[] {
  const dropped = addedSightings(after, before);
  return (after ?? []).some(isWholeLakeOpen) ? dropped.filter((s) => s.type !== 'open') : dropped;
}

/**
 * The answers, by key, whose own pin is up on this Report where it was put: one the whole lake took the place
 * of left its pin (`droppedSightings`), and said again it has that one. Not one its author has moved since,
 * which is no warning at the place they're saying now.
 */
export async function answersUpIn(
  ctx: MutationCtx,
  report: Pick<Doc<'reports'>, '_id' | 'authorId'>,
): Promise<Set<string>> {
  const up = new Set<string>();
  for (const pin of await ownPinsUp(ctx, report))
    if (pin.fromSighting !== undefined && pin.movedAt === undefined) up.add(pin.fromSighting);
  return up;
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
  const pins = await ownPinsUp(ctx, report);
  return pins.filter((pin) => pin.fromSighting === undefined).map(drawnHazardOf);
}

/** The author's own pins on this Report that still warn, themselves or as the one they were folded into. */
async function ownPinsUp(
  ctx: MutationCtx,
  report: Pick<Doc<'reports'>, '_id' | 'authorId'>,
): Promise<Doc<'hazards'>[]> {
  const pins = await ctx.db
    .query('hazards')
    .withIndex('by_origin_report', (q) => q.eq('originReportId', report._id))
    .take(PINS_READ);
  const up: Doc<'hazards'>[] = [];
  for (const pin of pins) {
    if (pin.createdByUserId !== report.authorId || pin.moderationStatus !== 'visible') continue;
    const shown = await resolveHazardSurvivor(ctx, pin._id);
    if (isUserVisibleHazard(shown) && shown.status === 'active') up.push(pin);
  }
  return up;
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

/** What the shapes of these sightings are read from: the outline, and the bays and landmarks they name. */
async function geometryFor(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  sightings: readonly LocatedSighting[],
): Promise<{ geometry: SightingGeometryContext; bayNames: Record<string, string> }> {
  const bays: Record<string, Polygon | MultiPolygon> = {};
  const bayNames: Record<string, string> = {};
  for (const id of new Set(
    sightings.flatMap((s) => (s.where?.subAreaId ? [s.where.subAreaId] : [])),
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
    sightings.flatMap((s) => (s.where?.point?.landmarkId ? [s.where.point.landmarkId] : [])),
  )) {
    const normalized = ctx.db.normalizeId('bodyLandmarks', id);
    const landmark = normalized ? await ctx.db.get(normalized) : null;
    if (landmark && landmark.waterBodyId === body._id) landmarkPoints[id] = landmark.point;
  }
  const geometry: SightingGeometryContext = {
    outline: body.polygon as unknown as Polygon | MultiPolygon,
    ...(body.interiorPoint ? { interiorPoint: body.interiorPoint } : {}),
    bays,
    landmarkPoints,
  };
  return { geometry, bayNames };
}

/** Is it still a hazard on this lake's map: not hidden, nor cleared, nor moved to another, nor last winter's? */
const isUpHere = (
  h: Doc<'hazards'> | null,
  body: Doc<'waterBodies'>,
  now: number,
): h is Doc<'hazards'> =>
  isUserVisibleHazard(h) &&
  h.status === 'active' &&
  h.waterBodyId === body._id &&
  isInSeason(h.firstReportedAt, seasonOf(now));

const mappedHazardOf = (h: Doc<'hazards'>): MappedHazard => ({
  ...drawnHazardOf(h),
  ...(h.clippedFootprint !== undefined
    ? { shown: h.clippedFootprint as unknown as Polygon | MultiPolygon }
    : {}),
});

/**
 * The most times one question lays a sighting over a hazard. Past it nothing more is asked, and what isn't
 * asked about is a hazard of its own: a lake crowded enough to reach it costs a question, not a warning.
 */
const COMPARED_MAX = 30;

/**
 * **For each sighting that would make a pin where a hazard of its kind already is, the hazard to ask
 * about**: *is that the one you mean?* Not where one drawn in the same Report covers it, which is that
 * one. Of several, the smallest: the lead somebody drew at the spot, before the half of the lake it's in.
 */
export async function hazardsToAskAbout(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  sightings: readonly LocatedSighting[],
  /** The Report's own hazards, by id. */
  own: ReadonlySet<string>,
  now: number,
): Promise<{ sighting: string; hazardId: Id<'hazards'> }[]> {
  if (body.polygon.type !== 'Polygon' && body.polygon.type !== 'MultiPolygon') return [];
  const kinds = new Set(sightings.map((s) => SIGHTING_HAZARD_TYPE[s.type]));
  const up = (
    await ctx.db
      .query('hazards')
      .withIndex('by_water_body_status', (q) =>
        q.eq('waterBodyId', body._id).eq('status', 'active'),
      )
      .collect()
  ).filter((h) => kinds.has(h.type) && isUpHere(h, body, now));
  // Before any shape is worked out, which is the slow part: most lakes have nothing to ask about.
  const theirs = up.filter((h) => !own.has(h._id) && h.mergedIntoHazardId === undefined);
  const possible = sightings.filter((s) =>
    theirs.some((h) => h.type === SIGHTING_HAZARD_TYPE[s.type]),
  );
  if (possible.length === 0) return [];
  const { geometry } = await geometryFor(ctx, body, possible);
  const pins = possible.flatMap((sighting) => {
    const pin = sightingPin(sighting, geometry);
    if (pin === null) return [];
    return [{ key: sightingKey(sighting), pin, box: polygonBBox(hazardFootprint(pin.shape)) }];
  });
  // The ones they drew, as the Report's own pins are told from its sightings' (`pinsDrawnIn`).
  const drawn = up.filter((h) => own.has(h._id) && h.fromSighting === undefined).map(drawnHazardOf);
  const others = theirs.sort((a, b) => spread(a) - spread(b));
  const asked = new Map<string, Id<'hazards'>>();
  let left = COMPARED_MAX;
  for (const { key, pin, box } of pins) {
    if (asked.has(key) || drawnCoversDerived(pin, drawn)) continue;
    // Smallest first, so the rest needn't be looked at once one is.
    for (const other of others) {
      if (left === 0) break;
      if (other.type !== pin.type || !couldBeOf(other.bbox, pin, box)) continue;
      left--;
      if (!mayBeSameHazard(pin, mappedHazardOf(other))) continue;
      asked.set(key, other._id);
      break;
    }
  }
  return [...asked].map(([sighting, hazardId]) => ({ sighting, hazardId }));
}

/**
 * Is a hazard's box one that a sighting's could be of, before either is measured? A tap counts from as far
 * off as `mayBeSameHazard` lets it; a part of the lake has to be in it whole, give or take as much.
 */
function couldBeOf(hazard: BBox, pin: DrawnHazard, box: BBox): boolean {
  const reach = expandBBox(hazard, DUPLICATE_MATCH_METERS);
  if (pin.shape.geometryKind === 'point_radius') return bboxIntersects(reach, box);
  return (
    reach.minLat <= box.minLat &&
    reach.maxLat >= box.maxLat &&
    reach.minLng <= box.minLng &&
    reach.maxLng >= box.maxLng
  );
}

/** How much of the map a hazard takes up, to put the smallest first. */
const spread = ({ bbox }: Doc<'hazards'>): number =>
  (bbox.maxLat - bbox.minLat) * (bbox.maxLng - bbox.minLng);

/**
 * The hazards the author said their sightings are, by the sighting's key. Only one that's still up here
 * and that the sighting could be of: their word settles which hazard they saw, never that a place they
 * named needs no warning.
 */
async function saidToBe(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  sameAs: readonly SaidSame[] | undefined,
  now: number,
): Promise<Map<string, Doc<'hazards'>>> {
  const said = new Map<string, Doc<'hazards'>>();
  for (const { sighting, hazardId } of (sameAs ?? []).slice(0, REPORT_MAX_CHIPS_PER_FIELD)) {
    const id = ctx.db.normalizeId('hazards', hazardId);
    const hazard = id === null ? null : await resolveHazardSurvivor(ctx, id);
    if (isUpHere(hazard, body, now)) said.set(sighting, hazard);
  }
  return said;
}

/**
 * Can this hazard, as it stands now, be what any of these sightings is of? A *yes* is given about a hazard
 * where it was drawn then, and its author may have moved it since: asked again as the answer is filed, by the
 * rule that decides whether the sighting gets a pin of its own, so nobody confirms a place they never saw.
 */
export async function couldBeAnyOf(
  ctx: QueryCtx,
  hazard: Doc<'hazards'>,
  sightings: readonly LocatedSighting[],
  now: number,
): Promise<boolean> {
  const body = await resolveSurvivor(ctx, hazard.waterBodyId);
  if (body === null || !isUpHere(hazard, body, now)) return false;
  if (body.polygon.type !== 'Polygon' && body.polygon.type !== 'MultiPolygon') return false;
  const { geometry } = await geometryFor(ctx, body, sightings);
  return sightings.some((sighting) => {
    const pin = sightingPin(sighting, geometry);
    return pin !== null && mayBeSameHazard(pin, mappedHazardOf(hazard));
  });
}

/**
 * Write the pins `sightings` imply on `body`, skipping any the author drew or said is one already up;
 * returns the new hazards' ids. At most `budget` new pins — the per-report hazard cap bounds the write
 * fan-out here as it does for drawn ones.
 */
export async function deriveSightingHazards(
  ctx: MutationCtx,
  args: {
    body: Doc<'waterBodies'>;
    sightings: readonly LocatedSighting[];
    /** The ones the author said are hazards already on the map (`ReportInput.sameAs`). */
    sameAs?: readonly SaidSame[] | undefined;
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
     * With `keyOf`: what became of each keyed sighting this pass looked at — its pin's id, or
     * `null` when it needed none (no shape, a drawn hazard covers it, it's one already up, or no room
     * was left).
     */
    settled?: Map<string, Id<'hazards'> | null>;
  },
): Promise<Id<'hazards'>[]> {
  const { body } = args;
  if (body.polygon.type !== 'Polygon' && body.polygon.type !== 'MultiPolygon') return [];
  const budget = Math.max(0, args.budget ?? HAZARD_MAX_PER_REPORT);
  const { geometry, bayNames } = await geometryFor(ctx, body, args.sightings);
  const same = await saidToBe(ctx, body, args.sameAs, args.now);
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
    // A refusal here would refuse the whole Report for a spot tapped on the bank: it's skipped.
    const derived = sightingPin(sighting, geometry);
    const said = same.get(sightingKey(sighting));
    if (
      !derived ||
      drawnCoversDerived(derived, args.drawn) ||
      (said !== undefined && mayBeSameHazard(derived, mappedHazardOf(said)))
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
        // Without the words they typed beside it: those are edited, and erased, on the Report alone.
        description: answerPinWords(
          describeSighting({ type: sighting.type, where: pickedPlace(sighting.where) }, bayNames),
        ),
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
    if (key !== undefined) args.settled?.set(key, hazardId);
    out.push(hazardId);
  }
  return out;
}
