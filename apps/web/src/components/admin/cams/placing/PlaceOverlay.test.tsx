import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { MASCOMA_POLYGON } from '../../body/frame/mascomaFixtures';

const canvas = vi.hoisted(() => ({ asked: undefined as unknown }));
vi.mock('../../body/map/useBodyMapCanvas', () => ({
  useBodyMapCanvas: (asked: unknown) => {
    canvas.asked = asked;
    return { surface: null, ground: <div data-testid="ground" />, aerialOn: true };
  },
}));

import { CamPlaceMap, CamPlaceMapStill } from './CamPlaceMap';
import { placeFrame } from './placeFrame';
import type { Placement } from './placing';

/** The camera on the map: what a drag, an arrow key and a press on the map each change. */

const AT: Placement = { point: { lat: 43.6241, lng: -72.1358 }, bearingDeg: 250, widthDeg: 70 };
const changed = vi.fn();

function draw(start: Placement, still = false) {
  changed.mockClear();
  const frame = placeFrame(start, MASCOMA_POLYGON);
  if (frame === null) throw new Error('no frame');
  function Moving() {
    const [shown, setShown] = useState(start);
    return (
      <CamPlaceMapStill
        frame={frame as NonNullable<typeof frame>}
        lake={MASCOMA_POLYGON}
        shown={shown}
        {...(!still && {
          onChange: (next: Placement) => {
            changed(next);
            setShown(next);
          },
        })}
        width={600}
        height={400}
      />
    );
  }
  return render(<Moving />);
}
const handle = (name: RegExp) => screen.getByRole('button', { name });
const PIN = /Where it stands/;
const TURN = /Which way it looks/;
const WIDE = /How wide it sees/;
const last = (): Placement => changed.mock.lastCall?.[0];
/** Where a handle's middle is, px. */
function middle(el: HTMLElement) {
  const [, x, y] = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(el.style.transform) ?? [];
  return { x: Number(x), y: Number(y) };
}
const drag = (el: HTMLElement, by: [number, number]) => {
  const pointer = { pointerId: 1, isPrimary: true, button: 0 };
  fireEvent.pointerDown(el, { ...pointer, clientX: 300, clientY: 300 });
  fireEvent.pointerMove(el, { ...pointer, clientX: 300 + by[0], clientY: 300 + by[1] });
  fireEvent.pointerUp(el, pointer);
};

describe('by hand', () => {
  it('moves the pin by as much as it was dragged, wherever it was taken hold of', () => {
    draw(AT);
    const from = middle(handle(PIN));
    drag(handle(PIN), [40, -25]);
    const to = middle(handle(PIN));
    expect(to.x - from.x).toBeCloseTo(40, 0);
    expect(to.y - from.y).toBeCloseTo(-25, 0);
    expect(last()).toMatchObject({ bearingDeg: 250, widthDeg: 70 });
  });

  it('turns the wedge to where its handle is dragged', () => {
    draw(AT);
    const pin = middle(handle(PIN));
    const at = middle(handle(TURN));
    // To straight above the pin: north.
    drag(handle(TURN), [pin.x - at.x, pin.y - 120 - at.y]);
    expect(last().bearingDeg).toBe(0);
    expect(last().point).toEqual(AT.point);
  });

  it('widens it from its side', () => {
    draw(AT);
    const pin = middle(handle(PIN));
    const at = middle(handle(WIDE));
    // To due west of the pin, 20° from the middle.
    drag(handle(WIDE), [pin.x - 120 - at.x, pin.y - at.y]);
    expect(last().widthDeg).toBe(40);
  });

  it.each([0, 45, 90, 180, 250])(
    'keeps the handles on the map with the pin near its edge, %s°',
    (deg) => {
      draw({ ...AT, bearingDeg: deg });
      for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
      const pin = middle(handle(PIN));
      // 100 px inside whichever edges the camera looks at.
      const toward = [Math.sin((deg * Math.PI) / 180), -Math.cos((deg * Math.PI) / 180)];
      const to = [600, 400].map((size, i) =>
        Math.abs(toward[i] as number) < 0.01
          ? size / 2
          : (toward[i] as number) > 0
            ? size - 100
            : 100,
      ) as [number, number];
      drag(handle(PIN), [to[0] - pin.x, to[1] - pin.y]);
      const turn = middle(handle(TURN));
      expect(turn.x).toBeGreaterThan(0);
      expect(turn.x).toBeLessThan(600);
      expect(turn.y).toBeGreaterThan(0);
      expect(turn.y).toBeLessThan(400);
    },
  );

  it('lets go when it should, and ignores a second finger', () => {
    draw(AT);
    const pin = handle(PIN);
    fireEvent.pointerDown(pin, { pointerId: 2, isPrimary: false, button: 0 });
    fireEvent.pointerMove(pin, { pointerId: 2, clientX: 9, clientY: 9 });
    fireEvent.pointerDown(pin, { pointerId: 1, isPrimary: true, button: 0 });
    fireEvent.pointerCancel(pin, { pointerId: 1 });
    fireEvent.pointerMove(pin, { pointerId: 1, clientX: 9, clientY: 9 });
    expect(changed).not.toHaveBeenCalled();
  });
});

describe('by the arrow keys', () => {
  it('nudges each, and further with Shift', () => {
    draw(AT);
    const from = middle(handle(PIN));
    fireEvent.keyDown(handle(PIN), { key: 'ArrowRight' });
    expect(middle(handle(PIN)).x - from.x).toBeCloseTo(2, 0);
    fireEvent.keyDown(handle(PIN), { key: 'ArrowDown', shiftKey: true });
    expect(middle(handle(PIN)).y - from.y).toBeCloseTo(20, 0);
    fireEvent.keyDown(handle(TURN), { key: 'ArrowRight' });
    expect(last().bearingDeg).toBe(251);
    fireEvent.keyDown(handle(WIDE), { key: 'ArrowUp', shiftKey: true });
    expect(last().widthDeg).toBe(90);
  });

  it('leaves every other key alone', () => {
    draw(AT);
    fireEvent.keyDown(handle(PIN), { key: 't' });
    fireEvent.keyDown(handle(PIN), { key: 'ArrowLeft', metaKey: true });
    expect(changed).not.toHaveBeenCalled();
  });
});

describe('with no pin', () => {
  const NONE: Placement = { point: null, bearingDeg: null, widthDeg: null };
  const map = () => document.querySelector('[data-slot=cam-place-map]') as HTMLElement;
  const press = (to: [number, number] = [300, 200]) => {
    fireEvent.pointerDown(map(), { clientX: 300, clientY: 200, button: 0, isPrimary: true });
    fireEvent.pointerUp(map(), { clientX: to[0], clientY: to[1], isPrimary: true });
  };

  it('puts one down where the map is pressed', () => {
    draw(NONE);
    expect(screen.queryByRole('button', { name: PIN })).toBeNull();
    press();
    expect(last().point?.lng).toBeCloseTo(-72.151, 2);
    expect(handle(PIN)).toBeInTheDocument();
    // Once it's down, a press moves nothing.
    changed.mockClear();
    press();
    expect(changed).not.toHaveBeenCalled();
  });

  it('takes a pan for a pan, and a press on the zoom for the zoom', () => {
    draw(NONE);
    press([360, 200]);
    for (const name of [/Zoom in/, /Zoom out/]) {
      const zoom = screen.getByRole('button', { name });
      fireEvent.pointerDown(zoom, { clientX: 5, clientY: 5, button: 0, isPrimary: true });
      fireEvent.pointerUp(zoom, { clientX: 5, clientY: 5, isPrimary: true });
      fireEvent.click(zoom);
    }
    // MapLibre's credits open from a `<summary>`, not a button.
    const credits = document.createElement('summary');
    credits.className = 'maplibregl-ctrl';
    document.querySelector('[data-slot=cam-place-map]')?.append(credits);
    fireEvent.pointerDown(credits, { clientX: 5, clientY: 5, button: 0, isPrimary: true });
    fireEvent.pointerUp(credits, { clientX: 5, clientY: 5, isPrimary: true });
    expect(changed).not.toHaveBeenCalled();
  });
});

it('only shows it to somebody who can’t move it', () => {
  draw(AT, true);
  expect(screen.queryByRole('button', { name: PIN })).toBeNull();
  expect(document.querySelector('[data-slot=camera-mark]')).toBeInTheDocument();
  expect(document.querySelector('[data-slot=cam-wedge]')).toBeInTheDocument();
});

it('opens the live map on the camera, over the aerial, and draws nothing on it until it’s up', () => {
  const frame = placeFrame(AT, MASCOMA_POLYGON);
  if (frame === null) throw new Error('no frame');
  render(<CamPlaceMap frame={frame} lake={null} shown={AT} mode="dark" />);
  expect(screen.getByTestId('ground')).toBeInTheDocument();
  expect(canvas.asked).toMatchObject({ bbox: frame.frame, reach: frame.reach, aerial: true });
  expect(canvas.asked).toMatchObject({ zoomAbout: [AT.point?.lng, AT.point?.lat] });
  expect(document.querySelector('[data-slot=cam-wedge]')).toBeNull();
});
