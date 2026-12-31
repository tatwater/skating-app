/**
 * The server half of auto-merge (A05c / D80, layer 4) — the tombstone, the survivor chain, and the
 * footprint rule that keeps a merge from ever shrinking warned area.
 *
 * The bar itself is pure and lives in `@skating/core`'s `hazardMerge`; this module is the persistence
 * around it, modeled on D36's water-body merge (`lib/bodies.resolveSurvivor`) because that pattern is
 * already proven on this codebase and a moderator already knows how it behaves.
 */

import {
  clipFootprintToBody,
  type HazardShape,
  hazardBbox,
  hazardFootprintOf,
  MERGE_CHAIN_MAX_HOPS,
  MERGE_GROUP_MAX,
  type MergeCandidate,
  mergedOutline,
  mergeOverlapOf,
  mergeSurvivorOf,
  seasonOf,
  shouldAutoMerge,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { writeAudit } from './audit';
import { recomputeBodySummary } from './bodySummary';
import { syncPassTasks } from './corpusPass';
import { seedSideOf } from './seedPeople';

/**
 * Follow a merged hazard to its surviving row, or `null` if the chain dead-ends.
 *
 * The twin of `resolveSurvivor` for water bodies, and hop-capped for the same reason: a cycle written
 * by a bug must degrade into "we couldn't resolve this" rather than into a query that never returns.
 * Every path that reaches a hazard by id — the permalink, the confirm mutation, a deep link from an
 * old notification — goes through here, so a link to a pin that has since been folded into another
 * lands on the live one instead of on nothing.
 */
export async function resolveHazardSurvivor(
  ctx: QueryCtx,
  hazardId: Id<'hazards'>,
): Promise<Doc<'hazards'> | null> {
  let hazard = await ctx.db.get(hazardId);
  for (
    let hops = 0;
    hazard?.mergedIntoHazardId !== undefined && hops < MERGE_CHAIN_MAX_HOPS;
    hops++
  ) {
    hazard = await ctx.db.get(hazard.mergedIntoHazardId);
  }
  // Still pointing somewhere after the cap means a cycle. Returning the tombstone would render a pin
  // that is supposed to be represented by another; `null` is the honest answer and the callers all
  // treat it as "not found".
  return hazard?.mergedIntoHazardId !== undefined ? null : hazard;
}

/**
 * Every pin folded into this one, and into those, however deep: with its own, the drawings its outline on the
 * map is made of. A report seen earlier that arrives late takes in the pin that was there, others and all, so
 * reading one link down would leave those others out. The nearest first, and no more than
 * {@link MERGE_GROUP_MAX}: with its own that's one too many to draw, so a full answer means more than fit.
 */
export async function foldedPins(
  ctx: QueryCtx,
  hazardId: Id<'hazards'>,
  most: number = MERGE_GROUP_MAX,
): Promise<Doc<'hazards'>[]> {
  const found: Doc<'hazards'>[] = [];
  const seen = new Set([hazardId]);
  const into = [hazardId];
  for (let next = into.shift(); next !== undefined; next = into.shift()) {
    const holder = next;
    const folded = await ctx.db
      .query('hazards')
      .withIndex('by_merged_into', (q) => q.eq('mergedIntoHazardId', holder))
      .take(most - found.length);
    for (const pin of folded) {
      if (seen.has(pin._id)) continue;
      seen.add(pin._id);
      found.push(pin);
      into.push(pin._id);
    }
    if (found.length >= most) break;
  }
  return found;
}

/** The shape a hazard row was authored as — what the footprint math reads. */
function shapeOf(hazard: Doc<'hazards'>): HazardShape {
  return {
    geometryKind: hazard.geometryKind,
    geometry: hazard.geometry as HazardShape['geometry'],
    ...(hazard.radiusMeters !== undefined ? { radiusMeters: hazard.radiusMeters } : {}),
    ...(hazard.bufferMeters !== undefined ? { bufferMeters: hazard.bufferMeters } : {}),
  };
}

/** A stored row as the pure bar reads it. */
function toCandidate(hazard: Doc<'hazards'>): MergeCandidate {
  return {
    id: hazard._id,
    type: hazard.type,
    geometryKind: hazard.geometryKind,
    geometry: hazard.geometry as HazardShape['geometry'],
    ...(hazard.radiusMeters !== undefined ? { radiusMeters: hazard.radiusMeters } : {}),
    ...(hazard.bufferMeters !== undefined ? { bufferMeters: hazard.bufferMeters } : {}),
    ...(hazard.clippedFootprint !== undefined
      ? { clippedFootprint: hazard.clippedFootprint as HazardShape['geometry'] }
      : {}),
    bbox: hazard.bbox,
    firstReportedAt: hazard.firstReportedAt,
    createdAt: hazard.createdAt,
    createdByUserId: hazard.createdByUserId,
    season: seasonOf(hazard.firstReportedAt),
    moderationStatus: hazard.moderationStatus,
    ...(hazard.mergedIntoHazardId !== undefined
      ? { mergedIntoHazardId: hazard.mergedIntoHazardId }
      : {}),
    ...(hazard.promotedToFeatureId !== undefined
      ? { promotedToFeatureId: hazard.promotedToFeatureId }
      : {}),
    ...(hazard.dismissedDuplicateOf !== undefined
      ? { dismissedDuplicateOf: hazard.dismissedDuplicateOf }
      : {}),
    ...(hazard.noMergeWith !== undefined ? { noMergeWith: hazard.noMergeWith } : {}),
  };
}

/** These pins drawn as one, on the lake the first of them is on. `null` when they can't be (`mergedOutline`). */
async function outlineOf(
  ctx: QueryCtx,
  pins: readonly Doc<'hazards'>[],
): Promise<Polygon | MultiPolygon | null> {
  const [first] = pins;
  const body = first && (await ctx.db.get(first.waterBodyId));
  return mergedOutline(pins.map(shapeOf), (body?.polygon ?? null) as Polygon | MultiPolygon | null);
}

/**
 * Recompute a survivor's stored footprint as the **union of its whole chain**, clipped to the lake.
 *
 * This is the rule that makes a merge safe to automate: *a merge can never shrink the warned area*.
 * The union of two footprints is never smaller than either, so folding pins together can only ever
 * warn about more ice, never less — and because render, the stored bbox and the proximity evaluator
 * all read `clippedFootprint` when it is set, the drawn halo and the measured distance stay one shape
 * without a single client change. **The whole chain, at every depth** ({@link foldedPins}).
 *
 * The survivor's own `geometry` / `radiusMeters` / `bufferMeters` are left untouched: those are what a
 * person drew, and a merge is not a correction of their drawing. That is also what lets `unmerge`
 * restore the original footprint by simply recomputing from them.
 *
 * **When one outline can't be made of them, the stored one stays.** It was made of these and more (a pin
 * has just been taken out), so it warns about at least as much. Answers `false` then.
 *
 * **Exported because a refile needs it too** (`hazards.refileToFootprintBody`). Moving a pin to
 * another lake has to re-clip its footprint against that lake, and "the footprint" on a survivor is
 * this union — rebuilding from the survivor's own drawing would drop every other reporter's warned
 * ice. Calling this after the move keeps one answer to what a hazard's footprint is.
 */
export async function refreshMergedFootprint(
  ctx: MutationCtx,
  survivor: Doc<'hazards'>,
): Promise<boolean> {
  const chain = await foldedPins(ctx, survivor._id);

  const own = shapeOf(survivor);
  if (chain.length === 0) {
    // Nothing folded in any more (an unmerge emptied the chain): back to the pin's own footprint,
    // which is what `insertHazard` would have stored — a clip only when it actually removes area.
    const body = await ctx.db.get(survivor.waterBodyId);
    const footprint = drawnFootprintOf(survivor);
    const clipped =
      body && footprint
        ? clipFootprintToBody(footprint, body.polygon as Polygon | MultiPolygon)
        : null;
    await ctx.db.patch(survivor._id, {
      clippedFootprint: clipped ?? undefined,
      bbox: hazardBbox(own, clipped),
    });
    return true;
  }

  const outline = await outlineOf(ctx, [survivor, ...chain]);
  if (outline !== null) await storeOutline(ctx, survivor, outline);
  return outline !== null;
}

const storeOutline = (
  ctx: MutationCtx,
  survivor: Doc<'hazards'>,
  outline: Polygon | MultiPolygon,
): Promise<void> =>
  ctx.db.patch(survivor._id, {
    clippedFootprint: outline,
    bbox: hazardBbox(shapeOf(survivor), outline),
  });

/**
 * The footprint of what this person actually **drew** — the stored `clippedFootprint` deliberately
 * ignored.
 *
 * That exclusion is the whole correctness of a re-merge. Everywhere else `clippedFootprint` is the
 * footprint, and reading it here is the obvious thing to write — but on a survivor it already *is* the
 * union, so feeding it back in unions the answer with itself and the result can only ever grow. Two
 * consequences, both wrong and both invisible in a fixture that sits mid-lake:
 *
 * - unmerging one of three pins would leave the removed pin's area in the survivor, so the moderator's
 *   Unmerge does nothing to the outline it was pressed to undo;
 * - unmerging the last pin near a shore would re-clip the *union* rather than the pin's own shape, so
 *   the widened footprint is simply stored again.
 *
 * Reading `geometry` + `radiusMeters`/`bufferMeters` instead means every recomputation starts from what
 * was drawn, which is the only thing a merge never edits — and is what makes `unmerge` reversible in
 * the geometry as well as in the row.
 */
export function drawnFootprintOf(hazard: Doc<'hazards'>): Polygon | MultiPolygon | null {
  const { clippedFootprint: _stored, ...drawn } = toCandidate(hazard);
  return hazardFootprintOf(drawn);
}

/**
 * Fold `loser` into `survivor`. Never called without `shouldAutoMerge` (or a moderator) saying yes.
 *
 * Writes the tombstone and the survivor's union footprint. **Answers `false`, with nothing written, when the
 * two groups can't be drawn as one** (`mergedOutline`): they stay two hazards, each with its own outline, so
 * what can't be drawn is never folded away. Confirmations are untouched
 * by design — the pooling read path counts the chain, so the survivor's consensus already includes
 * everyone who spoke about the loser, and every one of those statements stays attached to the pin the
 * person was actually looking at.
 */
export async function mergeHazards(
  ctx: MutationCtx,
  survivor: Doc<'hazards'>,
  loser: Doc<'hazards'>,
  {
    actorId,
    reason,
    overlap,
    triggerId,
  }: {
    actorId?: Id<'profiles'>;
    reason: string;
    /** The footprints' overlap the bar judged (0–1), when the machine merged. */
    overlap?: number | null;
    /**
     * The pin whose drawing set the merge off (the one just created), when the machine merged — the
     * earlier sighting survives, so it may be either pin (an offline report can arrive older).
     */
    triggerId?: Id<'hazards'>;
  },
): Promise<boolean> {
  const outline = await outlineOf(ctx, [
    survivor,
    ...(await foldedPins(ctx, survivor._id)),
    loser,
    ...(await foldedPins(ctx, loser._id)),
  ]);
  if (outline === null) return false;
  // Merged away: when it left the lake as its own pin, stamped once (B01-3b).
  await ctx.db.patch(loser._id, {
    mergedIntoHazardId: survivor._id,
    ...(loser.leftLakeAt === undefined ? { leftLakeAt: Date.now() } : {}),
  });
  // **The map card counts un-merged hazards only (A06c §5), so writing this field changes it.**
  // Recomputed *here*, beside the write, rather than in each caller — every previous round of this
  // review found a caller that forgot, and `mergedIntoHazardId` now has exactly two writers. Callers
  // may recompute again afterwards; the recompute short-circuits when nothing changed.
  await recomputeBodySummary(ctx, loser.waterBodyId, undefined, undefined, false);
  await storeOutline(ctx, survivor, outline);
  // Every merge is audited, including the automatic ones — that is the whole reason auto-merge is
  // acceptable to ship. `actorId` is absent when the machine did it, because naming the creating
  // skater would record a member as having taken a moderation action they never took.
  await writeAudit(ctx, {
    ...(actorId !== undefined ? { actorId } : {}),
    action: 'merge_hazards',
    targetType: 'hazard',
    targetId: loser._id,
    reason,
    // The lake both were on and the overlap the bar judged (Corpus's Hazard merges, Co2): what the
    // season's list says of a merge even once a pin is erased. Rows from before carry neither.
    metadata: {
      survivorId: survivor._id,
      automatic: actorId === undefined,
      waterBodyId: loser.waterBodyId,
      ...(typeof overlap === 'number' ? { overlap } : {}),
      ...(triggerId !== undefined ? { triggerId } : {}),
    },
    createdAt: Date.now(),
  });
  // A folded pin's Promotion candidates task leaves at once (B01-7d, GR36: eager where the write is
  // in hand), so its unmerge — which the drift repair's open-task lap would never revisit — can bring
  // it back. Automatic merges included: one pass read and a key lookup a pin.
  await syncPassTasks(ctx, 'candidate', [loser._id, survivor._id]);
  return true;
}

/**
 * **What an unmerge changed besides the tombstone** (B01-7d, GR47), its row's `prev`: each pin's
 * `noMergeWith` before the unmerge added the other (the survivor's `null` when it was gone), and the
 * lake both were on — so the re-merge (`remergeHazards`, the unmerge's undo) takes back exactly the
 * entries the unmerge added, and refuses a pair that has moved lakes since.
 */
export type UnmergePrev = {
  loserNoMergeWith: Id<'hazards'>[];
  survivorNoMergeWith: Id<'hazards'>[] | null;
  waterBodyId: Id<'waterBodies'>;
};

/**
 * Separate a merged pair, and remember that a human did — so nothing re-merges them. The pin comes back with
 * whatever was folded into it, drawn from those; and the one left on the map, however many links up it is, is
 * drawn again without them. Its row records what it changed (`prev`, B01-7d); answers the row, or `null` for a pin that wasn't merged.
 */
export async function unmergeHazard(
  ctx: MutationCtx,
  loser: Doc<'hazards'>,
  { actorId, reason }: { actorId: Id<'profiles'>; reason: string },
): Promise<Id<'moderationActions'> | null> {
  const survivorId = loser.mergedIntoHazardId;
  if (survivorId === undefined) return null;
  const survivor = await ctx.db.get(survivorId);
  const prev: UnmergePrev = {
    loserNoMergeWith: [...(loser.noMergeWith ?? [])],
    survivorNoMergeWith: survivor === null ? null : [...(survivor.noMergeWith ?? [])],
    waterBodyId: loser.waterBodyId,
  };
  await ctx.db.patch(loser._id, {
    mergedIntoHazardId: undefined,
    noMergeWith: [...(loser.noMergeWith ?? []), survivorId],
    // Back on the lake as its own pin: the merge's stamp is not when it left (D3). Kept only on a pin
    // archived before the merge — votes land on the survivor while merged, so an archived pin's stamp
    // is its archiving vote's. Cleared, the vote that archives it later stamps its real end.
    ...(loser.status !== 'archived' ? { leftLakeAt: undefined } : {}),
  });
  // The other writer, and the direction that is easy to miss: un-merging puts a hazard *back* into
  // the card's count. `hazards.unmerge` is a moderator action with no report or hazard *creation* to
  // ride on, so nothing else would have refreshed it.
  await recomputeBodySummary(ctx, loser.waterBodyId, undefined, undefined, false);
  if (survivor) {
    await ctx.db.patch(survivor._id, {
      noMergeWith: [...(survivor.noMergeWith ?? []), loser._id],
    });
  }
  // The two on the map now: this one, and the one the pin it was in goes by, however many links up. Any
  // between them are drawn again when they come out themselves, which is the next time theirs is seen.
  const onMap = (await resolveHazardSurvivor(ctx, survivorId))?._id ?? survivorId;
  for (const id of [loser._id, onMap]) {
    const fresh = await ctx.db.get(id);
    if (fresh) await refreshMergedFootprint(ctx, fresh);
  }
  const actionId = await writeAudit(ctx, {
    actorId,
    action: 'unmerge_hazards',
    targetType: 'hazard',
    targetId: loser._id,
    reason,
    metadata: { survivorId, prev },
    createdAt: Date.now(),
  });
  // The pin waits again as its own: its Promotion candidates task comes back (B01-7d, GR36).
  await syncPassTasks(ctx, 'candidate', [loser._id, survivorId]);
  return actionId;
}

/** An unmerge row's `prev`, or `null` for a row from before B01-7d (it recorded the survivor alone). */
export function unmergePrevOf(row: Pick<Doc<'moderationActions'>, 'metadata'>): UnmergePrev | null {
  const prev = (row.metadata as { prev?: Partial<UnmergePrev> } | undefined)?.prev;
  if (prev === undefined || !Array.isArray(prev.loserNoMergeWith) || !prev.waterBodyId) {
    return null;
  }
  return {
    loserNoMergeWith: prev.loserNoMergeWith,
    survivorNoMergeWith: prev.survivorNoMergeWith ?? null,
    waterBodyId: prev.waterBodyId,
  };
}

/** The re-merge's refusals (B01-7d, GR47; words invented, for the copy pass). */
export const REMERGE_GONE = 'One of these reports is no longer on record.';
export const REMERGE_MERGED_ELSEWHERE = 'That report has been merged into another since.';
export const REMERGE_SURVIVOR_MERGED =
  'The report it was merged into has been merged into another since.';
export const REMERGE_HIDDEN = 'One of these reports has been hidden since.';
export const REMERGE_MOVED = 'One of these reports has moved to another lake since.';
export const REMERGE_HOLDS_OTHERS = 'Other reports are folded into that one; unmerge them first.';
export const REMERGE_TOO_MUCH = 'There’s too much here to draw as one hazard, so these stay two.';

/**
 * **Why the pair an unmerge separated can't be merged again now**, or `null` (GR47), from the rows as
 * they stand: either pin gone, the loser merged elsewhere, the survivor merged into another, either
 * hidden, either on another lake than the unmerge left them, or the loser holding pins of its own (what
 * was undone was one pin's merge, and this would be a group's). Pure: one rule for the undo's offer (read through its budget) and
 * its run ({@link remergeRefusal}).
 */
export function remergeRefusalOf(
  loser: Doc<'hazards'> | null,
  survivor: Doc<'hazards'> | null,
  prev: UnmergePrev,
  loserHoldsOthers: boolean,
): string | null {
  if (loser === null || survivor === null) return REMERGE_GONE;
  if (loser.mergedIntoHazardId !== undefined) return REMERGE_MERGED_ELSEWHERE;
  if (survivor.mergedIntoHazardId !== undefined) return REMERGE_SURVIVOR_MERGED;
  if (loser.moderationStatus !== 'visible' || survivor.moderationStatus !== 'visible') {
    return REMERGE_HIDDEN;
  }
  if (loser.waterBodyId !== prev.waterBodyId || survivor.waterBodyId !== prev.waterBodyId) {
    return REMERGE_MOVED;
  }
  return loserHoldsOthers ? REMERGE_HOLDS_OTHERS : null;
}

/** Whether any pin is folded into `hazardId` (one index read). */
export async function holdsFoldedPins(ctx: QueryCtx, hazardId: Id<'hazards'>): Promise<boolean> {
  const folded = await ctx.db
    .query('hazards')
    .withIndex('by_merged_into', (q) => q.eq('mergedIntoHazardId', hazardId))
    .first();
  return folded !== null;
}

/** {@link remergeRefusalOf}, reading whether the loser holds pins of its own. */
export async function remergeRefusal(
  ctx: QueryCtx,
  loser: Doc<'hazards'> | null,
  survivor: Doc<'hazards'> | null,
  prev: UnmergePrev,
): Promise<string | null> {
  const holds = loser === null ? false : await holdsFoldedPins(ctx, loser._id);
  return remergeRefusalOf(loser, survivor, prev, holds);
}

/** `ids` with the last `id` taken out (one entry: an earlier unmerge's own stays). */
function withoutOne(ids: readonly Id<'hazards'>[], id: Id<'hazards'>): Id<'hazards'>[] {
  const at = ids.lastIndexOf(id);
  return at < 0 ? [...ids] : [...ids.slice(0, at), ...ids.slice(at + 1)];
}

/**
 * **An unmerge undone: the pair merged again** (B01-7d, GR47) — `unmerge_hazards`' inverse. The
 * `noMergeWith` entry the unmerge added to each pin is taken back first (one entry each: an earlier
 * unmerge's own stays), then the pin is folded in through {@link mergeHazards} with the operator as
 * the actor, so the tombstone, the survivor's union footprint, the card's count and the
 * `merge_hazards` row are the merge's own. Refused in the rule's words ({@link remergeRefusal}).
 */
export async function remergeHazards(
  ctx: MutationCtx,
  row: Doc<'moderationActions'>,
  { actorId, reason }: { actorId: Id<'profiles'>; reason: string },
): Promise<void> {
  const prev = unmergePrevOf(row);
  const survivorId = (row.metadata as { survivorId?: Id<'hazards'> } | undefined)?.survivorId;
  if (prev === null || survivorId === undefined) throw new ConvexError(REMERGE_GONE);
  const loser = await ctx.db.get(row.targetId as Id<'hazards'>);
  const survivor = await ctx.db.get(survivorId);
  const refused = await remergeRefusal(ctx, loser, survivor, prev);
  if (refused !== null || loser === null || survivor === null) {
    throw new ConvexError(refused ?? REMERGE_GONE);
  }
  await ctx.db.patch(loser._id, { noMergeWith: withoutOne(loser.noMergeWith ?? [], survivorId) });
  await ctx.db.patch(survivor._id, {
    noMergeWith: withoutOne(survivor.noMergeWith ?? [], loser._id),
  });
  const freshLoser = await ctx.db.get(loser._id);
  const freshSurvivor = await ctx.db.get(survivor._id);
  if (freshLoser === null || freshSurvivor === null) throw new ConvexError(REMERGE_GONE);
  // Asked here and not in the offer: it takes drawing them, and thrown it takes the entries back too.
  if (!(await mergeHazards(ctx, freshSurvivor, freshLoser, { actorId, reason }))) {
    throw new ConvexError(REMERGE_TOO_MUCH);
  }
}

/**
 * Try to fold a freshly-created hazard into an existing one (D80, layer 4).
 *
 * **Runs at create**, in the same mutation, which is the moment the duplicate actually appears and the
 * same moment the draw-time nudge fired. Any later — a sweep, a cron — and there is a window in which
 * the map shows two pins for one ridge, which is the state this exists to remove. The read is bounded
 * by body and season, exactly like the pooling scope it shares.
 *
 * Returns the surviving hazard's id, which is the new row's own id when nothing merged.
 */
export async function tryAutoMerge(
  ctx: MutationCtx,
  hazardId: Id<'hazards'>,
): Promise<{ survivorId: Id<'hazards'>; mergedLoserId?: Id<'hazards'> }> {
  const fresh = await ctx.db.get(hazardId);
  if (!fresh) return { survivorId: hazardId };

  const season = seasonOf(fresh.firstReportedAt);
  const siblings = await ctx.db
    .query('hazards')
    .withIndex('by_water_body_status', (q) =>
      q.eq('waterBodyId', fresh.waterBodyId).eq('status', 'active'),
    )
    .collect();

  const candidate = toCandidate(fresh);
  // A fake person's pin from the dev seed and a real one never fold into each other (D287).
  const side = seedSideOf(ctx);
  const seedPin = (h: Doc<'hazards'>) => side.isSeed(h.createdByUserId);
  const freshSeed = await seedPin(fresh);
  for (const other of siblings) {
    if (other._id === fresh._id) continue;
    if (seasonOf(other.firstReportedAt) !== season) continue;
    if (shouldAutoMerge(candidate, toCandidate(other)).merge !== true) continue;
    if ((await seedPin(other)) !== freshSeed) continue;

    // The earliest sighting survives — the honest first-seen date, and the one recurrence keys on.
    const survivorIsOther = mergeSurvivorOf(candidate, toCandidate(other)).id === other._id;
    const survivor = survivorIsOther ? other : fresh;
    const loser = survivorIsOther ? fresh : other;
    const folded = await mergeHazards(ctx, survivor, loser, {
      reason: 'Footprints overlap above the automatic-merge bar (D80).',
      overlap: mergeOverlapOf(candidate, toCandidate(other)),
      triggerId: hazardId,
    });
    // Too much to draw as one: it's a hazard of its own, and trying the next would only take as long.
    if (!folded) break;
    return { survivorId: survivor._id, mergedLoserId: loser._id };
  }
  return { survivorId: hazardId };
}
