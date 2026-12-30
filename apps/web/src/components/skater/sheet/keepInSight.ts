import type { FeatureCollection, Position } from 'geojson';
import type * as maplibregl from 'maplibre-gl';

type SightMap = Pick<maplibregl.Map, 'project' | 'getContainer' | 'panBy'>;

/** The least between what was drawn and the pane's edge, px: a mark's own size. */
const EDGE = 32;

function* positionsOf(coordinates: unknown): Generator<Position> {
  if (!Array.isArray(coordinates)) return;
  if (typeof coordinates[0] === 'number') yield coordinates as Position;
  else for (const inner of coordinates) yield* positionsOf(inner);
}

/**
 * How far one axis has to move for `from`–`to` to be inside `size`. Something longer than the pane, a
 * ridge they've zoomed in on an end of, stays as they have it while any of it shows, and comes back by
 * its middle.
 */
function shift(from: number, to: number, size: number): number {
  if (to - from > size - 2 * EDGE)
    return from <= size - EDGE && to >= EDGE ? 0 : (from + to) / 2 - size / 2;
  if (from < EDGE) return from - EDGE;
  return Math.max(0, to - (size - EDGE));
}

/**
 * Moves the map just enough that what's being drawn is in its pane. For a pane that has just got smaller:
 * a spot placed low on a phone's map was under the questions, by a line saying to drag it.
 */
export function keepInSight(map: SightMap, drawn: FeatureCollection): void {
  const points = drawn.features.flatMap((feature) =>
    'coordinates' in feature.geometry
      ? [...positionsOf(feature.geometry.coordinates)].map(([lng = 0, lat = 0]) =>
          map.project([lng, lat]),
        )
      : [],
  );
  if (points.length === 0) return;
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const { clientWidth, clientHeight } = map.getContainer();
  const by: [number, number] = [
    shift(Math.min(...xs), Math.max(...xs), clientWidth),
    shift(Math.min(...ys), Math.max(...ys), clientHeight),
  ];
  if (by[0] !== 0 || by[1] !== 0) map.panBy(by, { animate: false });
}
