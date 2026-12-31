/**
 * Auto-merge — layer 4 of D80, and the only destructive-looking one (A05c).
 *
 * The first three layers make duplicates *read* as one hazard. This one makes them *be* one row, which
 * is what actually removes the N× work the confirm loop was doing: two "fully healed" votes retire one
 * ridge instead of two per pin, and there is one list entry instead of several.
 *
 * **Built on D36's water-body merge pattern**, which is the thing that makes automating it acceptable:
 * the loser is tombstoned rather than deleted, the chain is resolved through a hop cap, and a moderator
 * `unmerge` puts both pins back intact. Nothing is destroyed, so the worst outcome is reversible.
 *
 * **Confirmations are never re-pointed.** A confirmation is a named person's statement about a
 * *specific* pin (D65 names confirmers publicly), so rewriting its `hazardId` would edit that
 * statement. The chain is read *through* instead — the survivor's consensus counts the whole chain's
 * authors and confirmers, and every one of them stays attached to the pin they actually spoke about.
 *
 * **The residual risk, stated plainly:** a wrong merge costs a distinct hazard its separate identity,
 * the one failure here a skater cannot undo for themselves. What bounds it is that a merge can never
 * shrink the warned footprint (the survivor takes the union), never pools clearance votes, and never
 * survives a moderator noticing it. So the cost of being wrong is *a confusing pin*, not *unwarned ice*.
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import {
  bboxIntersects,
  pointInPolygon,
  polygonBBox,
  polygonDistanceMeters,
  polygonIoU,
  polygonUnion,
} from './geometry';
import {
  type ClusterableHazard,
  hazardFamilyFor,
  hazardFootprintOf,
  saidToDiffer,
} from './hazardCluster';
import {
  clipFootprintToBody,
  type HazardShape,
  hazardFootprint,
  meetsBody,
} from './hazardGeometry';
import { CONVEX_ARRAY_LIMIT } from './polygonStorage';
import { isPassageMarker } from './types';

/**
 * How much of the two footprints must be shared before a merge is automatic, as
 * intersection-over-union.
 *
 * The job of this number is to stop a lake-spanning polygon swallowing a small distinct pin it happens
 * to contain. Overlap alone can't: a 300 m `thawed_rotten` zone contains a 5 m drilled hole completely,
 * and "contains" is not "is the same as". Requiring half the combined area to be shared means the two
 * shapes have to be roughly the same thing at roughly the same size.
 */
export const AUTOMERGE_MIN_FOOTPRINT_IOU = 0.5;

/**
 * Whether a near miss can ever auto-merge. It cannot, and this constant exists to be read in
 * `/admin/tuning` rather than to be flipped: 25 m apart is *probably* the same ridge, and overlapping
 * is *yes*. Automating the first would merge on a guess.
 */
export const AUTOMERGE_REQUIRE_OVERLAP = true;

/** One candidate for merging, with the state the bar has to check. */
export interface MergeCandidate extends ClusterableHazard {
  season: number;
  moderationStatus: string;
  /** Set when a moderator promoted this pin into a body feature. */
  promotedToFeatureId?: string;
}

/** Why a pair was refused, for the audit trail and for tests that assert the reason, not just the no. */
export type MergeRefusal =
  | 'same_row'
  | 'different_family'
  | 'different_type'
  | 'passage_marker'
  | 'different_season'
  | 'already_merged'
  | 'promoted'
  | 'moderator_hidden'
  | 'no_overlap'
  | 'insufficient_overlap'
  | 'skater_said_different'
  | 'same_author'
  | 'previously_unmerged'
  | 'unusable_geometry';

export type MergeVerdict = { merge: true } | { merge: false; reason: MergeRefusal };

/**
 * May these two pins be merged without a human looking? Every condition is required.
 *
 * **No time-window condition, deliberately.** A ridge marked in December and independently marked
 * again in February, overlapping, is the same ridge — and the February reporter is exactly the
 * corroboration the pin has been missing. Merging them is right, and the survivor keeps December.
 * What *is* required is the same **season**: across the boundary is recurrence's question, not this
 * one, and it has a different tolerance and a different answer.
 */
export function shouldAutoMerge(a: MergeCandidate, b: MergeCandidate): MergeVerdict {
  if (a.id === b.id) return { merge: false, reason: 'same_row' };

  const family = hazardFamilyFor(a.type);
  if (family === null || family !== hazardFamilyFor(b.type)) {
    // Never merge a spring into a ridge. Two facts about the lake are not one fact.
    return { merge: false, reason: 'different_family' };
  }
  // Belt and braces: `hazardFamilyFor` already returns null for a crossing, so this is unreachable —
  // and it is written anyway, because merging crossings would claim a wider crossable span than
  // anyone reported and that is the direction safety content never errs in.
  if (isPassageMarker(a.type) || isPassageMarker(b.type)) {
    return { merge: false, reason: 'passage_marker' };
  }
  // One of a pair keeps its name, and the other's goes. Folding *thin ice* into *open water*, or the
  // other way round, would take a kind of danger someone reported off the map.
  if (a.type !== b.type) return { merge: false, reason: 'different_type' };
  if (a.season !== b.season) return { merge: false, reason: 'different_season' };

  // Never re-decide something a human decided.
  if (a.mergedIntoHazardId !== undefined || b.mergedIntoHazardId !== undefined) {
    return { merge: false, reason: 'already_merged' };
  }
  if (a.promotedToFeatureId !== undefined || b.promotedToFeatureId !== undefined) {
    return { merge: false, reason: 'promoted' };
  }
  if (a.moderationStatus !== 'visible' || b.moderationStatus !== 'visible') {
    return { merge: false, reason: 'moderator_hidden' };
  }
  if (a.noMergeWith?.includes(b.id) || b.noMergeWith?.includes(a.id)) {
    // A moderator separated these two. Re-merging them on the next pass would make `unmerge` a
    // button that undoes nothing.
    return { merge: false, reason: 'previously_unmerged' };
  }
  if (saidToDiffer(a, b)) {
    // The skater was shown a pin and said theirs was different. The nudge promised not to argue;
    // merging anyway is the same argument, held quietly. It holds against every pin that was up when
    // theirs went up (`saidToDiffer`), so neither the one that has since taken in the pin they were
    // shown nor its neighbor of the same kind can take theirs in by another door.
    return { merge: false, reason: 'skater_said_different' };
  }

  if (a.createdByUserId !== undefined && a.createdByUserId === b.createdByUserId) {
    // One person's two are two (`areToldApart`): they had the first in front of them when they drew the
    // second. Folded, neither could be told from the other, or taken back.
    return { merge: false, reason: 'same_author' };
  }

  const footA = hazardFootprintOf(a);
  const footB = hazardFootprintOf(b);
  if (!footA || !footB) return { merge: false, reason: 'unusable_geometry' };

  // Boxes apart are a gap (B07): no point of one is inside the other, and no edges cross, so the
  // distance below is already more than zero — found here without measuring every vertex of one
  // against every edge of the other, which a lake of sighting wedges pays for each new pin.
  if (AUTOMERGE_REQUIRE_OVERLAP && !bboxIntersects(polygonBBox(footA), polygonBBox(footB))) {
    return { merge: false, reason: 'no_overlap' };
  }
  if (AUTOMERGE_REQUIRE_OVERLAP && polygonDistanceMeters(footA, footB) > 0) {
    return { merge: false, reason: 'no_overlap' };
  }
  if (polygonIoU(footA, footB) < AUTOMERGE_MIN_FOOTPRINT_IOU) {
    return { merge: false, reason: 'insufficient_overlap' };
  }
  return { merge: true };
}

/**
 * **How much two pins' footprints share**, as the bar measures it — intersection over union, 0 to 1
 * — or `null` when either has no usable footprint. Recorded on an automatic merge's audit row, so
 * the console can say how far past {@link AUTOMERGE_MIN_FOOTPRINT_IOU} a merge was (Corpus's Hazard
 * merges). The same footprints {@link shouldAutoMerge} reads, so the figure is the one it judged.
 */
export function mergeOverlapOf(a: ClusterableHazard, b: ClusterableHazard): number | null {
  const footA = hazardFootprintOf(a);
  const footB = hazardFootprintOf(b);
  if (!footA || !footB) return null;
  return Math.min(1, Math.max(0, polygonIoU(footA, footB)));
}

/**
 * Which of two mergeable pins survives: the **earliest** `firstReportedAt`, ties broken by id.
 *
 * It is the first sighting, so it is the honest date for the merged pin to carry — and it is the date
 * the cross-season record wants, since recurrence keys a season off `firstReportedAt` (D63). Keeping
 * the *newer* row would quietly move a hazard's first-seen date forward every time someone re-marked
 * it, which is the sort of drift nobody notices until a denominator is wrong.
 */
export function mergeSurvivorOf<T extends { id: string; firstReportedAt: number }>(a: T, b: T): T {
  if (a.firstReportedAt !== b.firstReportedAt) return a.firstReportedAt < b.firstReportedAt ? a : b;
  return a.id <= b.id ? a : b;
}

/**
 * The most pins one hazard is drawn from: its own drawing and every one folded into it, at any depth. Past
 * it a merge isn't made, and the pins stay two, each with its own outline: it costs a second mark, never
 * any warned ice. It's also what the console's list of folded pins shows in full.
 */
export const MERGE_GROUP_MAX = 20;

/**
 * The most corners those drawings come to, grown by their margins, before one outline is made of them. The
 * clipper's time goes by it, and a save has a second in all. Twenty ordinary spots come to 1,300, and a ridge
 * of forty points to a few hundred; two of the longest and most detailed lines there can be stay two.
 */
export const MERGE_CORNERS_MAX = 1_500;

/**
 * How many tombstones a survivor lookup will follow before giving up.
 *
 * Mirrors the water-body `resolveSurvivor` cap and exists for the same reason: a cycle written by a
 * bug must degrade into "we couldn't resolve this" rather than into a query that never returns. A
 * report seen earlier that arrives late takes in the one that was there, so a chain grows by a link
 * each time that happens, and it can be as long as a group is big.
 */
export const MERGE_CHAIN_MAX_HOPS = MERGE_GROUP_MAX;

const cornersOf = (outline: Polygon | MultiPolygon): number =>
  outline.type === 'Polygon'
    ? outline.coordinates.reduce((sum, ring) => sum + ring.length, 0)
    : outline.coordinates.flat().reduce((sum, ring) => sum + ring.length, 0);

/**
 * Many outlines as one, joined two and two: what lies inside another is gone after each round, where the
 * clipper given twenty lines over each other at once works out every crossing of every pair. Four times quicker
 * at the most a merge can ask, and the same outline.
 */
function unionInHalves(
  outlines: readonly (Polygon | MultiPolygon)[],
): Polygon | MultiPolygon | null {
  if (outlines.length <= 2) return polygonUnion(outlines);
  const half = outlines.length >> 1;
  const first = unionInHalves(outlines.slice(0, half));
  const second = first && unionInHalves(outlines.slice(half));
  return first && second && polygonUnion([first, second]);
}

/** How many of an outline's corners are tried on the lake before the whole overlap is worked out. */
const CORNERS_TRIED = 16;

/** Is any of this on the lake? A few corners answer for nearly all of them. */
function onLake(footprint: Polygon | MultiPolygon, lake: Polygon | MultiPolygon): boolean {
  const ring = (
    footprint.type === 'Polygon' ? footprint.coordinates[0] : footprint.coordinates[0]?.[0]
  ) as Position[] | undefined;
  const step = Math.max(1, Math.floor((ring?.length ?? 0) / CORNERS_TRIED));
  for (let i = 0; ring !== undefined && i < ring.length; i += step) {
    const [lng = 0, lat = 0] = ring[i] as Position;
    if (pointInPolygon({ lat, lng }, lake)) return true;
  }
  return meetsBody(footprint, lake);
}

/**
 * **The outline of hazards folded into one: everything any of them warns about** (D80). Every drawing grown by
 * its own margin, together, and cut to the lake as one drawn alone is. A drawing that's nowhere on the lake
 * (its outline was put right since) is kept whole, as it would be by itself.
 *
 * `null` when one outline can't be made of them: too many, too detailed to do in the time a save has, more
 * corners than a row can hold, or a clipper that failed. Whoever asked leaves them as they are: two pins that
 * stay two, or an outline that goes on warning about more than it has to. Never a part of them (D3).
 */
export function mergedOutline(
  drawings: readonly HazardShape[],
  lake: Polygon | MultiPolygon | null,
): Polygon | MultiPolygon | null {
  if (drawings.length > MERGE_GROUP_MAX) return null;
  let footprints: (Polygon | MultiPolygon)[];
  try {
    footprints = drawings.map(hazardFootprint);
  } catch {
    return null;
  }
  if (footprints.reduce((sum, each) => sum + cornersOf(each), 0) > MERGE_CORNERS_MAX) return null;
  const all = unionInHalves(footprints);
  const cut = all && lake ? clipFootprintToBody(all, lake) : null;
  if (all === null || lake === null || cut === null) return storable(all);
  const off = footprints.filter((each) => !onLake(each, lake));
  return storable(off.length === 0 ? cut : polygonUnion([cut, ...off]));
}

const storable = (outline: Polygon | MultiPolygon | null) =>
  outline !== null && cornersOf(outline) <= CONVEX_ARRAY_LIMIT ? outline : null;
