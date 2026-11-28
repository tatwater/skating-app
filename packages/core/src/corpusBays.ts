/**
 * **An orphan bay and the bodies that could hold it** (B01-7b, D321, D322) — the Orphan bays lane's
 * one measure, shared by the job that stores it, the read that lists the candidates and the write
 * that makes a bay.
 *
 * A `bay-without-parent` is a body the catalogs class as a bay with nothing the merge kept as its
 * lake. A moderator answers it by folding it into the lake that holds it (*Make a bay of …*, *Demote
 * to landmark*, or a bay the lake already has, D323) or by saying it isn't a bay at all. The facts
 * that answer turns on are **how much of the bay each nearby body holds**, by area:
 *
 * - **The share** is the fraction of the bay's area inside the candidate (`coveredFraction`, the
 *   clip the stored sub-area is made by), so *Held most by Newfound Lake 43 %* and the write's floor
 *   read one number. Where the clipper can't fit two outlines, the share falls back to the bay's
 *   outline vertices inside the candidate (`containedFraction`), and says so (`approximate`).
 * - **How far off** a candidate holding none of it lies, edge to edge (`polygonDistanceMeters`):
 *   *0 % · 40 m off*. `touching` within {@link BAY_TOUCH_METERS}.
 * - **The floor** (fork 6): a bay keeps at least a quarter of its area inside the lake it is made a
 *   bay of ({@link BAY_FLOOR_SHARE}); less is a different body beside the lake, not an arm of it.
 *
 * The holders are measured in Convex by a job and stored on the body with the outline they were
 * measured against ({@link bayOutlineFingerprint}): a different outline means measure again, and
 * until then the task reads *not recorded* ({@link bayFacetOf}). The same fingerprint is the bay's
 * settle evidence (D306, GR10, {@link bayEvidence}): a settled orphan bay holds until its own outline
 * changes — the import compares what its record carries, and the holders aren't in the record.
 *
 * Nothing here says or implies anything about the ice (D3): a share is how two catalogs' outlines
 * overlap, never a condition.
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import { CORPUS_NOT_RECORDED, type CorpusTaskFacet } from './corpusTasks';
import {
  type BBox,
  bboxIntersects,
  containedFraction,
  coveredFraction,
  type LatLng,
  polygonBBox,
  polygonDistanceMeters,
  surfaceAreaSqM,
} from './geometry';
import { UNRECORDED_EVIDENCE } from './reviewEvidence';

/** The least share of the bay its new lake must hold for the bay to be made one of it (fork 6). */
export const BAY_FLOOR_SHARE = 0.25;

/** Holders stored on the body, best first (`bayHolders`). */
export const BAY_HOLDERS_KEPT = 3;

/** Candidates the read names at most, by prominence (`bayParents`). */
export const BAY_CANDIDATES_SHOWN = 12;

/**
 * Within this many meters, edge to edge, a candidate holding none of the bay still *touches* it: the
 * stored outlines are simplified to about 5 m, so two catalogs' shores that meet can stand a few
 * meters apart.
 */
export const BAY_TOUCH_METERS = 5;

/** Decimal places a bounding box is fingerprinted at: about a meter. */
const FINGERPRINT_DEGREES = 5;

/** What an outline's fingerprint is read from: the stored box and area (A02's "did it move"). */
export type BayOutline = { bbox?: BBox; surfaceAreaSqM?: number };

/**
 * **The outline's fingerprint**: its box to about a meter and its area to the square meter — the
 * import's record and the stored body both carry both, so the two compare without a polygon. `null`
 * for a record with no box.
 */
export function bayOutlineFingerprint(outline: BayOutline): string | null {
  const box = outline.bbox;
  if (box === undefined) return null;
  const deg = (n: number) => n.toFixed(FINGERPRINT_DEGREES);
  const area =
    outline.surfaceAreaSqM === undefined || !Number.isFinite(outline.surfaceAreaSqM)
      ? '?'
      : String(Math.round(outline.surfaceAreaSqM));
  return `${deg(box.minLat)},${deg(box.minLng)},${deg(box.maxLat)},${deg(box.maxLng)};${area}`;
}

/**
 * **An orphan bay's settle evidence** (GR10): its own outline's fingerprint. A settled orphan bay
 * holds until its outline changes; who holds it is measured in Convex and is no part of it, since
 * the import can compare only what its record carries. {@link UNRECORDED_EVIDENCE} with no box.
 */
export function bayEvidence(outline: BayOutline): string {
  const fingerprint = bayOutlineFingerprint(outline);
  return fingerprint === null ? UNRECORDED_EVIDENCE : `outline:${fingerprint}`;
}

/** One stored holder (`waterBodies.bayHolders`). */
export type BayHolder<Id extends string = string> = {
  waterBodyId: Id;
  share: number;
  offMeters?: number;
};

/** What the lane reads of a bay: its outline and the holders measured against it. */
export type BayRecord<Id extends string = string> = BayOutline & {
  bayHolders?: readonly BayHolder<Id>[];
  bayHoldersFor?: string;
};

/**
 * The stored holders, while they were measured against the bay's outline as it stands; `null` when
 * none were measured, or they were measured against another outline (the job owes a measure).
 */
export function currentBayHolders<Id extends string>(
  record: BayRecord<Id>,
): readonly BayHolder<Id>[] | null {
  if (record.bayHolders === undefined) return null;
  const now = bayOutlineFingerprint(record);
  if (now === null || record.bayHoldersFor !== now) return null;
  return record.bayHolders;
}

/** Whether the job owes this bay a measure: none stored, or stored against another outline. */
export function bayMeasureOwed(record: BayRecord): boolean {
  return currentBayHolders(record) === null;
}

/**
 * **The tab an orphan bay is filed in**: *Partly inside* when a body we carry holds any of it,
 * *Outside everything* when none does, and `notRecorded` until the job has measured the bay's
 * outline as it stands (read under *All* only, never as a tab).
 */
export function bayFacetOf(record: BayRecord): CorpusTaskFacet<'orphanBays'> {
  const holders = currentBayHolders(record);
  if (holders === null) return CORPUS_NOT_RECORDED;
  return holders.some((h) => h.share > 0) ? 'partlyInside' : 'outsideEverything';
}

/** How one candidate holds the bay. */
export type BayCandidateMeasure = {
  /** The share of the bay's area inside the candidate, 0–1, to four places. */
  share: number;
  /** Edge to edge, in whole meters, where it holds none of it; `null` where it overlaps. */
  offMeters: number | null;
  /** It overlaps the bay, or its edge is within {@link BAY_TOUCH_METERS}. */
  touching: boolean;
  /** The clipper couldn't fit the two outlines: the share counts the bay's vertices inside. */
  approximate: boolean;
};

/** A share as stored: four places, so a re-measure of the same outlines writes the same number. */
function roundShare(share: number): number {
  return Math.round(Math.min(1, Math.max(0, share)) * 10_000) / 10_000;
}

/** Every outer-ring vertex of the bay, the fallback sample. */
function outerVertices(polygon: Polygon | MultiPolygon): LatLng[] {
  const outers: Position[][] =
    polygon.type === 'Polygon'
      ? [polygon.coordinates[0] ?? []]
      : polygon.coordinates.map((p) => p[0] ?? []);
  return outers.flatMap((ring) =>
    ring.slice(0, -1).map(([lng, lat]) => ({ lat: lat as number, lng: lng as number })),
  );
}

/**
 * **How `candidate` holds `bay`**: the share of the bay's area inside it, and how far off it lies
 * where it holds none. A candidate whose box misses the bay's holds none by construction, so it is
 * never clipped (the clip is the costly half on a large lake); the distance is measured only for a
 * candidate that holds nothing (`O(n·m)` in the two outlines' vertices).
 */
export function measureBayCandidate(
  bay: Polygon | MultiPolygon,
  candidate: Polygon | MultiPolygon,
): BayCandidateMeasure {
  let share = 0;
  let approximate = false;
  try {
    if (bboxIntersects(polygonBBox(bay), polygonBBox(candidate))) {
      share = coveredFraction(bay, candidate);
    }
  } catch {
    // The clipper choked on two near-coincident shores: count the bay's own vertices inside instead,
    // so a bay its lake plainly holds never reads *Outside everything* for want of a clip.
    share = containedFraction(outerVertices(bay), candidate);
    approximate = true;
  }
  const rounded = roundShare(share);
  if (rounded > 0) return { share: rounded, offMeters: null, touching: true, approximate };
  const off = Math.round(polygonDistanceMeters(bay, candidate));
  return { share: 0, offMeters: off, touching: off <= BAY_TOUCH_METERS, approximate };
}

/**
 * **The holders to store, best first, at most {@link BAY_HOLDERS_KEPT}**: the larger share first;
 * among those holding none, the nearer; then the order given (the caller's prominence order).
 */
export function rankBayHolders<T extends { share: number; offMeters: number | null }>(
  measured: readonly T[],
  keep: number = BAY_HOLDERS_KEPT,
): T[] {
  return measured
    .map((m, at) => ({ m, at }))
    .sort(
      (a, b) => b.m.share - a.m.share || (a.m.offMeters ?? 0) - (b.m.offMeters ?? 0) || a.at - b.at,
    )
    .slice(0, keep)
    .map(({ m }) => m);
}

/** What a clip to a candidate keeps of the bay and what it drops, in square meters. */
export function bayClipAreas(
  share: number,
  bayAreaSqM: number,
): { keepsSqM: number; dropsSqM: number } {
  const area = Number.isFinite(bayAreaSqM) && bayAreaSqM > 0 ? bayAreaSqM : 0;
  const keepsSqM = area * Math.min(1, Math.max(0, share));
  return { keepsSqM, dropsSqM: area - keepsSqM };
}

/** Whether a clip keeping `share` of the bay clears the floor (fork 6). */
export function clearsBayFloor(share: number): boolean {
  return share >= BAY_FLOOR_SHARE;
}

/**
 * How much a bay the lake already holds overlaps the orphan, as a share of the **smaller** of the two
 * (D323's fold): a small orphan wholly inside a large bay, and a large orphan holding a small bay
 * whole, both read 1. `0` for shapes that don't meet (or have no area).
 */
export function bayOverlapOfSmaller(
  orphan: Polygon | MultiPolygon,
  existing: Polygon | MultiPolygon,
): number {
  if (!bboxIntersects(polygonBBox(orphan), polygonBBox(existing))) return 0;
  const orphanArea = surfaceAreaSqM(orphan);
  const existingArea = surfaceAreaSqM(existing);
  const smaller = Math.min(orphanArea, existingArea);
  if (!(smaller > 0)) return 0;
  let inside: number;
  try {
    inside = coveredFraction(orphan, existing);
  } catch {
    inside = containedFraction(outerVertices(orphan), existing);
  }
  return Math.min(1, (inside * orphanArea) / smaller);
}

/**
 * The least overlap (of the smaller shape) for a bay the lake holds to be the orphan's own, folded
 * into instead of drawn twice (D323). Two outlines of one bay from two catalogs overlap far past
 * this; a neighbor sharing a shore, far under it.
 */
export const EXISTING_BAY_OVERLAP = 0.1;
