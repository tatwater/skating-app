/**
 * **Where a pin may stand on its lake** (D508): a hazard is on the water, a put-in is on the shore,
 * and neither floats off by itself. A lot is where the cars are, and has no rule.
 *
 * One rule for the map someone taps and for the server that stores it, so a pin the app took is
 * never one the server turns down.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import { OPERATOR_PUT_IN_SNAP_MAX_M } from './access';
import {
  distanceToPolygonMeters,
  distanceToShorelineMeters,
  type LatLng,
  pointInPolygon,
} from './geometry';
import { type HazardShape, hazardFootprint, meetsBody, pointRadiusShape } from './hazardGeometry';
import { snapToEdge } from './putIn';

type Outline = Polygon | MultiPolygon;

/** What a person is told of a hazard drawn wholly off its lake. */
export const HAZARD_OFF_WATER_WORDS = 'That’s off the lake. Pick a spot on the water.';

/** What a person is told of a put-in too far from the shore to mean a place on it. */
export const PUT_IN_OFF_SHORE_WORDS = 'That’s too far from the lake. Pick a spot on the shore.';

/**
 * The hazard as it stands on its lake, or `null` when none of it reaches the water.
 *
 * Judged by the ground it covers, never by its middle alone: an outline is drawn by hand and a lake
 * rises and falls, so a pin a few steps outside the line is a warning about the ice beside it. That
 * one keeps its size and has its middle moved to the nearest shore. A line or an area keeps the
 * shape it was drawn in, and what falls on land is trimmed from what's shown
 * (`clipFootprintToBody`). Anything that can't be measured is kept as it is (D3).
 */
export function hazardOnWater(shape: HazardShape, outline: Outline): HazardShape | null {
  if (shape.geometry.type !== 'Point') {
    return meetsBody(hazardFootprint(shape), outline) ? shape : null;
  }
  const [lng = 0, lat = 0] = shape.geometry.coordinates;
  const middle = { lat, lng };
  if (pointInPolygon(middle, outline)) return shape;
  const off = distanceToShorelineMeters(middle, outline);
  if (!Number.isFinite(off)) return shape;
  if (off > (shape.radiusMeters ?? 0)) return null;
  const shore = snapToEdge(middle, outline);
  return { ...shape, geometry: { type: 'Point', coordinates: [shore.lng, shore.lat] } };
}

/** Where a spot of this size stands on its lake, or `null` off it: {@link hazardOnWater} for a tap. */
export function spotOnWater(coord: LatLng, radiusMeters: number, outline: Outline): LatLng | null {
  const held = hazardOnWater(pointRadiusShape(coord, radiusMeters), outline);
  if (held === null) return null;
  const [lng = coord.lng, lat = coord.lat] = held.geometry.coordinates as number[];
  return { lat, lng };
}

/** Nearer the shoreline than this is on it: a stored launch isn't moved again by a float's width. */
const ON_SHORE_M = 1;

/**
 * The put-in on the shore nearest `coord`, or `null` when that's too far off the lake to be what was
 * meant. From the water there is no too far: a tap out on it means the shore nearest there
 * (`OPERATOR_PUT_IN_SNAP_MAX_M`, the console's own rule).
 */
export function putInOnShore(coord: LatLng, outline: Outline): LatLng | null {
  const off = distanceToShorelineMeters(coord, outline);
  if (off <= ON_SHORE_M || !Number.isFinite(off)) return coord;
  if (distanceToPolygonMeters(coord, outline) > OPERATOR_PUT_IN_SNAP_MAX_M) return null;
  return snapToEdge(coord, outline);
}
