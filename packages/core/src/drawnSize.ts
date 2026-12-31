import { haversineMeters, type LatLng } from './geometry';
import type { HazardShape } from './hazardGeometry';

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

/**
 * How big a stored drawing is, meters: across for a spot and an area, along for a line. `undefined` where
 * what was stored has no size to say.
 */
export function drawnExtent(shape: HazardShape): number | undefined {
  const at = (ring: readonly number[][]): LatLng[] =>
    ring.map(([lng = Number.NaN, lat = Number.NaN]) => ({ lat, lng }));
  const { geometry } = shape;
  const meters =
    geometry.type === 'Point'
      ? 2 * (shape.radiusMeters ?? 0)
      : geometry.type === 'LineString'
        ? pathMeters(at(geometry.coordinates))
        : widestMeters(
            at(
              geometry.type === 'Polygon'
                ? (geometry.coordinates[0] ?? [])
                : geometry.coordinates.flatMap((part) => part[0] ?? []),
            ),
          );
  return meters > 0 ? meters : undefined;
}
