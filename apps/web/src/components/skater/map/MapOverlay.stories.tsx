import 'maplibre-gl/dist/maplibre-gl.css';
import type { SilhouetteData } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Map as MapLibreMap } from 'maplibre-gl';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { MapModeBar, MapPane } from '@/components/kit/map-controls';
import { MAP_FOOT_ROOM, MapKey } from '@/components/kit/map-key';
import type { Rect } from '@/lib/lakeLabelLayout';
import { FoldedAttributionControl } from '@/lib/mapAttribution';
import { MAP_CONTAINER_CLASS } from '@/lib/mapCanvas';
import { useIsPhone } from '@/lib/usePhoneLayout';
import { cn } from '@/lib/utils';
import {
  fingerPath,
  must,
  phoneScreen,
  pinch,
  realFinger,
  realKeyboard,
  realPair,
} from '../../kit/storyKit';
import { HazardSheetChrome } from '../sheet/HazardSheetFrame';
import { CLEAR_OF_THE_DOCK, INSTRUMENT_BOX, InstrumentDock } from '../sheet/InstrumentDock';
import { HEAD_ROOM_PX, InstrumentHead, questionRoomPx } from '../sheet/InstrumentHead';
import { frameRing, InstrumentOverlay } from '../sheet/InstrumentOverlay';
import type { LngLatBox } from '../sheet/instrumentFeatures';
import { fitRoom, useLakeLimits } from '../sheet/useLakeLimits';
import { DepthKeyEntry } from './DepthLegend';
import { HazardChooser } from './HazardChooser';
import { HAZARD_NUDGE_MAX_M } from './hazardCrowds';
import { MapDockControls } from './MapDockControls';
import { MapMarksLayer } from './MapMarksLayer';
import { leaveControls, MapOverlay, onFormsMark, onOpenMap, stepZoom } from './MapOverlay';
import { fitPaddingFor, middleOver } from './mapCover';
import type { HazardMarkModel } from './mapDerive';
import { pressOpened } from './openedPress';
import type { PhotoPinModel } from './photoPins';
import type { ReadingModel } from './readingSpots';
import { MARK_FACE } from './showOnMap';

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
const PUT_INS = [{ id: 'p', lng: -72, lat: 44.8, name: 'Shakoma Beach', opens: true }];

/** Both off the map as it starts: one past its right edge, one past its foot. */
const OFF_THE_MAP = [
  { ...HAZARDS[0], id: 'east', lng: -50, lat: 44.4 },
  { ...HAZARDS[1], id: 'south', lng: -73, lat: 30 },
] as HazardMarkModel[];

const openHazard = fn();
const openPutIn = fn();
const chooseHazard = fn();
const openPhoto = fn();
const pressMap = fn();
const zoomIn = fn();
let live: MapLibreMap | null = null;

/** A real map with nothing on it, and what `over` draws over it once it's up. */
function RealMap({
  over,
  credited = false,
  still = false,
  className = 'h-dvh w-full',
}: {
  over: (map: MapLibreMap | null) => ReactNode;
  /** With the credits the app's maps have, behind their ⓘ. */
  credited?: boolean;
  /** For somebody who asks for less motion: MapLibre reads that off the system. */
  still?: boolean;
  className?: string;
}) {
  const container = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  useEffect(() => {
    const made = new MapLibreMap({
      container: must(container.current),
      ...START,
      attributionControl: false,
      ...(still ? { reduceMotion: true } : {}),
      style: {
        version: 8,
        sources: {},
        layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#dfeaf2' } }],
      },
    });
    if (credited) {
      const credits = new FoldedAttributionControl();
      credits.setExtraAttribution('© OpenStreetMap contributors');
      made.addControl(credits);
    }
    leaveControls(made, () => true);
    made.on('click', (e) => {
      if (onOpenMap(made, e.originalEvent) || onFormsMark(e.originalEvent)) pressMap();
    });
    made.on('load', () => {
      live = made;
      setMap(made);
    });
    return () => {
      live = null;
      made.remove();
    };
  }, [credited, still]);
  return (
    // The frame's `touch-none` (`MapFrame`), which this stands in for.
    <MapPane className={cn('touch-none', INSTRUMENT_BOX, MAP_FOOT_ROOM, className)}>
      <div ref={container} className={MAP_CONTAINER_CLASS} />
      <MapOverlay map={map}>{over(map)}</MapOverlay>
    </MapPane>
  );
}

const BANDS = [
  { bandIndex: 0, minDepthFt: 0, maxDepthFt: 10 },
  { bandIndex: 2, minDepthFt: 10, maxDepthFt: 20 },
  { bandIndex: 3, minDepthFt: 20, maxDepthFt: 30 },
  { bandIndex: 4, minDepthFt: 30 },
];

/** As the page has it: a phone's holds the depths too, and all of it fits the row. */
const TheKey = () => (
  <MapKey kinds={['putIn', 'hazard']} className="touch-pan-x">
    {useIsPhone() && <DepthKeyEntry bands={BANDS} />}
  </MapKey>
);

const OverARealMap = ({
  hazards = HAZARDS,
  photos = [],
  readings = [],
  covers,
  still = false,
}: {
  hazards?: readonly HazardMarkModel[];
  photos?: readonly PhotoPinModel[];
  readings?: readonly ReadingModel[];
  covers?: () => readonly Rect[];
  still?: boolean;
}) => (
  <RealMap
    still={still}
    over={(map) => (
      <>
        {map && (
          <MapMarksLayer
            map={map}
            labels={[]}
            putIns={PUT_INS}
            hazards={hazards}
            photos={photos}
            readings={readings}
            onOpenPhoto={openPhoto}
            {...(covers ? { covers } : {})}
            onOpenHazard={openHazard}
            onChooseHazard={chooseHazard}
            onOpenPutIn={openPutIn}
          />
        )}
        <TheKey />
        <div className="[--map-foot-room:1.875rem]">
          <MapDockControls
            controls={{
              zoom: true,
              layers: true,
              locate: true,
              imagery: false,
              cams: false,
              legend: true,
            }}
            onZoomIn={zoomIn}
            onZoomOut={fn()}
            onLocate={fn()}
            onReturnToRegion={fn()}
            lakeName="Mascoma Lake"
            contourCredit="NH GRANIT"
            depthShown
          />
        </div>
      </>
    )}
  />
);

const pickSector = fn();
const LAKE: SilhouetteData = {
  rings: [
    [
      [-73, 43.4],
      [-71, 43.4],
      [-71, 44.6],
      [-73, 44.6],
      [-73, 43.4],
    ],
  ],
  bbox: { minLat: 43.4, maxLat: 44.6, minLng: -73, maxLng: -71 },
  origin: { lat: 44, lng: -72 },
};
const FORM_MARKS = {
  pins: [
    { id: 'launch', coord: { lat: 44.2, lng: -72.4 }, name: 'Launch', kind: 'putIn' as const },
  ],
  hazards: [],
  photos: [],
};

/** The report and hazard forms' own: the ring around the lake, its marks, the drawing bar, the zoom. */
const TheFormsOverARealMap = () => (
  <RealMap
    over={(map) => (
      <>
        <InstrumentOverlay
          map={map}
          mode={{
            kind: 'where',
            label: 'Snow',
            question: 'Where was the snow?',
            where: undefined,
            onChange: pickSector,
          }}
          silhouette={LAKE}
          marks={FORM_MARKS}
        />
        <MapModeBar mode="Placing a spot" className={CLEAR_OF_THE_DOCK}>
          Click where it is.
        </MapModeBar>
        <MapKey kinds={['putIn', 'lot', 'hazard', 'dicey']} className="touch-pan-x" />
        <InstrumentDock map={map} polygon={null} onWholeLake={fn()} />
      </>
    )}
  />
);

const middle = (el: Element) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};
/** On the lowest edge of an arc that curves around the foot of the ring. */
const foot = (el: Element) => {
  const { left, width, bottom } = el.getBoundingClientRect();
  return { x: left + width / 2, y: bottom - 1 };
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function ready(root: HTMLElement) {
  await waitFor(() => must(root.querySelector('[data-pin="b"]')), { timeout: 10_000 });
  const map = must(live);
  for (const spy of [openHazard, openPutIn, openPhoto, pressMap, zoomIn]) spy.mockClear();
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

    for (const el of [pin('a'), pin('p'), slot('map-key')]) {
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

/** Two taken on one spot, one on its own, and one right beside a hazard. */
const PHOTOS: readonly PhotoPinModel[] = [
  { id: 'f1', n: 1, lng: -72.2, lat: 43.4, also: [2] },
  { id: 'f2', n: 2, lng: -72.2, lat: 43.4, also: [1] },
  { id: 'f3', n: 3, lng: -71.8, lat: 43, also: [] },
  { id: 'f4', n: 4, lng: -72.44, lat: 44, also: [] },
  // 16 px along from the third, and under it where they overlap.
  { id: 'f5', n: 5, lng: -71.624, lat: 43, also: [] },
];

const read = (letter: string, text: string, lng: number, lat: number, thin = false) => ({
  letter,
  text,
  said: `${text} (measured)`,
  thin,
  inches: null,
  lng,
  lat,
});
const READINGS: readonly ReadingModel[] = [
  read('A', '4″', -72.9, 43.5),
  // Two at one hole.
  read('B', '1.5″', -71.2, 43.5, true),
  read('C', '3″', -71.2, 43.5),
  // At the very spot of a hazard, and under another with its plate.
  read('D', '2–4″', -72.6, 44),
  read('E', '1″', -71.4, 43.85, true),
];

/**
 * A report's readings: each plate is out from under the hazards, and stays on its spot as the map moves. A
 * press on one is no mark's, and a hazard has every press on it, a reading's own spot under it or not (D3).
 */
function readingsOnARealMap(phone: boolean): Story {
  return {
    render: () => <OverARealMap readings={READINGS} photos={PHOTOS.slice(2, 3)} />,
    play: async ({ canvasElement }) => {
      if (phone) await phoneScreen(390, 844);
      const { map, pin } = await ready(canvasElement);
      const tags = () => [
        ...canvasElement.querySelectorAll<HTMLElement>('[data-slot="reading-tag"]'),
      ];
      await expect(tags()).toHaveLength(4);
      const onTheirSpots = async () => {
        const frame = map.getContainer().getBoundingClientRect();
        for (const tag of tags()) {
          const { lng, lat } = must(READINGS.find((r) => r.letter === tag.dataset.reading));
          const at = map.project([lng, lat]);
          const box = tag.getBoundingClientRect();
          await expect(
            Math.hypot(box.left - frame.left - at.x, box.top - frame.top - at.y),
          ).toBeLessThan(1);
        }
      };
      await onTheirSpots();
      for (const tag of tags()) {
        const plate = must(tag.querySelector('span')).getBoundingClientRect();
        for (const id of ['a', 'b']) {
          const face = must(pin(id).querySelector('.fill-bad')).getBoundingClientRect();
          await expect(
            plate.left < face.right &&
              face.left < plate.right &&
              plate.top < face.bottom &&
              face.top < plate.bottom,
          ).toBe(false);
        }
        // Nothing of it is there for a press: what's under it is.
        const { x, y } = middle(must(tag.querySelector('span')));
        await expect(tag.contains(document.elementFromPoint(x, y))).toBe(false);
      }
      // The hazard on the same spot as a reading.
      const a = middle(pin('a'));
      await expect(pin('a')).toContainElement(document.elementFromPoint(a.x, a.y) as HTMLElement);
      map.panBy([40, 30], { animate: false });
      await onTheirSpots();
    },
  };
}
export const AReportsReadings: Story = readingsOnARealMap(false);
export const AReportsReadingsOnAPhone: Story = readingsOnARealMap(true);

/** A report's photos open from their pins, and a hazard beside one is still the hazard's to press (D3). */
export const AReportsPhotos: Story = {
  render: () => <OverARealMap photos={PHOTOS} />,
  play: async ({ canvasElement }) => {
    const { map, pin, slot, reset } = await ready(canvasElement);
    await expectOnTheirSpots(map, PHOTOS, pin);
    pin('f3').click();
    await expect(openPhoto).toHaveBeenLastCalledWith('f3', pin('f3'));
    // Its name goes to a side where it covers no hazard.
    const over = (a: DOMRect, b: DOMRect) =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    for (const id of ['f1', 'f3', 'f4']) {
      await userEvent.hover(pin(id));
      const name = (await waitFor(() => slot('map-hover-plate'))).getBoundingClientRect();
      for (const h of ['a', 'b']) {
        const drawn = must(pin(h).querySelector('.fill-bad')).getBoundingClientRect();
        await expect(over(name, drawn), `${id} over ${h}`).toBe(false);
      }
      await userEvent.unhover(pin(id));
    }
    // By a mouse, the one whose middle is pressed, though another's box lies over it.
    const fifth = middle(pin('f5'));
    await expect(Math.abs(fifth.x - middle(pin('f3')).x - 16)).toBeLessThan(0.5);
    const top = must(document.elementFromPoint(fifth.x - 2, fifth.y)).closest('[data-pin]');
    await expect(top).toBe(pin('f3'));
    await wait(1300);
    must(top).dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        detail: 1,
        clientX: fifth.x - 2,
        clientY: fifth.y,
      }),
    );
    await expect(openPhoto).toHaveBeenLastCalledWith('f5', pin('f5'));
    // A drag from one is the map's.
    openPhoto.mockClear();
    await mouseDrag(pin('f3'), 80);
    await waitFor(() => expect(map.getCenter().lng).toBeLessThan(START.center[0] - 0.3));
    await reset();
    await expect(openPhoto).not.toHaveBeenCalled();
    // Each of the two on one spot is a stop for a key, and comes to the front.
    for (const id of ['f2', 'f1']) {
      pin(id).focus();
      await realKeyboard().press('{Enter}');
      await expect(openPhoto).toHaveBeenLastCalledWith(id, pin(id));
      const { x, y } = middle(pin(id));
      await expect(pin(id)).toContainElement(document.elementFromPoint(x, y) as HTMLElement);
    }
    await expect(pressMap).not.toHaveBeenCalled();
  },
};

export const AReportsPhotosOnAPhone: Story = {
  render: () => <OverARealMap photos={PHOTOS} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, pin, reset } = await ready(canvasElement);
    await waitFor(() => expect(pin('p').localName).toBe('button'));
    await reset(TAP_APART);
    const tap = async (at: { x: number; y: number }) => {
      // Past the time a press that opened something keeps a second one from what came up under it.
      await wait(1300);
      openHazard.mockClear();
      openPhoto.mockClear();
      await realFinger()([at]);
      await wait(100);
    };
    // 44 px of it, edge to edge.
    const alone = middle(pin('f3'));
    for (const [dx, dy] of [
      [-21, 0],
      [0, -21],
      [0, 21],
    ] as const) {
      await tap({ x: alone.x + dx, y: alone.y + dy });
      await expect(openPhoto).toHaveBeenCalledExactlyOnceWith('f3', pin('f3'));
    }
    await tap(middle(pin('f5')));
    await expect(openPhoto).toHaveBeenCalledExactlyOnceWith('f5', pin('f5'));
    await tap({ x: middle(pin('f5')).x + 21, y: alone.y });
    await expect(openPhoto).toHaveBeenCalledExactlyOnceWith('f5', pin('f5'));
    await tap(middle(pin('f2')));
    await expect(openPhoto).toHaveBeenCalledExactlyOnceWith('f1', pin('f1'));
    // Beside a hazard: a tap on the photo is the photo's, and one on or nearer the hazard is the hazard's.
    await tap(middle(pin('f4')));
    await expect(openPhoto).toHaveBeenCalledExactlyOnceWith('f4', pin('f4'));
    const hazard = middle(pin('a'));
    for (const dx of [0, -14]) {
      await tap({ x: hazard.x + dx, y: hazard.y });
      await expect(openHazard).toHaveBeenCalledExactlyOnceWith('a');
      await expect(openPhoto).not.toHaveBeenCalled();
    }
    await expect(pressMap).not.toHaveBeenCalled();
    await expect(map.getZoom()).toBe(START.zoom);
  },
};

/**
 * As the app does on a phone: the hazard opened is a page, which takes the marks down and puts them back
 * and moves the map, so that its neighbor is under the finger by the next tap.
 */
function OpensAPage() {
  const [pages, setPages] = useState(0);
  return (
    <RealMap
      over={(map) =>
        map && (
          <MapMarksLayer
            key={pages}
            map={map}
            labels={[]}
            putIns={[]}
            hazards={HAZARDS}
            onOpenHazard={(id) => {
              openHazard(id);
              setPages((n) => n + 1);
              map.easeTo({ center: [START.center[0] + 1.2, START.center[1]], duration: 150 });
            }}
            onChooseHazard={chooseHazard}
          />
        )
      }
    />
  );
}

/** A double tap on a hazard opens that one, however slow: never the neighbor that slid under it. */
export const DoubleTapOnANeighbor: Story = {
  render: () => <OpensAPage />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, pin, reset } = await ready(canvasElement);
    const slow = 700;
    for (const apart of [0, 250, slow]) {
      await reset(1300);
      openHazard.mockClear();
      const at = middle(pin('a'));
      await realFinger()([at]);
      await waitFor(() => expect(openHazard).toHaveBeenCalledOnce());
      if (apart > 0) {
        await wait(apart);
        // The neighbor is where the first tap was.
        await expect(document.elementFromPoint(at.x, at.y)?.closest('[data-pin]')).toBe(pin('b'));
      }
      await realFinger()([at]);
      await wait(100);
      await expect(openHazard).toHaveBeenCalledExactlyOnceWith('a');
    }
    // Once it has had the time to be seen there, it's theirs to press.
    await wait(1300);
    await realFinger()([middle(pin('b'))]);
    await waitFor(() => expect(openHazard).toHaveBeenLastCalledWith('b'));
    await expect(map.getZoom()).toBe(START.zoom);
  },
};

const YESTERDAY = Date.UTC(2026, 11, 29, 17);
const seen = (at: number) => ({
  type: 'open_water' as const,
  createdAt: at,
  firstReportedAt: at,
  lastConfirmedAt: at,
  confirmCount: 0,
});
/** Three of them within a dozen meters, and one that is a lake's length away. */
const CLOSE: HazardMarkModel[] = [
  { id: 'lead', hazardType: 'open_water', geometryKind: 'line', lng: -72, lat: 44 },
  {
    id: 'ridge',
    hazardType: 'pressure_ridge',
    geometryKind: 'line',
    lng: -71.99993,
    lat: 44.00004,
  },
  { id: 'spot', hazardType: 'thin_ice', geometryKind: 'point_radius', lng: -71.99986, lat: 44 },
  { id: 'b', hazardType: 'open_water', geometryKind: 'polygon', lng: -71.4, lat: 44 },
].map((h, i) => ({
  ...h,
  tone: 'danger',
  provisional: true,
  seen: seen(YESTERDAY - i * 3_600_000),
}));

/** The map's own two halves of it: one mark for several, and the list it opens. */
function CloseTogether() {
  const [open, setOpen] = useState<string | null>(null);
  const [choice, setChoice] = useState<{
    ids: readonly string[];
    at: { x: number; y: number };
  } | null>(null);
  // As the map has it: the number whose list is up as it's pressed puts that list away.
  const listUp = useRef(false);
  const isUp = useRef(false);
  isUp.current = choice !== null;
  useEffect(() => {
    const began = () => {
      listUp.current = isUp.current;
    };
    document.addEventListener('pointerdown', began, true);
    return () => document.removeEventListener('pointerdown', began, true);
  }, []);
  return (
    <RealMap
      over={(map) => (
        <>
          {map && (
            <MapMarksLayer
              map={map}
              labels={[]}
              putIns={[]}
              hazards={CLOSE}
              selectedHazardId={open}
              onOpenHazard={(id) => {
                openHazard(id);
                setOpen(id);
              }}
              onChooseHazard={(ids, at) => {
                chooseHazard(ids);
                setChoice(listUp.current ? null : { ids, at });
              }}
            />
          )}
          {choice && (
            <HazardChooser
              hazards={CLOSE.filter((h) => choice.ids.includes(h.id))}
              at={choice.at}
              openId={open}
              now={YESTERDAY + 86_400_000}
              onChoose={(id, press) => {
                pressOpened(press, () => null);
                setChoice(null);
                openHazard(id);
                setOpen(id);
              }}
              onClose={() => setChoice(null)}
            />
          )}
        </>
      )}
    />
  );
}

const M_PER_DEG = 111_320;
/** How far each drawn mark's middle is from the hazard it's for, in meters on the ground. */
function offBy(root: HTMLElement, map: MapLibreMap) {
  const frame = map.getContainer().getBoundingClientRect();
  return [...root.querySelectorAll<HTMLElement>('[data-slot="hazard"]:not([hidden])')].map((el) => {
    const h = must(CLOSE.find((one) => one.id === el.dataset.pin));
    const { x, y } = middle(el);
    const at = map.unproject([x - frame.left, y - frame.top]);
    return Math.hypot(
      (at.lng - h.lng) * M_PER_DEG * Math.cos((h.lat * Math.PI) / 180),
      (at.lat - h.lat) * M_PER_DEG,
    );
  });
}

/**
 * Hazards too close to stand apart are one mark that says how many, on the ice it's about, at every zoom;
 * a press asks which, and closer in each has its own.
 */
export const OneMarkForSeveral: Story = {
  render: () => <CloseTogether />,
  play: async ({ canvasElement, step }) => {
    await phoneScreen(390, 844);
    const { map, pin, reset } = await ready(canvasElement);
    const choices = () => document.querySelectorAll<HTMLElement>('[data-choice]');
    const shown = () => canvasElement.querySelectorAll('[data-slot="hazard"]:not([hidden])').length;
    chooseHazard.mockClear();

    await step('one mark, out here', async () => {
      await expect(shown()).toBe(2);
      await expect(pin('lead')).toHaveAccessibleName(/^3 hazards here: /);
      await expect(pin('spot')).not.toBeVisible();
    });
    await step('a double tap asks once, and leaves the question up', async () => {
      await reset(TAP_APART);
      const at = middle(pin('lead'));
      await realFinger()([at]);
      await realFinger()([at]);
      await waitFor(() => expect(choices()).toHaveLength(3));
      await wait(TAP_APART);
      await expect(choices()).toHaveLength(3);
      await expect(chooseHazard).toHaveBeenCalledOnce();
      await expect(openHazard).not.toHaveBeenCalled();
      await expect(map.getZoom()).toBe(START.zoom);
    });
    await step('each of the three can be opened, and is marked where it is', async () => {
      for (const id of ['spot', 'ridge', 'lead']) {
        if (choices().length === 0) {
          await wait(1300);
          const mark = must(
            canvasElement.querySelector('[data-slot="hazard"][aria-haspopup="dialog"]'),
          );
          await realFinger()([middle(mark)]);
          await waitFor(() => expect(choices()).toHaveLength(3));
          await wait(1300);
        }
        const row = must([...choices()].find((el) => el.dataset.choice === id));
        await realFinger()([middle(row)]);
        await waitFor(() => expect(openHazard).toHaveBeenLastCalledWith(id));
        await waitFor(() => expect(choices()).toHaveLength(0));
        // The one mark is the open hazard's now, over its own ice.
        await waitFor(() => expect(pin(id)).toHaveAttribute('aria-current', 'true'));
      }
    });
    await step('no mark is ever off its hazard, all the way in', async () => {
      const counts: number[] = [];
      for (let zoom = START.zoom; zoom <= 21; zoom += 0.5) {
        map.jumpTo({ center: START.center, zoom });
        // Sub-pixel layout is worth a little on the ground, and next to nothing closer in.
        const pixel = 78_271 / 2 ** zoom;
        await waitFor(() => {
          for (const off of offBy(canvasElement, map))
            expect(off).toBeLessThanOrEqual(HAZARD_NUDGE_MAX_M + pixel);
        });
        counts.push(canvasElement.querySelectorAll('[data-slot="hazard"]:not([hidden])').length);
      }
      await expect(counts[0]).toBe(2);
      await expect(counts.at(-1)).toBe(4);
    });
  },
};

/** One at a time: a lead, and others ten meters, a hundred meters and a kilometer from it. */
const APART: HazardMarkModel[] = (
  [
    ['lead', 'open_water', 0],
    ['ten', 'thin_ice', 10],
    ['hundred', 'pressure_ridge', 100],
    ['kilometer', 'gas_hole', 1000],
  ] as const
).map(([id, hazardType, meters]) => ({
  id,
  hazardType,
  geometryKind: 'point_radius',
  lng: -72 + meters / (111_320 * Math.cos((44 * Math.PI) / 180)),
  lat: 44,
  tone: 'danger',
  provisional: false,
  bodyId: 'lake',
}));

const FarAndNear = () => (
  <RealMap
    over={(map) =>
      map && (
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={[]}
          hazards={APART}
          onOpenHazard={openHazard}
          onChooseHazard={chooseHazard}
        />
      )
    }
  />
);

/**
 * A number says hazards are here only of ones that are. What's further off has a mark on its own ice, and
 * where the map is too far out for even that, the number says they're spread over this part of the lake.
 */
const hereMeansHere =
  (phone: boolean): NonNullable<Story['play']> =>
  async ({ canvasElement, step }) => {
    if (phone) await phoneScreen(390, 844);
    await waitFor(() => must(canvasElement.querySelector('[data-pin="lead"]')), {
      timeout: 10_000,
    });
    const map = must(live);
    chooseHazard.mockClear();
    const marks = () => [
      ...canvasElement.querySelectorAll<HTMLElement>('[data-slot="hazard"]:not([hidden])'),
    ];
    // A press just after another is the same one, twice.
    const press = async (el: Element) => {
      await wait(1300);
      await userEvent.click(el);
    };
    const names = () => marks().map((el) => el.getAttribute('aria-label') ?? '');
    const look = async (zoom: number, expected: readonly RegExp[]) => {
      map.jumpTo({ center: START.center, zoom });
      await waitFor(() => {
        expect(names()).toHaveLength(expected.length);
        for (const [i, words] of expected.entries()) expect(names()[i]).toMatch(words);
      });
      // Each can be pressed in its own middle: nothing lies over it.
      for (const el of marks()) {
        const { x, y } = middle(el);
        if (x > window.innerWidth) continue; // Off the side of a phone, a kilometer away.
        const top = document.elementFromPoint(x, y);
        await expect(el.contains(top) ? 'itself' : top?.outerHTML.slice(0, 200)).toBe('itself');
      }
    };
    await step('the whole lake: all four are within a few px, and not together', async () => {
      await look(9, [/^4 hazards in this part of the lake: .*Press to look closer/]);
      await press(must(marks()[0]));
      await expect(chooseHazard).toHaveBeenLastCalledWith(
        ['lead', 'ten', 'hundred', 'kilometer'],
        expect.anything(),
        true,
      );
      // What the number said goes with the press, and stays gone where the zoom stops.
      const plate = () => canvasElement.querySelector('[data-slot="map-hover-plate"]');
      await expect(plate()).toBeNull();
      const stopped = new Promise((resolve) => map.once('moveend', resolve));
      map.easeTo({ zoom: 9.6, duration: 120 });
      await stopped;
      await wait(50);
      await expect(plate()).toBeNull();
    });
    await step('closer: the one a kilometer off is on its own ice', async () => {
      await look(12, [/^3 hazards in this part of the lake/, /^Hazard: Gas/]);
    });
    await step('closer still: only the two within ten meters are here', async () => {
      await look(15, [
        /^2 hazards here: Open water \/ lead, Thin ice$/,
        /^Hazard: Pressure/,
        /^Haz/,
      ]);
      const [here] = marks();
      await press(must(here));
      await expect(chooseHazard).toHaveBeenLastCalledWith(
        ['lead', 'ten'],
        expect.anything(),
        false,
      );
      await wait(1300);
    });
  };
export const HereMeansHere: Story = { render: () => <FarAndNear />, play: hereMeansHere(false) };
export const HereMeansHereOnAPhone: Story = {
  render: () => <FarAndNear />,
  play: hereMeansHere(true),
};

/** What a number says goes with its list, however that's put away: a finger isn't on it any more. */
export const ANumbersBubbleOnAPhone: Story = {
  render: () => <CloseTogether />,
  play: async ({ canvasElement, step }) => {
    await phoneScreen(390, 844);
    const { map, pin, reset } = await ready(canvasElement);
    const choices = () => document.querySelectorAll<HTMLElement>('[data-choice]');
    const bubble = () => canvasElement.querySelector('[data-slot="map-hover-plate"]');
    const lake = map.getCanvas().getBoundingClientRect();
    const ways = {
      'the number again': () => middle(pin('lead')),
      'the lake': () => ({ x: lake.left + 40, y: lake.top + 40 }),
    };
    for (const [name, where] of Object.entries(ways))
      await step(name, async () => {
        await reset(TAP_APART);
        await wait(1300);
        await realFinger()([middle(pin('lead'))]);
        await waitFor(() => expect(choices()).toHaveLength(3));
        await wait(1300);
        await realFinger()([where()]);
        await waitFor(() => expect(choices()).toHaveLength(0));
        // The list fades, and only then gives back the focus.
        await wait(1000);
        await expect(bubble()).toBeNull();
      });
    await step('and is there for a key that comes to it', async () => {
      (document.activeElement as HTMLElement | null)?.blur();
      for (let i = 0; i < 12 && document.activeElement !== pin('lead'); i++)
        await realKeyboard().press('{Tab}');
      await waitFor(() => expect(bubble()).toHaveTextContent('3 hazards here'));
    });
  },
};

/** The same with a mouse. */
export const OneMarkForSeveralByMouse: Story = {
  render: () => <CloseTogether />,
  play: async ({ canvasElement }) => {
    const { pin } = await ready(canvasElement);
    await userEvent.click(pin('lead'));
    const list = await waitFor(() => must(document.querySelector('[data-slot="hazard-chooser"]')));
    await expect(list).toHaveTextContent('3 hazards here');
    await expect(list).toHaveTextContent('A spot');
    await wait(1300);
    await userEvent.click(must(document.querySelector('[data-choice="ridge"]')));
    await waitFor(() => expect(openHazard).toHaveBeenCalledExactlyOnceWith('ridge'));
    await expect(pin('ridge')).toBeVisible();
    await expect(pin('ridge')).toHaveAttribute('aria-current', 'true');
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

/** The forms' map: the drawing bar and the ring are the map's to drag, and a mark's two clicks its own. */
export const TheForms: Story = {
  render: () => <TheFormsOverARealMap />,
  play: async ({ canvasElement }) => {
    await waitFor(() => must(canvasElement.querySelector('[data-sector="S"]')), {
      timeout: 10_000,
    });
    const map = must(live);
    for (const spy of [pickSector, pressMap]) spy.mockClear();
    const camera = { center: map.getCenter(), zoom: map.getZoom() };
    const back = async () => {
      map.stop();
      await wait(250);
      map.jumpTo(camera);
    };
    const bar = must(canvasElement.querySelector('[data-slot="map-mode-bar"]'));
    const launch = must(canvasElement.querySelector('[data-pin="launch"]'));
    // The south arc, at its foot: the middle of its box is off the stroke.
    const arc = must(canvasElement.querySelector('[data-sector="S"]'));
    const onArc = foot(arc);
    await expect(document.elementFromPoint(onArc.x, onArc.y)).toBe(arc);

    for (const el of [bar, arc, launch]) {
      const { x, y } = el === arc ? onArc : middle(el);
      el.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          deltaY: -200,
          clientX: x,
          clientY: y,
        }),
      );
      await waitFor(() => expect(map.getZoom()).toBeGreaterThan(camera.zoom + 0.1));
      await back();
      await mouseDrag(el, 60);
      await waitFor(() => expect(map.getCenter().lng).toBeLessThan(camera.center.lng - 0.05));
      await back();
    }
    // Dragged from, neither the ring nor the mark was an answer.
    await expect(pickSector).not.toHaveBeenCalled();
    await expect(pressMap).not.toHaveBeenCalled();

    const twice = (el: Element, { x, y }: { x: number; y: number }) => {
      const send = (type: string, detail: number) =>
        el.dispatchEvent(
          new MouseEvent(type, { bubbles: true, cancelable: true, detail, clientX: x, clientY: y }),
        );
      for (const n of [1, 2]) for (const type of ['mousedown', 'mouseup', 'click']) send(type, n);
      send('dblclick', 2);
    };
    twice(arc, onArc);
    await expect(pickSector).toHaveBeenCalled();
    await expect(pressMap).not.toHaveBeenCalled();
    twice(launch, middle(launch));
    // A press on a mark is still a place on the lake.
    await expect(pressMap).toHaveBeenCalled();
    await wait(400);
    await expect(map.getZoom()).toBe(camera.zoom);
    twice(map.getCanvas(), middle(map.getCanvas()));
    await waitFor(() => expect(map.getZoom()).toBeGreaterThan(camera.zoom + 0.5));
  },
};

/** A finger drags the forms' map from what lies over it, and two quick taps on their marks or ring don't zoom. */
export const TapsInTheForms: Story = {
  render: () => <TheFormsOverARealMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await waitFor(() => must(canvasElement.querySelector('[data-sector="S"]')), {
      timeout: 10_000,
    });
    await wait(TAP_APART);
    const map = must(live);
    const zoom = map.getZoom();
    // Once the map has taken the phone's size, and the ring with it: on a busy machine that's not yet.
    const arc = await waitFor(() => {
      const south = must(canvasElement.querySelector('[data-sector="S"]'));
      const at = foot(south);
      expect(document.elementFromPoint(at.x, at.y)).toBe(south);
      return at;
    });
    const launch = middle(must(canvasElement.querySelector('[data-pin="launch"]')));
    // A finger's drag that begins on the drawing bar, the ring or a mark moves the map, and answers nothing.
    for (const spy of [pickSector, pressMap]) spy.mockClear();
    const center = map.getCenter();
    const bar = middle(must(canvasElement.querySelector('[data-slot="map-mode-bar"]')));
    for (const { x, y } of [bar, arc, launch]) {
      await realFinger()(fingerPath({ x, y }, { x: x + 80, y: y + 10 }));
      await waitFor(() => expect(map.getCenter().lng).toBeLessThan(center.lng - 0.05));
      map.stop();
      await wait(TAP_APART);
      map.jumpTo({ center, zoom });
    }
    await expect(pickSector).not.toHaveBeenCalled();
    await expect(pressMap).not.toHaveBeenCalled();
    await wait(TAP_APART);
    // The last is a finger's near miss of the mark.
    for (const at of [launch, arc, { x: launch.x + 22, y: launch.y }]) {
      for (let n = 0; n < 2; n++) await realFinger()([at]);
      await wait(TAP_APART);
    }
    await expect(map.getZoom()).toBe(zoom);
  },
};

/** On a phone the ring's letters, the scale and a mode's bar are each clear of the buttons. */
export const TheRingBesideTheButtons: Story = {
  render: () => <TheFormsOverARealMap />,
  play: async ({ canvasElement }) => {
    for (const [width, height] of [
      [390, 520],
      [360, 520],
      [320, 568],
    ] as const) {
      await phoneScreen(width, height);
      await waitFor(
        () => {
          const box = (el: Element) => el.getBoundingClientRect();
          const apart = (a: DOMRect, b: DOMRect) =>
            a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
          const letters = [
            ...canvasElement.querySelectorAll('[data-slot="instrument-ring"] text'),
          ].map(box);
          const scale = box(must(canvasElement.querySelector('[data-slot="map-scale"]')));
          const bar = box(must(canvasElement.querySelector('[data-slot="map-mode-bar"]')));
          const buttons = [
            ...must(canvasElement.querySelector('[data-slot="instrument-dock"]')).querySelectorAll(
              'button',
            ),
          ].map(box);
          expect(letters).toHaveLength(8);
          expect(buttons).toHaveLength(4);
          expect(must(live).getContainer().clientWidth).toBe(width);
          for (const button of buttons) {
            expect(button.right).toBeLessThanOrEqual(width);
            for (const one of [...letters, scale, bar]) expect(apart(one, button)).toBe(true);
          }
          const key = box(must(canvasElement.querySelector('[data-slot="map-key"]')));
          for (const one of letters) {
            expect(apart(one, scale)).toBe(true);
            expect(apart(one, key)).toBe(true);
          }
          expect(scale.left).toBeGreaterThanOrEqual(0);
          expect(scale.bottom).toBeLessThanOrEqual(height);
        },
        { timeout: 10_000 },
      );
    }
  },
};

/** Moved down over the map's key, the ring is under it: not read there, and no press on the key picks a part. */
export const TheRingUnderTheKey: Story = {
  render: () => <TheFormsOverARealMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 520);
    const key = await waitFor(() => must(canvasElement.querySelector('[data-slot="map-key"]')));
    await waitFor(() => expect(must(live).getContainer().clientHeight).toBe(520), {
      timeout: 10_000,
    });
    await wait(TAP_APART);
    const map = must(live);
    const south = () => must(canvasElement.querySelector('[data-sector="S"]'));
    const top = key.getBoundingClientRect().top;
    const { x, y } = foot(south());
    map.panBy([0, y - (top + 4)], { animate: false });
    await waitFor(() => expect(foot(south()).y).toBeCloseTo(top + 4, 0));
    await expect(key.contains(document.elementFromPoint(x, top + 5))).toBe(true);
    await expect(document.elementFromPoint(x, top - 2)).toBe(south());
  },
};

/** A step taken over a phone's sheet leaves what's framed above it where it is, two quick ones too. */
export const AStepOverASheet: Story = {
  render: () => <RealMap over={() => null} />,
  play: async () => {
    await phoneScreen(390, 844);
    await waitFor(() => expect(must(live).getContainer().clientHeight).toBe(844), {
      timeout: 10_000,
    });
    await wait(TAP_APART);
    const map = must(live);
    const about = must(middleOver(400));
    // The middle of what a lake is fitted to over that sheet, before and after.
    const { top, right, bottom, left } = fitPaddingFor(400);
    const [x, y] = [(left + 390 - right) / 2, (top + 844 - bottom) / 2];
    const held = map.unproject([x, y]);
    const from = map.getZoom();
    const is = () => map.project(held);
    for (const by of [-1, -1, 1, 1] as const) {
      stepZoom(map, by, about);
      await wait(60);
      await expect(Math.hypot(is().x - x, is().y - y)).toBeLessThan(1);
    }
    await waitFor(() => expect(map.isMoving()).toBe(false), { timeout: 5_000 });
    await expect(map.getZoom()).toBeCloseTo(from, 6);
    await expect(Math.hypot(is().x - x, is().y - y)).toBeLessThan(1);
  },
};

/** The whole ring stays in sight when the screen changes size under it, until the map is moved by hand. */
export const TheRingOnAScreenThatChanges: Story = {
  render: () => <TheFormsOverARealMap />,
  play: async ({ canvasElement }) => {
    const ringIsWithin = (width: number, height: number) => {
      const arcs = [...canvasElement.querySelectorAll('[data-sector]')];
      expect(arcs.length).toBeGreaterThan(0);
      const boxes = arcs.map((arc) => arc.getBoundingClientRect());
      expect(Math.min(...boxes.flatMap((b) => [b.left, b.top]))).toBeGreaterThanOrEqual(0);
      expect(Math.max(...boxes.map((b) => b.right))).toBeLessThanOrEqual(width);
      expect(Math.max(...boxes.map((b) => b.bottom))).toBeLessThanOrEqual(height);
    };
    for (const [width, height] of [
      [1000, 900],
      [390, 844],
      [844, 390],
      [320, 568],
    ] as const) {
      await phoneScreen(width, height);
      await waitFor(() => ringIsWithin(width, height), { timeout: 10_000 });
    }
    // Moved by hand, it's where they put it.
    const map = must(live);
    map.jumpTo({ zoom: map.getZoom() + 1 });
    const zoom = map.getZoom();
    await phoneScreen(390, 844);
    await waitFor(() => expect(map.getContainer().clientWidth).toBe(390));
    await wait(100);
    await expect(map.getZoom()).toBe(zoom);
  },
};

const LAKE_BOX: LngLatBox = [
  [LAKE.bbox.minLng, LAKE.bbox.minLat],
  [LAKE.bbox.maxLng, LAKE.bbox.maxLat],
];
const doneAsking = fn();

/** The report sheet's map: held to its lake, its name or its question over it. */
function TheReportsMap({ map, asking }: { map: MapLibreMap | null; asking: boolean }) {
  const liveMap = useMemo(() => () => map, [map]);
  const { setFloor, alsoReach } = useLakeLimits(liveMap, LAKE_BOX, LAKE_BOX, HEAD_ROOM_PX);
  const floor = useRef(setFloor);
  floor.current = setFloor;
  useLayoutEffect(() => {
    if (map === null) return;
    map.addSource('lake', {
      type: 'geojson',
      data: { type: 'Polygon', coordinates: LAKE.rings as [number, number][][] },
    });
    map.addLayer({ id: 'lake', type: 'fill', source: 'lake', paint: { 'fill-color': '#7ba7c9' } });
    map.fitBounds(LAKE_BOX, { padding: fitRoom(map, HEAD_ROOM_PX), animate: false });
    floor.current(map);
  }, [map]);
  return (
    <>
      <InstrumentOverlay
        map={map}
        mode={
          asking
            ? {
                kind: 'where',
                label: 'Snow',
                question: 'Where was the snow?',
                where: undefined,
                onChange: pickSector,
              }
            : null
        }
        silhouette={LAKE}
        marks={FORM_MARKS}
        headRoom={questionRoomPx}
      />
      <InstrumentHead
        name="Long Pond"
        credit={null}
        place={<span className="text-assist text-fg2">Northeast Piscataquis, ME</span>}
        question={
          asking
            ? {
                t: 'Where was the snow?',
                s: 'Click the spot on the lake, or pick a whole part of it on the ring or beside the map',
              }
            : null
        }
        onDone={doneAsking}
      />
      <MapKey kinds={['putIn', 'lot']} className="touch-pan-x" />
      <InstrumentDock
        map={map}
        polygon={null}
        onGoTo={alsoReach}
        onWholeLake={() => {
          if (map === null) return;
          if (asking) frameRing(map, LAKE, questionRoomPx);
          else map.fitBounds(LAKE_BOX, { padding: fitRoom(map, HEAD_ROOM_PX) });
        }}
      />
    </>
  );
}

/** How much of the pane the lake takes, and how much of what could be seen of it is, each way. */
const lakeInPane = (map: MapLibreMap) => {
  const [[w, s], [e, n]] = LAKE_BOX;
  const [nw, se] = [map.project([w, n]), map.project([e, s])];
  const { clientWidth, clientHeight } = map.getContainer();
  const seen = (from: number, to: number, size: number) =>
    (Math.min(to, size) - Math.max(from, 0)) / Math.min(to - from, size);
  return {
    wide: (se.x - nw.x) / clientWidth,
    tall: (se.y - nw.y) / clientHeight,
    across: seen(nw.x, se.x, clientWidth),
    down: seen(nw.y, se.y, clientHeight),
  };
};

/** On a phone's hazard form the map is short: every button is on it, and none is over the credits. */
export const TheCreditsBesideTheButtons: Story = {
  render: () => (
    <div className="h-svh">
      <HazardSheetChrome
        name="Lake Winnipesaukee"
        place="Laconia, Gilford and Meredith, NH"
        onClose={fn()}
        map={
          <RealMap
            credited
            className="absolute inset-0"
            over={(map) => (
              <>
                <MapKey kinds={['putIn', 'lot', 'hazard']} className="touch-pan-x" />
                <InstrumentDock map={map} polygon={null} onWholeLake={fn()} />
              </>
            )}
          />
        }
      >
        <p>What is it?</p>
      </HazardSheetChrome>
    </div>
  ),
  play: async ({ canvasElement }) => {
    // Phones with a browser's bars taken off, and one without.
    for (const [width, height] of [
      [390, 664],
      [375, 553],
      [390, 844],
    ] as const) {
      await phoneScreen(width, height);
      await waitFor(
        () => {
          expect(must(live).getContainer().clientWidth).toBe(width);
          const one = (selector: string) => must(canvasElement.querySelector(selector));
          const box = (selector: string) => one(selector).getBoundingClientRect();
          const buttons = one('[data-slot="instrument-dock"]').querySelectorAll('button');
          expect(buttons).toHaveLength(4);
          for (const button of [...buttons, one('.maplibregl-ctrl-attrib-button')]) {
            const { x, y } = middle(button);
            expect(button.contains(document.elementFromPoint(x, y))).toBe(true);
            expect(button.getBoundingClientRect().bottom).toBeLessThanOrEqual(
              box('[data-slot="map-key"]').top,
            );
          }
          const name = box('[data-slot="instrument-head"]');
          expect(name.right).toBeLessThan(box('[data-slot="instrument-dock"]').left);
        },
        { timeout: 10_000 },
      );
    }
  },
};

/** The report's map as it opens, on a desk's pane: its lake whole and still. */
async function theReportsMapOpens(canvasElement: HTMLElement) {
  await phoneScreen(1050, 700);
  await waitFor(() => expect(must(live).getContainer().clientWidth).toBe(1050), {
    timeout: 10_000,
  });
  const map = must(live);
  // The map takes a new size a moment after its pane does, and stops wherever it was going as it does.
  await waitFor(() => {
    const { clientWidth, clientHeight } = map.getContainer();
    expect([map.getCanvas().clientWidth, map.getCanvas().clientHeight]).toEqual([
      clientWidth,
      clientHeight,
    ]);
  });
  await within(canvasElement).findByRole('button', { name: 'Show the whole lake' });
  const button = (name: string) => within(canvasElement).getByRole('button', { name });
  const settled = () => waitFor(() => expect(map.isMoving()).toBe(false), { timeout: 5_000 });
  button('Show the whole lake').click();
  await settled();
  return { map, canvas: map.getCanvas(), button, settled, framed: map.getZoom() };
}

/** Wheeled out as far as it goes, from off the lake's side, the lake is still a third of the pane. */
export const TheReportsLakeStaysInReach: Story = {
  render: () => <RealMap over={(map) => <TheReportsMap map={map} asking={false} />} />,
  play: async ({ canvasElement }) => {
    const { map, canvas, button, settled } = await theReportsMapOpens(canvasElement);

    // Its name is over the map, clear of the lake as it opens, and the map's own to drag.
    const head = must(canvasElement.querySelector('[data-slot="instrument-head"]'));
    const { x, y } = middle(must(head.querySelector('h2')));
    await expect(document.elementFromPoint(x, y)).toBe(canvas);
    await expect(head.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      map.project([LAKE.bbox.minLng, LAKE.bbox.maxLat]).y,
    );

    for (let i = 0; i < 25; i++) {
      const at = { deltaY: 400, clientX: 40, clientY: 400 };
      canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ...at }));
      await wait(16);
    }
    await wait(300);
    await settled();
    const out = lakeInPane(map);
    await expect(Math.max(out.wide, out.tall)).toBeCloseTo(1 / 3, 2);
    await expect(Math.min(out.across, out.down)).toBeGreaterThan(0.7);
    await expect(button('Zoom out')).toHaveAttribute('data-disabled');
  },
};

/** Dragged one way until it stops, the lake is still on the report's map, and a button brings it all back. */
export const TheReportsLakeStaysUnderADrag: Story = {
  render: () => <RealMap over={(map) => <TheReportsMap map={map} asking={false} />} />,
  play: async ({ canvasElement }) => {
    const { map, canvas, button, settled, framed } = await theReportsMapOpens(canvasElement);

    // At both ends of the zoom, and past the lake's own size.
    for (const zoom of [map.getMinZoom(), framed, framed + 2]) {
      map.jumpTo({ center: [LAKE.origin.lng, LAKE.origin.lat], zoom });
      // Until one more drag moves nothing: that's as far as it goes.
      for (let i = 0, from = Number.NaN; i < 12 && map.getCenter().lng !== from; i++) {
        from = map.getCenter().lng;
        await mouseDrag(canvas, 500);
      }
      await settled();
      const { wide, across, down } = lakeInPane(map);
      // A quarter of the pane still has the lake in it, and no more: it was dragged as far as it goes.
      await expect(across * Math.min(wide, 1)).toBeCloseTo(1 / 4, 2);
      await expect(down).toBeGreaterThan(0.5);
    }

    button('Show the whole lake').click();
    await settled();
    await expect(map.getZoom()).toBeCloseTo(framed, 3);
    const back = lakeInPane(map);
    await expect(Math.min(back.across, back.down)).toBeCloseTo(1, 3);
  },
};

/**
 * The question's bar with the ring under it: in a pane so low and wide that the ring is past the usual limit,
 * and in ones as narrow as a tablet held up gives it.
 */
export const TheReportsQuestion: Story = {
  render: () => <RealMap over={(map) => <TheReportsMap map={map} asking />} />,
  play: async ({ canvasElement }) => {
    const box = (slot: string) =>
      must(canvasElement.querySelector(`[data-slot="${slot}"]`)).getBoundingClientRect();
    for (const [width, height] of [
      [1050, 700],
      [1400, 300],
      [700, 560],
      [492, 400],
      [403, 640],
      [351, 640],
    ] as const) {
      await phoneScreen(width, height);
      const ringIsClear = () => {
        // The canvas, which is MapLibre's to size: its container is that wide before the map knows.
        const { clientWidth, clientHeight } = must(live).getCanvas();
        expect([clientWidth, clientHeight]).toEqual([width, height]);
        const bar = box('instrument-mode');
        expect(bar.right).toBeLessThan(box('instrument-dock').left);
        // All of it reads, and its *Done* is in it.
        const done = within(canvasElement).getByRole('button', { name: 'Done' });
        expect(done.getBoundingClientRect().right).toBeLessThanOrEqual(bar.right);
        expect(bar.height).toBeLessThanOrEqual(90);
        expect(box('map-scale').bottom).toBeLessThanOrEqual(box('map-key').top);
        const letters = [...canvasElement.querySelectorAll('[data-slot="instrument-ring"] text')];
        expect(letters).toHaveLength(8);
        for (const { top, bottom } of letters.map((l) => l.getBoundingClientRect())) {
          expect(top).toBeGreaterThanOrEqual(bar.bottom);
          expect(bottom).toBeLessThanOrEqual(height);
        }
      };
      await waitFor(ringIsClear, { timeout: 10_000 });
      // Moved off it, the button brings back the ring too, not just the lake.
      const map = must(live);
      map.jumpTo({ center: [-71.2, 43.5], zoom: map.getZoom() + 1.5 });
      within(canvasElement).getByRole('button', { name: 'Show the whole lake' }).click();
      await waitFor(ringIsClear);
    }
    within(canvasElement).getByRole('button', { name: 'Done' }).click();
    await expect(doneAsking).toHaveBeenCalled();
  },
};

/** Two quick presses of a zoom button are two whole steps, and one after a wheel starts from there. */
export const ZoomSteps: Story = {
  render: () => <TheFormsOverARealMap />,
  play: async ({ canvasElement }) => {
    await waitFor(() => must(canvasElement.querySelector('[data-sector="S"]')), {
      timeout: 10_000,
    });
    const map = must(live);
    const from = map.getZoom();
    const [plus, minus] = ['Zoom in', 'Zoom out'].map((name) =>
      within(canvasElement).getByRole('button', { name }),
    );
    must(plus).click();
    await wait(80);
    must(plus).click();
    await waitFor(() => expect(map.isMoving()).toBe(false));
    await expect(map.getZoom()).toBeCloseTo(from + 2, 5);
    must(minus).click();
    must(minus).click();
    await waitFor(() => expect(map.isMoving()).toBe(false));
    await expect(map.getZoom()).toBeCloseTo(from, 5);

    must(plus).click();
    await wait(80);
    map.jumpTo({ zoom: from + 3 });
    must(minus).click();
    await waitFor(() => expect(map.isMoving()).toBe(false));
    await expect(map.getZoom()).toBeCloseTo(from + 2, 5);
  },
};

/**
 * As quick or as slow as two presses come. The press itself, and not only the click it ends in, reaches
 * the map: a story that sent clicks alone passed while every real pair came out at about a step and a
 * quarter.
 */
const QUICK = [30, 90, 180];
const SLOWER = [130, 240, 400];

async function twoStepsAtEveryPace(
  canvasElement: HTMLElement,
  by: 'mouse' | 'finger',
  paces: readonly number[],
) {
  await waitFor(() => must(canvasElement.querySelector('[data-sector="S"]')), { timeout: 10_000 });
  const map = must(live);
  const at = (name: string) => middle(within(canvasElement).getByRole('button', { name }));
  // The buttons move once the pane has a phone's size.
  await wait(TAP_APART);
  const from = map.getZoom();
  const seen: Record<string, number> = {};
  for (const apart of paces) {
    for (const [name, steps] of [
      ['Zoom in', 2],
      ['Zoom out', 0],
    ] as const) {
      await realPair()(at(name), { by, apart });
      await waitFor(() => expect(map.isMoving()).toBe(false));
      // A step not yet taken up would start on the next frame.
      await wait(60);
      await waitFor(() => expect(map.isMoving()).toBe(false));
      seen[`${name}, ${apart} ms apart`] = Math.round((map.getZoom() - from - steps) * 100) / 100;
      map.jumpTo({ zoom: from + steps });
    }
    await wait(TAP_APART);
  }
  // By name, so a failure says at which pace.
  await expect(Object.entries(seen).filter(([, off]) => off !== 0)).toEqual([]);
}

/** Two clicks of a zoom button are two whole steps, however quick. */
export const TwoQuickClicksOfZoom: Story = {
  render: () => <TheFormsOverARealMap />,
  play: ({ canvasElement }) => twoStepsAtEveryPace(canvasElement, 'mouse', QUICK),
};

export const TwoClicksOfZoom: Story = {
  render: () => <TheFormsOverARealMap />,
  play: ({ canvasElement }) => twoStepsAtEveryPace(canvasElement, 'mouse', SLOWER),
};

/** And two taps. */
export const TwoQuickTapsOfZoom: Story = {
  render: () => <TheFormsOverARealMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await twoStepsAtEveryPace(canvasElement, 'finger', QUICK);
  },
};

export const TwoTapsOfZoom: Story = {
  render: () => <TheFormsOverARealMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await twoStepsAtEveryPace(canvasElement, 'finger', SLOWER);
  },
};

/** Two quick presses on the key along the foot are the key's: neither zooms the map, nor starts a drag that does. */
const twiceOnTheKey =
  (by: 'mouse' | 'finger'): Story['play'] =>
  async ({ canvasElement }) => {
    if (by === 'finger') await phoneScreen(390, 844);
    const { map, slot, reset } = await ready(canvasElement);
    await wait(TAP_APART);
    const key = slot('map-key').getBoundingClientRect();
    // Its first entry's words, its middle and its bare end, whatever is there.
    for (const x of [key.left + 16, key.left + key.width / 2, key.right - 8]) {
      await realPair()({ x, y: key.top + key.height / 2 }, { by, apart: 90 });
      await wait(TAP_APART);
      await expect(map.getZoom()).toBe(START.zoom);
    }
    await expect(pressMap).not.toHaveBeenCalled();
    // And open water, just above it, still takes two for a zoom.
    await reset(TAP_APART);
    await realPair()({ x: key.left + key.width / 2, y: key.top - 60 }, { by, apart: 90 });
    await waitFor(() => expect(map.getZoom()).toBeGreaterThan(START.zoom + 0.5));
  };

export const TwoQuickClicksOnTheKey: Story = {
  render: () => <OverARealMap />,
  play: twiceOnTheKey('mouse'),
};
export const TwoQuickTapsOnTheKey: Story = {
  render: () => <OverARealMap />,
  play: twiceOnTheKey('finger'),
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

/**
 * Each of `id`'s corners of the map in turn is brought under it: wherever the key is, a hazard there is on top,
 * whole, and opens when pressed (D3).
 */
const overTheKey =
  (phone: boolean): Story['play'] =>
  async ({ canvasElement }) => {
    if (phone) await phoneScreen(390, 844);
    const { map, pin, slot } = await ready(canvasElement);
    // The page hears of a phone's screen a moment after it's one.
    await waitFor(() => expect(slot('map-key').contains(slot('depth-legend'))).toBe(phone));
    const depth = slot('depth-legend');
    const box = depth.getBoundingClientRect();
    for (const [x, y] of [
      [box.left + 12, box.top + 12],
      [box.left + box.width / 2, box.top + box.height / 2],
      [box.right - 12, box.bottom - 12],
    ] as const) {
      openHazard.mockClear();
      const at = middle(pin('a'));
      // On a phone, as near to it as a hazard on the map can be: just above the row that it's in.
      const to = phone ? slot('map-key').getBoundingClientRect().top - 12 : y;
      map.panBy([at.x - x, at.y - to], { animate: false });
      // The mark takes its new place, and the press the page finds there, within a frame or two.
      await waitFor(() => {
        for (const [dx, dy] of [
          [0, 0],
          [-9, -9],
          [9, 9],
        ] as const) {
          expect(pin('a')).toContainElement(
            document.elementFromPoint(x + dx, to + dy) as HTMLElement,
          );
        }
      });
      // And the key is still there to read.
      await expect(depth).toBeVisible();
      await expect(getComputedStyle(depth).opacity).toBe('1');
      if (phone) await realFinger()([{ x, y: to }]);
      else must(document.elementFromPoint(x, to)?.closest<HTMLElement>('button')).click();
      await waitFor(() => expect(openHazard).toHaveBeenCalledExactlyOnceWith('a'));
      await wait(phone ? 1300 : 0);
    }
    // What isn't a control holds nothing back from the map.
    await expect(getComputedStyle(slot('map-dock')).pointerEvents).toBe('none');
  };

/** The depth key never hides a hazard, nor takes its press. */
export const AHazardOnTheDepthKey: Story = {
  render: () => <OverARealMap />,
  play: overTheKey(false),
};
/** On a phone it's in the row along the foot, and lies over none of the map. */
export const AHazardByTheDepthKeyOnAPhone: Story = {
  render: () => <OverARealMap />,
  play: overTheKey(true),
};

/** Half under the row along a phone's foot, a hazard opens by the half that shows, and the row keeps its own. */
export const AHazardHalfUnderTheRowOnAPhone: Story = {
  render: () => <OverARealMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, pin, slot } = await ready(canvasElement);
    await waitFor(() => expect(slot('map-key').contains(slot('depth-legend'))).toBe(true));
    const key = slot('map-key').getBoundingClientRect();
    const at = middle(pin('a'));
    const x = key.left + key.width / 2;
    map.panBy([at.x - x, at.y - key.top], { animate: false });
    await waitFor(() => expect(middle(pin('a')).y).toBeCloseTo(key.top, 0));
    await wait(TAP_APART);
    await realFinger()([{ x, y: key.top + 6 }]);
    await wait(TAP_APART);
    await expect(openHazard).not.toHaveBeenCalled();
    for (const up of [3, 7]) {
      openHazard.mockClear();
      await realFinger()([{ x, y: key.top - up }]);
      await waitFor(() => expect(openHazard).toHaveBeenCalledExactlyOnceWith('a'));
      await wait(1300);
    }
  },
};

/** A lake framed over a phone's sheet has room round it for a mark on its very shore: clear of the row, the buttons. */
export const RoomForAMarkOnTheShoreOnAPhone: Story = {
  render: () => <OverARealMap />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { slot } = await ready(canvasElement);
    await waitFor(() => expect(slot('map-key').contains(slot('depth-legend'))).toBe(true));
    const root = document.documentElement;
    try {
      for (const size of ['16px', '20px', '24px']) {
        root.style.fontSize = size;
        const { right, bottom } = fitPaddingFor(1);
        await expect(bottom - 1 - MARK_FACE, `row, ${size}`).toBeGreaterThan(
          slot('map-key').offsetHeight,
        );
        await expect(right - MARK_FACE, `buttons, ${size}`).toBeGreaterThanOrEqual(
          innerWidth - slot('map-dock').getBoundingClientRect().left,
        );
      }
    } finally {
      root.style.removeProperty('font-size');
    }
  },
};

/** Every mark's middle is where the map draws its coordinates, to the pixel. */
const expectOnTheirSpots = async (
  map: MapLibreMap,
  marks: readonly { id: string; lng: number; lat: number }[],
  pin: (id: string) => HTMLElement,
) => {
  const { left, top } = map.getContainer().getBoundingClientRect();
  // The ground itself hasn't slid out from under its box either.
  await expect(map.getCanvas().getBoundingClientRect().left).toBe(left);
  await expect(map.getCanvas().getBoundingClientRect().top).toBe(top);
  for (const { id, lng, lat } of marks) {
    const at = map.project([lng, lat]);
    const { x, y } = middle(pin(id));
    await expect(Math.abs(x - left - at.x), `${id} across`).toBeLessThanOrEqual(1);
    await expect(Math.abs(y - top - at.y), `${id} down`).toBeLessThanOrEqual(1);
  }
};

/** The dock's buttons, the depth key and the key along the foot, as the page tells the marks' layer of them. */
const overTheMap = () =>
  [
    ...document.querySelectorAll(
      '[data-slot="map-dock"] button, [data-slot="map-foot-controls"] > *, [data-slot="map-key"]',
    ),
  ].map((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect();
    return { left, top, right, bottom };
  });

/**
 * Tab to a hazard the map doesn't show, and the map goes there: every mark is still on its own spot, and the
 * one in focus is on the map with nothing over it, at the zoom it was.
 */
const tabToOneOffTheMap: Story['play'] = async ({ canvasElement }) => {
  const { map, pin } = await ready(canvasElement);
  const marks = [...HAZARDS, ...OFF_THE_MAP];
  pin('b').focus();
  for (const { id } of OFF_THE_MAP) {
    await realKeyboard().press('{Tab}');
    await expect(pin(id)).toHaveFocus();
    // On the way as much as once it's there.
    await expectOnTheirSpots(map, marks, pin);
    await waitFor(() => expect(map.isMoving()).toBe(false), { timeout: 5_000 });
    await expectOnTheirSpots(map, marks, pin);
    const { x, y } = middle(pin(id));
    await expect(pin(id)).toContainElement(document.elementFromPoint(x, y) as HTMLElement);
    await expect(map.getZoom()).toBe(START.zoom);
  }
};
export const TabToOneOffTheMap: Story = {
  render: () => <OverARealMap hazards={[...HAZARDS, ...OFF_THE_MAP]} covers={overTheMap} />,
  play: tabToOneOffTheMap,
};

/** And for anyone who asks for less motion, it's there at once. */
export const TabToOneOffTheMapWithoutMotion: Story = {
  render: () => <OverARealMap hazards={[...HAZARDS, ...OFF_THE_MAP]} covers={overTheMap} still />,
  play: async ({ canvasElement }) => {
    const { map, pin } = await ready(canvasElement);
    pin('b').focus();
    await realKeyboard().press('{Tab}');
    await expect(pin('east')).toHaveFocus();
    await expect(map.isMoving()).toBe(false);
    await expectOnTheirSpots(map, [...HAZARDS, ...OFF_THE_MAP], pin);
    await expect(map.project([-50, 44.4]).x).toBeLessThan(window.innerWidth);
  },
};

/** Whatever else brings a mark into view, a page's own script or a find in the page, slides no mark off its spot. */
export const BroughtIntoView: Story = {
  render: () => <OverARealMap hazards={[...HAZARDS, ...OFF_THE_MAP]} />,
  play: async ({ canvasElement }) => {
    const { map, pin } = await ready(canvasElement);
    const marks = [...HAZARDS, ...OFF_THE_MAP];
    for (const { id } of OFF_THE_MAP) {
      pin(id).scrollIntoView({ block: 'center', inline: 'center' });
      await wait(50);
      await expectOnTheirSpots(map, marks, pin);
    }
    pin('south').focus();
    await expectOnTheirSpots(map, marks, pin);
  },
};

/** The report's and the hazard form's map the same. */
export const BroughtIntoViewInTheForms: Story = {
  render: () => <TheFormsOverARealMap />,
  play: async ({ canvasElement }) => {
    await waitFor(() => must(canvasElement.querySelector('[data-slot="instrument-marks"] > *')), {
      timeout: 10_000,
    });
    const map = must(live);
    map.jumpTo({ center: [-95, 44] });
    await wait(50);
    const mark = must(canvasElement.querySelector('[data-slot="instrument-marks"] > *'));
    const was = middle(mark);
    mark.scrollIntoView({ block: 'center', inline: 'center' });
    await wait(50);
    await expect(middle(mark)).toEqual(was);
    await expect(map.getCanvas().getBoundingClientRect().left).toBe(0);
  },
};
