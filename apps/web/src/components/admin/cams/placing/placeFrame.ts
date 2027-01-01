import { type LatLng, viewWedgeRing } from '@skating/core';
import type { BBoxLike } from '@/lib/mapSurface';
import type { LngLat } from '../../body/map/mapDescriptors';
import { boxOf, frameBox, growBox, outlineCoords } from '../../inbox/map/inboxMapFrame';
import { facingOf, type Placement } from './placing';

export type LakeOutline = GeoJSON.Polygon | GeoJSON.MultiPolygon;

/** The least a frame spans round a pin, so there's shore to read it against. */
const PIN_SPAN_M = 900;

const lngLat = ({ lat, lng }: LatLng): LngLat => [lng, lat];

/**
 * Where the map opens and how far it goes: on the pin and its wedge, free to go out to the whole lake.
 * With no pin it opens on the lake. `null` with neither.
 */
export function placeFrame(
  shown: Placement,
  lake: LakeOutline | null,
): { frame: BBoxLike; reach: BBoxLike } | null {
  const shore = lake === null ? [] : outlineCoords(lake);
  const facing = facingOf(shown);
  const [near, ...wedge] =
    shown.point === null
      ? []
      : [lngLat(shown.point), ...(facing === null ? [] : viewWedgeRing(shown.point, facing))];
  const [first, ...rest] = near === undefined ? shore : [near, ...wedge];
  if (first === undefined) return null;
  const frame = growBox(frameBox([first, ...rest], near === undefined ? 400 : PIN_SPAN_M), 0.12);
  const corners: LngLat[] = [
    [frame.minLng, frame.minLat],
    [frame.maxLng, frame.maxLat],
  ];
  return { frame, reach: boxOf([...corners, ...shore]) as BBoxLike };
}
