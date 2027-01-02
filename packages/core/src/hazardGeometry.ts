/**
 * Hazard geometry (D51) — the authoring primitive per type, its default size, and the footprint math
 * that feeds rendering, bbox indexing and proximity alerts.
 *
 * The D51 thesis: **most people cannot hand-draw an accurately shaped blob on a phone from what they
 * see on the ice**, so the drawing primitive matches the hazard's real-world shape — which happens to
 * also be what a human can produce accurately. Blobs get a point + adjustable radius; ridges and cracks
 * are genuinely linear, so they get a polyline with an uncertainty half-width.
 *
 * Every footprint here is deliberately **fuzzy** (D3): a hazard renders as a soft buffered halo with
 * advisory copy ("reported *around here*"), never a crisp surveyed boundary. Imprecision is the honest
 * message, not a bug — and `bufferMeters`/`radiusMeters` are what let us render it honestly rather than
 * drawing a zero-width line that implies survey precision we don't have.
 */

import area from '@turf/area';
import buffer from '@turf/buffer';
import { feature, featureCollection, point } from '@turf/helpers';
import intersect from '@turf/intersect';
import truncate from '@turf/truncate';
import type { Feature, LineString, MultiPolygon, Point, Polygon, Position } from 'geojson';
import {
  type BBox,
  bboxIntersects,
  distanceToPolygonMeters,
  haversineMeters,
  isValidCoord,
  type LatLng,
  pointInPolygon,
  polygonBBox,
  representativePoint,
  ringSelfIntersects,
  withinMeters,
} from './geometry';
import { isStrictlyInside } from './lakeGeometry';
import { paddedBoxOf, shoreNear } from './outlineCrop';
import type { HazardType } from './types';

/** The authoring primitive (D51). */
export type HazardGeometryKind = 'point_radius' | 'line' | 'polygon';

/** A hazard's spatial definition, as stored. */
export interface HazardShape {
  geometryKind: HazardGeometryKind;
  geometry: Point | LineString | Polygon | MultiPolygon;
  /** Set when `geometryKind === 'point_radius'`. */
  radiusMeters?: number;
  /** Set for line/polygon — the uncertainty half-width. */
  bufferMeters?: number;
}

/**
 * The primitive each type defaults to (D51).
 *
 * Only three types are linear, and they're linear in reality: a pressure ridge, an ice heave and a
 * working crack are all lines on the ice. Everything else is a blob, a hole or a zone, which a circle
 * describes at least as well as a hand-drawn shape would — and far more accurately in practice.
 */
export const HAZARD_DEFAULT_GEOMETRY_KIND: Record<HazardType, HazardGeometryKind> = {
  pressure_ridge: 'line',
  ice_heave: 'line',
  wet_crack: 'line',

  open_water: 'point_radius',
  thin_ice: 'point_radius',
  overflow_slush: 'point_radius',
  drain_hole: 'point_radius',
  wind_hole: 'point_radius',
  slush_hole: 'point_radius',
  thawed_rotten: 'point_radius',
  ridge_crossing: 'point_radius',
  drilled_hole: 'point_radius',
  shell_area: 'point_radius',
  air_pockets: 'point_radius',
  spring_current: 'point_radius',
  gas_hole: 'point_radius',
  reef_hole: 'point_radius',
};

/**
 * Starting radius for point+radius hazards, in meters — tunable in Phase 07 (D49), adjustable by the
 * skater at capture time with steppers.
 *
 * Sized by what the thing physically is (research §2): an auger hole is a few meters, a thaw-rotten
 * *zone* or a thin-ice area is tens of meters. Starting near the truth matters more on mobile than
 * anywhere else, because on the ice the default is what most people will actually ship — the adjust
 * step is optional by design (two taps to a committable hazard).
 */
export const HAZARD_DEFAULT_RADIUS_M: Record<HazardType, number> = {
  // Small, man-made or point-source holes.
  drilled_hole: 5,
  drain_hole: 10,
  gas_hole: 10,
  wind_hole: 15,
  slush_hole: 15,
  // A crossing is a specific spot you aim for, so it wants to be tight — but not so tight it implies
  // survey precision about where the safe line is (D3).
  ridge_crossing: 15,
  // Natural features tied to a bathymetric feature.
  reef_hole: 25,
  spring_current: 30,
  // Areas and zones.
  open_water: 40,
  overflow_slush: 40,
  shell_area: 40,
  // A field of pockets rather than one: sized like shell ice, the other area of ice over air.
  air_pockets: 40,
  thin_ice: 50,
  // A thaw-rotten area is the largest default: it's a condition of the sheet, not a spot, and it is
  // the #1 fatality cause — under-drawing it is the dangerous direction of error.
  thawed_rotten: 60,

  // Linear types keep a default for the case where a skater opts into point+radius anyway.
  pressure_ridge: 25,
  ice_heave: 20,
  wet_crack: 10,
};

/**
 * Uncertainty half-width for linear hazards, in meters.
 *
 * A folded pressure ridge is loose plates 1–15 ft on *each* side with a deep puddle down the middle
 * (research §2) — several meters of genuine width plus GPS and eyeball error, so its band is wide. A
 * hairline tectonic crack is centimeters wide; its band is mostly just positional uncertainty. Drawing
 * both as the same zero-width polyline would be a lie in opposite directions.
 */
export const HAZARD_DEFAULT_BUFFER_M: Record<HazardType, number> = {
  pressure_ridge: 15,
  ice_heave: 12,
  wet_crack: 4,

  // Non-linear types only reach these if a skater opts into a polyline/polygon for them.
  open_water: 10,
  thin_ice: 10,
  overflow_slush: 10,
  drain_hole: 5,
  wind_hole: 5,
  slush_hole: 5,
  thawed_rotten: 15,
  ridge_crossing: 5,
  drilled_hole: 3,
  shell_area: 10,
  air_pockets: 10,
  spring_current: 10,
  gas_hole: 5,
  reef_hole: 10,
};

/** The default shape a freshly-picked type starts with — what "two taps to a valid hazard" relies on. */
export function defaultShapeForType(type: HazardType, at: LatLng): HazardShape {
  const geometryKind = HAZARD_DEFAULT_GEOMETRY_KIND[type];
  // A line needs at least two vertices, which a single GPS fix can't supply — so a type that *defaults*
  // to a line still starts as a circle at the skater's position and upgrades once they add vertices.
  // This is what keeps the two-tap guarantee true for ridges too.
  return {
    geometryKind: geometryKind === 'line' ? 'point_radius' : geometryKind,
    geometry: { type: 'Point', coordinates: [at.lng, at.lat] },
    radiusMeters: HAZARD_DEFAULT_RADIUS_M[type],
  };
}

/**
 * The hazard's rendered/queried footprint: the raw geometry grown by its radius or uncertainty buffer.
 *
 * This one polygon is the single source of truth for the halo the map draws, the bbox we index, and the
 * distance the proximity alert measures — so what a skater *sees* and what the app *warns about* can
 * never drift apart.
 */
export function hazardFootprint(shape: HazardShape): Polygon | MultiPolygon {
  const grownBy = footprintBufferMeters(shape);
  // Only an already-areal geometry may pass through ungrown. A Point or a LineString has no area, so
  // returning it here would hand a LineString to callers typed to receive a Polygon — and
  // `distanceToPolygonMeters` throws on one, which in a proximity watcher takes out the alerts for
  // *every* hazard on the lake, not just the bad row. Buffering unconditionally is the safe direction.
  if (
    grownBy <= 0 &&
    (shape.geometry.type === 'Polygon' || shape.geometry.type === 'MultiPolygon')
  ) {
    return shape.geometry;
  }
  const grown = buffer(feature(shape.geometry), Math.max(grownBy, MIN_FOOTPRINT_M), {
    units: 'meters',
  }) as Feature<Polygon | MultiPolygon>;
  return grown.geometry;
}

/**
 * Never render or query a zero-area footprint. A degenerate hazard would be invisible on the map and
 * un-hittable by proximity — it would exist in the database and nowhere else.
 */
const MIN_FOOTPRINT_M = 1;

function footprintBufferMeters(shape: HazardShape): number {
  if (shape.geometryKind === 'point_radius') return shape.radiusMeters ?? 0;
  return shape.bufferMeters ?? 0;
}

/**
 * The footprint of a hazard clipped to the water-body polygon it sits on — or `null` when clipping
 * either does nothing (the footprint is already wholly inside the body) or can't be done safely.
 *
 * Why clip (Phase 09b): a point+radius hazard dropped near shore buffers into a circle that spills
 * across land or into a neighboring lake, drawing a danger halo where there is no water to be in
 * danger on. Intersecting the footprint with the body confines the halo to the ice.
 *
 * **Never clips to empty.** A hazard is GPS-anchored on its body, so a truly-empty intersection means
 * bad *body* data (a coarse OSM outline that doesn't reach a real near-shore hazard), not a hazard off
 * the ice — and making a real hazard vanish is the one direction we never fail (D3). A disjoint or
 * failed clip returns `null`, and the caller keeps the honest unclipped footprint.
 *
 * Returns `null` too when nothing meaningful was removed, so the common "hazard well inside the lake"
 * case stores no polygon and keeps `hazardFootprint` as its single source — the clip is stored only
 * when it actually changes the shape.
 */
export function clipFootprintToBody(
  footprint: Polygon | MultiPolygon,
  body: Polygon | MultiPolygon,
): Polygon | MultiPolygon | null {
  return footprintOnBody(footprint, body).clipped;
}

/** The outer corners of a footprint, as places. */
function cornersOf(footprint: Polygon | MultiPolygon): LatLng[] {
  const parts = footprint.type === 'Polygon' ? [footprint.coordinates] : footprint.coordinates;
  return parts.flatMap(([outer = []]) =>
    outer.map(([lng, lat]) => ({ lat: lat as number, lng: lng as number })),
  );
}

/**
 * Whether any of a footprint is on the body's water. A clipper that fails says yes: a hazard is never
 * turned away for what couldn't be measured (D3).
 */
export function meetsBody(
  footprint: Polygon | MultiPolygon,
  body: Polygon | MultiPolygon,
): boolean {
  // A corner of it out on the water is answer enough, and most have one: laying one outline over the other
  // is the slowest thing filing a hazard does.
  try {
    const near = shoreNear(body, paddedBoxOf(footprint));
    const outline = near.kind === 'cropped' ? near.outline : body;
    if (near.kind === 'off') return false;
    if (area(footprint) > 0 && cornersOf(footprint).some((at) => isStrictlyInside(outline, at))) {
      return true;
    }
  } catch {
    // The whole answer has its own way to fail.
  }
  return footprintOnBody(footprint, body).meets;
}

/**
 * Whether any of a hazard is in a named bay, by what's drawn of it: **a ridge across the mouth is in the bay
 * and out on the lake both**, so it belongs in the bay's list wherever its middle is. Its stored box settles
 * most of them, and the rest are measured from what somebody drew, out to its width, which needs no footprint
 * grown. A clipped footprint is asked as well, as a pin that others are folded into is drawn as all of them.
 * What can't be measured is in it: a list one too long is the mistake to make (D3).
 */
export function touchesBay(
  hazard: {
    shape: HazardShape;
    /** As stored: round what's drawn of it ({@link hazardBbox}). */
    bbox: BBox;
    clippedFootprint?: Polygon | MultiPolygon;
  },
  bay: { polygon: Polygon | MultiPolygon; bbox: BBox },
): boolean {
  if (!bboxIntersects(hazard.bbox, bay.bbox)) return false;
  const { shape, clippedFootprint } = hazard;
  const { geometry } = shape;
  const areal = geometry.type === 'Polygon' || geometry.type === 'MultiPolygon';
  // The width it's drawn at (`hazardFootprint`).
  const width = Math.max(footprintBufferMeters(shape), areal ? 0 : MIN_FOOTPRINT_M);
  try {
    return (
      withinMeters(geometry, width, bay.polygon) ||
      (clippedFootprint !== undefined && withinMeters(clippedFootprint, 0, bay.polygon))
    );
  } catch {
    return true;
  }
}

/** The earth's mean radius as Turf has it, which grows a spot's circle ({@link hazardFootprint}). */
const EARTH_RADIUS_M = 6_371_008.8;

/**
 * The box round a spot's circle, the one `hazardFootprint` draws, without drawing it: growing a circle is most
 * of what filing a spot costs. `null` for a line, an area, or a spot with no size.
 */
export function spotBBox(shape: HazardShape): BBox | null {
  const radius = footprintBufferMeters(shape);
  if (shape.geometry.type !== 'Point' || !(radius >= MIN_FOOTPRINT_M)) return null;
  const [lng = 0, lat = 0] = shape.geometry.coordinates;
  const rad = Math.PI / 180;
  const turn = radius / EARTH_RADIUS_M;
  const dLat = turn / rad;
  const dLng = Math.atan2(Math.sin(turn), Math.cos(turn) * Math.cos(lat * rad)) / rad;
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}

/** Is a box all water: on the lake, with no shore anywhere in it or beside it? A failure to tell is a no. */
export function isOpenWater(box: BBox, body: Polygon | MultiPolygon): boolean {
  const { minLng: w, maxLng: e, minLat: s, maxLat: n } = box;
  const round: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ],
    ],
  };
  try {
    const near = shoreNear(body, paddedBoxOf(round));
    return near.kind === 'cropped' && near.allWater === true;
  } catch {
    return false;
  }
}

/**
 * Both answers from the one overlap: is any of this footprint on the water ({@link meetsBody}), and what
 * is left of it there when some isn't ({@link clipFootprintToBody}). Working the overlap out is nearly all
 * of what placing a drawing costs along a ragged shore, so whoever wants both asks here.
 */
export function footprintOnBody(
  footprint: Polygon | MultiPolygon,
  body: Polygon | MultiPolygon,
): { meets: boolean; clipped: Polygon | MultiPolygon | null } {
  // Only the outline near the footprint can change the answer (B07, `shoreNear`): a footprint
  // wholly off the water meets nothing, and any other is clipped against the few edges near it,
  // which give the same answer as the whole outline at a fraction of the cost on a large lake.
  let near: ReturnType<typeof shoreNear>;
  try {
    near = shoreNear(body, paddedBoxOf(footprint));
  } catch {
    near = { kind: 'whole' };
  }
  if (near.kind === 'off') return { meets: false, clipped: null };
  // No shore near it, as out on most of any lake: it's all on the water, and the clipper, which is most of
  // what filing a hazard costs, would only hand it back.
  if (near.kind === 'cropped' && near.allWater && area(footprint) > 0) {
    return { meets: true, clipped: null };
  }
  const outline = near.kind === 'cropped' ? near.outline : body;
  try {
    // Truncate first for the same reason `polygonIoU` does: sub-epsilon float noise makes the polygon
    // clipper choke on near-coincident shoreline edges — exactly the near-shore case this exists for.
    const fp = truncate(feature(footprint), { precision: 9 });
    const shared = intersect(featureCollection([fp, truncate(feature(outline), { precision: 9 })]));
    const sharedArea = shared === null ? 0 : area(shared);
    if (shared === null || !(sharedArea > 0)) return { meets: false, clipped: null };
    // Well inside the body: the intersection is (essentially) the footprint itself. Storing a re-noded
    // copy would only bloat the row and risk drift, so treat it as "no clip needed".
    const whole = sharedArea >= area(fp) * (1 - CLIP_SIGNIFICANCE);
    return { meets: true, clipped: whole ? null : shared.geometry };
  } catch {
    // A clipper failure must fail *open* — keep the full footprint rather than risk hiding a hazard.
    return { meets: true, clipped: null };
  }
}

/** Fractional area a clip must remove to be worth storing (0.5%) — below this the footprint is "inside". */
const CLIP_SIGNIFICANCE = 0.005;

/**
 * The bbox of a hazard's *footprint* (not its raw geometry) — what gets stored for prefiltering. When a
 * body-clipped footprint is supplied it wins, so the stored bbox matches the halo that's actually drawn.
 */
export function hazardBbox(
  shape: HazardShape,
  clippedFootprint?: Polygon | MultiPolygon | null,
): BBox {
  if (clippedFootprint) return polygonBBox(clippedFootprint);
  return spotBBox(shape) ?? polygonBBox(hazardFootprint(shape));
}

/**
 * Distance in meters from a coordinate to the hazard's footprint edge; **0 when inside it**.
 *
 * When a `clippedFootprint` is supplied (the body-clipped polygon stored at create) it is measured
 * against directly — it *must* be, in lockstep with render and bbox, or "warned about" would drift from
 * "drawn". A clip changes the shape, so the point+radius haversine shortcut no longer describes it and
 * is skipped for clipped hazards.
 *
 * Unclipped, point+radius short-circuits to plain haversine minus the radius — exact, and it avoids
 * buffering a polygon on every GPS fix, which matters when this runs in a watcher loop on a cold phone.
 */
export function distanceToHazard(
  coord: LatLng,
  shape: HazardShape,
  clippedFootprint?: Polygon | MultiPolygon | null,
): number {
  if (clippedFootprint) return distanceToPolygonMeters(coord, clippedFootprint);
  if (shape.geometryKind === 'point_radius' && shape.geometry.type === 'Point') {
    const [lng = 0, lat = 0] = shape.geometry.coordinates;
    const center = haversineMeters(coord, { lat, lng });
    return Math.max(0, center - (shape.radiusMeters ?? 0));
  }
  return distanceToPolygonMeters(coord, hazardFootprint(shape));
}

/** Build a `point_radius` shape (the default authoring primitive). */
export function pointRadiusShape(at: LatLng, radiusMeters: number): HazardShape {
  return {
    geometryKind: 'point_radius',
    geometry: point([at.lng, at.lat]).geometry,
    radiusMeters,
  };
}

/**
 * Build a `line` shape from captured vertices (the polyline primitive).
 *
 * Constructs the geometry literally rather than via Turf's `lineString`, which *throws* on fewer than
 * two positions. Vertices arrive one on-ice tap at a time, so a partially-drawn line is a completely
 * normal intermediate state — it must be representable and then rejected by `isValidHazardShape`, not
 * crash the capture screen mid-draw. Validation is the single gate.
 */
export function lineShape(vertices: readonly LatLng[], bufferMeters: number): HazardShape {
  return {
    geometryKind: 'line',
    geometry: { type: 'LineString', coordinates: vertices.map((v) => [v.lng, v.lat]) },
    bufferMeters,
  };
}

/**
 * Build a `polygon` shape from captured vertices (the freeform primitive, A05b).
 *
 * Constructed literally rather than via Turf's `polygon`, for the same reason `lineShape` is: Turf
 * *throws* on a ring with fewer than four positions or one that isn't closed, and a ring is tapped out
 * one vertex at a time — "two corners so far" is a normal intermediate the capture UI has to hold and
 * render. The ring is closed here (the first position repeated last) so that everything downstream
 * receives spec-valid GeoJSON, and `isValidHazardShape` remains the single gate on whether it's
 * *storable*.
 *
 * `vertices` are the distinct corners, **without** the repeated closing position — that is what the
 * draft holds and what an undo pops.
 */
export function polygonShape(vertices: readonly LatLng[], bufferMeters: number): HazardShape {
  const ring = vertices.map((v) => [v.lng, v.lat] as [number, number]);
  const first = ring[0];
  return {
    geometryKind: 'polygon',
    geometry: { type: 'Polygon', coordinates: [first ? [...ring, first] : ring] },
    bufferMeters,
  };
}

/**
 * Hard ceiling on a hazard's radius / uncertainty half-width, in meters.
 *
 * A hazard is a *localized* danger within one water body — the largest default is a 60 m thaw-rotten
 * zone. 5 km is far past anything real (78 km² of footprint) while still bounding the absurd: without
 * a ceiling, one authenticated member could store a 500 km `open_water` circle that renders as a
 * region-sized halo and fires the proximity alert for every skater on every lake inside it, undoable
 * only by a moderator. The generous gap between "biggest real hazard" and this number is deliberate —
 * this is a guard against nonsense, not a second opinion about what a skater saw.
 */
export const HAZARD_MAX_SIZE_M = 5_000;

/**
 * Vertex ceiling for a traced polyline. Tapping this many times on the ice is not a thing anyone does;
 * it exists so a scripted client can't store a document that's expensive to buffer on every GPS fix.
 */
export const HAZARD_MAX_VERTICES = 500;

/**
 * The least ground an area covers, in square meters. Under it the "area" is a line: two corners and a
 * repeat, or three along one bearing. Its halo would draw a band nobody said was a band.
 */
export const HAZARD_MIN_AREA_SQ_M = 1;

/** What a person is told when their area is refused for having none ({@link isFlatArea}). */
export const FLAT_AREA_REFUSAL =
  'That area has no size. It needs three corners that aren’t in a line.';

/** Finite, in-range, and actually a number — cheap guards that keep NaN out of the footprint math. */
function isSaneSize(value: unknown, { min }: { min: number }): boolean {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= min &&
    value <= HAZARD_MAX_SIZE_M
  );
}

function isSaneCoord(position: readonly number[]): boolean {
  const [lng, lat] = position;
  return (
    typeof lng === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

/**
 * Is this shape structurally valid to store? Guards the degenerate cases Turf throws on, so an
 * on-ice capture can never produce a row the renderer or the alert evaluator will crash reading.
 *
 * This is the **single** gate — `hazardDraft`'s `draftToShape` delegates here, and the server calls it
 * again on every insert, because a client is not a trustworthy validator. Anything that reaches storage
 * must survive `hazardFootprint`, `hazardBbox` and `distanceToHazard` without throwing.
 */
export function isValidHazardShape(shape: HazardShape): boolean {
  return isWellFormed(shape) && !enclosesNothing(shape.geometry);
}

/**
 * Whether the one thing wrong with a shape is that its area has no size: said apart, because the
 * person who drew it can be told what to do about it ({@link FLAT_AREA_REFUSAL}).
 */
export function isFlatArea(shape: HazardShape): boolean {
  return isWellFormed(shape) && enclosesNothing(shape.geometry);
}

/**
 * An areal geometry with next to no ground in it. Judged by its largest part, never by each: the
 * wedge a sighting pins (`sightingHazardShape`) is clipped from a shoreline, which leaves slivers
 * beside the real water, and refusing one for a sliver would refuse the report it came with.
 */
function enclosesNothing(geometry: HazardShape['geometry']): boolean {
  if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') return false;
  const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return parts.every(([outer = []]) => flatSquareMeters(outer) < HAZARD_MIN_AREA_SQ_M);
}

/**
 * The ground a ring covers, measured flat from its first corner. Not `surfaceAreaSqM`: on a sphere
 * three corners in a line a few kilometers long bow into thousands of square meters, and a line is
 * the very thing being looked for.
 */
function flatSquareMeters(ring: readonly Position[]): number {
  const [lng0 = 0, lat0 = 0] = ring[0] ?? [];
  const perLat = 111_320;
  const perLng = perLat * Math.cos((lat0 * Math.PI) / 180);
  let twice = 0;
  for (const [i, [lng = 0, lat = 0]] of ring.entries()) {
    const [nextLng = 0, nextLat = 0] = ring[i + 1] ?? [lng0, lat0];
    twice += (lng - lng0) * (nextLat - lat0) - (nextLng - lng0) * (lat - lat0);
  }
  return (Math.abs(twice) * perLng * perLat) / 2;
}

/** The structure alone: everything Turf would throw on, whatever ground an area covers. */
function isWellFormed(shape: HazardShape): boolean {
  switch (shape.geometryKind) {
    case 'point_radius':
      return (
        shape.geometry.type === 'Point' &&
        isSaneCoord(shape.geometry.coordinates) &&
        // Strictly positive: a zero-radius point has no area to render or measure against.
        isSaneSize(shape.radiusMeters, { min: Number.MIN_VALUE })
      );
    case 'line': {
      if (shape.geometry.type !== 'LineString') return false;
      // A polyline is stored as a *band*, so its half-width is required rather than optional: a
      // zero-width line has no area, and `hazardFootprint` would have to invent a width to render or
      // measure it. Requiring it here keeps the drawn halo and the measured distance the same shape.
      if (!isSaneSize(shape.bufferMeters, { min: Number.MIN_VALUE })) return false;
      const coords = shape.geometry.coordinates;
      const first = coords[0];
      if (coords.length < 2 || coords.length > HAZARD_MAX_VERTICES || !first) return false;
      if (!coords.every(isSaneCoord)) return false;
      // Two vertices minimum, and they must actually differ — Turf's buffer throws on a zero-length
      // line rather than returning empty.
      return coords.some(([lng, lat]) => lng !== first[0] || lat !== first[1]);
    }
    case 'polygon': {
      if (shape.geometry.type !== 'Polygon' && shape.geometry.type !== 'MultiPolygon') return false;
      // Unlike a line, a polygon already encloses area, so its buffer is a genuine optional extra —
      // but if present it still has to be a sane number.
      if (shape.bufferMeters !== undefined && !isSaneSize(shape.bufferMeters, { min: 0 }))
        return false;
      const parts =
        shape.geometry.type === 'Polygon'
          ? [shape.geometry.coordinates]
          : shape.geometry.coordinates;
      if (parts.length === 0) return false;
      // Every ring of every part, not just the first (A05b). This branch was unreachable until A05b
      // gave a client a way to author a polygon; until then a hole or a second part could carry
      // anything — a NaN in ring 2 reaches `hazardFootprint` exactly as readily as one in ring 1, and
      // takes out the buffer for the whole row.
      let positions = 0;
      for (const rings of parts) {
        if (rings.length === 0) return false;
        for (const ring of rings) {
          // A closed ring repeats its first position, so a triangle is 4 positions.
          if (ring.length < 4) return false;
          if (!ring.every(isSaneCoord)) return false;
          const first = ring[0] as [number, number];
          const last = ring[ring.length - 1] as [number, number];
          if (first[0] !== last[0] || first[1] !== last[1]) return false;
          // A bowtie is not a statement about where a hazard is. Checked on the *outer* ring only:
          // an interior ring crossing itself is the same defect, so it is checked too — what is not
          // checked is ring-against-ring containment, which Turf's buffer tolerates and no authoring
          // path can produce.
          if (ringSelfIntersects(ring)) return false;
          positions += ring.length;
        }
      }
      // The cap is on the whole geometry, not per ring: the thing it bounds is how expensive this row
      // is to buffer on every GPS fix in the on-ice watcher, and forty holes of forty vertices each
      // costs exactly what one 1,600-vertex ring does.
      return positions <= HAZARD_MAX_VERTICES;
    }
  }
}

/**
 * The shape to file for one already drawn, or `null` when nothing honest can be made of it. A valid
 * shape is itself. An area with no size, which an earlier build let a skater post, is the **band along
 * what they drew** (or the circle, where every corner is one spot): the same water its area would have
 * warned about, so a hazard someone stood beside is never lost to the newer rule (D3).
 *
 * For what nobody is there to correct: a hazard waiting to send, one arriving at the server from an
 * older build, a stored pin being promoted. Something being drawn now is refused instead
 * (`draftToShape`), while the person can still put the corner right.
 */
export function storableShape(shape: HazardShape): HazardShape | null {
  if (isValidHazardShape(shape)) return shape;
  // Every client draws one ring. A `MultiPolygon` has no single line to be.
  if (shape.geometry.type !== 'Polygon' || !isFlatArea(shape)) return null;
  const ring = shape.geometry.coordinates[0] as Position[];
  const width = Math.max(shape.bufferMeters ?? 0, MIN_FOOTPRINT_M);
  const band: HazardShape = {
    geometryKind: 'line',
    geometry: { type: 'LineString', coordinates: ring },
    bufferMeters: width,
  };
  if (isValidHazardShape(band)) return band;
  // The ring is well formed, so all a line can still lack is a second place to go.
  const [lng, lat] = ring[0] as [number, number];
  return pointRadiusShape({ lat, lng }, width);
}

/** A stored position as a point: two finite numbers on the globe, else `null`. */
function positionPoint(p: unknown): LatLng | null {
  if (!Array.isArray(p)) return null;
  const [lng, lat] = p as unknown[];
  if (typeof lng !== 'number' || typeof lat !== 'number') return null;
  const at = { lat, lng };
  return isValidCoord(at) ? at : null;
}

/**
 * The point halfway along a drawn line, by its length on the ground — on the line itself, between
 * the two vertices it falls between. A line of one usable vertex is that vertex; one with none,
 * `null`.
 */
function lineMidpoint(coordinates: unknown): LatLng | null {
  if (!Array.isArray(coordinates)) return null;
  const points: LatLng[] = [];
  for (const p of coordinates) {
    const at = positionPoint(p);
    if (at === null) return null;
    points.push(at);
  }
  const first = points[0];
  if (first === undefined) return null;
  const legs = points.slice(1).map((b, i) => haversineMeters(points[i] as LatLng, b));
  let left = legs.reduce((sum, m) => sum + m, 0) / 2;
  for (const [i, m] of legs.entries()) {
    const a = points[i] as LatLng;
    const b = points[i + 1] as LatLng;
    if (left <= m) {
      const t = m === 0 ? 0 : left / m;
      return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
    }
    left -= m;
  }
  return points[points.length - 1] ?? first;
}

/**
 * **Where a hazard is, as one point on what its skater drew** (Co43: the town a merge is in) — the
 * right point for each authoring primitive, never the stored footprint's box center, which for a bent
 * line or a crescent can fall on the shore or across it:
 *
 * - a **point** (`point_radius`): the point itself, the radius's center;
 * - a **line**: the point halfway along it, on the line;
 * - an **area**: its centroid when that is inside it, else a point on its surface (Turf's
 *   `pointOnFeature`, as {@link representativePoint}) — inside the drawn area either way.
 *
 * `null` when the stored geometry holds no usable point (a ring that encloses nothing, a NaN, an
 * unknown type): the caller leaves out whatever it would have placed, never guesses.
 */
export function hazardCenterPoint(geometry: unknown): LatLng | null {
  const g = geometry as { type?: unknown; coordinates?: unknown } | null | undefined;
  switch (g?.type) {
    case 'Point':
      return positionPoint(g.coordinates);
    case 'LineString':
      return lineMidpoint(g.coordinates);
    case 'Polygon':
    case 'MultiPolygon': {
      try {
        const area = g as Polygon | MultiPolygon;
        const at = representativePoint(area);
        // A ring that encloses nothing has no inside to hold a point: none.
        return isValidCoord(at) && pointInPolygon(at, area) ? at : null;
      } catch {
        return null;
      }
    }
    default:
      return null;
  }
}
