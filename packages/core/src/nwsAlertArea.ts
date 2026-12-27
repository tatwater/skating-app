/**
 * Where an NWS alert applies, and whether a water body is in it (D510).
 *
 * An alert says where it applies in one of two ways, and both are NWS's own statement:
 *
 * - **Its own outline** (`geometry`): a river Flood Warning draws the reach it is for, a few
 *   vertices around a gauge.
 * - **A list of zones** (`geocode.UGC`): forecast zones (`NYZ034`) for a Winter Storm Warning or a
 *   High Wind Warning, counties (`MAC005`) for the products issued by county. Each zone's shape is
 *   public (`/zones/{forecast|county}/{id}`) and is fetched once and kept.
 *
 * A body is in an alert when its box touches the alert's outline, or the shape of one of the
 * alert's zones. **An alert is left off a lake only when we know where it is and the lake is not
 * there.** Whatever we cannot place (a zone whose shape we do not hold yet, an alert naming no zone
 * of the body's states) is shown, as the state rung showed it: a missing warning is
 * indistinguishable from no warning, so every doubt goes to showing.
 *
 * Nothing here feeds a calculation (D74); the output is which alerts a lake page lists.
 */

import simplify from '@turf/simplify';
import truncate from '@turf/truncate';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { type BBox, clipRingToBox, expandBBox, polygonBBox } from './geometry';
import type { NwsAlert } from './nwsAlerts';
import { CONVEX_ARRAY_LIMIT, maxArrayLength } from './polygonStorage';

/**
 * The rule's knobs, in one place (tune here, nowhere else).
 *
 * The two pads err toward showing. A zone's stored shape is simplified by `zoneSimplifyDeg`
 * (about 110 m of latitude), so a body's box is grown by more than that before the test; an
 * alert's own outline hugs a river, and water rising in it reaches the ponds beside it.
 */
export const ALERT_AREA = {
  /** Meters a body's box is grown before it is tested against a zone's shape. */
  zonePadMeters: 500,
  /** Meters a body's box is grown before it is tested against an alert's own outline. */
  polygonPadMeters: 2_000,
  /** Douglas–Peucker tolerance for a stored zone shape, in degrees. */
  zoneSimplifyDeg: 0.001,
  /** Decimal places kept on a stored coordinate (5 is about a meter). */
  coordinatePrecision: 5,
  /** A zone shape with more positions than this after simplifying is held without a shape. */
  maxZonePositions: 30_000,
  /** An alert outline with more positions than this is not kept; its zones place it instead. */
  maxPolygonPositions: 2_000,
  /**
   * A stored shape none of whose parts encloses this much (square degrees; about 90 m² here) is no
   * shape: it would touch no lake's box, and so hide its alerts from every lake.
   */
  minAreaDeg2: 1e-8,
  /** A held zone shape is fetched again once it is this old and an alert names it. */
  zoneFreshMs: 30 * 24 * 60 * 60 * 1000,
  /** A zone held without a shape is asked for again after this long. */
  zoneRetryMs: 24 * 60 * 60 * 1000,
  /** Zone shapes fetched in one poll, at most; the rest wait for the next one. */
  zonesPerPoll: 40,
  /** One zone request's deadline, its body's reading included. */
  zoneFetchMs: 10_000,
  /** The time a poll spends fetching zone shapes, at most; the rest wait for the next one. */
  zonesBudgetMs: 60_000,
} as const;

export type NwsZoneKind = 'forecast' | 'county';

/** A UGC zone id: a state, `Z` (forecast zone) or `C` (county), three digits. */
const UGC_ID = /^([A-Z]{2})([CZ])\d{3}$/;

/** The state and kind a zone id names, or `null` for anything that is not a land zone id. */
export function nwsZoneRef(id: string): { state: string; kind: NwsZoneKind } | null {
  const match = UGC_ID.exec(id);
  if (!match) return null;
  return { state: match[1] as string, kind: match[2] === 'Z' ? 'forecast' : 'county' };
}

/**
 * The zones of `states` an alert names, each once.
 *
 * **Only the body's own states**, because a poll of New York brings alerts that also list
 * Connecticut's and New Jersey's zones, whose shapes we never fetch: counting those as "a zone we
 * cannot place" would show every such alert to the whole state again. **Only UGC ids**: an alert's
 * `zones` also carries SAME county numbers, which repeat the counties a forecast zone lies in and
 * would widen a zone-coded alert back out to whole counties.
 */
export function alertZoneIdsIn(
  alert: Pick<NwsAlert, 'zones'>,
  states: readonly string[],
): string[] {
  const ids = new Set<string>();
  for (const id of alert.zones) {
    const ref = nwsZoneRef(id);
    if (ref && states.includes(ref.state)) ids.add(id);
  }
  return [...ids];
}

function isPosition(value: unknown): value is Position {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

function isRing(value: unknown): value is Position[] {
  return Array.isArray(value) && value.length >= 4 && value.every(isPosition);
}

function isRings(value: unknown): value is Position[][] {
  return Array.isArray(value) && value.length > 0 && value.every(isRing);
}

/** A GeoJSON `Polygon` or `MultiPolygon` with well-formed rings, or `null` for anything else. */
export function arealGeometry(geometry: unknown): Polygon | MultiPolygon | null {
  if (typeof geometry !== 'object' || geometry === null) return null;
  const { type, coordinates } = geometry as { type?: unknown; coordinates?: unknown };
  if (type === 'Polygon' && isRings(coordinates)) return { type, coordinates };
  if (
    type === 'MultiPolygon' &&
    Array.isArray(coordinates) &&
    coordinates.length > 0 &&
    coordinates.every(isRings)
  ) {
    return { type, coordinates };
  }
  return null;
}

function positionCount(area: Polygon | MultiPolygon): number {
  const parts = area.type === 'Polygon' ? [area.coordinates] : area.coordinates;
  let n = 0;
  for (const rings of parts) for (const ring of rings) n += ring.length;
  return n;
}

/** Two dimensions, a fixed precision: what both stored shapes are cut to. */
function trimmed<T extends Polygon | MultiPolygon>(area: T): T {
  return truncate(area, {
    precision: ALERT_AREA.coordinatePrecision,
    coordinates: 2,
    mutate: false,
  });
}

/**
 * A zone's shape as it is stored: simplified, trimmed, with its box. `null` when NWS sent no areal
 * geometry, the shape is too large to keep or it encloses nothing, and the zone is then held
 * without one (its alerts are shown, never dropped).
 */
export function zoneShapeForStorage(
  geometry: unknown,
): { polygon: Polygon | MultiPolygon; bbox: BBox } | null {
  const area = arealGeometry(geometry);
  if (!area) return null;
  let polygon: Polygon | MultiPolygon;
  try {
    polygon = trimmed(
      simplify(area, { tolerance: ALERT_AREA.zoneSimplifyDeg, highQuality: false, mutate: false }),
    );
  } catch {
    // Turf refuses a ring it cannot keep valid; an unreadable shape is no shape.
    return null;
  }
  if (maxArrayLength(polygon) > CONVEX_ARRAY_LIMIT) return null;
  if (positionCount(polygon) > ALERT_AREA.maxZonePositions) return null;
  if (!enclosesArea(polygon)) return null;
  return { polygon, bbox: polygonBBox(polygon) };
}

/**
 * An alert's own outline as it is stored, or `undefined` when it has none worth keeping: none sent,
 * one too large for the row, or one that encloses nothing. Its zones place the alert then.
 */
export function alertPolygonForStorage(geometry: unknown): Polygon | MultiPolygon | undefined {
  const area = arealGeometry(geometry);
  if (!area) return undefined;
  if (maxArrayLength(area) > CONVEX_ARRAY_LIMIT) return undefined;
  if (positionCount(area) > ALERT_AREA.maxPolygonPositions) return undefined;
  const polygon = trimmed(area);
  return enclosesArea(polygon) ? polygon : undefined;
}

/**
 * Twice a ring's signed area, in square degrees (the shoelace sum). The ring is read as closed
 * whether or not its last position repeats its first: the closing edge of one that does adds nothing.
 */
function ringArea2(ring: readonly Position[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as Position;
    const b = ring[(i + 1) % ring.length] as Position;
    sum += (a[0] as number) * (b[1] as number) - (b[0] as number) * (a[1] as number);
  }
  return sum;
}

/**
 * Does some part's outer ring enclose ground (`ALERT_AREA.minAreaDeg2`)?
 *
 * A ring folded onto a point or a line, or one that crosses itself so its halves cancel, does not,
 * and {@link areaTouchesBox} would then find it in no lake's box. Kept as a shape, it would say
 * "we know where this alert is, and no lake is there", which is the one answer a doubt must never
 * give. So such a shape is not kept, and the alert falls to the next thing that can place it.
 */
function enclosesArea(area: Polygon | MultiPolygon): boolean {
  const parts = area.type === 'Polygon' ? [area.coordinates] : area.coordinates;
  return parts.some(
    (rings) => Math.abs(ringArea2(rings[0] as Position[])) / 2 > ALERT_AREA.minAreaDeg2,
  );
}

/**
 * Does any part of `area` lie in `box`?
 *
 * Each part's outer ring is clipped to the box, and a clip with area is a touch. The area check is
 * what keeps a shape that wraps around the box without entering it from counting: the clipper
 * returns such a ring flattened onto the box's edge. **Holes are not subtracted**, so a box wholly
 * inside a hole reads as touching: the showing direction, and NWS zones carry none that matter.
 */
export function areaTouchesBox(area: Polygon | MultiPolygon, box: BBox): boolean {
  const parts = area.type === 'Polygon' ? [area.coordinates] : area.coordinates;
  for (const rings of parts) {
    const outer = rings[0];
    if (outer === undefined) continue;
    const clip = clipRingToBox(outer, box);
    if (clip !== null && Math.abs(ringArea2(clip)) > 0) return true;
  }
  return false;
}

/** What is known about where a body sits among the zones its alerts name. */
export interface BodyAlertPlace {
  /** The body's own box, unpadded. */
  bbox: BBox;
  /** The zone ids we hold a shape for. */
  placed: ReadonlySet<string>;
  /** Of those, the zones whose shape the body's box (grown by `zonePadMeters`) touches. */
  touching: ReadonlySet<string>;
}

/** A body's box as it is tested against a zone's shape. */
export function zoneTestBox(bbox: BBox): BBox {
  return expandBBox(bbox, ALERT_AREA.zonePadMeters);
}

/**
 * Is a body of `states` in this alert's area? The alert is assumed to have matched one of the
 * body's states already (`alertsForBody`).
 *
 * An alert with its own outline is placed by it alone: the outline is the finer statement, and the
 * counties it is coded to are only where that outline lies. Otherwise by its zones, and any zone we
 * hold no shape for means we cannot say where the alert is, so it is shown.
 */
export function alertCoversBody(
  alert: Pick<NwsAlert, 'zones' | 'polygon'>,
  states: readonly string[],
  place: BodyAlertPlace,
): boolean {
  if (alert.polygon) {
    return areaTouchesBox(alert.polygon, expandBBox(place.bbox, ALERT_AREA.polygonPadMeters));
  }
  const ids = alertZoneIdsIn(alert, states);
  if (ids.length === 0) return true;
  if (ids.some((id) => !place.placed.has(id))) return true;
  return ids.some((id) => place.touching.has(id));
}
