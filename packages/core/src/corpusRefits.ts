/**
 * **A chord bay under re-fit review: its tab, its row's rings, its figures and its words** (B01-7c,
 * D324) — shared by the server's writer (`noteRederivation` records the figures), its rows and items,
 * and the page.
 *
 * A campaign, merge or restore that moves a lake's shore re-derives each chord-drawn bay from its
 * mouth (`noteRederivation`): a re-fit that changed the bay a lot was **held back** (the drawing kept,
 * `mouthReview.outcome === 'kept'`); a drawing that no longer fit the lake was re-fitted **unseen**
 * (`refitted`), as was a bay whose mouth no longer derives (`mouthStale`, re-clipped plainly). The
 * words are invented, for the copy pass. Nothing here says or implies anything about the ice (D3): a
 * re-fit is a question about a bay's outline, never about conditions.
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import {
  type BBox,
  bearingDegrees,
  expandBBox,
  haversineMeters,
  type LatLng,
  polygonIoU,
  surfaceAreaSqM,
} from './geometry';

/** What a bay's review is: the re-fit held back, the re-fit applied, or the mouth gone stale. */
export const REFIT_OUTCOMES = ['kept', 'refitted', 'stale'] as const;
export type RefitOutcome = (typeof REFIT_OUTCOMES)[number];

/** What re-derived the bay: a campaign's import, a lake merge, or a lake's restore (GR20). */
export const REFIT_CAUSES = ['campaign', 'merge', 'restore'] as const;
export type RefitCause = (typeof REFIT_CAUSES)[number];

/** The Chord re-fits lane's tabs (`CORPUS_TASK_FACETS.chordRefits`). */
export type RefitFacet = 'heldBack' | 'appliedUnseen';

/**
 * **A re-fit task's tab** (GR17): *held back* for a `kept` review (the campaign kept the drawing and
 * asks), *applied unseen* for a `refitted` one or a stale mouth (what the campaign did, no one
 * looking).
 */
export function refitFacetOf(outcome: RefitOutcome): RefitFacet {
  return outcome === 'kept' ? 'heldBack' : 'appliedUnseen';
}

/**
 * **What a bay's review is, from the bay as stored** — a stale mouth first (the mouth no longer
 * derives, whatever an earlier review said), else the review's own outcome; `null` for a bay that
 * asks nothing. The one rule the writer files by and the reads draw by.
 */
export function refitOutcomeOf(bay: {
  mouthReview?: { outcome: 'kept' | 'refitted' } | undefined;
  mouthStale?: string | undefined;
}): RefitOutcome | null {
  if (bay.mouthStale !== undefined && bay.mouthStale !== '') return 'stale';
  return bay.mouthReview?.outcome ?? null;
}

/** The most points a row's thumbnail ring keeps (GR25): the lake's shore is never drawn there. */
export const REFIT_RING_MAX_POINTS = 200;

/** A ring as the row serves it: `[lng, lat]` pairs. */
export type RefitRing = [number, number][];

type Pt = readonly [number, number];

const samePoint = (a: Pt | undefined, b: Pt | undefined) =>
  a !== undefined && b !== undefined && a[0] === b[0] && a[1] === b[1];

/** The squared distance from `p` to the segment `a`–`b`, in a frame where a degree of longitude is `kx`. */
function segmentDistance2(p: Pt, a: Pt, b: Pt, kx: number): number {
  const ax = a[0] * kx;
  const bx = b[0] * kx;
  const px = p[0] * kx;
  const dx = bx - ax;
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (p[1] - a[1]) * dy) / len2));
  const ex = ax + t * dx - px;
  const ey = a[1] + t * dy - p[1];
  return ex * ex + ey * ey;
}

/** Ramer–Douglas–Peucker over `pts[lo..hi]`, both ends kept, marking the kept points in `keep`. */
function rdp(
  pts: readonly Pt[],
  lo: number,
  hi: number,
  tol2: number,
  kx: number,
  keep: boolean[],
) {
  const stack: [number, number][] = [[lo, hi]];
  while (stack.length > 0) {
    const [s, e] = stack.pop() as [number, number];
    let far = -1;
    let farD = tol2;
    for (let i = s + 1; i < e; i++) {
      const d = segmentDistance2(pts[i] as Pt, pts[s] as Pt, pts[e] as Pt, kx);
      if (d > farD) {
        farD = d;
        far = i;
      }
    }
    if (far === -1) continue;
    keep[far] = true;
    stack.push([s, far], [far, e]);
  }
}

/**
 * The points of an open ring (no closing repeat) kept at squared tolerance `tol2`: anchored at its
 * first point and the point farthest from it, so a closed shape never collapses onto one segment.
 */
function keptAt(open: readonly Pt[], tol2: number, kx: number): Pt[] {
  const n = open.length;
  let far = 0;
  let farD = -1;
  const first = open[0] as Pt;
  for (let i = 1; i < n; i++) {
    const p = open[i] as Pt;
    const d = ((p[0] - first[0]) * kx) ** 2 + (p[1] - first[1]) ** 2;
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  const loop = [...open, first];
  const keep = new Array<boolean>(n + 1).fill(false);
  keep[0] = true;
  keep[far] = true;
  keep[n] = true;
  rdp(loop, 0, far, tol2, kx, keep);
  rdp(loop, far, n, tol2, kx, keep);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(open[i] as Pt);
  return out;
}

/**
 * **A ring simplified to at most `maxPoints`** (GR25), its shape kept for a thumbnail: closed when it
 * came closed (the closing repeat counts toward the cap), never fewer than a triangle, every point one
 * of the ring's own and in its order. A ring already within the cap comes back as it was. The
 * tolerance is the smallest that fits the cap (a search over Ramer–Douglas–Peucker, longitude scaled
 * by the ring's latitude), so the most of the shape is kept that the cap allows.
 */
export function simplifyRing(
  ring: readonly (readonly [number, number])[],
  maxPoints: number = REFIT_RING_MAX_POINTS,
): RefitRing {
  const copy = (pts: readonly Pt[]): RefitRing => pts.map((p) => [p[0], p[1]]);
  const closed = ring.length > 1 && samePoint(ring[0], ring[ring.length - 1]);
  const open = closed ? ring.slice(0, -1) : ring.slice();
  // A triangle at least: three points open, four closed.
  const cap = Math.max(3, closed ? maxPoints - 1 : maxPoints);
  if (open.length <= cap) return copy(ring);
  const lat = open.reduce((s, p) => s + p[1], 0) / open.length;
  const kx = Math.cos((lat * Math.PI) / 180);
  // At the farthest any point lies from the first, no point leaves an anchor segment: the anchors
  // alone, which fit any cap.
  const first = open[0] as Pt;
  let lo = 0;
  let hi = 0;
  for (const p of open) hi = Math.max(hi, ((p[0] - first[0]) * kx) ** 2 + (p[1] - first[1]) ** 2);
  let best = keptAt(open, hi, kx);
  // Forty halvings take any tolerance a degree-scaled ring can need to well below a millimeter.
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const kept = keptAt(open, mid, kx);
    if (kept.length <= cap) {
      best = kept;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  if (best.length < 3) {
    // A shape so thin the anchors alone fit: three of its points, evenly spaced, still draw it.
    const step = open.length / 3;
    best = [0, 1, 2].map((k) => open[Math.floor(k * step)] as Pt);
  }
  const out = copy(best);
  if (closed) out.push([best[0]?.[0] as number, best[0]?.[1] as number]);
  return out;
}

/** A polygon's rings, each simplified for a thumbnail (GR25). */
export function simplifyRings(
  geom: Polygon | MultiPolygon,
  maxPoints: number = REFIT_RING_MAX_POINTS,
): RefitRing[] {
  const rings = geom.type === 'Polygon' ? geom.coordinates : geom.coordinates.flat(1);
  return rings.map((ring) => simplifyRing(ring as unknown as Pt[], maxPoints));
}

/** A polygon's rings as `[lng, lat]` pairs, whole (the item's outlines). */
export function ringsOf(geom: Polygon | MultiPolygon): RefitRing[] {
  const rings = geom.type === 'Polygon' ? geom.coordinates : geom.coordinates.flat(1);
  return rings.map((ring) => ring.map((p) => [p[0] as number, p[1] as number]));
}

// ── The figures the side table records (GR20) ───────────────────────────────────────────────────────

/** How far the re-snapped mouth's farther end moved: meters, which end, and which way. */
export type MouthMoved = { meters: number; end: 'a' | 'b'; bearingDeg: number };

/**
 * **The mouth's move** — of the two ends, the one that moved farther from where it was drawn to where
 * the re-fit snapped it, its distance and bearing (degrees clockwise from north). `null` when neither
 * end moved.
 */
export function mouthMovedOf(
  drawn: { a: LatLng; b: LatLng },
  refit: { a: LatLng; b: LatLng },
): MouthMoved | null {
  const a = haversineMeters(drawn.a, refit.a);
  const b = haversineMeters(drawn.b, refit.b);
  if (a === 0 && b === 0) return null;
  const end = b > a ? 'b' : 'a';
  return {
    meters: end === 'a' ? a : b,
    end,
    bearingDeg: bearingDegrees(drawn[end], refit[end]),
  };
}

/**
 * **The two outlines weighed**: the re-fit's area over the drawing's, and their intersection over
 * union. Either is `null` when it can't be measured — no area to divide by, or the clipper choking on
 * near-coincident edges — never a guess.
 */
export function refitFiguresOf(
  drawn: Polygon | MultiPolygon,
  refit: Polygon | MultiPolygon,
): { areaRatio: number | null; overlap: number | null } {
  const before = surfaceAreaSqM(drawn);
  const after = surfaceAreaSqM(refit);
  const areaRatio = before > 0 && Number.isFinite(after / before) ? after / before : null;
  let overlap: number | null;
  try {
    const iou = polygonIoU(drawn, refit);
    overlap = Number.isFinite(iou) ? Math.min(1, Math.max(0, iou)) : null;
  } catch {
    overlap = null;
  }
  return { areaRatio, overlap };
}

/** The most points one ring of the recorded old shore keeps (a document is at most 1 MiB). */
export const SHORE_BEFORE_MAX_POINTS = 2000;

/** A ring clipped to a box (Sutherland–Hodgman, one box edge at a time); closed, or `null`. */
function clipRingToBox(ring: readonly Position[], box: BBox): Position[] | null {
  const at = (a: Position, b: Position, t: number): Position => [
    (a[0] as number) + ((b[0] as number) - (a[0] as number)) * t,
    (a[1] as number) + ((b[1] as number) - (a[1] as number)) * t,
  ];
  const onX = (x: number) => (a: Position, b: Position) =>
    at(a, b, (x - (a[0] as number)) / ((b[0] as number) - (a[0] as number)));
  const onY = (y: number) => (a: Position, b: Position) =>
    at(a, b, (y - (a[1] as number)) / ((b[1] as number) - (a[1] as number)));
  const edges: { inside: (p: Position) => boolean; cut: (a: Position, b: Position) => Position }[] =
    [
      { inside: (p) => (p[0] as number) >= box.minLng, cut: onX(box.minLng) },
      { inside: (p) => (p[0] as number) <= box.maxLng, cut: onX(box.maxLng) },
      { inside: (p) => (p[1] as number) >= box.minLat, cut: onY(box.minLat) },
      { inside: (p) => (p[1] as number) <= box.maxLat, cut: onY(box.maxLat) },
    ];
  const closed = samePoint(ring[0] as unknown as Pt, ring[ring.length - 1] as unknown as Pt);
  let points = closed ? ring.slice(0, -1) : [...ring];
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
 * **The lake's shore before the move, near the bay** (GR20): the old outline's rings clipped to the
 * bay's box grown by its diagonal on every side, a ring wholly outside dropped, each kept ring
 * simplified to {@link SHORE_BEFORE_MAX_POINTS}. The window's own edges are part of a clipped ring and
 * are not shore: a map draws this inside the window. `null` when nothing of the old shore is near.
 */
export function shoreNear(previous: Polygon | MultiPolygon, bayBox: BBox): MultiPolygon | null {
  const diagonal = haversineMeters(
    { lat: bayBox.minLat, lng: bayBox.minLng },
    { lat: bayBox.maxLat, lng: bayBox.maxLng },
  );
  const window = expandBBox(bayBox, Math.max(diagonal, 1));
  const parts = previous.type === 'Polygon' ? [previous.coordinates] : previous.coordinates;
  const kept: Position[][][] = [];
  for (const rings of parts) {
    const clipped = rings
      .map((ring) => clipRingToBox(ring, window))
      .filter((ring): ring is Position[] => ring !== null)
      .map((ring) => simplifyRing(ring as unknown as Pt[], SHORE_BEFORE_MAX_POINTS) as Position[]);
    // A part whose outer ring is outside the window keeps its islands as rings of their own: each is
    // shore the bay was near.
    for (const ring of clipped) kept.push([ring]);
  }
  return kept.length === 0 ? null : { type: 'MultiPolygon', coordinates: kept };
}

// ── The words ──────────────────────────────────────────────────────────────────────────────────────

/** The facts a re-fit's words are read from, as the side table records them (GR20). */
export type RefitFacts = {
  outcome: RefitOutcome;
  /** The re-fit's area over the drawing's; `null` where not recorded. */
  areaRatio: number | null;
  /** The two outlines' intersection over union, 0–1; `null` where not recorded. */
  overlap: number | null;
  /** What re-derived it, and when; `null` where not recorded (a review with no side row). */
  cause: { kind: RefitCause; at: number; campaignId: string | null } | null;
};

/** A ratio as the board writes it: *1.7×*, or two places under a tenth's difference from 1. */
function ratioWords(ratio: number): string {
  const one = ratio.toFixed(1);
  return `${one === '1.0' ? ratio.toFixed(2) : one}×`;
}

/** What each cause did, as a row's sub-line ends. */
const CAUSE_WORDS: Record<RefitCause, string> = {
  campaign: 'after the campaign',
  merge: 'after a lake merge',
  restore: 'after the bay came back',
};

/**
 * **The row's sub-line** — *The re-fit would be 1.7× the bay · 58% overlap · after the campaign* —
 * from the recorded figures; a figure not recorded is left out, never guessed. Dates are the
 * reader's, so the cause's date is left to the page. A bay's outline, never the ice (D3).
 */
export function refitWords(facts: RefitFacts): string {
  const parts: string[] = [];
  if (facts.outcome === 'stale') {
    parts.push('The mouth no longer fits, so the outline was trimmed to the lake');
  } else if (facts.areaRatio !== null) {
    parts.push(
      facts.outcome === 'kept'
        ? `The re-fit would be ${ratioWords(facts.areaRatio)} the bay`
        : `Re-fitted to ${ratioWords(facts.areaRatio)} the drawing`,
    );
  } else {
    parts.push(
      facts.outcome === 'kept' ? 'The re-fit was held back' : 'The drawing no longer fit the lake',
    );
  }
  if (facts.outcome !== 'stale' && facts.overlap !== null) {
    parts.push(`${Math.round(facts.overlap * 100)}% overlap`);
  }
  if (facts.cause !== null) parts.push(CAUSE_WORDS[facts.cause.kind]);
  return parts.join(' · ');
}
