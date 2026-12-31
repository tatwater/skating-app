/**
 * Snap-to-shoreline (A05b) — turn two taps near a shore into the band of ice along it.
 *
 * `thin_ice` and `open_water` along a shore are **linear along the shore** (A05b Decision 1): rotten
 * shore ice, and a lead running along the ice edge. Drawing one by hand means tracing a shoreline the
 * app already knows exactly, because `waterBodies.polygon` *is* that line. So a skater picks two
 * points near the shore, and the geometry comes off the body's own boundary.
 *
 * What comes out is an **ordinary polygon draft** (Decision 3): the boundary arc buffered by the band
 * half-width, handed back as draft vertices. Nothing downstream knows a band was snapped rather than
 * drawn — one geometry kind, one lifecycle, one renderer. Snapping is an input convenience, not a
 * stored relationship.
 *
 * The band is buffered **symmetrically** and half of it lands on shore. That is deliberate, and it is
 * why this file does no clipping of its own: Phase 09b's `clipFootprintToBody` already confines a
 * hazard footprint to the water at insert, and a shore band is the exact case it was written for.
 * Cutting the band here as well would mean two places that decide where the ice ends.
 *
 * Two things it **refuses rather than guesses** — the A02 clip-refusal spirit. A tap that lands far
 * from any shoreline isn't a shore band, it's a mis-tap; and two taps that resolve to *different
 * rings* (an island's shore and the mainland's, or two parts of a MultiPolygon) have no arc between
 * them at all, only a shape someone would have to invent.
 */

import buffer from '@turf/buffer';
import { feature, featureCollection } from '@turf/helpers';
import intersect from '@turf/intersect';
import { truncate } from '@turf/truncate';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { haversineMeters, type LatLng, polygonUnion, simplifyPath } from './geometry';
import type { HazardDraft } from './hazardDraft';
import { HAZARD_MAX_VERTICES } from './hazardGeometry';

/**
 * How far from the shoreline a tap may land and still be read as "on the shore", in meters.
 *
 * Generous, because a tap on a zoomed-out map is easily a couple of hundred meters out and the
 * affordance would be useless if it demanded precision it exists to avoid needing. But finite: without
 * a bound, a tap in the middle of a big lake snaps silently to whichever shore happens to be nearest,
 * and the skater gets a band nowhere near the thing they were pointing at.
 */
export const SHORE_BAND_MAX_TAP_DISTANCE_M = 500;

/**
 * Starting half-width of a shore band, in meters — how far out from the shoreline the ice is
 * affected.
 *
 * Not the type's `HAZARD_DEFAULT_BUFFER_M`, which is a *linear hazard's* uncertainty half-width
 * (10 m for both shore types) and describes how sure you are about where a line is. A shore band's
 * width is a claim about the ice itself: rotten shore ice runs tens of meters out, not ten. Stepped
 * on the same `HAZARD_BUFFER_STEPS_M` ladder, so the control is the same pair of −/+ buttons.
 */
export const SHORE_BAND_DEFAULT_HALF_WIDTH_M = 25;

/**
 * What a shore band is grown by when it's drawn: nothing. Its half-width already says how far out the
 * trouble goes, and its ends are where somebody put them. The type's own margin on top ran 33 ft past
 * each end, so a stretch of 18 ft was drawn 84 ft long, and as much further out than the form said.
 */
export const SHORE_BAND_BUFFER_M = 0;

/** A derived band's ring as the draft both clients draw and post; no corners when it was refused. */
export const shoreBandDraft = (vertices: LatLng[]): HazardDraft => ({
  geometryKind: 'polygon',
  vertices,
  bufferMeters: SHORE_BAND_BUFFER_M,
});

/**
 * The shortest stretch of shore worth a band, in meters: about a boat length. Under it two taps are one
 * place marked twice, and a spot says that better.
 */
export const SHORE_BAND_MIN_LENGTH_M = 5;

/** Why a snap was refused. Each maps to a sentence a skater can act on. */
export type ShoreBandRefusal =
  /** The body has no usable boundary ring — bad geometry, not a bad tap. */
  | 'no_boundary'
  /** At least one tap was further than `SHORE_BAND_MAX_TAP_DISTANCE_M` from any shoreline. */
  | 'tap_off_shore'
  /** The taps landed on different rings — an island and the mainland, or two parts of one body. */
  | 'different_rings'
  /** The taps landed within `SHORE_BAND_MIN_LENGTH_M` of each other along the shore. */
  | 'degenerate_arc'
  /** The buffered band came back as something other than one simple ring. */
  | 'unusable_band';

export interface ShoreBand {
  /**
   * The shoreline arc the band was derived from, before buffering. Its first and last points are the
   * two ends as they stand on the shore, which is where an editor puts their handles.
   */
  arc: LatLng[];
  /** The band's ring as polygon-draft corners (unclosed, the way a draft holds them). */
  vertices: LatLng[];
  /** Length of the shoreline arc in meters — what the UI shows so "1.2 km of shore" is legible. */
  arcLengthMeters: number;
  /** True when the *longer* way round the ring was taken (Decision 4's "go the other way"). */
  theOtherWay: boolean;
}

export type ShoreBandResult =
  | { ok: true; band: ShoreBand }
  | { ok: false; reason: ShoreBandRefusal };

/** One resolved tap: which ring it landed on, and where. */
interface BoundaryHit {
  ringKey: string;
  /** The ring's distinct vertices, closure position dropped. */
  ring: LatLng[];
  /** The edge it is on (`ring[edge]` to the next), and how far along it, `0` to `1`. */
  edge: number;
  along: number;
  point: LatLng;
  distanceMeters: number;
}

/** Every ring of a body, keyed so two hits can be compared for "same ring" without deep equality. */
export function boundaryRings(body: Polygon | MultiPolygon): { key: string; ring: LatLng[] }[] {
  const parts: Position[][][] = body.type === 'Polygon' ? [body.coordinates] : body.coordinates;
  const rings: { key: string; ring: LatLng[] }[] = [];
  parts.forEach((part, p) => {
    part.forEach((positions, r) => {
      // A GeoJSON ring repeats its first position last; the distinct vertices are what an arc walks.
      const closed =
        positions.length > 1 &&
        positions[0]?.[0] === positions[positions.length - 1]?.[0] &&
        positions[0]?.[1] === positions[positions.length - 1]?.[1];
      const distinct = closed ? positions.slice(0, -1) : positions;
      if (distinct.length < 3) return;
      rings.push({
        key: `${p}:${r}`,
        ring: distinct.map(([lng = 0, lat = 0]) => ({ lat, lng })),
      });
    });
  });
  return rings;
}

/**
 * The nearest point **on** the shoreline to a tap, across every ring of the body.
 *
 * On its edges, not at its corners: an outline drawn simply has corners tens of meters apart, and a
 * band that could only start and end at one refused the short stretches people mark, or ran past them.
 */
function nearestShorePoint(
  rings: readonly { key: string; ring: LatLng[] }[],
  tap: LatLng,
): BoundaryHit | null {
  // Flat about the tap: over the few hundred meters a tap may be out, the bend is centimeters.
  const cos = Math.cos((tap.lat * Math.PI) / 180);
  let best: { key: string; ring: LatLng[]; edge: number; along: number; d2: number } | null = null;
  for (const { key, ring } of rings) {
    for (let i = 0; i < ring.length; i++) {
      const from = ring[i] as LatLng;
      const to = ring[(i + 1) % ring.length] as LatLng;
      const ax = (from.lng - tap.lng) * cos;
      const ay = from.lat - tap.lat;
      const dx = (to.lng - from.lng) * cos;
      const dy = to.lat - from.lat;
      const length2 = dx * dx + dy * dy;
      const along = length2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length2)) : 0;
      const d2 = (ax + along * dx) ** 2 + (ay + along * dy) ** 2;
      if (best === null || d2 < best.d2) best = { key, ring, edge: i, along, d2 };
    }
  }
  if (best === null) return null;
  const { key, ring, edge, along } = best;
  const from = ring[edge] as LatLng;
  const to = ring[(edge + 1) % ring.length] as LatLng;
  // A corner is itself, never a float's width beside it.
  const point =
    along === 0
      ? from
      : along === 1
        ? to
        : {
            lat: from.lat + along * (to.lat - from.lat),
            lng: from.lng + along * (to.lng - from.lng),
          };
  return { ringKey: key, ring, edge, along, point, distanceMeters: haversineMeters(tap, point) };
}

const samePlace = (a: LatLng, b: LatLng): boolean => a.lat === b.lat && a.lng === b.lng;

/** Along the shore from one point to another in the ring's own order. Includes both ends. */
function shoreBetween(from: BoundaryHit, to: BoundaryHit): LatLng[] {
  const { ring } = from;
  const n = ring.length;
  const out = [from.point];
  const push = (p: LatLng) => {
    if (!samePlace(out[out.length - 1] as LatLng, p)) out.push(p);
  };
  // Ahead on the same edge there is no corner between them; behind on it, every corner is.
  const corners =
    from.edge === to.edge && to.along >= from.along ? 0 : ((to.edge - from.edge + n - 1) % n) + 1;
  for (let k = 1; k <= corners; k++) push(ring[(from.edge + k) % n] as LatLng);
  push(to.point);
  return out;
}

/** Total great-circle length of a path in meters. */
export function pathLengthMeters(path: readonly LatLng[]): number {
  let total = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    total += haversineMeters(path[i] as LatLng, path[i + 1] as LatLng);
  }
  return total;
}

type Band = Polygon | MultiPolygon;

/** The arc widened both ways, ends rounded. */
function widened(arc: readonly LatLng[], halfWidthMeters: number): Band | null {
  const [only, second] = arc;
  if (only === undefined) return null;
  const band = buffer(
    feature(
      second === undefined
        ? { type: 'Point', coordinates: [only.lng, only.lat] }
        : { type: 'LineString', coordinates: arc.map((p) => [p.lng, p.lat]) },
    ),
    halfWidthMeters,
    { units: 'meters' },
  ) as Feature<Band> | undefined;
  return band?.geometry ?? null;
}

/** Where the arc first gets `meters` from its start in a straight line: the points before and after. */
function pastStart(arc: readonly LatLng[], meters: number): number | null {
  const at = arc.findIndex((p) => haversineMeters(arc[0] as LatLng, p) >= meters);
  return at === -1 ? null : at;
}

/** A band's end cut square across the shore at the arc's start, over the whole of `band`. */
function squared(
  band: Band,
  arc: readonly LatLng[],
  toward: LatLng,
  reachMeters: number,
): Band | null {
  const end = arc[0] as LatLng;
  const cos = Math.cos((end.lat * Math.PI) / 180);
  const M = 111_320;
  const dx = (toward.lng - end.lng) * cos * M;
  const dy = (toward.lat - end.lat) * M;
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return null;
  const [ux, uy] = [dx / length, dy / length];
  // Shore that doubles back past its own end can't be cut there without losing some of it (D3).
  const behind = arc.some(
    (p) => (p.lng - end.lng) * cos * M * ux + (p.lat - end.lat) * M * uy < -0.5,
  );
  if (behind) return null;
  const at = (along: number, across: number): Position => [
    end.lng + (along * ux - across * uy) / (cos * M),
    end.lat + (along * uy + across * ux) / M,
  ];
  const side: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        at(0, -reachMeters),
        at(reachMeters, -reachMeters),
        at(reachMeters, reachMeters),
        at(0, reachMeters),
        at(0, -reachMeters),
      ],
    ],
  };
  // The clipper can throw on edges a hair apart, which a second cut across the same band leaves.
  try {
    const cut = intersect(featureCollection([feature(rounded(band)), feature(rounded(side))]));
    return cut?.geometry ?? null;
  } catch {
    return null;
  }
}

/** To a tenth of a millimeter on the ground, which is far finer than any shoreline is known. */
const rounded = <G extends Band>(shape: G): G => truncate(shape, { precision: 9 });

/**
 * The band along an arc, ending where the arc does: a round end ran a whole half-width past the spot
 * somebody chose, on both ends. Each end is cut square, and the shore between keeps its full width, so
 * nothing within the half-width of the marked shore and between its ends is ever left out (D3). An end
 * that can't be cut cleanly stays round, which only marks more.
 *
 * `shore` is the arc before it was simplified, and each cut is square to that: a long corner-to-corner
 * chord near an end swung the cut round, and ran one side of the band well past the mark.
 */
function bandAlong(
  arc: readonly LatLng[],
  shore: readonly LatLng[],
  halfWidthMeters: number,
): Band | null {
  const whole = widened(arc, halfWidthMeters);
  if (whole === null) return null;
  const reversed = [...arc].reverse();
  const headingFrom = (path: readonly LatLng[]): LatLng =>
    path[pastStart(path, halfWidthMeters) ?? path.length - 1] as LatLng;
  const [onward, back] = [headingFrom(shore), headingFrom([...shore].reverse())];
  const reach = 2 * (pathLengthMeters(arc) + halfWidthMeters);
  const head = pastStart(arc, halfWidthMeters);
  const tail = pastStart(reversed, halfWidthMeters);
  if (head === null || tail === null || head > arc.length - 1 - tail) {
    // Shorter than it is wide: one piece, cut at both ends.
    const once = squared(whole, arc, onward, reach) ?? whole;
    return squared(once, reversed, back, reach) ?? once;
  }
  const between = widened(arc.slice(head, arc.length - tail), halfWidthMeters);
  const end = (from: readonly LatLng[], upTo: number, toward: LatLng): Band | null => {
    const piece = from.slice(0, upTo + 1);
    const round = widened(piece, halfWidthMeters);
    return round && (squared(round, piece, toward, reach) ?? round);
  };
  const pieces = [between, end(arc, head, onward), end(reversed, tail, back)];
  if (pieces.some((p) => p === null)) return whole;
  return polygonUnion(pieces as Band[]);
}

/** A band as draft corners, when it is one plain ring. */
function onePlainRing(band: Band | null): Position[] | null {
  if (band?.type !== 'Polygon' || band.coordinates.length !== 1) return null;
  return band.coordinates[0] as Position[];
}

/**
 * The arc's band as a ring, simplifying until it fits under `HAZARD_MAX_VERTICES`.
 *
 * The first attempt takes the arc **as it came off the shoreline**; only if that overruns the cap does
 * simplification start, at a sixteenth of the band's own half-width and doubling from there, so the
 * band leaves the shore by no more than it must to be stored. It always converges: each doubling
 * strictly loses vertices until only the two ends remain.
 *
 * One simple ring or nothing. A band that came out in two lobes or grew a hole is a shape the skater
 * did not ask for, and Decision 3's "one geometry kind downstream" is only true if the odd cases are
 * refused rather than stored.
 */
function bandRing(arc: readonly LatLng[], halfWidthMeters: number): LatLng[] | null {
  let tolerance = Math.max(halfWidthMeters / 16, 0.25);
  for (let attempt = 0; attempt < 16; attempt++) {
    const simplified = attempt === 0 ? arc : simplifyPath(arc, tolerance);
    let ring: Position[] | null;
    try {
      ring =
        onePlainRing(bandAlong(simplified, arc, halfWidthMeters)) ??
        onePlainRing(widened(simplified, halfWidthMeters));
    } catch {
      return null;
    }
    if (ring === null) return null;
    if (ring.length <= HAZARD_MAX_VERTICES) {
      // Drop the closing position: a draft holds corners, and `polygonShape` closes them again.
      return ring.slice(0, -1).map(([lng = 0, lat = 0]) => ({ lat, lng }));
    }
    tolerance *= 2;
  }
  return null;
}

/**
 * Where a tap stands on the shore, for its mark: the nearest point of it, or `null` when the tap is
 * further out than a band would take ({@link SHORE_BAND_MAX_TAP_DISTANCE_M}).
 */
export function shorePointNear(body: Polygon | MultiPolygon, tap: LatLng): LatLng | null {
  const hit = nearestShorePoint(boundaryRings(body), tap);
  return hit === null || hit.distanceMeters > SHORE_BAND_MAX_TAP_DISTANCE_M ? null : hit.point;
}

/**
 * Two taps near a shore → the band of ice along it, or why not.
 *
 * `theOtherWay` picks the longer arc round the ring (Decision 4). The shorter one is right almost
 * always and silently wrong on a small pond or a narrow bay, where the band a skater means is most of
 * the perimeter — so it's a control they flip, not something inferred from where they happen to be
 * looking.
 */
export function deriveShoreBand(
  body: Polygon | MultiPolygon,
  tapA: LatLng,
  tapB: LatLng,
  options: { halfWidthMeters: number; theOtherWay?: boolean },
): ShoreBandResult {
  const rings = boundaryRings(body);
  if (rings.length === 0) return { ok: false, reason: 'no_boundary' };

  const hitA = nearestShorePoint(rings, tapA);
  const hitB = nearestShorePoint(rings, tapB);
  if (!hitA || !hitB) return { ok: false, reason: 'no_boundary' };
  if (
    hitA.distanceMeters > SHORE_BAND_MAX_TAP_DISTANCE_M ||
    hitB.distanceMeters > SHORE_BAND_MAX_TAP_DISTANCE_M
  ) {
    return { ok: false, reason: 'tap_off_shore' };
  }
  // Refuse rather than guess. There is no arc along "the boundary" between an island and the
  // mainland, or between two parts of a MultiPolygon — only a shape we would have to invent, and a
  // hazard footprint is the last place to invent one.
  if (hitA.ringKey !== hitB.ringKey) return { ok: false, reason: 'different_rings' };

  const forward = shoreBetween(hitA, hitB);
  const backward = shoreBetween(hitB, hitA).reverse();
  const forwardM = pathLengthMeters(forward);
  const backwardM = pathLengthMeters(backward);
  if (Math.min(forwardM, backwardM) < SHORE_BAND_MIN_LENGTH_M)
    return { ok: false, reason: 'degenerate_arc' };
  const forwardIsShorter = forwardM <= backwardM;
  const takeForward = options.theOtherWay ? !forwardIsShorter : forwardIsShorter;
  const arc = takeForward ? forward : backward;

  const vertices = bandRing(arc, options.halfWidthMeters);
  if (!vertices) return { ok: false, reason: 'unusable_band' };

  return {
    ok: true,
    band: {
      arc,
      vertices,
      arcLengthMeters: pathLengthMeters(arc),
      theOtherWay: options.theOtherWay === true,
    },
  };
}

/**
 * The hazard types that offer snap-to-shoreline (Decision 1).
 *
 * The two existing types that are genuinely *shore-shaped*: rotten shore ice, and a lead running
 * along the ice edge. Research §4 described these as "thin ice along the shore" and "ice edge"; this
 * plan originally read that prose as two type names, and there are no such types. Others — a working
 * crack, overflow, shell ice — frequently *occur* near shore without being shore-shaped, so offering
 * them the affordance would be offering the wrong geometry.
 */
export const SHORE_BAND_TYPES = ['thin_ice', 'open_water'] as const;

/** Does this hazard type offer the snap-to-shoreline affordance? */
export function offersShoreBand(type: string): boolean {
  return (SHORE_BAND_TYPES as readonly string[]).includes(type);
}

/**
 * What to tell a skater when a snap is refused.
 *
 * Here rather than in each client because both have to say the same thing, and because every line
 * has to name **the next move**. A refusal that only reports a failure at someone standing on ice
 * with a hazard to file is worse than no affordance: the other two primitives always work, and each
 * message says so where it's the right answer.
 */
export function shoreBandRefusalText(reason: ShoreBandRefusal): string {
  switch (reason) {
    case 'no_boundary':
      return 'This lake’s outline isn’t detailed enough to snap to. Trace the hazard as a line instead.';
    case 'tap_off_shore':
      return 'That wasn’t close enough to the shore. Click nearer the edge of the lake — anywhere within a few hundred meters of it.';
    case 'different_rings':
      return 'Those two points are on different shorelines — an island and the main shore, or two separate parts of this lake. Pick two ends of the same stretch.';
    case 'degenerate_arc':
      return 'Both ends are at the same spot on the shore. Pick two a little further apart, or mark a spot instead.';
    case 'unusable_band':
      // Names the two escapes that actually work, because the common cause is a band wide enough to
      // seal a narrow neck, or both sides of a point. Narrowing fixes it at the same two ends, which
      // is why the width is named first — and it stays adjustable while this message is on screen.
      return 'Couldn’t make a clean band along that stretch of shore — it closes on itself. Make it narrower with −, or pick two ends with more shore between them.';
  }
}
