import {
  asksForPlace,
  type BBox,
  expandBBox,
  type LatLng,
  landmarkKeepMeters,
  outlineReachMeters,
  type Projection,
  polygonBBox,
  type Where,
  type WhereLake,
} from '@skating/core';
import { useEffect, useRef } from 'react';
import { MAP_KEY_PX } from '../../kit/map-key';
import type { ConsoleMode } from './ConsoleMode';
import type { OverlayMap } from './InstrumentOverlay';
import { mapProjection } from './instrumentProjection';

/** Clear of the frame's edges, px. */
const FRAME_ROOM_PX = 24;

/** The least of the lake shown round a spot already marked, meters each way: enough to know it by. */
const SPOT_ROOM_M = 1_000;

const boxAbout = ({ lat, lng }: LatLng, meters: number): BBox =>
  expandBBox({ minLat: lat, maxLat: lat, minLng: lng, maxLng: lng }, meters);

/**
 * The stretch of a long lake a question's answer is on: a landmark with all the water that's near it, a bay,
 * or round a spot that's marked. `null` with none of them, or on a lake short enough to show whole.
 */
export function placeBox(lake: WhereLake | null, where: Where | undefined): BBox | null {
  if (!asksForPlace(lake) || !lake?.polygon) return null;
  const point = where?.point;
  if (point?.byName === true)
    return boxAbout(point.coord, landmarkKeepMeters(outlineReachMeters(lake.polygon)));
  if (point !== undefined)
    return boxAbout(point.coord, Math.max(SPOT_ROOM_M, point.radiusMeters * 2));
  const bay = lake.bays.find((b) => b.id === where?.subAreaId)?.polygon;
  return bay ? polygonBBox(bay) : null;
}

/** The camera that fits a stretch of the lake into what a frame's top and its key leave. */
export function boxCamera(
  projection: Projection,
  box: BBox,
  zoom: number,
  headRoom: number,
): { center: LatLng; zoom: number } | null {
  const [left, top] = projection.toXY([box.minLng, box.maxLat]);
  const [right, bottom] = projection.toXY([box.maxLng, box.minLat]);
  const wide = projection.width - 2 * FRAME_ROOM_PX;
  const high = projection.height - headRoom - MAP_KEY_PX - 2 * FRAME_ROOM_PX;
  const closer = Math.min(wide / (right - left), high / (bottom - top));
  if (!(closer > 0) || !Number.isFinite(closer)) return null;
  // Lower by half of what the top takes over the key, as that measures at this zoom.
  const [lng, lat] = projection.fromXY([
    (left + right) / 2,
    (top + bottom) / 2 - (headRoom - MAP_KEY_PX) / 2 / closer,
  ]);
  return { center: { lng, lat }, zoom: zoom + Math.log2(closer) };
}

/** What was asked for by name, which is what the map goes to: never a spot, which it was pressed for. */
const askedFor = (where: Where | undefined): string | null => {
  if (where?.point?.byName === true) return `landmark:${where.point.landmarkId}`;
  return where?.subAreaId !== undefined && where.point === undefined
    ? `bay:${where.subAreaId}`
    : null;
};

/**
 * On a lake too long to show whole and press the right cove of, the map goes where they say: to the landmark
 * or the bay they pick, and to what's answered already when its question opens. A press on the map never
 * moves it from under them. Leaving the question puts it back as it was.
 */
export function usePlaceFraming(
  map: OverlayMap | null,
  lake: WhereLake | null,
  mode: ConsoleMode | null,
  headRoom: number | ((paneWidth: number) => number),
): void {
  const where = mode?.kind === 'where' ? mode : null;
  const on = where !== null && asksForPlace(lake);
  const question = where?.label;
  const asked = askedFor(where?.where);
  const latest = useRef({ lake, where: where?.where, headRoom });
  latest.current = { lake, where: where?.where, headRoom };

  useEffect(() => {
    if (!on || map === null || !map.getZoom || !map.jumpTo) return;
    const before = { center: map.getCenter(), zoom: map.getZoom() };
    return () => {
      // The map may already be gone, as the ring's own framing says (`useRingFraming`).
      try {
        map.jumpTo?.(before);
      } catch {
        // Nothing to put back on a removed map.
      }
    };
  }, [map, on]);

  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!on || map === null || question === undefined) {
      opened.current = null;
      return;
    }
    const opening = opened.current !== question;
    opened.current = question;
    if (!opening && asked === null) return;
    const now = latest.current;
    const box = placeBox(now.lake, now.where);
    if (box === null) return;
    const projection = mapProjection(map);
    const head = typeof now.headRoom === 'number' ? now.headRoom : now.headRoom(projection.width);
    const camera = boxCamera(projection, box, map.getZoom?.() ?? 0, head);
    if (camera !== null) (map.easeTo ?? map.jumpTo)?.call(map, camera);
  }, [map, on, question, asked]);
}
