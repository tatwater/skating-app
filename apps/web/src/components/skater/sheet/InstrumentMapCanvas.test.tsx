import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Polygon } from 'geojson';
import { LngLat } from 'maplibre-gl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import InstrumentMapCanvas, { INSTRUMENT_SOURCES } from './InstrumentMapCanvas';

const h = vi.hoisted(() => ({
  options: null as null | { fitBounds: unknown; onLoad: (map: unknown) => void },
  map: null as null | FakeMap,
  loaded: false,
}));

class FakeMap {
  sources = new Map<string, unknown>();
  layers: string[] = [];
  bound = new Map<string, ((e: unknown) => void)[]>();
  /** Everything that's listening for one thing, told at once. */
  handlers = {
    get: (event: string) => (e: unknown) => {
      for (const handler of this.bound.get(event) ?? []) handler(e);
    },
  };
  /** What it shows: the last box it was fitted to. */
  shown: [[number, number], [number, number]] = [
    [-180, -90],
    [180, 90],
  ];
  fitBounds = vi.fn((box: FakeMap['shown']) => {
    this.shown = box;
  });
  getBounds = () => ({ toArray: () => this.shown });
  keyboard = { enable: vi.fn(), disable: vi.fn() };
  canvas = Object.assign(document.createElement('canvas'), { tabIndex: 0 });
  inside = document.createElement('div');
  getCanvas = () => this.canvas;
  getCanvasContainer = () => this.inside;
  getContainer = () => this.inside;
  getCenter = () => this.center;
  zoom = 13;
  getZoom = () => this.zoom;
  getMaxZoom = () => 20;
  min = 0;
  getMinZoom = () => this.min;
  setMinZoom = vi.fn((zoom: number) => {
    this.min = zoom;
  });
  constrain: null | ((center: LngLat, zoom: number) => { center: LngLat; zoom: number }) = null;
  setTransformConstrain = vi.fn((constrain: FakeMap['constrain']) => {
    this.constrain = constrain;
  });
  center = { lat: 43.66, lng: -72.16 };
  jumpTo = vi.fn();
  size(width: number, height: number) {
    Object.defineProperties(this.inside, {
      clientWidth: { value: width, configurable: true },
      clientHeight: { value: height, configurable: true },
    });
  }
  zoomTo = vi.fn();
  moving = false;
  isMoving = () => this.moving;
  once = vi.fn();
  /** A hundred-thousandth of a degree to the px: 0.8 m or so. */
  project = ([lng, lat]: [number, number]) => ({ x: (lng + 72.2) * 1e5, y: (43.7 - lat) * 1e5 });
  unproject = ([x, y]: [number, number]) => ({ lng: x / 1e5 - 72.2, lat: 43.7 - y / 1e5 });
  off(event: string, handler: (e: unknown) => void) {
    this.bound.set(
      event,
      (this.bound.get(event) ?? []).filter((one) => one !== handler),
    );
  }
  addSource(id: string, spec: { data: unknown }) {
    this.sources.set(id, spec.data);
  }
  addLayer(spec: { id: string }) {
    this.layers.push(spec.id);
  }
  getSource(id: string) {
    return { setData: (d: unknown) => this.sources.set(id, d) };
  }
  on(event: string, handler: (e: unknown) => void) {
    this.bound.set(event, [...(this.bound.get(event) ?? []), handler]);
  }
}

vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('@/components/theme-provider', () => ({ useTheme: () => ({ resolvedTheme: 'dark' }) }));
vi.mock('@/lib/mapCanvas', () => ({
  // The real one: the container's class is the module's rule, not the hook's (`MapContainer.stories`).
  MAP_CONTAINER_CLASS: 'size-full',
  useMapCanvas: (options: { fitBounds: unknown; onLoad: (map: unknown) => void }) => {
    h.options = options;
    if (h.map === null) {
      h.map = new FakeMap();
      options.onLoad(h.map);
    }
    return {
      containerRef: { current: null },
      mapRef: { current: h.map },
      loaded: h.loaded,
      liveMap: () => (h.loaded ? h.map : null),
    };
  },
}));

const LAKE: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-72.2, 43.6],
      [-72.1, 43.6],
      [-72.1, 43.7],
      [-72.2, 43.6],
    ],
  ],
};
const input = { polygon: LAKE, pins: [], hazards: [], photos: [] };

beforeEach(() => {
  h.options = null;
  h.map = null;
  h.loaded = true;
});

describe('the instrument’s map', () => {
  it('frames the one lake and draws it and its track (the marks are DOM, over it)', async () => {
    render(<InstrumentMapCanvas input={input} />);
    expect(h.options?.fitBounds).toEqual([
      [-72.2, 43.6],
      [-72.1, 43.7],
    ]);
    expect(h.map?.layers).toEqual([
      'instrument-lake-fill',
      'instrument-lake-line',
      'instrument-hazard-fill',
      'instrument-hazard-outline-provisional',
      'instrument-hazard-outline-confirmed',
      'instrument-track',
      'instrument-landmark-label',
      'instrument-bay-label',
    ]);
    await waitFor(() =>
      expect(
        (h.map as FakeMap).sources.get(INSTRUMENT_SOURCES.lake) as { features: unknown[] },
      ).toMatchObject({ features: [expect.anything()] }),
    );
    expect(h.map?.fitBounds).toHaveBeenCalled();
  });

  it('has a crosshair while a click places something, and the map’s own hand when it doesn’t', () => {
    const { rerender, unmount } = render(<InstrumentMapCanvas input={input} />);
    const cursor = () => (h.map as FakeMap).getCanvas().style.cursor;
    expect(cursor()).toBe('');
    rerender(<InstrumentMapCanvas input={input} aim />);
    expect(cursor()).toBe('crosshair');
    rerender(<InstrumentMapCanvas input={input} />);
    expect(cursor()).toBe('');
    rerender(<InstrumentMapCanvas input={input} aim />);
    unmount();
    expect(cursor()).toBe('');
  });

  it('opens on the bay it was opened from, unless somebody has moved it while the bay landed', () => {
    const frame = { minLat: 43.61, minLng: -72.14, maxLat: 43.63, maxLng: -72.12 };
    const { rerender } = render(<InstrumentMapCanvas input={input} />);
    const map = h.map as FakeMap;
    const last = () => map.fitBounds.mock.lastCall?.[0];
    rerender(<InstrumentMapCanvas input={{ ...input, frame }} />);
    expect(last()).toEqual([
      [-72.14, 43.61],
      [-72.12, 43.63],
    ]);
    // The map isn't built over again for it.
    expect(h.options?.fitBounds).toEqual([
      [-72.2, 43.6],
      [-72.1, 43.7],
    ]);
    const before = map.fitBounds.mock.calls.length;
    map.handlers.get('movestart')({ originalEvent: {} });
    rerender(<InstrumentMapCanvas input={{ ...input, frame: { ...frame, minLat: 43.6 } }} />);
    expect(map.fitBounds).toHaveBeenCalledTimes(before);
    // Another lake is another map to look at.
    const other = { ...LAKE, coordinates: [LAKE.coordinates[0]?.slice(0, 2) ?? []] };
    rerender(<InstrumentMapCanvas input={{ ...input, polygon: other }} />);
    expect(map.fitBounds).toHaveBeenCalledTimes(before + 1);
  });

  describe('what was just chosen', () => {
    const frame = { minLat: 43.61, minLng: -72.14, maxLat: 43.63, maxLng: -72.12 };
    const BAY = [
      [-72.14, 43.61],
      [-72.12, 43.63],
    ];
    const WHOLE = [
      [-72.2, 43.6],
      [-72.1, 43.7],
    ];
    const inBay = { lat: 43.62, lng: -72.13 };
    const across = { lat: 43.6, lng: -72.19 };
    const upTheRoad = { lat: 43.59, lng: -72.21 };
    const canvas = (chosen: { lat: number; lng: number }[]) => (
      <InstrumentMapCanvas input={{ ...input, frame, chosen }} />
    );
    const fits = () => (h.map as FakeMap).fitBounds.mock.calls.map((c) => c[0]);

    it('opens on the bay while it’s all in there, and on the lake when some isn’t', () => {
      render(canvas([inBay]));
      expect(fits()).toEqual([BAY]);
      h.map = null;
      render(canvas([inBay, across]));
      expect(fits()).toEqual([WHOLE]);
    });

    it('comes into view when it’s elsewhere on the lake, even on a map somebody moved', () => {
      const { rerender } = render(canvas([]));
      rerender(canvas([inBay]));
      // In view already: the map stays where they had it.
      expect(fits()).toEqual([BAY]);
      (h.map as FakeMap).handlers.get('movestart')({ originalEvent: {} });
      rerender(canvas([inBay, across]));
      expect(fits()).toEqual([BAY, WHOLE]);
      // Taken back, nothing new has to be seen.
      rerender(canvas([inBay]));
      expect(fits()).toHaveLength(2);
      // A lot off the water has room made for it.
      rerender(canvas([inBay, upTheRoad]));
      expect(fits().at(-1)).toEqual([
        [-72.21, 43.59],
        [-72.1, 43.7],
      ]);
    });
  });

  it('writes the names its lake’s page has, and draws what its hazards cover', () => {
    const places = {
      landmarks: { type: 'FeatureCollection' as const, features: [] },
      bays: { type: 'FeatureCollection' as const, features: [] },
    };
    const hazardShapes = { type: 'FeatureCollection' as const, features: [] };
    render(<InstrumentMapCanvas input={{ ...input, places, hazardShapes }} />);
    expect(h.map?.sources.get(INSTRUMENT_SOURCES.hazards)).toBe(hazardShapes);
    expect(h.map?.sources.get(INSTRUMENT_SOURCES.landmarks)).toBe(places.landmarks);
    expect(h.map?.sources.get(INSTRUMENT_SOURCES.bays)).toBe(places.bays);
  });

  it('hands a click back as a coordinate', () => {
    const onPick = vi.fn();
    render(<InstrumentMapCanvas input={input} onPick={onPick} />);
    const press = (target: Element | undefined) =>
      h.map?.handlers.get('click')?.({
        lngLat: { lat: 43.65, lng: -72.15 },
        originalEvent: { target },
      });
    press(h.map?.canvas);
    expect(onPick).toHaveBeenCalledExactlyOnceWith({ lat: 43.65, lng: -72.15 });
    // The key is inside the map now, so a press on it comes here too, and is no place on the lake.
    press(h.map?.inside);
    expect(onPick).toHaveBeenCalledOnce();
    // Except on a mark, which is somewhere on the lake.
    const marks = document.createElement('div');
    marks.dataset.slot = 'instrument-marks';
    press(marks.appendChild(document.createElement('span')));
    expect(onPick).toHaveBeenCalledTimes(2);
  });

  it('takes a double click as one spot, not two on top of each other', () => {
    const onPick = vi.fn();
    render(<InstrumentMapCanvas input={input} onPick={onPick} />);
    for (const detail of [1, 2])
      h.map?.handlers.get('click')?.({
        lngLat: { lat: 43.65, lng: -72.15 },
        originalEvent: { target: h.map.canvas, detail },
      });
    expect(onPick).toHaveBeenCalledOnce();
  });

  it('marks its middle on Enter for someone with no pointer, and only while it wants a spot', () => {
    const onPick = vi.fn();
    const { rerender } = render(<InstrumentMapCanvas input={input} onPick={onPick} />);
    const map = h.map as FakeMap;
    map.inside.append(map.canvas);
    document.body.append(map.inside);
    const cross = () => screen.queryByText(/Enter marks the cross/);
    act(() => map.canvas.focus());
    expect(cross()).toBeNull();
    fireEvent.keyDown(map.canvas, { key: 'Enter' });
    expect(onPick).not.toHaveBeenCalled();
    rerender(<InstrumentMapCanvas input={input} onPick={onPick} aim />);
    expect(cross()).toBeInTheDocument();
    fireEvent.keyDown(map.canvas, { key: 'ArrowLeft' });
    fireEvent.keyDown(map.canvas, { key: 'Enter' });
    fireEvent.keyDown(map.canvas, { key: 'Enter', repeat: true });
    expect(onPick).toHaveBeenCalledExactlyOnceWith({ lat: 43.66, lng: -72.16 });
    act(() => map.canvas.blur());
    expect(cross()).toBeNull();
    map.inside.remove();
  });

  it('puts nothing down on Enter for someone tracing by mouse, until the cross has been seen', () => {
    const onPick = vi.fn();
    render(<InstrumentMapCanvas input={input} onPick={onPick} aim />);
    const map = h.map as FakeMap;
    map.inside.append(map.canvas);
    document.body.append(map.inside);
    const cross = () => screen.queryByText(/Enter marks the cross/);
    act(() => map.canvas.focus());
    // A press gives the map the keyboard, and the cross isn't up for it.
    fireEvent.pointerDown(map.canvas);
    expect(cross()).toBeNull();
    fireEvent.keyDown(map.canvas, { key: 'Enter' });
    expect(onPick).not.toHaveBeenCalled();
    expect(cross()).toBeInTheDocument();
    fireEvent.keyDown(map.canvas, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledOnce();
    fireEvent.pointerDown(map.canvas);
    fireEvent.keyDown(map.canvas, { key: 'ArrowUp' });
    expect(cross()).toBeInTheDocument();
    map.inside.remove();
  });

  it('holds what lies over it inside the map, where a drag that begins on it is heard', () => {
    render(
      <InstrumentMapCanvas input={input}>
        <p>Map key</p>
      </InstrumentMapCanvas>,
    );
    expect(h.map?.inside).toHaveTextContent('Map key');
    expect(h.map?.bound.has('touchstart')).toBe(true);
  });

  const dock = () => within((h.map as FakeMap).inside);
  it('says how far a stretch of it is, and zooms', () => {
    render(<InstrumentMapCanvas input={input} />);
    expect(dock().getByRole('img', { name: 'Scale: 200 feet' })).toHaveTextContent('200 ft');
    fireEvent.click(dock().getByRole('button', { name: 'Zoom in' }));
    expect(h.map?.zoomTo).toHaveBeenLastCalledWith(14);
    fireEvent.click(dock().getByRole('button', { name: 'Zoom out' }));
    expect(h.map?.zoomTo).toHaveBeenLastCalledWith(12);
    // Pressed again while the map is still on its way, it's a second whole step.
    (h.map as FakeMap).moving = true;
    for (const zoom of [14, 15]) {
      fireEvent.click(dock().getByRole('button', { name: 'Zoom in' }));
      expect(h.map?.zoomTo).toHaveBeenLastCalledWith(zoom);
    }
  });

  describe('its hold on the lake', () => {
    const lots = (lat: number) => [
      { id: 'lot', coord: { lat, lng: -72.15 }, name: 'Lot', kind: 'parking' as const },
    ];
    const sized = () => {
      const map = new FakeMap();
      map.size(1000, 700);
      h.map = map;
      return map;
    };

    it('stops at a third of the pane, and further out only for something off the lake', () => {
      const map = sized();
      const { rerender } = render(<InstrumentMapCanvas input={input} />);
      const least = map.min;
      expect(least).toBeGreaterThan(8);
      expect(least).toBeLessThan(map.zoom);
      // Over the ceiling and under the floor are refused; what's between is left alone.
      const at = new LngLat(-72.15, 43.65);
      expect(map.constrain?.(at, 2).zoom).toBe(least);
      expect(map.constrain?.(at, 30).zoom).toBe(20);
      expect(map.constrain?.(at, 12)).toEqual({ center: at, zoom: 12 });
      rerender(<InstrumentMapCanvas input={{ ...input, pins: lots(43.9) }} />);
      expect(map.min).toBeLessThan(least);
    });

    it('holds the middle of the map near the lake, and near anything it draws off it', () => {
      const map = sized();
      const { rerender } = render(<InstrumentMapCanvas input={input} />);
      const away = new LngLat(-72.15, 45);
      const held = map.constrain?.(away, 13).center.lat ?? 0;
      expect(held).toBeGreaterThan(43.7);
      expect(held).toBeLessThan(43.73);
      rerender(<InstrumentMapCanvas input={{ ...input, pins: lots(43.8) }} />);
      expect(map.constrain?.(away, 13).center.lat).toBeGreaterThan(43.8);
      // Taken off again, with the map up there: the marks hear it come back.
      map.center = { lat: 43.8, lng: -72.15 };
      expect(map.jumpTo).not.toHaveBeenCalled();
      map.setTransformConstrain.mockImplementation((constrain) => {
        map.constrain = constrain;
        map.center = { lat: 43.72, lng: -72.15 };
      });
      rerender(<InstrumentMapCanvas input={input} />);
      expect(map.jumpTo).toHaveBeenCalledExactlyOnceWith({ center: [-72.15, 43.72] });
    });

    it('never pulls in a map that a pane’s new size leaves further out', () => {
      const map = sized();
      render(<InstrumentMapCanvas input={input} />);
      map.zoom = map.min;
      map.size(3000, 2100);
      act(() => map.handlers.get('resize')({}));
      expect(map.min).toBe(map.zoom);
      // Closer in again, there's a floor worth having.
      map.zoom = 14;
      act(() => map.handlers.get('resize')({}));
      expect(map.min).toBeGreaterThan(9);
    });

    it('leaves a pane with no size be', () => {
      render(<InstrumentMapCanvas input={input} />);
      expect(h.map?.setMinZoom).not.toHaveBeenCalled();
    });
  });

  it('puts the whole lake back, wherever it was opened and whatever has moved it', () => {
    const frame = { minLat: 43.61, minLng: -72.14, maxLat: 43.63, maxLng: -72.12 };
    const { rerender } = render(<InstrumentMapCanvas input={{ ...input, frame }} headRoom={60} />);
    const map = h.map as FakeMap;
    const press = () =>
      fireEvent.click(dock().getByRole('button', { name: 'Show the whole lake' }));
    press();
    expect(map.fitBounds).toHaveBeenLastCalledWith(
      [
        [-72.2, 43.6],
        [-72.1, 43.7],
      ],
      { padding: { top: 84, right: 24, bottom: 54, left: 24 } },
    );
    // Their own move: a bay that lands late doesn't take it from them.
    const before = map.fitBounds.mock.calls.length;
    rerender(
      <InstrumentMapCanvas input={{ ...input, frame: { ...frame, minLat: 43.6 } }} headRoom={60} />,
    );
    expect(map.fitBounds).toHaveBeenCalledTimes(before);
    // A question with a ring round the lake frames it its own way.
    const onWholeLake = vi.fn(() => true);
    rerender(<InstrumentMapCanvas input={input} onWholeLake={onWholeLake} />);
    press();
    expect(onWholeLake).toHaveBeenCalledOnce();
    expect(map.fitBounds).toHaveBeenCalledTimes(before);
    // Where the ring has no room to go round it, there's still the lake.
    onWholeLake.mockReturnValue(false);
    press();
    expect(map.fitBounds).toHaveBeenCalledTimes(before + 1);
  });

  it('frames the lake again when its pane changes size, until somebody has moved it', () => {
    const { rerender } = render(<InstrumentMapCanvas input={input} />);
    const map = h.map as FakeMap;
    const fits = () => map.fitBounds.mock.calls.length;
    const resize = () => act(() => map.handlers.get('resize')({}));
    const opened = fits();
    resize();
    expect(fits()).toBe(opened + 1);
    expect(map.fitBounds.mock.lastCall).toEqual(map.fitBounds.mock.calls[opened - 1]);
    // A question has framed it its own way, and puts back what was there before it.
    rerender(<InstrumentMapCanvas input={input} aim />);
    resize();
    expect(fits()).toBe(opened + 1);
    rerender(<InstrumentMapCanvas input={input} />);
    expect(fits()).toBe(opened + 2);
    rerender(<InstrumentMapCanvas input={input} aim />);
    rerender(<InstrumentMapCanvas input={input} />);
    expect(fits()).toBe(opened + 2);
    // Moved during one that draws round the lake, it's back where it was after, so it's framed as before.
    const move = () => act(() => map.handlers.get('movestart')({ originalEvent: {} }));
    rerender(<InstrumentMapCanvas input={input} aim onWholeLake={() => true} />);
    move();
    rerender(<InstrumentMapCanvas input={input} />);
    resize();
    expect(fits()).toBe(opened + 3);
    move();
    resize();
    expect(fits()).toBe(opened + 3);
    // And that one's theirs after a question, too.
    rerender(<InstrumentMapCanvas input={input} aim onWholeLake={() => true} />);
    rerender(<InstrumentMapCanvas input={input} />);
    resize();
    expect(fits()).toBe(opened + 3);
  });

  it('lets the map as far out as its new pane needs before framing it again', () => {
    const map = new FakeMap();
    map.size(390, 600);
    h.map = map;
    render(<InstrumentMapCanvas input={input} />);
    map.size(390, 200);
    map.setMinZoom.mockClear();
    map.fitBounds.mockClear();
    act(() => map.handlers.get('resize')({}));
    expect(map.fitBounds).toHaveBeenCalledOnce();
    // The last of them before it, however the map's own listeners happened to be told.
    const [set, fit] = [map.setMinZoom, map.fitBounds].map((f) => f.mock.invocationCallOrder);
    expect((set as number[]).filter((n) => n < (fit?.[0] ?? 0))).toHaveLength(2);
  });

  it('leaves the lake a quarter of a map too low for the room it’s given', () => {
    const map = new FakeMap();
    map.size(667, 108);
    h.map = map;
    render(<InstrumentMapCanvas input={input} headRoom={60} />);
    // Three quarters of its 108 px, shared out as 84 over it and 54 under it would have been.
    expect(map.fitBounds).toHaveBeenCalledWith(expect.anything(), {
      padding: {
        top: expect.closeTo((81 * 84) / 138, 6),
        right: 48,
        bottom: expect.closeTo((81 * 54) / 138, 6),
        left: 48,
      },
      animate: false,
    });
  });

  it('has no closer to go at its closest', () => {
    h.map = new FakeMap();
    h.map.zoom = 20;
    render(<InstrumentMapCanvas input={input} />);
    expect(dock().getByRole('button', { name: 'Zoom in' })).toBeDisabled();
    expect(dock().getByRole('button', { name: 'Zoom out' })).toBeEnabled();
  });

  it('waits for the map before drawing', () => {
    h.loaded = false;
    render(<InstrumentMapCanvas input={{ ...input, polygon: null }} />);
    expect(h.map?.fitBounds).not.toHaveBeenCalled();
    expect(h.options?.fitBounds).toBeNull();
  });
});
