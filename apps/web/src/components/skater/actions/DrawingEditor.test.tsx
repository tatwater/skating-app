import type { LatLng } from '@skating/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Polygon } from 'geojson';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HazardDraft } from '@/stores/hazardDraftStore';

import { DrawingEditor } from './DrawingEditor';
import { CROSSING_SNAP_PX } from './drawingEdit';
import {
  applyMapClick,
  chooseDrawKind,
  chooseType,
  drawnPoints,
  startDraft,
} from './hazardFlowModel';
import { useDrawing } from './useDrawing';

vi.mock('../refusedSpot', () => ({ forgetRefusedSpot: vi.fn(), sayRefusedSpot: vi.fn() }));

/** A map 600 px on a side, a meter or so to the px, whose container starts at the page's corner. */
const [WEST, NORTH, PER_PX] = [-72.15, 43.635, 1e-5];
const xy = ({ lat, lng }: LatLng) => ({ x: (lng - WEST) / PER_PX, y: (NORTH - lat) / PER_PX });
const at = (x: number, y: number): LatLng => ({ lat: NORTH - y * PER_PX, lng: WEST + x * PER_PX });
const frame = document.createElement('div');
Object.defineProperties(frame, { clientWidth: { value: 600 }, clientHeight: { value: 600 } });
const MAP = {
  project: ([lng, lat]: [number, number]) => xy({ lat, lng }),
  unproject: ([x, y]: [number, number]) => at(x, y),
  getContainer: () => frame,
  getCenter: () => at(300, 300),
  on: vi.fn(),
  off: vi.fn(),
};
const LAKE: Polygon = {
  type: 'Polygon',
  coordinates: [
    [at(-500, 550), at(1100, 550), at(1100, -500), at(-500, -500), at(-500, 550)].map((p) => [
      p.lng,
      p.lat,
    ]),
  ],
};

let drawing: ReturnType<typeof useDrawing>;
let draft: HazardDraft;
function Host({ initial }: { initial: HazardDraft }) {
  const [now, setNow] = useState(initial);
  draft = now;
  drawing = useDrawing({
    draft: now,
    apply: (change) => {
      draft = change(draft);
      setNow(draft);
    },
    polygon: LAKE,
  });
  return <DrawingEditor map={MAP} draft={drawing.shown as HazardDraft} edits={drawing.edits} />;
}
const fresh = startDraft('mascoma', false);
const through = (d: HazardDraft, points: [number, number][]) =>
  points.reduce((so, [x, y]) => applyMapClick(so, at(x, y), LAKE), d);
const tracing = (...points: [number, number][]) =>
  through(chooseType(fresh, 'pressure_ridge'), points);
const drawingArea = (...points: [number, number][]) =>
  through(chooseDrawKind(chooseType(fresh, 'thin_ice'), 'area'), points);
const done = (d: HazardDraft): HazardDraft => ({ ...d, placing: false, ringOpen: false });

/** Where the drawing's points are, in px. */
const points = () => drawnPoints(draft).map((p) => [Math.round(xy(p).x), Math.round(xy(p).y)]);
const handle = (name: string | RegExp) => screen.getByRole('button', { name });

function press(el: HTMLElement, x: number, y: number, { id = 1, type = 'mouse' } = {}) {
  fireEvent.pointerDown(el, {
    pointerId: id,
    pointerType: type,
    isPrimary: true,
    button: 0,
    clientX: x,
    clientY: y,
  });
}
const move = (x: number, y: number, { id = 1, type = 'mouse' } = {}) =>
  fireEvent.pointerMove(window, { pointerId: id, pointerType: type, clientX: x, clientY: y });
const lift = (x: number, y: number, id = 1) =>
  fireEvent.pointerUp(window, { pointerId: id, clientX: x, clientY: y });
/** A press and a lift in one place, with the click a browser makes of them. */
function tap(el: HTMLElement, x: number, y: number, detail = 1) {
  press(el, x, y);
  lift(x, y);
  fireEvent.click(el, { clientX: x, clientY: y, detail });
}

// jsdom's pointer events are bare: the coordinates and the pointer they need are the mouse event's.
beforeEach(() => {
  vi.stubGlobal(
    'PointerEvent',
    class extends MouseEvent {
      pointerId: number;
      pointerType: string;
      isPrimary: boolean;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
        this.pointerType = init.pointerType ?? '';
        this.isPrimary = init.isPrimary ?? false;
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('dragging', () => {
  it('a point goes where it’s let go, from wherever on it it was taken hold of, in one step', () => {
    render(<Host initial={done(tracing([100, 100], [200, 100], [300, 100]))} />);
    press(handle('Point 2 of 3'), 203, 98);
    move(205, 99); // Not far enough to be a drag.
    expect(drawing.held).toBe(false);
    move(233, 148);
    expect(drawing.held).toBe(true);
    // Shown where it's held, and nobody's drawing yet.
    expect(points()[1]).toEqual([200, 100]);
    move(253, 178);
    lift(253, 178);
    expect(points()).toEqual([
      [100, 100],
      [250, 180],
      [300, 100],
    ]);
    // The click the browser makes of the same press isn't one.
    fireEvent.click(handle('Point 2 of 3'), { detail: 1, clientX: 253, clientY: 178 });
    expect(points()).toHaveLength(3);
    act(() => drawing.undo());
    expect(points()[1]).toEqual([200, 100]);
  });

  it('Esc, a second finger or a lost one puts it back', () => {
    render(<Host initial={done(tracing([100, 100], [200, 100]))} />);
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    for (const stop of [
      () => fireEvent.keyDown(document.body, { key: 'Escape' }),
      () => press(document.body, 400, 400, { id: 2, type: 'touch' }),
      () => fireEvent.pointerCancel(window, { pointerId: 1 }),
    ]) {
      press(handle('Point 1 of 2'), 100, 100, { type: 'touch' });
      move(150, 150, { type: 'touch' });
      expect(drawing.held).toBe(true);
      stop();
      expect(drawing.held).toBe(false);
      lift(150, 150);
      // The click the lift ends in is the drag's, and chooses nothing.
      fireEvent.click(handle('Point 1 of 2'), { clientX: 150, clientY: 150, detail: 1 });
      expect(screen.queryByRole('button', { name: 'Remove point' })).toBeNull();
      expect(points()[0]).toEqual([100, 100]);
    }
    // The Esc was the drag's alone.
    expect(outer).not.toHaveBeenCalled();
    document.removeEventListener('keydown', outer);
  });

  it('a second finger down before the first has moved is a pinch, and the point stays', () => {
    render(<Host initial={done(tracing([100, 100], [200, 100]))} />);
    press(handle('Point 1 of 2'), 100, 100, { type: 'touch' });
    press(document.body, 400, 400, { id: 2, type: 'touch' });
    move(150, 150, { type: 'touch' });
    expect(drawing.held).toBe(false);
    lift(150, 150);
    expect(points()[0]).toEqual([100, 100]);
    // The next press is a press again.
    press(handle('Point 1 of 2'), 100, 100, { type: 'touch' });
    move(150, 150, { type: 'touch' });
    lift(150, 150);
    expect(points()[0]).toEqual([150, 150]);
  });

  it('a drawing taken off the map with a point held keeps it where it was', () => {
    const drop = vi.fn();
    const edits = {
      hold: vi.fn(),
      drop,
      move: vi.fn(),
      resize: vi.fn(),
      remove: vi.fn(),
      close: vi.fn(),
      tap: vi.fn(),
    };
    const { unmount } = render(
      <DrawingEditor map={MAP} draft={done(tracing([100, 100], [200, 100]))} edits={edits} />,
    );
    press(handle('Point 1 of 2'), 100, 100);
    move(150, 150);
    unmount();
    expect(drop).toHaveBeenCalledOnce();
    expect(edits.move).not.toHaveBeenCalled();
  });

  it('the middle of a side becomes a corner, and the whole of it moves together', () => {
    render(<Host initial={done(drawingArea([100, 100], [300, 100], [300, 300], [100, 300]))} />);
    press(handle('Add a corner after corner 1'), 200, 100);
    move(200, 60);
    move(200, 40);
    lift(200, 40);
    expect(points()).toEqual([
      [100, 100],
      [200, 40],
      [300, 100],
      [300, 300],
      [100, 300],
    ]);
    const whole = handle('Move the whole area');
    press(whole, 200, 328);
    move(220, 338);
    lift(220, 338);
    expect(points()[0]).toEqual([120, 110]);
    expect(points()[4]).toEqual([120, 310]);
  });

  it('a spot is dragged by its middle, and pulled bigger by its edge', () => {
    render(<Host initial={through(chooseType(fresh, 'thin_ice'), [[300, 300]])} />);
    press(handle('The spot'), 300, 300);
    move(320, 320);
    lift(320, 320);
    expect(points()).toEqual([[320, 320]]);
    const edge = screen.getByRole('slider', { name: 'How big it is' });
    const before = Number(edge.getAttribute('aria-valuenow'));
    press(edge, 400, 320);
    move(440, 320);
    expect(document.querySelector('[data-slot="drawing-held-size"]')).toHaveTextContent(
      /ft across/,
    );
    lift(440, 320);
    // 40 px further out is 40 px more to its edge, wherever on the handle it was held.
    expect(Number(edge.getAttribute('aria-valuenow'))).toBeCloseTo(before + 32, -1);
    expect(edge).toHaveAttribute('aria-valuetext', expect.stringMatching(/ft across$/));
  });

  it('one too small for its handle to stand on its edge gets smaller as it’s pulled in', () => {
    const small = through(chooseType(fresh, 'thin_ice'), [[300, 300]]);
    const shape = { ...small.shape, radiusMeters: 12 } as HazardDraft['shape'];
    render(<Host initial={{ ...small, shape }} />);
    const edge = screen.getByRole('slider', { name: 'How big it is' });
    const size = () => Number(edge.getAttribute('aria-valuenow'));
    // Its handle stands 22 px out.
    press(edge, 322, 300);
    move(316, 300);
    expect(size()).toBeLessThan(12);
    move(300, 300);
    expect(size()).toBe(5);
    move(322, 300);
    expect(size()).toBe(12);
    move(342, 300);
    expect(size()).toBeGreaterThan(24);
    move(311, 300);
    lift(311, 300);
    expect(size()).toBe(6);
  });
});

describe('two handles on top of each other', () => {
  it('a press is for the one it’s nearest, dragged or chosen, whichever is on top', () => {
    render(<Host initial={done(tracing([100, 100], [116, 100], [300, 300]))} />);
    // The later of two is drawn over the earlier, and hears the press for both.
    press(handle('Point 2 of 3'), 107, 100, { type: 'touch' });
    move(107, 160, { type: 'touch' });
    lift(107, 160);
    expect(points()).toEqual([
      [100, 160],
      [116, 100],
      [300, 300],
    ]);
    act(() => drawing.undo());
    tap(handle('Point 2 of 3'), 106, 100);
    expect(handle('Point 1 of 3')).toHaveAttribute('data-selected');
    tap(handle('Point 2 of 3'), 110, 100);
    expect(handle('Point 2 of 3')).toHaveAttribute('data-selected');
  });

  it('by the keyboard it’s the one that has the focus', () => {
    render(<Host initial={done(tracing([100, 100], [104, 100], [300, 300]))} />);
    fireEvent.click(handle('Point 2 of 3'), { clientX: 100, clientY: 100, detail: 0 });
    expect(handle('Point 2 of 3')).toHaveAttribute('data-selected');
  });
});

describe('what’s been put down stays in sight', () => {
  const eased = vi.fn();
  const moving = { ...MAP, easeTo: eased };
  const show = (d: HazardDraft) => <DrawingEditor map={moving} draft={d} edits={drawing.edits} />;
  const line = tracing([900, 300], [300, 300]);
  beforeEach(() => eased.mockClear());

  it('a line made a spot off the edge of the map brings the map to it', () => {
    render(<Host initial={line} />);
    const { rerender } = render(show(line));
    expect(eased).not.toHaveBeenCalled();
    const spot = chooseDrawKind(line, 'spot');
    rerender(show(spot));
    expect(eased).toHaveBeenCalledExactlyOnceWith({ center: drawnPoints(spot)[0] });
    rerender(show({ ...spot, note: 'by the point' }));
    expect(eased).toHaveBeenCalledOnce();
  });

  it('a point off the edge that a key goes to brings the map to it, and one in sight doesn’t', () => {
    const off = tracing([1100, 300], [300, 300]);
    render(show(off));
    const point = (name: string) => screen.getByRole('button', { name });
    act(() => point('Point 2 of 2').focus());
    expect(eased).not.toHaveBeenCalled();
    act(() => point('Point 1 of 2').focus());
    expect(eased).toHaveBeenCalledOnce();
    // From the middle of the map, as far as the point was from a handle's room inside its right edge.
    expect(xy(eased.mock.calls[0]?.[0].center).x).toBeCloseTo(300 + 1100 - 560);
    // Its window comes back from behind another, and gives it the focus again: nobody went there.
    act(() => point('Point 1 of 2').blur());
    fireEvent.blur(window);
    act(() => point('Point 1 of 2').focus());
    expect(eased).toHaveBeenCalledOnce();
    fireEvent.focus(window);
  });

  it('and the map keeps still for one that’s in it, in part or whole, or gone', () => {
    render(<Host initial={line} />);
    const { rerender } = render(show(line));
    rerender(show(tracing([900, 310], [300, 300])));
    rerender(show(chooseType(fresh, 'pressure_ridge')));
    expect(eased).not.toHaveBeenCalled();
  });
});

describe('a tap while the map is listening', () => {
  it('beside a corner, on its handle, is another corner', () => {
    render(<Host initial={drawingArea([100, 100], [300, 100], [300, 300])} />);
    tap(handle('Corner 3 of 3'), 292, 305);
    expect(points()[3]).toEqual([292, 305]);
    // Beside the first one, but not on it.
    tap(handle('Close the area at its first corner'), 111, 100);
    expect(points()).toHaveLength(5);
    expect(draft.ringOpen).toBe(true);
    // The second half of a double click is no corner.
    tap(handle('Corner 3 of 5'), 300, 300, 2);
    expect(points()).toHaveLength(5);
    tap(handle('Close the area at its first corner'), 104, 97);
    expect(draft).toMatchObject({ ringOpen: false, placing: false });
    expect(points()).toHaveLength(5);
    act(() => drawing.undo());
    expect(draft).toMatchObject({ ringOpen: true, placing: true });
  });

  it('on any handle is the map’s, and says how near a press is meant', () => {
    const tapped = vi.fn();
    const spot = { ...through(chooseType(fresh, 'thin_ice'), [[300, 300]]), placing: true };
    render(<DrawingEditor map={MAP} draft={spot} edits={{ ...drawing.edits, tap: tapped }} />);
    tap(screen.getByRole('slider', { name: 'How big it is' }), 330, 300);
    const [where, reach] = tapped.mock.lastCall as [LatLng, number];
    expect([Math.round(xy(where).x), Math.round(xy(where).y)]).toEqual([330, 300]);
    // The setting's px, on a map a little under a meter to each.
    expect(reach).toBeGreaterThan(CROSSING_SNAP_PX * 0.7);
    expect(reach).toBeLessThan(CROSSING_SNAP_PX * 1.2);
  });

  it('on the first corner closes it, though a corner beside it has the handle on top', () => {
    render(<Host initial={drawingArea([100, 100], [300, 100], [300, 300], [112, 108])} />);
    tap(handle('Corner 4 of 4'), 102, 101);
    expect(draft).toMatchObject({ ringOpen: false, placing: false });
    expect(points()).toHaveLength(4);
  });

  it('on the first corner is a corner until there are enough to close', () => {
    render(<Host initial={drawingArea([100, 100], [300, 100])} />);
    tap(handle('Corner 1 of 2'), 100, 100);
    expect(points()).toHaveLength(3);
    expect(draft.ringOpen).toBe(true);
  });

  it('shows the side to come where the mouse is, and none for a finger', () => {
    render(<Host initial={tracing([100, 100])} />);
    const next = () => document.querySelector('[data-slot="drawing-next"]');
    fireEvent.pointerMove(frame, { pointerType: 'touch', clientX: 200, clientY: 200 });
    expect(next()).toBeNull();
    fireEvent.pointerMove(frame, { pointerType: 'mouse', clientX: 200, clientY: 200 });
    expect(next()).toHaveAttribute('d', 'M100.0 100.0 L200.0 200.0');
    fireEvent.pointerLeave(frame);
    expect(next()).toBeNull();
  });
});

describe('a point chosen', () => {
  it('can be taken out, and pressing anywhere else lets go of it', () => {
    render(<Host initial={done(tracing([100, 100], [200, 100], [300, 100]))} />);
    tap(handle('Point 2 of 3'), 200, 100);
    expect(points()).toHaveLength(3);
    expect(handle('Remove point')).toBeInTheDocument();
    press(document.body, 500, 500);
    expect(screen.queryByRole('button', { name: 'Remove point' })).toBeNull();
    tap(handle('Point 2 of 3'), 200, 100);
    fireEvent.click(handle('Remove point'));
    expect(points()).toEqual([
      [100, 100],
      [300, 100],
    ]);
    expect(screen.queryByRole('button', { name: 'Remove point' })).toBeNull();
    act(() => drawing.undo());
    expect(points()).toHaveLength(3);
  });

  it('its way out keeps clear of what the map has over it now, not what it had', () => {
    const own = document.createElement('button');
    let box = new DOMRect(0, 0, 0, 0);
    own.getBoundingClientRect = () => box;
    frame.append(own);
    render(<Host initial={done(tracing([300, 300], [300, 500]))} />);
    const top = () => Number(/, (\d+)px\)/.exec(handle('Remove point').style.transform)?.[1]);
    tap(handle('Point 1 of 2'), 300, 300);
    // Over it, where there's nothing else.
    expect(top()).toBeLessThan(300);
    // A key opened there since, and the next point's is worked out with it there.
    press(document.body, 590, 590);
    box = new DOMRect(150, 150, 300, 140);
    tap(handle('Point 1 of 2'), 300, 300);
    expect(top()).toBeGreaterThan(300);
    // And without it, once the map has moved.
    box = new DOMRect(0, 0, 0, 0);
    const moved = MAP.on.mock.calls.filter(([event]) => event === 'move').map(([, heard]) => heard);
    act(() => {
      for (const heard of moved) heard();
    });
    expect(top()).toBeLessThan(300);
    own.remove();
  });
});

describe('from the keyboard', () => {
  const key = (el: HTMLElement, k: string, more = {}) => fireEvent.keyDown(el, { key: k, ...more });

  it('arrows move a point, further with Shift, and Delete takes it out and stays among the rest', () => {
    render(<Host initial={done(tracing([100, 100], [200, 100], [300, 100]))} />);
    const last = handle('Point 3 of 3');
    last.focus();
    key(last, 'ArrowRight');
    key(last, 'ArrowDown', { shiftKey: true });
    expect(points()[2]).toEqual([308, 140]);
    key(last, 'ArrowUp', { ctrlKey: true });
    key(last, 'Tab');
    expect(points()[2]).toEqual([308, 140]);
    key(last, 'Delete');
    expect(points()).toHaveLength(2);
    expect(handle('Point 2 of 2')).toHaveFocus();
  });

  it('Enter adds a point on a side and lands on it; on the first corner it closes the area', () => {
    render(<Host initial={done(tracing([100, 100], [300, 100]))} />);
    fireEvent.click(handle('Add a point after point 1'), { detail: 0 });
    expect(points()[1]).toEqual([200, 100]);
    expect(handle('Point 2 of 3')).toHaveFocus();
    key(handle('Add a point after point 1'), 'ArrowDown');
    expect(points()[1]).toEqual([150, 108]);
  });

  it('closes an area at its first corner', () => {
    render(<Host initial={drawingArea([100, 100], [300, 100], [300, 300])} />);
    fireEvent.click(handle('Corner 2 of 3'), { detail: 0 });
    expect(points()).toHaveLength(3);
    fireEvent.click(handle('Close the area at its first corner'), { detail: 0 });
    expect(draft.ringOpen).toBe(false);
  });

  it('arrows size a spot by its edge', () => {
    render(<Host initial={through(chooseType(fresh, 'thin_ice'), [[300, 300]])} />);
    const edge = screen.getByRole('slider');
    const size = () => Number(edge.getAttribute('aria-valuenow'));
    const before = size();
    key(edge, 'ArrowUp');
    expect(size()).toBeGreaterThan(before);
    key(edge, 'ArrowLeft');
    key(edge, 'ArrowDown');
    expect(size()).toBeLessThan(before);
    // Held down, it's one step to take back.
    const smaller = size();
    key(edge, 'ArrowUp');
    key(edge, 'ArrowUp', { repeat: true });
    key(edge, 'ArrowUp', { repeat: true });
    expect(size()).toBeGreaterThan(before);
    act(() => drawing.undo());
    expect(size()).toBe(smaller);
    key(handle('The spot'), 'Delete');
    expect(points()).toHaveLength(1);
  });

  it('moves a stretch of shore by either end, and whole', () => {
    const shore = through(chooseDrawKind(chooseType(fresh, 'thin_ice'), 'shore'), [
      [100, 550],
      [200, 550],
    ]);
    render(<Host initial={shore} />);
    key(handle('The other end of the stretch'), 'ArrowRight', { shiftKey: true });
    expect(points()).toEqual([
      [100, 550],
      [240, 550],
    ]);
    key(handle('Move the whole stretch'), 'ArrowLeft');
    expect(points()).toEqual([
      [92, 550],
      [232, 550],
    ]);
    key(handle('One end of the stretch'), 'Delete');
    expect(points()).toHaveLength(2);
  });
});

it('nothing is drawn before there’s a map, and a drawing off the screen has no handle for the whole', () => {
  const edits = drawing.edits;
  const { container, rerender } = render(
    <DrawingEditor map={null} draft={done(tracing([100, 100], [200, 100]))} edits={edits} />,
  );
  expect(container).toBeEmptyDOMElement();
  rerender(
    <DrawingEditor
      map={MAP}
      draft={done({
        ...chooseType(fresh, 'ridge_crossing'),
        drawKind: 'line',
        shape: {
          geometryKind: 'line',
          vertices: [at(900, 100), at(950, 100)],
          bufferMeters: 8,
        },
      })}
      edits={edits}
    />,
  );
  expect(screen.queryByRole('button', { name: 'Move the whole line' })).toBeNull();
});

it('a drawing with too many points to tell apart has the one handle, for the whole of it', () => {
  const round = Array.from({ length: 80 }, (_, i): [number, number] => [
    300 + 200 * Math.cos((i / 80) * 2 * Math.PI),
    300 + 200 * Math.sin((i / 80) * 2 * Math.PI),
  ]);
  const area = done(drawingArea([100, 100], [200, 100], [200, 200]));
  const dense = {
    ...area,
    shape: { ...area.shape, vertices: round.map(([x, y]) => at(x, y)) },
  } as HazardDraft;
  render(<Host initial={dense} />);
  expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
    'Move the whole area',
  ]);
});
