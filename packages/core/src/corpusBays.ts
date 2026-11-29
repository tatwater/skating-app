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
 *   *0 % · 40 m off*. `touching` within {@link BAY_TOUCH_METERS} (the corpus's one touching rule).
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
  surfaceAreaSqM,
  TOUCH_METERS,
} from './geometry';

/** The least share of the bay its new lake must hold for the bay to be made one of it (fork 6). */
export const BAY_FLOOR_SHARE = 0.25;

/** Holders stored on the body, best first (`bayHolders`). */
export const BAY_HOLDERS_KEPT = 3;

/** Candidates the read names at most, by prominence (`bayParents`). */
export const BAY_CANDIDATES_SHOWN = 12;

/**
 * Within this many meters, edge to edge, a candidate holding none of the bay still *touches* it —
 * the corpus's one touching rule ({@link TOUCH_METERS}, a body's touching neighbors). A lake an
 * orphan only touches can take it as a landmark on its shore, never as one of its bays (D329).
 */
export const BAY_TOUCH_METERS = TOUCH_METERS;

/** Whether a stored holder touches the bay: it holds some of it, or its shore is within touching. */
export function holderTouches(holder: { share: number; offMeters?: number | null }): boolean {
  return (
    holder.share > 0 ||
    (holder.offMeters !== undefined &&
      holder.offMeters !== null &&
      holder.offMeters <= BAY_TOUCH_METERS)
  );
}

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
 * the import can compare only what its record carries. `null` with no box (core's `reviewEvidence`
 * reads that as unrecorded).
 */
export function bayEvidence(outline: BayOutline): string | null {
  const fingerprint = bayOutlineFingerprint(outline);
  return fingerprint === null ? null : `outline:${fingerprint}`;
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
  /**
   * `offMeters` is the edge-to-edge distance. `false`: it is only the floor its box allows (the gap
   * between the two boxes), for a candidate measured `near` whose box lies past touching.
   */
  offExact: boolean;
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
  /**
   * `exact` (the default): the distance edge to edge for one holding none. `near`: edge to edge only
   * where the boxes lie within touching; else the boxes' gap stands in as a floor (`offExact: false`)
   * — the read that needs only *touching*, and the job's first pass before it ranks the nearest.
   */
  distance: 'exact' | 'near' = 'exact',
): BayCandidateMeasure {
  let share = 0;
  let approximate = false;
  const bayBox = polygonBBox(bay);
  const theirBox = polygonBBox(candidate);
  if (bboxIntersects(bayBox, theirBox)) {
    try {
      share = coveredFraction(bay, windowOf(candidate, bayBox) ?? candidate);
    } catch {
      try {
        // The window's cut edges are the clipper's to choke on: the whole outline, then.
        share = coveredFraction(bay, candidate);
      } catch {
        // The clipper choked on two near-coincident shores: count the bay's own vertices inside
        // instead, so a bay its lake plainly holds never reads *Outside everything* for want of a clip.
        share = containedFraction(outerVertices(bay), candidate);
        approximate = true;
      }
    }
  }
  const rounded = roundShare(share);
  if (rounded > 0) {
    return { share: rounded, offMeters: null, touching: true, approximate, offExact: true };
  }
  const floor = bboxGapMeters(bayBox, theirBox);
  if (distance === 'near' && floor > BAY_TOUCH_METERS) {
    return {
      share: 0,
      offMeters: Math.round(floor),
      touching: false,
      approximate,
      offExact: false,
    };
  }
  const off = Math.round(outlineGapMeters(bay, candidate));
  return {
    share: 0,
    offMeters: off,
    touching: off <= BAY_TOUCH_METERS,
    approximate,
    offExact: true,
  };
}

/**
 * The gap between two boxes in meters (0 where they meet): a floor under the distance between any
 * two shapes inside them, at the boxes' nearer latitude.
 */
export function bboxGapMeters(a: BBox, b: BBox): number {
  const dLat = Math.max(0, b.minLat - a.maxLat, a.minLat - b.maxLat);
  const dLng = Math.max(0, b.minLng - a.maxLng, a.minLng - b.maxLng);
  const lat = Math.min(89, Math.max(Math.abs(a.minLat), Math.abs(a.maxLat), Math.abs(b.minLat)));
  const x = dLng * M_PER_DEG * Math.cos((lat * Math.PI) / 180);
  return Math.hypot(x, dLat * M_PER_DEG);
}

/**
 * **Every candidate measured, the distance exact only where it can matter**: each candidate's share,
 * then — of those holding none — the nearest by their boxes' floor measured edge to edge, until the
 * `exactNearest` nearest are exact and no floor left could beat them (branch and bound), and every
 * one within touching. The rest keep their floor (`offExact: false`). The job asks the nearest
 * {@link BAY_HOLDERS_KEPT} (it stores them); the read asks none (it draws only *touching*).
 */
export function measureBayCandidates<T>(
  bay: Polygon | MultiPolygon,
  candidates: readonly { ref: T; polygon: Polygon | MultiPolygon }[],
  exactNearest: number,
): ({ ref: T } & BayCandidateMeasure)[] {
  const measured = candidates.map((c) => ({
    ref: c.ref,
    polygon: c.polygon,
    ...measureBayCandidate(bay, c.polygon, 'near'),
  }));
  const holding = measured.filter((m) => m.share > 0).length;
  const want = Math.max(0, exactNearest - holding);
  const open = measured
    .filter((m) => !m.offExact)
    .sort((a, b) => (a.offMeters ?? 0) - (b.offMeters ?? 0));
  const exact: number[] = measured
    .filter((m) => m.share === 0 && m.offExact)
    .map((m) => m.offMeters ?? 0);
  for (const m of open) {
    const sorted = [...exact].sort((a, b) => a - b);
    const bar = sorted[want - 1];
    if (want === 0 || (bar !== undefined && (m.offMeters ?? 0) > bar)) break;
    const off = Math.round(outlineGapMeters(bay, m.polygon));
    m.offMeters = off;
    m.offExact = true;
    m.touching = off <= BAY_TOUCH_METERS;
    exact.push(off);
  }
  return measured.map(({ polygon: _polygon, ...m }) => m);
}

/** A ring clipped to a box (Sutherland–Hodgman, one box edge at a time); closed, or `null`. */
function clipRing(ring: readonly Position[], box: BBox): Position[] | null {
  type Edge = { inside: (p: Position) => boolean; cut: (a: Position, b: Position) => Position };
  const at = (a: Position, b: Position, t: number): Position => [
    (a[0] as number) + ((b[0] as number) - (a[0] as number)) * t,
    (a[1] as number) + ((b[1] as number) - (a[1] as number)) * t,
  ];
  const onX = (x: number) => (a: Position, b: Position) =>
    at(a, b, (x - (a[0] as number)) / ((b[0] as number) - (a[0] as number)));
  const onY = (y: number) => (a: Position, b: Position) =>
    at(a, b, (y - (a[1] as number)) / ((b[1] as number) - (a[1] as number)));
  const edges: Edge[] = [
    { inside: (p) => (p[0] as number) >= box.minLng, cut: onX(box.minLng) },
    { inside: (p) => (p[0] as number) <= box.maxLng, cut: onX(box.maxLng) },
    { inside: (p) => (p[1] as number) >= box.minLat, cut: onY(box.minLat) },
    { inside: (p) => (p[1] as number) <= box.maxLat, cut: onY(box.maxLat) },
  ];
  let points = ring.slice(0, -1);
  for (const edge of edges) {
    const next: Position[] = [];
    for (let i = 0; i < points.length; i++) {
      const cur = points[i] as Position;
      const prev = points[(i + points.length - 1) % points.length] as Position;
      if (edge.inside(cur)) {
        if (!edge.inside(prev)) next.push(edge.cut(prev, cur));
        next.push(cur);
      } else if (edge.inside(prev)) {
        next.push(edge.cut(prev, cur));
      }
    }
    points = next;
    if (points.length < 3) return null;
  }
  return [...points, points[0] as Position];
}

/**
 * **A large lake's outline narrowed to the bay's window** — the bay's box grown by half its size on
 * every side — for the clip: each ring clipped to the window, a part or an island wholly outside it
 * dropped. The bay lies strictly inside the window, so its intersection with the lake is the same,
 * at a fraction of the lake's vertices (Lake Winnipesaukee is 5,131 shore and 3,708 island vertices).
 * `null` when nothing of the lake is in the window.
 */
function windowOf(candidate: Polygon | MultiPolygon, bayBox: BBox): MultiPolygon | null {
  const padLat = (bayBox.maxLat - bayBox.minLat) / 2 + 1e-6;
  const padLng = (bayBox.maxLng - bayBox.minLng) / 2 + 1e-6;
  const window: BBox = {
    minLat: bayBox.minLat - padLat,
    maxLat: bayBox.maxLat + padLat,
    minLng: bayBox.minLng - padLng,
    maxLng: bayBox.maxLng + padLng,
  };
  const parts = candidate.type === 'Polygon' ? [candidate.coordinates] : candidate.coordinates;
  const kept: Position[][][] = [];
  for (const rings of parts) {
    const outer = rings[0] === undefined ? null : clipRing(rings[0], window);
    if (outer === null) continue;
    const holes = rings
      .slice(1)
      .map((ring) => clipRing(ring, window))
      .filter((ring): ring is Position[] => ring !== null);
    kept.push([outer, ...holes]);
  }
  return kept.length === 0 ? null : { type: 'MultiPolygon', coordinates: kept };
}

/** Meters per degree of latitude (the frame {@link outlineGapMeters} measures in). */
const M_PER_DEG = 111_320;

type Seg = [number, number, number, number];

/** Every edge of an outline, outer and island rings alike, in a local frame (meters). */
function segmentsOf(
  polygon: Polygon | MultiPolygon,
  toLocal: (p: Position) => [number, number],
): Seg[] {
  const rings = polygon.type === 'Polygon' ? polygon.coordinates : polygon.coordinates.flat(1);
  const out: Seg[] = [];
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i++) {
      const [ax, ay] = toLocal(ring[i] as Position);
      const [bx, by] = toLocal(ring[i + 1] as Position);
      out.push([ax, ay, bx, by]);
    }
  }
  return out;
}

/** Distance from a point to a segment, in the local frame. */
function pointSegment(px: number, py: number, [ax, ay, bx, by]: Seg): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Whether two segments cross or touch (orientation test). */
function segmentsMeet([ax, ay, bx, by]: Seg, [cx, cy, dx, dy]: Seg): boolean {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  return (
    o(ax, ay, bx, by, cx, cy) !== o(ax, ay, bx, by, dx, dy) &&
    o(cx, cy, dx, dy, ax, ay) !== o(cx, cy, dx, dy, bx, by)
  );
}

/** A segment's box meets the box `[x0, y0, x1, y1]` grown by `r`. */
function nearBox(seg: Seg, box: readonly number[], r: number): boolean {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = box;
  return (
    Math.max(seg[0], seg[2]) >= x0 - r &&
    Math.min(seg[0], seg[2]) <= x1 + r &&
    Math.max(seg[1], seg[3]) >= y0 - r &&
    Math.min(seg[1], seg[3]) <= y1 + r
  );
}

function boxOfSegments(segs: readonly Seg[]): number[] {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const [ax, ay, bx, by] of segs) {
    x0 = Math.min(x0, ax, bx);
    y0 = Math.min(y0, ay, by);
    x1 = Math.max(x1, ax, bx);
    y1 = Math.max(y1, ay, by);
  }
  return [x0, y0, x1, y1];
}

/**
 * **Edge to edge, in meters, between a bay and a body that holds none of it** — read only near the
 * bay. The exact answer of `polygonDistanceMeters` (the closest approach of two outlines that don't
 * overlap is a vertex of one against an edge of the other, or two edges crossing), but a large lake's
 * edges are first narrowed to those within `r` of the bay's box, and the bay's to those within `r` of
 * that window — `r` growing ×4 from 64 m until the best distance found is no more than `r`, which
 * makes it exact: an edge outside the window lies farther than `r` from every point of the bay.
 * Measured on dev's orphans: a 1,241-acre bay touching Lake Winnipesaukee reads its distance from a
 * few hundred of the lake's edges instead of every one. One local frame around the bay (meters per
 * degree at its latitude): the error at a few kilometers is far inside a simplified shore's.
 */
export function outlineGapMeters(
  bay: Polygon | MultiPolygon,
  candidate: Polygon | MultiPolygon,
): number {
  const box = polygonBBox(bay);
  const lat0 = (box.minLat + box.maxLat) / 2;
  const lng0 = (box.minLng + box.maxLng) / 2;
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  const toLocal = ([lng, lat]: Position): [number, number] => [
    ((lng as number) - lng0) * kx,
    ((lat as number) - lat0) * M_PER_DEG,
  ];
  const ours = segmentsOf(bay, toLocal);
  const theirs = segmentsOf(candidate, toLocal);
  if (ours.length === 0 || theirs.length === 0) return Number.POSITIVE_INFINITY;
  const ourBox = boxOfSegments(ours);
  for (let r = 64; ; r *= 4) {
    const near = theirs.filter((s) => nearBox(s, ourBox, r));
    if (near.length === 0) continue;
    // Every edge of theirs in the window: every edge of ours is read too, so nothing is left out.
    const whole = near.length === theirs.length;
    const nearBoxOf = boxOfSegments(near);
    const mine = whole ? ours : ours.filter((s) => nearBox(s, nearBoxOf, r));
    let best = Number.POSITIVE_INFINITY;
    for (const a of mine) {
      for (const b of near) {
        if (segmentsMeet(a, b)) return 0;
        best = Math.min(
          best,
          pointSegment(a[0], a[1], b),
          pointSegment(b[0], b[1], a),
          pointSegment(a[2], a[3], b),
          pointSegment(b[2], b[3], a),
        );
      }
    }
    // Exact once no edge outside the window could be nearer; else widen and read again.
    if (best <= r || whole) return best;
  }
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
