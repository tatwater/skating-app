/**
 * **Where a pin may stand on its lake** (D508): a hazard is on the water, a put-in is on the shore,
 * and neither floats off by itself. A lot is where the cars are, and has no rule.
 *
 * One rule for the map someone taps and for the server that stores it, so a pin the app took is
 * never one the server turns down.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import { OPERATOR_PUT_IN_SNAP_MAX_M, PUTIN_SHORE_RADIUS_M } from './access';
import {
  type BBox,
  distanceToPolygonMeters,
  distanceToShorelineMeters,
  type LatLng,
  pointInPolygon,
  polygonBBox,
  segmentsIntersect,
} from './geometry';
import {
  footprintOnBody,
  type HazardShape,
  hazardFootprint,
  isOpenWater,
  meetsBody,
  pointRadiusShape,
  spotBBox,
} from './hazardGeometry';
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
  return spotHeld(shape, outline);
}

/**
 * The hazard as its lake holds it, with what's left of its footprint there when some of it falls on land:
 * {@link hazardOnWater} and `clipFootprintToBody` at once, for whoever stores one, and the box round what's
 * shown of it (`hazardBbox`). `null` when none of it reaches the water.
 */
export function heldByLake(
  shape: HazardShape,
  outline: Outline,
): { shape: HazardShape; bbox: BBox; clippedFootprint: Outline | null } | null {
  const held = shape.geometry.type === 'Point' ? spotHeld(shape, outline) : shape;
  if (held === null) return null;
  // Most spots are out on the water, whole, and the box round one is known without drawing its circle.
  const box = spotBBox(held);
  if (box !== null && isOpenWater(box, outline)) {
    return { shape: held, bbox: box, clippedFootprint: null };
  }
  const footprint = hazardFootprint(held);
  const { meets, clipped } = footprintOnBody(footprint, outline);
  // A spot is held to the water by its middle, and is never turned away for what's left of its edge.
  if (!meets && held.geometry.type !== 'Point') return null;
  return {
    shape: held,
    bbox: clipped ? polygonBBox(clipped) : (box ?? polygonBBox(footprint)),
    clippedFootprint: clipped,
  };
}

/** A spot where it stands, or with its middle brought to the shore its edge reaches; `null` when it reaches none. */
function spotHeld(shape: HazardShape, outline: Outline): HazardShape | null {
  const [lng = 0, lat = 0] = shape.geometry.coordinates as number[];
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

type Corner = [lng: number, lat: number];
type Edge = [Corner, Corner];

/** Every edge of an outline, islands' shores included. */
function edgesOf(outline: Outline): Edge[] {
  const rings = outline.type === 'Polygon' ? outline.coordinates : outline.coordinates.flat(1);
  return rings.flatMap((ring) => ring.slice(1).map((to, i) => [ring[i], to] as unknown as Edge));
}

/**
 * Does a drawn shape come within `meters` of an outline's edge? Only the shore beside the shape is
 * measured: Lake Champlain's outline has thousands of corners, and an import asks this of hundreds of
 * its docks.
 */
export function shapeReaches(shape: Outline, outline: Outline, meters: number): boolean {
  const drawn = edgesOf(shape);
  const lngs = drawn.map(([[lng]]) => lng);
  const lats = drawn.map(([[, lat]]) => lat);
  // Room to spare round the shape: a degree of longitude is over 30 km anywhere below 74° north.
  const padLat = meters / 100_000;
  const padLng = meters / 30_000;
  const [west, east] = [Math.min(...lngs) - padLng, Math.max(...lngs) + padLng];
  const [south, north] = [Math.min(...lats) - padLat, Math.max(...lats) + padLat];
  const beside = edgesOf(outline).filter(
    ([[aLng, aLat], [bLng, bLat]]) =>
      Math.max(aLng, bLng) >= west &&
      Math.min(aLng, bLng) <= east &&
      Math.max(aLat, bLat) >= south &&
      Math.min(aLat, bLat) <= north,
  );
  const corner = ([lng, lat]: Corner): LatLng => ({ lat, lng });
  const line = (edge: Edge): Polygon => ({ type: 'Polygon', coordinates: [edge] });
  // Two edges that don't cross are nearest at an end of one of them.
  return beside.some(
    (shore) =>
      // A beach all the way round its pond holds the shore inside it, however wide the sand.
      pointInPolygon(corner(shore[0]), shape) ||
      drawn.some(
        (side) =>
          segmentsIntersect(shore[0], shore[1], side[0], side[1]) ||
          distanceToShorelineMeters(corner(side[0]), line(shore)) <= meters ||
          distanceToShorelineMeters(corner(shore[0]), line(side)) <= meters ||
          distanceToShorelineMeters(corner(shore[1]), line(side)) <= meters,
      ),
  );
}

/**
 * Where a launch from a map we import stands on its lake, or `null` when it's no way onto it (D509).
 *
 * - **On land**, it comes to the nearest shore.
 * - **Out on the water, drawn as a pier or beach**, it stays where it is: people get on from the end of
 *   the pier or off the sandbar, and the nearest bank may be brush, or the far side.
 * - **A bare dot on the water** comes in to the shore.
 * - **Reaching no shore**, it's a float, a mooring or a mistake, and nothing says which shore was meant.
 *
 * Reaching is {@link PUTIN_SHORE_RADIUS_M}, measured from the shape where there is one. It has to be
 * that generous: often only a dock's wide end is drawn, 60 ft out along a walkway that isn't. A swim
 * raft as near as that is kept with them, since nothing in the map tells the two apart.
 */
export function importedLaunchOnLake(
  coord: LatLng,
  outline: Outline,
  shape?: Outline,
): LatLng | null {
  const off = distanceToShorelineMeters(coord, outline);
  if (off <= ON_SHORE_M || !Number.isFinite(off)) return coord;
  if (!pointInPolygon(coord, outline)) return snapToEdge(coord, outline);
  if (shape !== undefined) {
    return off <= PUTIN_SHORE_RADIUS_M || shapeReaches(shape, outline, PUTIN_SHORE_RADIUS_M)
      ? coord
      : null;
  }
  return off <= PUTIN_SHORE_RADIUS_M ? snapToEdge(coord, outline) : null;
}
