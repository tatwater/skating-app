/** Where a camera looks: a direction and a width, set by a person, since no source gives either. */

import { destinationPoint, haversineMeters, type LatLng } from '../geometry';
import {
  MAX_VIEW_WIDTH_DEG,
  MIN_VIEW_WIDTH_DEG,
  SAME_SPOT_METERS,
  VIEW_WEDGE_METERS,
} from './settings';

/** The direction a camera points, degrees clockwise from north, and how wide it sees. */
export interface CameraFacing {
  bearingDeg: number;
  widthDeg: number;
}

const ARC_STEP_DEG = 5;

/** A facing as stored: the direction in [0, 360), the width held to its bounds; `null` if not numbers. */
export function normalizeFacing(facing: CameraFacing): CameraFacing | null {
  const { bearingDeg, widthDeg } = facing;
  if (!Number.isFinite(bearingDeg) || !Number.isFinite(widthDeg)) return null;
  // `+ 0` turns -0 into 0; the last `% 360` catches a tiny negative that rounds up to 360.
  const bearing = ((((bearingDeg % 360) + 360) % 360) + 0) % 360;
  return {
    bearingDeg: bearing,
    widthDeg: Math.min(MAX_VIEW_WIDTH_DEG, Math.max(MIN_VIEW_WIDTH_DEG, widthDeg)),
  };
}

/** The bearings along the wedge's far edge, left to right. */
function arcBearings({ bearingDeg, widthDeg }: CameraFacing): number[] {
  const steps = Math.ceil(widthDeg / ARC_STEP_DEG);
  return Array.from(
    { length: steps + 1 },
    (_, i) => bearingDeg - widthDeg / 2 + (widthDeg * i) / steps,
  );
}

/** The view wedge as a closed GeoJSON ring (`[lng, lat]`); a full circle has no point at the pin. */
export function viewWedgeRing(
  pin: LatLng,
  facing: CameraFacing,
  meters: number = VIEW_WEDGE_METERS,
): [number, number][] {
  const edge = arcBearings(facing).map((b): [number, number] => {
    const p = destinationPoint(pin, b, meters);
    return [p.lng, p.lat];
  });
  const open: [number, number][] =
    facing.widthDeg >= 360 ? edge.slice(0, -1) : [[pin.lng, pin.lat], ...edge];
  return [...open, open[0] as [number, number]];
}

/** The view wedge as an SVG path around `(0, 0)`, north up, `radius` px long. */
export function viewWedgePath(facing: CameraFacing, radius: number): string {
  const at = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return `${(radius * Math.sin(rad)).toFixed(2)} ${(-radius * Math.cos(rad)).toFixed(2)}`;
  };
  const points = arcBearings(facing).map(at);
  return `M ${facing.widthDeg >= 360 ? '' : '0 0 L '}${points.join(' L ')} Z`;
}

/**
 * Cameras on the same spot, together, each group and its members in the order given. Nearness carries
 * (a row of cameras along one dock is one spot), so the groups don't depend on the order.
 */
export function groupBySpot<T extends { pin: LatLng }>(
  cameras: readonly T[],
  withinMeters: number = SAME_SPOT_METERS,
): T[][] {
  const left = new Set(cameras.keys());
  const groups: T[][] = [];
  for (const start of cameras.keys()) {
    if (!left.delete(start)) continue;
    const group = [start];
    for (const member of group) {
      for (const other of left) {
        const [a, b] = [cameras[member] as T, cameras[other] as T];
        if (haversineMeters(a.pin, b.pin) > withinMeters) continue;
        left.delete(other);
        group.push(other);
      }
    }
    groups.push(group.sort((a, b) => a - b).map((i) => cameras[i] as T));
  }
  return groups;
}
