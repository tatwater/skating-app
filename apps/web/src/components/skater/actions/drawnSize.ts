import { haversineMeters, type LatLng } from '@skating/core';

/**
 * How big a drawing is: a line's length, an area's widest. Said the way a person says one they've eyed
 * (`aboutLength`), it is about what was drawn, never a survey, and never a word about the ice (D3).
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
