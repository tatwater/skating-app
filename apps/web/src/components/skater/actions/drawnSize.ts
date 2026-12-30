import { haversineMeters, type LatLng, metersToFeet, metersToMiles } from '@skating/core';

/**
 * How big a drawing is, and the words for it: a line's length, an area's widest, and any distance
 * said the way a person says one they've eyed ("about 1,200 ft"). All of it is about what was drawn,
 * never a survey, and never a word about the ice (D3).
 */

/** How long the way along these points is, meters. */
export function pathMeters(points: readonly LatLng[]): number {
  return points.reduce((sum, p, i) => {
    const before = points[i - 1];
    return before === undefined ? 0 : sum + haversineMeters(before, p);
  }, 0);
}

/** How far apart the two furthest of these points are, meters: an area at its widest. */
export function widestMeters(points: readonly LatLng[]): number {
  const first = points[0];
  if (first === undefined) return 0;
  // On a flat map of the few miles a drawing covers: every pair is measured, up to 124,000 of them.
  const lngScale = Math.cos((first.lat * Math.PI) / 180);
  const flat = points.map((p) => [p.lng * lngScale, p.lat] as const);
  let [widest, from, to] = [0, first, first];
  for (const [i, [ax, ay]] of flat.entries()) {
    for (let j = i + 1; j < flat.length; j++) {
      const [bx, by] = flat[j] as readonly [number, number];
      const apart = (ax - bx) ** 2 + (ay - by) ** 2;
      if (apart > widest) {
        [widest, from, to] = [apart, points[i] as LatLng, points[j] as LatLng];
      }
    }
  }
  return haversineMeters(from, to);
}

/** Feet, rounded the way an eyeball estimate is said out loud (US units everywhere). */
export function aboutFeet(meters: number): string {
  const feet = metersToFeet(meters);
  const to = feet < 20 ? 1 : feet < 1000 ? 5 : 50;
  return (Math.round(feet / to) * to).toLocaleString('en-US');
}

/** From here a distance is said in miles. */
const HALF_MILE_M = 804.672;

/** Any distance, rounded as {@link aboutFeet} rounds one: feet to half a mile, then miles. */
export function aboutDistance(meters: number): string {
  if (meters < HALF_MILE_M) return `${aboutFeet(meters)} ft`;
  const miles = metersToMiles(meters).toFixed(1).replace(/\.0$/, '');
  return `${miles} ${miles === '1' ? 'mile' : 'miles'}`;
}
