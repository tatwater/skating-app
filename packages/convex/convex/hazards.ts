/**
 * Hazards — localized dangers on a water body (D51/D52/D54, Phase 09a).
 *
 * Two authoring paths, both landing here: a **standalone** quick-flag (the on-ice path — two taps, no
 * report) and **in-report** creation. Both are GPS-anchored on mobile and map-drawn on web.
 *
 * Three things about this module are load-bearing for safety:
 *
 * 1. **Freshness is never stored.** It's derived from `type` + `lastConfirmedAt` at read time via
 *    `@skating/core`, so a hazard ages correctly even if nothing ever writes to it again.
 * 2. **Nothing here ever deletes a hazard.** Community consensus archives; a moderator hides. Those
 *    are separate fields precisely so the two can never be confused (D3).
 * 3. **Stale hazards are still returned by default** — the client fades them behind a "show older"
 *    toggle rather than the server dropping them, because "we stopped showing it" and "it went away"
 *    must not look the same to a caller.
 */

import {
  BUNDLE_LOOKBACK_MS,
  bboxIntersects,
  bundleWindow,
  type ConsensusVote,
  CROSSING_REPORT_TOO_OLD_MESSAGE,
  CROSSING_TOO_OLD_MESSAGE,
  clusterConsensus,
  clusterDuplicates,
  confirmThresholdFor,
  crossedName,
  type DrawnShore,
  type deriveHazardFreshness,
  drawnExtent,
  drawnShore,
  FUTURE_HAZARD_MESSAGE,
  FUTURE_SIGHTING_MESSAGE,
  freshnessRefusal,
  freshnessWithMultiplier,
  HAZARD_DEFAULT_BUFFER_M,
  HAZARD_DEFAULT_RADIUS_M,
  HAZARD_OFF_WATER_WORDS,
  type HazardConsensus,
  type HazardPlace,
  type HazardShape,
  hasLivingName,
  hazardPlace,
  heldByLake,
  initialLifecycleState,
  isInSeason,
  isMinor,
  isPassageExpired,
  isPassageMarker,
  isUnconfirmed,
  isValidHazardShape,
  mouthsApartOf,
  promotionTargetFor,
  REPORT_MAX_CHIPS_PER_FIELD,
  rankPromotionCandidates,
  resolveSeason,
  type Season,
  type SeenByAnother,
  STALE_HAZARD_MESSAGE,
  STALE_SIGHTING_MESSAGE,
  seasonEndMs,
  seasonOf,
  seasonStartMs,
  storableShape,
  wroteOnHazard,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { accidentOnLake, type BodyAccident } from './lib/accidentNotices';
import { type PinMark, pinMarkAt, shownPinMarks } from './lib/accidentPins';
import {
  assertCanPostHazards,
  getCurrentProfile,
  hasCapability,
  requireCapability,
  requireContributor,
  requireProfile,
} from './lib/auth';
import { inBay } from './lib/bayScope';
import { resolveSurvivor } from './lib/bodies';
import { recomputeBodySummary } from './lib/bodySummary';
import { foldedAmong, ridgeAmong } from './lib/crossingShown';
import { drawnShapeOf, ridgeGone, tieFor } from './lib/crossingTies';
import type { UndoOffer } from './lib/decisionResult';
import { listedBodiesNearCoord, vouchedNearest } from './lib/geoNear';
import {
  drawAlone,
  foldedPins,
  holdsFoldedPins,
  refreshMergedFootprint,
  resolveHazardSurvivor,
  unmergeHazard,
} from './lib/hazardMerge';
import { HAZARD_GEOMETRY_KINDS, HAZARD_TYPES_VALIDATOR } from './lib/hazardValidators';
import { lastSawIt } from './lib/hazardVotes';
import { assertKeyLength } from './lib/idempotencyKeys';
import { liveLandmarksForBody } from './lib/landmarkRows';
import { isListed } from './lib/listing';
import { assertOwnedPhotos, shownPhotoIds } from './lib/photoAccess';
import { DOC_MAX } from './lib/readBudget';
import {
  charge,
  filedPins,
  isSpent,
  type MarksBudget,
  oneReportCache,
  pinsWithin,
  reportMarks,
  thinIceMarkedIn,
} from './lib/reportMarks';
import { claimFolded, PINS_READ } from './lib/reportPins';
import { getViewableReport, loadBlockedAuthorIds } from './lib/reportVisibility';
import { takeCappedResult } from './lib/scan';
import { signedOut } from './lib/signedIn';
import { activateOnEvidence } from './lib/standing';
import { bbox, geoJson, literals } from './lib/validators';
import { resolveSubAreaForPoint } from './subAreas';

/**
 * The hazard body of an authoring call, minus the water body.
 *
 * `reports.create` embeds this and supplies `waterBodyId` from the report itself, so an in-report
 * hazard can never be filed against a different lake than the report that created it.
 */
export const inReportHazardArgs = {
  type: HAZARD_TYPES_VALIDATOR,
  geometryKind: literals(HAZARD_GEOMETRY_KINDS),
  geometry: geoJson,
  radiusMeters: v.optional(v.number()),
  bufferMeters: v.optional(v.number()),
  description: v.optional(v.string()),
  photoIds: v.optional(v.array(v.id('photos'))),
  /** Someone went through the ice here, about when (D503). */
  wentThroughAt: v.optional(v.number()),
};

/**
 * Bounds on the free-text and fan-out surface of a hazard. `reports.notes` goes through
 * `validateReportInput`; a hazard's optional description has no such pass, so it's capped here. The
 * per-report count caps a single mutation's write fan-out — each hazard is several document writes, so
 * an unbounded array is a cheap way to make one call expensive.
 */
export const HAZARD_MAX_DESCRIPTION_LEN = 1_000;
export const HAZARD_MAX_PER_REPORT = 25;

/** The standalone quick-flag args (D51) — the same content, plus the body it attaches to. */
export const hazardCreateArgs = {
  waterBodyId: v.id('waterBodies'),
  /**
   * Offline-flush dedup (Phase 09a offline / §6.2/D30). A hazard captured on the ice is queued with one
   * client-generated key and keeps it across every retry, so a create whose ack was lost returns the
   * same hazard instead of dropping a second pin a few meters from the first. Duplicate pins are
   * worse here than duplicate reports: two overlapping footprints read as two hazards, and the
   * confirm loop then has to retire both. Omitted by web/online callers.
   */
  idempotencyKey: v.optional(v.string()),
  /**
   * On-ice capture time (Phase 09a offline / D55). A hazard flagged from the ice is stamped when it was
   * *captured*, not when its offline draft finally flushes — otherwise a hazard captured mid-skate but
   * flushed after the skater leaves the ice reads as "reported after the skate ended" and the D55
   * auto-bundle (`listBundleCandidates`, keyed on `firstReportedAt`) silently drops it. Its fading starts
   * then too (founder, 2026-12-28): a pin that waited two days for a signal is two days old. Clamped to
   * the server clock so a skewed device can't stamp a hazard in the future, and never refused for its age.
   * Omitted by online callers, for whom capture and create are the same instant.
   */
  capturedAt: v.optional(v.number()),
  /**
   * When it was seen: for a hazard drawn while writing up a day on the ice, the report's own end time;
   * for one posted on its own, what its author answered, when that wasn't just now. Unlike `capturedAt` it is a person's answer, so one outside the report's window is refused rather
   * than clamped, and fading starts from it: a crack seen on Thursday isn't fresh on Sunday because
   * that's when it was written down.
   */
  seenAt: v.optional(v.number()),
  /**
   * The report it's drawn in: the key of one still being written, the id of one being edited. Once that
   * report takes the pin it dates it, then and on every edit (`lib/reportPins`).
   */
  drawnInReport: v.optional(v.string()),
  /**
   * The pin the draw-time nudge offered, which this skater said was a *different* hazard (D80).
   * Kept on record: see the schema comment.
   */
  dismissedDuplicateOf: v.optional(v.id('hazards')),
  /** For a crossing: the ridge or crack it was marked on (D546), as the map had it then. */
  crossesHazardId: v.optional(v.id('hazards')),
  ...inReportHazardArgs,
};

/**
 * Build the stored shape from mutation args, filling the type-aware default when the client omitted a
 * size. Defaulting server-side matters for the offline path: a draft captured on the ice by an old
 * client build still lands with a sane footprint rather than a zero-radius point nobody can see.
 *
 * An area with no size comes back as the band or circle it drew as (`storableShape`). The apps ask
 * for a third corner while someone is drawing, but a build from before that rule may hold one in its
 * offline queue, and refused it could only be deleted: a hazard someone stood beside, lost (D3).
 * Everything that reads a sent hazard's shape reads it from here, so what is stored, measured and
 * matched is one shape.
 */
export function toShape(args: {
  type: Doc<'hazards'>['type'];
  geometryKind: Doc<'hazards'>['geometryKind'];
  geometry: unknown;
  radiusMeters?: number;
  bufferMeters?: number;
}): HazardShape {
  const geometry = args.geometry as HazardShape['geometry'];
  if (args.geometryKind === 'point_radius') {
    return {
      geometryKind: 'point_radius',
      geometry,
      radiusMeters: args.radiusMeters ?? HAZARD_DEFAULT_RADIUS_M[args.type],
    };
  }
  const sent: HazardShape = {
    geometryKind: args.geometryKind,
    geometry,
    bufferMeters: args.bufferMeters ?? HAZARD_DEFAULT_BUFFER_M[args.type],
  };
  return storableShape(sent) ?? sent;
}

/**
 * A person's own answer to when they saw a hazard, held to the window a report's end time is
 * (`freshnessRefusal`) and refused in words: the report's, for one drawn in one, else its own. For what a
 * client sends: a Report's own end time is held to it by the Report's rules, and an edit's may be older.
 */
function assertSeenAt(
  args: { seenAt?: number; drawnInReport?: string; type: Doc<'hazards'>['type'] },
  now: number,
): void {
  if (args.seenAt === undefined) return;
  const inReport = args.drawnInReport !== undefined;
  const refusal = freshnessRefusal(args.seenAt, now);
  if (refusal === 'too_old')
    throw new ConvexError(inReport ? STALE_HAZARD_MESSAGE : STALE_SIGHTING_MESSAGE);
  if (refusal !== null)
    throw new ConvexError(inReport ? FUTURE_HAZARD_MESSAGE : FUTURE_SIGHTING_MESSAGE);
  // One in a report is the report's to refuse, once it's posted with that day (`followReport`).
  if (!inReport && isPassageExpired(args.type, args.seenAt, now))
    throw new ConvexError(CROSSING_TOO_OLD_MESSAGE);
}

/** What a drawing comes to on its lake: the fields of a hazard's row that say where it is. */
export type PlacedDrawing = Pick<
  Doc<'hazards'>,
  'geometryKind' | 'geometry' | 'bbox' | 'radiusMeters' | 'bufferMeters' | 'clippedFootprint'
>;

/**
 * A drawing held to every rule there is for one, and as its lake holds it. The one way in, for a hazard
 * being posted and for one being redrawn (`hazardReshape`), so nothing can be moved to where it couldn't
 * have been put. Throws in the words the skater reads.
 */
export function placeDrawing(drawn: HazardShape, body: Doc<'waterBodies'>): PlacedDrawing {
  if (!isValidHazardShape(drawn)) throw new ConvexError('Invalid hazard geometry');
  // On its lake, or not at all (D508): a circle that only reaches the water from the bank has its
  // middle brought to the shore, and one that reaches none is refused, in words that say so.
  const held = heldByLake(drawn, body.polygon as Polygon | MultiPolygon);
  if (held === null) throw new ConvexError(HAZARD_OFF_WATER_WORDS);
  // The footprint is clipped to the body once, as it's drawn (Phase 09b): `null` when it's already inside
  // the body or the clip can't be done safely, so the common case stores nothing and reads fall back to
  // the live footprint. The bbox is derived from the *same* polygon that
  // gets stored, so the prefilter box, the drawn halo and the measured distance are one shape.
  const { shape, bbox, clippedFootprint } = held;
  return {
    geometryKind: shape.geometryKind,
    geometry: shape.geometry as Doc<'hazards'>['geometry'],
    ...(shape.radiusMeters !== undefined ? { radiusMeters: shape.radiusMeters } : {}),
    ...(shape.bufferMeters !== undefined ? { bufferMeters: shape.bufferMeters } : {}),
    bbox,
    ...(clippedFootprint ? { clippedFootprint } : {}),
  };
}

/**
 * The named sub-area the footprint sits in (A02/D60), measured at the footprint's bbox center — the same
 * representative point `hazardCenter` gives the weather sampler, so "which bay is this hazard in" and
 * "which weather cell is it in" can't disagree about where the hazard is.
 */
function bayUnder(ctx: QueryCtx, bodyId: Id<'waterBodies'>, { bbox }: PlacedDrawing) {
  return resolveSubAreaForPoint(ctx, bodyId, {
    lat: (bbox.minLat + bbox.maxLat) / 2,
    lng: (bbox.minLng + bbox.maxLng) / 2,
  });
}

/**
 * Insert a hazard. Shared by the public `create` mutation and `reports.create`'s in-report path, so
 * both produce byte-identical rows — an in-report hazard is not a second-class hazard.
 */
export async function insertHazard(
  ctx: MutationCtx,
  args: {
    waterBodyId: Id<'waterBodies'>;
    type: Doc<'hazards'>['type'];
    geometryKind: Doc<'hazards'>['geometryKind'];
    geometry: unknown;
    radiusMeters?: number;
    bufferMeters?: number;
    description?: string;
    photoIds?: Id<'photos'>[];
    wentThroughAt?: number;
    idempotencyKey?: string;
    capturedAt?: number;
    /** Taken as it is, never past now: what a client sends is asked first (`assertSeenAt`). */
    seenAt?: number;
    drawnInReport?: string;
    fromSighting?: string;
    dismissedDuplicateOf?: Id<'hazards'>;
    crossesHazardId?: Id<'hazards'>;
  },
  authorId: Id<'profiles'>,
  now: number,
  originReportId?: Id<'reports'>,
  /**
   * The listed survivor a Post already holds for this hazard's lake (`createPost` reads each lake
   * once). Given, the hazard is filed on it without reading it again, and its standing is left to
   * the Post, which settles it once a Report is written there.
   */
  lake?: Doc<'waterBodies'>,
): Promise<Id<'hazards'>> {
  const body = lake ?? (await resolveSurvivor(ctx, args.waterBodyId));
  if (!body || !isListed(body)) throw new ConvexError('Water body not found');

  const placed = placeDrawing(toShape(args), body);

  if (args.description !== undefined && args.description.length > HAZARD_MAX_DESCRIPTION_LEN) {
    throw new ConvexError('Hazard description is too long');
  }

  const photoIds = args.photoIds ?? [];
  await assertOwnedPhotos(ctx, photoIds, authorId, undefined, true);

  // When it was seen: the report's day, or the capture time of one that waited for a signal, else now.
  // Clamped to the server clock (mirrors the `observedAt` handling for confirmations), so it is stamped
  // inside the skate window for the D55 auto-bundle, and it fades from then however late it arrives. A
  // phone whose clock gives no time at all still files its warning, seen now.
  const sent = args.seenAt ?? args.capturedAt ?? now;
  const seenAt = Number.isFinite(sent) ? Math.min(sent, now) : now;
  const lifecycle = initialLifecycleState(seenAt);
  const drawnInReport = originReportId ?? args.drawnInReport;
  // Never on a suggested crossing: the mark is what makes a pin confirmed from the start (D503), and a
  // crossing is the one pin that says you can go this way (D64).
  const wentThroughAt = isPassageMarker(args.type)
    ? undefined
    : pinMarkAt(args.wentThroughAt, seenAt, now);
  const subArea = await bayUnder(ctx, body._id, placed);
  const crossesHazardId = await tieFor(
    ctx,
    {
      type: args.type,
      waterBodyId: body._id,
      firstReportedAt: seenAt,
      ...(args.crossesHazardId !== undefined ? { crossesHazardId: args.crossesHazardId } : {}),
    },
    drawnShapeOf(placed),
  );
  const hazardId = await ctx.db.insert('hazards', {
    waterBodyId: body._id, // the resolved survivor, not the (possibly merged) requested id
    type: args.type,
    ...placed,
    ...(subArea !== null ? subArea : {}),
    createdByUserId: authorId,
    ...(args.idempotencyKey !== undefined ? { idempotencyKey: args.idempotencyKey } : {}),
    ...(args.dismissedDuplicateOf !== undefined
      ? { dismissedDuplicateOf: args.dismissedDuplicateOf }
      : {}),
    ...(originReportId !== undefined ? { originReportId } : {}),
    ...(drawnInReport !== undefined ? { drawnInReport } : {}),
    ...(args.fromSighting !== undefined ? { fromSighting: args.fromSighting } : {}),
    ...(crossesHazardId !== undefined ? { crossesHazardId } : {}),
    ...(wentThroughAt !== undefined ? { wentThroughAt } : {}),
    ...(args.description !== undefined ? { description: args.description } : {}),
    photoIds,
    status: lifecycle.status,
    moderationStatus: 'visible',
    healingState: lifecycle.healingState,
    firstReportedAt: seenAt,
    lastConfirmedAt: lifecycle.lastConfirmedAt,
    confirmCount: lifecycle.confirmCount,
    goneCount: lifecycle.goneCount,
    createdAt: now,
  });
  // Standing (A07b): someone stood on this ice and marked something — a dormant body yields to it.
  // A Post's hazard leaves it to the Post's own settling, after its Report is written.
  if (lake === undefined) await activateOnEvidence(ctx, body._id, 'hazard');
  return hazardId;
}

/**
 * The report a hazard is being added to, when it's the caller's own, on the map and on the lake it was
 * drawn on. `null` for one still being written (its key is no report's id), and for the spot someone went
 * through, which is the accident section's to add when the edit is saved (D503).
 */
async function reportDrawnOn(
  ctx: MutationCtx,
  args: { drawnInReport?: string; wentThroughAt?: number; waterBodyId: Id<'waterBodies'> },
  authorId: Id<'profiles'>,
): Promise<Doc<'reports'> | null> {
  if (args.drawnInReport === undefined || args.wentThroughAt !== undefined) return null;
  const id = ctx.db.normalizeId('reports', args.drawnInReport);
  const report = id === null ? null : await ctx.db.get(id);
  if (report?.authorId !== authorId || report.moderationStatus !== 'visible') return null;
  return report.waterBodyId === (await resolveSurvivor(ctx, args.waterBodyId))?._id ? report : null;
}

/**
 * Flag a hazard standalone (the on-ice quick-flag path, D51).
 *
 * Minors are read-only (D41), same as reports: a hazard is public safety content, so we don't let a
 * minor broadcast one. `TODO(16+)`: this gate is the single place the eventual uniform 16+ legal pass
 * will touch.
 */
export const create = mutation({
  args: hazardCreateArgs,
  handler: async (ctx, args) => {
    const profile = await requireContributor(ctx);
    const now = Date.now();

    // Idempotency short-circuit: if this key already produced a hazard, return it — the flush is a
    // retry, not a new sighting. The index is global (keys are client-minted UUIDs, so cross-user
    // collision is vanishingly unlikely), but we still verify ownership before handing a pin back, so
    // a guessed or replayed key can never surface someone else's hazard. Runs before the minor gate
    // and the insert, so a lost-ack retry is cheap.
    if (args.idempotencyKey !== undefined) {
      const existing = await ctx.db
        .query('hazards')
        .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', args.idempotencyKey))
        .unique();
      if (existing) {
        if (existing.createdByUserId !== profile._id) {
          throw new ConvexError('Idempotency key conflict');
        }
        // Through the merge chain, for the same reason the non-replay path returns the survivor: the
        // pin this key created may since have been folded into another, and handing a flush retry a
        // tombstone would send the client to a row the map doesn't draw. `null` can't happen for a row
        // we just read, but a broken chain falls back to the id we have rather than throwing.
        return (await resolveHazardSurvivor(ctx, existing._id))?._id ?? existing._id;
      }
    }

    // TODO(16+): fold into the uniform 16+ pass with legal (D41).
    if (isMinor(profile.dateOfBirth, now)) {
      throw new ConvexError('Users under 18 cannot post hazards');
    }
    // Granular posting permission (D57): a moderator can restrict hazard posting alone (finer than a ban).
    assertCanPostHazards(profile);
    if (args.drawnInReport !== undefined) assertKeyLength(args.drawnInReport);
    // Drawn while editing a report that's up: seen when that report says its author was there, which an
    // older report is allowed to say, so that isn't held to a new hazard's week.
    const report = await reportDrawnOn(ctx, args, profile._id);
    const seenAt = report?.skateEndTime ?? args.seenAt;
    if (report === null) assertSeenAt(args, now);
    else if (isPassageExpired(args.type, report.skateEndTime, now))
      throw new ConvexError(CROSSING_REPORT_TOO_OLD_MESSAGE);
    const hazardId = await insertHazard(
      ctx,
      { ...args, ...(seenAt !== undefined ? { seenAt } : {}) },
      profile._id,
      now,
    );
    // It's up from here on, so it's the report's from here on: left to the edit's Save, an edit walked
    // away from would leave a hazard on the map that no report owns up to.
    if (report !== null) {
      const attached = await attachHazardsOnEdit(ctx, profile, report, [hazardId]);
      if (attached.length > 0)
        await ctx.db.patch(report._id, {
          hazardIdsCreated: [...new Set([...report.hazardIdsCreated, ...attached])],
        });
    }
    // The map card learns about the new pin (A06c §5).
    //
    // **The body is read off the stored hazard, never from `args`.** `insertHazard` resolves the
    // requested id through `resolveSurvivor` (an offline draft can carry a body id merged away before
    // the queue flushed, D36), so the pin may have landed on a different lake than the caller named.
    // Recomputing `args.waterBodyId` would refresh the loser's card — a row nothing renders, since a
    // merged body is unlisted — and leave the survivor's stale until the sweep.
    const stored = await ctx.db.get(hazardId);
    // No library fact counts hazards: the summary only (B01-3b).
    if (stored) await recomputeBodySummary(ctx, stored.waterBodyId, undefined, undefined, false);
    return hazardId;
  },
});

/**
 * `get`'s answer: for a signed-out caller (B07-2: a person's name is for signed-in readers), and across a
 * block (D32), the whole hazard without who reported it, neither name nor profile id. The hazard itself is
 * never withheld, emptied or delayed (D3).
 */
export type HazardDetailView = Omit<HazardView, 'createdByUserId'> & {
  createdByUserId?: Id<'profiles'>;
};

/**
 * A map list's answer (`listForBody`, `listInViewport`): every hazard in full, and who reported it only on
 * the reader's own, which is all a sheet asks (it sets theirs apart from everyone else's). So one person's
 * pins can't be linked across the map (B07-2, D32). The hazards themselves are never withheld, emptied or
 * delayed (D3).
 */
export type HazardListView = Omit<HazardView, 'createdByUserId'> & {
  createdByUserId?: Id<'profiles'>;
};

/** A hazard without who reported it. */
function unnamed({ createdByUserId: _who, ...rest }: HazardView): HazardListView {
  return rest;
}

/** `views` as a caller may read them: their own pins as they are, and everyone else's without a reporter. */
async function listedFor(ctx: QueryCtx, views: HazardView[]): Promise<HazardListView[]> {
  const viewer = await getCurrentProfile(ctx);
  return views.map((view) => (view.createdByUserId === viewer?._id ? view : unnamed(view)));
}

/** A hazard as the map and drawers consume it — with freshness/provisional derived server-side. */
export interface HazardView extends Omit<Doc<'hazards'>, 'drawnInReport' | 'reshapedAt'> {
  freshness: ReturnType<typeof deriveHazardFreshness>;
  provisional: boolean;
  /**
   * When someone went through the ice here (D503): this pin's own mark or the newest of those folded into
   * it, while the report behind it is up and still says so. The stored field is never served.
   */
  wentThroughAt?: number;
  /**
   * The report that tells it. On a pin others were folded into it may not be `originReportId`, so a link
   * to the story goes through this. Absent when the pin went up without a report.
   */
  wentThroughReportId?: Id<'reports'>;
  /**
   * When its author last put it somewhere else, and last changed its drawing (D565), while it's on the map:
   * for the line that says so (core's `movedLine`). Never when it was seen, and nothing here reads it.
   */
  movedAt?: number;
  redrawnAt?: number;
  /**
   * A **suggested crossing** past its own window (D64) — expired, and so dropped from `listForBody`.
   * Always `false` for a hazard: absence of evidence keeps a danger alive, and only a passage marker
   * inverts that. Kept on the view so a permalink can say the marker aged out rather than 404.
   *
   * `true` as well for a crossing whose ridge is off the map ({@link ridgeGone}), which takes it off with it.
   */
  expired: boolean;
  /**
   * A crossing off the map because the ridge it was marked on is (D546). Single-hazard path only: the
   * lists drop it.
   */
  ridgeGone?: true;
  /**
   * On a ridge others were folded into, what each of them drew: with its own drawing, all that a crossing
   * can be on. The lists only.
   */
  foldedDrawings?: ReturnType<typeof drawnShapeOf>[];
  /**
   * The reporter's display name, for the drawer's "reported by <name>" line. Only the single-hazard
   * `get` resolves it (an extra profile read per hazard — not worth paying on the map's `listForBody`,
   * which never shows a name), so it's absent on the list path, and **withheld across a block and once the
   * reporter's account is deleted**: the page says "a skater" for both (D32, D730). A block
   * never hides the hazard itself, though — a safety observation stays on the map regardless (D3).
   */
  reporterName?: string;
  /**
   * The `bodyFeatures` type this pin was promoted into, when it was and the feature is still active
   * (D53 amendment). Drives one drawer line — *"this spot is also marked as a recurring feature"* —
   * so a sighting and the standing statement it produced read as one story rather than as two
   * warnings about the same ice. Only the single-hazard `get` resolves it.
   */
  promotedFeatureType?: string;
  /**
   * Where the pin is, in the lake's own words (B03 §11): its bay and the nearest named landmark
   * within `HAZARD_LANDMARK_RADIUS_M` — "In the Narrows, by Shaker Bridge" (`hazardPlace`).
   * Single-hazard path only, like `promotedFeatureType`: a body's landmarks are up to 1,500 rows, a
   * read the map's live list must not pay per subscription. Absent when nothing derivable exists.
   */
  placeLine?: string | undefined;
  /** Too far from any to be by one: how far it is from the nearest, for the reader's own units to say. */
  fromLandmark?: HazardPlace['fromLandmark'];
  /**
   * Set only when this hazard shares a cluster with at least one other pin (D80). `confirmCount` on
   * this view is then the **pooled** number and these two say so, which is what lets the drawer print
   * "3 skaters have marked this, across 2 pins" instead of a count that silently disagrees with the
   * confirmer list below it. Absent for the singleton case, which is nearly every hazard.
   *
   * `clusterMemberIds` is every member including this one, earliest sighting first — the map unions
   * their footprints, and the drawer lists every reporter behind them.
   *
   * `clusterReporterCount` is how many people drew them: one skater's two pins are one.
   */
  clusterConfirmCount?: number;
  clusterReporterCount?: number;
  clusterMemberIds?: string[];
  /** The newest sighting anywhere in the cluster: what `freshness` is counted from. */
  clusterLastConfirmedAt?: number;
  /**
   * Its newest sighting is its own reporter's, and nobody else stands behind it: so *last seen
   * today* can say whose it was wherever it's said, and never reads as somebody else's word.
   */
  seenAgainByReporter?: true;
  /**
   * Somebody else has seen it too, though nobody stands behind it now: what they say of it has changed since,
   * or was never a confirmation. Theirs is the newest sighting, or was before the reporter's own. Which answer
   * they gave after isn't in this, and no reader is told of it.
   */
  seenByAnother?: SeenByAnother;
}

/** Whose its later sightings are, off the answers themselves: only an unconfirmed hazard with any is read for. */
async function laterSightings(
  ctx: QueryCtx,
  hazard: Doc<'hazards'>,
  consensus: HazardConsensus | undefined,
): Promise<Pick<HazardView, 'seenAgainByReporter' | 'seenByAnother'>> {
  // Somebody else's pin folded into it counts as a confirmation, so past here every one is its reporter's.
  if ((consensus?.confirmCount ?? hazard.confirmCount) > 0) return {};
  const clock = consensus?.lastConfirmedAt ?? hazard.lastConfirmedAt;
  // A sighting the clock doesn't show, from before the day its report gives it, has an answer over it.
  const answered = hazard.goneCount > 0 || (hazard.healingState ?? 'none') !== 'none';
  if (clock <= hazard.firstReportedAt && !answered) return {};
  const pins = (consensus?.memberIds ?? [hazard._id]) as Id<'hazards'>[];
  let own = pins.length > 1 ? clock : undefined;
  let others: number | undefined;
  for (const pin of pins) {
    const votes = await ctx.db
      .query('hazardConfirmations')
      .withIndex('by_hazard', (q) => q.eq('hazardId', pin))
      .collect();
    for (const vote of votes) {
      const at = lastSawIt(vote);
      if (at === undefined) continue;
      if (vote.userId === hazard.createdByUserId) own = Math.max(own ?? at, at);
      else others = Math.max(others ?? at, at);
    }
  }
  if (others !== undefined && others >= clock) return { seenByAnother: 'last' };
  return {
    ...(others !== undefined ? { seenByAnother: 'before' } : {}),
    // A clock nobody's answer holds any more is nobody's.
    ...(own !== undefined && own >= clock ? { seenAgainByReporter: true } : {}),
  };
}

function toView(
  hazard: Doc<'hazards'>,
  now: number,
  consensus?: HazardConsensus,
  /**
   * Which member ids the caller is actually going to render. Merge tombstones are pooled but never
   * drawn, so publishing their ids as cluster members would ask the map to union a footprint it can't
   * see and quietly fall back to drawing this pin alone — losing the very union the merge produced.
   */
  visibleMemberIds?: ReadonlySet<string>,
  /** The mark that someone went through here (`shownPinMarks`); absent shows none, whatever is stored. */
  mark?: PinMark,
): HazardView {
  const {
    wentThroughAt: _stored,
    drawnInReport: _madeIn,
    fromSighting: _said,
    reshapedAt: _stamp,
    movedAt,
    redrawnAt,
    ...row
  } = hazard;
  const up = hazard.status === 'active';
  // The gates read the **cluster**, not the row (D80). Absent consensus ⇒ the row's own values, which
  // is also exactly what a singleton cluster returns — so there is one code path and no special case.
  const confirmCount = consensus?.confirmCount ?? hazard.confirmCount;
  const lastConfirmedAt = consensus?.lastConfirmedAt ?? hazard.lastConfirmedAt;
  return {
    ...row,
    ...(mark !== undefined ? { wentThroughAt: mark.at } : {}),
    ...(mark?.reportId !== undefined ? { wentThroughReportId: mark.reportId } : {}),
    ...(up && movedAt !== undefined ? { movedAt } : {}),
    ...(up && redrawnAt !== undefined ? { redrawnAt } : {}),
    // Weather-adjusted freshness (D56): the decay cron (§6) stores a time-independent `decayMultiplier`;
    // this query recomputes the live bucket from it + the always-current elapsed. Absent ⇒ 1 (fail-open =
    // plain base decay). Freshness itself is still never stored — only the weather *input* is.
    //
    // The **multiplier** stays the row's own while the **clock** is the cluster's. That pairing is
    // deliberate: the multiplier describes weather over this pin's own window and means nothing applied
    // to somebody else's, whereas "when did anyone last stand here" is a fact about the ridge.
    freshness: freshnessWithMultiplier(
      hazard.type,
      lastConfirmedAt,
      now,
      hazard.decayMultiplier ?? 1,
    ),
    // A suggested crossing needs **two** independent confirmations to stop reading as one skater's
    // suggestion (D64) — double every hazard's bar, which is what "more corroboration" means for the
    // one pin type that says you can go this way. Crossings never cluster, so a passage marker's
    // consensus is always its own row: the one pin type where escalating too readily would be the
    // anti-conservative direction is structurally excluded from pooling.
    provisional: isUnconfirmed(
      { confirmCount, ...(mark !== undefined ? { wentThroughAt: mark.at } : {}) },
      confirmThresholdFor(isPassageMarker(hazard.type)),
    ),
    /**
     * Past its own 72-hour window a passage marker is **expired**: it stops rendering (D64). Carried
     * on the view rather than filtered out here, so `hazards.get` can tell a permalink holder that
     * the crossing aged out instead of 404-ing a link that used to work — the same courtesy a past
     * season's report gets. `listForBody` is where the drop happens.
     */
    expired: isPassageExpired(hazard.type, lastConfirmedAt, now),
    ...clusterFields(consensus, confirmCount, visibleMemberIds),
  };
}

/** The cluster's counts and `clusterMemberIds`, or nothing when this pin stands alone. */
function clusterFields(
  consensus: HazardConsensus | undefined,
  confirmCount: number,
  visibleMemberIds?: ReadonlySet<string>,
): Pick<
  HazardView,
  'clusterConfirmCount' | 'clusterReporterCount' | 'clusterMemberIds' | 'clusterLastConfirmedAt'
> {
  if (!consensus || consensus.memberIds.length <= 1) return {};
  const drawable = visibleMemberIds
    ? consensus.memberIds.filter((id) => visibleMemberIds.has(id))
    : [...consensus.memberIds];
  // The count still reflects everyone the cluster knows about, tombstones included — a merged pin's
  // reporter is a witness whether or not their outline is drawn separately. Only the *ids* narrow.
  return {
    clusterConfirmCount: confirmCount,
    clusterReporterCount: consensus.reporterCount,
    clusterLastConfirmedAt: consensus.lastConfirmedAt,
    ...(drawable.length > 1 ? { clusterMemberIds: drawable } : {}),
  };
}

/**
 * The rows one hazard could be one with (`clusterDuplicates`): active, moderation-visible pins on the
 * same body in the same **season**. A ridge somebody marked last February is not corroboration for one
 * drawn this January (D63/D77); whether the same feature comes back across winters is recurrence's
 * question.
 *
 * Archived rows are excluded by the index, which also means an **archived hazard is not in its own
 * scope** and therefore gets no pooled consensus — correctly. A pin the community voted healed must
 * not borrow freshness from a live neighbor; that would be pooling in the unsafe direction by the
 * back door.
 */
export async function clusterScopeFor(
  ctx: QueryCtx,
  hazard: Doc<'hazards'>,
): Promise<Doc<'hazards'>[]> {
  const siblings = await ctx.db
    .query('hazards')
    .withIndex('by_water_body_status', (q) =>
      q.eq('waterBodyId', hazard.waterBodyId).eq('status', 'active'),
    )
    .collect();
  const target = seasonOf(hazard.firstReportedAt);
  // **Merge tombstones stay in scope**, deliberately. A pin folded into another still carries its
  // author and its confirmations, and those are exactly what the survivor's consensus should count —
  // read *through* the chain rather than rewritten onto it, so nobody's statement is edited (D65).
  // They are dropped from the rendered list separately, in `listForBody`.
  return siblings.filter(
    (h) => h.moderationStatus === 'visible' && isInSeason(h.firstReportedAt, target),
  );
}

/** A stored row as the clustering reads it. */
function clusterRowOf(h: Doc<'hazards'>) {
  return {
    id: h._id,
    type: h.type,
    geometryKind: h.geometryKind,
    geometry: h.geometry as HazardShape['geometry'],
    ...(h.radiusMeters !== undefined ? { radiusMeters: h.radiusMeters } : {}),
    ...(h.bufferMeters !== undefined ? { bufferMeters: h.bufferMeters } : {}),
    ...(h.clippedFootprint !== undefined
      ? { clippedFootprint: h.clippedFootprint as HazardShape['geometry'] }
      : {}),
    bbox: h.bbox,
    firstReportedAt: h.firstReportedAt,
    createdByUserId: h.createdByUserId,
    ...(h.mergedIntoHazardId !== undefined ? { mergedIntoHazardId: h.mergedIntoHazardId } : {}),
    confirmCount: h.confirmCount,
    lastConfirmedAt: h.lastConfirmedAt,
  };
}

/**
 * What each hazard's gates read, for the ones with pins folded into them (`clusterDuplicates`): the
 * folded pins' authors and answers count for the hazard that took them in. Two pins that are only close
 * are two hazards, and neither says anything of the other. Confirmations are read for those hazards
 * alone, so a lake with nothing folded costs no reads.
 */
export async function poolConsensus(
  ctx: QueryCtx,
  hazards: readonly Doc<'hazards'>[],
): Promise<Map<string, HazardConsensus>> {
  const clusters = clusterDuplicates(hazards.map(clusterRowOf));

  const pooled = new Map<string, HazardConsensus>();
  for (const cluster of clusters) {
    if (cluster.members.length <= 1) continue;
    const votes: ConsensusVote[] = [];
    for (const m of cluster.members) {
      const rows = await ctx.db
        .query('hazardConfirmations')
        .withIndex('by_hazard', (q) => q.eq('hazardId', m.id as Id<'hazards'>))
        .collect();
      for (const row of rows) {
        votes.push({
          hazardId: row.hazardId,
          userId: row.userId,
          verdict: row.verdict,
          at: row.createdAt,
        });
      }
    }
    for (const [id, consensus] of clusterConsensus(cluster.members, votes)) {
      pooled.set(id, consensus);
    }
  }
  return pooled;
}

/**
 * Active, moderation-visible hazards for one water body — the map layer's query, and the set the
 * mobile client caches for offline proximity evaluation (D54 Layer 0).
 *
 * Returns **stale hazards too**, annotated rather than filtered: the client fades them behind a "show
 * older" toggle. Dropping them here would make "nobody has confirmed this lately" indistinguishable
 * from "this is gone" at the API boundary, which is the exact confusion D3 forbids.
 *
 * Scoped per body by design (Phase 09a call 6), so this can never grow into a read-cap problem the
 * way the water-body `listInViewport` did. The region map's cross-lake read is `listInViewport`
 * below (B03 §11), bounded by season and cap instead, and rendered by this query's own rule.
 */
export const listForBody = query({
  args: {
    waterBodyId: v.id('waterBodies'),
    /** Include community-archived ("fully healed") hazards — off by default. */
    includeArchived: v.optional(v.boolean()),
    /**
     * Which season's hazards (D63) — absent ⇒ this one.
     *
     * **A hazard's season is its `firstReportedAt`** (kickoff decision 1), which is the *opposite*
     * field from the one everything else about a hazard reads. Freshness, the redaction sweep and the
     * confirm loop all use `lastConfirmedAt`, because they ask "is anyone still maintaining this?".
     * A season asks "when was this first seen?", and it has to be a clock **nobody else can move**: aged on
     * `lastConfirmedAt`, one skater confirming a March ridge in November would carry it across the
     * boundary with no operator in the loop, quietly re-answering the question the pre-first-ice
     * promotion pass exists to ask. The boundary is hard on purpose; `bodyFeatures` promotion (D53) is
     * the way across, and it is a decision somebody makes.
     */
    season: v.optional(v.number()),
    /**
     * Narrow to one named bay (A09) — the bay view's hazard list. Filtered in memory, as the read is
     * already bounded by body: every hazard with any of it in the bay, so a ridge across the mouth is in
     * the bay's list and the next bay's too (D760, `inBay`).
     */
    subAreaId: v.optional(v.id('waterBodySubAreas')),
  },
  handler: async (ctx, { waterBodyId, includeArchived, season, subAreaId }) => {
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body) return [];
    const now = Date.now();
    // Narrow to active hazards *at the index* in the common case. Archived hazards are retained
    // forever (D15), so reading them on every map subscription tick — the mistake `listInViewport`
    // made (#10/#11) — would let this query's read count grow without bound on a well-used lake.
    // `includeArchived` is a rare, explicit request and takes the wider index.
    const rows = includeArchived
      ? await ctx.db
          .query('hazards')
          .withIndex('by_water_body', (q) => q.eq('waterBodyId', body._id))
          .collect()
      : await ctx.db
          .query('hazards')
          .withIndex('by_water_body_status', (q) =>
            q.eq('waterBodyId', body._id).eq('status', 'active'),
          )
          .collect();
    // Filtered in memory rather than in the index: the two hazard indexes are keyed by body and status,
    // and `firstReportedAt` isn't in either. That costs nothing here and is worth being explicit about,
    // because it's the opposite of the report path — this query is already bounded by *body* (Phase 09a
    // call 6, deliberately never a viewport scan), so the read it would narrow is bounded already.
    const target: Season = resolveSeason(season, seasonOf(now));
    // **No supersession filter** (D53 amendment, A05c). A `bodyFeature` is a standing statement about
    // the lake; a hazard is a sighting by a person on a date. Promotion adds the first and must not
    // delete the second — filtering here rewrote February 2027 as a month in which nobody reported a
    // ridge, and under cluster promotion it would erase the whole evidence trail the pattern rests on,
    // one click after an operator agreed the pattern was real. The feature and the pin never race:
    // after the season boundary the sighting is hidden by the **season** axis (D63) and the feature
    // remains, which is the desired end state reached by machinery A05a already built.
    const inSeason = rows
      .filter((h) => h.moderationStatus === 'visible')
      .filter((h) => isInSeason(h.firstReportedAt, target));
    const inScope = inSeason.filter(await inBay(ctx, body._id, subAreaId));
    return listedFor(ctx, await renderInScope(ctx, inScope, now, inSeason));
  },
});

/** Of a lake's hazards in season, the ones that are pins of their own: see `renderInScope`. */
const drawnAmong = (
  rows: readonly Doc<'hazards'>[],
  ridge: ReturnType<typeof ridgeAmong>,
): Doc<'hazards'>[] =>
  rows.filter(
    (h) =>
      h.mergedIntoHazardId === undefined && (h.crossesHazardId === undefined || ridge(h) !== null),
  );

/**
 * One body's in-scope hazards (active, moderation-visible, one season, merge tombstones included) as
 * the map draws them: pooled, viewed, expired crossings dropped, freshest first. **The one render
 * rule** behind `listForBody` and `listInViewport`, so a pin can't read one way on the lake and
 * another on the region map.
 */
async function renderInScope(
  ctx: QueryCtx,
  inScope: readonly Doc<'hazards'>[],
  now: number,
  /**
   * The lake's whole season, when `inScope` is one bay's: a pin folded in from the next bay keeps its
   * mark, and one just past the bay's mouth still counts.
   */
  season: readonly Doc<'hazards'>[] = inScope,
): Promise<HazardView[]> {
  // Tombstones are pooled but not rendered: the survivor carries the warning, with the union of the
  // chain's footprints, so drawing the loser too would put a second outline over the same ice.
  // Nor is a crossing whose ridge isn't up beside it (D546), over the whole lake's: a ridge can cross from
  // one bay into the next.
  const ridge = ridgeAmong(season);
  const rendered = drawnAmong(inScope, ridge)
    // Named as it's drawn now, so a crossing and its ridge are still a pair once the ridge is folded in.
    .map((h) => ({ ...h, crossesHazardId: ridge(h)?._id }));
  // Pooled *before* the expiry drop and after the season filter, so a cluster is what one winter's
  // skaters actually reported on this lake — a pin from last February is not corroboration for one
  // drawn this January, and the season axis is what says so. Over the whole lake's, and only what's
  // still up (`clusterScopeFor`'s rule), or a bay's list and a hazard's own page would count
  // different people.
  const pooled = await poolConsensus(
    ctx,
    season.filter((h) => h.status === 'active'),
  );
  const visibleIds = new Set(rendered.map((h) => h._id as string));
  const marks = await shownPinMarks(ctx, season);
  // A hidden or removed photo is no skater's to learn of, its id included (B01-5e).
  const folded = foldedAmong(season);
  const foldedDrawings = (h: Doc<'hazards'>) => {
    const pins = crossedName(h.type) === null ? [] : folded(h);
    return pins.length === 0 ? {} : { foldedDrawings: pins.map(drawnShapeOf) };
  };
  const shown = new Map<string, Id<'photos'>[]>();
  const sightings = new Map<string, Awaited<ReturnType<typeof laterSightings>>>();
  for (const h of rendered) {
    shown.set(h._id, await shownPhotoIds(ctx, h.photoIds));
    sightings.set(h._id, await laterSightings(ctx, h, pooled.get(h._id)));
  }
  return (
    rendered
      .map((h) => ({
        ...toView(
          { ...h, photoIds: shown.get(h._id) ?? [] },
          now,
          pooled.get(h._id),
          visibleIds,
          marks.get(h._id),
        ),
        ...sightings.get(h._id),
        ...foldedDrawings(h),
      }))
      // **The one place a pin leaves the map on time alone** (D64). A hazard fades to a floor and
      // never disappears, because assuming a danger is still there is the recoverable mistake. A
      // suggested crossing is the opposite: "reported crossable" with nobody having looked in three
      // days walks a skater onto ice no one has checked, and the recoverable mistake is the longer
      // walk. Dropped here rather than in the client so the map, the list and the on-ice proximity
      // evaluator — which all read this one rule — cannot disagree about it.
      .filter((h) => !h.expired)
      .sort((a, b) => b.lastConfirmedAt - a.lastConfirmedAt)
  );
}

/**
 * Hazards read per region-map viewport (B03 §11). This season's active, moderation-visible pins
 * across the whole region — the read is the season, not the viewport, so this is what bounds it. A
 * pilot winter is a few hundred; past the cap the answer says `truncated` rather than reading as
 * the whole truth (D5), and the newest-first order means what drops is the longest-unreported.
 */
export const HAZARD_VIEWPORT_SCAN_CAP = 500;

/**
 * Hazards whose footprint touches a viewport (B03 §11) — the region map's hazard marks. Until this,
 * only the opened lake's hazards loaded, so a region map could look hazard-free while the ice in
 * view had pins on it: the exact reading D3 forbids.
 *
 * **Bounded by season, not by geometry.** Hazards carry no cell index; instead the read is one range
 * on `by_status_moderation_first_reported` — active, visible, first reported this season (D63's
 * axis for a hazard) — capped at `HAZARD_VIEWPORT_SCAN_CAP`, newest first, then narrowed to the
 * viewport by the stored footprint `bbox`. That is complete regardless of zoom: a pin on a pond too
 * small to draw at this zoom is still a pin in view. If a season ever outgrows the cap, the fix is a
 * cell index like `waterBodyCells`, and `truncated` says when that day comes.
 *
 * **Rendered by the lake's rule.** Each body with a pin in view is clustered over *all* its in-scope
 * pins — the cluster doesn't stop at the viewport edge — through `renderInScope`, the same path
 * `listForBody` takes: stale pins come back annotated, never dropped; only expired crossings leave.
 */
export const listInViewport = query({
  args: {
    viewport: bbox,
    /** Which season's hazards (D63) — absent ⇒ this one. See `listForBody`. */
    season: v.optional(v.number()),
  },
  handler: async (ctx, { viewport, season }) => {
    const now = Date.now();
    const target: Season = resolveSeason(season, seasonOf(now));
    const { rows, truncated } = await takeCappedResult(
      ctx.db
        .query('hazards')
        .withIndex('by_status_moderation_first_reported', (q) =>
          q
            .eq('status', 'active')
            .eq('moderationStatus', 'visible')
            .gte('firstReportedAt', seasonStartMs(target))
            .lt('firstReportedAt', seasonEndMs(target)),
        )
        .order('desc'),
      HAZARD_VIEWPORT_SCAN_CAP,
      'hazards.listInViewport',
    );
    const byBody = new Map<string, Doc<'hazards'>[]>();
    for (const h of rows) {
      const group = byBody.get(h.waterBodyId);
      if (group) group.push(h);
      else byBody.set(h.waterBodyId, [h]);
    }
    const hazards: HazardView[] = [];
    for (const group of byBody.values()) {
      const inView = (h: Doc<'hazards'>) =>
        h.mergedIntoHazardId === undefined && bboxIntersects(h.bbox, viewport);
      if (!group.some(inView)) continue;
      const views = await renderInScope(ctx, group, now);
      hazards.push(...views.filter(inView));
    }
    hazards.sort((a, b) => b.lastConfirmedAt - a.lastConfirmedAt);
    return { hazards: await listedFor(ctx, hazards), truncated };
  },
});

/**
 * Hazards read per promotion pass. Far above any real lake's lifetime count — a busy body carries
 * tens — so its job is to make the read bounded rather than to be reached.
 */
const PROMOTION_SCAN_CAP = 500;

/**
 * **The pre-first-ice safety pass** (A05a): last season's hazards on one lake, ranked by how likely
 * they are to be back, for the operator surface at `/admin/water/$id`.
 *
 * This is the cover for the seasonal reset, and the reason it is a safety task rather than
 * housekeeping. Hiding last winter's hazards means the first skater in November sees a clean map where
 * there was a ridge; what makes that honest is somebody walking this list beforehand and promoting the
 * ones that come back every year into `bodyFeatures` (D53), which no reset touches.
 *
 * Ranked by `@skating/core`'s `rankPromotionCandidates` — decay tier first, because that is the only
 * input that is about physics rather than about attention. It is **not** a prediction that a hazard
 * will recur (D3); it is a queue for a human decision, and everything it drops is a type with nowhere
 * to be promoted *to*.
 *
 * Moderator-gated, like every other operator read: this is a management view of hidden content.
 */
export const listPromotionCandidates = query({
  args: {
    waterBodyId: v.id('waterBodies'),
    /** Which season to look back at — absent ⇒ the one that just ended. */
    season: v.optional(v.number()),
  },
  handler: async (ctx, { waterBodyId, season }) => {
    await requireCapability(ctx, 'body.read');
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body) return [];
    const now = Date.now();
    const target: Season = resolveSeason(season, seasonOf(now) - 1);
    // **Bounded, unlike its first draft.** `by_water_body` has no status or time key, so a `.collect()`
    // here read every hazard the lake has ever held — on a table this phase's own design note points
    // out never ages out. Newest-created first, because last season's rows are the newest ones that
    // aren't this season's; an older row past the cap is a hazard from two winters ago, which the pass
    // isn't asking about. Logged when it bites so the cap can't be the silent kind.
    const rows = await ctx.db
      .query('hazards')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', body._id))
      .order('desc')
      .take(PROMOTION_SCAN_CAP);
    if (rows.length >= PROMOTION_SCAN_CAP) {
      console.warn(
        `listPromotionCandidates: ${body._id} has at least ${PROMOTION_SCAN_CAP} hazards — ranking the newest ${PROMOTION_SCAN_CAP} only`,
      );
    }
    return rankPromotionCandidates(
      rows
        // Archived rows count. A ridge the community voted healed in March is *exactly* the kind that
        // comes back in December — "it healed" is a fact about last winter, not about this one.
        .filter((h) => h.moderationStatus === 'visible')
        // **The one reader that keeps filtering on supersession** (D53 amendment). Everywhere else
        // `promotedToFeatureId` is now pure provenance and hides nothing — but this list is a queue of
        // *decisions*, and an already-promoted hazard is genuinely finished as a suggestion. It is
        // still visible, still confirmable, still counted; it just has nothing left to ask an operator.
        .filter((h) => h.promotedToFeatureId === undefined)
        .filter((h) => isInSeason(h.firstReportedAt, target))
        .sort((a, b) => b.lastConfirmedAt - a.lastConfirmedAt)
        .map((h) => ({
          hazardId: h._id,
          type: h.type,
          confirmCount: h.confirmCount,
          goneCount: h.goneCount,
          firstReportedAt: h.firstReportedAt,
          lastConfirmedAt: h.lastConfirmedAt,
          archived: h.status === 'archived',
          promotesTo: promotionTargetFor(h.type),
          ...(h.description !== undefined ? { description: h.description } : {}),
        })),
    );
  },
});

/**
 * A hazard is visible to ordinary users when a moderator hasn't hidden it. `null`/missing rows are
 * not visible.
 *
 * **Supersession used to be a second condition here, and its removal is the D53 amendment** (A05c). A
 * promoted hazard was unreachable by permalink and unconfirmable, which said the wrong thing twice:
 * confirming *"the ridge is here right now"* is a different statement from *"ridges form here"*, and
 * only the first is confirmable at all — so the pin is exactly the thing that should still take votes
 * once a feature exists beside it. Moderation stays the only visibility axis, which is what it always
 * should have been: one is a judgment about a *report*, the other is provenance about a *feature*.
 */
export function isUserVisibleHazard(hazard: Doc<'hazards'> | null): hazard is Doc<'hazards'> {
  return hazard !== null && hazard.moderationStatus === 'visible';
}

/** The middle of what was drawn. */
const centerOf = ({ bbox }: Pick<Doc<'hazards'>, 'bbox'>) => ({
  lat: (bbox.minLat + bbox.maxLat) / 2,
  lng: (bbox.minLng + bbox.maxLng) / 2,
});

/** Where it is, from data that already exists: the bay stamp and the live landmarks. */
const placeOfPin = (
  hazard: Doc<'hazards'>,
  landmarks: Awaited<ReturnType<typeof liveLandmarksForBody>>,
): HazardPlace =>
  hazardPlace(
    { subAreaName: hazard.subAreaName, coord: centerOf(hazard), shape: drawnShapeOf(hazard) },
    landmarks.map((row) => ({ ...row, mouths: mouthsApartOf(row) })),
  );

/**
 * What a hazard's own page calls each person behind it, for a signed-in reader: `undefined` across a block
 * either way (D32), and for an account that's gone or going, so that nothing tells one from the other
 * (D730): somebody leaving reads it of their own as well. Staff are told whoever they've blocked: they may
 * have to decide about it (D37). Nobody is read twice.
 */
async function reporterNamesFor(
  ctx: QueryCtx,
  viewer: Doc<'profiles'> | null,
): Promise<(id: Id<'profiles'>) => Promise<string | undefined>> {
  const staff = hasCapability(viewer, 'content.read');
  const blocked = staff ? new Set<string>() : await loadBlockedAuthorIds(ctx, viewer?._id ?? '');
  const names = new Map<Id<'profiles'>, string | undefined>();
  return async (id) => {
    if (!names.has(id)) {
      const person = blocked.has(id) ? null : await ctx.db.get(id);
      const told = person !== null && (staff || hasLivingName(person));
      names.set(id, told ? person.displayName : undefined);
    }
    return names.get(id);
  };
}

/**
 * A single hazard for its detail drawer. `null` when missing or moderator-hidden.
 *
 * **Resolved through the merge chain** (D80): a permalink to a pin that has since been folded into
 * another lands on the live one, not on nothing. That is the same courtesy `resolveSurvivor` gives a
 * merged water body, and it matters more here — the link in an on-ice notification is the one a skater
 * taps while standing on the ice.
 *
 * Takes a string: it reads the id in a `/hazard/$id` link, so a mistyped one is `null` and not a
 * refused call (as `waterBodies.get`).
 */
export const get = query({
  args: { hazardId: v.string() },
  handler: async (ctx, args): Promise<HazardDetailView | null> => {
    const hazardId = ctx.db.normalizeId('hazards', args.hazardId);
    if (hazardId === null) return null;
    const hazard = await resolveHazardSurvivor(ctx, hazardId);
    if (!isUserVisibleHazard(hazard)) return null;
    const now = Date.now();

    // **The drawer reads the same consensus the map does** (D80). Not an optimization — a correctness
    // requirement: a pin drawn solid on the map because its cluster is confirmed, and then labeled
    // "Unconfirmed" the moment you open it, is the app disagreeing with itself about live ice. Costs
    // one body-bounded read on a single-hazard path, which is the same read `listForBody` already
    // makes, and the pooling itself short-circuits for the singleton case.
    const scope = await clusterScopeFor(ctx, hazard);
    const pooled = await poolConsensus(ctx, scope);
    // An archived pin is not in its own scope, and still shows its mark.
    const marks = await shownPinMarks(
      ctx,
      scope.some((h) => h._id === hazard._id) ? scope : [...scope, hazard],
    );
    const view: HazardView = {
      ...toView(
        { ...hazard, photoIds: await shownPhotoIds(ctx, hazard.photoIds) },
        now,
        pooled.get(hazard._id),
        undefined,
        marks.get(hazard._id),
      ),
      ...(await laterSightings(ctx, hazard, pooled.get(hazard._id))),
    };

    if (await ridgeGone(ctx, hazard)) {
      view.expired = true;
      view.ridgeGone = true;
    }

    // The drawer's one-line reconciliation (D53 amendment): a pin the operator has already promoted
    // renders beside a permanent feature of the same shape, and without this the two read as a
    // duplicate warning rather than as one story. Resolved only on the single-hazard path — the map's
    // `listForBody` never shows it, and it must not pay a feature read per pin for a line it won't draw.
    if (hazard.promotedToFeatureId !== undefined) {
      const feature = await ctx.db.get(hazard.promotedToFeatureId);
      if (feature?.active) view.promotedFeatureType = feature.type;
    }

    const landmarks = await liveLandmarksForBody(ctx, hazard.waterBodyId);
    Object.assign(view, placeOfPin(hazard, landmarks));

    // Resolve "reported by <name>". Without it, and the id with it, the page says "by a skater": signed out,
    // across a block either way (D32), and for an account that's gone or going. One answer for all of them
    // (D730). The hazard stays fully visible; a block never pulls a safety observation off the map.
    if (await signedOut(ctx)) return unnamed(view);
    const viewer = await getCurrentProfile(ctx);
    const nameOf = await reporterNamesFor(ctx, viewer);
    const reporterName = await nameOf(hazard.createdByUserId);
    if (reporterName !== undefined) return { ...view, reporterName };
    // Somebody leaving is named nowhere, and is still told that it's theirs.
    return hazard.createdByUserId === viewer?._id ? view : unnamed(view);
  },
});

/** One of a report's hazards, as its page and its sheet list them. */
export interface ReportHazard extends HazardPlace {
  /** The pin the map draws for it: its own, or the one it was folded into. */
  id: Id<'hazards'>;
  type: Doc<'hazards'>['type'];
  /** Its middle, the kind of drawing it is and how big: what tells it from another of its kind there. */
  coord: { lat: number; lng: number };
  geometryKind: Doc<'hazards'>['geometryKind'];
  extentMeters?: number;
  /** How much shore it follows and how far out it reaches, for one drawn as a stretch of it. */
  shore?: DrawnShore;
  /** When this report's own author saw it, whatever pin draws it now, and when it was posted. */
  firstReportedAt: number;
  createdAt: number;
  /** Skaters agreed it's gone, or it's a crossing past its window: off the map either way. */
  retired: boolean;
  expired: boolean;
  /** Off the map because what it crosses is (D546). */
  ridgeGone?: true;
  /** While it's up: when its author last moved it, or drew it again, as its own page says. */
  movedAt?: number;
  redrawnAt?: number;
  /**
   * The viewer posted it, so a take-back can be asked for. Whether one is allowed is still `withdraw`'s to
   * say. Never the spot where someone went through: that goes with the report's section.
   */
  mayTakeBack: boolean;
  /**
   * This is where the report says someone went through (D542): the author's own spot, in words and as a
   * point, wherever the pin that draws it now sits.
   */
  wentThrough?: HazardPlace & { coord: { lat: number; lng: number } };
  /** What its author wrote on it, whatever pin draws it now. None of one made from an answer: nobody wrote that. */
  words?: string;
}

/** What a hazard is, where, how it was drawn and whether the map still has it: one row of any list of them. */
export type ListedHazard = Omit<ReportHazard, 'mayTakeBack' | 'wentThrough' | 'words'>;

export async function listedHazard(
  ctx: QueryCtx,
  live: Doc<'hazards'>,
  near: Awaited<ReturnType<typeof liveLandmarksForBody>>,
  now: number,
  /** Whose sighting it's dated by, when that isn't the pin the map draws for it. */
  seen: Pick<Doc<'hazards'>, 'firstReportedAt' | 'createdAt' | 'createdByUserId'> = live,
): Promise<ListedHazard> {
  const drawn = drawnShapeOf(live);
  const [extentMeters, shore] = [
    drawnExtent(drawn),
    drawnShore(drawn, live.clippedFootprint as Polygon | MultiPolygon | undefined),
  ];
  const expired = isPassageExpired(live.type, live.lastConfirmedAt, now);
  const noRidge = await ridgeGone(ctx, live);
  // Off the map says nothing of having moved, and neither does one folded into somebody else's: it was
  // theirs that was moved, and by them.
  const told =
    live.status === 'active' &&
    !expired &&
    !noRidge &&
    live.createdByUserId === seen.createdByUserId;
  return {
    id: live._id,
    type: live.type,
    ...placeOfPin(live, near),
    coord: centerOf(live),
    geometryKind: live.geometryKind,
    ...(extentMeters !== undefined ? { extentMeters } : {}),
    ...(shore !== undefined ? { shore } : {}),
    firstReportedAt: seen.firstReportedAt,
    createdAt: seen.createdAt,
    retired: live.status === 'archived',
    expired,
    ...(noRidge ? { ridgeGone: true as const } : {}),
    ...(told && live.movedAt !== undefined ? { movedAt: live.movedAt } : {}),
    ...(told && live.redrawnAt !== undefined ? { redrawnAt: live.redrawnAt } : {}),
  };
}

/** `pins` as a list for a reader: what each is now, once each, and none a moderator or its author took down. */
async function reportHazards(
  ctx: QueryCtx,
  pins: readonly Doc<'hazards'>[],
  viewerId: Id<'profiles'> | undefined,
  /** The report they're listed for, when it's up: its own sighting is the one to date a shared pin by. */
  reportId?: Id<'reports'>,
): Promise<ReportHazard[]> {
  const now = Date.now();
  const landmarks = new Map<Id<'waterBodies'>, Awaited<ReturnType<typeof liveLandmarksForBody>>>();
  const listed = new Map<Id<'hazards'>, ReportHazard>();
  // Several can be one hazard by now, someone else's older pin among them: the report's own speaks for it,
  // else the newest.
  const its = (pin: Doc<'hazards'>) => reportId !== undefined && pin.originReportId === reportId;
  const order = [...pins].sort(
    (a, b) => Number(its(b)) - Number(its(a)) || b.createdAt - a.createdAt,
  );
  for (const pin of order) {
    if (!isUserVisibleHazard(pin)) continue;
    const live =
      pin.mergedIntoHazardId === undefined ? pin : await resolveHazardSurvivor(ctx, pin._id);
    if (!isUserVisibleHazard(live)) continue;
    const marked = its(pin) && pin.wentThroughAt !== undefined;
    const already = listed.get(live._id);
    const words = wroteOnHazard(pin);
    if (already !== undefined && already.words === undefined && words !== undefined)
      already.words = words;
    if (already !== undefined && !(marked && already.wentThrough === undefined)) continue;
    let near = landmarks.get(live.waterBodyId);
    if (near === undefined) {
      near = await liveLandmarksForBody(ctx, live.waterBodyId);
      landmarks.set(live.waterBodyId, near);
    }
    const wentThrough = marked ? { ...placeOfPin(pin, near), coord: centerOf(pin) } : undefined;
    if (already !== undefined) {
      if (wentThrough !== undefined) already.wentThrough = wentThrough;
      continue;
    }
    listed.set(live._id, {
      ...(await listedHazard(ctx, live, near, now, pin)),
      ...(wentThrough !== undefined ? { wentThrough } : {}),
      ...(words !== undefined ? { words } : {}),
      mayTakeBack:
        viewerId !== undefined &&
        live.createdByUserId === viewerId &&
        live.wentThroughAt === undefined &&
        pin.wentThroughAt === undefined,
    });
  }
  return [...listed.values()].sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * The hazards a report filed, for whoever can read the report. An empty list says only that it filed none
 * (D3). Takes a string, as `reports.get` does.
 */
export const listForReport = query({
  args: { reportId: v.string() },
  handler: async (ctx, args): Promise<ReportHazard[]> => {
    if (await signedOut(ctx)) return [];
    const reportId = ctx.db.normalizeId('reports', args.reportId);
    const report = reportId === null ? null : await getViewableReport(ctx, reportId);
    return report === null ? [] : hazardsFiledBy(ctx, report);
  },
});

/** A lake's hazards read to count them. Past it a report says *300+*, never a number that's short. */
const LAKE_PINS_READ = 300;
/**
 * What one report's page may weigh in pins (`MARKS_BYTES` says why): its own first, and its lake's with what's
 * left. Far past any lake's, so the heaviest drawings cost a *+* and never the page.
 */
const AROUND_BYTES = 4 * DOC_MAX;

/**
 * The pins a lake's page lists now (`listForBody`, the same rule): this season's, up, and no crossing past
 * its window. Ids alone, for a report to count the ones it doesn't show itself. Off the lake's active ones,
 * so what has healed there takes no room from what hasn't.
 */
async function onLakeNow(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  now: number,
  budget: MarksBudget,
): Promise<{ ids: Id<'hazards'>[]; capped: boolean }> {
  const season = resolveSeason(undefined, seasonOf(now));
  const { pins, more } = await pinsWithin(
    ctx.db
      .query('hazards')
      .withIndex('by_water_body_status', (q) =>
        q
          .eq('waterBodyId', waterBodyId)
          .eq('status', 'active')
          // One seen this season was put up this season too, give or take a clock.
          .gte('_creationTime', seasonStartMs(season) - 24 * 3_600_000),
      )
      .order('desc'),
    LAKE_PINS_READ,
    budget,
  );
  const up = pins.filter(
    (h) => h.moderationStatus === 'visible' && isInSeason(h.firstReportedAt, season),
  );
  return {
    ids: drawnAmong(up, ridgeAmong(up))
      .filter((h) => !isPassageExpired(h.type, h.lastConfirmedAt, now))
      .map((h) => h._id),
    capped: more,
  };
}

/** Who else marked a hazard a report lists (D655): the people behind the pins folded into one with it. */
export interface MarkedToo {
  hazardId: Id<'hazards'>;
  /** The viewer is one of them. */
  you?: true;
  names: string[];
  /** Ones not named: an account that's gone, or somebody the viewer has a block with (D32). */
  others: number;
}

/** What a report's lake has besides the hazards it filed. */
export interface AroundReport {
  /** What its author marked there that day and didn't file with it. */
  also: ReportHazard[];
  /** The author marked thin ice there that day, in the report or apart from it: it carries the warning. */
  thinIceMarked: boolean;
  /** For the hazards the report filed, and the ones in `also`. */
  markedToo: MarkedToo[];
  /** Every pin the lake's page shows now, whoever's: a report counts the ones it doesn't list. */
  onLake: Id<'hazards'>[];
  /** There are more than `onLake` holds. */
  onLakeCapped?: true;
  /** Someone went through the ice on the lake lately, and it isn't what this report is about. */
  accident?: BodyAccident;
}

const NOTHING_AROUND: AroundReport = { also: [], thinIceMarked: false, markedToo: [], onLake: [] };

/**
 * What each person is called where a report's page names whose hazard it is, for this reader: `null` across a
 * block either way (D32), except to staff, as the hazard's own page has it (D37); and for an account that's
 * gone or going. Nobody is read twice.
 */
export async function hazardReporterNames(
  ctx: QueryCtx,
  viewer: Doc<'profiles'> | null,
): Promise<(id: Id<'profiles'>) => Promise<string | null>> {
  const blocked = hasCapability(viewer, 'content.read')
    ? new Set<string>()
    : await loadBlockedAuthorIds(ctx, viewer?._id ?? '');
  const names = new Map<Id<'profiles'>, string | null>();
  return async (id) => {
    let name = names.get(id);
    if (name === undefined) {
      const person = blocked.has(id) ? null : await ctx.db.get(id);
      name = person === null || !hasLivingName(person) ? null : person.displayName;
      names.set(id, name);
    }
    return name;
  };
}

/** The people besides the report's author whose pin is drawn as one with each of these. */
async function markedTooOf(
  ctx: QueryCtx,
  hazards: readonly Doc<'hazards'>[],
  authorId: Id<'profiles'>,
  viewer: Doc<'profiles'> | null,
  budget: MarksBudget,
): Promise<MarkedToo[]> {
  const nameOf = await hazardReporterNames(ctx, viewer);
  const out: MarkedToo[] = [];
  for (const live of hazards) {
    // Names are the one thing here a reader can do without: the hazard is listed all the same.
    if (isSpent(budget)) break;
    const pins = await foldedPins(ctx, live._id);
    for (const pin of pins) charge(budget, pin);
    const folded = pins.filter(isUserVisibleHazard);
    if (folded.length === 0) continue;
    const people = new Set([live, ...folded].map((pin) => pin.createdByUserId));
    people.delete(authorId);
    if (people.size === 0) continue;
    const row: MarkedToo = { hazardId: live._id, names: [], others: 0 };
    for (const id of people) {
      if (id === viewer?._id) row.you = true;
      else {
        const name = await nameOf(id);
        if (name === null) row.others++;
        else row.names.push(name);
      }
    }
    out.push(row);
  }
  return out;
}

/**
 * **What surrounds a report on its lake** (D655), for whoever can read it: what its author marked there that
 * day and didn't file, who else marked the same hazards, everybody's on the lake now, and a recent accident.
 * One read, so what's counted for others is never also listed as the author's.
 *
 * ⚠ **Empty says nothing (D3)**: not that the lake has none, nor that nobody went through.
 */
export const aroundReport = query({
  args: { reportId: v.string() },
  handler: async (ctx, args): Promise<AroundReport> => {
    if (await signedOut(ctx)) return NOTHING_AROUND;
    const reportId = ctx.db.normalizeId('reports', args.reportId);
    const report = reportId === null ? null : await getViewableReport(ctx, reportId);
    if (report === null) return NOTHING_AROUND;
    const now = Date.now();
    const viewer = await getCurrentProfile(ctx);
    const lake = await resolveSurvivor(ctx, report.waterBodyId);
    const cache = oneReportCache(AROUND_BYTES);
    cache.lakes.set(report.waterBodyId, lake);
    const marks = await reportMarks(ctx, report, cache);
    const also = await reportHazards(
      ctx,
      marks.also.map(({ pin }) => pin),
      viewer?._id,
    );
    const listed = new Map([...marks.filed, ...marks.also].map(({ live }) => [live._id, live]));
    const markedToo = await markedTooOf(
      ctx,
      [...listed.values()],
      report.authorId,
      viewer,
      cache.budget,
    );
    const onLake =
      lake === null
        ? { ids: [], capped: false }
        : await onLakeNow(ctx, lake._id, now, cache.budget);
    const accident = lake === null ? null : await accidentOnLake(ctx, lake, now, report);
    return {
      also,
      thinIceMarked: thinIceMarkedIn(marks),
      markedToo,
      onLake: onLake.ids,
      ...(onLake.capped ? { onLakeCapped: true as const } : {}),
      ...(accident !== null ? { accident } : {}),
    };
  },
});

/**
 * The same list for staff deciding a complaint about the report, on one hidden or removed too: its hazards
 * are their own rows and stay on the map when it goes (D687).
 */
export const listForReportAsStaff = query({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }): Promise<ReportHazard[]> => {
    await requireCapability(ctx, 'content.read');
    const report = await ctx.db.get(reportId);
    return report === null ? [] : hazardsFiledBy(ctx, report);
  },
});

/** Every hazard `report` filed or had attached, as a reader sees them now. Who may ask is the caller's. */
async function hazardsFiledBy(ctx: QueryCtx, report: Doc<'reports'>): Promise<ReportHazard[]> {
  const { pins } = await filedPins(ctx, report, oneReportCache(AROUND_BYTES).budget);
  return reportHazards(ctx, pins, (await getCurrentProfile(ctx))?._id, report._id);
}

/**
 * What the caller put on the map among `hazardIds`: the hazards of a report still being written. The ids
 * come from a draft kept in the browser, so one that isn't a hazard, or that they had no part in, is left
 * out. `takenBack` names the ones they've since removed, from the hazard's own page or another device: the
 * draft lets go of those, or it would go on saying they're on the map.
 */
export const listOwn = query({
  args: { hazardIds: v.array(v.string()) },
  handler: async (ctx, args): Promise<{ hazards: ReportHazard[]; takenBack: string[] }> => {
    const profile = await getCurrentProfile(ctx);
    if (profile === null) return { hazards: [], takenBack: [] };
    const pins: Doc<'hazards'>[] = [];
    const takenBack: string[] = [];
    for (const sent of new Set(args.hazardIds.slice(0, HAZARD_MAX_PER_REPORT))) {
      const id = ctx.db.normalizeId('hazards', sent);
      const pin = id === null ? null : await ctx.db.get(id);
      if (pin === null) continue;
      if (pin.createdByUserId === profile._id) {
        if (pin.authorDeletedAt === undefined) pins.push(pin);
        else takenBack.push(sent);
        continue;
      }
      // Posted on top of someone else's, it was folded into that one, which is the id the draft was given.
      const folded = await ctx.db
        .query('hazards')
        .withIndex('by_merged_into', (q) => q.eq('mergedIntoHazardId', pin._id))
        .take(PINS_READ);
      pins.push(...folded.filter((each) => each.createdByUserId === profile._id));
    }
    return { hazards: await reportHazards(ctx, pins, profile._id), takenBack };
  },
});

/**
 * Every pin behind a consensus outline, earliest first (A05c / D80).
 *
 * When duplicates render as one footprint, the drawer has to be able to say **who** — otherwise
 * collapsing pins would lose exactly the thing that makes a cluster more convincing than a single
 * report: that several people saw it separately. So each member keeps its own reporter, its own date
 * and its own description, and nothing about who said what is merged away.
 *
 * Returns `[]` for a hazard that isn't part of a cluster, so a caller can render nothing without a
 * second decision about whether to ask.
 */
export const listClusterMembers = query({
  args: { hazardId: v.id('hazards') },
  handler: async (ctx, { hazardId }) => {
    const hazard = await resolveHazardSurvivor(ctx, hazardId);
    if (!isUserVisibleHazard(hazard)) return [];
    const scope = await clusterScopeFor(ctx, hazard);
    const consensus = (await poolConsensus(ctx, scope)).get(hazard._id);
    if (!consensus || consensus.memberIds.length <= 1) return [];

    const byId = new Map(scope.map((h) => [h._id as string, h]));
    // A name is withheld exactly where `get` withholds it (D32, D730) — the sighting itself
    // always stays, because a block never pulls safety content off the map (D3).
    // And for a signed-out caller, every name (B07-2): the sightings stay, unnamed.
    const nameOf = (await signedOut(ctx))
      ? async () => undefined
      : await reporterNamesFor(ctx, await getCurrentProfile(ctx));

    const members = [];
    for (const id of consensus.memberIds) {
      const member = byId.get(id);
      if (!member) continue;
      const reporterName = await nameOf(member.createdByUserId);
      members.push({
        hazardId: member._id,
        type: member.type,
        // A pin folded into this one (D80). Named here precisely *because* it no longer draws its own
        // outline: a merge collapses the geometry, never the record of who saw what.
        merged: member.mergedIntoHazardId !== undefined,
        firstReportedAt: member.firstReportedAt,
        lastConfirmedAt: member.lastConfirmedAt,
        confirmCount: member.confirmCount,
        isOpen: member._id === hazard._id,
        ...(reporterName !== undefined ? { reporterName } : {}),
        // May be absent because a departed skater's free text is cleared (D62's second amendment) —
        // the sighting is kept and anonymised, so a blank here is a person leaving, not a data bug.
        ...(member.description !== undefined ? { description: member.description } : {}),
      });
    }
    return members;
  },
});

/**
 * **What an unmerge answers** (B01-7d, GR47): the pin it separated, its own audit row (the receipt's
 * Undo — the re-merge — undoes it), and the undo offer, read by the undo engine's own rule.
 */
export type HazardDecisionResult = {
  hazardId: Id<'hazards'>;
  actionId: Id<'moderationActions'>;
} & UndoOffer;

/**
 * Separate a merged pair, and remember that a human did (D80).
 *
 * Both pins return intact — nothing was ever deleted — and both record the other in `noMergeWith`, so
 * the next create on the same spot can't re-merge them by the same rule that merged them the first
 * time. Without that, Unmerge would be a button that undoes nothing. Its row records each pin's
 * `noMergeWith` before (`prev`, B01-7d), so its undo re-merges exactly; it answers that row.
 */
export const unmerge = mutation({
  args: {
    hazardId: v.id('hazards'),
    reason: v.string(),
    /**
     * The pin it is folded into, as the page that pressed *Unmerge* read it (Corpus's Hazard merges,
     * Co2): a pin unmerged since — and perhaps folded into another — is refused in words rather than
     * taken out of a merge nobody looked at. Absent: whatever it is folded into (the Body console).
     */
    survivorId: v.optional(v.id('hazards')),
  },
  handler: async (ctx, { hazardId, reason, survivorId }): Promise<HazardDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    const actionId = await unmergeImpl(ctx, actor, {
      hazardId,
      reason,
      ...(survivorId !== undefined && { survivorId }),
    });
    // A nested query in this transaction: it reads the unmerge just written.
    const offer: UndoOffer = await ctx.runQuery(internal.moderation.undoOfferForRow, {
      actorId: actor._id,
      actionId,
    });
    return { hazardId, actionId, ...offer };
  },
});

/** `unmerge`'s refusals, in the words the operator reads (a toast, D268). */
export const UNMERGE_GONE = 'That pin is gone. It was erased after its author withdrew it.';
export const UNMERGE_APART = 'These two are already apart.';

/**
 * A refusal because the page was overtaken — a colleague unmerged the pair first, or the pin was
 * erased since — not because the press was wrong: the console says it in the amber of a warning,
 * not the red of a failure (`said`'s `OVERTAKEN`).
 */
function overtaken(message: string): ConvexError<{ code: 'overtaken'; message: string }> {
  return new ConvexError({ code: 'overtaken', message });
}

/**
 * Who took a pin out of its merge, for the refusal of a second press: the newest `unmerge_hazards`
 * row on it — out of `survivorId`'s merge when one is named — and its actor's name. One index read
 * and one profile; `null` when no person's unmerge is recorded.
 */
async function unmergedBy(
  ctx: QueryCtx,
  hazardId: Id<'hazards'>,
  survivorId: Id<'hazards'> | undefined,
): Promise<string | null> {
  const row = await ctx.db
    .query('moderationActions')
    .withIndex('by_target_action', (q) =>
      q.eq('targetType', 'hazard').eq('targetId', hazardId).eq('action', 'unmerge_hazards'),
    )
    .order('desc')
    .first();
  if (row?.actorId === undefined) return null;
  const from = (row.metadata as { survivorId?: string } | undefined)?.survivorId;
  if (survivorId !== undefined && from !== survivorId) return null;
  return (await ctx.db.get(row.actorId))?.displayName ?? null;
}

/**
 * `unmerge`'s body — also what undoing a merge runs, automatic or not (D226). Answers its row.
 * `survivorId`, when given, is the merge the operator saw: a pin out of it is refused as apart.
 */
export async function unmergeImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    hazardId,
    reason,
    survivorId,
  }: { hazardId: Id<'hazards'>; reason: string; survivorId?: Id<'hazards'> },
): Promise<Id<'moderationActions'>> {
  if (reason.trim().length === 0) throw new ConvexError('A reason is required');
  // Fetched raw, not through `resolveHazardSurvivor` — the whole point is to act on the tombstone.
  const loser = await ctx.db.get(hazardId);
  if (!loser) throw overtaken(UNMERGE_GONE);
  if (
    loser.mergedIntoHazardId === undefined ||
    (survivorId !== undefined && loser.mergedIntoHazardId !== survivorId)
  ) {
    const by = await unmergedBy(ctx, hazardId, survivorId);
    throw overtaken(by === null ? UNMERGE_APART : `${UNMERGE_APART} ${by} unmerged them.`);
  }
  const actionId = await unmergeHazard(ctx, loser, { actorId: actor._id, reason });
  /* istanbul ignore next -- @preserve: `unmergeHazard` answers null only for a pin not merged, refused above */
  if (actionId === null) throw overtaken(UNMERGE_APART);
  return actionId;
}

/** Keys asked about at once: a Post's Reports, each with one spot, at most a few. */
const FILED_KEYS_READ = 20;

/**
 * The viewer's own pins already filed under these keys (D503), as `create` would answer each one's
 * replay. A send whose answer was lost is found this way, so a sheet doesn't offer to move a spot that is
 * on the map: `create` under the same key would hand back the pin where it was.
 */
export const filedUnder = query({
  args: { idempotencyKeys: v.array(v.string()) },
  handler: async (
    ctx,
    { idempotencyKeys },
  ): Promise<{ idempotencyKey: string; hazardId: Id<'hazards'> }[]> => {
    if (await signedOut(ctx)) return [];
    const profile = await getCurrentProfile(ctx);
    if (!profile) return [];
    const filed: { idempotencyKey: string; hazardId: Id<'hazards'> }[] = [];
    for (const idempotencyKey of idempotencyKeys.slice(0, FILED_KEYS_READ)) {
      const pin = await ctx.db
        .query('hazards')
        .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', idempotencyKey))
        .unique();
      if (pin?.createdByUserId !== profile._id) continue;
      const drawn = await resolveHazardSurvivor(ctx, pin._id);
      filed.push({ idempotencyKey, hazardId: drawn?._id ?? pin._id });
    }
    return filed;
  },
});

/**
 * The author's own hazards on a body that aren't yet attached to any report — the D55 auto-bundle
 * candidates, offered (pre-checked, dismissible) when they write the report for that skate.
 *
 * Window: hazards flagged inside the skate window, or within `lookbackMs` of its end when no start
 * time was given. Only the author's own, and only unattached — bundling someone else's observation
 * would misattribute it, and mis-sourced safety content is a D3 problem.
 */
export const listBundleCandidates = query({
  args: {
    waterBodyId: v.id('waterBodies'),
    skateEndTime: v.number(),
    skateStartTime: v.optional(v.number()),
    lookbackMs: v.optional(v.number()),
  },
  handler: async (ctx, { waterBodyId, skateEndTime, skateStartTime, lookbackMs }) => {
    const profile = await requireProfile(ctx);
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body) return [];
    const { from } = bundleWindow(skateEndTime, skateStartTime, lookbackMs);
    // A hazard flagged from the ice is stamped when it was *captured*, but an offline draft can flush
    // well after the skate ended — so the window is checked against `firstReportedAt`, not `createdAt`.
    const now = Date.now();
    const rows = await ctx.db
      .query('hazards')
      .withIndex('by_author_and_water_body', (q) =>
        q.eq('createdByUserId', profile._id).eq('waterBodyId', body._id),
      )
      .collect();
    const alone = new Set<string>();
    for (const h of rows) if (await ridgeGone(ctx, h)) alone.add(h._id);
    return (
      rows
        .filter((h) => h.originReportId === undefined)
        // A crossing off the map with its ridge isn't one to put in a report (D546).
        .filter((h) => !alone.has(h._id))
        .filter((h) => h.moderationStatus === 'visible')
        // No supersession filter (D53 amendment): a promoted pin is still a sighting this author made on
        // this skate, and attaching it to the report they are writing about that skate is exactly right.
        //
        // A **merge tombstone is filtered out**, though, and the two are not in tension. Supersession
        // records where a feature came from and changes nothing about the pin; a merge says this pin is
        // represented by another one, so offering it here would pre-check a hazard that isn't on the map
        // — and if the survivor is this author's own, it is already in this list, one row up.
        .filter((h) => h.mergedIntoHazardId === undefined)
        .filter((h) => h.firstReportedAt >= from && h.firstReportedAt <= skateEndTime)
        // None has a report yet, so a mark is its author's own word.
        .map((h) =>
          toView(
            h,
            now,
            undefined,
            undefined,
            h.wentThroughAt !== undefined ? { at: h.wentThroughAt } : undefined,
          ),
        )
        .sort((a, b) => a.firstReportedAt - b.firstReportedAt)
    );
  },
});

/**
 * Default auto-bundle lookback when a report gives no start time (D55) — tunable in Phase 07. The
 * value lives in core (`BUNDLE_LOOKBACK_MS`) so the phone's queue offers the same window
 * (`queuedBundleCandidates`); this is the name the tests knew it by.
 */
export const DEFAULT_BUNDLE_LOOKBACK_MS = BUNDLE_LOOKBACK_MS;

/**
 * Whether one of a Report's bundled hazards goes with it (D55): the author's own, on the Report's
 * lake, not already another report's, and on the map. The one rule for both questions a bundled
 * hazard answers — does it attach (`attachHazardsToReport`), and does it cover a sighting's pin so
 * that sighting files none of its own (the Post's sightings, and `posts.fileSightingPins` when the
 * Post failed inside the server). Two rules there would let a hazard the map does not draw — a
 * hidden one, a tombstone — stand in for a sighting's warning on one path and not the other (D3).
 */
export function isBundleableHazard(
  hazard: Doc<'hazards'> | null,
  authorId: Id<'profiles'>,
  waterBodyId: Id<'waterBodies'>,
): hazard is Doc<'hazards'> {
  if (!hazard) return false;
  if (hazard.createdByUserId !== authorId) return false;
  if (hazard.waterBodyId !== waterBodyId) return false;
  // Already bound to a report: skipped rather than stolen.
  if (hazard.originReportId !== undefined) return false;
  // A tombstone is represented by its survivor, so binding one to a report would put a pin the map
  // does not draw into `hazardIdsCreated`. `listBundleCandidates` already filters these, but a client
  // holding a list from before a merge would still send the id, and the check belongs on the
  // write anyway — the query is a suggestion, this is the record.
  if (hazard.mergedIntoHazardId !== undefined) return false;
  // A moderator-hidden pin must not be launderable back into visibility by bundling it into a
  // report (D3) — skip anything not currently user-visible. Since the D53 amendment that gate is
  // moderation and nothing else, which is precisely what this guard was always for.
  return isUserVisibleHazard(hazard);
}

/**
 * Attach the author's own unattached hazards to their report (D55). Idempotent and ownership-gated:
 * re-running with the same ids is a no-op, and a hazard already bound to another report is skipped
 * rather than stolen. What attaches is `isBundleableHazard`'s to say.
 */
export async function attachHazardsToReport(
  ctx: MutationCtx,
  hazardIds: readonly Id<'hazards'>[],
  reportId: Id<'reports'>,
  authorId: Id<'profiles'>,
  waterBodyId: Id<'waterBodies'>,
): Promise<Id<'hazards'>[]> {
  const attached: Id<'hazards'>[] = [];
  for (const hazardId of hazardIds) {
    const hazard = await ctx.db.get(hazardId);
    if (!isBundleableHazard(hazard, authorId, waterBodyId)) continue;
    await ctx.db.patch(hazardId, { originReportId: reportId });
    attached.push(hazardId);
  }
  return attached;
}

/**
 * Attach the author's own pins to a Report already posted: a spot put on the map from the sheet while
 * editing it (D503) belongs to it like one posted with it. Held to what a create holds its own to: the
 * author's own pins on this lake, visible and on no other Report, any other left as it is; the permission
 * to post hazards; and the same cap, which counts the ones the Report has. An id already on it changes
 * nothing. Answers the pins it took.
 */
export async function attachHazardsOnEdit(
  ctx: MutationCtx,
  profile: Doc<'profiles'>,
  report: Pick<
    Doc<'reports'>,
    '_id' | 'authorId' | 'waterBodyId' | 'hazardIdsCreated' | 'idempotencyKey'
  >,
  ids: readonly Id<'hazards'>[],
): Promise<Id<'hazards'>[]> {
  // Bounded before any id is read, as a create's list is (B07).
  if (ids.length > HAZARD_MAX_PER_REPORT + REPORT_MAX_CHIPS_PER_FIELD)
    throw new ConvexError('Too many hazards for one report');
  const has = new Set(report.hazardIdsCreated);
  const sent = [...new Set(ids)];
  const fresh: Id<'hazards'>[] = [];
  for (const id of sent) {
    if (!has.has(id) && (await ctx.db.get(id))?.originReportId !== report._id) fresh.push(id);
  }
  if (fresh.length > 0) {
    assertCanPostHazards(profile);
    if (has.size + fresh.length > HAZARD_MAX_PER_REPORT)
      throw new ConvexError('Too many hazards for one report');
  }
  const attached = await attachHazardsToReport(
    ctx,
    fresh,
    report._id,
    profile._id,
    report.waterBodyId,
  );
  // All of them: a pin dropped just now can have been folded into one the Report already has.
  await claimFolded(ctx, sent, report);
  return attached;
}

/**
 * Moderator hide/restore for a bad hazard pin goes through the shared `moderation.setModerationStatus`
 * (`targetType: 'hazard'`) — one takedown surface for reports, comments and hazards, so the Phase 07
 * queue has a single entry point. That mutation touches only `moderationStatus` and never the lifecycle
 * `status`, keeping a moderator hide distinct from a community all-clear (D3).
 */

/** Internal read used by the confirmation flow; keeps the visibility gate in one place. */
export async function loadVisibleHazard(
  ctx: QueryCtx,
  hazardId: Id<'hazards'>,
): Promise<Doc<'hazards'> | null> {
  // Through the merge chain, so a confirmation cast from a stale deep link — an on-ice notification
  // sent before the merge, a drawer left open — lands on the pin that is actually carrying the warning
  // rather than being refused. The vote is about the ice, and the ice hasn't moved.
  const hazard = await resolveHazardSurvivor(ctx, hazardId);
  return isUserVisibleHazard(hazard) ? hazard : null;
}

// ── Repair: a pin filed under the wrong lake ──────────────────────────────────────────────────

/**
 * How far from a hazard's footprint center a body may be and still be a candidate.
 *
 * **Bounded on purpose** (CLAUDE.md: bound every corpus-wide read). Convex has no projection, so
 * `listedBodiesNearCoord`'s box reads each candidate's whole document, `polygon` included — the
 * A06d parking pass spent 105 GB and disabled the deployment by accepting the default margin.
 * 300 m is the same parking-approach buffer coord→lake resolution uses, and a hazard is on its lake
 * (D508), so it is already generous.
 */
const REFILE_MARGIN_M = 300;

/** Every pin folded into the one that moves goes with it, far past what one outline is made of now. */
const REFILE_FOLDED_MAX = 500;
/** Read by whoever runs it: nothing has moved. */
export const REFILE_TOO_MUCH =
  'There’s too much folded into this one to draw it on the other lake. Unmerge some of it first.';

/**
 * File a hazard under the body its footprint is actually on.
 *
 * **The repair for a pin that disagrees with itself.** A hazard carries both a footprint and a
 * `waterBodyId`, and nothing has ever checked that the two agree. When they don't, the pin draws in
 * the right place — the map reads its geometry — while everything that reasons about *which lake
 * this is* reads the id: the card names the wrong lake, the lake's own hazard list omits a pin
 * drawn on it, and opening the card used to fly the camera to a body the skater never clicked.
 * (`strayHazardFit` in the web app stops the flight; it does not make the row true.)
 *
 * Internal, and `apply` defaults to false: it reports what it would do and changes nothing until
 * asked, because "move this pin to another lake" is not a thing to run speculatively over a corpus.
 *
 * Both bodies' summaries are recomputed when it moves — the one that is losing the pin as much as
 * the one gaining it, or the old lake keeps counting a hazard it no longer has — and the bay stamp
 * is re-resolved against the new lake, since every other field derived from the body would
 * otherwise still describe the old one.
 */
export const refileToFootprintBody = internalMutation({
  args: { hazardId: v.id('hazards'), apply: v.optional(v.boolean()) },
  handler: async (ctx, { hazardId, apply = false }) => {
    const hazard = await ctx.db.get(hazardId);
    if (!hazard) throw new ConvexError('Hazard not found');

    // The footprint's box center stands for the pin, as it does for the drawer's place line.
    const center = {
      lat: (hazard.bbox.minLat + hazard.bbox.maxLat) / 2,
      lng: (hazard.bbox.minLng + hazard.bbox.maxLng) / 2,
    };
    const { body: match, sure } = vouchedNearest(
      await listedBodiesNearCoord(ctx, center, REFILE_MARGIN_M),
      REFILE_MARGIN_M,
    );
    const matchId = match?._id ?? null;

    const was = hazard.waterBodyId;
    const wasName = (await ctx.db.get(was))?.name ?? null;
    // A partial read that can't vouch for its nearest body is not a license to move the pin either.
    if (!sure) return { moved: false as const, reason: 'lookup-partial', was, wasName };
    // No listed body under the pin is not a license to guess: leave the row alone and say so.
    if (matchId === null)
      return { moved: false as const, reason: 'no-body-at-footprint', was, wasName };
    if (matchId === was) return { moved: false as const, reason: 'already-correct', was, wasName };

    const now = { was, wasName, now: matchId, nowName: match?.name ?? null };
    if (!apply) return { moved: false as const, reason: 'dry-run', ...now };

    // **The shape is re-clipped against the lake it is moving to.** `clippedFootprint` and `bbox`
    // are both derived from the body's polygon at create (`insertHazard`), so a refile that moved
    // only the id would leave the pin wearing the old lake's shape. Two ways that goes wrong, and
    // the repair's own case is the first: a pin filed under a distant body never overlapped it, so
    // no clip was stored and the halo is the *whole* footprint — once it is on the real lake, that
    // circle crosses the shore it should have been trimmed at. The other way is worse: a pin that
    // was legitimately near the old lake's shore carries a polygon clipped to *that* shoreline, and
    // every reader prefers a stored clip to the live footprint.
    //
    // So move the id first, then let `refreshMergedFootprint` rebuild the shape against the lake the
    // row now names. It is the one function that already answers "what is this hazard's footprint":
    // the union of every drawing folded into this pin when it is a merge survivor, the pin's own
    // drawing when nothing is folded in, clipped to the body either way, with the bbox taken from
    // the same polygon it stores. Rebuilding from `hazard.geometry` here instead would be right for
    // a lone pin and silently wrong for a survivor — it would overwrite the union with the
    // survivor's own circle and drop every other reporter's warned ice off the map and out of the
    // proximity check, which is a hazard's warning area shrinking with nobody saying so (D3).
    //
    // **The bay stamp moves with the lake too.** `subAreaId`/`subAreaName` were resolved at create
    // against the *old* body's bays (`insertHazard`), so carrying them over would have the card say
    // "Far Pond — North Bay" with North Bay a bay of Mascoma. Re-resolved the same way the write
    // path resolves it — at the center of the bbox the re-clip just stored, because that is where
    // the create path measures it — and cleared when the new lake has no bay under the pin:
    // `undefined` in a patch removes the field, which is what "in no named bay" means.
    //
    // **Every row that moves gets all of it**, which is why this is a helper rather than three
    // patches on the survivor. The pins folded into this one are hidden from every list, so it is
    // tempting to move only their id — but `unmergeHazard` restores one as a standalone, visible
    // pin and draws it again on whatever lake it names, with the bay it was given. A folded pin left
    // half-moved would come back under the old lake's bay: the same disagreement between a pin and
    // its lake that this repair exists to end, waiting for a moderator to trigger it. Each is drawn as it
    // would be by itself, since only the one on the map wears the union, and an unmerge draws one again
    // with whatever is in it.
    const refile = async (row: Doc<'hazards'>) => {
      await ctx.db.patch(row._id, { waterBodyId: matchId });
      const moved = { ...row, waterBodyId: matchId };
      if (row._id !== hazardId) await drawAlone(ctx, moved);
      // An outline that can't be made here would stay cut to the lake it left, which may be none of its ice.
      else if (!(await refreshMergedFootprint(ctx, moved))) throw new ConvexError(REFILE_TOO_MUCH);
      const reclipped = (await ctx.db.get(row._id)) ?? row;
      const subArea = await resolveSubAreaForPoint(ctx, matchId, {
        lat: (reclipped.bbox.minLat + reclipped.bbox.maxLat) / 2,
        lng: (reclipped.bbox.minLng + reclipped.bbox.maxLng) / 2,
      });
      await ctx.db.patch(row._id, {
        subAreaId: subArea?.subAreaId,
        subAreaName: subArea?.subAreaName,
      });
    };

    const chain = await foldedPins(ctx, hazardId, REFILE_FOLDED_MAX);
    await refile(hazard);
    for (const folded of chain) await refile(folded);
    // Both ends: the lake losing the pin stops counting it, the lake gaining it starts.
    await recomputeBodySummary(ctx, was, undefined, undefined, false);
    await recomputeBodySummary(ctx, matchId, undefined, undefined, false);
    // Standing (A07b), as the create path does it: the lake now carries a hazard somebody drew on
    // it, and a dormant body yields to that evidence. Gated and idempotent, so a pin that moves
    // between two active lakes changes nothing.
    await activateOnEvidence(ctx, matchId, 'hazard');
    return { moved: true as const, reason: 'refiled', ...now };
  },
});

/**
 * **Draws again every hazard with others folded into it more than one link down**, which until this shipped
 * were left out of its outline (D80). For running once on each deployment after that; one that's drawn right
 * comes out the same, so running it again changes nothing. One folded pin a call, since drawing a group can
 * take most of the time a call has, and each schedules the next. One too big to draw as one (`mergedOutline`)
 * keeps the outline it has, and the last line says how many did.
 */
export const redrawFolded = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    drawn: v.optional(v.number()),
    tooBig: v.optional(v.number()),
  },
  handler: async (ctx, { cursor, drawn = 0, tooBig = 0 }) => {
    const page = await ctx.db
      .query('hazards')
      // The lower bound leaves out every pin that isn't folded: they sort first on an optional field.
      .withIndex('by_merged_into', (q) => q.gt('mergedIntoHazardId', undefined))
      .paginate({ cursor: cursor ?? null, numItems: 1 });
    const now = { drawn, tooBig };
    for (const pin of page.page) {
      if (!(await holdsFoldedPins(ctx, pin._id))) continue;
      const onMap = await resolveHazardSurvivor(ctx, pin._id);
      if (onMap === null) continue;
      now[(await refreshMergedFootprint(ctx, onMap)) ? 'drawn' : 'tooBig']++;
    }
    if (page.isDone)
      console.log(
        `hazards.redrawFolded: finished, ${now.drawn} drawn again, ${now.tooBig} too big to`,
      );
    else
      await ctx.scheduler.runAfter(0, internal.hazards.redrawFolded, {
        cursor: page.continueCursor,
        ...now,
      });
    return { ...now, isDone: page.isDone };
  },
});

/** A person as the folded pins name them: their profile and display name. */
type FoldedPinPerson = { userId: Id<'profiles'>; displayName: string };

/**
 * One pin folded into a lit survivor (B01-7d, GR47): the pin, its kind, who reported it and when, and
 * its merge row — automatic (`by: null`) or by whom, when (`by_target`); `merge: null` when no merge
 * row names this survivor (a merge from before every merge was audited).
 */
export type FoldedPin = {
  hazard: Id<'hazards'>;
  type: Doc<'hazards'>['type'];
  reportedAt: number;
  reportedBy: FoldedPinPerson | null;
  merge: {
    actionId: Id<'moderationActions'> | null;
    at: number;
    by: FoldedPinPerson | null;
  } | null;
};

/** At most this many folded pins are read per survivor (`capped` past it, GR47). */
export const FOLDED_PINS_CAP = 20;
/** The rows on a folded pin read to find the merge that folded it (the newest of its kind). */
const MERGE_ROW_READ = 5;

/**
 * **The pins folded into a lit hazard** (B01-7d, GR47): the Hazards tab's *Merged with 2 other
 * reports* and an *Unmerge* per pin, this winter only (the tab's rule). `by_merged_into` `eq` the
 * hazard, at most {@link FOLDED_PINS_CAP}, `capped` past it; each pin's merge row by `by_target` (the
 * newest `merge_hazards` on the pin naming this survivor). Reads the pins, their reporters and
 * mergers (each once), and five audit rows a pin: about 21 + 20 × 8 documents at the most.
 */
export const foldedInto = query({
  args: { hazardId: v.id('hazards') },
  handler: async (ctx, { hazardId }): Promise<{ pins: FoldedPin[]; capped: boolean }> => {
    await requireCapability(ctx, 'body.read');
    const rows = await ctx.db
      .query('hazards')
      .withIndex('by_merged_into', (q) => q.eq('mergedIntoHazardId', hazardId))
      .take(FOLDED_PINS_CAP + 1);
    const people = new Map<string, Promise<FoldedPinPerson | null>>();
    const personOf = (id: Id<'profiles'> | undefined): Promise<FoldedPinPerson | null> => {
      if (id === undefined) return Promise.resolve(null);
      let found = people.get(id);
      if (found === undefined) {
        found = ctx.db
          .get(id)
          .then((p) => (p === null ? null : { userId: p._id, displayName: p.displayName }));
        people.set(id, found);
      }
      return found;
    };
    const pins: FoldedPin[] = [];
    for (const pin of rows.slice(0, FOLDED_PINS_CAP)) {
      const actions = await ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) => q.eq('targetType', 'hazard').eq('targetId', pin._id))
        .order('desc')
        .take(MERGE_ROW_READ);
      const merged = actions.find(
        (a) =>
          a.action === 'merge_hazards' &&
          (a.metadata as { survivorId?: string } | undefined)?.survivorId === hazardId,
      );
      pins.push({
        hazard: pin._id,
        type: pin.type,
        reportedAt: pin.firstReportedAt,
        reportedBy: await personOf(pin.createdByUserId),
        merge:
          merged === undefined
            ? null
            : { actionId: merged._id, at: merged.createdAt, by: await personOf(merged.actorId) },
      });
    }
    return { pins, capped: rows.length > FOLDED_PINS_CAP };
  },
});
