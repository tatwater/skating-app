import fc from 'fast-check';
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

const event = ([lng, lat]: At, over: Partial<TerraDrawMouseEvent> = {}): TerraDrawMouseEvent => ({
  lng,
  lat,
  containerX: lng * SCALE,
  containerY: -lat * SCALE,
  button: 'left',
  heldKeys: [],
  isContextMenu: false,
  ...over,
});
const tap = (at: At, over?: Partial<TerraDrawMouseEvent>) =>
  engine.callbacks?.onClick(event(at, over));
const move = (at: At) => engine.callbacks?.onMouseMove(event(at, { button: 'neither' }));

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
    onCorners: vi.fn<NonNullable<PolygonDrawOptions['onCorners']>>(),
  };
}

beforeEach(() => {
  engine.callbacks = null;
});

describe('an open ring', () => {
  it('tells of each corner as it lands, and never of the pointer between them', async () => {
    const on = listeners();
    (await createPolygonDraw(MAP, on)).startDrawing();
    tap(A);
    expect(on.onCorners).toHaveBeenLastCalledWith([A]);
    move([-72.15, 43.62]);
    tap(B);
    expect(on.onCorners).toHaveBeenLastCalledWith([A, B]);
    move([-72.1, 43.7]);
    tap(C);
    move([-72.2, 43.7]);
    expect(on.onCorners).toHaveBeenLastCalledWith([A, B, C]);
    expect(on.onCorners).toHaveBeenCalledTimes(3);
    expect(on.onChange).not.toHaveBeenCalled();
  });

  it('a click that would cross the ring puts nothing down', async () => {
    const on = listeners();
    (await createPolygonDraw(MAP, on)).startDrawing();
    for (const at of [A, C, B]) tap(at);
    // The mouse gets as far as it can go before the sides would cross; the click lands beyond it.
    move([-72.145, 43.632]);
    move(D);
    tap(D);
    expect(on.onCorners).toHaveBeenLastCalledWith([A, C, B]);
  });

  it('another button puts nothing down', async () => {
    const on = listeners();
    (await createPolygonDraw(MAP, on)).startDrawing();
    tap(A);
    tap(B, { button: 'right', isContextMenu: true });
    expect(on.onCorners).toHaveBeenCalledTimes(1);
  });

  it('closed on its first corner, it is a ring like any other', async () => {
    const on = listeners();
    (await createPolygonDraw(MAP, on)).startDrawing();
    for (const at of [A, B, C]) tap(at);
    // Beside it, as a finger lands: near enough is on it.
    tap([A[0] + 4e-4, A[1] + 2e-4]);
    expect(on.onCorners).toHaveBeenCalledTimes(3);
    expect(on.onFinish).toHaveBeenCalledOnce();
    expect(on.onChange.mock.lastCall?.[0]?.coordinates[0]).toEqual([A, B, C, A]);
  });

  it('carries on from the corners it is given, however near each other', async () => {
    const on = listeners();
    // A pixel or two apart: a click there would close the ring.
    const d = 1e-4;
    const near: At[] = [A, [A[0] + d, A[1]], [A[0] + d, A[1] + d], [A[0], A[1] + d]];
    (await createPolygonDraw(MAP, on)).startDrawing(near);
    expect(on.onCorners).not.toHaveBeenCalled();
    expect(on.onFinish).not.toHaveBeenCalled();
    const next: At = [-72.18, 43.64];
    tap(next);
    expect(on.onCorners).toHaveBeenLastCalledWith([...near, next]);
  });

  it('whatever is pressed and wherever the mouse goes, a corner is somewhere that was pressed', async () => {
    const at = fc.tuple(
      fc.integer({ min: 0, max: 12 }).map((n) => -72.16 + n * 0.004),
      fc.integer({ min: 0, max: 12 }).map((n) => 43.6 + n * 0.004),
    );
    const step = fc.record({ press: fc.boolean(), at });
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 24 }), async (steps) => {
        const on = listeners();
        (await createPolygonDraw(MAP, on)).startDrawing();
        let down: At[] = [];
        for (const { press, at: to } of steps) {
          on.onCorners.mockClear();
          if (!press) {
            move(to);
            expect(on.onCorners).not.toHaveBeenCalled();
            continue;
          }
          tap(to);
          // The ring closed: a single-shape control is done.
          if (on.onFinish.mock.calls.length > 0) break;
          // One more, where the press was; or nothing said, the press having been refused.
          const told = (on.onCorners.mock.lastCall?.[0] ?? down) as At[];
          const near = ([lng, lat]: At) => [lng.toFixed(8), lat.toFixed(8)];
          const all = [...down, to].map(near);
          expect([all, all.slice(0, -1)]).toContainEqual(told.map(near));
          down = told;
        }
      }),
      { numRuns: 2000 },
    );
  });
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

describe('taking a corner back', () => {
  it('drops the last one, and carries on from the one before', async () => {
    const on = listeners();
    const control = await createPolygonDraw(MAP, on);
    control.startDrawing();
    control.undoCorner();
    expect(on.onCorners).not.toHaveBeenCalled();
    for (const at of [A, B, C]) tap(at);
    control.undoCorner();
    expect(on.onCorners).toHaveBeenLastCalledWith([A, B]);
    tap(D);
    expect(on.onCorners).toHaveBeenLastCalledWith([A, B, D]);
    control.undoCorner();
    control.undoCorner();
    control.undoCorner();
    expect(on.onCorners).toHaveBeenLastCalledWith([]);
    tap(B);
    expect(on.onCorners).toHaveBeenLastCalledWith([B]);
  });
});

describe('a caller that asks for no corners', () => {
  it('hears of an open ring from onChange, as it always has', async () => {
    const { onChange } = listeners();
    (await createPolygonDraw(MAP, { onChange })).startDrawing();
    tap(A);
    tap(B);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'Polygon' }));
  });
});
