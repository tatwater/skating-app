/**
 * The persistent map's canvas against a fake MapLibre (jsdom has no WebGL): what these pin is the
 * contract between the spec and the map API — which layers turn on, which filters move, which
 * handlers bind, where a click goes, what the dock does to the camera. Whether MapLibre draws a
 * filter correctly is MapLibre's test to write; whether the style is valid is `mapLayers.test.ts`.
 */

import { pointInPolygon } from '@skating/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { personNameClass } from '@/components/PersonName';
import { PHONE_QUERY } from '@/lib/usePhoneLayout';
import { boundsForBody } from '@/lib/waterMap';
import { BOARD_NOON } from '@/test/boardNow';
import { camera, listOf, OFF } from '../cams/camFixtures';

import { stubPhone } from '../panels/panelTestMocks';
import { LOADING_MAP } from '../panels/pictureModel';

// ── The fake map ──────────────────────────────────────────────────────────────────────────────

type Handler = (e?: unknown) => void;

class FakeHandler {
  enabled = true;
  /** How often it was turned off, which is how MapLibre's taps are forgotten. */
  offs = 0;
  isEnabled() {
    return this.enabled;
  }
  enable() {
    this.enabled = true;
  }
  disable() {
    this.enabled = false;
    this.offs += 1;
  }
  disableRotation() {}
}

class FakeMap {
  static instances: FakeMap[] = [];
  options: Record<string, unknown>;
  handlers = new Map<string, Handler[]>();
  layerHandlers = new Map<string, Handler>();
  sources = new Map<string, unknown>();
  layers = new Map<
    string,
    { layout: Record<string, unknown>; paint: Record<string, unknown>; filter?: unknown }
  >();
  canvas = document.createElement('canvas');
  container = document.createElement('div');
  /** Where MapLibre listens, in the page as the real one's is. */
  canvasContainer = document.createElement('div');
  /** …and where it keeps its own controls: beside it. */
  controlContainer = document.createElement('div');
  rendered: unknown[] = [];
  /** The contour source's line features; `bandFeatures` are its band layer's. */
  sourceFeatures: unknown[] = [];
  bandFeatures: unknown[] = [];
  zoom = 8;
  dragPan = new FakeHandler();
  scrollZoom = new FakeHandler();
  doubleClickZoom = new FakeHandler();
  boxZoom = new FakeHandler();
  touchZoomRotate = new FakeHandler();
  keyboard = new FakeHandler();
  fitBounds = vi.fn();
  flyTo = vi.fn();
  jumpTo = vi.fn();
  zoomTo = vi.fn();
  panBy = vi.fn();
  stop = vi.fn();
  isMoving = () => false;
  resize = vi.fn();
  removed = false;
  styleLoaded = false;

  constructor(options: Record<string, unknown>) {
    this.options = options;
    Object.defineProperty(this.container, 'clientWidth', { value: 1000 });
    Object.defineProperty(this.container, 'clientHeight', { value: 800 });
    this.canvasContainer.append(this.canvas);
    this.controlContainer.className = 'maplibregl-control-container';
    this.controlContainer.append(document.createElement('summary'));
    this.container.append(this.controlContainer);
    (options.container as HTMLElement).append(this.canvasContainer);
    FakeMap.instances.push(this);
  }
  on(event: string, a: string | Handler, b?: Handler) {
    if (typeof a === 'string') this.layerHandlers.set(`${event}:${a}`, b as Handler);
    else this.handlers.set(event, [...(this.handlers.get(event) ?? []), a]);
  }
  off(event: string, handler: Handler) {
    this.handlers.set(
      event,
      (this.handlers.get(event) ?? []).filter((h) => h !== handler),
    );
  }
  fire(event: string, e?: unknown) {
    // MapLibre's style is writable from the moment it fires `load`, which is also when the shell
    // hands the map to `onLoad` to add its layers.
    if (event === 'load') this.styleLoaded = true;
    // A press is the open map's unless the test says what it landed on.
    const press = event === 'click' || event === 'contextmenu';
    const sent = press ? { originalEvent: { target: this.canvas }, ...(e as object) } : e;
    for (const h of this.handlers.get(event) ?? []) h(sent);
  }
  /**
   * Every style write goes through MapLibre's `_checkLoaded`, which **throws** before `load` and on
   * a removed map — it does not no-op. Modeled here because that throw is the theme-switch crash:
   * the switch re-creates the map, and anything that wrote paint in the same commit landed on the
   * new, unloaded one and took the whole app to the crash screen.
   */
  private checkLoaded() {
    if (!this.styleLoaded) throw new Error('Style is not done loading.');
  }
  controls: unknown[] = [];
  addControl(control: unknown) {
    this.controls.push(control);
  }
  addSource(id: string, spec: { data?: unknown }) {
    this.checkLoaded();
    this.sources.set(id, spec.data);
  }
  addLayer(spec: {
    id: string;
    layout?: Record<string, unknown>;
    paint?: Record<string, unknown>;
    filter?: unknown;
  }) {
    this.checkLoaded();
    this.layers.set(spec.id, {
      layout: { ...spec.layout },
      paint: { ...spec.paint },
      filter: spec.filter,
    });
  }
  getLayer(id: string) {
    return this.layers.get(id);
  }
  getSource(id: string) {
    return this.sources.has(id) ? { setData: (d: unknown) => this.sources.set(id, d) } : undefined;
  }
  setLayoutProperty(id: string, key: string, value: unknown) {
    this.checkLoaded();
    const layer = this.layers.get(id);
    if (layer) layer.layout[key] = value;
  }
  setPaintProperty(id: string, key: string, value: unknown) {
    this.checkLoaded();
    const layer = this.layers.get(id);
    if (layer) layer.paint[key] = value;
  }
  setFilter(id: string, filter: unknown) {
    this.checkLoaded();
    const layer = this.layers.get(id);
    if (layer) layer.filter = filter;
  }
  queryRenderedFeatures() {
    return this.rendered;
  }
  querySourceFeatures(id: string, options?: { sourceLayer?: string }) {
    if (id !== 'bathymetry') return [];
    return options?.sourceLayer === 'bathymetry_bands' ? this.bandFeatures : this.sourceFeatures;
  }
  getCanvas() {
    return this.canvas;
  }
  getCanvasContainer() {
    return this.canvasContainer;
  }
  getContainer() {
    return this.container;
  }
  getCenter() {
    return { lng: -72.1, lat: 43.6 };
  }
  getZoom() {
    return this.zoom;
  }
  getMaxZoom() {
    return 22;
  }
  getMinZoom() {
    return 0;
  }
  getBounds() {
    return {
      getWest: () => -72.3,
      getSouth: () => 43.5,
      getEast: () => -71.9,
      getNorth: () => 43.7,
    };
  }
  project([lng, lat]: [number, number]) {
    return { x: (lng + 73) * 500, y: (44 - lat) * 500 };
  }
  unproject([x, y]: [number, number]) {
    return { lng: x / 500 - 73, lat: 44 - y / 500 };
  }
  remove() {
    this.removed = true;
    this.styleLoaded = false;
    this.canvasContainer.remove();
  }
}

vi.mock('maplibre-gl', () => ({
  Map: FakeMap,
  addProtocol: vi.fn(),
  removeProtocol: vi.fn(),
  setWorkerUrl: vi.fn(),
  // `options` is where the folded credits control keeps the contours' credit.
  AttributionControl: class {
    options: Record<string, unknown> = {};
  },
  NavigationControl: class {},
}));
vi.mock('pmtiles', () => ({ Protocol: class {} }));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));

// ── The app around it ─────────────────────────────────────────────────────────────────────────

const theme = { resolvedTheme: 'dark' as 'dark' | 'light' };
vi.mock('@/components/theme-provider', () => ({ useTheme: () => theme }));

const navigate = vi.fn();
/** Where the router is: Explore, unless a test says. */
const router = vi.hoisted(() => ({
  history: { push: vi.fn() },
  latestLocation: { pathname: '/', state: {} } as {
    pathname: string;
    searchStr?: string;
    state: Record<string, unknown>;
  },
  /** The page that's drawn, which a navigation is a beat ahead of. */
  state: { resolvedLocation: { pathname: '/' } },
}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useRouter: () => router,
  useRouterState: ({ select }: { select: (s: { location: unknown }) => unknown }) =>
    select({ location: router.latestLocation }),
}));

const toast = vi.fn();
vi.mock('@/components/kit/toast', () => ({ toast: (o: unknown) => toast(o) }));

const capture = vi.fn();
vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture }),
}));

const feedFilters: { value: Record<string, unknown> } = { value: {} };
vi.mock('@/lib/feedFiltersStore', () => ({ useFeedFilters: () => feedFilters }));

vi.mock('@/lib/env', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/env')>();
  return {
    ...real,
    env: {
      ...real.env,
      pmtilesUrl: 'https://t/region.pmtiles',
      worldPmtilesUrl: '',
      bathymetryPmtilesUrl: 'https://t/bathy.pmtiles',
    },
  };
});

/**
 * Query results by function name; `undefined` is "still loading". A map tile's answer is the same for
 * every tile here (one fixture, merged to one row a body); `queryArgs` keeps the last tile asked, and
 * `oneShots` every one-off read (the outlines), in order.
 */
const results = new Map<string, unknown>();
const queryArgs = new Map<string, unknown>();
const oneShots: { name: string; args: unknown }[] = [];
const lastAnswers = new WeakMap<object, Record<string, unknown>>();
const answer = (ref: unknown, args: unknown) => {
  const name = getFunctionName(ref as never);
  queryArgs.set(name, args);
  const value = results.get(name);
  return typeof value === 'function' ? (value as (a: unknown) => unknown)(args) : value;
};
const convexClient = {
  query: async (ref: unknown, args: unknown) => {
    oneShots.push({ name: getFunctionName(ref as never), args });
    return answer(ref, args);
  },
};
vi.mock('convex/react', () => ({
  // Signed in: the gated reads (B07-2) ask at once.
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: (ref: unknown, args: unknown) => {
    if (args !== 'skip') return answer(ref, args);
    queryArgs.set(getFunctionName(ref as never), 'skip');
    return undefined;
  },
  // Like the real hook, the same object back until an answer changes — a new one every render would
  // re-run everything keyed on it, for ever.
  useQueries: (spec: Record<string, { query: unknown; args: unknown }>) => {
    const next = Object.fromEntries(
      Object.entries(spec).map(([k, q]) => [k, answer(q.query, q.args)]),
    );
    const last = lastAnswers.get(spec);
    const same =
      last !== undefined &&
      Object.keys(next).length === Object.keys(last).length &&
      Object.entries(next).every(([k, v]) => last[k] === v);
    if (same) return last;
    lastAnswers.set(spec, next);
    return next;
  },
  useConvex: () => convexClient,
}));

/**
 * The map's real outline hook and cache, one fresh (memory-only: jsdom has no IndexedDB) per test —
 * the app's cache is a module singleton, and an outline one test fetched would be held for the next.
 */
const outlines: { fetcher: unknown } = { fetcher: undefined };
let tileRenders = 0;
vi.mock('@/lib/outlineCache', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/outlineCache')>();
  return {
    ...real,
    useOutlines: (...args: Parameters<typeof real.useOutlines>) => {
      tileRenders++;
      return real.useOutlines(args[0], args[1], args[2], outlines.fetcher as never);
    },
  };
});
const { OutlineCache, OutlineFetcher } = await import('@/lib/outlineCache');

const { useSkaterMapStore, DEFAULT_MAP_LAYERS, NO_OUTLINES } = await import(
  '@/stores/skaterMapStore'
);
const { bodyFit, camsMapSpec, exploreMapSpec, lakeMapSpec, panelMapSpec, defineMapSpec } =
  await import('./mapSpec');
const { fitPaddingFor, middleOver, useMapCover } = await import('./mapCover');
const { useMapSpec, usePanelLoadingSpec } = await import('./useMapSpec');
const { PanelColumn } = await import('../panels/InsetCard');
const {
  default: SkaterMapCanvas,
  CAMERA_WRITE_DELAY_MS,
  LABEL_CLOCK_MS,
} = await import('./SkaterMapCanvas');
const { CONTOUR_LAYER_ID } = await import('@/lib/contourMap');
const { FoldedAttributionControl } = await import('@/lib/mapAttribution');
const { TRACK_MARK_LAYERS } = await import('./mapLayers');
const { BANDS_LAYER_ID } = await import('@/lib/depthBands');

// ── Data ──────────────────────────────────────────────────────────────────────────────────────

const ring = (lng: number, lat: number, d = 0.02): GeoJSON.Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [lng, lat],
      [lng + d, lat],
      [lng + d, lat + d],
      [lng, lat + d],
      [lng, lat],
    ],
  ],
});

/** A body's map row, as a tile serves it. */
const rowOf = (
  body: { _id: string; name: string } & Pick<
    typeof MASCOMA,
    'centroid' | 'interiorPoint' | 'surfaceAreaSqM' | 'bbox'
  >,
) => ({
  id: body._id,
  name: body.name,
  type: 'lakePond',
  standing: 'active',
  anchor: body.interiorPoint,
  centroid: body.centroid,
  surfaceAreaSqM: body.surfaceAreaSqM,
  bbox: body.bbox,
  stamp: `${body._id}-1`,
  coarseVertices: 5,
  fullVertices: 5,
});

const MASCOMA = {
  _id: 'mascoma',
  name: 'Mascoma Lake',
  type: 'lake',
  externalId: 'way/123',
  polygon: ring(-72.15, 43.6),
  bbox: { minLat: 43.6, minLng: -72.15, maxLat: 43.62, maxLng: -72.13 },
  centroid: { lat: 43.61, lng: -72.14 },
  interiorPoint: { lat: 43.61, lng: -72.14 },
  surfaceAreaSqM: 4.6e6,
};
const CRYSTAL = {
  ...MASCOMA,
  _id: 'crystal',
  name: 'Crystal Lake',
  externalId: undefined,
  polygon: ring(-72.1, 43.58),
  interiorPoint: { lat: 43.59, lng: -72.09 },
};

/** A tile's outlines at the level its zoom draws (the fixture map sits at z8: coarse). */
const outlinesFor = (lod: 'coarse' | 'full') => ({
  lod,
  outlines: [MASCOMA, CRYSTAL].map((b) => ({ id: b._id, stamp: `${b._id}-1`, polygon: b.polygon })),
  alone: [],
});

function seed() {
  results.set('mapTiles:mapTile', { rows: [rowOf(MASCOMA), rowOf(CRYSTAL)], truncated: false });
  results.set('mapTiles:mapOutlines', outlinesFor('coarse'));
  results.set('contentFlags:myAccessFlags', []);
  results.set('waterBodyFavorites:mapRowsForUser', [rowOf(MASCOMA)]);
  results.set('subAreas:listInViewport', []);
  results.set('waterBodies:get', { available: true, body: MASCOMA });
  results.set('putIns:listForBody', [
    { coord: { lat: 43.605, lng: -72.145 }, source: 'osm', called: 'Boat launch' },
  ]);
  results.set('landmarks:listForBody', []);
  results.set('hazards:listForBody', [
    {
      _id: 'h1',
      type: 'open_water',
      geometryKind: 'polygon',
      geometry: ring(-72.14, 43.61, 0.002),
      freshness: 'fresh',
      provisional: false,
    },
  ]);
  results.set('bodyFeatures:listForBody', []);
  results.set('gpsActivities:listTracksForBody', { tracks: [] });
  results.set('bounties:listOpen', [{ waterBodyId: 'crystal' }, { waterBodyId: 'crystal' }]);
  results.set('reports:recentCountsForBodies', {
    crystal: { count: 1, capped: false, newestSkateEndTime: BOARD_NOON - 1000 },
  });
}

function Harness({
  spec,
  onCapture,
  onExitMode,
  onOpenImagery,
  onOpenCams,
  plate,
}: {
  spec: ReturnType<typeof lakeMapSpec>;
  onCapture?: () => void;
  onExitMode?: () => void;
  onOpenImagery?: () => void;
  onOpenCams?: (ids?: readonly string[]) => void;
  plate?: ReactNode;
}) {
  useMapSpec(spec, { onCapture, onExitMode, onOpenImagery, onOpenCams });
  // In the page's frame (`MapFrame`), as the app has it.
  return (
    <div data-slot="map-frame-map">
      <SkaterMapCanvas />
      {plate}
    </div>
  );
}

const map = () => FakeMap.instances.at(-1) as FakeMap;
/** What the map's folded credits (the ⓘ) carry beyond the sources' own. */
const chipCredit = () =>
  (
    map().controls.find((c) => c instanceof FoldedAttributionControl) as InstanceType<
      typeof FoldedAttributionControl
    >
  ).options.customAttribution;
const visibility = (id: string) => map().layers.get(id)?.layout.visibility;

async function mount(spec = lakeMapSpec('mascoma'), handlers = {}) {
  const view = render(<Harness spec={spec} {...handlers} />);
  await act(async () => {
    map().fire('load');
  });
  return view;
}

beforeEach(() => {
  // Pinned to the boards' "today", not the runner's: the label asks whether a report's instant
  // falls on the same local date as `now`, so an unpinned clock makes this file's fixtures read
  // "today" all day and a weekday for the first hours after local midnight. The rollover test
  // below sets its own instant on top of this.
  vi.useFakeTimers({ now: BOARD_NOON, shouldAdvanceTime: true });
  FakeMap.instances = [];
  results.clear();
  queryArgs.clear();
  oneShots.length = 0;
  outlines.fetcher = new OutlineFetcher(new OutlineCache());
  tileRenders = 0;
  navigate.mockReset();
  toast.mockReset();
  capture.mockReset();
  feedFilters.value = {};
  theme.resolvedTheme = 'dark';
  sessionStorage.clear();
  localStorage.clear();
  useSkaterMapStore.setState({
    camera: null,
    layers: { ...DEFAULT_MAP_LAYERS },
    specs: { view: null, flow: null },
    hoveredBodyId: null,
    pendingMapClick: null,
    awayFromRegion: false,
    viewportLakes: null,
    viewportOutlineOf: NO_OUTLINES,
    contourCredit: null,
  });
  seed();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the spec, applied', () => {
  it('turns on the lake’s layers and selects it', async () => {
    await mount();
    expect(visibility('sub-area-label')).toBe('visible');
    // Tracks are the one lake layer that starts off (board 3.16).
    for (const id of TRACK_MARK_LAYERS) expect(visibility(id)).toBe('none');
    expect(map().layers.get('water-selected')?.filter).toEqual(['==', ['get', '_id'], 'mascoma']);
    expect(map().dragPan.enabled).toBe(true);
  });

  it('takes the last view’s layers away with it', async () => {
    const view = await mount();
    view.rerender(<Harness spec={exploreMapSpec()} />);
    expect(visibility('sub-area-label')).toBe('none');
    expect(visibility('landmark-label')).toBe('none');
    expect(map().layers.get('water-selected')?.filter).toEqual(['==', ['get', '_id'], '']);
  });

  it('keeps a viewer’s switch off even where the view asks for the layer', async () => {
    useSkaterMapStore.setState({ layers: { ...DEFAULT_MAP_LAYERS, places: false } });
    await mount();
    expect(visibility('sub-area-label')).toBe('none');
  });

  it('frames the lake above a phone’s sheet, again when the sheet grows, and not once it’s been moved', async () => {
    const sheet = {};
    act(() => useMapCover.getState().set(sheet, 400));
    await mount();
    expect(map().fitBounds.mock.calls[0]?.[1]).toMatchObject({ padding: fitPaddingFor(400) });
    act(() => useMapCover.getState().set(sheet, 460));
    expect(map().fitBounds).toHaveBeenCalledTimes(2);
    expect(map().fitBounds.mock.calls[1]?.[1]).toMatchObject({ padding: fitPaddingFor(460) });
    // The skater has moved it: theirs, whatever the sheet does next.
    act(() => map().fire('movestart', { originalEvent: new Event('touchstart') }));
    act(() => useMapCover.getState().set(sheet, 500));
    expect(map().fitBounds).toHaveBeenCalledTimes(2);
    act(() => useMapCover.getState().set(sheet, null));
  });

  it('frames the lake again when the phone turns, for the map’s new size, unless it’s been moved', async () => {
    let portrait = true;
    const heard = new Set<() => void>();
    const real = window.matchMedia;
    onTestFinished(() => {
      window.matchMedia = real;
    });
    window.matchMedia = ((query: string) => ({
      get matches() {
        return query === PHONE_QUERY && portrait;
      },
      addEventListener: (_: string, onChange: () => void) => heard.add(onChange),
      removeEventListener: (_: string, onChange: () => void) => heard.delete(onChange),
    })) as unknown as typeof window.matchMedia;
    const turn = (up: boolean) => {
      portrait = up;
      for (const onChange of heard) onChange();
    };
    const sheet = {};
    act(() => useMapCover.getState().set(sheet, 400));
    await mount();
    expect(map().fitBounds).toHaveBeenCalledOnce();
    map().resize.mockClear();
    act(() => {
      turn(false);
      useMapCover.getState().set(sheet, null);
    });
    expect(map().resize).toHaveBeenCalled();
    expect(map().fitBounds).toHaveBeenCalledTimes(2);
    expect(map().fitBounds.mock.calls[1]?.[1]).toMatchObject({ padding: fitPaddingFor(0) });
    act(() => map().fire('movestart', { originalEvent: new Event('touchstart') }));
    act(() => turn(true));
    expect(map().fitBounds).toHaveBeenCalledTimes(2);
  });

  it('frames the lake once its bounds arrive, and doesn’t again for the same key', async () => {
    results.delete('waterBodies:get');
    const view = await mount();
    expect(map().fitBounds).not.toHaveBeenCalled();
    results.set('waterBodies:get', { available: true, body: MASCOMA });
    view.rerender(<Harness spec={lakeMapSpec('mascoma')} />);
    expect(map().fitBounds).toHaveBeenCalledOnce();
    // The first frame of the session jumps; there's nothing to animate from.
    expect(map().fitBounds.mock.calls[0]?.[1]).toMatchObject({ animate: false });
    view.rerender(<Harness spec={panelMapSpec('mascoma', { hazardId: 'h1' })} />);
    expect(map().fitBounds).toHaveBeenCalledOnce();
  });

  describe('a lake chosen by name (D780)', () => {
    const chosen = (id: string, at: number) => lakeMapSpec(id, undefined, null, undefined, at);

    it('is framed again where it’s already open, once for each choice', async () => {
      const view = await mount(chosen('mascoma', 1));
      expect(map().fitBounds).toHaveBeenCalledOnce();
      view.rerender(<Harness spec={chosen('mascoma', 2)} />);
      expect(map().fitBounds).toHaveBeenCalledTimes(2);
      // Away to something on it, and Back: the map is as it was left.
      view.rerender(<Harness spec={panelMapSpec('mascoma', { hazardId: 'h1' })} />);
      view.rerender(<Harness spec={chosen('mascoma', 2)} />);
      view.rerender(<Harness spec={chosen('mascoma', 1)} />);
      expect(map().fitBounds).toHaveBeenCalledTimes(2);
    });

    it('is framed, not gone back to where they’d wandered, from a card that had the map', async () => {
      const card = panelMapSpec('mascoma', {
        fit: {
          kind: 'bounds',
          key: 'card',
          bounds: [
            [-73, 43],
            [-72, 44],
          ],
        },
      });
      const view = await mount();
      const wander = () =>
        act(() => map().fire('movestart', { originalEvent: new Event('touchstart') }));
      wander();
      view.rerender(<Harness spec={card} />);
      view.rerender(<Harness spec={lakeMapSpec('mascoma')} />);
      // By Back, it's where it was left.
      expect(map().flyTo).toHaveBeenCalledOnce();
      wander();
      view.rerender(<Harness spec={card} />);
      map().fitBounds.mockClear();
      view.rerender(<Harness spec={chosen('mascoma', 5)} />);
      expect(map().flyTo).toHaveBeenCalledOnce();
      expect(map().fitBounds).toHaveBeenCalledOnce();
      expect(map().fitBounds.mock.calls[0]?.[0]).toEqual(boundsForBody(MASCOMA.bbox));
    });

    it('isn’t kept waiting for by a map that’s gone back to the lake before', async () => {
      const view = await mount();
      results.delete('waterBodies:get');
      view.rerender(<Harness spec={lakeMapSpec('slow')} />);
      results.set('waterBodies:get', { available: true, body: MASCOMA });
      view.rerender(<Harness spec={lakeMapSpec('mascoma')} />);
      // Nothing's on its way, so a quick two on the map are theirs.
      map().rendered = [{ layer: { id: 'water-fill' }, properties: { _id: 'crystal' } }];
      act(() =>
        map().fire('click', {
          point: { x: 1, y: 1 },
          lngLat: { lng: -72.2, lat: 43.7 },
          originalEvent: { target: map().canvas, detail: 2 },
        }),
      );
      expect(navigate).toHaveBeenCalledOnce();
    });

    describe('with the map on its way', () => {
      const press = (type: string, x = 0) =>
        act(() => {
          map().canvas.dispatchEvent(
            new MouseEvent(type, { bubbles: true, buttons: 1, clientX: x }),
          );
        });
      const tick = () => act(() => vi.advanceTimersByTimeAsync(1));
      /** MapLibre's: a press stops it, and a stop is a `moveend`. */
      const flying = async () => {
        const view = await mount();
        let moving = false;
        map().isMoving = () => moving;
        map().fitBounds.mockImplementation(() => {
          moving = true;
        });
        map().canvasContainer.addEventListener('mousedown', () => {
          moving = false;
          map().fire('moveend', {});
        });
        view.rerender(<Harness spec={chosen('mascoma', 9)} />);
        expect(map().fitBounds).toHaveBeenCalledTimes(2);
        return view;
      };
      const clickLake = (detail = 1) => {
        map().rendered = [{ layer: { id: 'water-fill' }, properties: { _id: 'crystal' } }];
        act(() =>
          map().fire('click', {
            point: { x: 1, y: 1 },
            lngLat: { lng: -72.2, lat: 43.7 },
            originalEvent: { target: map().canvas, detail },
          }),
        );
      };

      it('goes on after a click, which opens nothing it lands on', async () => {
        await flying();
        press('mousedown');
        press('mouseup');
        clickLake();
        await tick();
        expect(map().fitBounds).toHaveBeenCalledTimes(3);
        expect(navigate).not.toHaveBeenCalled();
        // It's still the lake's own frame, so a phone's sheet that grows has it again.
        const sheet = {};
        onTestFinished(() => useMapCover.getState().set(sheet, null));
        act(() => useMapCover.getState().set(sheet, 300));
        expect(map().fitBounds).toHaveBeenCalledTimes(4);
      });

      it('is theirs from a drag', async () => {
        await flying();
        press('mousedown');
        press('mousemove', 60);
        press('mouseup');
        await tick();
        expect(map().fitBounds).toHaveBeenCalledTimes(2);
        const sheet = {};
        onTestFinished(() => useMapCover.getState().set(sheet, null));
        act(() => useMapCover.getState().set(sheet, 300));
        expect(map().fitBounds).toHaveBeenCalledTimes(2);
      });

      it('doesn’t ask about a lake under a right click', async () => {
        await flying();
        const preventDefault = vi.fn();
        const over = { lngLat: { lng: -72, lat: 43 }, point: { x: 1, y: 1 }, preventDefault };
        act(() => map().fire('contextmenu', over));
        expect(preventDefault).not.toHaveBeenCalled();
        expect(useSkaterMapStore.getState().pendingMapClick).toBeNull();
      });

      it('takes the second of a quick two on a result for no choice of its own', async () => {
        const view = await mount();
        results.delete('waterBodies:get');
        view.rerender(<Harness spec={chosen('crystal', 9)} />);
        clickLake(2);
        expect(navigate).not.toHaveBeenCalled();
        clickLake(1);
        expect(navigate).toHaveBeenCalledOnce();
      });
    });
  });

  it('frames bounds, a point and the region', async () => {
    const view = await mount(
      defineMapSpec({
        id: 'a',
        fit: {
          kind: 'bounds',
          key: 'k',
          bounds: [
            [-73, 43],
            [-72, 44],
          ],
        },
      }),
    );
    expect(map().fitBounds).toHaveBeenCalledWith(
      [
        [-73, 43],
        [-72, 44],
      ],
      expect.anything(),
    );
    view.rerender(
      <Harness
        spec={defineMapSpec({
          id: 'b',
          fit: { kind: 'point', key: 'p', lng: -72, lat: 43, zoom: 12 },
        })}
      />,
    );
    expect(map().flyTo).toHaveBeenCalledWith(
      expect.objectContaining({ center: [-72, 43], zoom: 12 }),
    );
    view.rerender(
      <Harness
        spec={defineMapSpec({ id: 'c', fit: { kind: 'point', key: 'q', lng: -71, lat: 42 } })}
      />,
    );
    expect(map().flyTo).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 8 }));
    view.rerender(<Harness spec={defineMapSpec({ id: 'd', fit: { kind: 'region' } })} />);
    expect(map().flyTo).toHaveBeenCalledTimes(3);
  });

  it('goes to a point over a phone’s sheet in the middle of what a lake would be framed in there', async () => {
    const sheet = {};
    act(() => useMapCover.getState().set(sheet, 400));
    onTestFinished(() => useMapCover.getState().set(sheet, null));
    await mount(defineMapSpec({ id: 'c', fit: { kind: 'point', key: 'q', lng: -71, lat: 42 } }));
    expect(map().flyTo).toHaveBeenCalledWith(expect.objectContaining({ offset: middleOver(400) }));
  });

  /** Mascoma's northern half, and a little bay in its southwest corner. */
  const bayOf = (id: string, name: string, lat: number, d: number) => ({
    _id: id,
    waterBodyId: 'mascoma',
    name,
    polygon: ring(-72.15, lat, d),
    bbox: { minLat: lat, minLng: -72.15, maxLat: lat + d, maxLng: -72.15 + d },
    centroid: { lat: lat + d / 2, lng: -72.15 + d / 2 },
    removed: false,
  });
  const NORTH = bayOf('north', 'North Bay', 43.61, 0.01);
  const ECHO = bayOf('echo', 'Echo Bay', 43.6, 0.004);
  const drawn = (source: string) =>
    (map().sources.get(source) as GeoJSON.FeatureCollection).features;

  it('marks the bay whose page it is, names it, and shades the rest of its lake', async () => {
    // Too small to be drawn at this zoom: the viewport's read finds only the other one.
    results.set('subAreas:listInViewport', [ECHO]);
    results.set('subAreas:listForBody', [NORTH, ECHO]);
    await mount(lakeMapSpec('mascoma', 'north'));
    expect(JSON.stringify(map().layers.get('sub-area-selected')?.filter)).toContain('"north"');
    const names = drawn('sub-areas').filter((f) => f.properties?.label === true);
    expect(names.find((f) => f.properties?.name === 'North Bay')?.properties?.chosen).toBe(true);
    const shaded = drawn('bay-scrim')[0]?.geometry as GeoJSON.Polygon;
    // The other bay and the open water both, never the bay itself.
    expect(pointInPolygon({ lat: 43.602, lng: -72.148 }, shaded)).toBe(true);
    expect(pointInPolygon({ lat: 43.605, lng: -72.135 }, shaded)).toBe(true);
    expect(pointInPolygon({ lat: 43.615, lng: -72.145 }, shaded)).toBe(false);
  });

  it('shades nothing on the lake’s own page', async () => {
    results.set('subAreas:listForBody', [NORTH]);
    await mount(lakeMapSpec('mascoma'));
    expect(drawn('bay-scrim')).toEqual([]);
    expect(queryArgs.get('subAreas:listForBody')).toBe('skip');
  });

  it('waits for the bay and frames it once, or its lake when there’s no such bay', async () => {
    results.delete('subAreas:listForBody');
    const asked = lakeMapSpec('mascoma', undefined, null, 'north');
    const view = await mount(asked);
    expect(map().fitBounds).not.toHaveBeenCalled();
    results.set('subAreas:listForBody', [NORTH]);
    view.rerender(<Harness spec={lakeMapSpec('mascoma', 'north')} />);
    expect(map().fitBounds).toHaveBeenCalledOnce();
    expect(map().fitBounds.mock.calls[0]?.[0]).toEqual(boundsForBody(NORTH.bbox));
    view.rerender(<Harness spec={panelMapSpec('mascoma', { subAreaId: 'north' })} />);
    expect(map().fitBounds).toHaveBeenCalledOnce();
    // A link to one that's gone: the lake, and not again when the page learns the same.
    results.set('subAreas:listForBody', [{ ...NORTH, _id: 'gone', removed: true }]);
    view.rerender(<Harness spec={lakeMapSpec('mascoma', undefined, null, 'gone')} />);
    expect(map().fitBounds).toHaveBeenCalledTimes(2);
    expect(map().fitBounds.mock.calls[1]?.[0]).toEqual(boundsForBody(MASCOMA.bbox));
    view.rerender(<Harness spec={lakeMapSpec('mascoma')} />);
    expect(map().fitBounds).toHaveBeenCalledTimes(2);
  });

  it('frames the bay it was asked to frame, whichever is the one in hand', async () => {
    results.set('subAreas:listForBody', [NORTH, ECHO]);
    await mount(panelMapSpec('mascoma', { subAreaId: 'echo', fit: bodyFit('mascoma', 'north') }));
    expect(map().fitBounds).toHaveBeenCalledOnce();
    expect(map().fitBounds.mock.calls[0]?.[0]).toEqual(boundsForBody(NORTH.bbox));
  });

  it('turns interactions off, and puts a crosshair up for a capture', async () => {
    await mount(
      defineMapSpec({ id: 'x', interactions: { pan: false, zoom: false, click: 'capture' } }),
    );
    expect(map().dragPan.enabled).toBe(false);
    expect(map().scrollZoom.enabled).toBe(false);
    expect(map().keyboard.enabled).toBe(false);
    expect(map().canvas.style.cursor).toBe('crosshair');
  });

  it('feeds a view’s overlay into its source, and clears it when the view drops it', async () => {
    const data: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: {} },
      ],
    };
    const view = await mount(panelMapSpec('mascoma', { track: { key: 'r1', data } }));
    expect(map().sources.get('overlay-track')).toBe(data);
    view.rerender(<Harness spec={panelMapSpec('mascoma')} />);
    expect((map().sources.get('overlay-track') as GeoJSON.FeatureCollection).features).toHaveLength(
      0,
    );
  });

  it('re-applies everything on a theme switch, without framing the lake again', async () => {
    const view = await mount();
    expect(map().fitBounds).toHaveBeenCalledOnce();
    theme.resolvedTheme = 'light';
    view.rerender(<Harness spec={lakeMapSpec('mascoma')} />);
    expect(FakeMap.instances).toHaveLength(2);
    await act(async () => {
      map().fire('load');
    });
    expect(visibility('sub-area-label')).toBe('visible');
    expect(map().fitBounds).not.toHaveBeenCalled();
  });

  it.each([
    ['frames the lake on the next map when one goes on its way there', true, false, 1],
    ['leaves the next map where one that had got there was', false, false, 0],
    ['leaves it, too, where the skater was taking it', true, true, 0],
  ])('%s', async (_, moving, byHand, times) => {
    await mount();
    const first = map();
    first.isMoving = () => moving;
    if (byHand) act(() => first.fire('movestart', { originalEvent: {} }));
    // The graphics go, and come back: a new map, the page's spec the same.
    act(() => first.fire('webglcontextlost', { originalEvent: { isTrusted: false } }));
    await act(async () => first.fire('webglcontextrestored', {}));
    expect(map()).not.toBe(first);
    await act(async () => map().fire('load'));
    expect(map().fitBounds).toHaveBeenCalledTimes(times);
  });

  it('resizes a pane that comes back from hidden', async () => {
    const view = await mount(defineMapSpec({ id: 'hidden', visible: false }));
    view.rerender(<Harness spec={exploreMapSpec()} />);
    expect(map().resize).toHaveBeenCalled();
  });
});

describe('a lake’s cameras', () => {
  const PIN = { lat: 43.61, lng: -72.14 };
  const open = (id?: string) => camsMapSpec('mascoma', undefined, id);
  const wedges = () =>
    (map().sources.get('cam-views') as GeoJSON.FeatureCollection).features.map((f) => f.properties);
  beforeEach(() => {
    results.set('hazards:listForBody', []);
    results.set('lakeCams:listForBody', listOf([camera({ pin: PIN }), OFF]));
  });

  it('are drawn where the server places them, with the way each looks, and counted on the button', async () => {
    const onOpenCams = vi.fn();
    await mount(lakeMapSpec('mascoma'), { onOpenCams });
    expect(wedges()).toEqual([{ id: 'cam1', open: false }]);
    // The one with no place is on no map, and is still one of the lake's two.
    const marks = screen.getAllByRole('button', { name: /^Lake cam:/ });
    expect(marks).toHaveLength(1);
    fireEvent.click(marks[0] as HTMLElement);
    expect(onOpenCams).toHaveBeenLastCalledWith(['cam1']);
    fireEvent.click(screen.getByRole('button', { name: /^Lake cams.*2/ }));
    expect(onOpenCams).toHaveBeenLastCalledWith();
    expect(screen.getByText('Lake cam')).toBeInTheDocument();
  });

  it('open on the lake’s own page from a card that has no viewer', async () => {
    await mount(panelMapSpec('mascoma', { hazardId: 'h1' }));
    fireEvent.click(screen.getByRole('button', { name: /^Lake cam:/ }));
    expect(router.history.push).toHaveBeenCalledWith('/water/mascoma?act=cams&cam=cam1');
  });

  it('open in the bay they were pressed from, and on the tab, where the page has them', async () => {
    onTestFinished(() => {
      router.latestLocation = { pathname: '/', state: {} };
    });
    const fromCard = { ...panelMapSpec('mascoma', { hazardId: 'h1' }) };
    const { unmount } = await mount({
      ...fromCard,
      focus: { bodyId: 'mascoma', subAreaId: 'bay1' },
    });
    const mark = () => screen.getByRole('button', { name: /^Lake cam:/ });
    fireEvent.click(mark());
    expect(router.history.push).toHaveBeenLastCalledWith(
      '/water/mascoma?sub=bay1&act=cams&cam=cam1',
    );
    unmount();
    // Over its imagery, which has no viewer either, the page's own address is what's kept.
    router.latestLocation = {
      pathname: '/water/mascoma',
      searchStr: '?sub=bay1&tab=weather&act=imagery&band=ndsi',
      state: {},
    };
    await mount(fromCard);
    fireEvent.click(mark());
    expect(router.history.push).toHaveBeenLastCalledWith(
      '/water/mascoma?sub=bay1&tab=weather&act=cams&cam=cam1',
    );
  });

  it('change nothing on a lake with none', async () => {
    results.set('lakeCams:listForBody', listOf([]));
    await mount(lakeMapSpec('mascoma'), { onOpenCams: vi.fn() });
    expect(wedges()).toEqual([]);
    expect(screen.queryByText(/lake cam/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /lake cam/i })).toBeNull();
  });

  it('take no press while one is a point being placed', async () => {
    await mount(defineMapSpec({ ...lakeMapSpec('mascoma'), interactions: { click: 'capture' } }));
    expect(screen.queryByRole('button', { name: /lake cam/i })).toBeNull();
    expect(wedges()).toEqual([]);
  });

  it('draw the open one larger', async () => {
    await mount(open('cam1'));
    expect(wedges()).toEqual([{ id: 'cam1', open: true }]);
  });

  describe('opened, and gone through', () => {
    const PAN = { duration: 450 };
    const PLATE = <div data-slot="map-float" data-rect="plate" />;
    /** Each camera's point on a 1000 by 800 map, whose lower left is the plate's: 16 to 544 across, 300 down. */
    const points: Record<number, { x: number; y: number }> = {};
    const fresh = (pinned = true) =>
      listOf([
        camera({ pin: PIN, facing: null }),
        camera({ _id: 'cam2', name: 'The docks', pin: { lat: 43.7, lng: -72.3 }, facing: null }),
        ...(pinned ? [] : [OFF]),
      ]);
    beforeEach(() => {
      points[PIN.lng] = { x: 400, y: 500 };
      points[-72.3] = { x: 800, y: 900 };
      results.set('lakeCams:listForBody', fresh());
      const rects: Record<string, DOMRect> = { plate: new DOMRect(16, 300, 528, 484) };
      const box = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: HTMLElement) {
          if (this.dataset.slot === 'map-canvas') return new DOMRect(0, 0, 1000, 800);
          return rects[this.dataset.rect ?? ''] ?? new DOMRect();
        });
      const project = vi
        .spyOn(FakeMap.prototype, 'project')
        .mockImplementation(([lng]) => points[lng] ?? { x: 500, y: 100 });
      onTestFinished(() => {
        box.mockRestore();
        project.mockRestore();
      });
    });
    const lake = async () => {
      const view = await mount(lakeMapSpec('mascoma'));
      map().fitBounds.mockClear();
      const see = (spec: ReturnType<typeof open>) =>
        view.rerender(<Harness spec={spec} plate={PLATE} />);
      return { ...view, see };
    };
    /** Nothing but a slide: whatever zoom they had, they have. */
    const zoomKept = () => {
      for (const move of [map().fitBounds, map().flyTo, map().jumpTo, map().zoomTo])
        expect(move).not.toHaveBeenCalled();
    };

    it('slides just clear of the plate, once for each, and never touches the zoom', async () => {
      const { see } = await lake();
      see(open('cam1'));
      // To a hundred px right of the plate, which is nearer than over it.
      expect(map().panBy.mock.calls).toEqual([[[-260, 0], PAN]]);
      see(open('cam2'));
      expect(map().panBy).toHaveBeenLastCalledWith([0, 164], PAN);
      see(open('cam1'));
      expect(map().panBy).toHaveBeenCalledTimes(3);
      see(lakeMapSpec('mascoma'));
      expect(map().panBy).toHaveBeenCalledTimes(3);
      zoomKept();
    });

    it('stays put for one that’s clear already, one with no mark, and the list', async () => {
      points[PIN.lng] = { x: 800, y: 300 };
      results.set('lakeCams:listForBody', fresh(false));
      const { see } = await lake();
      for (const spec of [open(), open('cam1'), open(OFF._id)]) see(spec);
      expect(map().panBy).not.toHaveBeenCalled();
      zoomKept();
    });

    it('doesn’t move again by itself: not for a new picture, nor the map’s own rows', async () => {
      const { see } = await lake();
      see(open('cam1'));
      results.set('lakeCams:listForBody', fresh());
      results.set('hazards:listForBody', []);
      see(open('cam1'));
      await act(async () => void vi.advanceTimersByTime(LABEL_CLOCK_MS * 2));
      // Nor when the lake gets another camera.
      results.set('lakeCams:listForBody', fresh(false));
      see(open('cam1'));
      await act(async () => void vi.advanceTimersByTime(LABEL_CLOCK_MS * 2));
      expect(map().panBy).toHaveBeenCalledOnce();
    });

    it('is called off by a wheel turned while the map is on its way', async () => {
      const { see } = await lake();
      map().isMoving = () => true;
      see(open('cam1'));
      act(() => map().fire('wheel', { originalEvent: {} }));
      map().isMoving = () => false;
      act(() => map().fire('moveend'));
      expect(map().panBy).not.toHaveBeenCalled();
    });

    it('waits for a map on its way somewhere, and is called off by a hand on it', async () => {
      const { see } = await lake();
      map().isMoving = () => true;
      see(open('cam1'));
      expect(map().panBy).not.toHaveBeenCalled();
      map().isMoving = () => false;
      act(() => map().fire('moveend'));
      expect(map().panBy).toHaveBeenCalledOnce();
      map().isMoving = () => true;
      see(open('cam2'));
      act(() => map().fire('mousedown', { originalEvent: { target: map().canvas } }));
      map().isMoving = () => false;
      act(() => map().fire('moveend'));
      results.set('lakeCams:listForBody', fresh());
      see(open('cam2'));
      expect(map().panBy).toHaveBeenCalledOnce();
    });

    it('from a link, has the lake’s own frame first', async () => {
      const view = render(<Harness spec={open('cam1')} plate={PLATE} />);
      await act(async () => map().fire('load'));
      expect(map().fitBounds).toHaveBeenCalledOnce();
      expect(map().panBy).toHaveBeenCalledOnce();
      expect(map().fitBounds.mock.invocationCallOrder[0]).toBeLessThan(
        map().panBy.mock.invocationCallOrder[0] as number,
      );
      view.unmount();
    });

    it('on a phone, keeps it over the sheet, whose comings and goings don’t frame the lake again', async () => {
      const sheet = {};
      const cover = (px: number | null) => act(() => useMapCover.getState().set(sheet, px));
      onTestFinished(() => cover(null));
      cover(300);
      const { see } = await lake();
      cover(450);
      // The lake's own sheet growing still frames it: its cameras aren't open yet.
      expect(map().fitBounds).toHaveBeenCalledOnce();
      map().fitBounds.mockClear();
      see(open('cam1'));
      cover(500);
      // To a hundred px over the sheet as it was when the camera opened.
      expect(map().panBy.mock.calls).toEqual([[[0, 266], PAN]]);
      see(lakeMapSpec('mascoma'));
      cover(400);
      zoomKept();
    });

    it('a phone turned on its side is measured as it is now, not as it was', async () => {
      const was = window.matchMedia;
      let turn: () => void = () => {};
      let phone = true;
      window.matchMedia = ((query: string) => ({
        ...was(query),
        get matches() {
          return query === PHONE_QUERY && phone;
        },
        addEventListener: (_: string, f: () => void) => {
          if (query === PHONE_QUERY) turn = f;
        },
        removeEventListener: () => {},
      })) as unknown as typeof window.matchMedia;
      onTestFinished(() => {
        window.matchMedia = was;
      });
      const { see } = await lake();
      see(open('cam1'));
      map().resize.mockClear();
      map().panBy.mockClear();
      points[PIN.lng] = { x: 420, y: 500 };
      phone = false;
      act(() => turn());
      expect(map().panBy).toHaveBeenCalledOnce();
      expect(map().resize.mock.invocationCallOrder[0]).toBeLessThan(
        map().panBy.mock.invocationCallOrder[0] as number,
      );
      zoomKept();
    });

    it('its mark pressed from a card’s page doesn’t frame its lake on the way', async () => {
      const view = await mount(
        panelMapSpec('mascoma', {
          hazardId: 'h1',
          fit: { kind: 'point', key: 'h', lng: 1, lat: 1 },
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Lake cam: Shaker Landing' }));
      map().flyTo.mockClear();
      map().fitBounds.mockClear();
      view.rerender(<Harness spec={lakeMapSpec('mascoma')} plate={PLATE} />);
      view.rerender(<Harness spec={open('cam1')} plate={PLATE} />);
      expect(map().panBy).toHaveBeenCalledOnce();
      zoomKept();
    });
  });
});

describe('data into the map', () => {
  it('fills the water, the hazards and the walk, and hands the rows to the sidebar', async () => {
    await mount();
    expect((map().sources.get('water') as GeoJSON.FeatureCollection).features).toHaveLength(2);
    expect((map().sources.get('hazards') as GeoJSON.FeatureCollection).features).toHaveLength(1);
    expect(useSkaterMapStore.getState().viewportLakes).toHaveLength(2);
    // With the outlines the map holds, for the list's silhouettes.
    const { viewportOutlineOf } = useSkaterMapStore.getState();
    expect(viewportOutlineOf('crystal', 'crystal-1', 'coarse')).toEqual(CRYSTAL.polygon);
  });

  it('reads tiles and the favorites’ rows, never the old viewport read', async () => {
    await mount();
    expect(queryArgs.get('mapTiles:mapTile')).toEqual({ tile: expect.any(Object) });
    expect(queryArgs.get('waterBodyFavorites:mapRowsForUser')).toEqual({});
    // The one water-body read left is the open lake's own.
    expect([...queryArgs.keys()].filter((n) => n.startsWith('waterBodies:'))).toEqual([
      'waterBodies:get',
    ]);
    expect(oneShots.map((c) => c.name)).toContain('mapTiles:mapOutlines');
  });

  it('settles: once every answer is in, the map’s data stops re-rendering (no loop on the real hooks)', async () => {
    await mount(exploreMapSpec());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    const settled = tileRenders;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(tileRenders).toBe(settled);
    expect((map().sources.get('water') as GeoJSON.FeatureCollection).features).toHaveLength(2);
    // Each tile's outlines were asked once, not once a render.
    const tilesAsked = oneShots.filter((c) => c.name === 'mapTiles:mapOutlines');
    expect(new Set(tilesAsked.map((c) => JSON.stringify(c.args))).size).toBe(tilesAsked.length);
  });

  it('draws no shape before its outline lands, labels it meanwhile, and fills it in once it does', async () => {
    let land: (value: unknown) => void = () => undefined;
    results.set('mapTiles:mapOutlines', () => new Promise((resolve) => (land = resolve)));
    await mount(exploreMapSpec());
    // The rows are here, the outlines aren't: no feature, no stand-in shape — the label already
    // sits at its anchor, and the list has its rows (silhouette slots empty).
    expect((map().sources.get('water') as GeoJSON.FeatureCollection).features).toHaveLength(0);
    expect(screen.getByText('Crystal Lake')).toBeInTheDocument();
    expect(useSkaterMapStore.getState().viewportLakes).toHaveLength(2);
    await act(async () => land(outlinesFor('coarse')));
    const water = map().sources.get('water') as GeoJSON.FeatureCollection;
    expect(water.features.map((f) => f.properties?._id)).toEqual(['mascoma', 'crystal']);
    expect(water.features[0]?.geometry).toEqual(MASCOMA.polygon);
  });

  it('draws every lake’s hazards in view, the open lake’s from its own read, and never twice', async () => {
    const viewportHazard = (id: string, waterBodyId: string, lng: number, lat: number) => ({
      _id: id,
      waterBodyId,
      type: 'thin_ice',
      geometryKind: 'polygon',
      geometry: ring(lng, lat, 0.002),
      freshness: 'fresh',
      provisional: false,
    });
    // At the cap: every row it has still draws.
    results.set('hazards:listInViewport', {
      hazards: [
        viewportHazard('h1', 'mascoma', -72.14, 43.61),
        viewportHazard('h9', 'crystal', -72.09, 43.59),
      ],
      truncated: true,
    });
    await mount();
    expect(queryArgs.get('hazards:listInViewport')).toEqual({ viewport: expect.any(Object) });
    // Mascoma's from its own read (h1), Crystal's from the viewport (h9): two, not three.
    expect((map().sources.get('hazards') as GeoJSON.FeatureCollection).features).toHaveLength(2);
    // The region with no lake open: the viewport read alone.
    await mount(exploreMapSpec());
    expect((map().sources.get('hazards') as GeoJSON.FeatureCollection).features).toHaveLength(2);
  });

  it('skips every read while the pane is hidden', async () => {
    await mount(defineMapSpec({ id: 'hidden', visible: false }));
    expect(queryArgs.get('waterBodyFavorites:mapRowsForUser')).toBe('skip');
    expect(queryArgs.has('mapTiles:mapTile')).toBe(false);
    expect(queryArgs.get('hazards:listInViewport')).toBe('skip');
    expect(useSkaterMapStore.getState().viewportLakes).toBeNull();
  });

  it('reads report counts for the labeled bodies only, and draws their labels', async () => {
    await mount();
    expect(queryArgs.get('reports:recentCountsForBodies')).toEqual({ waterBodyIds: ['crystal'] });
    expect(screen.getByText('Crystal Lake')).toBeInTheDocument();
    expect(screen.getByText('1 report · today')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '2 open bounties' })).toBeInTheDocument();
    // The focused lake carries no label: it is the view.
    expect(
      screen.queryByText('Mascoma Lake', { selector: '[data-slot="lake-label-name"]' }),
    ).toBeNull();
  });

  it('re-reads "today" against the clock, so a report from before midnight stops claiming it', async () => {
    const lateEvening = new Date(2026, 1, 16, 23, 30).getTime();
    vi.setSystemTime(lateEvening);
    results.set('reports:recentCountsForBodies', {
      crystal: { count: 1, capped: false, newestSkateEndTime: lateEvening - 30 * 60_000 },
    });
    await mount();
    expect(screen.getByText('1 report · today')).toBeInTheDocument();
    // The canvas outlives the day it mounted on: an hour later it is tomorrow.
    await act(async () => {
      vi.advanceTimersByTime(LABEL_CLOCK_MS * 61);
    });
    const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(lateEvening);
    expect(screen.getByText(`1 report · ${weekday}`)).toBeInTheDocument();
  });

  it('dims bodies the weather filter didn’t match', async () => {
    feedFilters.value = { weather: { kind: 'freeze' } };
    results.set('weatherDiscovery:matchedCells', { cellKeys: [], bayBodyIds: [] });
    results.set('profiles:current', { timezone: 'America/New_York' });
    await mount(exploreMapSpec());
    const props = (map().sources.get('water') as GeoJSON.FeatureCollection).features.map(
      (f) => f.properties?.weatherDimmed,
    );
    expect(props).toEqual([true, true]);
  });

  it('draws the put-in and hazard marks, and opens a hazard from its mark', async () => {
    await mount();
    expect(screen.getByRole('img', { name: 'Put-in: Boat launch' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Hazard: Open water/ }));
    expect(navigate).toHaveBeenCalledWith({
      to: '/hazard/$id',
      params: { id: 'h1' },
      state: { panelSource: 'map' },
    });
  });

  it('a pin on a lake’s page tells its card the way back there, bay and all', async () => {
    router.latestLocation = { pathname: '/water/mascoma', state: {} };
    router.state.resolvedLocation = { pathname: '/water/mascoma' };
    onTestFinished(() => {
      router.latestLocation = { pathname: '/', state: {} };
      router.state.resolvedLocation = { pathname: '/' };
    });
    const lake = { bodyId: 'mascoma', subAreaId: 'bay1' };
    await mount(lakeMapSpec('mascoma', 'bay1'));
    const pin = () => screen.getByRole('button', { name: /Hazard: Open water/ });
    fireEvent.click(pin());
    const state = { panelSource: 'map', panelLake: lake, panelSteps: 1 };
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/hazard/$id',
      params: { id: 'h1' },
      state,
    });
    // Pressed over another card, it's a page further.
    router.latestLocation = { pathname: '/hazard/h2', state };
    fireEvent.click(pin());
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/hazard/$id',
      params: { id: 'h1' },
      state: { ...state, panelSteps: 2 },
    });
    // On the way to another lake, whose page isn't drawn: the map's focus is still on this one.
    router.latestLocation = { pathname: '/water/crystal', state: {} };
    fireEvent.click(pin());
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/hazard/$id',
      params: { id: 'h1' },
      state: { panelSource: 'map' },
    });
    // Its own card is up: pressing it again opens nothing.
    navigate.mockClear();
    router.latestLocation = { pathname: '/hazard/h1', state };
    fireEvent.click(pin());
    expect(navigate).not.toHaveBeenCalled();
  });

  it('draws the lake’s tracks as hexagons once the viewer turns them on, each skate by its age (D488)', async () => {
    useSkaterMapStore.setState({ layers: { ...DEFAULT_MAP_LAYERS, tracks: true } });
    const path = (lat: number) => ({
      type: 'LineString' as const,
      coordinates: [
        [-72.145, lat],
        [-72.135, lat],
      ],
    });
    const DAY = 24 * 60 * 60 * 1000;
    const track = (activityId: string, lat: number, age: number, opacity: number) => ({
      activityId,
      path: path(lat),
      startTime: Date.now() - age,
      opacity,
      clipped: false,
    });
    results.set('gpsActivities:listTracksForBody', {
      tracks: [
        // Fresh, and two of them on one route: the filled step, whatever the server said.
        track('a', 43.605, DAY, 0.1),
        track('b', 43.605, DAY, 0.1),
        // Six days old and alone: the ring.
        track('c', 43.612, 6 * DAY, 1),
        // Aged out since the server answered: gone at this map's clock.
        track('d', 43.616, 11 * DAY, 1),
        // Off the lake's water (it ends at 43.62): never drawn there.
        track('e', 43.63, DAY, 1),
      ],
      truncated: 0,
    });
    await mount();
    for (const id of TRACK_MARK_LAYERS) expect(visibility(id)).toBe('visible');
    const marks = map().sources.get('tracks') as GeoJSON.FeatureCollection<GeoJSON.Polygon>;
    expect(marks.features.every((f) => f.geometry.type === 'Polygon')).toBe(true);
    const latOf = (f: GeoJSON.Feature<GeoJSON.Polygon>) =>
      (f.geometry.coordinates[0] ?? []).slice(0, 6).reduce((sum, c) => sum + (c[1] as number), 0) /
      6;
    // The finest lattice, whose cells are the ones each skate ran through.
    const stepsNear = (lat: number) =>
      new Set(
        marks.features
          .filter((f) => f.properties?.level === 0 && Math.abs(latOf(f) - lat) < 0.0001)
          .map((f) => f.properties?.step),
      );
    expect([...stepsNear(43.605)]).toEqual([2]);
    expect([...stepsNear(43.612)]).toEqual([1]);
    expect(stepsNear(43.616).size).toBe(0);
    // Nothing off the water, not even a corner.
    expect(
      marks.features.every((f) =>
        (f.geometry.coordinates[0] ?? []).every((c) => (c[1] as number) <= 43.62),
      ),
    ).toBe(true);
    expect(screen.getByRole('list', { name: 'Map key' })).toHaveTextContent('Recent tracks');
  });

  it('draws no tracks until it has the lake’s outline, never marks over the shore', async () => {
    useSkaterMapStore.setState({ layers: { ...DEFAULT_MAP_LAYERS, tracks: true } });
    results.set('gpsActivities:listTracksForBody', {
      tracks: [
        {
          activityId: 'a',
          path: {
            type: 'LineString',
            coordinates: [
              [-72.145, 43.605],
              [-72.135, 43.605],
            ],
          },
          startTime: Date.now(),
          opacity: 1,
          clipped: false,
        },
      ],
      truncated: 0,
    });
    // Neither the lake's own read nor an outline in the tile: nothing to keep the marks on.
    results.delete('waterBodies:get');
    results.set('mapTiles:mapOutlines', { lod: 'coarse', outlines: [], alone: [] });
    await mount();
    const marks = map().sources.get('tracks') as GeoJSON.FeatureCollection | undefined;
    expect(marks?.features ?? []).toEqual([]);
  });

  it('keeps labels out from under the dock', async () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        // The dock measures as covering the whole pane; everything else is jsdom's zero box.
        const width = this.getAttribute('data-slot') === 'map-dock' ? 1000 : 0;
        return {
          left: 0,
          top: 0,
          right: 1000,
          bottom: 800,
          width,
          height: 800,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });
    await mount(exploreMapSpec());
    const label = screen
      .getByText('Crystal Lake')
      .closest('[data-slot="lake-label"]') as HTMLElement;
    expect(label.style.visibility).toBe('hidden');
    rect.mockRestore();
  });

  it('goes to a mark a key went to, clear of the key along the foot', async () => {
    let over = '';
    // One thing over the mark's own place, and everything else jsdom's zero box.
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const at = map().project([-72.14, 43.61]);
        return this.getAttribute('data-slot') === over
          ? new DOMRect(at.x - 20, at.y - 20, 300, 40)
          : new DOMRect();
      });
    onTestFinished(() => rect.mockRestore());
    await mount();
    const mark = await screen.findByRole('button', { name: /^Hazard: / });
    const goTo = () => {
      map().panBy.mockClear();
      fireEvent.keyDown(document.body, { key: 'Tab' });
      act(() => mark.blur());
      act(() => mark.focus());
      return map().panBy.mock.calls.length;
    };
    expect(goTo()).toBe(0);
    over = 'map-key';
    expect(goTo()).toBe(1);
  });

  describe('a hazard opened from a report', () => {
    const opened = (over = {}) =>
      panelMapSpec('mascoma', { hazardId: 'h1', reveal: true, ...over });
    const NO_PHOTOS = { type: 'FeatureCollection' as const, features: [] };
    const at = (x: number, y: number) =>
      vi.spyOn(map(), 'project').mockReturnValue({ x, y } as never);

    it('is gone to once where it’s off the map, and a pan after that is left alone', async () => {
      const { rerender } = await mount();
      at(1400, 400);
      rerender(<Harness spec={opened()} />);
      expect(map().panBy).toHaveBeenCalledExactlyOnceWith([440, 0]);
      rerender(<Harness spec={opened({ photos: { key: 'p', data: NO_PHOTOS } })} />);
      expect(map().panBy).toHaveBeenCalledOnce();
      // Opened again, it's asked for again.
      rerender(<Harness spec={lakeMapSpec('mascoma')} />);
      rerender(<Harness spec={opened()} />);
      expect(map().panBy).toHaveBeenCalledTimes(2);
    });

    it('moves nothing where it can be seen', async () => {
      const { rerender } = await mount();
      at(500, 400);
      rerender(<Harness spec={opened()} />);
      expect(map().panBy).not.toHaveBeenCalled();
      expect(map().fitBounds).toHaveBeenCalledOnce();
    });

    it('is shown again where its card’s sheet grows over it, unless somebody has moved the map', async () => {
      const { rerender } = await mount();
      const sheet = (px: number | null) => act(() => useMapCover.getState().set(rerender, px));
      const box = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        // Nothing but the sheet lies over the map.
        .mockImplementation(function (this: HTMLElement) {
          const pane = this.dataset.slot === 'map-canvas';
          return pane ? new DOMRect(0, 0, 1000, 800) : new DOMRect();
        });
      onTestFinished(() => {
        box.mockRestore();
        sheet(null);
      });
      sheet(300);
      at(500, 400);
      rerender(<Harness spec={opened({ fit: null })} />);
      expect(map().panBy).not.toHaveBeenCalled();
      sheet(600);
      expect(map().panBy).toHaveBeenCalledOnce();
      act(() => map().fire('movestart', { originalEvent: {} }));
      sheet(700);
      expect(map().panBy).toHaveBeenCalledOnce();
    });

    it('leaves a map that somebody moved before the hazards were in', async () => {
      const hazards = results.get('hazards:listForBody');
      results.set('hazards:listForBody', undefined);
      const { rerender } = await mount();
      at(1400, 400);
      rerender(<Harness spec={opened()} />);
      act(() => map().fire('movestart', { originalEvent: {} }));
      results.set('hazards:listForBody', hazards);
      rerender(<Harness spec={opened({ photos: { key: 'p', data: NO_PHOTOS } })} />);
      expect(map().panBy).not.toHaveBeenCalled();
    });

    it.each(['wheel', 'mousedown', 'touchstart'])(
      'leaves a map that somebody takes over while it’s still on its way, by %s',
      async (hold) => {
        const { rerender } = await mount();
        at(1400, 400);
        const moving = vi.spyOn(map(), 'isMoving').mockReturnValue(true);
        rerender(<Harness spec={opened()} />);
        // MapLibre says it has heard it, and then stops the map for it.
        const originalEvent = { target: null, deltaX: 0, deltaY: 1, detail: 1, touches: [{}] };
        act(() => map().fire(hold, { originalEvent, preventDefault: () => {} }));
        moving.mockReturnValue(false);
        act(() => map().fire('moveend'));
        // Nor once what's in the new view has been read.
        results.set('hazards:listForBody', [
          ...(results.get('hazards:listForBody') as Record<string, unknown>[]),
        ]);
        rerender(<Harness spec={opened({ photos: { key: 'p', data: NO_PHOTOS } })} />);
        expect(map().panBy).not.toHaveBeenCalled();
      },
    );

    it('leaves a map moved while its card was still loading, by the map’s own buttons too', async () => {
      for (const moves of [
        () => map().fire('movestart', { originalEvent: {} }),
        () => fireEvent.click(screen.getByRole('button', { name: 'Zoom in' })),
      ]) {
        // The card says which hazard only once it's read.
        const { rerender, unmount } = await mount();
        at(1400, 400);
        act(moves);
        rerender(<Harness spec={opened()} />);
        expect(map().panBy).not.toHaveBeenCalled();
        unmount();
      }
    });

    it.each([
      ['panned', () => map().fire('movestart', { originalEvent: {} })],
      ['zoomed', () => fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))],
    ])(
      'is gone to on a map %s before it was pressed: each press is asked afresh',
      async (_how, moves) => {
        router.latestLocation = { pathname: '/water/mascoma', state: {} };
        onTestFinished(() => {
          router.latestLocation = { pathname: '/', state: {} };
        });
        const { rerender } = await mount();
        const press = (id: string, x: number) => {
          at(x, 400);
          router.latestLocation = {
            pathname: `/hazard/${id}`,
            state: { panelSource: 'water_body' },
          };
          rerender(<Harness spec={opened({ hazardId: id })} />);
        };
        const back = () => {
          router.latestLocation = { pathname: '/water/mascoma', state: {} };
          rerender(<Harness spec={lakeMapSpec('mascoma')} />);
        };
        act(moves);
        press('h1', 1400);
        expect(map().panBy).toHaveBeenCalledOnce();
        // The same one, after moving off it again.
        back();
        act(moves);
        press('h1', 1400);
        expect(map().panBy).toHaveBeenCalledTimes(2);
        // And never where it can be seen as the map was left.
        back();
        act(moves);
        press('h1', 500);
        expect(map().panBy).toHaveBeenCalledTimes(2);
      },
    );

    it('waits for the page’s own frame', async () => {
      const order: string[] = [];
      const spec = opened();
      render(<Harness spec={spec} />);
      map().fitBounds.mockImplementation(() => order.push('frame'));
      map().panBy.mockImplementation(() => order.push('mark'));
      at(1400, 400);
      await act(async () => map().fire('load'));
      expect(order).toEqual(['frame', 'mark']);
    });
  });

  describe('a report that goes in to its part of the lake', () => {
    const near = (key: string, over = {}) =>
      panelMapSpec('mascoma', {
        fit: {
          kind: 'bounds',
          key,
          bounds: [
            [-72.15, 43.6],
            [-72.145, 43.605],
          ],
        },
        ...over,
      });
    const home = () => lakeMapSpec('mascoma');
    /** Somebody moves the map to `zoom`. */
    const go = (zoom: number) => {
      map().zoom = zoom;
      act(() => map().fire('moveend'));
    };

    it('goes back to the view its lake was left at, past any report opened after it', async () => {
      const { rerender } = await mount();
      go(13.5);
      rerender(<Harness spec={near('a')} />);
      go(15);
      rerender(<Harness spec={near('b')} />);
      expect(map().fitBounds).toHaveBeenCalledTimes(3);
      rerender(<Harness spec={home()} />);
      expect(map().flyTo).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ center: [-72.1, 43.6], zoom: 13.5 }),
      );
      expect(map().fitBounds).toHaveBeenCalledTimes(3);
    });

    it('goes to the whole lake where nobody had been on its map, or it was still on its way there', async () => {
      const linked = await mount(near('a'));
      linked.rerender(<Harness spec={home()} />);
      expect(map().flyTo).not.toHaveBeenCalled();
      expect(map().fitBounds).toHaveBeenCalledTimes(2);
      linked.unmount();

      const { rerender } = await mount();
      vi.spyOn(map(), 'isMoving').mockReturnValue(true);
      rerender(<Harness spec={near('a')} />);
      rerender(<Harness spec={home()} />);
      expect(map().flyTo).not.toHaveBeenCalled();
      expect(map().fitBounds).toHaveBeenCalledTimes(3);
    });

    it('goes to the lake over a phone’s sheet, and to another lake it’s closed to', async () => {
      const sheet = {};
      act(() => useMapCover.getState().set(sheet, 400));
      const phone = await mount();
      phone.rerender(<Harness spec={near('a')} />);
      phone.rerender(<Harness spec={home()} />);
      expect(map().flyTo).not.toHaveBeenCalled();
      phone.unmount();
      act(() => useMapCover.getState().set(sheet, null));

      const { rerender } = await mount();
      rerender(<Harness spec={near('a')} />);
      results.set('waterBodies:get', { available: true, body: CRYSTAL });
      rerender(<Harness spec={lakeMapSpec('crystal')} />);
      expect(map().flyTo).not.toHaveBeenCalled();
      expect(map().fitBounds).toHaveBeenCalledTimes(3);
    });

    it('says it’s loading until its lake is drawn, and never of its hazards before', async () => {
      const WORDS = 'No known hazards on this lake. That does not mean the ice is safe.';
      let land: (value: unknown) => void = () => undefined;
      results.set('mapTiles:mapOutlines', () => new Promise((resolve) => (land = resolve)));
      const report = near('a', { countsHazards: true, hazardWords: WORDS });
      const { rerender } = render(<Harness spec={report} />);
      const says = () =>
        document
          .querySelector('[data-slot="map-hazard-words"]')
          // As it's read: the spaces that keep a "not" with its "safe" are spaces.
          ?.textContent.replaceAll('\u00A0', ' ') ?? null;
      expect(says()).toBe(LOADING_MAP);
      await act(async () => map().fire('load'));
      expect(says()).toBe(LOADING_MAP);
      await act(async () => land(outlinesFor('coarse')));
      expect(says()).toBe(WORDS);
      // Panned off it, it isn't loading again.
      results.set('mapTiles:mapTile', { rows: [rowOf(CRYSTAL)], truncated: false });
      results.set('waterBodyFavorites:mapRowsForUser', []);
      rerender(<Harness spec={near('a', { countsHazards: true, hazardWords: WORDS })} />);
      expect(says()).toBe(WORDS);
      // And a page with its own words for it says nothing here.
      rerender(<Harness spec={home()} />);
      expect(says()).toBeNull();
    });

    it('on a phone says only that it’s loading, and then gives its marks the room back', async () => {
      onTestFinished(stubPhone());
      const sheet = {};
      act(() => useMapCover.getState().set(sheet, 300));
      // The words lie over every name while they're there.
      const rect = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: HTMLElement) {
          const over = ['map-canvas', 'map-legend'].includes(this.dataset.slot ?? '');
          return over ? new DOMRect(0, 0, 1000, 800) : new DOMRect();
        });
      onTestFinished(() => {
        rect.mockRestore();
        act(() => useMapCover.getState().set(sheet, null));
      });
      let land: (value: unknown) => void = () => undefined;
      results.set('mapTiles:mapOutlines', () => new Promise((resolve) => (land = resolve)));
      await mount(near('a', { countsHazards: true, hazardWords: 'None on this lake.' }));
      const box = () => document.querySelector('[data-slot="map-foot-controls"]');
      const name = () =>
        screen.getByText('Crystal Lake').closest<HTMLElement>('[data-slot="lake-label"]');
      expect(box()).toHaveTextContent(LOADING_MAP);
      expect(name()?.style.visibility).toBe('hidden');
      await act(async () => land(outlinesFor('coarse')));
      expect(box()).toBeNull();
      expect(name()?.style.visibility).toBe('');
      // It was framed for the sheet, the key and the credits alone.
      expect(map().fitBounds.mock.lastCall?.[1]).toMatchObject({ padding: fitPaddingFor(300) });
    });

    it('on a phone says whose track it is in the key along its foot, and that its ends are hidden', async () => {
      const line = {
        type: 'LineString' as const,
        coordinates: [
          [-72.14, 43.61],
          [-72.13, 43.61],
        ],
      };
      const report = near('a', {
        trackKey: { title: 'Jae’s track · ends hidden' },
        track: {
          key: 't1',
          data: {
            type: 'FeatureCollection' as const,
            features: [{ type: 'Feature' as const, properties: {}, geometry: line }],
          },
        },
      });
      const entry = () => document.querySelector('[data-slot="map-key"] [data-key="track"]');
      const beside = await mount(report);
      expect(entry()).toHaveTextContent(/^Track$/);
      beside.unmount();
      onTestFinished(stubPhone());
      await mount(report);
      expect(entry()).toHaveTextContent(/^Jae’s track · ends hidden$/);
      expect(entry()?.querySelector('span')).toHaveClass(personNameClass);
    });

    describe('with the lake’s hazards all outside it', () => {
      const SAYS = '1 known hazard is outside this view';
      const key = () => document.querySelector('[data-slot="map-overlay"]') ?? document.body;
      /** The map shows the two hundredths of a degree south and east of here. */
      const at = (lng: number, lat: number) => {
        vi.spyOn(map(), 'unproject').mockImplementation(([x, y]) => ({
          lng: lng + x / 50_000,
          lat: lat - y / 50_000,
        }));
        act(() => map().fire('moveend'));
      };

      it('says how many there are, as its picture does, until one is in view', async () => {
        const [h1] = results.get('hazards:listForBody') as object[];
        results.set('hazards:listForBody', [{ ...h1, waterBodyId: 'mascoma' }]);
        const { rerender } = await mount(near('a', { countsHazards: true }));
        expect(key()).not.toHaveTextContent('outside this view');
        at(-72.2, 43.58);
        expect(key()).toHaveTextContent(SAYS);
        // A corner of what it covers is enough: its mark needn't be.
        at(-72.1385, 43.6115);
        expect(key()).not.toHaveTextContent('outside this view');
        at(-72.2, 43.58);
        expect(key()).toHaveTextContent(SAYS);
        // The lake's own page says how many it has beside the map.
        rerender(<Harness spec={home()} />);
        expect(key()).not.toHaveTextContent('outside this view');
      });

      it('counts none of another lake’s, and says nothing over what the report says', async () => {
        results.set('hazards:listForBody', []);
        const none = near('a', { countsHazards: true, hazardWords: 'None on this lake.' });
        await mount(none);
        at(-72.2, 43.58);
        expect(key()).not.toHaveTextContent('outside this view');
        expect(key()).toHaveTextContent('None on this lake.');
      });
    });
  });

  it('hides the put-ins with their switch, and their key with them', async () => {
    useSkaterMapStore.setState({ layers: { ...DEFAULT_MAP_LAYERS, putIns: false } });
    await mount();
    expect(screen.queryByRole('img', { name: /Put-in/ })).toBeNull();
    expect(screen.getByRole('list', { name: 'Map key' })).not.toHaveTextContent('Put-in');
  });

  it('keys the marks it draws along its foot', async () => {
    await mount();
    const key = screen.getByRole('list', { name: 'Map key' });
    expect(key).toHaveTextContent('Put-in');
    expect(key).toHaveTextContent('Hazard');
    expect(key).not.toHaveTextContent('Track');
  });

  it('keys a track a view draws over the lake', async () => {
    const spec = lakeMapSpec('mascoma');
    await mount({
      ...spec,
      overlays: {
        ...spec.overlays,
        track: {
          key: 't1',
          data: {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {},
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [-72.14, 43.61],
                    [-72.13, 43.61],
                  ],
                },
              },
            ],
          },
        },
      },
    });
    const key = screen.getByRole('list', { name: 'Map key' });
    expect(key).toHaveTextContent('Track');
    // One report's line is a line, not the community marks.
    expect(key).not.toHaveTextContent('Recent tracks');
  });

  it('shows the hover both ways', async () => {
    await mount();
    act(() => useSkaterMapStore.getState().setHoveredBodyId('crystal'));
    expect(map().layers.get('water-hover')?.filter).toEqual(['==', ['get', '_id'], 'crystal']);
    act(() =>
      map().layerHandlers.get('mousemove:water-fill')?.({
        originalEvent: { target: map().canvas },
        features: [{ properties: { _id: 'mascoma' } }],
      }),
    );
    expect(useSkaterMapStore.getState().hoveredBodyId).toBe('mascoma');
    expect(map().canvas.style.cursor).toBe('pointer');
    const over = (target: Element, features: unknown[]) =>
      act(() =>
        map().layerHandlers.get('mousemove:water-fill')?.({ originalEvent: { target }, features }),
      );
    over(map().canvas, []);
    expect(useSkaterMapStore.getState().hoveredBodyId).toBeNull();
    // Pointing at a control isn't pointing at the lake under it.
    over(screen.getByRole('button', { name: 'Zoom in' }), [{ properties: { _id: 'mascoma' } }]);
    expect(useSkaterMapStore.getState().hoveredBodyId).toBeNull();
    act(() => map().layerHandlers.get('mouseleave:water-fill')?.());
    expect(map().canvas.style.cursor).toBe('');
  });
});

describe('depth', () => {
  it('filters the contours to the lake, fades them in once readable, and passes the credit on', async () => {
    await mount();
    expect(map().layers.get(CONTOUR_LAYER_ID)?.filter).toEqual([
      '==',
      ['get', 'bodyId'],
      'way/123',
    ]);
    expect(map().layers.get(CONTOUR_LAYER_ID)?.paint['line-opacity']).toBe(0);
    map().sourceFeatures = [
      {
        properties: {
          bodyId: 'way/123',
          depthFt: 30,
          agency: 'NH GRANIT',
          state: 'NH',
          lane: 'surveyed',
          intervalFt: 10,
        },
      },
    ];
    act(() => map().fire('sourcedata', { sourceId: 'roads' }));
    expect(map().layers.get(CONTOUR_LAYER_ID)?.paint['line-opacity']).toBe(0);
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(map().layers.get(CONTOUR_LAYER_ID)?.paint['line-opacity']).toBe(0.75);
    expect(useSkaterMapStore.getState().contourCredit).toBeTruthy();
    // The lake takes the shallow band's fill under its rings, and the legend shows.
    expect(JSON.stringify(map().layers.get('water-fill')?.paint['fill-color'])).toContain(
      'mascoma',
    );
    expect(screen.getByRole('img', { name: /Depth bands/ })).toBeInTheDocument();
  });

  /** One credit surface: the contours' credit is the map chip's, only while their lines are drawn. */
  it('hands the contours’ credit to the map chip while drawn, and takes it back after', async () => {
    const line = (agency: string, lane = 'surveyed') => ({
      properties: { bodyId: 'way/123', depthFt: 10, agency, lane, intervalFt: 5 },
    });
    const view = await mount();
    expect(chipCredit()).toBeUndefined();
    // Bands alone credit nobody.
    map().bandFeatures = [band(0)];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(chipCredit()).toBeUndefined();
    map().sourceFeatures = [line('NH GRANIT')];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(chipCredit()).toMatch(/^5 ft contours, surveyed by .*NH GRANIT/);
    // Another provider's lines in view: the credit is replaced, not added to.
    map().sourceFeatures = [line('VCGI / NOAA', 'interpolated')];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(chipCredit()).toMatch(/^5 ft contours, interpolated by us from published soundings\. /);
    expect(chipCredit()).not.toMatch(/NH GRANIT|surveyed/);
    // Depth off: no contours drawn, no credit.
    act(() => useSkaterMapStore.getState().toggleLayer('depth'));
    expect(chipCredit()).toBeUndefined();
    // Off the lake, the same.
    act(() => useSkaterMapStore.getState().toggleLayer('depth'));
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(chipCredit()).toBeTruthy();
    view.rerender(<Harness spec={exploreMapSpec()} />);
    expect(chipCredit()).toBeUndefined();
  });

  it('stands the contours and the band fills down with the imagery on (D81)', async () => {
    useSkaterMapStore.setState({ layers: { ...DEFAULT_MAP_LAYERS, imagery: true } });
    await mount();
    map().bandFeatures = [band(0), band(2)];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    for (const id of [CONTOUR_LAYER_ID, BANDS_LAYER_ID]) {
      expect(visibility(id)).toBe('none');
      expect(map().layers.get(id)?.filter).toEqual(NO_LAKE);
    }
    expect(map().layers.get(BANDS_LAYER_ID)?.paint['fill-opacity']).toBe(0);
  });

  it('stands the lake’s water fill down under the picture, and brings it back after', async () => {
    const fillUnder = () => {
      const opacity = map().layers.get('water-fill')?.paint['fill-opacity'] as unknown[];
      return opacity[1] as unknown[];
    };
    useSkaterMapStore.setState({ layers: { ...DEFAULT_MAP_LAYERS, imagery: true } });
    await mount();
    expect(fillUnder().slice(0, 3)).toEqual(['case', ['==', ['get', '_id'], 'mascoma'], 0]);
    act(() => useSkaterMapStore.setState({ layers: { ...DEFAULT_MAP_LAYERS, imagery: false } }));
    expect(fillUnder().slice(0, 3)).toEqual(['case', ['==', ['get', '_id'], ''], 0]);
  });

  it('keeps the hazard marks on over the picture, and fades only the one under the mouse', async () => {
    useSkaterMapStore.setState({ layers: { ...DEFAULT_MAP_LAYERS, imagery: true } });
    await mount();
    const mark = screen.getByRole('button', { name: /Hazard: Open water/ });
    expect(mark).not.toHaveAttribute('data-peek');
    fireEvent.pointerEnter(mark, { pointerType: 'mouse' });
    expect(mark).toHaveAttribute('data-peek');
    act(() => useSkaterMapStore.setState({ layers: { ...DEFAULT_MAP_LAYERS, imagery: false } }));
    expect(mark).not.toHaveAttribute('data-peek');
  });
});

const NO_LAKE = ['==', ['literal', true], ['literal', false]];
// Mascoma's shape (BANDS.md): contoured every 10 ft, so no band 1, and the deepest open-ended.
const MASCOMA_BANDS: Record<number, { minDepthFt: number; maxDepthFt?: number }> = {
  0: { minDepthFt: 0, maxDepthFt: 10 },
  2: { minDepthFt: 10, maxDepthFt: 20 },
  3: { minDepthFt: 20, maxDepthFt: 30 },
  6: { minDepthFt: 70 },
};
const band = (bandIndex: number) => ({
  properties: { bodyId: 'way/123', bandIndex, lane: 'surveyed', ...MASCOMA_BANDS[bandIndex] },
});

describe('depth bands (B03 §2)', () => {
  const opacity = () => map().layers.get(BANDS_LAYER_ID)?.paint['fill-opacity'];

  it('adds the band fills on the water, under the contour lines', async () => {
    await mount();
    const ids = [...map().layers.keys()];
    expect(ids.indexOf(BANDS_LAYER_ID)).toBeGreaterThan(ids.indexOf('water-fill'));
    expect(ids.indexOf(BANDS_LAYER_ID)).toBeLessThan(ids.indexOf(CONTOUR_LAYER_ID));
    // The lines' archive, not a second one.
    expect([...map().sources.keys()].filter((id) => id.startsWith('bathymetry'))).toEqual([
      'bathymetry',
    ]);
  });

  it('filters the bands to the lake on the contours’ key and fades them in once readable', async () => {
    await mount();
    expect(visibility(BANDS_LAYER_ID)).toBe('visible');
    expect(map().layers.get(BANDS_LAYER_ID)?.filter).toEqual(['==', ['get', 'bodyId'], 'way/123']);
    expect(opacity()).toBe(0);
    expect(screen.queryByRole('img', { name: /Depth bands/ })).not.toBeInTheDocument();
    map().bandFeatures = [band(0), band(2), band(6), band(0)];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(opacity()).toBe(1);
    // Bands alone are depth on screen: the shallow ground under them, and the legend.
    expect(JSON.stringify(map().layers.get('water-fill')?.paint['fill-color'])).toContain(
      'mascoma',
    );
    // The legend reads the lake's real band depths, once per band however many tiles it spans.
    expect(
      screen.getByRole('img', { name: 'Depth bands: 0–10 ft, 10–20 ft, 70+ ft' }),
    ).toBeInTheDocument();
    // Polygons carry no agency, so they credit nobody rather than inventing one.
    expect(useSkaterMapStore.getState().contourCredit).toBeNull();
  });

  it('stays drawn, and the camera put, while a card opened from the lake loads, and on its way back', async () => {
    // As the app has it: one canvas for good, and the views swapping beside it, a card in its column
    // (which draws it one commit after the lake's page has gone).
    const Lake = () => {
      useMapSpec(lakeMapSpec('mascoma'));
      return null;
    };
    const Card = ({ loaded }: { loaded: boolean }) => {
      const loading = usePanelLoadingSpec();
      useMapSpec(loaded ? panelMapSpec('mascoma', { hazardId: 'h1' }) : loading);
      return null;
    };
    const page = (view: ReactNode) => (
      <>
        <SkaterMapCanvas />
        {view}
      </>
    );
    const view = render(page(<Lake />));
    await act(async () => {
      map().fire('load');
    });
    map().bandFeatures = [band(0), band(2)];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(opacity()).toBe(1);
    expect(map().fitBounds).toHaveBeenCalledOnce();

    const painted = vi.spyOn(map(), 'setPaintProperty');
    const switched = vi.spyOn(map(), 'setLayoutProperty');
    const legend = () => screen.queryByRole('img', { name: /Depth bands/ });
    for (const step of ['loading', 'loaded', 'back'] as const) {
      view.rerender(
        page(
          step === 'back' ? (
            <Lake />
          ) : (
            <PanelColumn>
              <Card loaded={step === 'loaded'} />
            </PanelColumn>
          ),
        ),
      );
      expect(map().layers.get('water-selected')?.filter).toEqual(['==', ['get', '_id'], 'mascoma']);
      expect(legend()).toBeInTheDocument();
    }
    expect(painted).not.toHaveBeenCalled();
    expect(switched).not.toHaveBeenCalled();
    expect(map().fitBounds).toHaveBeenCalledOnce();
  });

  it('stays drawn and framed as a merged lake goes from its old link’s id to its survivor’s', async () => {
    // Read by the old id, which answers with the survivor; the survivor's own read isn't back yet.
    results.set('waterBodies:get', (args: { waterBodyId: string }) =>
      args.waterBodyId === 'old' ? { available: true, body: MASCOMA } : undefined,
    );
    const view = await mount(lakeMapSpec('old'));
    map().bandFeatures = [band(0), band(2)];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(opacity()).toBe(1);
    const painted = vi.spyOn(map(), 'setPaintProperty');
    view.rerender(<Harness spec={lakeMapSpec('mascoma')} />);
    view.rerender(<Harness spec={panelMapSpec('mascoma', { hazardId: 'h1' })} />);
    expect(painted).not.toHaveBeenCalled();
    expect(map().fitBounds).toHaveBeenCalledOnce();
    expect(map().layers.get('water-selected')?.filter).toEqual(['==', ['get', '_id'], 'mascoma']);
  });

  it('ignores other sources’ data', async () => {
    await mount();
    map().bandFeatures = [band(0)];
    act(() => map().fire('sourcedata', { sourceId: 'water' }));
    expect(opacity()).toBe(0);
  });

  it('credits the lines’ agency, never the bands’', async () => {
    await mount();
    map().bandFeatures = [band(2)];
    map().sourceFeatures = [
      { properties: { bodyId: 'way/123', depthFt: 10, agency: 'NH GRANIT', lane: 'surveyed' } },
    ];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(useSkaterMapStore.getState().contourCredit).toContain('NH GRANIT');
    expect(opacity()).toBe(1);
  });

  it('keeps today’s look for a lake without band polygons: the shallow fill under its lines', async () => {
    await mount();
    map().sourceFeatures = [{ properties: { bodyId: 'way/123', depthFt: 5 } }];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(opacity()).toBe(0);
    expect(map().layers.get(CONTOUR_LAYER_ID)?.paint['line-opacity']).toBe(0.75);
    expect(JSON.stringify(map().layers.get('water-fill')?.paint['fill-color'])).toContain(
      'mascoma',
    );
  });

  it('takes the bands away with the Depth switch, and brings them back', async () => {
    await mount();
    map().bandFeatures = [band(0), band(2)];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(opacity()).toBe(1);
    act(() => useSkaterMapStore.getState().toggleLayer('depth'));
    expect(visibility(BANDS_LAYER_ID)).toBe('none');
    expect(map().layers.get(BANDS_LAYER_ID)?.filter).toEqual(NO_LAKE);
    expect(opacity()).toBe(0);
    expect(JSON.stringify(map().layers.get('water-fill')?.paint['fill-color'])).not.toContain(
      'mascoma',
    );
    expect(screen.queryByRole('img', { name: /Depth bands/ })).not.toBeInTheDocument();
    act(() => useSkaterMapStore.getState().toggleLayer('depth'));
    expect(visibility(BANDS_LAYER_ID)).toBe('visible');
    expect(opacity()).toBe(1);
  });

  it('draws no bands off a lake: the region map has none', async () => {
    await mount(exploreMapSpec());
    expect(map().layers.get(BANDS_LAYER_ID)?.filter).toEqual(NO_LAKE);
    expect(opacity()).toBe(0);
  });
});

describe('clicks', () => {
  const click = (hits: unknown[]) => {
    map().rendered = hits;
    act(() => map().fire('click', { point: { x: 1, y: 1 }, lngLat: { lng: -72.2, lat: 43.7 } }));
  };

  describe('from a finger', () => {
    const wasMedia = window.matchMedia;
    beforeEach(() => {
      window.matchMedia = ((query: string) => ({
        ...wasMedia(query),
        matches: query === '(pointer: coarse)',
      })) as typeof window.matchMedia;
    });
    afterEach(() => {
      window.matchMedia = wasMedia;
    });
    /** Nothing under the press itself; `around` is what the box about it holds. */
    const beside = (around: unknown[], point = { x: 460, y: 190 }) => {
      vi.spyOn(map(), 'queryRenderedFeatures').mockImplementation(((at: unknown) =>
        Array.isArray(at) ? around : []) as never);
      act(() =>
        // On `project`'s scale the pond below ends at (450, 200).
        map().fire('click', { point, lngLat: { lng: -72.08, lat: 43.62 } }),
      );
    };
    const POND = {
      layer: { id: 'water-fill' },
      source: 'water',
      properties: { _id: 'pond' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-72.12, 43.6],
            [-72.1, 43.6],
            [-72.1, 43.64],
            [-72.12, 43.64],
            [-72.12, 43.6],
          ],
        ],
      },
    };

    it('that landed just beside a pond opens it', async () => {
      await mount();
      beside([POND]);
      expect(navigate).toHaveBeenLastCalledWith({ to: '/water/$id', params: { id: 'pond' } });
    });

    /** On water we don't list, with the pond 10 px off; `land` is where the way there is dry. */
    const onUnlisted = (land: (x: number) => boolean) => {
      const water = { source: 'protomaps', sourceLayer: 'water', layer: { id: 'water' } };
      vi.spyOn(map(), 'queryRenderedFeatures').mockImplementation(((at: unknown) => {
        if (!Array.isArray(at)) return [water];
        if (Array.isArray(at[0])) return [POND];
        return land(at[0] as number) ? [] : [water];
      }) as never);
      act(() =>
        map().fire('click', { point: { x: 460, y: 190 }, lngLat: { lng: -72.08, lat: 43.62 } }),
      );
    };

    it('means the water it landed on, listed or not, over a lake across some land', async () => {
      await mount(exploreMapSpec());
      navigate.mockClear();
      onUnlisted((x) => x < 456 && x > 452);
      expect(navigate).not.toHaveBeenCalled();
      expect(useSkaterMapStore.getState().pendingMapClick).toMatchObject({ lng: -72.08 });
    });

    it('means the lake where the map only draws its water wider than we do', async () => {
      await mount(exploreMapSpec());
      onUnlisted(() => false);
      expect(navigate).toHaveBeenLastCalledWith({ to: '/water/$id', params: { id: 'pond' } });
      expect(useSkaterMapStore.getState().pendingMapClick).toBeNull();
    });

    it('that landed on nothing at all opens nothing', async () => {
      await mount();
      navigate.mockClear();
      // Clear of the lakes' names, too, which a finger can press.
      beside([], { x: 2, y: 2 });
      expect(navigate).not.toHaveBeenCalled();
    });

    it('a mouse is taken at its word', async () => {
      window.matchMedia = wasMedia;
      await mount();
      navigate.mockClear();
      beside([POND]);
      expect(navigate).not.toHaveBeenCalled();
    });
  });

  it('opens a hazard over the lake it lies in, then a lake', async () => {
    await mount();
    click([
      { layer: { id: 'hazard-fill' }, properties: { hazardId: 'h1' } },
      { layer: { id: 'water-fill' }, source: 'water', properties: { _id: 'mascoma' } },
    ]);
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/hazard/$id',
      params: { id: 'h1' },
      state: { panelSource: 'map' },
    });
    click([{ layer: { id: 'water-fill' }, source: 'water', properties: { _id: 'crystal' } }]);
    expect(navigate).toHaveBeenLastCalledWith({ to: '/water/$id', params: { id: 'crystal' } });
  });

  describe('on more than one hazard', () => {
    const hazard = (id: string, lng: number, lat: number, over = {}) => ({
      _id: id,
      type: 'open_water',
      geometryKind: 'line',
      geometry: ring(lng, lat, 0.002),
      freshness: 'fresh',
      provisional: true,
      firstReportedAt: BOARD_NOON,
      lastConfirmedAt: BOARD_NOON,
      confirmCount: 0,
      ...over,
    });
    const area = (id: string) => ({ layer: { id: 'hazard-fill' }, properties: { hazardId: id } });
    const rows = () => [...document.querySelectorAll<HTMLElement>('[data-choice]')];
    const twoLeads = async () => {
      results.set('hazards:listForBody', [
        hazard('h1', -72.14, 43.61),
        hazard('h2', -72.1399, 43.61, { geometryKind: 'polygon' }),
      ]);
      const view = await mount();
      navigate.mockClear();
      return view;
    };

    it('asks which, where their areas lie over each other, and opens the one chosen', async () => {
      await twoLeads();
      // The same area drawn twice over is one hazard; the one under it is another.
      click([area('h1'), area('h1'), area('h2')]);
      expect(navigate).not.toHaveBeenCalled();
      expect(rows().map((row) => row.dataset.choice)).toEqual(['h1', 'h2']);
      fireEvent.click(rows()[1] as HTMLElement, { detail: 1 });
      expect(navigate).toHaveBeenLastCalledWith({
        to: '/hazard/$id',
        params: { id: 'h2' },
        state: { panelSource: 'map' },
      });
      expect(rows()).toHaveLength(0);
    });

    it('says which part of the open lake each is in when nothing with a name is near', async () => {
      const spot = (lat: number, lng: number) => ({
        waterBodyId: 'mascoma',
        bbox: { minLat: lat, maxLat: lat, minLng: lng, maxLng: lng },
      });
      results.set('hazards:listForBody', [
        hazard('h1', -72.14, 43.61, spot(43.61, -72.131)),
        hazard('h2', -72.1399, 43.61, spot(43.619, -72.14)),
      ]);
      await mount(lakeMapSpec('mascoma'));
      click([area('h1'), area('h2')]);
      expect(rows()[0]).toHaveTextContent('Toward the east');
      expect(rows()[1]).toHaveTextContent('Toward the north');
    });

    it('asks which from their one mark, and takes the question away when the map moves', async () => {
      await twoLeads();
      const mark = screen.getByRole('button', { name: /^2 hazards here/ });
      fireEvent.click(mark, { detail: 0 });
      expect(rows()).toHaveLength(2);
      // By key, too.
      fireEvent.click(rows()[0] as HTMLElement, { detail: 0 });
      expect(navigate).toHaveBeenCalledOnce();
      fireEvent.click(mark, { detail: 0 });
      expect(rows()).toHaveLength(2);
      act(() => map().fire('movestart', {}));
      expect(rows()).toHaveLength(0);
    });

    it('the question, and a name the mouse put up, go with the page they were asked on', async () => {
      const { rerender } = await twoLeads();
      const mark = screen.getByRole('button', { name: /^2 hazards here/ });
      const plate = () => document.querySelector('[data-slot="map-hover-plate"]');
      fireEvent.pointerEnter(mark, { pointerType: 'mouse' });
      fireEvent.click(mark, { detail: 0 });
      expect(plate()).not.toBeNull();
      expect(rows()).toHaveLength(2);
      router.latestLocation = { pathname: '/report/r1', state: {} };
      onTestFinished(() => {
        router.latestLocation = { pathname: '/', state: {} };
      });
      rerender(<Harness spec={lakeMapSpec('mascoma')} />);
      expect(plate()).toBeNull();
      expect(rows()).toHaveLength(0);
    });

    it('a second press of the number puts its list away, by a mouse and by a key, and a third brings it back', async () => {
      await twoLeads();
      const mark = screen.getByRole('button', { name: /^2 hazards here/ });
      const press = (at: number) => {
        // Far enough apart in time that none is the double of another.
        const event = (type: string) =>
          Object.defineProperty(
            new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, clientX: 9 }),
            'timeStamp',
            { value: at },
          );
        fireEvent(mark, event('pointerdown'));
        fireEvent(mark, event('mousedown'));
        fireEvent(mark, event('click'));
      };
      press(10_000);
      expect(rows()).toHaveLength(2);
      press(20_000);
      expect(rows()).toHaveLength(0);
      press(30_000);
      expect(rows()).toHaveLength(2);
      const byKey = () => {
        fireEvent.keyDown(mark, { key: 'Enter' });
        fireEvent.click(mark, { detail: 0 });
      };
      byKey();
      expect(rows()).toHaveLength(0);
      byKey();
      expect(rows()).toHaveLength(2);
      // And two areas under one press of the lake are the same list, the same way.
      fireEvent.pointerDown(document.body);
      click([area('h1'), area('h2')]);
      expect(rows()).toHaveLength(0);
    });

    it('takes the question away at Escape, with nothing opened', async () => {
      await twoLeads();
      click([area('h1'), area('h2')]);
      fireEvent.keyDown(rows()[0] as HTMLElement, { key: 'Escape' });
      await waitFor(() => expect(rows()).toHaveLength(0));
      expect(navigate).not.toHaveBeenCalled();
      // A screen reader's press of the number is a click with nothing before it, and a first one now.
      fireEvent.click(screen.getByRole('button', { name: /^2 hazards here/ }), { detail: 0 });
      expect(rows()).toHaveLength(2);
      // Nor does a press elsewhere, long over, count as one of the number.
      fireEvent.pointerDown(document.body);
      fireEvent.click(document.body);
      act(() => map().fire('movestart', {}));
      fireEvent.click(screen.getByRole('button', { name: /^2 hazards here/ }), { detail: 0 });
      expect(rows()).toHaveLength(2);
    });

    it('opens another number’s list over one that shares a hazard with it', async () => {
      results.set('hazards:listForBody', [
        hazard('h1', -72.14, 43.61),
        hazard('h2', -72.1399, 43.61, { geometryKind: 'polygon' }),
        hazard('h3', -72.1398, 43.61, { geometryKind: 'polygon' }),
      ]);
      await mount();
      const which = () => rows().map((row) => row.dataset.choice);
      click([area('h1'), area('h2')]);
      expect(which()).toEqual(['h1', 'h2']);
      fireEvent.pointerDown(document.body);
      click([area('h2'), area('h3')]);
      expect(which()).toEqual(['h2', 'h3']);
    });

    it('goes in to where each has its own mark, when they’re only close from out here', async () => {
      const spy = vi.spyOn(FakeMap.prototype, 'project').mockImplementation(([lng, lat]) => ({
        x: (lng + 73) * 200,
        y: (44 - lat) * 200,
      }));
      onTestFinished(() => spy.mockRestore());
      results.set('hazards:listForBody', [
        hazard('h1', -72.14, 43.61),
        hazard('h2', -72.12, 43.61),
      ]);
      await mount();
      navigate.mockClear();
      map().fitBounds.mockClear();
      fireEvent.click(screen.getByRole('button', { name: /^2 hazards in this part of the lake/ }), {
        detail: 0,
      });
      expect(rows()).toHaveLength(0);
      expect(map().fitBounds).toHaveBeenCalledOnce();
      // No further in than parts them, so the lake is still around them.
      const { maxZoom } = (map().fitBounds.mock.calls[0] as [unknown, { maxZoom: number }])[1];
      expect(maxZoom).toBeCloseTo(map().getZoom() + Math.log2(52 / 4), 1);
    });

    it('goes closer in when they’re on different lakes', async () => {
      results.set('hazards:listForBody', [hazard('h1', -72.1, 43.61)]);
      results.set('hazards:listInViewport', {
        hazards: [hazard('h9', -72.09, 43.61, { waterBodyId: 'crystal' })],
        truncated: false,
      });
      await mount();
      navigate.mockClear();
      map().fitBounds.mockClear();
      fireEvent.click(screen.getByRole('button', { name: /^2 hazards on 2 lakes/ }), { detail: 0 });
      expect(rows()).toHaveLength(0);
      expect(map().fitBounds).toHaveBeenCalledOnce();
      const [[[west], [east]]] = map().fitBounds.mock.calls[0] as [[[number], [number]]];
      expect(west).toBeLessThan(east);
      expect(navigate).not.toHaveBeenCalled();
    });
  });

  describe('over an open report', () => {
    const feature = (geometry: GeoJSON.Geometry, properties = {}): GeoJSON.FeatureCollection => ({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry, properties }],
    });
    const LAKE_HIT = { layer: { id: 'water-fill' }, properties: { _id: 'mascoma' } };
    const TRACK_HIT = { layer: { id: 'overlay-track' }, properties: {} };
    /** The report's one photo, on the map at (500, 200). */
    const photos = {
      key: 'p',
      data: feature({ type: 'Point', coordinates: [-72, 43.6] }, { photoId: 'p1', n: 1 }),
    };
    const press = (x: number, rendered: unknown[] = [LAKE_HIT]) => {
      map().rendered = rendered;
      map().fire('click', { point: { x, y: 200 }, lngLat: { lng: -72, lat: 43.6 } });
    };

    it('its photo’s pin opens that photo, and hands over the pin for the focus to come back to', async () => {
      const onOpenPhoto = vi.fn();
      function WithPhotos() {
        useMapSpec(panelMapSpec('mascoma', { photos }), { onOpenPhoto });
        return <SkaterMapCanvas />;
      }
      render(<WithPhotos />);
      await act(async () => map().fire('load'));
      const pin = screen.getByRole('button', { name: 'Open photo number 1' });
      fireEvent.click(pin);
      expect(onOpenPhoto).toHaveBeenCalledExactlyOnceWith('p1', pin);
    });

    it('a press that just misses a pin leaves the report open, and one well off it is the lake’s', async () => {
      await mount(panelMapSpec('mascoma', { photos }));
      press(520);
      expect(navigate).not.toHaveBeenCalled();
      press(530);
      expect(navigate).toHaveBeenCalledWith({ to: '/water/$id', params: { id: 'mascoma' } });
    });

    it('a press on another lake beside one is still that lake’s', async () => {
      await mount(panelMapSpec('mascoma', { photos }));
      press(520, [{ ...LAKE_HIT, properties: { _id: 'crystal' } }]);
      expect(navigate).toHaveBeenCalledWith({ to: '/water/$id', params: { id: 'crystal' } });
    });

    it('so does one on a thickness reading, and a hazard under it still opens', async () => {
      const readings = {
        key: 'r',
        data: feature(
          { type: 'Point', coordinates: [-72, 43.6] },
          { letter: 'A', text: '4″', said: '4″ (measured)', thin: false },
        ),
      };
      await mount(panelMapSpec('mascoma', { readings }));
      expect(screen.getByRole('img', { name: /^Thickness reading A/ })).toBeInTheDocument();
      press(500);
      expect(navigate).not.toHaveBeenCalled();
      press(500, [{ layer: { id: 'hazard-fill' }, properties: { hazardId: 'h9' } }, LAKE_HIT]);
      expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { id: 'h9' } }));
    });

    it('so does one on its track, but a hazard there still opens', async () => {
      const line: GeoJSON.LineString = { type: 'LineString', coordinates: [] };
      await mount(panelMapSpec('mascoma', { track: { key: 't', data: feature(line) } }));
      press(100, [TRACK_HIT, LAKE_HIT]);
      expect(navigate).not.toHaveBeenCalled();
      press(100, [{ layer: { id: 'hazard-fill' }, properties: { hazardId: 'h9' } }, TRACK_HIT]);
      expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { id: 'h9' } }));
    });

    it('a track no report is showing holds nothing back', async () => {
      await mount(lakeMapSpec('mascoma'));
      press(100, [TRACK_HIT, LAKE_HIT]);
      expect(navigate).toHaveBeenCalledOnce();
    });
  });

  it('asks for a lake on unlisted water, never in the URL', async () => {
    await mount(exploreMapSpec());
    click([{ source: 'protomaps', sourceLayer: 'water', layer: { id: 'water' } }]);
    // With where it landed on screen (the canvas point, in the viewport), for the dialog to open by.
    expect(useSkaterMapStore.getState().pendingMapClick).toEqual({
      lng: -72.2,
      lat: 43.7,
      screen: { x: 1, y: 1 },
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('asks on a right-click too, where the view takes requests', async () => {
    const view = await mount(exploreMapSpec());
    const preventDefault = vi.fn();
    const at = { preventDefault, point: { x: 5, y: 7 }, lngLat: { lng: -72, lat: 43 } };
    act(() => map().fire('contextmenu', at));
    expect(preventDefault).toHaveBeenCalled();
    expect(useSkaterMapStore.getState().pendingMapClick).toEqual({
      lng: -72,
      lat: 43,
      screen: { x: 5, y: 7 },
    });
    useSkaterMapStore.getState().setPendingMapClick(null);
    view.rerender(<Harness spec={defineMapSpec({ id: 'latest' })} />);
    act(() => map().fire('contextmenu', at));
    expect(useSkaterMapStore.getState().pendingMapClick).toBeNull();
  });

  it('hands the coordinate to the view in a capture mode', async () => {
    const onCapture = vi.fn();
    await mount(defineMapSpec({ id: 'place', interactions: { click: 'capture' } }), { onCapture });
    click([{ layer: { id: 'water-fill' }, source: 'water', properties: { _id: 'mascoma' } }]);
    expect(onCapture).toHaveBeenCalledWith({ lng: -72.2, lat: 43.7 });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does nothing on land', async () => {
    await mount(exploreMapSpec());
    click([{ source: 'protomaps', sourceLayer: 'roads' }]);
    expect(navigate).not.toHaveBeenCalled();
    expect(useSkaterMapStore.getState().pendingMapClick).toBeNull();
  });
});

describe('the depth key on a phone', () => {
  const was = window.matchMedia;
  afterEach(() => {
    window.matchMedia = was;
  });

  it('is in the row along the foot, with the marks’ kinds or without any, and nowhere over the map', async () => {
    window.matchMedia = ((query: string) => ({
      ...was(query),
      matches: query === PHONE_QUERY,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as typeof window.matchMedia;
    await mount();
    const row = () => screen.getByRole('list', { name: 'Map key' });
    expect(within(row()).queryByRole('img', { name: /Depth bands/ })).toBeNull();
    map().bandFeatures = [band(0), band(2)];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
    expect(row().lastElementChild).toHaveTextContent(/^Depth010ft$/);
    expect(within(row()).getByRole('img', { name: /Depth bands/ })).toBe(
      screen.getByRole('img', { name: /Depth bands/ }),
    );
    expect(document.querySelector('[data-slot="map-foot-controls"]')).toBeNull();
  });
});

describe('what lies over the map', () => {
  const mark = () => screen.getByRole('button', { name: /Hazard: Open water/ });
  const legend = () => screen.getByRole('img', { name: /Depth bands/ });
  /** The real MapLibre listens on its canvas container; so does this. */
  const heard = (types: readonly string[]) => {
    const seen = vi.fn();
    for (const type of types) {
      map().canvasContainer.addEventListener(type, (e) => seen(e.type, e.target));
    }
    return seen;
  };
  const withDepth = async (spec = lakeMapSpec('mascoma'), handlers = {}) => {
    await mount(spec, handlers);
    map().bandFeatures = [band(0), band(2)];
    act(() => map().fire('sourcedata', { sourceId: 'bathymetry' }));
  };

  it('hands the map every wheel, drag and finger that begins on it', async () => {
    const onExitMode = vi.fn();
    await withDepth(
      { ...lakeMapSpec('mascoma'), mode: { mode: 'Trace', line: 'Draw it' } },
      { onExitMode, onOpenImagery: vi.fn() },
    );
    const over = [
      mark(),
      screen.getByRole('img', { name: /^Put-in/ }),
      legend(),
      screen.getByRole('list', { name: 'Map key' }),
      screen.getByRole('button', { name: 'Map layers' }),
      screen.getByRole('button', { name: /Latest imagery/ }),
      screen.getByRole('button', { name: 'Cancel' }),
      map().controlContainer.firstElementChild as Element,
    ];
    const types = ['wheel', 'mousedown', 'touchstart', 'touchmove'] as const;
    const seen = heard(types);
    for (const el of over) {
      seen.mockClear();
      fireEvent.wheel(el);
      fireEvent.mouseDown(el);
      fireEvent.touchStart(el);
      fireEvent.touchMove(el);
      expect(seen.mock.calls.map(([type]) => type)).toEqual(types);
    }
  });

  it('keeps a mark’s click the mark’s: the lake under it doesn’t open too', async () => {
    await mount();
    navigate.mockClear();
    map().rendered = [
      { layer: { id: 'water-fill' }, source: 'water', properties: { _id: 'mascoma' } },
    ];
    const press = { point: { x: 1, y: 1 }, lngLat: { lng: -72.2, lat: 43.7 } };
    // As MapLibre does: every click its container hears goes to its own listeners.
    map().canvasContainer.addEventListener('click', (originalEvent) => {
      map().fire('click', { originalEvent, ...press });
    });
    fireEvent.click(mark());
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ to: '/hazard/$id' }),
    );
    fireEvent.click(map().canvas);
    expect(navigate).toHaveBeenLastCalledWith({ to: '/water/$id', params: { id: 'mascoma' } });
  });

  it('asks for no lake from a long press or a right-click on a mark', async () => {
    await mount({ ...lakeMapSpec('mascoma') });
    const at = { preventDefault: vi.fn(), point: { x: 5, y: 7 }, lngLat: { lng: -72, lat: 43 } };
    act(() => map().fire('contextmenu', { ...at, originalEvent: { target: mark() } }));
    expect(useSkaterMapStore.getState().pendingMapClick).toBeNull();
    // MapLibre's own event for a held finger was never dispatched, so it has a point and no target.
    let under: Element = mark();
    document.elementFromPoint = () => under;
    onTestFinished(() => void Reflect.deleteProperty(document, 'elementFromPoint'));
    const held = { ...at, originalEvent: new MouseEvent('contextmenu', { clientX: 5 }) };
    act(() => map().fire('contextmenu', held));
    expect(useSkaterMapStore.getState().pendingMapClick).toBeNull();
    under = map().canvas;
    act(() => map().fire('contextmenu', held));
    expect(useSkaterMapStore.getState().pendingMapClick).toMatchObject({ lng: -72 });
  });

  describe('leaves a control its own press', () => {
    /** Whether the map is told to keep out of a press on `target`. */
    const left = (type: string, target: Element, fingers?: number) => {
      const preventDefault = vi.fn();
      const touches = fingers === undefined ? {} : { touches: { length: fingers } };
      map().fire(type, { preventDefault, originalEvent: { target, ...touches } });
      return preventDefault.mock.calls.length > 0;
    };

    it('a button’s click, double click and one finger, but not its pinch', async () => {
      await mount();
      const zoom = screen.getByRole('button', { name: 'Zoom in' });
      const icon = zoom.querySelector('svg') as SVGElement;
      expect(left('mousedown', zoom)).toBe(true);
      expect(left('dblclick', icon)).toBe(true);
      expect(left('touchstart', icon, 1)).toBe(true);
      expect(left('touchstart', zoom, 2)).toBe(false);
      // The credits' ⓘ is a `<summary>`.
      expect(left('dblclick', map().controlContainer.firstElementChild as Element)).toBe(true);
    });

    it('none of the depth key’s or the open map’s, nor what a drag from a mark begins with', async () => {
      await withDepth();
      for (const el of [legend(), map().canvas]) expect(left('dblclick', el)).toBe(false);
      for (const el of [mark(), legend(), map().canvas]) {
        expect(left('mousedown', el)).toBe(false);
        expect(left('touchstart', el, 1)).toBe(false);
      }
      // Nor a press on nothing an element could be.
      expect(left('mousedown', document as unknown as Element)).toBe(false);
    });

    it('one finger along a key that’s longer than the map, which scrolls it', async () => {
      await mount();
      const key = screen.getByRole('list', { name: 'Map key' });
      expect(left('touchstart', key, 1)).toBe(false);
      Object.defineProperty(key, 'scrollWidth', { value: 500 });
      expect(left('touchstart', key.firstElementChild as Element, 1)).toBe(true);
      expect(left('touchstart', key, 2)).toBe(false);
      // A mouse has nothing to scroll it with but the wheel, which is the map's.
      expect(left('mousedown', key)).toBe(false);
    });
  });

  it('leaves a key that’s longer than the map a wheel sideways along it, and no other wheel', async () => {
    await mount();
    const key = screen.getByRole('list', { name: 'Map key' });
    const left = (target: Element, deltaX: number, deltaY: number) => {
      const preventDefault = vi.fn();
      map().fire('wheel', { preventDefault, originalEvent: { target, deltaX, deltaY } });
      return preventDefault.mock.calls.length > 0;
    };
    expect(left(key, 40, 2)).toBe(false);
    Object.defineProperty(key, 'scrollWidth', { value: 500 });
    expect(left(key.firstElementChild as Element, 40, 2)).toBe(true);
    expect(left(key, 2, 40)).toBe(false);
    expect(left(map().canvas, 40, 2)).toBe(false);
  });

  describe('leaves a mark its second press', () => {
    const mouse = (type: string, target: Element, detail: number) => {
      const preventDefault = vi.fn();
      map().fire(type, { preventDefault, originalEvent: { target, detail } });
      return preventDefault.mock.calls.length > 0;
    };

    it('a double click with either half on the mark isn’t the map’s to zoom by', async () => {
      await mount();
      const { canvas } = map();
      const pair = (first: Element, second: Element) => {
        mouse('mousedown', first, 1);
        mouse('mousedown', second, 2);
        return mouse('dblclick', second, 2);
      };
      expect(pair(mark(), mark())).toBe(true);
      expect(pair(mark(), canvas)).toBe(true);
      expect(pair(canvas, mark())).toBe(true);
      expect(pair(canvas, canvas)).toBe(false);
    });

    it('nor is one on the key along the foot, which a drag still moves the map from', async () => {
      await mount();
      const key = screen.getByRole('list', { name: 'Map key' });
      expect(mouse('mousedown', key, 1)).toBe(false);
      expect(mouse('dblclick', key.firstElementChild as Element, 2)).toBe(true);
    });

    it('a lone finger’s taps on it aren’t counted; the water’s and a pinch’s are', async () => {
      await mount();
      const zooms = () => [map().doubleClickZoom, map().touchZoomRotate];
      const offs = () => zooms().map((zoom) => zoom.offs);
      /** Whether a touch had MapLibre forget its taps, leaving both zooms as they were. */
      const forgot = (type: string, target: Element, fingers: number) => {
        const was = offs();
        const on = zooms().map((zoom) => zoom.enabled);
        map().fire(type, {
          preventDefault: vi.fn(),
          originalEvent: { target, touches: { length: fingers } },
        });
        expect(zooms().map((zoom) => zoom.enabled)).toEqual(on);
        const now = offs();
        expect(new Set(now.map((n, i) => n - (was[i] ?? 0))).size).toBe(1);
        return now[0] !== was[0];
      };
      expect(forgot('touchstart', mark(), 1)).toBe(true);
      expect(forgot('touchend', mark(), 0)).toBe(true);
      expect(forgot('touchstart', map().canvas, 1)).toBe(false);
      expect(forgot('touchend', map().canvas, 0)).toBe(false);
      // The second finger of a pinch, and the two of them lifting.
      expect(forgot('touchstart', mark(), 1)).toBe(true);
      expect(forgot('touchstart', mark(), 2)).toBe(false);
      expect(forgot('touchend', mark(), 1)).toBe(false);
      expect(forgot('touchend', mark(), 0)).toBe(false);
    });

    it('a view that has turned the zooms off keeps them off', async () => {
      const spec = lakeMapSpec('mascoma');
      await mount({ ...spec, interactions: { ...spec.interactions, zoom: false } });
      map().fire('touchstart', { originalEvent: { target: mark(), touches: { length: 1 } } });
      expect(map().doubleClickZoom.enabled).toBe(false);
      expect(map().touchZoomRotate.enabled).toBe(false);
    });
  });

  describe('leaves a control its own keys', () => {
    /** Whether the map's keys are on by the time MapLibre's own listener hears one from `target`. */
    const mapHears = (target: Element) => {
      let on: boolean | null = null;
      const { canvasContainer, keyboard } = map();
      const listen = () => {
        on = keyboard.enabled;
      };
      canvasContainer.addEventListener('keydown', listen, { once: true });
      fireEvent.keyDown(target, { key: 'ArrowRight' });
      return on;
    };

    it('and has the map’s only from the map or a mark', async () => {
      await mount();
      const control = screen.getByRole('button', { name: 'Zoom in' });
      const slider = document.createElement('input');
      slider.type = 'range';
      control.parentElement?.append(slider);
      expect(mapHears(mark())).toBe(true);
      expect(mapHears(slider)).toBe(false);
      expect(mapHears(map().canvas)).toBe(true);
      expect(mapHears(control)).toBe(false);
      expect(mapHears(mark())).toBe(true);
      slider.remove();
    });

    it('and gives the map none in a view that has turned them off', async () => {
      const spec = lakeMapSpec('mascoma');
      await mount({ ...spec, interactions: { ...spec.interactions, pan: false, zoom: false } });
      expect(mapHears(map().canvas)).toBe(false);
    });
  });

  it('keeps Tab’s order, and a reader’s: the map, its credits, the marks, the dock', async () => {
    await mount();
    const { canvas, controlContainer } = map();
    const order = [
      canvas,
      controlContainer,
      mark(),
      screen.getByRole('list', { name: 'Map key' }),
      screen.getByRole('button', { name: 'Zoom in' }),
    ];
    for (const [i, el] of order.slice(1).entries()) {
      const before = order[i] as Element;
      expect(before.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('is up before the map has loaded, and through a theme switch, without being mounted again', async () => {
    const view = render(<Harness spec={lakeMapSpec('mascoma')} />);
    const zoom = screen.getByRole('button', { name: 'Zoom in' });
    const first = map();
    expect(first.canvasContainer).not.toContainElement(zoom);
    zoom.focus();
    await act(async () => first.fire('load'));
    expect(first.canvasContainer).toContainElement(zoom);
    expect(zoom).toHaveFocus();
    theme.resolvedTheme = 'light';
    view.rerender(<Harness spec={lakeMapSpec('mascoma')} />);
    expect(map()).not.toBe(first);
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBe(zoom);
    await act(async () => map().fire('load'));
    expect(map().canvasContainer).toContainElement(zoom);
    expect(mark()).toBeInTheDocument();
    view.unmount();
    expect(document.querySelector('[data-slot="map-overlay"]')).toBeNull();
  });
});

describe('the camera', () => {
  it('writes the camera to the store once it rests, and reports the zoom’s ends', async () => {
    await mount();
    act(() => map().fire('moveend'));
    act(() => map().fire('moveend'));
    expect(useSkaterMapStore.getState().camera).toBeNull();
    act(() => {
      vi.advanceTimersByTime(CAMERA_WRITE_DELAY_MS);
    });
    expect(useSkaterMapStore.getState().camera).toEqual({ center: [-72.1, 43.6], zoom: 8 });
    expect(sessionStorage.getItem('gli-map-camera')).not.toBeNull();
    map().zoom = 22;
    act(() => map().fire('moveend'));
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
  });

  it('starts from this session’s camera', () => {
    useSkaterMapStore.setState({ camera: { center: [-71, 42], zoom: 10 } });
    render(<Harness spec={exploreMapSpec()} />);
    expect(map().options).toMatchObject({ center: [-71, 42], zoom: 10 });
  });

  it('knows when the region has left the screen, and flies home from the dock', async () => {
    await mount(exploreMapSpec());
    expect(useSkaterMapStore.getState().awayFromRegion).toBe(false);
    map().getBounds = () => ({
      getWest: () => -100,
      getSouth: () => 30,
      getEast: () => -99,
      getNorth: () => 31,
    });
    act(() => map().fire('moveend'));
    expect(useSkaterMapStore.getState().awayFromRegion).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: /Back to the Northeast/ }));
    expect(map().flyTo).toHaveBeenCalledWith(expect.objectContaining({ duration: 900 }));
    expect(capture).toHaveBeenCalledWith('return_to_region_used');
  });

  it('zooms from the dock', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    const at = map().getZoom();
    expect(map().zoomTo.mock.calls).toEqual([[at + 1], [at - 1]]);
  });

  it('steps about the middle of what a phone’s sheet leaves of the map', async () => {
    // Tall enough that the buttons stay up over the sheet.
    const tall = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(844);
    await mount();
    const owner = {};
    act(() => useMapCover.getState().set(owner, 400));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    act(() => useMapCover.getState().set(owner, null));
    tall.mockRestore();
    // Between the 16 px kept at its top and the 444 at its foot, and clear of the buttons beside it.
    expect(map().zoomTo.mock.calls).toEqual([[map().getZoom() - 1, { offset: [-24, -214] }]]);
  });
});

describe('location', () => {
  const geo = (impl: (ok: PositionCallback, err: PositionErrorCallback) => void) => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: impl },
    });
  };
  const at = (lat: number, lng: number) =>
    ({ coords: { latitude: lat, longitude: lng } }) as GeolocationPosition;

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'geolocation');
  });

  it('frames on the skater’s own water on first open, when they’re in the region', async () => {
    geo((ok) => ok(at(43.6, -72.1)));
    await mount(exploreMapSpec());
    expect(map().jumpTo).toHaveBeenCalledWith(expect.objectContaining({ center: [-72.1, 43.6] }));
  });

  /** A device that answers when the test says so — eight seconds late, at worst. */
  const lateGeo = () => {
    let answer: (pos: GeolocationPosition) => void = () => undefined;
    geo((ok) => {
      answer = ok;
    });
    return (pos: GeolocationPosition) => act(() => answer(pos));
  };

  it('frames on a late answer when nothing moved meanwhile', async () => {
    const answer = lateGeo();
    await mount(exploreMapSpec());
    answer(at(43.6, -72.1));
    expect(map().jumpTo).toHaveBeenCalledWith(expect.objectContaining({ center: [-72.1, 43.6] }));
  });

  it('drops a late answer once the skater has moved the map', async () => {
    const answer = lateGeo();
    await mount(exploreMapSpec());
    act(() => map().fire('movestart', {}));
    answer(at(43.6, -72.1));
    expect(map().jumpTo).not.toHaveBeenCalled();
    // And it stops listening: the listener goes with the answer, and only the canvas's own stays.
    expect(map().handlers.get('movestart') ?? []).toHaveLength(2);
  });

  it('drops a late answer once a view that frames itself has opened', async () => {
    const answer = lateGeo();
    const view = await mount(exploreMapSpec());
    view.rerender(<Harness spec={lakeMapSpec('mascoma')} />);
    answer(at(43.6, -72.1));
    expect(map().jumpTo).not.toHaveBeenCalled();
  });

  it('drops a late answer once a camera has been kept this session', async () => {
    const answer = lateGeo();
    await mount(exploreMapSpec());
    act(() => useSkaterMapStore.setState({ camera: { center: [-72, 43], zoom: 9 } }));
    answer(at(43.6, -72.1));
    expect(map().jumpTo).not.toHaveBeenCalled();
  });

  it('stops listening when the device can’t say', async () => {
    geo((_ok, err) => err({} as GeolocationPositionError));
    await mount(exploreMapSpec());
    // The canvas's own, and its flights'.
    expect(map().handlers.get('movestart') ?? []).toHaveLength(2);
    expect(map().jumpTo).not.toHaveBeenCalled();
  });

  it('doesn’t ask on a view that frames itself', async () => {
    const ask = vi.fn();
    geo(ask);
    await mount();
    expect(ask).not.toHaveBeenCalled();
  });

  it('flies to the skater from the dock, or says why it can’t', async () => {
    geo((ok) => ok(at(43.6, -72.1)));
    useSkaterMapStore.setState({ camera: { center: [-72, 43], zoom: 9 } });
    await mount(exploreMapSpec());
    fireEvent.click(screen.getByRole('button', { name: 'Your location' }));
    expect(map().flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: [-72.1, 43.6] }));

    geo((ok) => ok(at(37.7, -122.4)));
    fireEvent.click(screen.getByRole('button', { name: 'Your location' }));
    expect(toast).toHaveBeenLastCalledWith({ title: expect.stringMatching(/outside the area/) });

    geo((_ok, err) => err({} as GeolocationPositionError));
    fireEvent.click(screen.getByRole('button', { name: 'Your location' }));
    expect(toast).toHaveBeenLastCalledWith({ title: 'Couldn’t get your location.' });

    Reflect.deleteProperty(navigator, 'geolocation');
    fireEvent.click(screen.getByRole('button', { name: 'Your location' }));
    expect(toast).toHaveBeenLastCalledWith({ title: expect.stringMatching(/isn’t available/) });
  });
});

describe('modes and handlers', () => {
  it('shows the mode bar and leaves the mode by its button or Esc', async () => {
    const onExitMode = vi.fn();
    await mount(
      defineMapSpec({
        id: 'place',
        mode: { mode: 'Place a spot', line: 'Click the ice', step: 'Step 1 of 3' },
      }),
      {
        onExitMode,
      },
    );
    expect(screen.getByText('Place a spot')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onExitMode).toHaveBeenCalledTimes(2);
  });

  it('names the mode bar’s exit as the mode says', async () => {
    await mount(
      defineMapSpec({ id: 'place', mode: { mode: 'Placing a spot', exitLabel: 'Close' } }),
    );
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('shows the imagery entry when the view has a flow for it', async () => {
    const onOpenImagery = vi.fn();
    await mount(lakeMapSpec('mascoma'), { onOpenImagery });
    fireEvent.click(screen.getByRole('button', { name: /Latest imagery/ }));
    expect(onOpenImagery).toHaveBeenCalledOnce();
  });
});
