import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Polygon } from 'geojson';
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
  handlers = new Map<string, (e: unknown) => void>();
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
  getCenter = () => ({ lat: 43.66, lng: -72.16 });
  zoom = 13;
  getZoom = () => this.zoom;
  getMaxZoom = () => 20;
  getMinZoom = () => 3;
  zoomTo = vi.fn();
  moving = false;
  isMoving = () => this.moving;
  once = vi.fn();
  /** A hundred-thousandth of a degree to the px: 0.8 m or so. */
  project = ([lng, lat]: [number, number]) => ({ x: (lng + 72.2) * 1e5, y: (43.7 - lat) * 1e5 });
  unproject = ([x, y]: [number, number]) => ({ lng: x / 1e5 - 72.2, lat: 43.7 - y / 1e5 });
  off() {}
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
    this.handlers.set(event, handler);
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
    map.handlers.get('movestart')?.({ originalEvent: {} });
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
      (h.map as FakeMap).handlers.get('movestart')?.({ originalEvent: {} });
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
    expect(h.map?.handlers.has('touchstart')).toBe(true);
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
