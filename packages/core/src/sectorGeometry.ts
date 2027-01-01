/**
 * Compass sectors on a water body (A10 / D193, D532) — the frame behind a `where` that says "north
 * end", and the polygon the sheet shades and a sighting stores for it.
 *
 * What each word covers is `lakeParts.ts`: the lake's own ends, sides and middle. This file clips
 * those to the outline, answers which word fits a point, and holds the `near_shore` band, which runs
 * inside the whole shoreline and overlaps every word. `head` / `mouth` are bay-relative and come from
 * a bay's mouth line, which the chord editor stores — not here.
 *
 * ## The origin is still a point well inside the water
 *
 * The compass ring is centered on it and the band is sized from it. The stored `centroid` is Turf's
 * `pointOnFeature`, which sits *on the shoreline* for any lake whose bbox center is on land —
 * Willoughby's is ring vertex 199 (`fetchOrigin` in `lakeGeometry.ts` has the full story). So the
 * frame uses `waterBodies.interiorPoint` when the row has one and `fetchOrigin` otherwise, and a
 * caller-supplied origin that is not strictly inside the water is ignored rather than trusted.
 *
 * A fixed 150 m band is the whole of a pond and a rounding error on Champlain, so it scales with the
 * **shortest ray** from the origin to the shore (`fetchProfileMeters`), capped so a big lake's band
 * stays a skater's "near the bank".
 */

import { feature, featureCollection } from '@turf/helpers';
import intersect from '@turf/intersect';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import {
  bearingDegrees,
  distanceToShorelineMeters,
  haversineMeters,
  type LatLng,
  pointInPolygon,
} from './geometry';
import { fetchOrigin, fetchProfileMeters, isStrictlyInside } from './lakeGeometry';
import {
  hasMiddle,
  type LakeParts,
  lakeParts,
  MIDDLE_RADIUS_OF_LENGTH,
  PARTITION_SECTORS,
  PARTS_MAX_LENGTH_M,
  type PartitionSector,
  tooLongForParts,
} from './lakeParts';
import { paddedBoxOf, type ShoreNear, shoreNear } from './outlineCrop';
import { COMPASS_SECTORS, type CompassSector } from './types';

/** Degrees of arc per compass bearing. */
export const SECTOR_WEDGE_DEG = 360 / COMPASS_SECTORS.length;

/** The near-shore band: this fraction of the shortest ray, and never wider than the cap. */
export const NEAR_SHORE_FRACTION = 0.3;
export const NEAR_SHORE_MAX_METERS = 150;

/** Everything the per-point and per-polygon functions need, computed once per body. */
export interface SectorFrame {
  origin: LatLng;
  nearShoreM: number;
  /** The sixteen rays from `origin` to the first shore, in meters (`fetchProfileMeters`). */
  raysM: number[];
  /** What each word covers on this lake. */
  parts: LakeParts;
  /** So long that nothing is "near the middle" of it (`tooLongForParts`). */
  tooLong: boolean;
}

/**
 * Where a lake is centered: its stored `interiorPoint` when that is strictly inside the water, else
 * (and when absent) a derived one.
 */
export function sectorOrigin(geom: Polygon | MultiPolygon, interiorPoint?: LatLng): LatLng | null {
  return interiorPoint && isStrictlyInside(geom, interiorPoint) ? interiorPoint : fetchOrigin(geom);
}

/**
 * Build the frame for a body, centered on {@link sectorOrigin}. Returns `null` for geometry with no usable
 * interior — the sheet then offers no sectors, which is the honest answer for a broken outline.
 */
export function sectorFrame(
  geom: Polygon | MultiPolygon,
  interiorPoint?: LatLng,
): SectorFrame | null {
  const origin = sectorOrigin(geom, interiorPoint);
  if (!origin) return null;
  const raysM = fetchProfileMeters(geom, origin);
  if (!raysM) return null;
  const shortest = Math.min(...raysM.filter((r) => r > 0));
  if (!Number.isFinite(shortest) || shortest <= 0) return null;
  const parts = lakeParts(geom);
  if (!parts) return null;
  return {
    origin,
    nearShoreM: Math.min(NEAR_SHORE_MAX_METERS, shortest * NEAR_SHORE_FRACTION),
    raysM,
    parts,
    // Its parts' length is never more than its own, and is already to hand.
    tooLong:
      parts.middle.radiusM / MIDDLE_RADIUS_OF_LENGTH > PARTS_MAX_LENGTH_M || tooLongForParts(geom),
  };
}

/** The compass word a bearing (degrees clockwise from north) is nearest — `N` is `[-22.5°, 22.5°)`. */
export function compassSectorFor(bearingDeg: number): CompassSector {
  const normalized = ((bearingDeg % 360) + 360) % 360;
  const index = Math.floor(((normalized + SECTOR_WEDGE_DEG / 2) % 360) / SECTOR_WEDGE_DEG);
  return COMPASS_SECTORS[index] as CompassSector;
}

/**
 * The word that best fits a point: the middle when it is in it, else the part holding it whose bearing
 * from the middle is nearest. A point in no part at all gets the bearing alone.
 */
export function sectorAt(frame: SectorFrame, point: LatLng): PartitionSector {
  const { center, radiusM } = frame.parts.middle;
  if (haversineMeters(center, point) < radiusM) return 'middle';
  const bearing = bearingDegrees(center, point);
  const off = (sector: CompassSector): number =>
    Math.abs(
      ((((bearing - COMPASS_SECTORS.indexOf(sector) * SECTOR_WEDGE_DEG) % 360) + 540) % 360) - 180,
    );
  const holding = COMPASS_SECTORS.filter((s) => pointInPolygon(point, frame.parts.shapes[s]));
  if (holding.length === 0) return compassSectorFor(bearing);
  return holding.reduce((best, s) => (off(s) < off(best) ? s : best));
}

/** Farther than this off the way a part is named for, a spot in it isn't that way from the middle. */
const WAY_MAX_OFF_DEG = 45;

/** How far past a lake's own length from its middle a pin on it can be, in meters: a small pond's is put down loosely. */
const OFF_LAKE_SLACK_M = 150;

/**
 * Which way a spot lies from the middle of its lake, for "toward the east". The part it's in says so almost
 * always. The parts follow a lake's bends, though (D532): the south side of a horseshoe's north arm is as far
 * north as the lake goes, and there it's the bearing that's true.
 *
 * Always an answer, on the water or off it: a lot by a small pond can be farther from its middle than the
 * pond is long, and which side it's on may be all that tells it from the next one.
 */
export function wayFromMiddle(frame: SectorFrame, point: LatLng): PartitionSector {
  const bearing = bearingDegrees(frame.parts.middle.balance, point);
  // Its parts are told apart from the water nearest the hollow, which is one arm or the other.
  if (!hasMiddle(frame.parts)) return compassSectorFor(bearing);
  const sector = sectorAt(frame, point);
  // Miles from the center of a lake this long is still in its "middle", and is some way from it.
  if (sector === 'middle') return frame.tooLong ? compassSectorFor(bearing) : sector;
  const off = bearing - COMPASS_SECTORS.indexOf(sector) * SECTOR_WEDGE_DEG;
  const turned = Math.abs((((off % 360) + 540) % 360) - 180);
  return turned > WAY_MAX_OFF_DEG ? compassSectorFor(bearing) : sector;
}

/**
 * Which part of its lake something **on the ice** is in, as {@link wayFromMiddle} says it, or `null` where
 * that would mislead: in the long middle of a lake too long to have one anyone means, or farther off than the
 * lake is long, which is a pin filed under a lake it isn't on.
 */
export function partOfLake(frame: SectorFrame, point: LatLng): PartitionSector | null {
  const { balance, center, radiusM } = frame.parts.middle;
  const lengthM = radiusM / MIDDLE_RADIUS_OF_LENGTH;
  if (haversineMeters(balance, point) > lengthM + OFF_LAKE_SLACK_M) return null;
  if (frame.tooLong && hasMiddle(frame.parts) && haversineMeters(center, point) < radiusM)
    return null;
  return wayFromMiddle(frame, point);
}

/** Is this point within the near-shore band of the outline? Overlaps `sectorAt`'s answer by design. */
export function isNearShore(
  frame: SectorFrame,
  geom: Polygon | MultiPolygon,
  point: LatLng,
): boolean {
  return distanceToShorelineMeters(point, geom) <= frame.nearShoreM;
}

// ── Polygons for the soft highlight ─────────────────────────────────────────────────────────────

/** Clip a shape to the outline. `null` when nothing survives (degenerate input only). */
function clipToOutline(
  shape: Polygon,
  geom: Polygon | MultiPolygon,
): Polygon | MultiPolygon | null {
  const clipped = intersect(featureCollection([feature(shape), feature(geom)])) as Feature<
    Polygon | MultiPolygon
  > | null;
  return clipped?.geometry ?? null;
}

/** All nine parts, each clipped to the outline. A part with no water in it maps to `null`. */
export function sectorPolygons(
  frame: SectorFrame,
  geom: Polygon | MultiPolygon,
): Record<PartitionSector, Polygon | MultiPolygon | null> {
  const out = {} as Record<PartitionSector, Polygon | MultiPolygon | null>;
  for (const sector of PARTITION_SECTORS) {
    out[sector] = clipToOutline(frame.parts.shapes[sector], geom);
  }
  return out;
}

/**
 * One part, clipped to the outline — `sectorPolygons(frame, geom)[sector]`, the same polygon to the
 * byte, at a fraction of the cost (B07): a sighting pins one sector, so the other eight are not
 * clipped, and the one is clipped against only the shore near it (`shoreNear`). On a lake of 20,000
 * shore points each clip against the whole outline is a fifth of a second.
 */
export function sectorPolygon(
  frame: SectorFrame,
  geom: Polygon | MultiPolygon,
  sector: PartitionSector,
): Polygon | MultiPolygon | null {
  const shape = frame.parts.shapes[sector];
  let near: ShoreNear;
  try {
    near = shoreNear(geom, paddedBoxOf(shape));
  } catch {
    near = { kind: 'whole' };
  }
  if (near.kind === 'off') return null;
  return clipToOutline(shape, near.kind === 'cropped' ? near.outline : geom);
}

/** Is `point` inside the rendered polygon of `sector`? The consistency check between `sectorAt` and the highlight. */
export function pointInSectorPolygon(
  polygons: Record<PartitionSector, Polygon | MultiPolygon | null>,
  sector: PartitionSector,
  point: LatLng,
): boolean {
  const polygon = polygons[sector];
  return polygon !== null && pointInPolygon(point, polygon);
}

/** A point well inside the part's own water, or `null` when it holds none. */
export function sectorWitness(
  frame: SectorFrame,
  geom: Polygon | MultiPolygon,
  sector: PartitionSector,
): LatLng | null {
  const polygon = sectorPolygon(frame, geom, sector);
  return polygon && fetchOrigin(polygon);
}
