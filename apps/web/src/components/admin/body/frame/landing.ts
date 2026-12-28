import { distanceToPolygonMeters, type LatLng, snapToEdge } from '@skating/core';

import type { MapToolEngine } from './mapTool';

/**
 * Where a pointer (or a pasted coordinate) at `p` puts the mark of a tool that snaps to an outline:
 * the nearest spot on its edge, or `p` itself past the snap's reach (`snapWithinM`). One rule for the
 * map's dot, the coordinates shown in its corner, and the ones pasted into a task.
 */
export function snapWithin(
  p: LatLng,
  outline: GeoJSON.Polygon | GeoJSON.MultiPolygon,
  withinM?: number,
): LatLng {
  return withinM !== undefined && distanceToPolygonMeters(p, outline as never) > withinM
    ? p
    : snapToEdge(p, outline as never);
}

/** A tool's own landing rule, or `null` when its mark goes exactly where the pointer is. */
export function landingOf(engine: MapToolEngine): ((p: LatLng) => LatLng) | null {
  if (engine.kind !== 'point' || engine.snapTo === undefined) return null;
  const { snapTo, snapWithinM } = engine;
  return (p) => snapWithin(p, snapTo, snapWithinM);
}
