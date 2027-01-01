/**
 * An author moving or redrawing a hazard they posted (founder, 2026-12-30: "Yes, if it hasn't already been
 * confirmed by someone else. But there aught to be a point after which modifying isn't allowed anymore").
 *
 * **What an edit changes is where the hazard is and nothing else.** When it was seen, when it was last seen,
 * when it was posted, what's been said of it, the weather it has faded by: none of those are written here, so
 * a hazard that was three days old is three days old where it stands now (D3). Its kind can't change either,
 * since a kind fades at its own rate.
 *
 * **Until when** is core's `reshapeClosed`, over what the server alone can see ({@link reshapeFacts}). The
 * query and the mutation ask the one rule, so a card never offers what a save would refuse, and the save
 * asks again in its own transaction: an answer that lands while someone is dragging a corner wins.
 *
 * **Nobody is told.** A hazard being posted tells nobody either; what does send something is another
 * skater's answer on it, and a drawing with one of those can't be changed. The spot where someone went
 * through is no different (D563): its report is what alerts people and mails staff, when it's posted and when
 * its answers change, and moving the spot writes nothing to the report and schedules nothing.
 *
 * **It never joins one hazard to another**, any more than posting does (D548): one moved onto somebody
 * else's mark is still a hazard of its own, and counts for nothing about theirs.
 *
 * What it was before goes to `contentRevisions`, where a moderator reads it, as an edited report's does.
 */

import {
  answerPinWords,
  CROSSINGS_CHANGED_WORDS,
  type CrossingMark,
  closedWords,
  crossingAfter,
  describeSighting,
  type HazardShape,
  haversineMeters,
  isMinor,
  isPassageExpired,
  type LatLng,
  middleOfDrawing,
  movedPlace,
  onlyCarried,
  RESHAPE_OVERTAKEN_WORDS,
  type ReshapeClosed,
  type ReshapeFacts,
  type ReshapeRefusalCode,
  reshapeClosed,
  reshapeUntil,
  SAME_PLACE_M,
  SIGHTING_HAZARD_TYPE,
  type Sighting,
  SPOT_MOVES_ONLY_WORDS,
  sameDrawing,
  smallestContainingSubArea,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation, type QueryCtx, query } from './_generated/server';
import { placeDrawing, toShape } from './hazards';
import { isJoined, withdrawHazard } from './hazardWithdrawal';
import { assertCanPostHazards, currentContributor, requireContributor } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { recomputeBodySummary } from './lib/bodySummary';
import {
  crossingMarkOf,
  drawnShapeOf,
  isOffMap,
  othersCross,
  ownCrossings,
  sameRidge,
  tieFor,
} from './lib/crossingTies';
import { resolveHazardSurvivor } from './lib/hazardMerge';
import { HAZARD_GEOMETRY_KINDS } from './lib/hazardValidators';
import { takeLimit } from './lib/limits';
import { isListed } from './lib/listing';
import { type HazardSnapshot, hazardSnapshotOf, recordRevision } from './lib/revisions';
import { hazardCenter } from './lib/sampling';
import { geoJson, latLng, literals } from './lib/validators';
import { stampCandidates } from './subAreas';

/** A no to a new drawing: `closed` for good, `overtaken` until it's opened again (core's `reshapeEnded`). */
function refusal(
  code: ReshapeRefusalCode,
  message: string,
): ConvexError<{
  code: ReshapeRefusalCode;
  message: string;
}> {
  return new ConvexError({ code, message });
}

/** Has anyone but its author answered on it, whatever they said? One row is enough to know. */
async function othersAnswered(ctx: QueryCtx, hazard: Doc<'hazards'>): Promise<boolean> {
  const theirs = await ctx.db
    .query('hazardConfirmations')
    .withIndex('by_hazard', (q) => q.eq('hazardId', hazard._id))
    .filter((q) => q.neq(q.field('userId'), hazard.createdByUserId))
    .first();
  return theirs !== null;
}

/**
 * Has a moderator ruled on it: hidden it, put it back, taken it out of a merge, answered a flag on it, or
 * made it a feature of the lake? The rows with no person on them are the machine's.
 */
async function moderatorRuled(ctx: QueryCtx, hazard: Doc<'hazards'>): Promise<boolean> {
  if (hazard.promotedToFeatureId !== undefined || (hazard.noMergeWith ?? []).length > 0)
    return true;
  const ruling = await ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) => q.eq('targetType', 'hazard').eq('targetId', hazard._id))
    .filter((q) =>
      q.and(
        q.neq(q.field('actorId'), undefined),
        q.neq(q.field('action'), 'author_delete' as const),
      ),
    )
    .first();
  if (ruling !== null) return true;
  const flag = await ctx.db
    .query('contentFlags')
    .withIndex('by_target', (q) => q.eq('targetType', 'hazard').eq('targetId', hazard._id))
    .filter((q) => q.neq(q.field('resolvedByUserId'), undefined))
    .first();
  return flag !== null;
}

/** Is this crossing on the map, for its author to see move? */
const isShown = (crossing: Doc<'hazards'>, now: number): boolean =>
  crossing.status === 'active' &&
  crossing.moderationStatus === 'visible' &&
  !isPassageExpired(crossing.type, crossing.lastConfirmedAt, now);

/** Everything the server knows of a hazard that core's rule asks, its author's crossings on it included. */
async function reshapeFacts(
  ctx: QueryCtx,
  hazard: Doc<'hazards'>,
  now: number,
): Promise<ReshapeFacts & { crossings: Doc<'hazards'>[]; heldByCrossing: ReshapeClosed[] }> {
  const { crossings, more } = await ownCrossings(ctx, hazard);
  // A crossing follows its ridge, so what holds one still holds the other: moved with the ridge, it would
  // carry somebody's answer to a place they never gave it.
  let [answered, moderated] = [
    await othersAnswered(ctx, hazard),
    await moderatorRuled(ctx, hazard),
  ];
  const itself = { answered, moderated };
  for (const crossing of crossings) {
    answered ||= await othersAnswered(ctx, crossing);
    moderated ||= await moderatorRuled(ctx, crossing);
  }
  return {
    postedAt: hazard.createdAt,
    offMap: await isOffMap(ctx, hazard, now),
    answered,
    crossed: await othersCross(ctx, hazard),
    // Closed as well when it can't tell. Two that are only close are two hazards (D548).
    joined: (await isJoined(ctx, hazard)) !== false,
    moderated,
    crowded: more,
    crossings,
    // Said of the crossing then, and never as an answer on the ridge, which nobody else has seen.
    heldByCrossing: (['answered', 'moderated'] as const).filter((why) => !itself[why]),
  };
}

/**
 * Is it where someone went through the ice (D503)? Its author can move it for as long as any hazard (D563:
 * "in case the author needs to make a quick revision when emotions calm down"), and only move it: how big a
 * spot it warns of isn't a thing to correct on a map. One drawn as a line or an area, as the phone can, is
 * carried whole. Staff reading its report, or acting on the report,
 * closes nothing here; what they do to the spot itself does, as on any hazard.
 */
const isAccidentSpot = (hazard: Doc<'hazards'>): boolean => hazard.wentThroughAt !== undefined;

/** What a card says to a hazard's author about changing its drawing, and what the editor starts from. */
export type ReshapeOffer =
  /** `spot`: it's where someone went through, so it's told and moved as one. */
  | {
      open: false;
      why: ReshapeClosed;
      spot?: true;
      /** It was the crossing its author marked on it that was answered or ruled on, not this. */
      onCrossing?: true;
    }
  | {
      open: true;
      spot?: true;
      /** When the time to change it runs out. The page asks its own clock: this answer can sit there past it. */
      until: number;
      /** The drawing as it stands, and the stamp a save of a new one is checked against. */
      drawing: HazardShape;
      basedOn: number | null;
      /** The crossings its author marked on it, which go with it. */
      crossings: CrossingMark[];
      /** What it crosses, for a crossing. */
      crossesHazardId?: Id<'hazards'>;
    };

/**
 * Can the reader move or redraw this hazard, and if not, why? `null` for anyone who didn't post it, and for
 * an author who can't post hazards now: there's nothing to offer or explain. It never says who answered,
 * only that someone did.
 */
export const offer = query({
  args: { hazardId: v.id('hazards') },
  handler: async (ctx, { hazardId }): Promise<ReshapeOffer | null> => {
    const profile = await currentContributor(ctx);
    const hazard = profile === null ? null : await ctx.db.get(hazardId);
    if (!profile || !hazard || hazard.createdByUserId !== profile._id) return null;
    const now = Date.now();
    if (profile.canPostHazards === false || isMinor(profile.dateOfBirth, now)) return null;
    const facts = await reshapeFacts(ctx, hazard, now);
    const why = reshapeClosed(facts, now);
    const spot = isAccidentSpot(hazard) ? { spot: true as const } : {};
    if (why !== null)
      return {
        open: false,
        why,
        ...spot,
        ...(facts.heldByCrossing.includes(why) ? { onCrossing: true as const } : {}),
      };
    // The one it's folded into, once it is: what the map shows for it.
    const ridge =
      hazard.crossesHazardId && (await resolveHazardSurvivor(ctx, hazard.crossesHazardId));
    return {
      open: true,
      ...spot,
      until: reshapeUntil(hazard.createdAt),
      drawing: drawnShapeOf(hazard),
      basedOn: hazard.reshapedAt ?? null,
      crossings: facts.crossings.filter((crossing) => isShown(crossing, now)).map(crossingMarkOf),
      ...(ridge != null ? { crossesHazardId: ridge._id } : {}),
    };
  },
});

/**
 * What a hazard made from a report's answer says once it's been moved (D210): the answer named a place, and
 * it isn't standing there anymore. Anything a person wrote is left as they wrote it.
 */
function wordsAfterMove(hazard: Doc<'hazards'>): Partial<Pick<Doc<'hazards'>, 'description'>> {
  if (hazard.fromSighting === undefined || hazard.description === undefined) return {};
  const sighting = (Object.keys(SIGHTING_HAZARD_TYPE) as Sighting[]).find(
    (type) => SIGHTING_HAZARD_TYPE[type] === hazard.type,
  );
  return sighting === undefined
    ? {}
    : { description: answerPinWords(describeSighting({ type: sighting })) };
}

/** The stamp of a save. Always later than the last, so two in one millisecond are still two. */
const stampAfter = (hazard: Doc<'hazards'>, now: number): number =>
  Math.max(now, (hazard.reshapedAt ?? 0) + 1);

/** Its lake's bays: read once for everything a save moves, since their outlines are most of what it reads. */
type Bays = Awaited<ReturnType<typeof stampCandidates>>;

/** The bay a spot is in, as a hazard keeps it. Both are named when there's none, to clear the last one. */
function bayStampAt(at: LatLng, bays: Bays) {
  const bay = smallestContainingSubArea(at, bays);
  return { subAreaId: bay?._id, subAreaName: bay?.name };
}

/**
 * The drawing as it stood after the last move, or as it was posted: what a new one is told *moved* or
 * *redrawn* by, beside the one it replaces. Edits that each keep half of the last could otherwise walk a
 * crack onto ice it never covered and still say it was redrawn where it was.
 */
async function drawnAtLastMove(ctx: MutationCtx, hazard: Doc<'hazards'>): Promise<HazardShape> {
  // At most a day's edits (`takeLimit`), and the first after the move ends it. None yet, and it's as it is.
  const kept = await ctx.db
    .query('contentRevisions')
    .withIndex('by_target', (q) => q.eq('targetType', 'hazard').eq('targetId', hazard._id))
    .filter((q) => q.gt(q.field('replacedAt'), hazard.movedAt ?? 0))
    .first();
  return drawnShapeOf(kept === null ? hazard : (kept.snapshot as HazardSnapshot));
}

/** Put a hazard's new drawing on its lake, keeping what it was. The one write an edit makes to a hazard. */
async function redraw(
  ctx: MutationCtx,
  hazard: Doc<'hazards'>,
  placed: ReturnType<typeof placeDrawing>,
  crossesHazardId: Id<'hazards'> | undefined,
  bays: Bays,
  now: number,
): Promise<void> {
  const drawing = drawnShapeOf(placed);
  const moved =
    movedPlace(drawnShapeOf(hazard), drawing) ||
    movedPlace(await drawnAtLastMove(ctx, hazard), drawing);
  await recordRevision(
    ctx,
    { targetType: 'hazard', targetId: hazard._id, snapshot: hazardSnapshotOf(hazard) },
    hazard.createdByUserId,
    now,
  );
  const stamp = stampAfter(hazard, now);
  await ctx.db.patch(hazard._id, {
    // Named one by one: what the new drawing has no use for has to go, and nothing else may be here.
    geometryKind: placed.geometryKind,
    geometry: placed.geometry,
    radiusMeters: placed.radiusMeters,
    bufferMeters: placed.bufferMeters,
    bbox: placed.bbox,
    clippedFootprint: placed.clippedFootprint,
    ...bayStampAt(hazardCenter(placed), bays),
    crossesHazardId,
    ...(moved ? wordsAfterMove(hazard) : {}),
    ...(moved ? { movedAt: stamp } : {}),
    redrawnAt: stamp,
    reshapedAt: stamp,
  });
  if (moved) await noteMovedSighting(ctx, hazard);
}

/** The report whose answer put it up stops saying where that was: it's where the map has it now. */
async function noteMovedSighting(
  ctx: MutationCtx,
  { fromSighting: key, originReportId }: Doc<'hazards'>,
): Promise<void> {
  const report = originReportId === undefined ? null : await ctx.db.get(originReportId);
  if (key === undefined || report === null || report.movedSightings?.includes(key)) return;
  await ctx.db.patch(report._id, { movedSightings: [...(report.movedSightings ?? []), key] });
}

/** What became of the crossings its author had marked on a ridge that moved. */
export interface CrossingsFollowed {
  moved: number;
  removed: number;
}

/**
 * The author's own crossings, after their ridge has moved: each goes to the nearest place on the new line,
 * or comes off the map where the line went too far off to be what they crossed, or that place is on land
 * (core's `crossingAfter`, which the form reads too).
 * It's never put anywhere they didn't say, and never left behind on ice with no ridge drawn there. One
 * past its time goes too, since somebody crossing there would bring it back, and isn't counted: nobody
 * has it in front of them.
 */
async function followRidge(
  ctx: MutationCtx,
  ridge: Pick<Doc<'hazards'>, '_id' | 'type'>,
  line: HazardShape,
  crossings: readonly Doc<'hazards'>[],
  body: Doc<'waterBodies'>,
  bays: Bays,
  now: number,
): Promise<CrossingsFollowed> {
  const followed = { moved: 0, removed: 0 };
  for (const crossing of crossings) {
    const goes = crossingAfter(
      crossingMarkOf(crossing),
      { type: ridge.type, shape: line },
      body.polygon as Polygon | MultiPolygon,
    );
    if (goes.how === 'stays') continue;
    const one = isShown(crossing, now) ? 1 : 0;
    if (goes.how === 'off') {
      await withdrawHazard(ctx, crossing, now);
      followed.removed += one;
    } else {
      await redraw(ctx, crossing, placeDrawing(goes.shape, body), ridge._id, bays, now);
      followed.moved += one;
    }
  }
  return followed;
}

function placedOrNull(shape: HazardShape, body: Doc<'waterBodies'>) {
  try {
    return placeDrawing(shape, body);
  } catch (error) {
    if (error instanceof ConvexError) return null;
    throw error;
  }
}

/** Save a new drawing of a hazard the caller posted. */
export const reshape = mutation({
  args: {
    hazardId: v.id('hazards'),
    geometryKind: literals(HAZARD_GEOMETRY_KINDS),
    geometry: geoJson,
    radiusMeters: v.optional(v.number()),
    bufferMeters: v.optional(v.number()),
    /** The `basedOn` the editor opened with (`offer`): a save over a drawing it never showed is refused. */
    basedOn: v.union(v.number(), v.null()),
    /** For a crossing: the ridge it's on now. Absent, it keeps the one it had while it's still on it. */
    crossesHazardId: v.optional(v.id('hazards')),
    /** The crossings its author was told about (`offer`), where they stood. One that isn't here is news. */
    crossings: v.optional(v.array(latLng)),
  },
  handler: async (ctx, args): Promise<{ changed: boolean; crossings: CrossingsFollowed }> => {
    const profile = await requireContributor(ctx);
    const now = Date.now();
    // TODO(16+): fold into the uniform 16+ pass with legal (D41), as posting one does.
    if (isMinor(profile.dateOfBirth, now))
      throw new ConvexError('Users under 18 cannot post hazards');
    assertCanPostHazards(profile);
    const hazard = await ctx.db.get(args.hazardId);
    // One answer for a hazard that isn't there and one that isn't theirs: whose it is isn't told here.
    if (!hazard || hazard.createdByUserId !== profile._id)
      throw new ConvexError('Only the person who posted this hazard can change it.');
    const body = await resolveSurvivor(ctx, hazard.waterBodyId);
    if (!body || !isListed(body)) throw new ConvexError('Water body not found');

    const drawn = toShape({
      type: hazard.type,
      geometryKind: args.geometryKind,
      geometry: args.geometry,
      ...(args.radiusMeters !== undefined ? { radiusMeters: args.radiusMeters } : {}),
      ...(args.bufferMeters !== undefined ? { bufferMeters: args.bufferMeters } : {}),
    });
    const unchanged = { changed: false, crossings: { moved: 0, removed: 0 } };
    // Sent again after its answer was lost, or saved with nothing moved: it's where they want it already.
    // Asked before anything can refuse, so a save that worked is never told it didn't.
    const same = placedOrNull(drawn, body);
    const unmoved =
      same !== null &&
      hazard.moderationStatus === 'visible' &&
      sameDrawing(drawnShapeOf(same), drawnShapeOf(hazard));
    // A crossing named as another ridge's has that to save, wherever it stands. The editor names the ridge
    // on the map, and the tie may name a pin folded into it.
    const sameTie = async () =>
      args.crossesHazardId === undefined ||
      (await sameRidge(ctx, args.crossesHazardId, hazard.crossesHazardId));
    if (unmoved && (await sameTie())) return unchanged;

    const facts = await reshapeFacts(ctx, hazard, now);
    const why = reshapeClosed(facts, now);
    const spot = isAccidentSpot(hazard);
    if (why !== null)
      throw refusal(
        'reshape_closed',
        closedWords(why, {
          type: hazard.type,
          spot,
          onCrossing: facts.heldByCrossing.includes(why),
        }),
      );
    if (args.basedOn !== (hazard.reshapedAt ?? null))
      throw refusal('reshape_overtaken', RESHAPE_OVERTAKEN_WORDS);
    if (spot && !onlyCarried(drawnShapeOf(hazard), drawn))
      throw new ConvexError(SPOT_MOVES_ONLY_WORDS);
    // Marked or moved on another screen since: nothing comes off the map that they weren't told would. The
    // editor has it by now and says so, and the same save goes through. One gone since isn't news.
    const { crossings: told } = args;
    if (
      told !== undefined &&
      facts.crossings
        .filter((crossing) => isShown(crossing, now))
        .map((crossing) => middleOfDrawing(drawnShapeOf(crossing)))
        .some((mark) => !told.some((at) => haversineMeters(at, mark) < SAME_PLACE_M))
    )
      throw new ConvexError(CROSSINGS_CHANGED_WORDS);

    // Once more for the words, where it can't be placed.
    const placed = same ?? placeDrawing(drawn, body);
    await takeLimit(ctx, profile, 'hazardReshape');
    const tie = args.crossesHazardId ?? hazard.crossesHazardId;
    const crossesHazardId = await tieFor(
      ctx,
      { ...hazard, ...(tie !== undefined ? { crossesHazardId: tie } : {}) },
      drawnShapeOf(placed),
    );
    if (unmoved) {
      // Nothing was redrawn, so there's nothing for a moderator to compare. It's stamped all the same: a
      // second window still has the ridge it was on.
      await ctx.db.patch(hazard._id, { crossesHazardId, reshapedAt: stampAfter(hazard, now) });
      return { ...unchanged, changed: true };
    }
    const bays = await stampCandidates(ctx, hazard.waterBodyId);
    await redraw(ctx, hazard, placed, crossesHazardId, bays, now);
    const crossings = await followRidge(
      ctx,
      hazard,
      drawnShapeOf(placed),
      facts.crossings,
      body,
      bays,
      now,
    );
    // It may have left the lake's card a crossing short, and never a count of anything new (A06c §5).
    await recomputeBodySummary(ctx, hazard.waterBodyId, undefined, undefined, false);
    return { changed: true, crossings };
  },
});
