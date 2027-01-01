import {
  type BBox,
  destinationPoint,
  type LatLng,
  type LngLat,
  outlineInBox,
  type Projection,
  polygonBBox,
  silhouetteProjection,
  silhouetteRings,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';

/** The drawing's own units: the picture's shape, 16 by 9. */
export const DRAWING = { width: 320, height: 180, pad: 12 };
/** The most of a lake a drawing shows, across: past it a camera's shore can't be told from another. */
const WINDOW_METERS = 6_000;

export interface CamDrawing {
  rings: LngLat[][];
  projection: Projection;
}

/** A box around a point, `meters` across and the drawing's shape. */
function windowOn(center: LatLng, meters: number): BBox {
  const high = (meters * DRAWING.height) / DRAWING.width;
  const to = (bearing: number, m: number) => destinationPoint(center, bearing, m);
  return {
    minLat: to(180, high / 2).lat,
    maxLat: to(0, high / 2).lat,
    minLng: to(270, meters / 2).lng,
    maxLng: to(90, meters / 2).lng,
  };
}

const within = (box: BBox, p: LatLng): BBox => ({
  minLat: Math.min(box.minLat, p.lat),
  maxLat: Math.max(box.maxLat, p.lat),
  minLng: Math.min(box.minLng, p.lng),
  maxLng: Math.max(box.maxLng, p.lng),
});

/** The lake as its camera's drawing shows it: all of it, or on a big one the shore around the camera. */
export function camDrawing(outline: Polygon | MultiPolygon, pin: LatLng | null): CamDrawing {
  const { width, height, pad } = DRAWING;
  const all = polygonBBox(outline);
  const whole = silhouetteProjection(pin === null ? all : within(all, pin), width, height, pad);
  if (pin === null || (width - 2 * pad) / whole.pxPerMeter <= WINDOW_METERS) {
    return { rings: silhouetteRings(outline).rings, projection: whole };
  }
  // Cut a little outside what's drawn, so a cut edge is never seen and taken for shore.
  const near = outlineInBox(outline, windowOn(pin, WINDOW_METERS * 1.2));
  return {
    rings: near === null ? [] : silhouetteRings(near).rings,
    projection: silhouetteProjection(windowOn(pin, WINDOW_METERS), width, height, 0),
  };
}
