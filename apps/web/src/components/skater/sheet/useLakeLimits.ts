import type { LatLng } from '@skating/core';
import type * as maplibregl from 'maplibre-gl';
import { LngLat } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import type { Padding } from '@/lib/mapSurface';
import type { LngLatBox } from './instrumentFeatures';
import { boxAround, furthestOut, heldOver } from './lakeLimits';

const paneOf = (map: Pick<maplibregl.Map, 'getContainer'>) => {
  const { clientWidth, clientHeight } = map.getContainer();
  return { width: clientWidth, height: clientHeight };
};

/** The most of a pane's height the room round its lake takes: MapLibre won't fit a box in what's left of none. */
const MOST_ROOM = 3 / 4;

/** Room around a lake as it's framed, px: the key runs along the foot (30 px of it), `head` lies over the top. */
export const fitRoom = (map: Pick<maplibregl.Map, 'getContainer'>, head: number): Padding => {
  const { width, height } = paneOf(map);
  const side = width < 640 ? 24 : 48;
  const [top, bottom] = [24 + head, 54];
  // A pane with no size yet says nothing of what fits.
  const tight = height > 0 ? Math.min(1, (height * MOST_ROOM) / (top + bottom)) : 1;
  return { top: top * tight, right: side, bottom: bottom * tight, left: side };
};

/**
 * Holds a live map to its lake (`lakeLimits`): how far it's dragged, and how far out it's zoomed. The limits
 * are the map's own, so a wheel, a pinch, the buttons, the arrow keys and a flick all stop at them.
 *
 * **It never zooms a map that's being looked at.** A pane that changes size may leave the map further out
 * than it would now let them go: they stay there, and only going further is refused. It does bring back one
 * left off its lake, by a smaller pane or by a track taken off.
 */
export function useLakeLimits(
  liveMap: () => maplibregl.Map | null,
  lake: LngLatBox | null,
  reach: LngLatBox | null,
  headRoom: number,
): {
  /** Works out the furthest out again: for a map that has just been framed. */
  setFloor: (map: maplibregl.Map) => void;
  /** Lets the map go somewhere past the lake's reach: where the person is standing, up the shore. */
  alsoReach: (at: LatLng | null) => void;
} {
  const also = useRef<LatLng | null>(null);
  const setFloor = (map: maplibregl.Map) => {
    const pane = paneOf(map);
    if (lake === null || reach === null || !(pane.width > 0 && pane.height > 0)) return;
    const floor = furthestOut(lake, reach, pane, fitRoom(map, headRoom));
    map.setMinZoom(Math.min(floor, map.getZoom(), map.getMaxZoom()));
  };
  const latest = useRef(setFloor);
  latest.current = setFloor;

  const reachKey = JSON.stringify(reach);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the box compares by its serialized key.
  useEffect(() => {
    const map = liveMap();
    if (map === null || reach === null) return;
    const before = map.getCenter();
    map.setTransformConstrain((center, zoom) => {
      const held = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), zoom));
      const box = also.current === null ? reach : boxAround(reach, [also.current]);
      const { lng, lat } = heldOver(box, paneOf(map), center, held);
      return { center: new LngLat(lng, lat), zoom: held };
    });
    const { lng, lat } = map.getCenter();
    // Brought back by the new hold (a track taken off): MapLibre says nothing of it, and the marks listen.
    if (lng !== before.lng || lat !== before.lat) map.jumpTo({ center: [lng, lat] });
    const onResize = () => latest.current(map);
    onResize();
    map.on('resize', onResize);
    return () => {
      map.off('resize', onResize);
    };
  }, [liveMap, reachKey]);

  return {
    setFloor,
    alsoReach: (at) => {
      also.current = at;
    },
  };
}
