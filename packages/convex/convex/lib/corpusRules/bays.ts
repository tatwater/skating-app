/**
 * **The Orphan bays lane's rule** (B01-7b, D321, D322, D323): rule 4 of `lib/corpusRules` for an
 * orphan bay, and the whole rule for one named parent — the one function `bayParents` answers each
 * candidate by and every fold asks before its first audit row (D270).
 *
 * **Two depths, one set of words.** A row's `can` must stay a few small reads (a list page reads a
 * hundred rows, and a parent can be a 1 MiB lake), so the rung answers *Make a bay of …* and
 * *Demote to landmark* for the **suggested** parent — the best stored holder — from the stored
 * holders and that parent's library row: measured, holding any of it, on the map, not a bay itself,
 * larger than the bay, the clip clearing the floor. The write, and `bayParents` for each candidate,
 * ask {@link foldParentRefusal} with both bodies whole: those checks first in the same words, then the
 * merge's own refusals (`mergePairRefusal`, the weight) and the child's own rules (a sub-area's name,
 * caps, a bay already answering to the name and the clip; a landmark's duplicate, bay-name and cap
 * rules). What only the whole rule can see reaches the moderator as the write's toast (D268), as a
 * name pick's argument does in the 7a lanes.
 *
 * *Not a bay* is always drawn (its argument, the class, is checked by the write).
 *
 * **Where the fold is offered, and why the row's answer is the narrower one** (D323). One rule decides
 * the fold — {@link existingBayOf}: a live bay of the lake answering to one of the orphan's names
 * (`namesMeet`), else one overlapping it by {@link EXISTING_BAY_OVERLAP} of the smaller — and the
 * write (`foldIntoRefusal`, behind `bayVerbFrameRefusal`, never this rung) and `bayParents` (each
 * candidate's `existingBay`) both ask it. The rung answers `can` for every row of a list page, where
 * the overlap half would read the suggested lake's bays' outlines once a row (a large lake carries a
 * dozen); so the rung asks only the name half, by the same `namesMeet`, over the lake's short list of
 * bay names. Its `can.foldIntoBay` is therefore a row's hint — present where the names meet, absent
 * otherwise — and is never the whole answer: the web draws the fold from `bayParents` alone (a
 * candidate's `existingBay` with `foldIntoBay: null`), so an overlap-only fold is drawn and taken
 * though the row's `can` doesn't hold it, and the write refuses nothing `bayParents` allowed.
 */

import {
  answersOrphanBay,
  BAY_FLOOR_SHARE,
  type BayCandidateMeasure,
  bayOverlapOfSmaller,
  clearsBayFloor,
  clipSubAreaToParent,
  currentBayHolders,
  EXISTING_BAY_OVERLAP,
  fetchOrigin,
  holderTouches,
  pointInPolygon,
  SCOPE_ALL,
  sharePercent,
  snapToEdge,
  standingOf,
  type WaterBodyClass,
  waterBodyClassLabel,
} from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { type CreateLandmarkArgs, landmarkCreateRefusal } from '../../landmarks';
import { type CreateSubAreaArgs, subAreaCreateRefusal } from '../../subAreas';
import { MERGE_GONE_REFUSAL, mergePairRefusal } from '../../waterBodies';
import { bayAreaSqM, outlineOf } from '../bayHolders';
import { bodyNamesRow } from '../bodyNames';
import type { CorpusLaneRungOf, CorpusVerb } from '../corpusRules';
import { isListed } from '../listing';
import { MERGE_TOO_BIG, mergeLoadOf } from '../mergeLoad';
import { bayNames, namesMeet } from '../requestDecisions';

// ── The words ─────────────────────────────────────────────────────────────────────────────────────

/** A fold asked of a bay the job hasn't measured yet. */
export const BAY_NOT_MEASURED = 'This bay hasn’t been measured against the water around it yet.';
/** A fold asked of a bay nothing we carry holds any of. */
export const NOTHING_HOLDS_IT = 'Nothing we carry holds any of this bay.';
/** A parent that is the bay itself. */
export const PARENT_IS_ITSELF = 'That’s the bay itself.';
/** A parent merged into another body. */
export const PARENT_MERGED = 'That water body was merged into another; pick the one it went into.';
/** A parent off the map: removed, rejected or merged (as a sub-area's own write says it). */
export const PARENT_NOT_ON_MAP = 'That water body is not on the map';
/** A parent the catalogs class as a bay. */
export const PARENT_IS_A_BAY = 'That’s a bay itself, so it can’t hold another; pick its lake.';
/** A parent smaller than the bay (the board's words). */
export const PARENT_SMALLER = 'It’s smaller than the bay, so it can’t hold it.';
/** A bay folded into, gone or delisted. */
export const EXISTING_BAY_GONE = 'That bay isn’t on the lake any more.';
/** A bay folded into that is neither over the orphan nor of its name. */
export const NOT_ITS_BAY = 'That bay doesn’t overlap this one or share its name.';
/** *Not a bay* asked of a body classed as a bay, with bay. */
export const STILL_A_BAY = 'It’s classed as a bay now; pick the class it is instead.';
/** *Not a bay* asked with a class that says nothing of what it is instead (bay, or unclassified). */
export const NOT_A_BAY_PICK = 'Pick what it is instead: Lake or pond, Reservoir, Wetland or River.';
/** *Not a bay* asked with the class a body not classed as a bay already has (Co39). */
export const alreadyClassed = (cls: WaterBodyClass): string =>
  `It’s already classed as ${waterBodyClassLabel(cls)}; pick the class it is instead.`;
/**
 * *Make a bay of …* asked of a lake the orphan only touches (D329): a bay
 * lies inside its lake, so this one can only be a landmark on that lake's shore.
 */
export const BESIDE_NOT_INSIDE =
  'This bay sits beside the lake, not inside it, so it can’t be one of the lake’s bays. It can be a landmark on the lake’s shore instead.';
/** *Demote to landmark* asked of a lake that neither holds the bay nor touches it. */
export const DOESNT_TOUCH =
  'That lake doesn’t reach this bay, so the bay can’t be a landmark on it.';

/**
 * The floor's refusal (fork 6), with the share the clip would keep — floored, as every share figure
 * is (core's `sharePercent`): rounded, 24.6 % would read "Only 25 %… at least 25 %".
 */
export function belowFloor(share: number): string {
  return `Only ${sharePercent(share)}% of the bay lies inside it, and a bay keeps at least ${sharePercent(
    BAY_FLOOR_SHARE,
  )}% inside its lake.`;
}

// ── What the child carries ─────────────────────────────────────────────────────────────────────────

/**
 * Every name the orphan goes by: its shown name first, then a moderator's aliases and the catalogs'
 * other spellings, each once (case and spacing aside). The child carries them all — so a later
 * campaign that finds the bay's lake (the sub-area import keys a bay by its lake and name) meets the
 * bay already there, rather than adding a twin.
 */
export function orphanNames(bay: Doc<'waterBodies'>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [
    bay.name,
    ...(bay.moderatorAliases ?? []),
    ...(bay.nameClaims ?? []).map((c) => c.value),
  ]) {
    const name = raw.trim();
    const key = name.toLowerCase().replace(/\s+/g, ' ');
    if (name === '' || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/**
 * The upstream ids a landmark made of the orphan answers to, in the landmark runs' form
 * (`osm:way/123`, `gnis:1459987`): a later run that finds the same feature on the lake updates this
 * row rather than adding a twin. NHD and 3DHP ids name no landmark feature.
 */
export function orphanLandmarkIds(bay: Doc<'waterBodies'>): string[] {
  return [
    ...(bay.osmId !== undefined ? [`osm:${bay.osmId}`] : []),
    ...(bay.gnisId !== undefined ? [`gnis:${bay.gnisId}`] : []),
  ];
}

/**
 * Where a landmark made of the orphan sits: its stored interior point while that lies in the parent
 * (never `centroid`, which may sit on the shore); else a point inside the part of it the parent holds;
 * else — an orphan that only touches its lake (B01-7b) — the point on the lake's shore nearest the
 * bay's own interior point, so the landmark is on the lake, never out on the orphan's water.
 */
export function orphanLandmarkPoint(
  bay: Doc<'waterBodies'>,
  parent: Doc<'waterBodies'>,
): { lat: number; lng: number } {
  const lake = outlineOf(parent);
  const own = bay.interiorPoint ?? bay.representativePoint ?? bay.centroid;
  if (bay.interiorPoint !== undefined && pointInPolygon(bay.interiorPoint, lake)) {
    return bay.interiorPoint;
  }
  const clip = clipSubAreaToParent(outlineOf(bay), lake, 0);
  const inside = clip.ok ? fetchOrigin(clip.polygon) : null;
  return inside ?? snapToEdge(own, lake);
}

/** The sub-area *Make a bay of …* creates: the bay's outline on the parent, clipped at the floor. */
export function bayChildArgs(
  bay: Doc<'waterBodies'>,
  parent: Doc<'waterBodies'>,
  taskId: Id<'corpusTasks'>,
): CreateSubAreaArgs {
  const [name = '', ...aliases] = orphanNames(bay);
  return {
    waterBodyId: parent._id,
    name,
    aliases,
    polygon: outlineOf(bay),
    minRetainedFraction: BAY_FLOOR_SHARE,
    via: 'fold',
    metadata: { taskId, foldOf: bay._id },
  };
}

/** The landmark *Demote to landmark* creates: a bay-kind point carrying the orphan's names and ids. */
export function landmarkChildArgs(
  bay: Doc<'waterBodies'>,
  parent: Doc<'waterBodies'>,
  taskId: Id<'corpusTasks'>,
): CreateLandmarkArgs {
  const [name = '', ...aliases] = orphanNames(bay);
  return {
    waterBodyId: parent._id,
    name,
    aliases,
    kind: 'bay',
    point: orphanLandmarkPoint(bay, parent),
    externalIds: orphanLandmarkIds(bay),
    metadata: { taskId, foldOf: bay._id },
  };
}

// ── The whole rule, for one parent ─────────────────────────────────────────────────────────────────

/** What the light checks read of a parent: a body, or its library row (`bayParents`, the rung). */
type ParentFacts = {
  id: Id<'waterBodies'>;
  merged: boolean;
  onMap: boolean;
  cls: WaterBodyClass;
  areaSqM: number | undefined;
};

/** A parent body as the light checks read it. */
function factsOfBody(parent: Doc<'waterBodies'>): ParentFacts {
  return {
    id: parent._id,
    merged: parent.mergedIntoId !== undefined || parent.dedupStatus === 'merged',
    onMap: isListed(parent) && standingOf(parent).standing !== 'removed',
    cls: parent.type,
    areaSqM: parent.surfaceAreaSqM,
  };
}

/** How a parent holds the bay, as the rule reads it: its share, and whether it touches the bay. */
export type ParentHold = { share: number; touching: boolean };

/**
 * **How much of the bay each fold needs its lake to hold** — one rule for the row, `bayParents` and
 * the write. *Make a bay of …* needs the floor (fork 6: a bay lies inside its lake); a lake the
 * orphan only touches is told so in its own words. *Demote to landmark* needs the lake to touch the
 * bay — hold any of it, or its shore within the corpus's touching rule (`BAY_TOUCH_METERS`, 30 m): the
 * founder's ruling on an orphan that only touches its lake (D329) — and its landmark goes on the
 * lake's shore nearest the bay ({@link orphanLandmarkPoint}).
 */
export function holdRefusal(verb: 'makeBay' | 'bayToLandmark', hold: ParentHold): string | null {
  if (verb === 'bayToLandmark') return hold.share > 0 || hold.touching ? null : DOESNT_TOUCH;
  if (clearsBayFloor(hold.share)) return null;
  return hold.share === 0 && hold.touching ? BESIDE_NOT_INSIDE : belowFloor(hold.share);
}

/**
 * The checks every depth asks of the parent itself, in order: the bay itself, merged, off the map, a
 * bay itself, smaller than the bay.
 */
function parentFactsRefusal(bay: Doc<'waterBodies'>, parent: ParentFacts): string | null {
  if (parent.id === bay._id) return PARENT_IS_ITSELF;
  if (parent.merged) return PARENT_MERGED;
  if (!parent.onMap) return PARENT_NOT_ON_MAP;
  if (parent.cls === 'bay') return PARENT_IS_A_BAY;
  if ((parent.areaSqM ?? 0) < bayAreaSqM(bay)) return PARENT_SMALLER;
  return null;
}

/** Whether merging `bay` into `parent` is past one transaction (`mergeLoadOf`): asked once a pair. */
export type MergeWeight = () => Promise<boolean>;

/**
 * The merge's weight for one pair, read at most once however many verbs ask it (`bayParents` asks
 * three of one candidate): the read streams both bodies' children, and a large lake's outline and
 * bays make it the rule's costliest step.
 */
export function mergeWeightOf(
  ctx: QueryCtx,
  bay: Doc<'waterBodies'>,
  parent: Doc<'waterBodies'>,
): MergeWeight {
  let tooBig: Promise<boolean> | null = null;
  return () => {
    tooBig ??= mergeLoadOf(ctx, bay, parent).then((load) => load.tooBig);
    return tooBig;
  };
}

/**
 * **Why `verb` can't make the orphan a bay or a landmark of `parent`, or `null`** — the write's whole
 * rule, read only: the parent's checks and the floor (`measure`, the share the job and the read
 * measure by), the merge's own refusals and its weight, then the child's own rules (a clip of the
 * bay against the lake: the costliest check, asked last). The capability and the task's lock are the
 * caller's, asked first.
 */
export async function foldParentRefusal(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  args: {
    bay: Doc<'waterBodies'>;
    parent: Doc<'waterBodies'> | null;
    measure: Pick<BayCandidateMeasure, 'share' | 'touching'>;
    verb: 'makeBay' | 'bayToLandmark';
    taskId: Id<'corpusTasks'>;
    /** The pair's weight, shared across verbs (`mergeWeightOf`); read here when absent. */
    weight?: MergeWeight;
  },
): Promise<string | null> {
  const { bay, parent, measure, verb, taskId } = args;
  if (parent === null) return MERGE_GONE_REFUSAL;
  const light = parentFactsRefusal(bay, factsOfBody(parent)) ?? holdRefusal(verb, measure);
  if (light !== null) return light;
  const pair = mergePairRefusal(parent, bay, viewer._id, { fold: true });
  if (pair !== null) return pair.refusal;
  if (await (args.weight ?? mergeWeightOf(ctx, bay, parent))()) return MERGE_TOO_BIG;
  return verb === 'makeBay'
    ? subAreaCreateRefusal(ctx, bayChildArgs(bay, parent, taskId))
    : landmarkCreateRefusal(ctx, landmarkChildArgs(bay, parent, taskId));
}

/**
 * **The bay `parent` already holds that the orphan is** (D323): one of its live bays answering to any
 * of the orphan's names, else the one overlapping the orphan most (at least
 * {@link EXISTING_BAY_OVERLAP} of the smaller) — `null` for none. Read only for a parent holding some
 * of the orphan: a lake holding none of it isn't its lake.
 */
export function existingBayOf(
  bay: Doc<'waterBodies'>,
  bays: readonly Doc<'waterBodySubAreas'>[],
): Doc<'waterBodySubAreas'> | null {
  const live = bays.filter((b) => b.removedAt === undefined);
  const names = orphanNames(bay);
  const named = live.find((b) => namesMeet(names, bayNames(b)));
  if (named !== undefined) return named;
  let best: { bay: Doc<'waterBodySubAreas'>; overlap: number } | null = null;
  for (const candidate of live) {
    const overlap = bayOverlapOfSmaller(outlineOf(bay), outlineOf(candidate));
    if (overlap >= EXISTING_BAY_OVERLAP && (best === null || overlap > best.overlap)) {
      best = { bay: candidate, overlap };
    }
  }
  return best?.bay ?? null;
}

/**
 * **Why the orphan can't be folded into `existing`, or `null`** (D323): the bay still on its lake, the
 * lake on the map and holding some of the orphan, the bay the orphan's own (by name or overlap), then
 * the merge's refusals and weight. The capability and the lock are the caller's.
 */
export async function foldIntoRefusal(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  args: {
    bay: Doc<'waterBodies'>;
    existing: Doc<'waterBodySubAreas'> | null;
    parent: Doc<'waterBodies'> | null;
    /** The orphan's share inside `parent`. */
    share: number;
    /** The parent's live bays, read by the caller (one read for the target and the check). */
    parentBays: readonly Doc<'waterBodySubAreas'>[];
    /** The pair's weight, shared across verbs (`mergeWeightOf`); read here when absent. */
    weight?: MergeWeight;
  },
): Promise<string | null> {
  const { bay, existing, parent, share, parentBays } = args;
  if (existing === null || existing.removedAt !== undefined || parent === null) {
    return EXISTING_BAY_GONE;
  }
  const facts = factsOfBody(parent);
  if (facts.id === bay._id) return PARENT_IS_ITSELF;
  if (facts.merged) return PARENT_MERGED;
  if (!facts.onMap) return PARENT_NOT_ON_MAP;
  if (!(share > 0)) return NOTHING_HOLDS_IT;
  const own = existingBayOf(bay, parentBays);
  if (own === null || (own._id !== existing._id && !isItsBay(bay, existing))) return NOT_ITS_BAY;
  const pair = mergePairRefusal(parent, bay, viewer._id, { fold: true });
  if (pair !== null) return pair.refusal;
  return (await (args.weight ?? mergeWeightOf(ctx, bay, parent))()) ? MERGE_TOO_BIG : null;
}

/** Whether `existing` answers to one of the orphan's names or overlaps it past the bar. */
function isItsBay(bay: Doc<'waterBodies'>, existing: Doc<'waterBodySubAreas'>): boolean {
  return (
    namesMeet(orphanNames(bay), bayNames(existing)) ||
    bayOverlapOfSmaller(outlineOf(bay), outlineOf(existing)) >= EXISTING_BAY_OVERLAP
  );
}

/**
 * *Not a bay*'s argument: a class that isn't bay and isn't the one it has — each refusal in its own
 * words, so a body the import left unclassified (*Water*) is never told it is a bay (Co39).
 */
export function notABayClassRefusal(
  bay: Doc<'waterBodies'>,
  bodyClass: WaterBodyClass,
): string | null {
  if (bodyClass === bay.type) return bay.type === 'bay' ? STILL_A_BAY : alreadyClassed(bay.type);
  return answersOrphanBay(bodyClass) ? null : NOT_A_BAY_PICK;
}

// ── The rung ───────────────────────────────────────────────────────────────────────────────────────

/** The suggested parent's library row (scope *all*): its facts as the library holds them. */
async function libraryFactsOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<{ facts: ParentFacts; names: string[] } | null> {
  const row = await ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId).eq('scope', SCOPE_ALL))
    .first();
  // A body gone or merged loses its rows.
  if (row === null) return null;
  const list = await bodyNamesRow(ctx, waterBodyId);
  return {
    facts: {
      id: waterBodyId,
      merged: false,
      onMap: row.standing !== 'removed' && row.standing !== 'rejected',
      cls: row.bodyClass,
      areaSqM: row.areaSqM,
    },
    names: (list?.bays ?? []).flatMap((b) => b.names),
  };
}

/**
 * The lane's rung (rule 4), read once a task: the stored holders and, for the best of them, its
 * library row and its short list of names — three small reads, never a parent's outline.
 */
export const baysRung: CorpusLaneRungOf = async (ctx, _task, bay) => {
  const holders = currentBayHolders(bay);
  const best = holders?.[0];
  // The best holder holds some of it, or (no body holding any) the nearest touches it (B01-7b).
  const reaches = best !== undefined && holderTouches(best);
  const parent = reaches ? await libraryFactsOf(ctx, best.waterBodyId as Id<'waterBodies'>) : null;
  const foldRefusal = (verb: 'makeBay' | 'bayToLandmark'): string | null => {
    if (holders === null) return BAY_NOT_MEASURED;
    if (!reaches) return NOTHING_HOLDS_IT;
    if (parent === null) return PARENT_MERGED;
    return (
      parentFactsRefusal(bay, parent.facts) ??
      holdRefusal(verb, { share: best.share, touching: true })
    );
  };
  const named =
    best !== undefined &&
    best.share > 0 &&
    parent !== null &&
    namesMeet(orphanNames(bay), parent.names);
  return {
    refusal: (verb: CorpusVerb) => {
      switch (verb) {
        case 'makeBay':
        case 'bayToLandmark':
          return foldRefusal(verb);
        case 'foldIntoBay':
          // The parent's own checks first, in the write's order (`foldIntoRefusal`): a fold the names
          // offer into a lake off the map since it was measured is refused here as it is there.
          if (parent !== null && parent.facts.id === bay._id) return PARENT_IS_ITSELF;
          if (parent !== null && !parent.facts.onMap) return PARENT_NOT_ON_MAP;
          return named ? null : NOT_ITS_BAY;
        default:
          return null;
      }
    },
    offers: (verb: CorpusVerb) => verb !== 'foldIntoBay' || named,
  };
};
