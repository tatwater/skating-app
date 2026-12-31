import 'maplibre-gl/dist/maplibre-gl.css';
import type { LatLng } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { ConvexProviderWithAuth, ConvexReactClient } from 'convex/react';
import type * as maplibregl from 'maplibre-gl';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { must, phoneScreen } from '@/components/kit/storyKit';
import { forgetMapReports } from '@/lib/mapCanvas';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import { chooseType, startDraft } from '../actions/hazardFlowModel';
import { draftOverlay, type HazardFlowMapState } from '../actions/useHazardMap';
import { HazardMapSheet } from '../sheet/HazardSheetFrame';
import type { SheetBody } from '../sheet/useSheetBody';
import { WATER_FILL_LAYER } from './mapLayers';
import { exploreMapSpec } from './mapSpec';
import { SkaterMap } from './SkaterMap';
import { useMapInstance, useMapSpec } from './useMapSpec';

/**
 * **A map that loses its graphics while it's up.** The real MapLibre in the page's own map and in a
 * sheet's, with the browser's own way of taking a canvas's graphics and giving them back
 * (`WEBGL_lose_context`): what a crashed graphics process does to it. Back soon, the map is there again as
 * it was. Not back, the note stands in its place and everything around it goes on (`MapBoundary`).
 *
 * No tiles: what's measured is the map coming back, and what's on it is the app's own.
 */
const meta = {
  title: 'Skater/Map/Stopped',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
  beforeEach: () => {
    forgetMapReports();
    useSkaterMapStore.setState({ camera: null, specs: { view: null, flow: null } });
    const real = window.fetch;
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, window.location.href);
      return url.origin === window.location.origin
        ? real(input, init)
        : Promise.reject(new TypeError('No network in this story'));
    };
    return () => {
      window.fetch = real;
    };
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const page = within(document.body);
const canvasNow = () => document.querySelector<HTMLCanvasElement>('.maplibregl-canvas');

/** The browser's own handle on a canvas's graphics, taken while it has them. */
function graphicsOf(canvas: HTMLCanvasElement) {
  const gl = must(canvas.getContext('webgl2'));
  const switchOff = must(gl.getExtension('WEBGL_lose_context'));
  return {
    take: () => switchOff.loseContext(),
    giveBack: () => switchOff.restoreContext(),
  };
}

// ── The page's map ────────────────────────────────────────────────────────────────────────────

let instance: maplibregl.Map | null = null;
const EXPLORE = exploreMapSpec();

function Explore() {
  useMapSpec(EXPLORE);
  instance = useMapInstance().map;
  return (
    <div className="relative h-dvh w-full">
      <SkaterMap />
    </div>
  );
}

/** The page's map as the layout has it, its reads never answered: a lake isn't what comes and goes here. */
function RegionMap() {
  const [client] = useState(
    () => new ConvexReactClient('https://nowhere.invalid', { skipConvexDeploymentUrlCheck: true }),
  );
  const [router] = useState(() =>
    createRouter({
      routeTree: createRootRoute({ component: Explore }),
      history: createMemoryHistory(),
    }),
  );
  return (
    <ConvexProviderWithAuth client={client} useAuth={stillSigningIn}>
      <RouterProvider router={router as never} />
    </ConvexProviderWithAuth>
  );
}
const stillSigningIn = () => ({
  isLoading: true,
  isAuthenticated: false,
  fetchAccessToken: async () => null,
});

/** The page's map, up, with its own layers on it. */
const regionUp = () =>
  waitFor(
    () => {
      const map = must(instance);
      expect(map.getLayer(WATER_FILL_LAYER)).toBeDefined();
      return map;
    },
    { timeout: 10_000 },
  );

export const TheRegionMapComesBack: Story = {
  render: () => <RegionMap />,
  play: async () => {
    const map = await regionUp();
    const layers = map.getLayersOrder();
    map.jumpTo({ center: [-72.16, 43.63], zoom: 12 });
    const graphics = graphicsOf(map.getCanvas());
    graphics.take();
    await waitFor(() => expect(instance).toBeNull());
    // Nothing white in the map's place meanwhile, and no note for a moment's loss.
    await expect(map.getCanvas()).not.toBeVisible();
    await expect(page.queryByText(/The map stopped/)).toBeNull();

    graphics.giveBack();
    const back = await regionUp();
    await expect(back).not.toBe(map);
    await expect(back.getLayersOrder()).toEqual(layers);
    await expect(back.getZoom()).toBeCloseTo(12, 5);
    await expect(back.getCenter().lat).toBeCloseTo(43.63, 5);
    await expect(document.querySelectorAll('.maplibregl-canvas')).toHaveLength(1);
    await expect(must(canvasNow())).toBeVisible();
  },
};

export const TheRegionMapStops: Story = {
  render: () => <RegionMap />,
  play: async () => {
    const map = await regionUp();
    map.jumpTo({ center: [-72.16, 43.63], zoom: 12 });
    // Where it was is kept once it has been still a moment.
    await waitFor(() => expect(useSkaterMapStore.getState().camera?.zoom).toBeCloseTo(12, 5));
    graphicsOf(map.getCanvas()).take();
    const note = await page.findByText(/The map stopped\. Search still finds any lake/);
    await expect(note).toBeVisible();

    await userEvent.click(page.getByRole('button', { name: 'Try again' }));
    const back = await regionUp();
    await expect(page.queryByText(/The map stopped/)).toBeNull();
    await expect(back.getZoom()).toBeCloseTo(12, 5);
  },
};

// ── A sheet's map ─────────────────────────────────────────────────────────────────────────────

const LAKE = {
  waterBodyId: 'b0',
  name: 'Mascoma Lake',
  polygon: {
    type: 'Polygon',
    coordinates: [
      [
        [-72.2, 43.6],
        [-72.1, 43.6],
        [-72.1, 43.7],
        [-72.2, 43.7],
        [-72.2, 43.6],
      ],
    ],
  },
  bays: [],
  putIns: [],
  parking: [],
  hazards: [],
} as unknown as SheetBody;

const capture = fn();

/** A line with two of its points down, and the next one asked for. */
const HALF_DRAWN = ((): HazardFlowMapState => {
  const vertices: LatLng[] = [
    { lat: 43.64, lng: -72.16 },
    { lat: 43.66, lng: -72.14 },
  ];
  const shape = { geometryKind: 'line' as const, vertices, bufferMeters: 10 };
  const draft = {
    ...chooseType(startDraft('b0', false), 'pressure_ridge'),
    drawKind: 'line' as const,
    placing: true,
    shape,
  };
  return {
    mode: { mode: 'Drawing a line', line: 'Click the next point' },
    draft: draftOverlay(shape, 'pressure_ridge'),
    drawing: { draft, edits: {} as never },
    postable: true,
    capturing: true,
    onCapture: capture,
    onExitMode: fn(),
    onLeave: fn(),
  };
})();

const hazard: Story['render'] = () => (
  <HazardMapSheet body={LAKE} placing mapState={HALF_DRAWN} capturing onExit={fn()}>
    <p className="m-0 text-row text-fg1">The questions</p>
  </HazardMapSheet>
);

/** The two points' handles over the map, where they stand on the screen. */
const handlesUp = () =>
  waitFor(
    () => {
      const handles = page.getAllByRole('button', { name: /^Point \d/ });
      expect(handles).toHaveLength(2);
      return handles.map((handle) => {
        const { left, top } = handle.getBoundingClientRect();
        return [Math.round(left), Math.round(top)];
      });
    },
    { timeout: 10_000 },
  );

export const AHazardHalfDrawnComesBack: Story = {
  render: hazard,
  play: async () => {
    capture.mockClear();
    const stood = await handlesUp();
    const canvas = must(canvasNow());
    const graphics = graphicsOf(canvas);
    graphics.take();
    await waitFor(() => expect(page.queryByRole('button', { name: /^Point \d/ })).toBeNull());
    // A press on a map that isn't there puts nothing down.
    const box = must(canvas.parentElement).getBoundingClientRect();
    const middle = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    await userEvent.click(must(middle));
    await expect(capture).not.toHaveBeenCalled();

    graphics.giveBack();
    await expect(await handlesUp()).toEqual(stood);
    await expect(canvasNow()).not.toBe(canvas);
    await expect(page.queryByText(/The map stopped/)).toBeNull();
  },
};

const outlives = (phone?: [number, number]): Story => ({
  render: hazard,
  play: async () => {
    if (phone) await phoneScreen(...phone);
    const stood = await handlesUp();
    graphicsOf(must(canvasNow())).take();
    // What's drawn can be posted, and the note says so.
    const said = await page.findByText(/The map stopped\. What you drew is still here/);
    await expect(said).toBeVisible();
    const note = must(said.closest('[data-slot="no-map"]'));
    await waitFor(() => expect(note.scrollHeight).toBeLessThanOrEqual(note.clientHeight));
    await expect(page.getByText('The questions')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: 'Try again' }));
    await expect(await handlesUp()).toEqual(stood);
  },
});
export const AHazardHalfDrawnOutlivesItsMap = outlives();
export const AHazardHalfDrawnOutlivesItsMapOnAPhone = outlives([390, 844]);
