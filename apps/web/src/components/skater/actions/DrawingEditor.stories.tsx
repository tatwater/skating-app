import 'maplibre-gl/dist/maplibre-gl.css';
import type { LatLng } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { Polygon } from 'geojson';
import { Map as MapLibreMap } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { expect, waitFor, within } from 'storybook/test';

import { MapPane } from '@/components/kit/map-controls';
import { MAP_CONTAINER_CLASS } from '@/lib/mapCanvas';
import type { HazardDraft } from '@/stores/hazardDraftStore';

import { fingerPath, must, phoneScreen, realFinger, realKeyboard } from '../../kit/storyKit';
import { leaveControls, MapOverlay, onOpenMap } from '../map/MapOverlay';
import { MASCOMA_RINGS } from '../map/mapStoryData';
import { InstrumentOverlay } from '../sheet/InstrumentOverlay';
import { DrawingEditor } from './DrawingEditor';
import {
  applyMapClick,
  chooseDrawKind,
  chooseType,
  drawnPoints,
  startDraft,
} from './hazardFlowModel';
import { useDrawing } from './useDrawing';
import { draftOverlay } from './useHazardMap';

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

function Drawing({ initial }: { initial: HazardDraft }) {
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
  const place = useRef(drawing.place);
  place.current = drawing.place;
  useEffect(() => {
    draft = initial;
    const made = new MapLibreMap({
      container: must(container.current),
      ...VIEW,
      attributionControl: false,
      doubleClickZoom: false,
      style: {
        version: 8,
        sources: { lake: { type: 'geojson', data: LAKE } },
        layers: [
          { id: 'ground', type: 'background', paint: { 'background-color': '#eceae4' } },
          { id: 'lake', type: 'fill', source: 'lake', paint: { 'fill-color': '#cfe3ef' } },
        ],
      },
    });
    leaveControls(made, () => true);
    made.on('click', (e) => {
      if (onOpenMap(made, e.originalEvent) && e.originalEvent.detail <= 1)
        place.current({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    });
    made.on('load', () => {
      live = made;
      setMap(made);
    });
    return () => {
      live = null;
      made.remove();
    };
  }, [initial]);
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
        <DrawingEditor map={map} draft={shown} edits={drawing.edits} />
        <div className="absolute top-2 left-2 z-(--z-map-control) flex gap-2">
          <button type="button" disabled={!drawing.undoable} onClick={drawing.undo}>
            Undo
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
