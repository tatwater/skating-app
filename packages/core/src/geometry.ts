/**
 * Pure geospatial geometry helpers (D5/D36) — the math behind dedup, viewport, and
 * proximity queries. Kept framework-free in `@skating/core` so it's unit-testable in
 * isolation and reusable from a Convex query later (Turf is pure JS; no `"use node"`).
 *
 * Coordinate conventions:
 *  - Domain points/boxes use `{ lat, lng }` / `{ minLat, … }`, matching the Convex
 *    `latLng` / `bbox` validators.
 *  - GeoJSON geometries use `[lng, lat]` positions (the spec order) — these helpers do
 *    the conversion so callers never juggle axis order.
 */

import area from '@turf/area';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import buffer from '@turf/buffer';
import { feature, featureCollection } from '@turf/helpers';
import intersect from '@turf/intersect';
import pointOnFeature from '@turf/point-on-feature';
import truncate from '@turf/truncate';
import union from '@turf/union';
import type { Feature, LineString, MultiPolygon, Point, Polygon, Position } from 'geojson';

/** A geographic point — mirrors the Convex `latLng` validator. */
export interface LatLng {
  lat: number;
  lng: number;
}

/**
 * **Two outlines this close, edge to edge, touch** — the corpus's one touching rule: a body's
 * touching neighbors (`bodyGeo`), an orphan bay's touching candidates, and the lake an orphan that
 * only touches it can be a landmark of (B01-7b). The stored outlines are simplified to about 5 m, so
 * two catalogs' shores that meet can stand a few meters to a few tens of meters apart.
 */
export const TOUCH_METERS = 30;

/** True when a coord's lat/lng are finite and within valid geographic ranges (D42 storage guard). */
export function isValidCoord(coord: LatLng): boolean {
  return (
    Number.isFinite(coord.lat) &&
    Number.isFinite(coord.lng) &&
    coord.lat >= -90 &&
    coord.lat <= 90 &&
    coord.lng >= -180 &&
    coord.lng <= 180
  );
}

/** An axis-aligned bounding box — mirrors the Convex `bbox` validator. */
export interface BBox {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
}

/**
 * Do two bounding boxes overlap (touching edges count)? The cheap prefilter before any
 * precise polygon test — and the intended basis for **viewport** queries: a water body
 * is "in view" when its `bbox` intersects the map viewport, NOT merely when its centroid
 * is inside (a large lake can fill the screen with its centroid off-screen). See D5.
 */
export function bboxIntersects(a: BBox, b: BBox): boolean {
  return (
    a.minLng <= b.maxLng && a.maxLng >= b.minLng && a.minLat <= b.maxLat && a.maxLat >= b.minLat
  );
}

/** The bounding box of a polygon / multipolygon / line — e.g. to fill `waterBodies.bbox`. */
export function polygonBBox(geom: Polygon | MultiPolygon | LineString): BBox {
  const positions: Position[] =
    geom.type === 'LineString'
      ? geom.coordinates
      : geom.type === 'Polygon'
        ? geom.coordinates.flat()
        : geom.coordinates.flat(2);

  let minLat = Number.POSITIVE_INFINITY;
  let minLng = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  // GeoJSON positions are always `[lng, lat, …]`; cast past noUncheckedIndexedAccess.
  for (const [lng, lat] of positions as [number, number][]) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  return { minLat, minLng, maxLat, maxLng };
}

/** Is a point inside a polygon / multipolygon? (A point on the boundary counts as inside.) */
export function pointInPolygon(point: LatLng, polygon: Polygon | MultiPolygon): boolean {
  return booleanPointInPolygon([point.lng, point.lat], polygon);
}

/** Mean Earth radius in meters (matches Turf's WGS84 mean radius). */
const EARTH_RADIUS_M = 6_371_008.8;
const DEG = Math.PI / 180;

/**
 * Great-circle (crow-flies) distance between two points in meters — the shared radius primitive
 * behind the Phase-04 90-min drive band (a uniform crow-flies fallback, since hosted ORS caps
 * isochrones at 60 min) and put-in clustering. Uses the haversine formula on the WGS84 mean radius,
 * which is exact enough at drive-time / lake scale and dependency-free.
 */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * DEG;
  const dLng = (b.lng - a.lng) * DEG;
  const lat1 = a.lat * DEG;
  const lat2 = b.lat * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * The point `distanceMeters` away from `origin` along `bearingDeg` (degrees clockwise from north) —
 * the **inverse** of the equirectangular projection `toLocalMeters` uses, so a point projected out and
 * measured back with `haversineMeters` round-trips to sub-1% at the sub-km scale this serves. Feeds the
 * Phase 09b on-ice directional projection (walk the skater's course forward, test each step against a
 * hazard footprint); dependency-free, matching the rest of this file's flat-earth-around-the-point math.
 */
export function destinationPoint(
  origin: LatLng,
  bearingDeg: number,
  distanceMeters: number,
): LatLng {
  const bearing = bearingDeg * DEG;
  const east = distanceMeters * Math.sin(bearing);
  const north = distanceMeters * Math.cos(bearing);
  return {
    lat: origin.lat + north / (EARTH_RADIUS_M * DEG),
    lng: origin.lng + east / (EARTH_RADIUS_M * Math.cos(origin.lat * DEG) * DEG),
  };
}

/**
 * The bearing from `origin` to `target`, in degrees clockwise from north, normalized to `[0, 360)` —
 * the **inverse of `destinationPoint`**, and the primitive A06d's compass-side put-in labels
 * ("North launch") derive from.
 *
 * Flat-earth around the origin, matching `destinationPoint` and `toLocalMeters` rather than the
 * great-circle initial bearing, and that consistency is the point: at the sub-kilometer scale this
 * serves (a launch off a lake's interior point) the two differ by far less than the uncertainty in
 * where the "center" of a lake even is, while a mixed pair would not round-trip.
 *
 * Returns `0` for coincident points — arbitrary, but a label has to say something, and "N" is the
 * conventional degenerate answer rather than a `NaN` from `atan2(0, 0)`.
 */
export function bearingDegrees(origin: LatLng, target: LatLng): number {
  const east = (target.lng - origin.lng) * Math.cos(origin.lat * DEG);
  const north = target.lat - origin.lat;
  if (east === 0 && north === 0) return 0;
  return (((Math.atan2(east, north) / DEG) % 360) + 360) % 360;
}

/**
 * Project a GeoJSON `[lng, lat]` position into local meters relative to `origin`
 * (equirectangular / flat-earth around the origin). Exact enough at lake / parking-lot
 * scale — sub-1% distance error out to several km, far tighter than the ~300 m buffer this
 * feeds — and dependency-free, so `distanceToPolygonMeters` doesn't pull a new Turf module.
 */
function toLocalMeters([lng, lat]: readonly [number, number], origin: LatLng): [number, number] {
  return [
    (lng - origin.lng) * DEG * EARTH_RADIUS_M * Math.cos(origin.lat * DEG),
    (lat - origin.lat) * DEG * EARTH_RADIUS_M,
  ];
}

/** Distance from `(px,py)` to segment `a–b`, all in local meters. Handles a zero-length edge. */
function segmentDistanceMeters(
  px: number,
  py: number,
  [ax, ay]: [number, number],
  [bx, by]: [number, number],
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Distance in meters from `point` to the nearest edge of `polygon` — **`0` when the point is
 * inside** (boundary counts as inside, per `pointInPolygon`). The proximity primitive behind
 * offline body auto-select (§6.2), the map-open "you're at this lake" framing, and Phase 09a hazard
 * binding: a skater standing in the parking lot is *near* the lake though not *on* it, so a plain
 * `pointInPolygon` would miss them.
 *
 * Uses a local equirectangular projection around the query point (see `toLocalMeters`), so it's
 * pure/dependency-free and accurate far beyond the buffer distances that consume it.
 */
export function distanceToPolygonMeters(point: LatLng, polygon: Polygon | MultiPolygon): number {
  if (pointInPolygon(point, polygon)) return 0;
  return distanceToShorelineMeters(point, polygon);
}

/**
 * Distance in meters from `point` to the nearest **edge** of `polygon`, whichever side of it the
 * point is on — the "how far from the bank" a skater on the ice means (A10's `near_shore`), where
 * `distanceToPolygonMeters` answers "how far from the water" and is 0 for everyone on it. Every
 * ring counts, islands included: an island's shore is a shore.
 */
export function distanceToShorelineMeters(point: LatLng, polygon: Polygon | MultiPolygon): number {
  const rings = polygonRings(polygon);
  let min = Number.POSITIVE_INFINITY;
  for (const ring of rings) {
    const local = (ring as [number, number][]).map((c) => toLocalMeters(c, point));
    for (let i = 0; i + 1 < local.length; i++) {
      const d = segmentDistanceMeters(
        0,
        0,
        local[i] as [number, number],
        local[i + 1] as [number, number],
      );
      if (d < min) min = d;
    }
  }
  return min;
}

/** Every ring of a polygon / multipolygon, outer and interior alike, as raw positions. */
function polygonRings(polygon: Polygon | MultiPolygon): Position[][] {
  return polygon.type === 'Polygon' ? polygon.coordinates : polygon.coordinates.flat(1);
}

/**
 * Minimum distance in meters between two polygons' **edges** — `0` when they overlap, touch or one
 * contains the other. The hazard-clustering primitive (A05c/D77): "are these the same ridge?" is asked
 * of *footprints*, never of centroids, because a `pressure_ridge` is a buffered LineString that often
 * spans a bay, and two ridges sharing 300 m of geometry can have centroids 400 m apart. Measuring
 * edge-to-edge makes the tolerance a **gap** rather than a radius, which is a far tighter claim on a
 * long feature than "their centers are within 80 m".
 *
 * Computed in two passes, because each catches a case the other misses:
 *
 * 1. **Every vertex of each polygon against the other polygon.** Exact for disjoint shapes — the
 *    closest approach of two disjoint polygons is always at a vertex of one against an edge of the
 *    other — and it returns `0` for containment, since `distanceToPolygonMeters` reports `0` inside.
 * 2. **A segment-crossing scan**, and only when pass 1 found a positive distance while the bounding
 *    boxes still overlap. That narrow case is real rather than theoretical: two buffered ridge bands
 *    crossing at right angles genuinely overlap while no vertex of either lies inside the other, and
 *    two crossing ridges are exactly what clustering should collapse. Skipped otherwise, because it
 *    is `O(n·m)` and the vertex passes have already answered.
 */
export function polygonDistanceMeters(
  a: Polygon | MultiPolygon,
  b: Polygon | MultiPolygon,
): number {
  let min = Number.POSITIVE_INFINITY;
  for (const [from, to] of [
    [a, b],
    [b, a],
  ] as const) {
    for (const ring of polygonRings(from)) {
      for (const [lng, lat] of ring as [number, number][]) {
        const d = distanceToPolygonMeters({ lat, lng }, to);
        // Nothing beats touching, and a hazard footprint has enough vertices that the early exit is
        // worth more than the branch costs.
        if (d === 0) return 0;
        if (d < min) min = d;
      }
    }
  }
  if (bboxIntersects(polygonBBox(a), polygonBBox(b)) && ringsCross(a, b)) return 0;
  return min;
}

/** A drawing as its paths: a spot is a path of one place, there and back. */
function pathsOf(geom: Point | LineString | Polygon | MultiPolygon): Position[][] {
  if (geom.type === 'Point') return [[geom.coordinates, geom.coordinates]];
  return geom.type === 'LineString' ? [geom.coordinates] : polygonRings(geom);
}

type Side = readonly [Position, Position];

const sidesOf = (paths: readonly Position[][]): Side[] =>
  paths.flatMap((path) => path.slice(1).map((to, i): Side => [path[i] as Position, to]));

const sideIn =
  (box: BBox) =>
  ([a, b]: Side): boolean => {
    const [ax, ay] = a as [number, number];
    const [bx, by] = b as [number, number];
    return (
      Math.max(ax, bx) >= box.minLng &&
      Math.min(ax, bx) <= box.maxLng &&
      Math.max(ay, by) >= box.minLat &&
      Math.min(ay, by) <= box.maxLat
    );
  };

function sidesWithin(p: Side, q: Side, meters: number, origin: LatLng): boolean {
  const [a, b, c, d] = [...p, ...q].map((at) => toLocalMeters(at as [number, number], origin)) as [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ];
  return (
    segmentsIntersect(a, b, c, d) ||
    segmentDistanceMeters(...a, c, d) <= meters ||
    segmentDistanceMeters(...b, c, d) <= meters ||
    segmentDistanceMeters(...c, a, b) <= meters ||
    segmentDistanceMeters(...d, a, b) <= meters
  );
}

/**
 * Is any of a drawing within `meters` of an area, or in it? What `polygonDistanceMeters` answers of two areas,
 * as a yes or no of a spot, a line or an area, and quick enough to ask of a lake's every hazard: no clipper,
 * and two sides are measured only when their boxes are that near.
 *
 * With no side of one that near a side of the other, each path is wholly in the area or wholly out of it, so
 * one place of it says which; and an area drawn right round the other is asked the same the other way about.
 */
export function withinMeters(
  drawn: Point | LineString | Polygon | MultiPolygon,
  meters: number,
  area: Polygon | MultiPolygon,
): boolean {
  const starts = (paths: readonly Position[][]): LatLng[] =>
    paths.flatMap(([at]) => (at ? [{ lng: at[0] as number, lat: at[1] as number }] : []));
  const paths = pathsOf(drawn);
  const rings = polygonRings(area);
  if (starts(paths).some((at) => pointInPolygon(at, area))) return true;
  if (
    (drawn.type === 'Polygon' || drawn.type === 'MultiPolygon') &&
    starts(rings).some((at) => pointInPolygon(at, drawn))
  ) {
    return true;
  }
  // Only the shore by the drawing and the drawing by the shore, and then only the shore by each side of it: a
  // hazard clipped to a big lake has thousands of sides, and a bay of it has thousands more.
  const reach = (positions: Position[]) =>
    sideIn(expandBBox(polygonBBox({ type: 'LineString', coordinates: positions }), meters));
  const near = sidesOf(rings).filter(reach(paths.flat()));
  return sidesOf(paths)
    .filter(reach(rings.flat()))
    .some((side) => {
      const [[lng, lat]] = side as [[number, number], Position];
      return near
        .filter(reach([...side]))
        .some((at) => sidesWithin(side, at, meters, { lat, lng }));
    });
}

/** Does any edge of `a` cross any edge of `b`? Raw lng/lat: crossing is topological (see `ringSelfIntersects`). */
function ringsCross(a: Polygon | MultiPolygon, b: Polygon | MultiPolygon): boolean {
  for (const ringA of polygonRings(a)) {
    for (let i = 0; i + 1 < ringA.length; i++) {
      for (const ringB of polygonRings(b)) {
        for (let j = 0; j + 1 < ringB.length; j++) {
          if (
            segmentsIntersect(
              ringA[i] as [number, number],
              ringA[i + 1] as [number, number],
              ringB[j] as [number, number],
              ringB[j + 1] as [number, number],
            )
          ) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

/**
 * The union of several polygons as one shape, or `null` if the clipper can't produce one.
 *
 * The consensus footprint (A05c / D80): overlapping duplicates of one hazard draw as a single outline
 * rather than as stacked halos. **Union specifically, never a MultiPolygon of the parts** — a fill
 * layer blends each part separately, so overlapping members would darken where they agree and show
 * seams where they meet, which reads as several hazards at exactly the moment we are saying there is
 * one.
 *
 * Truncated first for the reason `polygonIoU` and `clipFootprintToBody` both document: sub-epsilon
 * float noise makes the clipper choke on near-coincident edges, and near-coincident is precisely the
 * duplicate case this exists for.
 *
 * **`null` is a fail-open signal, not an error.** A caller that can't union must draw the members
 * individually — more outlines, never fewer. Silently dropping a hazard because a polygon operation
 * failed is the one outcome a safety layer cannot have (D3).
 */
export function polygonUnion(
  polygons: readonly (Polygon | MultiPolygon)[],
): Polygon | MultiPolygon | null {
  if (polygons.length === 0) return null;
  const first = polygons[0];
  if (!first) return null;
  if (polygons.length === 1) return first;
  try {
    const merged = union(
      featureCollection(polygons.map((p) => truncate(feature(p), { precision: 9 }))),
    );
    return merged ? merged.geometry : null;
  } catch {
    return null;
  }
}

/**
 * Grow a bounding box by `meters` on every side — the cheap prefilter that keeps clustering off the
 * expensive path. Two hazards can only be within a tolerance of each other if their boxes are, and a
 * box test is four comparisons against fields already stored on the row, where a footprint distance
 * is a buffer plus an `O(n·m)` scan.
 *
 * Longitude is widened using the box's **outermost** latitude (the one with the smallest cosine), so
 * the grown box is never narrower than the true one anywhere along its height. Erring wide is the
 * correct direction for a prefilter: a box that is too generous costs one exact test, a box that is
 * too tight silently drops a real match.
 */
export function expandBBox(box: BBox, meters: number): BBox {
  const latPad = meters / (EARTH_RADIUS_M * DEG);
  const worstLat = Math.min(89, Math.max(Math.abs(box.minLat), Math.abs(box.maxLat)));
  const lngPad = latPad / Math.cos(worstLat * DEG);
  return {
    minLat: box.minLat - latPad,
    maxLat: box.maxLat + latPad,
    minLng: box.minLng - lngPad,
    maxLng: box.maxLng + lngPad,
  };
}

/**
 * Is `point` inside `polygon` **or within `bufferMeters` of it** — a tunable parking/approach
 * radius so opening the app offline from the car still resolves the lake (S1: access/put-ins are a
 * dominant concern). Convenience over `distanceToPolygonMeters`; rank multiple hits by that distance.
 */
export function pointNearPolygon(
  point: LatLng,
  polygon: Polygon | MultiPolygon,
  bufferMeters: number,
): boolean {
  return distanceToPolygonMeters(point, polygon) <= bufferMeters;
}

/** A body considered for point→lake resolution: an opaque `ref` + the geometry to test against. */
export interface BodyCandidate<T> {
  ref: T;
  polygon: Polygon | MultiPolygon;
  surfaceAreaSqM: number;
}

/**
 * Resolve a GPS point to the lake it's on / nearest to, within `bufferMeters` — the shared ranker
 * behind offline auto-select (mobile, over the on-device body cache) and the flush-time coord→body
 * resolver (Convex, over geospatially-nearby bodies). Ranks by distance ascending (a point *inside*
 * a polygon is distance 0), tie-breaking on **smaller area** so a nested inlet / small lake wins
 * over the big body it sits within (most specific). Returns `null` when nothing is within the
 * buffer. Kept pure so both callers share one contract and it's unit-testable.
 */
export function nearestBodyForPoint<T>(
  point: LatLng,
  candidates: readonly BodyCandidate<T>[],
  bufferMeters: number,
): T | null {
  let best: { ref: T; distance: number; area: number } | null = null;
  for (const c of candidates) {
    const distance = distanceToPolygonMeters(point, c.polygon);
    if (distance > bufferMeters) continue;
    if (
      best === null ||
      distance < best.distance ||
      (distance === best.distance && c.surfaceAreaSqM < best.area)
    ) {
      best = { ref: c.ref, distance, area: c.surfaceAreaSqM };
    }
  }
  return best?.ref ?? null;
}

/**
 * **Every** candidate covering `point`, largest area first — the resolver for placing a whole
 * *survey*, as against `nearestBodyForPoint`'s job of placing a single *reading*.
 *
 * The two want opposite tie-breaks and that is the whole reason this exists separately. A GPS sample
 * inside both a bay and its parent lake belongs to the bay: the most specific body is the one the
 * skater is standing on, so `nearestBodyForPoint` picks smallest-area and is right to. A bathymetric
 * survey's deepest sounding inside both belongs to the **lake**: the survey covers the whole basin,
 * and the deepest point of a lake very often falls in one of its bays. Ranking that smallest-first
 * attributed all 75,416 acres of Moosehead Lake's soundings to North Bay (1,240 acres) — the survey
 * placed on 1.6% of the water it actually measured, with nothing thrown and nothing logged.
 *
 * So this returns the **chain**, not a winner. The caller decides which end of it to take, and can
 * use the rest: a lake's contours belong to the lake *and* to every bay drawn inside it, because a
 * skater on the bay is on the lake.
 *
 * `bufferMeters` is measured the same way `nearestBodyForPoint` measures it — 0 means "the point must
 * be inside" — and bodies reached only via the buffer are ordered after every body that truly
 * contains the point, since containment is a stronger claim than proximity.
 */
export function bodiesCoveringPoint<T>(
  point: LatLng,
  candidates: readonly BodyCandidate<T>[],
  bufferMeters: number,
): { ref: T; surfaceAreaSqM: number; distance: number }[] {
  const hits: { ref: T; surfaceAreaSqM: number; distance: number }[] = [];
  for (const c of candidates) {
    const distance = distanceToPolygonMeters(point, c.polygon);
    if (distance > bufferMeters) continue;
    hits.push({ ref: c.ref, surfaceAreaSqM: c.surfaceAreaSqM, distance });
  }
  // Containment first (distance 0 sorts ahead of anything reached by the buffer), then largest area.
  return hits.sort((a, b) => a.distance - b.distance || b.surfaceAreaSqM - a.surfaceAreaSqM);
}

/**
 * What share of a survey's own measurements fall inside this polygon — in `[0, 1]`.
 *
 * **The test for "is this body the lake that was surveyed?", and it replaced an area comparison that
 * could not answer the question.** The obvious approach is to measure the survey's footprint and
 * compare it to the body's area, and it fails on real data in both directions:
 *
 * - Soundings are a *sample of the interior*, so any footprint derived from them — a hull, a bbox —
 *   systematically **under**-states the lake, worst where the survey is sparsest. Spencer Pond's
 *   soundings hull to 54 m², which made a correct match look like a 1,159× error.
 * - Some source keys are junk buckets rather than lakes. Two Maine MIDAS ids hold 30% of the state's
 *   soundings in clouds spanning 348 km, which **over**-states by five orders of magnitude.
 *
 * Containment is immune to both, because it never asks how big anything is. A sparse survey of the
 * right lake is near 1 however few points it has; a survey of the pond next door is near 0 however
 * many; and a cloud spread over half a state is near 0 against every candidate, which is the correct
 * answer for a key that is not a lake.
 *
 * It also subsumes the bay problem. Moosehead Lake's soundings are ~1 inside Moosehead and ~0.02
 * inside North Bay, so ranking by containment picks the lake — where ranking by area had to *assume*
 * bigger-is-righter, and ranking by distance picked the bay.
 *
 * Returns 0 for an empty sample, which callers must read as "unknown" rather than "no overlap".
 */
export function containedFraction(
  points: readonly LatLng[],
  polygon: Polygon | MultiPolygon,
): number {
  if (points.length === 0) return 0;
  let inside = 0;
  for (const p of points) if (pointInPolygon(p, polygon)) inside += 1;
  return inside / points.length;
}

/**
 * A representative point *guaranteed to lie on the water body's surface* (Turf
 * `pointOnFeature`) — the **on-water** point stored as `waterBodies.centroid` (D48).
 *
 * NOT the area centroid: the centroid of a crescent / horseshoe / ring-shaped lake can
 * land on dry land in the concavity, which would break both the geospatial point index
 * and D20's "fit the map to this lake." `pointOnFeature` always returns a point within the
 * polygon (in the area of a Polygon, on one of the parts of a MultiPolygon), so a skater
 * tapping the map or a "nearest body" query never resolves to a point off the water.
 *
 * **MultiPolygon:** the point lands on *one* component. That's fine for the point index
 * because the map's viewport reads (the cell walk behind `mapTiles.mapTile`) key off **bbox
 * intersection** — the stored `bbox` spans every component, so a viewport near any part
 * returns the body. The single point is representative/framing only; a future
 * nearest-point query over multipart bodies would want per-component points (not needed now).
 *
 * **Throws** on degenerate geometry (a collapsed ring `pointOnFeature` can't place a point
 * on). The Convex `create` path only sees validator-checked shapes, but the OSM ETL sees raw
 * data — it must guard **per feature** (log + skip) so one bad polygon can't abort the batch.
 */
export function representativePoint(geom: Polygon | MultiPolygon): LatLng {
  // GeoJSON positions are `[lng, lat]`; cast past noUncheckedIndexedAccess.
  const [lng, lat] = pointOnFeature(feature(geom)).geometry.coordinates as [number, number];
  return { lat, lng };
}

/** Surface area of a water body's polygon in square meters (geodesic; wraps `@turf/area`). */
export function surfaceAreaSqM(geom: Polygon | MultiPolygon): number {
  return area(feature(geom));
}

/**
 * Intersection-over-union of two polygons, in `[0, 1]` (`0` = disjoint, `1` = identical).
 * The dedup similarity metric for area-like water bodies (D36). Uses geodesic areas, so
 * the ratio is projection-independent; union area comes from inclusion–exclusion
 * (`area(A) + area(B) − area(A∩B)`), avoiding a separate, failure-prone union call.
 *
 * Coordinates are truncated to ~9 decimals (~0.1 mm) first: sub-epsilon float noise
 * (e.g. `0.01` vs `0.010000000000000002`) makes the polygon clipper choke on
 * near-coincident edges with an "unable to complete output ring" error — and
 * near-coincident is *exactly* the near-duplicate case dedup exists to catch (D36).
 */
export function polygonIoU(a: Polygon | MultiPolygon, b: Polygon | MultiPolygon): number {
  const fa = truncate(feature(a), { precision: 9 });
  const fb = truncate(feature(b), { precision: 9 });
  const shared = intersect(featureCollection([fa, fb]));
  const sharedArea = shared ? area(shared) : 0;
  if (sharedArea === 0) return 0;
  return sharedArea / (area(fa) + area(fb) - sharedArea);
}

/** A ring clipped to a box (Sutherland–Hodgman, one box edge at a time); closed, or `null`. */
export function clipRingToBox(ring: readonly Position[], box: BBox): Position[] | null {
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
  const first = ring[0];
  const last = ring[ring.length - 1];
  const closed =
    ring.length > 1 &&
    first !== undefined &&
    last !== undefined &&
    first[0] === last[0] &&
    first[1] === last[1];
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
 * **The window a clip of `inner` needs** — its box grown by half its span (and a hair) on every side,
 * so `inner` lies strictly inside it and its intersection with any outline equals its intersection
 * with that outline narrowed to the window ({@link outlineInBox}).
 */
export function clipWindowOf(inner: BBox): BBox {
  const padLat = (inner.maxLat - inner.minLat) / 2 + 1e-6;
  const padLng = (inner.maxLng - inner.minLng) / 2 + 1e-6;
  return {
    minLat: inner.minLat - padLat,
    maxLat: inner.maxLat + padLat,
    minLng: inner.minLng - padLng,
    maxLng: inner.maxLng + padLng,
  };
}

/**
 * **A large outline narrowed to a window** — each ring clipped to it, a part whose outer ring misses
 * it dropped (a ring that holds the whole window clips to the window itself, so a window far out on
 * open water stays water). For the clipper: a shape strictly inside the window meets the narrowed
 * outline exactly as it meets the whole one, at a fraction of the vertices — a bay against Lake
 * Winnipesaukee's 5,131 shore and 3,708 island vertices, say. `null` when nothing of it is in the
 * window. The window's cut edges are not shore: they are only ever compared against a shape that
 * stays clear of them.
 */
export function outlineInBox(outline: Polygon | MultiPolygon, box: BBox): MultiPolygon | null {
  const parts = outline.type === 'Polygon' ? [outline.coordinates] : outline.coordinates;
  const kept: Position[][][] = [];
  for (const rings of parts) {
    const outer = rings[0] === undefined ? null : clipRingToBox(rings[0], box);
    if (outer === null) continue;
    const holes = rings
      .slice(1)
      .map((ring) => clipRingToBox(ring, box))
      .filter((ring): ring is Position[] => ring !== null);
    kept.push([outer, ...holes]);
  }
  return kept.length === 0 ? null : { type: 'MultiPolygon', coordinates: kept };
}

/**
 * `outer` narrowed to what a clip of `inner` can meet ({@link clipWindowOf}), or `outer` itself
 * where narrowing saves nothing (it already fits the window) — the cheap half of every clip of a
 * bay-sized shape against a whole lake. `null`: nothing of `outer` is near `inner`.
 */
export function outlineNear(
  outer: Polygon | MultiPolygon,
  inner: Polygon | MultiPolygon,
): Polygon | MultiPolygon | null {
  const window = clipWindowOf(polygonBBox(inner));
  const box = polygonBBox(outer);
  const inside =
    box.minLat >= window.minLat &&
    box.maxLat <= window.maxLat &&
    box.minLng >= window.minLng &&
    box.maxLng <= window.maxLng;
  if (inside) return outer;
  if (!bboxIntersects(box, window)) return null;
  return outlineInBox(outer, window);
}

/**
 * The fraction of `inner`'s area that lies inside `outer`, in `[0, 1]` — "does this shape cover
 * that one", where `polygonIoU` asks "are these the same shape". Geodesic, and truncated first for
 * the clipper's sake (see `polygonIoU`). `0` for an `inner` with no area. Throws when the clipper
 * does: a caller deciding whether to *skip* a warning must read a throw as "not covered".
 */
export function coveredFraction(
  inner: Polygon | MultiPolygon,
  outer: Polygon | MultiPolygon,
): number {
  const fi = truncate(feature(inner), { precision: 9 });
  const innerArea = area(fi);
  if (innerArea === 0) return 0;
  const shared = (against: Polygon | MultiPolygon) =>
    intersect(featureCollection([fi, truncate(feature(against), { precision: 9 })]));
  // `outer` narrowed to `inner`'s window first (a bay against its whole lake, B01-7c); the window's
  // cut edges are the clipper's to choke on, so a throw there measures against the whole outline.
  const near = outlineNear(outer, inner);
  if (near === null) return 0;
  let met: ReturnType<typeof shared>;
  try {
    met = shared(near);
  } catch (err) {
    if (near === outer) throw err;
    met = shared(outer);
  }
  return met ? Math.min(1, area(met) / innerArea) : 0;
}

/**
 * Ramer–Douglas–Peucker: drop the points of a path that lie within `toleranceMeters` of the line
 * their neighbors already describe. Endpoints are always kept.
 *
 * Written for the A05b shore band, where the input is a section of an OSM shoreline — arbitrarily
 * detailed, and detail is exactly what a hazard footprint must not claim to have. The tolerance is
 * chosen by the caller against the uncertainty it is already declaring: keeping shoreline vertices
 * finer than the band's own half-width is storing precision the hazard does not have, and paying
 * `HAZARD_MAX_VERTICES` for it.
 *
 * Projected once around the first point (see `toLocalMeters`) rather than per recursion — at the scale
 * of one lake's shoreline the flat-earth error is far below any tolerance worth simplifying to.
 */
export function simplifyPath(points: readonly LatLng[], toleranceMeters: number): LatLng[] {
  if (points.length < 3 || toleranceMeters <= 0) return [...points];
  const origin = points[0] as LatLng;
  const local = points.map((p) => toLocalMeters([p.lng, p.lat], origin));
  const keep = endsOnly(points.length);
  keepBeyond(local, keep, 0, points.length - 1, toleranceMeters);
  return points.filter((_, i) => keep[i]);
}

const endsOnly = (length: number): boolean[] =>
  Array.from({ length }, (_, i) => i === 0 || i === length - 1);

/** The point between `start` and `end` farthest from the line that joins them, or -1 for none past `beyond`. */
function farthestBetween(
  local: readonly [number, number][],
  start: number,
  end: number,
  beyond: number,
): number {
  let farthest = -1;
  let farthestDistance = beyond;
  for (let i = start + 1; i < end; i++) {
    const [px, py] = local[i] as [number, number];
    const d = segmentDistanceMeters(
      px,
      py,
      local[start] as [number, number],
      local[end] as [number, number],
    );
    if (d > farthestDistance) {
      farthestDistance = d;
      farthest = i;
    }
  }
  return farthest;
}

/** Marks what has to be kept between two kept points, for all that's left out to lie within the tolerance. */
function keepBeyond(
  local: readonly [number, number][],
  keep: boolean[],
  from: number,
  to: number,
  toleranceMeters: number,
): void {
  // Explicit stack rather than recursion: a shoreline arc can be thousands of points, and the
  // worst-case recursion depth of RDP is its length.
  const stack: [number, number][] = [[from, to]];
  while (stack.length > 0) {
    const [start, end] = stack.pop() as [number, number];
    const farthest = farthestBetween(local, start, end, toleranceMeters);
    if (farthest === -1) continue;
    keep[farthest] = true;
    stack.push([start, farthest], [farthest, end]);
  }
}

/**
 * {@link simplifyPath} for a closed ring that has to stay one: **it never comes back crossing itself**, unless
 * the ring it was given does. Leaving points out can lay one bank of a narrow bay, or of a neck, across the
 * other, though every point is within the tolerance. Where that happens the farthest point left out of each
 * edge that crosses is put back, until none does. Closed on return, whether or not it came closed.
 *
 * One of more than `maxPoints` is of no use to the caller, and comes back as it is, crossings and all.
 */
export function simplifyUncrossed(
  ring: readonly Position[],
  toleranceMeters: number,
  maxPoints: number,
): Position[] {
  const [lng = 0, lat = 0] = ring[0] ?? [];
  const local = ring.map((at) => toLocalMeters(at as [number, number], { lat, lng }));
  const keep = endsOnly(ring.length);
  keepBeyond(local, keep, 0, ring.length - 1, toleranceMeters);
  for (;;) {
    const kept = keep.flatMap((on, i) => (on ? [i] : []));
    const out = kept.map((i) => ring[i] as Position);
    const [first, last] = [out[0], out[out.length - 1]];
    if (first && last && (first[0] !== last[0] || first[1] !== last[1])) out.push(first);
    if (out.length > maxPoints) return out;
    let putBack = false;
    for (const edge of new Set([...crossings(out)].flat())) {
      const start = kept[edge] as number;
      // The edge that closes an open ring has nothing left out of it.
      const end = kept[edge + 1] ?? start;
      const farthest = farthestBetween(local, start, end, -1);
      if (farthest === -1) continue;
      keep[farthest] = true;
      keepBeyond(local, keep, start, farthest, toleranceMeters);
      keepBeyond(local, keep, farthest, end, toleranceMeters);
      putBack = true;
    }
    if (!putBack) return out;
  }
}

/**
 * Does a closed ring cross itself?
 *
 * Written for hazard polygon authoring (A05b): a ring tapped out on a phone can easily come back as a
 * bowtie, and a bowtie's buffered footprint is not a statement about where the hazard is — it is two
 * lobes joined at a point nobody stood on. terra-draw prevents this on web; the tap-to-place path on
 * mobile has no such engine, and the server has no client at all it can trust, so the predicate has to
 * live somewhere both can call.
 *
 * Tested in raw lng/lat rather than a local projection on purpose: self-intersection is a
 * **topological** property, and at lake scale the planar approximation cannot flip a crossing into a
 * non-crossing. Projecting first would cost accuracy nowhere and a dependency somewhere.
 *
 * Adjacent segments share an endpoint by construction — including the closing pair — so they are
 * skipped rather than reported as touching. Collinear overlap *is* reported: a ring that doubles back
 * along its own edge encloses no area there and is the same lie as a crossing.
 */
export function ringSelfIntersects(ring: readonly Position[]): boolean {
  return !crossings(ring).next().done;
}

/** Each pair of a closed ring's edges that meet, by the corner each starts at ({@link ringSelfIntersects}). */
function* crossings(ring: readonly Position[]): Generator<[number, number], void> {
  // A ring is closed, so its last position repeats its first; the segment list is one shorter.
  const n = ring.length - 1;
  if (n < 3) return;
  // Each corner's numbers alone, to pass over the pairs that are nowhere near each other: on a long
  // shoreline that is nearly all of them, and there are tens of thousands.
  const xs = ring.map((at) => at[0] as number);
  const ys = ring.map((at) => at[1] as number);
  const apart = (of: number[], i: number, j: number): boolean => {
    const a = of[i] as number;
    const b = of[i + 1] as number;
    const c = of[j] as number;
    const d = of[j + 1] as number;
    return (c < a && d < a && c < b && d < b) || (c > a && d > a && c > b && d > b);
  };
  for (let i = 0; i < n; i++) {
    // Start at i+2: segment i and i+1 share a vertex legitimately.
    for (let j = i + 2; j < n; j++) {
      // The first and last segments also share a vertex (the ring's closure point).
      if (i === 0 && j === n - 1) continue;
      if (apart(xs, i, j) || apart(ys, i, j)) continue;
      if (
        segmentsIntersect(
          ring[i] as [number, number],
          ring[i + 1] as [number, number],
          ring[j] as [number, number],
          ring[j + 1] as [number, number],
        )
      ) {
        yield [i, j];
      }
    }
  }
}

/** Twice the signed area of triangle `o→a→b`; sign gives which side of `o→a` the point `b` is on. */
function orient(
  [ox, oy]: readonly [number, number],
  [ax, ay]: readonly [number, number],
  [bx, by]: readonly [number, number],
): number {
  return (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);
}

/** Is collinear point `q` within the bounding box of segment `p–r`? */
function withinSegmentBox(
  [px, py]: readonly [number, number],
  [qx, qy]: readonly [number, number],
  [rx, ry]: readonly [number, number],
): boolean {
  return (
    qx >= Math.min(px, rx) &&
    qx <= Math.max(px, rx) &&
    qy >= Math.min(py, ry) &&
    qy <= Math.max(py, ry)
  );
}

/**
 * Do segments `p1–p2` and `p3–p4` share any point? (CLRS, including the collinear-touch cases.)
 * Plain 2-D on `[lng, lat]` — a topological test, fine at any lake's scale (see `ringSelfIntersects`).
 */
export function segmentsIntersect(
  p1: readonly [number, number],
  p2: readonly [number, number],
  p3: readonly [number, number],
  p4: readonly [number, number],
): boolean {
  const d1 = orient(p3, p4, p1);
  const d2 = orient(p3, p4, p2);
  const d3 = orient(p1, p2, p3);
  const d4 = orient(p1, p2, p4);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  if (d1 === 0 && withinSegmentBox(p3, p1, p4)) return true;
  if (d2 === 0 && withinSegmentBox(p3, p2, p4)) return true;
  if (d3 === 0 && withinSegmentBox(p1, p3, p2)) return true;
  if (d4 === 0 && withinSegmentBox(p1, p4, p2)) return true;
  return false;
}

/**
 * Similarity of two lines by buffering each to `bufferMeters` and taking the IoU of the
 * resulting ribbons. Rivers/reaches are compared this way rather than by raw IoU (D36):
 * two stretches of the same river overlap as buffered corridors even though the
 * center-lines never coincide exactly. Requires valid, distinct-point lines — `buffer`
 * throws on a degenerate line rather than returning empty, so no undefined-guard needed.
 */
export function bufferedLineOverlap(a: LineString, b: LineString, bufferMeters: number): number {
  const ribbonA = buffer(feature(a), bufferMeters, { units: 'meters' }) as Feature<
    Polygon | MultiPolygon
  >;
  const ribbonB = buffer(feature(b), bufferMeters, { units: 'meters' }) as Feature<
    Polygon | MultiPolygon
  >;
  return polygonIoU(ribbonA.geometry, ribbonB.geometry);
}

/**
 * An evenly-spaced sample of a path's positions, always including both endpoints — the bounded
 * input behind every "which places did this track cross" question (`resolveTrackToBodies`,
 * `resolveTrackSubAreas`). A skate can cross from a lake into its channel and back; testing a
 * bounded number of points catches that without walking a 3,000-point path against every candidate
 * polygon. Shared so the ingest stamp and the re-stamp job sample the same points and cannot
 * disagree about what a track touched.
 */
export function samplePath(path: LineString, count: number): LatLng[] {
  const coords = path.coordinates;
  if (coords.length <= count) {
    return coords.map(([lng, lat]) => ({ lat: lat as number, lng: lng as number }));
  }
  const step = (coords.length - 1) / (count - 1);
  return Array.from({ length: count }, (_, i) => {
    const [lng, lat] = coords[Math.round(i * step)] as number[];
    return { lat: lat as number, lng: lng as number };
  });
}
