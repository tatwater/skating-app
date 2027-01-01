import {
  asksForPlace,
  type BBox,
  type LatLng,
  type Projection,
  placeBox,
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

/** The same on a lake shown whole: its bay, whatever is marked in it, or the lake; `null` for a press on the map. */
const askedOfShort = (where: Where | undefined): string | null => {
  if (where?.subAreaId !== undefined) return `bay:${where.subAreaId}`;
  return where?.point !== undefined && where.point.byName !== true ? null : WHOLE;
};
const WHOLE = 'lake';

/** The framing that holds a lake short enough to show whole, and has the camera to put back (`useRingFraming`). */
export interface WholeLake {
  /** Is it on the map? In a frame too small for it there's nothing to go back to, so nothing moves. */
  shown: (map: OverlayMap) => boolean;
  show: (map: OverlayMap) => void;
  /** What it frames: another is another lake, or the same one come in full. */
  of: unknown;
}

/**
 * The map goes where they say: to the bay they pick, on a lake too long to show whole and press the right cove
 * of to the landmark too, and to what's answered already when its question opens. A press on the map never
 * moves it from under them. Leaving the question puts it back as it was.
 */
export function usePlaceFraming(
  map: OverlayMap | null,
  lake: WhereLake | null,
  mode: ConsoleMode | null,
  headRoom: number | ((paneWidth: number) => number),
  /** For a lake short enough to show whole; `null` till there's one to show. */
  whole: WholeLake | null = null,
): void {
  const where = mode?.kind === 'where' ? mode : null;
  const long = asksForPlace(lake);
  const on = where !== null && long;
  const question = where?.label;
  const asked = askedFor(where?.where);
  const latest = useRef({ lake, where: where?.where, headRoom, whole });
  latest.current = { lake, where: where?.where, headRoom, whole };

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

  /** The map's camera on the answer's stretch of the lake; `false` where it has none, or there's no room. */
  const goTo = useRef((to: OverlayMap): boolean => {
    const now = latest.current;
    const box = placeBox(now.lake, now.where);
    if (box === null) return false;
    const projection = mapProjection(to);
    const head = typeof now.headRoom === 'number' ? now.headRoom : now.headRoom(projection.width);
    const camera = boxCamera(projection, box, to.getZoom?.() ?? 0, head);
    if (camera !== null) (to.easeTo ?? to.jumpTo)?.call(to, camera);
    return camera !== null;
  }).current;

  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!on || map === null || question === undefined) {
      opened.current = null;
      return;
    }
    const opening = opened.current !== question;
    opened.current = question;
    if (opening || asked !== null) goTo(map);
  }, [map, on, question, asked, goTo]);

  const short = where !== null && !long && whole !== null;
  const askedShort = askedOfShort(where?.where);
  const marked = where?.where?.point?.coord;
  const spot = marked === undefined ? null : `${marked.lat},${marked.lng}`;
  const of = whole?.of;
  const at = useRef<{
    of: unknown;
    question: string | undefined;
    asked: string | null;
    spot: string | null;
    showing: string;
  } | null>(null);
  // After the ring's own framing, which has just shown the whole of it.
  useEffect(() => {
    const ring = latest.current.whole;
    if (!short || map === null || ring === null || !ring.shown(map)) {
      at.current = null;
      return;
    }
    const was = at.current?.of === of ? at.current : null;
    const opening = was?.question !== question;
    const showing = was?.showing ?? WHOLE;
    // The bay let go of by its chip, with the spot still where it was: that was no press on the map.
    const letGo = askedShort === null && was !== null && was.asked !== null && was.spot === spot;
    const next = askedShort ?? (opening || letGo ? WHOLE : showing);
    at.current = { of, question, asked: askedShort, spot, showing: next };
    if (next === showing) return;
    // A bay nobody has the shape of is somewhere on the lake, which is then what to show.
    if (next !== WHOLE && goTo(map)) return;
    at.current.showing = WHOLE;
    if (showing !== WHOLE) ring.show(map);
  }, [map, short, question, askedShort, spot, of, goTo]);
}
