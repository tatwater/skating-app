import 'maplibre-gl/dist/maplibre-gl.css';
import { type CrossableHazard, type LatLng, onCrossable } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { Polygon } from 'geojson';
import { Map as MapLibreMap } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { expect, waitFor, within } from 'storybook/test';

import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { MapModeBar, MapPane } from '@/components/kit/map-controls';
import { MAP_CONTAINER_CLASS } from '@/lib/mapCanvas';
import type { HazardDraft } from '@/stores/hazardDraftStore';

import {
  fingerPath,
  must,
  phoneScreen,
  pinch,
  realFinger,
  realKeyboard,
  settled,
} from '../../kit/storyKit';
import { leaveControls, MapOverlay, onOpenMap } from '../map/MapOverlay';
import { MASCOMA_RINGS } from '../map/mapStoryData';
import { InsetCard, PanelColumn } from '../panels/InsetCard';
import { StoryRouter } from '../panels/storyRouter';
import { InstrumentDock } from '../sheet/InstrumentDock';
import { InstrumentOverlay } from '../sheet/InstrumentOverlay';
import { mapProjection } from '../sheet/instrumentProjection';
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
import { draftOverlay } from './useHazardMap';
import { useOnRidge } from './usePlacing';

/**
 * A hazard being drawn and changed, over a real MapLibre on plain ground: only the real thing says
 * whether a drag that begins on a corner moves the corner or the map, and whether a tap beside one is
 * a new one.
 */
const meta = {
  title: 'Skater/Map/Drawing a hazard',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const LAKE: Polygon = {
  type: 'Polygon',
  coordinates: [(MASCOMA_RINGS[0] ?? []) as unknown as number[][]],
};
const VIEW = { center: [-72.1488, 43.6285] as [number, number], zoom: 14 };
const fresh = startDraft('mascoma', false);
const along = (type: 'pressure_ridge' | 'thin_ice', points: LatLng[], kind?: 'area') =>
  points.reduce(
    (d, p) => applyMapClick(d, p, LAKE),
    kind ? chooseDrawKind(chooseType(fresh, type), kind) : chooseType(fresh, type),
  );
const RIDGE = [
  { lat: 43.6286, lng: -72.15316 },
  { lat: 43.6292, lng: -72.1497 },
  { lat: 43.62985, lng: -72.14641 },
];
const BLOCK = [
  { lat: 43.63, lng: -72.152 },
  { lat: 43.63, lng: -72.147 },
  { lat: 43.627, lng: -72.147 },
];

let live: MapLibreMap | null = null;
let draft: HazardDraft = fresh;

const NONE: readonly CrossableHazard[] = [];

function Drawing({
  initial,
  inForm = false,
  up = NONE,
}: {
  initial: HazardDraft;
  /** The ridges already on the map, for a crossing to go on. */
  up?: readonly CrossableHazard[];
  /** With all the form lays over its map, and the map's own double click and double tap on. */
  inForm?: boolean;
}) {
  const container = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [now, setNow] = useState(initial);
  const drawing = useDrawing({
    draft: now,
    apply: (change) => {
      draft = change(draft);
      setNow(draft);
    },
    polygon: LAKE,
  });
  const onRidge = useOnRidge(now, drawing, () => up);
  const place = useRef(onRidge.place);
  place.current = onRidge.place;
  useEffect(() => {
    draft = initial;
    const made = new MapLibreMap({
      container: must(container.current),
      ...VIEW,
      attributionControl: false,
      doubleClickZoom: inForm,
      style: {
        version: 8,
        sources: {
          lake: { type: 'geojson', data: LAKE },
          up: {
            type: 'geojson',
            data: {
              type: 'FeatureCollection',
              features: up.map(({ shape }) => ({
                type: 'Feature',
                properties: {},
                geometry: shape.geometry,
              })),
            },
          },
        },
        layers: [
          { id: 'ground', type: 'background', paint: { 'background-color': '#eceae4' } },
          { id: 'lake', type: 'fill', source: 'lake', paint: { 'fill-color': '#cfe3ef' } },
          { id: 'up', type: 'line', source: 'up', paint: { 'line-color': '#b3412f' } },
        ],
      },
    });
    leaveControls(made, () => true);
    made.on('click', (e) => {
      if (onOpenMap(made, e.originalEvent) && e.originalEvent.detail <= 1)
        place.current(
          { lat: e.lngLat.lat, lng: e.lngLat.lng },
          CROSSING_SNAP_PX / mapProjection(made).pxPerMeter,
        );
    });
    made.on('load', () => {
      live = made;
      setMap(made);
    });
    return () => {
      live = null;
      made.remove();
    };
  }, [initial, inForm, up]);
  const shown = drawing.shown ?? now;
  const overlay = draftOverlay(shown.shape, shown.hazardType, drawing.held ? null : LAKE);
  const features = overlay?.data.features.filter((f) => f.geometry.type !== 'Point') ?? [];
  return (
    <MapPane className="h-dvh w-full touch-none">
      <div ref={container} className={MAP_CONTAINER_CLASS} />
      <MapOverlay map={map}>
        <InstrumentOverlay
          map={map}
          mode={null}
          silhouette={null}
          marks={{ pins: [], hazards: [], photos: [] }}
          draft={{ type: 'FeatureCollection', features }}
        />
        <DrawingEditor map={map} draft={shown} edits={onRidge.edits} />
        {inForm ? (
          <>
            <MapModeBar mode="Changing a line">Drag a point to move it.</MapModeBar>
            <InstrumentDock map={map} polygon={LAKE} />
          </>
        ) : null}
        <div className="absolute top-2 left-2 z-(--z-map-control) flex gap-2">
          <button type="button" disabled={!drawing.undoable} onClick={drawing.undo}>
            Undo
          </button>
          <button
            type="button"
            onClick={() => drawing.draw((d) => ({ ...chooseDrawKind(d, 'spot'), placing: false }))}
          >
            Make it a spot
          </button>
        </div>
      </MapOverlay>
    </MapPane>
  );
}

const middle = (el: Element) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};
const on = (root: HTMLElement) => {
  const button = (name: string | RegExp) => within(root).getByRole('button', { name });
  return { button, at: (name: string | RegExp) => middle(button(name)) };
};
async function ready(root: HTMLElement) {
  await waitFor(() => must(root.querySelector('[data-slot="map-handle"]')), { timeout: 10_000 });
  const map = must(live);
  /** Where a place on the lake is on the page. */
  const xy = (p: LatLng) => {
    const { x, y } = map.project([p.lng, p.lat]);
    const box = map.getContainer().getBoundingClientRect();
    return { x: x + box.left, y: y + box.top };
  };
  return { map, xy, ...on(root) };
}
const near = async (a: { x: number; y: number }, b: { x: number; y: number }, within_ = 6) => {
  await expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(within_);
};

/** A ridge drawn, with a handle on each point, one on each side, and one for the whole of it. */
export const ARidge: Story = {
  render: () => <Drawing initial={{ ...along('pressure_ridge', RIDGE), placing: false }} />,
};

/** An area with three corners down: the first stands out as the one that closes it. */
export const AnAreaBeingDrawn: Story = {
  render: () => <Drawing initial={along('thin_ice', BLOCK, 'area')} />,
};

/** A spot, with its edge to pull. */
export const ASpot: Story = {
  render: () => <Drawing initial={along('thin_ice', RIDGE.slice(1, 2))} />,
};

/** One finger on a point moves the point, never the map; beside it, the map. */
export const FingerDrags: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={{ ...along('pressure_ridge', RIDGE), placing: false }} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, xy, at, button } = await ready(canvasElement);
    await waitFor(() => expect(button('Point 1 of 3').getBoundingClientRect().width).toBe(44));
    const still = map.getCenter();
    const from = at('Point 2 of 3');
    const to = { x: from.x - 20, y: from.y + 90 };
    await realFinger()(fingerPath(from, to));
    await waitFor(() => near(xy(must(drawnPoints(draft)[1])), to));
    await expect(map.getCenter()).toEqual(still);
    // The whole of it, by its own handle.
    const before = drawnPoints(draft).map(xy);
    const whole = at('Move the whole line');
    await realFinger()(fingerPath(whole, { x: whole.x + 10, y: whole.y + 60 }));
    await waitFor(() =>
      near(xy(must(drawnPoints(draft)[0])), {
        x: must(before[0]).x + 10,
        y: must(before[0]).y + 60,
      }),
    );
    // And a finger on the lake beside it slides the map.
    await realFinger()(fingerPath({ x: 60, y: 200 }, { x: 160, y: 260 }));
    await waitFor(() => expect(map.getCenter().lng).toBeLessThan(still.lng - 0.0005));
    await expect(draft.placing).toBe(false);
  },
};

/** A drag with the mouse, from whatever is on top there. It isn't the browser's, so there's none to capture. */
async function mouseDrag(from: { x: number; y: number }, to: { x: number; y: number }) {
  const el = must(document.elementFromPoint(from.x, from.y)?.closest('button'));
  el.setPointerCapture = () => {};
  const send = (on: EventTarget, type: string, { x, y }: { x: number; y: number }) =>
    on.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 7,
        pointerType: 'mouse',
        isPrimary: true,
        clientX: x,
        clientY: y,
      }),
    );
  send(el, 'pointerdown', from);
  for (const point of fingerPath(from, to)) {
    send(window, 'pointermove', point);
    await new Promise(requestAnimationFrame);
  }
  send(window, 'pointerup', to);
}

/** Tapping corners in, one right beside another, and closing it on its first. */
export const FingerCorners: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={along('thin_ice', BLOCK, 'area')} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { at, xy } = await ready(canvasElement);
    const corners = () => drawnPoints(draft).length;
    const first = at('Close the area at its first corner');
    // Within a finger's reach of the first corner's handle, and not on the corner.
    const beside = { x: first.x + 20, y: first.y + 6 };
    await realFinger()([beside]);
    await waitFor(() => expect(corners()).toBe(4));
    await near(xy(must(drawnPoints(draft)[3])), beside, 3);
    await expect(draft.ringOpen).toBe(true);
    await realFinger()([first]);
    await waitFor(() => expect(draft.ringOpen).toBe(false));
    await expect(corners()).toBe(4);
  },
};

/** The keyboard: a point nudged, taken out, and the step taken back. */
export const Keys: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={{ ...along('pressure_ridge', RIDGE), placing: false }} />,
  play: async ({ canvasElement }) => {
    const { map, xy, button } = await ready(canvasElement);
    const still = map.getCenter();
    const from = xy(must(drawnPoints(draft)[1]));
    button('Point 2 of 3').focus();
    await realKeyboard().press('{ArrowDown}{ArrowDown}{ArrowRight}');
    await waitFor(() =>
      near(xy(must(drawnPoints(draft)[1])), { x: from.x + 8, y: from.y + 16 }, 1),
    );
    // The map's own arrows are the map's, not a handle's.
    await expect(map.getCenter()).toEqual(still);
    await realKeyboard().press('{Delete}');
    await waitFor(() => expect(drawnPoints(draft)).toHaveLength(2));
    await expect(button('Point 2 of 2')).toHaveFocus();
    button('Undo').focus();
    await realKeyboard().press('{Enter}');
    await waitFor(() => expect(drawnPoints(draft)).toHaveLength(3));
  },
};

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Past MapLibre's half second for a second tap, so one press isn't counted with the next. */
const TAP_APART = 550;
const drawnRidge: HazardDraft = { ...along('pressure_ridge', RIDGE), placing: false };

/** What lies over the map while a hazard is drawn is the map's to wheel, and a handle's two clicks its own. */
export const WheelAndClicks: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={drawnRidge} inForm />,
  play: async ({ canvasElement }) => {
    const { map, at, xy, button } = await ready(canvasElement);
    const slot = (name: string) => must(canvasElement.querySelector(`[data-slot="${name}"]`));
    const back = async () => {
      map.stop();
      await wait(250);
      map.jumpTo(VIEW);
    };
    // The scale lets a press through to the map under it, so it's wheeled where it's seen.
    const scale = middle(within(canvasElement).getByRole('img', { name: /^Scale/ }));
    await expect(document.elementFromPoint(scale.x, scale.y)).toBe(map.getCanvas());
    for (const [el, { x, y }] of [
      [button('Point 2 of 3'), at('Point 2 of 3')],
      [slot('map-mode-bar'), middle(slot('map-mode-bar'))],
      [map.getCanvas(), scale],
    ] as const) {
      el.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          deltaY: -200,
          clientX: x,
          clientY: y,
        }),
      );
      await waitFor(() => expect(map.getZoom()).toBeGreaterThan(VIEW.zoom + 0.1));
      await back();
    }

    const press = (el: Element, { x, y }: { x: number; y: number }, n: number) => {
      const how = { bubbles: true, cancelable: true, detail: n, clientX: x, clientY: y };
      for (const type of ['mousedown', 'mouseup', 'click'])
        el.dispatchEvent(new MouseEvent(type, how));
      if (n === 2) el.dispatchEvent(new MouseEvent('dblclick', how));
    };
    // The handles follow the map a frame after it's put back.
    await waitFor(() => near(at('Point 2 of 3'), xy(must(drawnPoints(draft)[1])), 1));
    const handle = at('Point 2 of 3');
    const beside = { x: handle.x, y: handle.y + 18 };
    await expect(document.elementFromPoint(beside.x, beside.y)).toBe(map.getCanvas());
    // Twice on the handle, or on the lake right beside it; and once on each, either way around.
    const point = { el: button('Point 2 of 3'), at: handle };
    const water = { el: map.getCanvas(), at: beside };
    for (const [first, second] of [
      [point, point],
      [point, water],
      [water, point],
      [water, water],
    ] as const) {
      press(first.el, first.at, 1);
      press(second.el, second.at, 2);
      await wait(400);
      await expect(map.getZoom()).toBe(VIEW.zoom);
    }
    await expect(drawnPoints(draft)).toEqual(RIDGE);
    // Clear of every handle, the lake zooms as it always does.
    const open = { x: handle.x, y: handle.y + 80 };
    await expect(document.elementFromPoint(open.x, open.y)).toBe(map.getCanvas());
    for (const n of [1, 2]) press(map.getCanvas(), open, n);
    await waitFor(() => expect(map.getZoom()).toBeGreaterThan(VIEW.zoom + 0.5));
  },
};

/** Two quick taps on a handle don't zoom, two fingers do wherever one of them lands, and the points stay put. */
export const TapsAndPinches: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={drawnRidge} inForm />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, at, button } = await ready(canvasElement);
    await waitFor(() => expect(button('Point 2 of 3').getBoundingClientRect().width).toBe(44));
    const handle = at('Point 2 of 3');
    const beside = { x: handle.x, y: handle.y + 26 };
    await expect(document.elementFromPoint(beside.x, beside.y)).toBe(map.getCanvas());
    for (const pair of [
      [handle, handle],
      [handle, beside],
      [beside, handle],
      [beside, beside],
    ]) {
      for (const point of pair) await realFinger()([point]);
      await wait(TAP_APART);
      await expect(map.getZoom()).toBe(VIEW.zoom);
    }
    // A finger's drag from the bar that says what to do is the map's.
    const bar = must(canvasElement.querySelector('[data-slot="map-mode-bar"]'));
    const { x, y } = middle(bar);
    await realFinger()(fingerPath({ x, y }, { x: x + 80, y: y + 10 }));
    await waitFor(() => expect(map.getCenter().lng).toBeLessThan(VIEW.center[0] - 0.0005));
    for (const [one, two] of [
      [button('Point 2 of 3'), map.getCanvas()],
      [button('Point 1 of 3'), button('Point 3 of 3')],
      [bar, bar],
    ] as const) {
      map.stop();
      await wait(250);
      map.jumpTo(VIEW);
      await pinch(one, two);
      await waitFor(() => expect(map.getZoom()).toBeGreaterThan(VIEW.zoom + 0.1));
    }
    await expect(drawnPoints(draft)).toEqual(RIDGE);
  },
};

/**
 * A hazard that's up, drawn again from its card on a phone: the card is a sheet a finger drags, and what
 * opens from it is a map a finger drags too. Only the one on top is dragged.
 */
export const OverAPhonesCard: Story = {
  tags: ['!dev'],
  render: () => (
    <StoryRouter>
      <div className="relative h-dvh">
        <PanelColumn behind={null}>
          <InsetCard backTo="Mascoma Lake" onClose={() => {}} returnKey="story" label="Hazard">
            <p>Pressure ridge</p>
            <Dialog open>
              <DialogContent size="viewer" className="inset-0">
                <DialogTitle className="sr-only">Move or redraw it</DialogTitle>
                <Drawing initial={drawnRidge} />
              </DialogContent>
            </Dialog>
          </InsetCard>
        </PanelColumn>
      </div>
    </StoryRouter>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const page = canvasElement.ownerDocument.body;
    const { map, xy, at } = await ready(page);
    // The card is a phone's once the page has heard how wide the screen is.
    const card = await waitFor(() =>
      must(page.querySelector<HTMLElement>('[data-slot="phone-lake-drawer"]')),
    );
    // It comes up as the page does.
    await settled(card);
    const rest = card.getBoundingClientRect().top;
    const still = map.getCenter();
    /** The furthest the card has been from where it rests, while a finger was down. */
    let strayed = 0;
    let watching = true;
    const watch = () => {
      strayed = Math.max(strayed, Math.abs(card.getBoundingClientRect().top - rest));
      if (watching) requestAnimationFrame(watch);
    };
    watch();
    const from = at('Point 2 of 3');
    const to = { x: from.x, y: from.y + 160 };
    await realFinger()(fingerPath(from, to));
    await waitFor(() => near(xy(must(drawnPoints(draft)[1])), to));
    await expect(map.getCenter()).toEqual(still);
    await realFinger()(fingerPath({ x: 60, y: 200 }, { x: 60, y: 420 }));
    await waitFor(() => expect(map.getCenter().lat).toBeGreaterThan(still.lat + 0.0005));
    await wait(400);
    watching = false;
    await expect(strayed).toBeLessThan(1);
  },
};

const RIDGE_UP: CrossableHazard[] = [
  {
    id: 'ridge',
    type: 'pressure_ridge',
    shape: {
      geometryKind: 'line',
      geometry: { type: 'LineString', coordinates: RIDGE.map((p) => [p.lng, p.lat]) },
    },
  },
];
const crossing = chooseType(fresh, 'ridge_crossing');
const crossed: HazardDraft = {
  ...applyMapClick(crossing, { lat: 43.6318, lng: -72.1497 }, LAKE),
  placing: false,
};
/** How far off the ridge as it's drawn a crossing stands, px. */
const offTheRidge = (map: MapLibreMap) => {
  const at = must(drawnPoints(draft)[0]);
  const on = must(onCrossable(at, RIDGE_UP, 5_000)).at;
  const [a, b] = [map.project([at.lng, at.lat]), map.project([on.lng, on.lat])];
  return Math.hypot(a.x - b.x, a.y - b.y);
};

/** A crossing tapped near the ridge it's across goes on its line, and one tapped well off it stays there. */
export const ACrossingTapped: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={crossing} up={RIDGE_UP} />,
  play: async () => {
    await phoneScreen(390, 844);
    await waitFor(() => must(live), { timeout: 10_000 });
    const map = must(live);
    const middleOfIt = must(RIDGE[1]);
    const { x, y } = map.project([middleOfIt.lng, middleOfIt.lat]);
    await realFinger()([{ x, y: y - 30 }]);
    await waitFor(() => expect(drawnPoints(draft)).toHaveLength(1));
    await expect(offTheRidge(map)).toBeLessThan(1);
  },
};

/** Dragged there and let go is the same as tapped there, for a finger and for a mouse; further off, it stays. */
export const ACrossingDragged: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={crossed} up={RIDGE_UP} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, at, xy } = await ready(canvasElement);
    const ridge = xy(must(RIDGE[1]));
    await expect(offTheRidge(map)).toBeGreaterThan(CROSSING_SNAP_PX);
    await realFinger()(fingerPath(at('The spot'), { x: ridge.x, y: ridge.y - 28 }));
    await waitFor(() => expect(offTheRidge(map)).toBeLessThan(1));
    await realFinger()(fingerPath(at('The spot'), { x: ridge.x, y: ridge.y + 90 }));
    await waitFor(() => expect(offTheRidge(map)).toBeGreaterThan(CROSSING_SNAP_PX));
    // The same with a mouse.
    await mouseDrag(at('The spot'), { x: ridge.x, y: ridge.y + 30 });
    await waitFor(() => expect(offTheRidge(map)).toBeLessThan(1));
  },
};

/** A finger on the earlier of two points close together moves that one, though the other's handle is over it. */
export const OneOfTwoClosePoints: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={drawnRidge} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { at, xy, button } = await ready(canvasElement);
    await waitFor(() => expect(button('Point 1 of 3').getBoundingClientRect().width).toBe(44));
    const second = at('Point 2 of 3');
    await realFinger()(fingerPath(at('Point 3 of 3'), { x: second.x + 18, y: second.y + 6 }));
    await waitFor(() =>
      near(xy(must(drawnPoints(draft)[2])), { x: second.x + 18, y: second.y + 6 }),
    );
    const third = must(drawnPoints(draft)[2]);
    await expect(document.elementFromPoint(second.x, second.y)?.closest('button')).toBe(
      button('Point 3 of 3'),
    );
    const to = { x: second.x - 10, y: second.y + 90 };
    await realFinger()(fingerPath(second, to));
    await waitFor(() => near(xy(must(drawnPoints(draft)[1])), to));
    await expect(drawnPoints(draft)[2]).toEqual(third);
  },
};

/**
 * *Remove point* on a laptop and on a phone, with the point near each edge of the map and others close to it:
 * whole on the map, over the drawing, and over nothing else that's pressed.
 */
export const RemovingAPoint: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={drawnRidge} inForm />,
  play: async ({ canvasElement }) => {
    for (const [width, height] of [
      [1280, 800],
      [390, 420],
    ] as const) {
      await phoneScreen(width, height);
      const { map, button } = await ready(canvasElement);
      const point = must(RIDGE[1]);
      const frame = () => map.getContainer().getBoundingClientRect();
      await waitFor(() => expect(frame().width).toBe(width));
      // Zoomed out on, the other two are within a finger of it.
      for (const zoom of [14, 12.5]) {
        for (const [x, y] of [
          [width / 2, height / 2],
          [30, height / 2],
          [width - 30, height / 2],
          [width / 2, 30],
          [width / 2, height - 60],
        ] as const) {
          map.jumpTo({ center: [point.lng, point.lat], zoom });
          map.panBy([width / 2 - x, height / 2 - y], { animate: false });
          await waitFor(() => near(middle(button('Point 2 of 3')), { x, y }));
          button('Point 2 of 3').focus();
          button('Point 2 of 3').click();
          const remove = await within(canvasElement).findByRole('button', { name: 'Remove point' });
          const box = remove.getBoundingClientRect();
          const where = `at ${x}, ${y} of ${width} by ${height}, zoom ${zoom}`;
          await expect(box.left, where).toBeGreaterThanOrEqual(0);
          await expect(box.top, where).toBeGreaterThanOrEqual(0);
          await expect(box.right, where).toBeLessThanOrEqual(width);
          await expect(box.bottom, where).toBeLessThanOrEqual(height);
          // Within reach of the point it's about, along every edge, where there's room between the others.
          const reached = Math.hypot(
            Math.max(box.left - x, 0, x - box.right),
            Math.max(box.top - y, 0, y - box.bottom),
          );
          await expect(reached, where).toBeLessThan(width < 400 ? 45 : 40);
          for (const other of canvasElement.querySelectorAll('button')) {
            if (other === remove) continue;
            const { left, right, top, bottom } = other.getBoundingClientRect();
            const clear =
              right <= box.left || left >= box.right || bottom <= box.top || top >= box.bottom;
            await expect(clear, `${where}: ${other.ariaLabel ?? other.textContent}`).toBe(true);
          }
          canvasElement.ownerDocument.body.dispatchEvent(
            new PointerEvent('pointerdown', { bubbles: true }),
          );
          await waitFor(() =>
            expect(
              within(canvasElement).queryByRole('button', { name: 'Remove point' }),
            ).toBeNull(),
          );
        }
      }
      const depth = (slot: string) =>
        Number(getComputedStyle(must(canvasElement.querySelector(`[data-slot="${slot}"]`))).zIndex);
      await expect(depth('instrument-draft-layer')).toBeLessThan(depth('drawing-editor'));
    }
  },
};

/** In the corner of a phone's map the handle that moves it all has the place under the point: it gives it up. */
export const RemovingAPointAlongTheTop: Story = {
  tags: ['!dev'],
  render: () => (
    <Drawing
      initial={{
        ...along(
          'pressure_ridge',
          RIDGE.slice(0, 2).map((p) => ({ ...p, lat: must(RIDGE[0]).lat })),
        ),
        placing: false,
      }}
      inForm
    />
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 420);
    const { map, button } = await ready(canvasElement);
    const point = must(RIDGE[0]);
    const q = within(canvasElement);
    map.jumpTo({ center: [point.lng, point.lat], zoom: 14.1 });
    map.panBy([195 - 15, 210 - 30], { animate: false });
    await waitFor(() => near(middle(button('Point 1 of 2')), { x: 15, y: 30 }));
    await expect(q.getByRole('button', { name: 'Move the whole line' })).toBeVisible();
    button('Point 1 of 2').click();
    const remove = await q.findByRole('button', { name: 'Remove point' });
    await waitFor(() => expect(remove.getBoundingClientRect().top - 30).toBeLessThanOrEqual(45));
    await expect(remove.getBoundingClientRect().top - 30).toBeGreaterThanOrEqual(30);
    await expect(q.queryByRole('button', { name: 'Move the whole line' })).toBeNull();
    // Let go of the point, and it's back.
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await q.findByRole('button', { name: 'Move the whole line' });
  },
};

/**
 * The handle that moves it all is over no point and no *Add a point*, wherever on the map the drawing is: a
 * finger on two of them took hold of whichever was on top.
 */
export const MovingItWholeIsClearOfThePoints: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={drawnRidge} inForm />,
  play: async ({ canvasElement }) => {
    const pressed = { 1280: 24, 390: 44 } as const;
    for (const [width, height] of [
      [1280, 800],
      [390, 420],
    ] as const) {
      await phoneScreen(width, height);
      const { map, button } = await ready(canvasElement);
      const point = must(RIDGE[1]);
      await waitFor(() => expect(map.getContainer().getBoundingClientRect().width).toBe(width));
      for (const zoom of [15, 14, 13, 12.5])
        for (const [x, y] of [
          [width / 2, height / 2],
          [30, height / 2],
          [width / 2, 30],
          [width / 2, height - 40],
          [width - 30, height - 40],
        ] as const) {
          map.jumpTo({ center: [point.lng, point.lat], zoom });
          map.panBy([width / 2 - x, height / 2 - y], { animate: false });
          await waitFor(() => near(middle(button('Point 2 of 3')), { x, y }));
          const whole = middle(button('Move the whole line'));
          const others = [
            ...canvasElement.querySelectorAll('[data-slot="drawing-editor"] button'),
          ].filter((other) => other.ariaLabel !== 'Move the whole line');
          await expect(others.length).toBeGreaterThanOrEqual(3);
          for (const other of others) {
            const at = middle(other as HTMLElement);
            await expect(
              Math.max(Math.abs(at.x - whole.x), Math.abs(at.y - whole.y)),
              `${other.ariaLabel}, at ${x}, ${y} of ${width} by ${height}, zoom ${zoom}`,
            ).toBeGreaterThanOrEqual(pressed[width] - 0.5);
          }
        }
    }
  },
};

const smallSpot = along('thin_ice', RIDGE.slice(1, 2));
const small: HazardDraft = {
  ...smallSpot,
  shape: { ...smallSpot.shape, radiusMeters: 20 } as HazardDraft['shape'],
};
const spotRadius = () => (draft.shape as { radiusMeters: number }).radiusMeters;

/** A spot smaller on screen than the way out to its handle: in is smaller, by a finger and by a mouse. */
export const ASmallSpotPulledIn: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={small} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await ready(canvasElement);
    const size = () => middle(within(canvasElement).getByRole('slider', { name: 'How big it is' }));
    const spot = () => middle(within(canvasElement).getByRole('button', { name: 'The spot' }));
    await expect(size().x - spot().x).toBeGreaterThan(40);
    const inward = { x: (size().x + spot().x) / 2, y: size().y };
    await realFinger()(fingerPath(size(), inward));
    await waitFor(() => expect(spotRadius()).toBeLessThan(13));
    const smaller = spotRadius();
    await mouseDrag(size(), { x: size().x + 40, y: size().y });
    await waitFor(() => expect(spotRadius()).toBeGreaterThan(smaller * 2));
    const bigger = spotRadius();
    await mouseDrag(size(), { x: spot().x + 4, y: spot().y });
    await waitFor(() => expect(spotRadius()).toBeLessThan(bigger / 2));
  },
};

/** A line whose first point is off the screen, made a spot: the map goes to where the spot is. */
export const ALineMadeASpot: Story = {
  tags: ['!dev'],
  render: () => <Drawing initial={drawnRidge} />,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const { map, xy, button } = await ready(canvasElement);
    map.jumpTo({ center: [-72.1464, 43.6298], zoom: 16 });
    const first = must(RIDGE[0]);
    await expect(xy(first).x).toBeLessThan(0);
    button('Make it a spot').click();
    await waitFor(() => near(xy(first), { x: 195, y: 422 }, 12), { timeout: 5_000 });
    await expect(button('The spot')).toBeVisible();
  },
};
