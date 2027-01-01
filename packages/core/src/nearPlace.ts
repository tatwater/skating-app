/**
 * **Nearest first, to a spot or to a whole bay.** A bay isn't its middle: one four miles long has a launch at
 * its mouth that is further from there than the next bay's. So its own come first, then what's nearest its
 * water, then the rest.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import { distanceToPolygonMeters, haversineMeters, type LatLng } from './geometry';

/** How far from a bay's water is still the bay's: a launch on its shore, a lot behind that. */
const BY_THE_BAY_M = 150;

/** Somewhere to be near: a spot, or a bay, as its middle and its water. */
export interface NearPlace extends LatLng {
  bay?: Polygon | MultiPolygon;
}

/** How far off it is, in meters: none at all for what's in the bay or right by it, as a launch on its shore is. */
export function metersFromPlace(near: NearPlace, coord: LatLng): number {
  if (near.bay === undefined) return haversineMeters(near, coord);
  const off = distanceToPolygonMeters(coord, near.bay);
  return off <= BY_THE_BAY_M ? 0 : off;
}

/** `items` with the nearest first; as they came where there's nowhere to go by. */
export function nearestFirst<T>(
  items: readonly T[],
  near: NearPlace | undefined,
  at: (item: T) => LatLng,
): T[] {
  if (near === undefined) return [...items];
  return items
    .map((item) => ({
      item,
      off: metersFromPlace(near, at(item)),
      // Among a bay's own, the ones by its middle.
      fromMiddle: haversineMeters(near, at(item)),
    }))
    .sort((a, b) => a.off - b.off || a.fromMiddle - b.fromMiddle)
    .map(({ item }) => item);
}
