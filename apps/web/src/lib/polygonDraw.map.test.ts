import type * as maplibregl from 'maplibre-gl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createChordDraw } from './chordDraw';
import { createPointDraw } from './pointDraw';
import { createLineDraw, createPolygonDraw, type PolygonDrawControl } from './polygonDraw';

/**
 * The controls over the real engine **and** its real MapLibre adapter, on a map that does what
 * MapLibre's does when it's removed: its style is gone, so there's no source to find and asking to
 * take one off throws. A fake engine can't show that, and it took the app down (Back while drawing).
 */

const SIZE = 400;
/** Pixels to a degree, from the middle of the lake. */
const SCALE = 10_000;
const CENTER = { lng: -72.15, lat: 43.63 };

function fakeMap() {
  const canvas = document.createElement('canvas');
  const container = document.createElement('div');
  container.append(canvas);
  document.body.append(container);
  const box = { left: 0, top: 0, width: SIZE, height: SIZE } as DOMRect;
  canvas.getBoundingClientRect = () => box;
  container.getBoundingClientRect = () => box;
  const heard = new Map<string, Set<() => void>>();
  const sources = new Map<string, { setData: (data: unknown) => void }>();
  const layers = new Set<string>();
  const drawn = vi.fn();
  const toggle = () => {
    let on = true;
    return {
      isEnabled: () => on,
      enable: () => {
        on = true;
      },
      disable: () => {
        on = false;
      },
    };
  };
  const map = {
    version: '6.22.0',
    style: {} as object | null,
    dragPan: toggle(),
    dragRotate: toggle(),
    doubleClickZoom: toggle(),
    getCanvas: () => canvas,
    getContainer: () => container,
    project: ({ lng, lat }: { lng: number; lat: number }) => ({
      x: SIZE / 2 + (lng - CENTER.lng) * SCALE,
      y: SIZE / 2 - (lat - CENTER.lat) * SCALE,
    }),
    unproject: ({ x, y }: { x: number; y: number }) => ({
      lng: CENTER.lng + (x - SIZE / 2) / SCALE,
      lat: CENTER.lat - (y - SIZE / 2) / SCALE,
    }),
    on: (type: string, listener: () => void) => {
      heard.set(type, (heard.get(type) ?? new Set()).add(listener));
    },
    off: (type: string, listener: () => void) => heard.get(type)?.delete(listener),
    addSource: (id: string) => {
      if (map.style === null) throw new TypeError("Cannot read properties of null ('addSource')");
      sources.set(id, { setData: drawn });
    },
    getSource: (id: string) => (map.style === null ? undefined : sources.get(id)),
    removeSource: (id: string) => {
      if (map.style === null)
        throw new TypeError("Cannot read properties of null ('removeSource')");
      sources.delete(id);
    },
    addLayer: ({ id }: { id: string }) => layers.add(id),
    getLayer: (id: string) => (map.style !== null && layers.has(id) ? {} : undefined),
    removeLayer: (id: string) => {
      if (map.style === null) throw new TypeError("Cannot read properties of null ('removeLayer')");
      layers.delete(id);
    },
    remove: () => {
      map.style = null;
      for (const listener of [...(heard.get('remove') ?? [])]) listener();
    },
  };
  const live = map as unknown as maplibregl.Map;
  /** How many still listen for the map going, and what is left drawn on it. */
  const left = () => ({ heard: heard.get('remove')?.size ?? 0, sources: sources.size });
  return { map: live, canvas, drawn, left };
}

type Pixel = [x: number, y: number];
const at = ([x, y]: Pixel): [number, number] => [
  Number((CENTER.lng + (x - SIZE / 2) / SCALE).toFixed(9)),
  Number((CENTER.lat - (y - SIZE / 2) / SCALE).toFixed(9)),
];
const RING: Pixel[] = [
  [100, 100],
  [300, 100],
  [300, 300],
  [100, 300],
];
const polygon = (): GeoJSON.Polygon => ({
  type: 'Polygon',
  coordinates: [[...RING, RING[0] as Pixel].map(at)],
});
const line = (): GeoJSON.LineString => ({ type: 'LineString', coordinates: RING.map(at) });

/** One finger on the map; the first one down is the primary. */
function finger(canvas: HTMLCanvasElement, primary = true) {
  const send = (type: string, [x, y]: Pixel) =>
    canvas.dispatchEvent(
      Object.assign(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }), {
        isPrimary: primary,
      }),
    );
  return {
    down: (p: Pixel) => send('pointerdown', p),
    move: (p: Pixel) => send('pointermove', p),
    up: (p: Pixel) => send('pointerup', p),
    tap: (p: Pixel) => {
      send('pointermove', p);
      send('pointerdown', p);
      send('pointerup', p);
    },
  };
}

let frames: FrameRequestCallback[] = [];
const nextFrame = () => {
  const due = frames;
  frames = [];
  for (const frame of due) frame(0);
};
beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

/** Every state the skater can leave from. */
const STATES: Record<string, (control: PolygonDrawControl, canvas: HTMLCanvasElement) => void> = {
  'before a corner is down': (control) => control.startDrawing(),
  'with corners down': (control, canvas) => {
    control.startDrawing();
    for (const p of RING.slice(0, 2)) finger(canvas).tap(p);
  },
  'adjusting corners': (control) => {
    control.setPolygon(polygon());
    control.startEditing();
  },
  'with a corner under a finger': (control, canvas) => {
    control.setPolygon(polygon());
    control.startEditing();
    finger(canvas).down([300, 300]);
    finger(canvas).move([320, 320]);
  },
  'once drawn': (control) => {
    control.setPolygon(polygon());
    control.stopDrawing();
  },
};

describe('the ring tool and a map that goes', () => {
  for (const [state, reach] of Object.entries(STATES)) {
    it(`${state}: the map first, then the tool`, async () => {
      const { map, canvas } = fakeMap();
      const control = await createPolygonDraw(map, {});
      reach(control, canvas);
      expect(() => map.remove()).not.toThrow();
      // What it had asked to draw comes due after there's anything to draw on.
      expect(nextFrame).not.toThrow();
      expect(() => control.destroy()).not.toThrow();
      expect(() => finger(canvas).tap([50, 50])).not.toThrow();
    });

    it(`${state}: the tool first, then the map`, async () => {
      const { map, canvas, left } = fakeMap();
      const control = await createPolygonDraw(map, {});
      reach(control, canvas);
      expect(() => control.destroy()).not.toThrow();
      expect(left()).toEqual({ heard: 0, sources: 0 });
      expect(nextFrame).not.toThrow();
      expect(() => map.remove()).not.toThrow();
      expect(() => control.destroy()).not.toThrow();
    });
  }

  it('takes no more orders once the map is gone', async () => {
    const { map } = fakeMap();
    const onChange = vi.fn();
    const control = await createPolygonDraw(map, { onChange });
    map.remove();
    expect(() => {
      control.startDrawing();
      control.undoCorner();
      control.setPolygon(polygon());
      control.startEditing();
      control.stopDrawing();
      control.clear();
    }).not.toThrow();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('isn’t given to a caller whose map went while it loaded', async () => {
    const { map } = fakeMap();
    const made = createPolygonDraw(map, {});
    map.remove();
    await expect(made).rejects.toThrow();
  });
});

describe('the console’s other tools and a map that goes', () => {
  it('the line, being adjusted', async () => {
    const { map } = fakeMap();
    const control = await createLineDraw(map, {});
    control.setLine(line());
    control.startEditing();
    map.remove();
    expect(nextFrame).not.toThrow();
    expect(() => {
      control.clear();
      control.destroy();
    }).not.toThrow();
  });

  it('the point', () => {
    const { map } = fakeMap();
    const control = createPointDraw(map as never, { onPick: vi.fn(), color: 'red' });
    map.remove();
    expect(() => control.destroy()).not.toThrow();
  });

  it('the chord', () => {
    const { map } = fakeMap();
    const control = createChordDraw(map as never, {
      parent: polygon() as never,
      onChange: vi.fn(),
    });
    control.start();
    map.remove();
    expect(() => control.destroy()).not.toThrow();
  });
});

it('a ring with more places than the engine holds is still one to adjust', async () => {
  const { map, canvas } = fakeMap();
  const onChange = vi.fn();
  const control = await createPolygonDraw(map, { onChange, singleShape: false });
  const clicked = polygon();
  clicked.coordinates[0] = clicked.coordinates[0]?.map(([x = 0, y = 0]) => [
    x + 1.23456e-10,
    y + 1.23456e-10,
  ]) as GeoJSON.Position[];
  control.setPolygon(clicked);
  control.startEditing();
  onChange.mockClear();
  finger(canvas).down([300, 300]);
  finger(canvas).move([310, 310]);
  finger(canvas).move([340, 340]);
  expect(onChange).toHaveBeenCalled();
});

describe('a second finger', () => {
  const moved: Pixel = [340, 340];

  it('calls off the corner the first was dragging, and puts it back', async () => {
    const { map, canvas } = fakeMap();
    const onChange = vi.fn();
    const onFinish = vi.fn();
    const control = await createPolygonDraw(map, { onChange, onFinish, singleShape: false });
    control.setPolygon(polygon());
    control.startEditing();
    onChange.mockClear();
    const [first, second] = [finger(canvas), finger(canvas, false)];
    first.down([300, 300]);
    first.move([310, 310]);
    first.move(moved);
    expect(onChange.mock.lastCall?.[0]).not.toEqual(polygon());
    second.down([200, 200]);
    expect(onChange.mock.lastCall?.[0]).toEqual(polygon());
    const calls = onChange.mock.calls.length;
    // Zooming in, then off the map one finger at a time.
    first.move([360, 360]);
    second.move([150, 150]);
    second.up([150, 150]);
    first.move([380, 380]);
    first.up([380, 380]);
    expect(onChange).toHaveBeenCalledTimes(calls);
    expect(onFinish).not.toHaveBeenCalled();
    // The corners are still there to drag, with one finger.
    first.down([300, 300]);
    first.move([310, 310]);
    first.move(moved);
    first.up(moved);
    expect(onChange.mock.lastCall?.[0].coordinates[0]).toHaveLength(5);
    expect(onChange.mock.lastCall?.[0]).not.toEqual(polygon());
  });

  it('down before the first has moved, nothing is dragged at all', async () => {
    const { map, canvas } = fakeMap();
    const onChange = vi.fn();
    const control = await createPolygonDraw(map, { onChange, singleShape: false });
    control.setPolygon(polygon());
    control.startEditing();
    onChange.mockClear();
    const first = finger(canvas);
    first.down([300, 300]);
    finger(canvas, false).down([200, 200]);
    first.move([310, 310]);
    first.move(moved);
    first.up(moved);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('puts no corner down where the first one lifts', async () => {
    const { map, canvas } = fakeMap();
    const [onCorners, onChange] = [vi.fn(), vi.fn()];
    const control = await createPolygonDraw(map, { onCorners, onChange });
    control.startDrawing();
    const first = finger(canvas);
    first.tap([100, 100]);
    expect(onCorners).toHaveBeenLastCalledWith([at([100, 100])]);
    onCorners.mockClear();
    first.down([300, 100]);
    finger(canvas, false).down([200, 200]);
    first.move([330, 130]);
    first.up([330, 130]);
    expect(onCorners).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    first.tap([300, 100]);
    expect(onCorners.mock.lastCall?.[0]).toHaveLength(2);
  });

  it('while the first drags the map with a ring open, it says nothing of the ring', async () => {
    const { map, canvas } = fakeMap();
    const [onCorners, onChange] = [vi.fn(), vi.fn()];
    const control = await createPolygonDraw(map, { onCorners, onChange });
    control.startDrawing();
    const first = finger(canvas);
    first.tap([100, 100]);
    onCorners.mockClear();
    first.down([300, 100]);
    first.move([330, 130]);
    first.move([350, 150]);
    finger(canvas, false).down([200, 200]);
    expect(onCorners).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('calls off a line’s point the same way', async () => {
    const { map, canvas } = fakeMap();
    const [onChange, onFinish] = [vi.fn(), vi.fn()];
    const control = await createLineDraw(map, { onChange, onFinish });
    control.setLine(line());
    control.startEditing();
    onChange.mockClear();
    const first = finger(canvas);
    first.down([300, 300]);
    first.move([310, 310]);
    first.move(moved);
    expect(onChange.mock.lastCall?.[0]).not.toEqual(line());
    finger(canvas, false).down([200, 200]);
    expect(onChange.mock.lastCall?.[0]).toEqual(line());
    expect(onFinish).not.toHaveBeenCalled();
  });
});
