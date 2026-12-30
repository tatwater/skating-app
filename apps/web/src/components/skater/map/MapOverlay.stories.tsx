import 'maplibre-gl/dist/maplibre-gl.css';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Map as MapLibreMap } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { expect, fn, waitFor, within } from 'storybook/test';
import { MapPane } from '@/components/kit/map-controls';
import { MapKey } from '@/components/kit/map-key';
import { MAP_CONTAINER_CLASS } from '@/lib/mapCanvas';
import { fingerPath, must, phoneScreen, realFinger, realKeyboard } from '../../kit/storyKit';
import { MapDockControls } from './MapDockControls';
import { MapMarksLayer } from './MapMarksLayer';
import { leaveControls, MapOverlay, onOpenMap } from './MapOverlay';

/**
 * What lies over the map, over a real MapLibre: a plain ground with no tiles, and MapLibre's own
 * handlers. Only the real thing says whether a wheel, a drag or a pinch that begins on a mark is
 * heard as one, and whether the browser keeps a pinch from the page.
 */
const meta = {
  title: 'Skater/Map/Over the map',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const START = { center: [-72, 44] as [number, number], zoom: 6 };
const HAZARDS = [
  { id: 'a', hazardType: 'open_water', lng: -72.6, lat: 44 },
  { id: 'b', hazardType: 'pressure_ridge', lng: -71.4, lat: 44 },
].map((h) => ({ ...h, tone: 'danger' as const, provisional: false }));
const PUT_INS = [{ id: 'p', lng: -72, lat: 44.8, name: 'Shakoma Beach' }];

const openHazard = fn();
const openPutIn = fn();
const pressMap = fn();
const zoomIn = fn();
let live: MapLibreMap | null = null;

function OverARealMap() {
  const container = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  useEffect(() => {
    const made = new MapLibreMap({
      container: must(container.current),
      ...START,
      attributionControl: false,
      style: {
        version: 8,
        sources: {},
        layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#dfeaf2' } }],
      },
    });
    leaveControls(made, () => true);
    made.on('click', (e) => {
      if (onOpenMap(made, e.originalEvent)) pressMap();
    });
    made.on('load', () => {
      live = made;
      setMap(made);
    });
    return () => {
      live = null;
      made.remove();
    };
  }, []);
  return (
    // The frame's `touch-none` (`MapFrame`), which this stands in for.
    <MapPane className="h-dvh w-full touch-none">
      <div ref={container} className={MAP_CONTAINER_CLASS} />
      <MapOverlay map={map}>
        {map && (
          <MapMarksLayer
            map={map}
            labels={[]}
            putIns={PUT_INS}
            hazards={HAZARDS}
            onOpenHazard={openHazard}
            onOpenPutIn={openPutIn}
          />
        )}
        <MapKey kinds={['putIn', 'hazard']} className="touch-pan-x" />
        <div className="[--map-foot-room:1.875rem]">
          <MapDockControls
            controls={{ zoom: true, layers: true, locate: true, imagery: false, legend: true }}
            onZoomIn={zoomIn}
            onZoomOut={fn()}
            onLocate={fn()}
            onReturnToRegion={fn()}
            lakeName="Mascoma Lake"
            contourCredit="NH GRANIT"
            depthShown
          />
        </div>
      </MapOverlay>
    </MapPane>
  );
}

const middle = (el: Element) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function ready(root: HTMLElement) {
  await waitFor(() => must(root.querySelector('[data-pin="b"]')), { timeout: 10_000 });
  const map = must(live);
  for (const spy of [openHazard, openPutIn, pressMap, zoomIn]) spy.mockClear();
  const pin = (id: string) => must(root.querySelector<HTMLElement>(`[data-pin="${id}"]`));
  const slot = (name: string) => must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
  /** The map as it began, still, once MapLibre has let go of the last wheel. */
  const reset = async (after = 250) => {
    map.stop();
    await wait(after);
    map.jumpTo(START);
  };
  return { map, pin, slot, reset };
}

/** A press that MapLibre and the page both hear, at `el`'s middle and then `by` px along. */
async function mouseDrag(el: Element, by: number) {
  const { x, y } = middle(el);
  const at = (dx: number, buttons: number) => ({
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons,
    clientX: x + dx,
    clientY: y,
  });
  el.dispatchEvent(new MouseEvent('mousedown', at(0, 1)));
  for (let i = 1; i <= 5; i++) {
    el.dispatchEvent(new MouseEvent('mousemove', at((by * i) / 5, 1)));
    await wait(20);
  }
  el.dispatchEvent(new MouseEvent('mouseup', at(by, 0)));
  // The browser's click after it, on what's still under the pointer.
  el.dispatchEvent(new MouseEvent('click', { ...at(by, 0), detail: 1 }));
}

/** Two fingers, one on each element, drawn apart; `Input` sends one finger only in these tests. */
async function pinch(one: Element, two: Element) {
  const targets = [one, two];
  const from = targets.map(middle);
  const side = (from[0]?.x ?? 0) <= (from[1]?.x ?? 0) ? -1 : 1;
  const touches = (out: number, count = 2) =>
    targets.slice(0, count).map((target, i) => {
      const { x = 0, y = 0 } = from[i] ?? {};
      const dir = i === 0 ? side : -side;
      // Two fingers on one mark don't land on one point.
      return new Touch({ identifier: i, target, clientX: x + dir * (8 + out), clientY: y });
    });
  const send = (type: string, target: Element, now: Touch[], changed = now) =>
    target.dispatchEvent(
      new TouchEvent(type, {
        bubbles: true,
        cancelable: true,
        touches: now,
        targetTouches: now.filter((t) => t.target === target),
        changedTouches: changed,
      }),
    );
  send('touchstart', one, touches(0, 1));
  send('touchstart', two, touches(0));
  for (let i = 1; i <= 6; i++) {
    send('touchmove', one, touches(i * 10));
    await wait(20);
  }
  send('touchend', two, touches(60, 1), touches(60).slice(1));
  send('touchend', one, [], touches(60, 1));
}

/** Past MapLibre's half second for a second tap, so one press isn't counted with the next. */
const TAP_APART = 550;

/** A wheel over anything on the map zooms it, and nothing else. */
export const Wheel: Story = {
  render: () => <OverARealMap />,
  play: async ({ canvasElement }) => {
    const { map, pin, slot, reset } = await ready(canvasElement);
    const layers = within(canvasElement).getByRole('button', { name: 'Map layers' });
    for (const el of [pin('a'), pin('p'), slot('depth-legend'), slot('map-key'), layers]) {
      const name = el.getAttribute('aria-label') ?? '';
      const { x, y } = middle(el);
      const wheel = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        deltaY: -200,
        clientX: x,
        clientY: y,
      });
      el.dispatchEvent(wheel);
      // Taken, so neither the page nor a trackpad's pinch moves anything else.
      await expect(wheel.defaultPrevented, name).toBe(true);
      await waitFor(() => expect(map.getZoom(), name).toBeGreaterThan(START.zoom + 0.1));
      await reset();
    }

    // MapLibre's stylesheet sets a type of its own on what it holds; ours is the page's.
    const type = getComputedStyle(slot('map-overlay'));
    await expect(type.fontFamily).toBe(getComputedStyle(document.body).fontFamily);
    await expect(type.fontSize).toBe('16px');
  },
};

/** A drag from a mark or a plate pans the map, and isn't a click; a button's press is its own. */
export const Drag: Story = {
  render: () => <OverARealMap />,
  play: async ({ canvasElement }) => {
    const { map, pin, slot, reset } = await ready(canvasElement);
    for (const el of [pin('a'), pin('p'), slot('depth-legend'), slot('map-key')]) {
      const name = el.getAttribute('aria-label') ?? '';
      await mouseDrag(el, 80);
      await waitFor(() => expect(map.getCenter().lng, name).toBeLessThan(START.center[0] - 0.3));
      await reset();
    }
    // A drag that began on a hazard didn't open it, nor anything under it.
    await expect(openHazard).not.toHaveBeenCalled();
    await expect(pressMap).not.toHaveBeenCalled();

    // Dragging from a button is nothing, and two clicks are two.
    await mouseDrag(within(canvasElement).getByRole('button', { name: 'Your location' }), 80);
    const zoom = within(canvasElement).getByRole('button', { name: 'Zoom in' });
    for (const type of ['click', 'click', 'dblclick']) {
      zoom.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 }));
    }
    await wait(400);
    await expect(zoomIn).toHaveBeenCalledTimes(2);
    await expect(map.getZoom()).toBe(START.zoom);
    await expect(map.getCenter().lng).toBeCloseTo(START.center[0], 5);

    // A plain click on a mark is the mark's alone.
    pin('a').click();
    await expect(openHazard).toHaveBeenCalledExactlyOnceWith('a');
    await expect(pressMap).not.toHaveBeenCalled();
  },
};

/** One finger from a mark, the depth key or the key pans the map, and opens nothing. */
export const FingerDrag: Story = {
  render: () => <OverARealMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, pin, slot, reset } = await ready(canvasElement);
    await waitFor(() => expect(pin('p').localName).toBe('button'));
    await reset();

    for (const el of [pin('a'), pin('p'), slot('depth-legend'), slot('map-key')]) {
      const name = el.getAttribute('aria-label') ?? '';
      const { x, y } = middle(el);
      await realFinger()(fingerPath({ x, y }, { x: x + 80, y: y - 40 }));
      await waitFor(() => expect(map.getCenter().lng, name).toBeLessThan(START.center[0] - 0.3));
      await reset();
    }
    await expect(openHazard).not.toHaveBeenCalled();
  },
};

/** Two fingers zoom the map wherever they land on it, and never the page. */
export const Pinch: Story = {
  render: () => <OverARealMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, pin, slot, reset } = await ready(canvasElement);
    await waitFor(() => expect(pin('p').localName).toBe('button'));
    await reset();
    const layers = within(canvasElement).getByRole('button', { name: 'Map layers' });
    for (const [one, two] of [
      [pin('a'), map.getCanvas()],
      [pin('a'), pin('b')],
      [pin('p'), pin('p')],
      [slot('depth-legend'), slot('map-key')],
      [layers, pin('b')],
    ] as const) {
      await pinch(one, two);
      await waitFor(() => expect(map.getZoom()).toBeGreaterThan(START.zoom + 0.1));
      await reset();
    }
    // What keeps the browser's own pinch off the page: nothing from a mark up to the map allows it.
    await expect(getComputedStyle(map.getCanvasContainer()).touchAction).toBe('none');
    await expect(getComputedStyle(slot('map-key')).touchAction).toBe('pan-x');
    await expect(map.getCanvasContainer()).toContainElement(pin('a'));
    await expect(openHazard).not.toHaveBeenCalled();
  },
};

/** Two quick taps zoom open water. On a mark they're the mark's, and on a button the button's. */
export const Taps: Story = {
  render: () => <OverARealMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, pin, reset } = await ready(canvasElement);
    await waitFor(() => expect(pin('p').localName).toBe('button'));
    await reset(TAP_APART);
    const twice = async (at: { x: number; y: number }) => {
      await realFinger()([at]);
      await realFinger()([at]);
    };

    await twice(middle(map.getCanvas()));
    await waitFor(() => expect(map.getZoom()).toBeGreaterThan(START.zoom + 0.5));
    await expect(pressMap).toHaveBeenCalled();
    pressMap.mockClear();
    await reset(TAP_APART);

    // A hazard opens on the first and once; a put-in's second is what opens it.
    await twice(middle(pin('b')));
    await wait(TAP_APART);
    await expect(openHazard).toHaveBeenCalledExactlyOnceWith('b');
    await twice(middle(pin('p')));
    await waitFor(() => expect(openPutIn).toHaveBeenCalledOnce());
    await wait(TAP_APART);

    // One on a mark and one on the water beside it are no pair, either way around.
    const { x, y } = middle(pin('p'));
    const beside = { x: x + 28, y };
    await expect(document.elementFromPoint(beside.x, beside.y)).toBe(map.getCanvas());
    for (const pair of [
      [{ x: x + 10, y }, beside],
      [beside, { x: x + 10, y }],
    ] as const) {
      for (const at of pair) await realFinger()([at]);
      await wait(TAP_APART);
    }
    const zoom = middle(within(canvasElement).getByRole('button', { name: 'Zoom in' }));
    await twice(zoom);
    await waitFor(() => expect(zoomIn).toHaveBeenCalledTimes(2));
    await wait(400);
    await expect(map.getZoom()).toBe(START.zoom);
  },
};

/** A tap on a mark and then a drag from it is a drag, not MapLibre's one-finger zoom. */
export const TapThenDrag: Story = {
  render: () => <OverARealMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, pin, reset } = await ready(canvasElement);
    await waitFor(() => expect(pin('p').localName).toBe('button'));
    await reset(TAP_APART);
    const { x, y } = middle(pin('p'));
    await realFinger()([{ x, y }]);
    await realFinger()(fingerPath({ x, y }, { x: x + 80, y: y + 80 }));
    await waitFor(() => expect(map.getCenter().lng).toBeLessThan(START.center[0] - 0.3));
    await expect(map.getZoom()).toBe(START.zoom);
    await expect(openPutIn).not.toHaveBeenCalled();
  },
};

/** A double click zooms open water, and opens a hazard once; on neither mark does it zoom. */
export const DoubleClick: Story = {
  render: () => <OverARealMap />,
  play: async ({ canvasElement }) => {
    const { map, pin, reset } = await ready(canvasElement);
    const twice = (el: Element) => {
      const { x, y } = middle(el);
      const send = (type: string, detail: number) =>
        el.dispatchEvent(
          new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            detail,
            clientX: x,
            clientY: y,
          }),
        );
      for (const n of [1, 2]) for (const type of ['mousedown', 'mouseup', 'click']) send(type, n);
      send('dblclick', 2);
    };
    twice(map.getCanvas());
    await waitFor(() => expect(map.getZoom()).toBeGreaterThan(START.zoom + 0.5));
    await reset();
    twice(pin('a'));
    twice(pin('p'));
    await wait(400);
    await expect(openHazard).toHaveBeenCalledExactlyOnceWith('a');
    await expect(map.getZoom()).toBe(START.zoom);
  },
};

/** The arrows and + move the map from the map or a mark, and nothing from a control. */
export const Keys: Story = {
  render: () => <OverARealMap />,
  play: async ({ canvasElement }) => {
    const { map, pin, slot, reset } = await ready(canvasElement);
    const east = () => map.getCenter().lng > START.center[0] + 0.3;
    for (const el of [map.getCanvas(), pin('a')]) {
      el.focus();
      await realKeyboard().press('{ArrowRight}');
      await waitFor(() => expect(east()).toBe(true));
      await reset();
    }
    // A slider in the dock is stepped by them, and still hears them.
    const slider = document.createElement('input');
    slider.type = 'range';
    slot('map-dock').append(slider);
    const layers = within(canvasElement).getByRole('button', { name: 'Map layers' });
    for (const el of [slider, layers]) {
      el.focus();
      await realKeyboard().press('{ArrowRight}');
      await realKeyboard().press('+');
    }
    await wait(400);
    await expect(slider.value).toBe('51');
    await expect(map.getCenter().lng).toBeCloseTo(START.center[0], 5);
    await expect(map.getZoom()).toBe(START.zoom);
    slider.remove();

    // Enter opens the mark it's on and leaves the map be; the map's keys are its own again after.
    pin('a').focus();
    await realKeyboard().press('{Enter}');
    await expect(openHazard).toHaveBeenCalledExactlyOnceWith('a');
    await expect(pressMap).not.toHaveBeenCalled();
    await expect(map.getZoom()).toBe(START.zoom);
    await realKeyboard().press('{ArrowRight}');
    await waitFor(() => expect(east()).toBe(true));
  },
};

/** The depth key that has stepped aside for a mark is out of the way: what's there is the map's. */
export const HiddenKeyLetsGo: Story = {
  render: () => <OverARealMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, slot } = await ready(canvasElement);
    const key = slot('depth-legend');
    const { x, y } = middle(key);
    await expect(key).toContainElement(document.elementFromPoint(x, y) as HTMLElement);
    key.toggleAttribute('data-over-mark', true);
    await waitFor(() => expect(getComputedStyle(key).opacity).toBe('0'));
    await expect(document.elementFromPoint(x, y)).toBe(map.getCanvas());
    // Up, it holds presses, but the box around it and the buttons' column never do.
    key.toggleAttribute('data-over-mark', false);
    await expect(getComputedStyle(key).pointerEvents).toBe('auto');
    await expect(getComputedStyle(slot('map-foot-controls')).pointerEvents).toBe('none');
    await expect(getComputedStyle(slot('map-dock')).pointerEvents).toBe('none');
  },
};
