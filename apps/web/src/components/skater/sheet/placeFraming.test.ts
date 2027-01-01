import {
  haversineMeters,
  type LatLng,
  landmarkKeepMeters,
  markSpot,
  outlineReachMeters,
  type Projection,
  placeBox,
  type Where,
} from '@skating/core';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ConsoleMode } from './ConsoleMode';
import type { OverlayMap } from './InstrumentOverlay';
import { mapProjection } from './instrumentProjection';
import { LONG_LAKE, LONG_LAKE_OUTLINE, landmarkNamed } from './longLakeStoryData';
import { boxCamera, usePlaceFraming } from './placeFraming';
import type { SheetBody } from './useSheetBody';

const burlington = landmarkNamed('Burlington');
const named: Where = {
  point: {
    coord: burlington.point,
    radiusMeters: 75,
    name: burlington.name,
    landmarkId: burlington._id,
    byName: true,
  },
};
const SHORT: SheetBody = {
  ...LONG_LAKE,
  polygon: {
    type: 'Polygon',
    coordinates: [
      [
        [-73.3, 44.5],
        [-73.25, 44.5],
        [-73.25, 44.55],
        [-73.3, 44.5],
      ],
    ],
  },
};

/** A flat map 500 by 700 px that goes where it's told. */
function fakeMap() {
  let center: LatLng = { lat: 44.3, lng: -73.3 };
  let zoom = 0;
  const scale = () => 400 * 2 ** zoom;
  const go = vi.fn((camera: { center: LatLng; zoom?: number }) => {
    center = camera.center;
    zoom = camera.zoom ?? zoom;
  });
  const map: OverlayMap = {
    project: ([lng, lat]) => ({
      x: 250 + (lng - center.lng) * scale(),
      y: 350 - (lat - center.lat) * scale(),
    }),
    unproject: ([x, y]) => ({
      lng: center.lng + (x - 250) / scale(),
      lat: center.lat - (y - 350) / scale(),
    }),
    getContainer: () => ({ clientWidth: 500, clientHeight: 700 }) as HTMLElement,
    getCenter: () => center,
    getZoom: () => zoom,
    jumpTo: go,
    on: () => {},
    off: () => {},
  };
  return { map, go, at: () => ({ center, zoom }) };
}

describe('placeBox', () => {
  it('shows all the water that would still be called by the landmark', () => {
    const box = placeBox(LONG_LAKE, named);
    if (box === null) throw new Error('no box');
    const keep = landmarkKeepMeters(outlineReachMeters(LONG_LAKE_OUTLINE));
    const top = { lat: box.maxLat, lng: burlington.point.lng };
    expect(haversineMeters(burlington.point, top)).toBeGreaterThan(keep * 0.99);
  });

  it('a spot with the lake round it, a bay, and nothing for the whole lake or a short one', () => {
    const spot = markSpot(undefined, { lat: 44.3, lng: -73.33 }, LONG_LAKE);
    const box = placeBox(LONG_LAKE, spot);
    expect(box !== null && box.maxLat - box.minLat).toBeCloseTo(2_000 / 111_195, 3);
    expect(placeBox(LONG_LAKE, { subAreaId: 'malletts' })).toEqual({
      minLat: 44.545,
      maxLat: 44.62,
      minLng: -73.31,
      maxLng: -73.21,
    });
    expect(placeBox(LONG_LAKE, { subAreaId: 'gone' })).toBeNull();
    expect(placeBox(LONG_LAKE, { extent: 'patches' })).toBeNull();
    expect(placeBox(SHORT, named)).toBeNull();
    expect(placeBox(null, named)).toBeNull();
  });
});

describe('boxCamera', () => {
  it('fits the stretch under the frame’s top and over its key', () => {
    const { map } = fakeMap();
    const box = placeBox(LONG_LAKE, named);
    if (box === null) throw new Error('no box');
    const camera = boxCamera(mapProjection(map), box, 0, 90);
    if (camera === null) throw new Error('no camera');
    map.jumpTo?.(camera);
    const top = map.project([box.minLng, box.maxLat]);
    const foot = map.project([box.maxLng, box.minLat]);
    expect(top.y).toBeGreaterThanOrEqual(90);
    expect(foot.y).toBeLessThanOrEqual(700);
    expect(top.x).toBeGreaterThanOrEqual(0);
    expect(foot.x).toBeLessThanOrEqual(500);
  });

  it('has none for a frame with no room', () => {
    const flat = { ...mapProjection(fakeMap().map), width: 10 } as Projection;
    expect(
      boxCamera(flat, { minLat: 44, maxLat: 44.1, minLng: -73, maxLng: -72.9 }, 0, 0),
    ).toBeNull();
  });
});

describe('usePlaceFraming', () => {
  const where = (w?: Where, label = 'Open water'): ConsoleMode => ({
    kind: 'where',
    label,
    where: w,
    onChange: () => {},
  });
  const use = (lake: SheetBody, first: ConsoleMode | null) => {
    const fake = fakeMap();
    const hook = renderHook(
      ({ mode }: { mode: ConsoleMode | null }) => usePlaceFraming(fake.map, lake, mode, 0),
      { initialProps: { mode: first } },
    );
    return { ...fake, ask: (mode: ConsoleMode | null) => hook.rerender({ mode }) };
  };

  it('goes to the landmark they pick, and back to the lake when they leave the question', () => {
    const { go, at, ask } = use(LONG_LAKE, where());
    expect(go).not.toHaveBeenCalled();
    const before = at();
    ask(where(named));
    expect(haversineMeters(at().center, burlington.point)).toBeLessThan(1_000);
    expect(at().zoom).toBeGreaterThan(0);
    ask(null);
    expect(at()).toEqual(before);
  });

  it('a press on the water never moves it from under them', () => {
    const { go, ask } = use(LONG_LAKE, where(named));
    expect(go).toHaveBeenCalledTimes(1);
    ask(where(markSpot(named, { lat: 44.476, lng: -73.23 }, LONG_LAKE)));
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('opens on what’s answered already, and goes to the next question’s own', () => {
    const spot = markSpot(undefined, { lat: 44.3, lng: -73.33 }, LONG_LAKE);
    const { at, ask } = use(LONG_LAKE, where(spot));
    expect(at().center.lat).toBeCloseTo(44.3, 2);
    ask(where({ subAreaId: 'malletts' }, 'Skim ice'));
    expect(at().center.lat).toBeCloseTo(44.5825, 2);
  });

  it('leaves a lake short enough to show whole as it is', () => {
    const { go } = use(SHORT, where(named));
    expect(go).not.toHaveBeenCalled();
  });
});
