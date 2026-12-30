import type * as maplibregl from 'maplibre-gl';
import type { TerraDrawExtend, TerraDrawMouseEvent } from 'terra-draw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The control over the real engine: only the MapLibre adapter is stood in for, by one that takes the
 * engine's own callbacks and lets a test press the map with them.
 */
const engine = vi.hoisted(() => ({
  callbacks: null as TerraDrawExtend.TerraDrawCallbacks | null,
}));

/** Pixels to a degree: a lake a mile across fills the screen. */
const SCALE = 20_000;

vi.mock('terra-draw-maplibre-gl-adapter', () => ({
  TerraDrawMapLibreGLAdapter: class {
    project = (lng: number, lat: number) => ({ x: lng * SCALE, y: -lat * SCALE });
    unproject = (x: number, y: number) => ({ lng: x / SCALE, lat: -y / SCALE });
    register = (callbacks: TerraDrawExtend.TerraDrawCallbacks) => {
      engine.callbacks = callbacks;
    };
    unregister = () => {};
    setCursor = () => {};
    setDoubleClickToZoom = () => {};
    getCoordinatePrecision = () => 9;
    render = () => {};
    clear = () => engine.callbacks?.onClear();
  },
}));

import { createLineDraw, createPolygonDraw, type PolygonDrawOptions } from './polygonDraw';

type At = [lng: number, lat: number];

const event = ([lng, lat]: At): TerraDrawMouseEvent => ({
  lng,
  lat,
  containerX: lng * SCALE,
  containerY: -lat * SCALE,
  button: 'left',
  heldKeys: [],
  isContextMenu: false,
});
const tap = (at: At) => engine.callbacks?.onClick(event(at));

/** All the control asks of the map itself: the rest goes through the adapter stood in for above. */
const MAP = {
  style: {},
  on: () => {},
  off: () => {},
  getCanvas: () => ({ addEventListener: () => {}, removeEventListener: () => {} }),
} as unknown as maplibregl.Map;
const A: At = [-72.16, 43.62];
const B: At = [-72.14, 43.62];
const C: At = [-72.14, 43.64];
const D: At = [-72.16, 43.64];

function listeners() {
  return {
    onFinish: vi.fn<NonNullable<PolygonDrawOptions['onFinish']>>(),
    onChange: vi.fn<NonNullable<PolygonDrawOptions['onChange']>>(),
  };
}

beforeEach(() => {
  engine.callbacks = null;
});

/** A finger put down on `from`, moved to `to` and lifted. */
const drag = (from: At, to: At) => {
  const map = vi.fn();
  engine.callbacks?.onDragStart(event(from), map);
  engine.callbacks?.onDrag(event(to), map);
  engine.callbacks?.onDragEnd(event(to), map);
  return map;
};

describe('the corners of a closed ring', () => {
  const RING: GeoJSON.Polygon = { type: 'Polygon', coordinates: [[A, B, C, D, A]] };
  const moved: At = [-72.13, 43.65];

  it('can be dragged as soon as it closes, without a press on the shape first', async () => {
    const on = listeners();
    const control = await createPolygonDraw(MAP, { ...on, singleShape: false });
    on.onFinish.mockImplementationOnce(() => control.startEditing());
    control.startDrawing();
    for (const at of [A, B, C, A]) tap(at);
    const map = drag(C, moved);
    expect(on.onChange.mock.lastCall?.[0]?.coordinates[0]).toEqual([A, B, moved, A]);
    // The map stays where it is under the finger.
    expect(map).toHaveBeenCalledWith(false);
  });

  it('can be dragged on a ring handed back, and after a press on open water', async () => {
    const on = listeners();
    const control = await createPolygonDraw(MAP, { ...on, singleShape: false });
    control.setPolygon(RING);
    on.onChange.mockClear();
    control.startEditing();
    // Picking it isn't an edit of it.
    expect(on.onChange).not.toHaveBeenCalled();
    tap([-72.05, 43.7]);
    drag(C, moved);
    expect(on.onChange.mock.lastCall?.[0]?.coordinates[0]).toEqual([A, B, moved, D, A]);
  });

  it('there may be none to pick', async () => {
    const control = await createPolygonDraw(MAP, {});
    expect(() => control.startEditing()).not.toThrow();
  });

  it('and a line’s points, the same way', async () => {
    const onChange = vi.fn();
    const control = await createLineDraw(MAP, { onChange });
    control.startEditing();
    control.setLine({ type: 'LineString', coordinates: [A, B] });
    onChange.mockClear();
    control.startEditing();
    expect(onChange).not.toHaveBeenCalled();
    drag(B, moved);
    expect(onChange).toHaveBeenLastCalledWith({ type: 'LineString', coordinates: [A, moved] });
  });
});

describe('a ring being drawn', () => {
  it('is told of by onChange as it goes', async () => {
    const { onChange } = listeners();
    (await createPolygonDraw(MAP, { onChange })).startDrawing();
    tap(A);
    tap(B);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'Polygon' }));
  });
});
