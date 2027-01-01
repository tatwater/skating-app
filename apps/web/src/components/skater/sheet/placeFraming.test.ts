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

const cove = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-73.27, 44.52],
      [-73.26, 44.52],
      [-73.26, 44.53],
      [-73.27, 44.52],
    ],
  ],
};
const WITH_BAYS: SheetBody = {
  ...SHORT,
  bays: [
    { id: 'mill', name: 'Mill Cove', polygon: cove },
    { id: 'vague', name: 'Back Cove' },
  ],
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

  it('a spot with the lake round it, a bay, and nothing for the whole lake', () => {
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
    // On one shown whole, only its bays are anywhere to go to.
    expect(placeBox(SHORT, named)).toBeNull();
    expect(placeBox(SHORT, spot)).toBeNull();
    expect(placeBox(WITH_BAYS, { subAreaId: 'mill' })).toEqual({
      minLat: 44.52,
      maxLat: 44.53,
      minLng: -73.27,
      maxLng: -73.26,
    });
    expect(placeBox(WITH_BAYS, { subAreaId: 'vague' })).toBeNull();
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
    question: 'Where was it?',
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

  describe('on a lake short enough to show whole', () => {
    const wholeLake = { center: { lat: 44.525, lng: -73.275 }, zoom: 2 };
    /** The ring's own framing, as the overlay hands it over: shown already, and able to show it again. */
    const short = (first: ConsoleMode | null, { shown = true } = {}) => {
      const fake = fakeMap();
      const show = vi.fn(() => fake.map.jumpTo?.(wholeLake));
      fake.map.jumpTo?.(wholeLake);
      fake.go.mockClear();
      const hook = renderHook(
        ({ mode, of }: { mode: ConsoleMode | null; of: string }) =>
          usePlaceFraming(fake.map, WITH_BAYS, mode, 0, { shown: () => shown, show, of }),
        { initialProps: { mode: first, of: 'rough' } },
      );
      return {
        ...fake,
        show,
        ask: (mode: ConsoleMode | null, of = 'rough') => hook.rerender({ mode, of }),
      };
    };
    const inCove = (at: { center: LatLng; zoom: number }) => {
      expect(at.center.lat).toBeCloseTo(44.525, 2);
      expect(at.center.lng).toBeCloseTo(-73.265, 3);
      expect(at.zoom).toBeGreaterThan(wholeLake.zoom);
    };
    const mill: Where = { subAreaId: 'mill' };

    it('goes to the bay they pick, and to the whole of it again when they let it go', () => {
      const { at, ask, show } = short(where());
      ask(where(mill));
      inCove(at());
      ask(where());
      expect(at()).toEqual(wholeLake);
      expect(show).toHaveBeenCalledTimes(1);
    });

    it('a press on the water never moves it, in the bay or out of it', () => {
      const { go, ask } = short(where(mill));
      expect(go).toHaveBeenCalledTimes(1);
      const tapped = markSpot(mill, { lat: 44.522, lng: -73.262 }, WITH_BAYS);
      expect(tapped?.subAreaId).toBe('mill');
      ask(where(tapped));
      ask(where(markSpot(tapped, { lat: 44.505, lng: -73.255 }, WITH_BAYS)));
      expect(go).toHaveBeenCalledTimes(1);
    });

    it('the bay let go of by its chip brings the lake back, with the spot marked in it kept', () => {
      const { at, ask, show } = short(where());
      ask(where(mill));
      const tapped = markSpot(mill, { lat: 44.522, lng: -73.262 }, WITH_BAYS);
      ask(where(tapped));
      inCove(at());
      const point = tapped?.point;
      if (point === undefined) throw new Error('no spot');
      ask(where({ point }));
      expect(at()).toEqual(wholeLake);
      // And only once: a press after it moves nothing.
      ask(where({ point: { ...point, radiusMeters: 200 } }));
      ask(where(markSpot({ point }, { lat: 44.505, lng: -73.255 }, WITH_BAYS)));
      expect(show).toHaveBeenCalledTimes(1);
    });

    it('a part or a landmark off in the rest of the lake brings the lake back', () => {
      const { at, ask } = short(where(mill));
      ask(where(named));
      expect(at()).toEqual(wholeLake);
    });

    it('opens on the bay answered already, and the next question on its own', () => {
      const { at, ask } = short(where(mill));
      inCove(at());
      const spot = markSpot(undefined, { lat: 44.505, lng: -73.255 }, WITH_BAYS);
      ask(where(spot, 'Skim ice'));
      expect(at()).toEqual(wholeLake);
      ask(where(mill));
      inCove(at());
    });

    it('goes to it again once the ring has framed a better outline', () => {
      const { go, at, ask } = short(where(mill));
      go(wholeLake);
      ask(where(mill), 'full');
      inCove(at());
    });

    it('a bay with no shape of its own is somewhere on the lake', () => {
      const { at, ask, show } = short(where());
      ask(where({ subAreaId: 'vague' }));
      expect(show).not.toHaveBeenCalled();
      ask(where(mill));
      ask(where({ subAreaId: 'vague' }));
      expect(at()).toEqual(wholeLake);
    });

    it('moves nothing in a frame too small to have shown the lake, nor with no question open', () => {
      const { go, ask } = short(where(mill), { shown: false });
      ask(null);
      expect(go).not.toHaveBeenCalled();
    });
  });

  it('with no outline of a short lake to go back to, leaves the map as it is', () => {
    const { go } = use(WITH_BAYS, where({ subAreaId: 'mill' }));
    expect(go).not.toHaveBeenCalled();
  });
});
