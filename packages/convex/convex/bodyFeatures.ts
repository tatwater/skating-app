/**
 * Known seasonal body features — persistent, non-decaying water-body hazards (D53, Phase 09a).
 *
 * Some "hazards" are really permanent properties of a lake: springs and inlet/outlet current,
 * constrictions, bridges and narrows, gas holes over a delta, a reef that ices thin every year, and
 * pressure ridges that reform in the same place each season. Making skaters re-mark those every visit
 * is busywork *and* a false-negative risk — an un-re-marked spring looks "gone". So they live here
 * instead: always shown, no time decay, no confirmation loop.
 *
 * Population is moderator/seed-driven (D37, refined 2026-07-23: promote/demote is part of the
 * moderator content toolkit, not admin-only). v1 shipped the schema, the reads, and the
 * promote/demote mutations; the operator UI is the lake editor's Known-features tool.
 */

import {
  bboxIntersects,
  FLAT_AREA_REFUSAL,
  HAZARD_MAX_VERTICES,
  type HazardShape,
  hazardBbox,
  isFlatArea,
  isPubliclyVisible,
  isValidHazardShape,
  MAX_BODY_FEATURE_NOTE_LENGTH,
  storableShape,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation, query } from './_generated/server';
import { handMembersToJob, lastMemberList, membersHandedBy } from './featureMembers';
import { writeAudit, writeSnapshot } from './lib/audit';
import { requireCapability } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { syncPassTask, syncPassTasks } from './lib/corpusPass';
import {
  assertKnownFeatureVerb,
  type DemotePrev,
  latestDemoteOf,
} from './lib/corpusRules/knownFeatures';
import type { UndoOffer } from './lib/decisionResult';
import { BODY_FEATURE_TYPES } from './lib/enums';
import { HAZARD_GEOMETRY_KINDS } from './lib/hazardValidators';
import { hazardCenter } from './lib/sampling';
import { geoJson, literals } from './lib/validators';
import { resolveSubAreaForPoint } from './subAreas';

/** Active known features for a body — rendered alongside hazards with distinct styling. */
export const listForBody = query({
  args: {
    waterBodyId: v.id('waterBodies'),
    /**
     * Narrow to one named bay (A09) — the bay view's list, the same scope `hazards.listForBody`
     * takes. Filtered in memory off the row's stamp, like the hazards: the read is already bounded
     * by body, and a feature's bay is its footprint center's. A spring in the next bay over is a
     * standing fact about *that* bay, and listing it under this one would be the map's "known
     * features" card claiming a hazard that is not on the ice the skater picked.
     */
    subAreaId: v.optional(v.id('waterBodySubAreas')),
  },
  handler: async (ctx, { waterBodyId, subAreaId }) => {
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body) return [];
    const rows = await ctx.db
      .query('bodyFeatures')
      .withIndex('by_water_body_active', (q) => q.eq('waterBodyId', body._id).eq('active', true))
      .collect();
    return subAreaId === undefined ? rows : rows.filter((f) => f.subAreaId === subAreaId);
  },
});

/**
 * Create a known feature directly (the Body console's Hazards tab, the old editor, a seed). The
 * shape is checked as `updateShape` checks a redraw (D313): a valid point, line or polygon with its
 * width, at most {@link MAX_FEATURE_POSITIONS} positions, and a footprint on the lake's box.
 */
export const create = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    type: literals(BODY_FEATURE_TYPES),
    // Optional for back-compat: a plain point feature can omit it (inferred from `radiusMeters`); a
    // line/polygon feature supplies it explicitly along with `bufferMeters`.
    geometryKind: v.optional(literals(HAZARD_GEOMETRY_KINDS)),
    geometry: geoJson,
    radiusMeters: v.optional(v.number()),
    bufferMeters: v.optional(v.number()),
    note: v.optional(v.string()),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    if (args.reason.trim().length === 0) throw new ConvexError('A reason is required');
    const body = await resolveSurvivor(ctx, args.waterBodyId);
    if (!body) throw new ConvexError('Water body not found');

    // An explicit `point_radius` with no radius would otherwise fall through to the generic "Invalid
    // body-feature geometry" from the shape gate — surface the actual missing field instead.
    if (args.geometryKind === 'point_radius' && args.radiusMeters === undefined) {
      throw new ConvexError('radiusMeters is required for point_radius body features');
    }
    const geometryKind =
      args.geometryKind ?? (args.radiusMeters !== undefined ? 'point_radius' : 'polygon');
    if (args.note !== undefined && args.note.length > MAX_BODY_FEATURE_NOTE_LENGTH) {
      throw new ConvexError(
        `Keep the note under ${MAX_BODY_FEATURE_NOTE_LENGTH} characters — it shows on the lake.`,
      );
    }
    // One rule for a feature drawn and one redrawn (D313): the hazards' gate, the position cap, and
    // a footprint on the lake — `updateShape`'s own check, so a shape created here can be redrawn.
    checkedShape(
      {
        geometryKind,
        geometry: args.geometry,
        ...(args.radiusMeters !== undefined ? { radiusMeters: args.radiusMeters } : {}),
        ...(args.bufferMeters !== undefined ? { bufferMeters: args.bufferMeters } : {}),
      },
      body.bbox,
    );
    const id = await insertBodyFeature(ctx, {
      waterBodyId: body._id,
      type: args.type,
      geometryKind,
      geometry: args.geometry,
      ...(args.radiusMeters !== undefined ? { radiusMeters: args.radiusMeters } : {}),
      ...(args.bufferMeters !== undefined ? { bufferMeters: args.bufferMeters } : {}),
      ...(args.note !== undefined ? { note: args.note } : {}),
      addedByUserId: actor._id,
    });
    await audit(ctx, actor._id, 'promote_body_feature', id, args.reason, { source: 'create' });
    return id;
  },
});

/**
 * Graduate a recurring hazard into a permanent body feature (D53).
 *
 * **The source hazard is left alone.** `promotedToFeatureId` is set as a backlink and that is all it
 * does (D53 amendment, A05c): the pin goes on rendering, goes on taking confirmations, and goes on
 * resolving by permalink, because a feature is a *pattern* and a hazard is a *sighting*, and users
 * keep filing sightings of a thing the map already knows about. Its lifecycle `status` is likewise
 * untouched — setting `status: archived` here would make a moderator's promotion indistinguishable
 * from the community voting the hazard healed, laundering a moderation action into a safety verdict
 * (D3). `promotedFromHazardId` records the other direction, and `demote` clears both.
 *
 * Double-rendering is confined to the season of promotion, since the pass that promotes runs
 * pre-first-ice when last season's sightings are already season-hidden (D63) — and within that season
 * the drawer carries one line saying the spot is also marked as a recurring feature, so the two read
 * as one story.
 */
export const promote = mutation({
  args: {
    hazardId: v.id('hazards'),
    type: literals(BODY_FEATURE_TYPES),
    note: v.optional(v.string()),
    reason: v.string(),
  },
  handler: async (ctx, { hazardId, type, note, reason }) => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    const { featureId } = await promoteHazardImpl(ctx, actor, {
      hazardId,
      type,
      ...(note !== undefined ? { note } : {}),
      reason,
    });
    return featureId;
  },
});

/**
 * A feature's note held to its cap (`create`'s rule): it shows on the lake, so every write that sets
 * one — a feature drawn, a pin's or a pattern's promotion — refuses a longer one before it writes.
 */
export function assertFeatureNote(note: string | undefined): void {
  if (note !== undefined && note.length > MAX_BODY_FEATURE_NOTE_LENGTH) {
    throw new ConvexError(
      `Keep the note under ${MAX_BODY_FEATURE_NOTE_LENGTH} characters — it shows on the lake.`,
    );
  }
}

/**
 * `promote`'s body (B01-7d, GR45: extracted for Promotion candidates' *Promote*): the feature from the
 * pin's own shape, the pin's backlink, the audit row — then the pin's task in the current pass decided
 * with that row (GR35). Refuses a pin already promoted, or a note past its cap, before any write.
 */
export async function promoteHazardImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    hazardId,
    type,
    note,
    reason,
  }: { hazardId: Id<'hazards'>; type: Doc<'bodyFeatures'>['type']; note?: string; reason: string },
): Promise<{ featureId: Id<'bodyFeatures'>; actionId: Id<'moderationActions'> }> {
  if (reason.trim().length === 0) throw new ConvexError('A reason is required');
  assertFeatureNote(note);
  const hazard = await ctx.db.get(hazardId);
  if (!hazard) throw new ConvexError('Hazard not found');
  // A second promote would insert a *second* active feature while `promotedToFeatureId` only ever
  // records the last one — leaving the first feature orphaned and active with no automated cleanup,
  // rendering alongside the hazard once the newer feature is demoted. One hazard promotes once; demote
  // first to re-promote.
  if (hazard.promotedToFeatureId !== undefined) {
    throw new ConvexError('Hazard is already promoted to a body feature');
  }

  const featureId = await insertBodyFeature(ctx, {
    waterBodyId: hazard.waterBodyId,
    type,
    // Carry the hazard's own primitive across — a promoted line stays a line with its buffer, so the
    // feature's footprint matches the hazard it came from rather than collapsing to a hairline.
    geometryKind: hazard.geometryKind,
    geometry: hazard.geometry,
    ...(hazard.radiusMeters !== undefined ? { radiusMeters: hazard.radiusMeters } : {}),
    ...(hazard.bufferMeters !== undefined ? { bufferMeters: hazard.bufferMeters } : {}),
    ...(note !== undefined ? { note } : {}),
    addedByUserId: actor._id,
    promotedFromHazardId: hazardId,
  });
  // Provenance only — this hides nothing (D53 amendment). See the docstring.
  await ctx.db.patch(hazardId, { promotedToFeatureId: featureId });
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'promote_body_feature',
    targetType: 'bodyFeature',
    targetId: featureId,
    reason,
    metadata: { hazardId },
    createdAt: Date.now(),
  });
  // The pin's task in the current pass, decided with this row (B01-7d, GR35, GR36).
  await syncPassTask(ctx, 'candidate', hazardId, { actionId, actorId: actor._id });
  return { featureId, actionId };
}

/**
 * **What a known feature's decision answers** (B01-7d — Place names' shape, GR23): the feature it
 * decided — a feature has no task — the decision's own audit row (the receipt's Undo undoes it), and
 * the undo offer, read by the undo engine's own rule.
 */
export type FeatureDecisionResult = {
  bodyFeatureId: Id<'bodyFeatures'>;
  actionId: Id<'moderationActions'>;
} & UndoOffer;

/** The answer for a decision on `bodyFeatureId`, written as `actionId` by `actorId`. */
async function featureDecisionResult(
  ctx: MutationCtx,
  actorId: Id<'profiles'>,
  bodyFeatureId: Id<'bodyFeatures'>,
  actionId: Id<'moderationActions'>,
): Promise<FeatureDecisionResult> {
  // A nested query in this transaction: it reads the decision just written.
  const offer: UndoOffer = await ctx.runQuery(internal.moderation.undoOfferForRow, {
    actorId,
    actionId,
  });
  return { bodyFeatureId, actionId, ...offer };
}

/**
 * The most patterns a demote reads as promoted to one feature (`by_promoted`): a promotion writes one
 * pattern a feature, so this is room for a row a bug doubled, not a figure the corpus reaches.
 */
export const MAX_FEATURE_PATTERNS = 4;

/**
 * Reversible demotion — flips `active` off, never hard-deletes (D53). If the feature was promoted from
 * a hazard, the backlink is cleared, so the promotion round-trips with no data loss and no laundered
 * safety verdict. Since the D53 amendment the hazard never left the map to return to; what clearing
 * the backlink restores is its place among the promotion candidates, the one reader that still treats
 * a promoted pin as finished. Known features' *Demote* and the Body console's Hazards tab call it;
 * its answer carries its audit row, for the receipt's Undo (B01-7d).
 */
export const demote = mutation({
  args: { bodyFeatureId: v.id('bodyFeatures'), reason: v.string() },
  handler: async (ctx, { bodyFeatureId, reason }): Promise<FeatureDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    const actionId = await demoteImpl(ctx, actor, { bodyFeatureId, reason });
    return featureDecisionResult(ctx, actor._id, bodyFeatureId, actionId);
  },
});

/**
 * `demote`'s body — also what undoing a promotion runs (D226), so the undo clears the source hazard's
 * backlink and sends a promoted cluster back to the recurrence queue exactly as a demote does, and
 * what undoing a reactivation runs.
 *
 * **It records what it cleared** (B01-7d, GR46): its row's `prev` names the pin whose backlink it
 * cleared and each pattern whose promotion it cleared, and its snapshot the members whose backlinks
 * its job clears (`featureMembers.ts`: the list the feature's last decision walked — the promotion's,
 * handed on — or, for a feature from before the job, its patterns' members; one per pin, a lake's
 * recompute reads 2,000 at the most), so `reactivate` hands the same list back. The members are never
 * read here: a pattern of 2,000 pins took this transaction past its second. It stamps `demotedAt` and
 * `demotedByUserId`. Asks the lane's rule first (`assertKnownFeatureVerb`): a feature already off the
 * map is refused in words, never demoted twice.
 */
export async function demoteImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { bodyFeatureId, reason }: { bodyFeatureId: Id<'bodyFeatures'>; reason: string },
): Promise<Id<'moderationActions'>> {
  if (reason.trim().length === 0) throw new ConvexError('A reason is required');
  const feature = await ctx.db.get(bodyFeatureId);
  if (!feature) throw new ConvexError('Body feature not found');
  await assertKnownFeatureVerb(ctx, actor, feature, 'demoteFeature');

  await ctx.db.patch(bodyFeatureId, {
    active: false,
    demotedAt: Date.now(),
    demotedByUserId: actor._id,
  });
  let source: Id<'hazards'> | null = null;
  if (feature.promotedFromHazardId) {
    const pin = await ctx.db.get(feature.promotedFromHazardId);
    // Only clear the backlink if this feature is still the one it points at — a hazard promoted,
    // demoted, then re-promoted elsewhere must not have the stale demotion clear the new link.
    if (pin?.promotedToFeatureId === bodyFeatureId) {
      await ctx.db.patch(feature.promotedFromHazardId, { promotedToFeatureId: undefined });
      source = feature.promotedFromHazardId;
    }
  }
  // **A cluster promotion set the backlink on every member, so a demotion has to clear every one**
  // (A05c / §8.2). Clearing only `promotedFromHazardId` would leave the rest of the cluster pointing
  // at a feature nobody can see any more — a provenance line in the drawer naming a standing
  // statement about the lake that has been withdrawn, which is worse than no line at all. The members
  // are cleared by the job this hands them to (B01-7d, `featureMembers.ts`); until it runs, every
  // reader of a pin's backlink as provenance asks whether the feature is on the map.
  //
  // The patterns promoted to this feature, read by the promotion itself (`by_promoted` `eq` the
  // feature, B01-7d) rather than by every pattern on its lake, which could be a thousand.
  const clusters = await ctx.db
    .query('hazardRecurrence')
    .withIndex('by_promoted', (q) => q.eq('promotedToFeatureId', bodyFeatureId))
    .take(MAX_FEATURE_PATTERNS);
  const members = (await lastMemberList(ctx, feature)) ?? patternMembers(clusters, source);
  for (const cluster of clusters) {
    // The cluster returns to the suggestion queue — the promotion round-trips, and an operator who
    // demoted by mistake finds the pattern where they left it rather than having to wait for July.
    await ctx.db.patch(cluster._id, {
      promotedToFeatureId: undefined,
      publiclyVisible: isPubliclyVisible({
        family: cluster.family,
        seasonsObserved: cluster.seasonsObserved,
        ...(cluster.suppressedAt !== undefined ? { suppressedAt: cluster.suppressedAt } : {}),
      }),
    });
  }
  const prev: DemotePrev = {
    source,
    clusters: clusters.map((c) => c._id),
    members: members.length,
  };
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'demote_body_feature',
    targetType: 'bodyFeature',
    targetId: bodyFeatureId,
    reason,
    metadata: { priorActive: feature.active, prev },
    createdAt: Date.now(),
  });
  await handMembersToJob(ctx, bodyFeatureId, actionId, members);
  // The pass follows its subjects (B01-7d, GR35): each pattern's task back open in this season's
  // pass, and the pin's own — a demote never writes a task itself. Its members' tasks reopen with
  // their backlinks, in the job.
  await syncPassTasks(
    ctx,
    'pattern',
    clusters.map((c) => c._id),
  );
  if (source !== null) await syncPassTask(ctx, 'candidate', source);
  return actionId;
}

/**
 * A feature's patterns' members as they stand, the pin it came from left out (cleared on its own) —
 * what a demote of a feature no decision has handed a list walks, as the demote did before B01-7d.
 */
function patternMembers(
  clusters: readonly Doc<'hazardRecurrence'>[],
  source: Id<'hazards'> | null,
): Id<'hazards'>[] {
  const seen = new Set<string>(source === null ? [] : [source]);
  const members: Id<'hazards'>[] = [];
  for (const cluster of clusters) {
    for (const memberId of cluster.memberHazardIds) {
      if (seen.has(memberId)) continue;
      seen.add(memberId);
      members.push(memberId);
    }
  }
  return members;
}

/**
 * What a reactivation put back, as its row records it: the pin it came from, the patterns, and how
 * many members it handed the job that relinks those still free (B01-7d, `featureMembers.ts`).
 */
export type ReactivateRestored = { source: boolean; clusters: number; members: number };

/**
 * **A demoted known feature back on the map** (B01-7d, GR46): `active` again, `demotedAt` and
 * `demotedByUserId` cleared, and every backlink and pattern link the demote recorded put back while
 * it is still empty — the members' by the job it hands them to (`featureMembers.ts`) — a member
 * promoted to another feature since keeps its new link. Refused whole,
 * in words, by the lane's rule: a feature on the map, a demote from before what it cleared was
 * recorded, a lake gone, or the pattern or pin promoted to another feature (or the pattern suppressed)
 * since. Known features' *Reactivate* on the *Demoted* tab, and History's undo of
 * `demote_body_feature`. It gives back, so its reason is optional.
 */
export const reactivate = mutation({
  args: { bodyFeatureId: v.id('bodyFeatures'), reason: v.optional(v.string()) },
  handler: async (ctx, { bodyFeatureId, reason }): Promise<FeatureDecisionResult> => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    const actionId = await reactivateImpl(ctx, actor, {
      bodyFeatureId,
      ...(reason !== undefined ? { reason } : {}),
    });
    return featureDecisionResult(ctx, actor._id, bodyFeatureId, actionId);
  },
});

/** `reactivate`'s body — also what undoing a demote runs (`reactivate_body_feature`, D226). */
export async function reactivateImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { bodyFeatureId, reason }: { bodyFeatureId: Id<'bodyFeatures'>; reason?: string },
): Promise<Id<'moderationActions'>> {
  const feature = await ctx.db.get(bodyFeatureId);
  if (!feature) throw new ConvexError('Known feature not found');
  await assertKnownFeatureVerb(ctx, actor, feature, 'reactivateFeature');
  const demote = await latestDemoteOf(ctx, bodyFeatureId);
  // The rule refused a feature with no recorded demote: this is its record.
  const prev = demote?.prev;
  if (demote === null || prev === null || prev === undefined) {
    throw new ConvexError('Known feature not found');
  }

  const restored: ReactivateRestored = { source: false, clusters: 0, members: 0 };
  if (prev.source !== null) {
    const pin = await ctx.db.get(prev.source);
    if (pin !== null && pin.promotedToFeatureId === undefined) {
      await ctx.db.patch(prev.source, { promotedToFeatureId: bodyFeatureId });
      restored.source = true;
    }
  }
  const relinked: Id<'hazardRecurrence'>[] = [];
  for (const clusterId of prev.clusters) {
    const cluster = await ctx.db.get(clusterId);
    // A pattern a recompute dropped since has nothing to put back.
    if (cluster === null || cluster.promotedToFeatureId !== undefined) continue;
    // As the promotion left it: promoted, and off the skaters' advisories (D78).
    await ctx.db.patch(clusterId, { promotedToFeatureId: bodyFeatureId, publiclyVisible: false });
    restored.clusters += 1;
    relinked.push(clusterId);
  }
  // The members the demote handed its job, handed back to this one (B01-7d, `featureMembers.ts`),
  // which relinks each whose link is still free: a member promoted to another feature since keeps
  // its own. Never read here — a pattern of 2,000 pins took this transaction near its second.
  const members = prev.members > 0 ? await membersHandedBy(ctx, demote.row._id) : [];
  restored.members = members.length;
  await ctx.db.patch(bodyFeatureId, {
    active: true,
    demotedAt: undefined,
    demotedByUserId: undefined,
  });
  const typed = reason?.trim() ?? '';
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'reactivate_body_feature',
    targetType: 'bodyFeature',
    targetId: bodyFeatureId,
    reason: typed.length > 0 ? typed : 'Put back on the map',
    metadata: { restored, demoteActionId: demote.row._id },
    createdAt: Date.now(),
  });
  await handMembersToJob(ctx, bodyFeatureId, actionId, members);
  // The pass follows its subjects (B01-7d, GR35): a pattern promoted again decides its task with this
  // row, as its promotion did (S8's); so does the pin's own, and the job its members'. Its undo
  // reopens them.
  const opts = { actionId, actorId: actor._id };
  await syncPassTasks(ctx, 'pattern', relinked, opts);
  if (restored.source && prev.source !== null) {
    await syncPassTask(ctx, 'candidate', prev.source, opts);
  }
  return actionId;
}

// ── A feature's shape (B01-3d) ────────────────────────────────────────────────────────────────

/**
 * The most positions a known feature's geometry carries — a ridge or an inlet, not a shoreline. The
 * hazards' shape gate's own ceiling, checked first so a long geometry is refused with its count
 * before the gate's self-intersection pass runs over it.
 */
export const MAX_FEATURE_POSITIONS = HAZARD_MAX_VERTICES;

/** A feature's shape as one edit sets it: its kind, its geometry, and the width that goes with it. */
export interface FeatureShape {
  geometryKind: Doc<'bodyFeatures'>['geometryKind'];
  geometry: unknown;
  radiusMeters?: number;
  bufferMeters?: number;
}

/**
 * A feature's shape as the hazards' gate and footprint math read it — one rule for a feature created
 * and one redrawn. Built from the feature's own `geometryKind`, NOT re-inferred from whether
 * `radiusMeters` is set — a line feature (a promoted `recurring_pressure_ridge`) has a
 * `bufferMeters`, no `radiusMeters`, and must stay a line, not get mis-classified as a polygon and
 * rejected by the shape gate.
 */
function featureHazardShape(shape: FeatureShape): HazardShape {
  return shape.geometryKind === 'point_radius'
    ? {
        geometryKind: 'point_radius',
        geometry: shape.geometry as HazardShape['geometry'],
        radiusMeters: shape.radiusMeters ?? 0,
      }
    : {
        geometryKind: shape.geometryKind,
        geometry: shape.geometry as HazardShape['geometry'],
        ...(shape.bufferMeters !== undefined ? { bufferMeters: shape.bufferMeters } : {}),
      };
}

/** How many positions a GeoJSON geometry holds, every ring and line counted. */
function positionCount(coords: unknown): number {
  if (!Array.isArray(coords)) return 0;
  if (coords.length > 0 && typeof coords[0] === 'number') return 1;
  return coords.reduce((n: number, c) => n + positionCount(c), 0);
}

/**
 * The shape a feature may take, checked once at the write: the hazards' own gate (a valid point,
 * line or polygon with its width), at most {@link MAX_FEATURE_POSITIONS} positions, and a footprint
 * that meets the body's box — a feature is on its lake. Returns the shape and its footprint's box.
 */
function checkedShape(
  shape: FeatureShape,
  bodyBox: Doc<'waterBodies'>['bbox'],
): { shape: HazardShape; bbox: Doc<'bodyFeatures'>['bbox'] } {
  if (shape.geometryKind === 'point_radius' && shape.radiusMeters === undefined) {
    throw new ConvexError('radiusMeters is required for point_radius body features');
  }
  const coords = (shape.geometry as { coordinates?: unknown } | null)?.coordinates;
  if (positionCount(coords) > MAX_FEATURE_POSITIONS) {
    throw new ConvexError(`A known feature's shape is at most ${MAX_FEATURE_POSITIONS} points`);
  }
  const hazardShape = featureHazardShape(shape);
  if (!isValidHazardShape(hazardShape)) {
    // Said to someone at the drawing, who can put the third corner right.
    throw new ConvexError(
      isFlatArea(hazardShape) ? FLAT_AREA_REFUSAL : 'Invalid body-feature geometry',
    );
  }
  const bbox = hazardBbox(hazardShape);
  if (!bboxIntersects(bbox, bodyBox)) {
    throw new ConvexError('A known feature has to be on its lake');
  }
  return { shape: hazardShape, bbox };
}

/**
 * Why a redraw of this feature is refused as the rows stand, or `null` — one rule for the write and
 * for whether its undo is offered (B01-3d): a feature gone or demoted, a lake merged away (a merge
 * re-points its features to the survivor, so this is the guard for a row left behind), and — given a
 * `shape` — a shape the write would turn down, which includes one an outline redrawn or re-imported
 * since has left off the lake.
 */
export function shapeRefusal(
  feature: Doc<'bodyFeatures'> | null,
  body: Doc<'waterBodies'> | null,
  shape?: FeatureShape,
): string | null {
  if (!feature) return 'Known feature not found';
  if (!feature.active) return 'This feature was demoted — restore it before redrawing';
  if (!body || body.dedupStatus === 'merged') return 'This feature’s lake was merged into another';
  if (shape === undefined) return null;
  try {
    checkedShape(shape, body.bbox);
    return null;
  } catch (error) {
    if (error instanceof ConvexError && typeof error.data === 'string') return error.data;
    throw error;
  }
}

/**
 * Moderator: redraw a known feature (B01-3d, `corpus.preIce`, as creating one is). What it changes:
 * the feature's geometry, its box, and the bay it is stamped into — never the body's outline or its
 * geometry facts, and no library fact counts a feature's shape. A demoted feature, or one on a body
 * merged away, is refused. Audited with the replaced shape as the row's snapshot; undone as this
 * write of the previous shape.
 */
export const updateShape = mutation({
  args: {
    bodyFeatureId: v.id('bodyFeatures'),
    geometryKind: literals(HAZARD_GEOMETRY_KINDS),
    geometry: geoJson,
    radiusMeters: v.optional(v.number()),
    bufferMeters: v.optional(v.number()),
    reason: v.string(),
  },
  handler: async (ctx, { bodyFeatureId, reason, ...shape }) => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    if (reason.trim().length === 0) throw new ConvexError('A reason is required');
    return updateShapeImpl(ctx, actor, { bodyFeatureId, shape, reason: reason.trim() });
  },
});

/** `updateShape`'s body, shared with its undo. */
export async function updateShapeImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    bodyFeatureId,
    shape,
    reason,
  }: { bodyFeatureId: Id<'bodyFeatures'>; shape: FeatureShape; reason: string },
): Promise<Id<'bodyFeatures'>> {
  const feature = await ctx.db.get(bodyFeatureId);
  const body = feature ? await ctx.db.get(feature.waterBodyId) : null;
  const refused = shapeRefusal(feature, body);
  if (refused !== null || !feature || !body)
    throw new ConvexError(refused ?? 'Known feature not found');
  const { bbox } = checkedShape(shape, body.bbox);
  const subArea = await resolveSubAreaForPoint(ctx, feature.waterBodyId, hazardCenter({ bbox }));
  const prev: FeatureShape = {
    geometryKind: feature.geometryKind,
    geometry: feature.geometry,
    ...(feature.radiusMeters !== undefined ? { radiusMeters: feature.radiusMeters } : {}),
    ...(feature.bufferMeters !== undefined ? { bufferMeters: feature.bufferMeters } : {}),
  };
  await ctx.db.patch(bodyFeatureId, {
    geometryKind: shape.geometryKind,
    geometry: shape.geometry as Doc<'bodyFeatures'>['geometry'],
    radiusMeters: shape.geometryKind === 'point_radius' ? shape.radiusMeters : undefined,
    bufferMeters: shape.geometryKind === 'point_radius' ? undefined : shape.bufferMeters,
    bbox,
    subAreaId: subArea?.subAreaId,
  });
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'update_body_feature_shape',
    targetType: 'bodyFeature',
    targetId: bodyFeatureId,
    reason,
    metadata: { geometryKind: shape.geometryKind, prev: { snapshot: true } },
    createdAt: Date.now(),
  });
  await writeSnapshot(ctx, actionId, prev);
  return bodyFeatureId;
}

export async function insertBodyFeature(
  ctx: MutationCtx,
  args: Omit<
    Doc<'bodyFeatures'>,
    '_id' | '_creationTime' | 'bbox' | 'active' | 'createdAt' | 'subAreaId'
  >,
): Promise<Id<'bodyFeatures'>> {
  // Reuse the hazard footprint math so a feature's bbox is computed identically to a hazard's — a
  // promoted ridge must not shift or resize just because it changed tables.
  const { geometryKind, geometry, radiusMeters, bufferMeters, ...rest } = args;
  const sent = featureHazardShape({
    geometryKind,
    geometry,
    ...(radiusMeters !== undefined ? { radiusMeters } : {}),
    ...(bufferMeters !== undefined ? { bufferMeters } : {}),
  });

  // Same single gate hazards use. `create` takes raw GeoJSON from an admin, and a malformed ring or a
  // MultiLineString would otherwise reach `turf/buffer` and throw mid-mutation or store a junk bbox.
  // An area with no size gets here only from a pin or a pattern stored before the rule (`create`
  // refuses one drawn now), and a moderator promoting it has no drawing to correct: it becomes the
  // band or circle it draws as, as a pin sent that way does.
  const shape = storableShape(sent);
  if (shape === null) throw new ConvexError('Invalid body-feature geometry');

  const bbox = hazardBbox(shape);
  // The bay the feature sits in (A09) — the hazard rule, by the footprint's center. Re-stamped by
  // `subAreas.restampParent` on a redraw, like the hazard it may have been promoted from.
  const subArea = await resolveSubAreaForPoint(ctx, args.waterBodyId, hazardCenter({ bbox }));
  return ctx.db.insert('bodyFeatures', {
    ...rest,
    geometryKind: shape.geometryKind,
    geometry: shape.geometry as Doc<'bodyFeatures'>['geometry'],
    ...(shape.radiusMeters !== undefined ? { radiusMeters: shape.radiusMeters } : {}),
    ...(shape.bufferMeters !== undefined ? { bufferMeters: shape.bufferMeters } : {}),
    bbox,
    active: true,
    createdAt: Date.now(),
    ...(subArea !== null ? { subAreaId: subArea.subAreaId } : {}),
  });
}

async function audit(
  ctx: MutationCtx,
  actorId: Id<'profiles'>,
  action: 'promote_body_feature',
  targetId: string,
  reason: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  await writeAudit(ctx, {
    actorId,
    action,
    targetType: 'bodyFeature',
    targetId,
    reason,
    metadata,
    createdAt: Date.now(),
  });
}
