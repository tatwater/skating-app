import type { Geometry, Position } from 'geojson';
import { haversineMeters, type LatLng, pointInPolygon } from './geometry';
import type { HazardShape } from './hazardGeometry';
import type { HazardType } from './types';

/**
 * Where somebody got across a ridge or a crack: a point that belongs on the thing it crosses. Marked by
 * eye beside one, it sent the next person to the ridge a hundred meters from where it held.
 *
 * Nothing here says a ridge can be crossed (D3). It puts a mark a person is making on the ridge they
 * mean.
 */

/** What a person gets across, and what it's called in a sentence. */
const CROSSED: Partial<Record<HazardType, string>> = {
  pressure_ridge: 'pressure ridge',
  ice_heave: 'ice heave',
  wet_crack: 'crack',
};

/** What this is called as something crossed ("crack"); `null` for a hazard nobody crosses. */
export function crossedName(type: HazardType): string | null {
  return CROSSED[type] ?? null;
}

export interface CrossableHazard {
  id: string;
  type: HazardType;
  shape: Pick<HazardShape, 'geometryKind' | 'radiusMeters' | 'bufferMeters'> & {
    geometry: Geometry;
  };
}

export interface OnCrossable {
  /** The nearest place on it. */
  at: LatLng;
  id: string;
  type: HazardType;
}

const toLatLng = ([lng = 0, lat = 0]: Position): LatLng => ({ lat, lng });

/** The nearest place to `from` along these points, on a flat map of the few miles around it. */
function nearestAlong(from: LatLng, path: readonly Position[]): LatLng | null {
  const lngScale = Math.cos((from.lat * Math.PI) / 180);
  let best: LatLng | null = path[0] === undefined ? null : toLatLng(path[0]);
  let least = Number.POSITIVE_INFINITY;
  const flat = path.map(([lng = 0, lat = 0]) => [(lng - from.lng) * lngScale, lat - from.lat]);
  for (let i = 1; i < flat.length; i++) {
    const [ax = 0, ay = 0] = flat[i - 1] as number[];
    const [bx = 0, by = 0] = flat[i] as number[];
    const [dx, dy] = [bx - ax, by - ay];
    const run = dx * dx + dy * dy;
    const t = run === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / run));
    const [x, y] = [ax + t * dx, ay + t * dy];
    if (x * x + y * y < least) {
      least = x * x + y * y;
      best = { lat: from.lat + y, lng: from.lng + x / lngScale };
    }
  }
  return best;
}

/** The nearest place on a hazard as it was drawn: along a line, or in an area, or at its nearest edge. */
export function nearestOn(from: LatLng, { shape }: Pick<CrossableHazard, 'shape'>): LatLng | null {
  const { geometry, radiusMeters = 0 } = shape;
  switch (geometry.type) {
    case 'LineString':
      return nearestAlong(from, geometry.coordinates);
    case 'Point': {
      const middle = toLatLng(geometry.coordinates);
      const off = haversineMeters(from, middle);
      if (off <= radiusMeters) return from;
      const t = radiusMeters / off;
      return {
        lat: middle.lat + (from.lat - middle.lat) * t,
        lng: middle.lng + (from.lng - middle.lng) * t,
      };
    }
    case 'Polygon':
    case 'MultiPolygon': {
      if (pointInPolygon(from, geometry)) return from;
      const rings =
        geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat();
      return closest(
        from,
        rings.map((ring) => nearestAlong(from, ring)),
      );
    }
    default:
      return null;
  }
}

function closest(from: LatLng, places: readonly (LatLng | null)[]): LatLng | null {
  return places.reduce<LatLng | null>(
    (best, p) =>
      p !== null && (best === null || haversineMeters(from, p) < haversineMeters(from, best))
        ? p
        : best,
    null,
  );
}

/**
 * The ridge or crack a mark here is on, or is within `reachMeters` of, and the nearest place on it:
 * the nearest one, where there are several. One drawn wider than that is reached from anywhere on what's
 * drawn of it. `null` out of reach of any, where a mark stays where it was put: somebody may have crossed
 * one that nobody has drawn.
 */
export function onCrossable(
  mark: LatLng,
  hazards: readonly CrossableHazard[],
  reachMeters: number,
): OnCrossable | null {
  let best: OnCrossable | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (const hazard of hazards) {
    if (crossedName(hazard.type) === null) continue;
    const at = nearestOn(mark, hazard);
    if (at === null) continue;
    const off = haversineMeters(mark, at);
    if (off <= Math.max(reachMeters, hazard.shape.bufferMeters ?? 0) && off < least) {
      least = off;
      best = { at, id: hazard.id, type: hazard.type };
    }
  }
  return best;
}
