import { haversineMeters, type LatLng } from './geometry';
import { HAZARD_BUFFER_STEPS_M } from './hazardDraft';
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

/** An area that follows a shore: how much of it, and how far out it reaches. */
export interface DrawnShore {
  alongMeters: number;
  outMeters: number;
}

/** How far off a band's own size an end cut across it, and its sides, can be: they were rounded to be stored. */
const END_OFF = 0.02;
const SIDES_OFF = 0.15;
/** More corners than anybody draws by hand: from here one square end says it, since the other can be left round. */
const DERIVED_CORNERS = 10;

/**
 * An area that was drawn as a stretch of shore, by its own outline: it stops square, as wide there as the band
 * is, which is one of the depths there are to pick, and it's that wide all along. `undefined` for any other area,
 * and for a stretch neither end of which could be cut square. (`shoreStretchOf` reads one back whole, but needs
 * the lake's outline to do it, which a list of hazards doesn't have.)
 */
export function drawnShore({ geometry }: HazardShape): DrawnShore | undefined {
  if (geometry.type !== 'Polygon' || geometry.coordinates.length !== 1) return undefined;
  const ring = (geometry.coordinates[0] ?? []) as readonly number[][];
  const [origin] = ring;
  if (origin === undefined) return undefined;
  const M = 111_195;
  const [lng0 = 0, lat0 = 0] = origin;
  const cos = Math.cos((lat0 * Math.PI) / 180);
  const flat = ring.map(
    ([lng = 0, lat = 0]) => [(lng - lng0) * cos * M, (lat - lat0) * M] as const,
  );
  let [twice, round] = [0, 0];
  const sides: number[] = [];
  for (let i = 0; i + 1 < flat.length; i++) {
    const [ax, ay] = flat[i] as readonly [number, number];
    const [bx, by] = flat[i + 1] as readonly [number, number];
    twice += ax * by - bx * ay;
    const side = Math.hypot(bx - ax, by - ay);
    round += side;
    sides.push(side);
  }
  const area = Math.abs(twice) / 2;
  let best: (DrawnShore & { off: number }) | undefined;
  for (const outMeters of HAZARD_BUFFER_STEPS_M) {
    const wide = 2 * outMeters;
    const ends = sides.filter((side) => Math.abs(side - wide) <= wide * END_OFF).length;
    if (ends < (sides.length < DERIVED_CORNERS ? 2 : 1)) continue;
    const alongMeters = area / wide;
    const off = Math.abs(round - 2 * (alongMeters + wide)) / round;
    if (off <= SIDES_OFF && off < (best?.off ?? Number.POSITIVE_INFINITY))
      best = { alongMeters, outMeters, off };
  }
  return best && { alongMeters: best.alongMeters, outMeters: best.outMeters };
}
