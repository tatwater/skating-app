import { CONTOUR_EVERY_LAKE_ZOOM, quarterQuadAt } from '@skating/core';
import { act, render, waitFor } from '@testing-library/react';
import { useMemo } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONTOUR_LAYER_ID,
  CONTOUR_OPACITY,
  CONTOUR_SOURCE_ID,
  CONTOUR_SOURCE_LAYER,
  contourSourceSpec,
} from '@/lib/contourMap';
import { MASCOMA_SCENE } from '../frame/bodyFixtures';
import { BATHY_WORDS, bathyScene, CONSOLE_CONTOUR_MIN_ZOOM, withBathy } from './bathyContours';
import { drawScene, layerSwitches } from './bodyScene';
import { forgetNaipIndex, SUMMER_AERIAL_LAYER } from './summerAerial';

/**
 * The Bathy layer on the console's live map, through the one hook every console map uses
 * (`useBodyMapCanvas`), against a fake map that behaves as MapLibre does where it bites: **a style
 * write before `load` or after `remove` throws**, a late source's tiles arrive as `sourcedata`
 * events (never `idle`), and a source's failure reaches the map's `error` with the source's id.
 */

const ARCHIVE = 'https://tiles.example/dev/bathymetry.pmtiles';
const BODY = { _id: 'j57mascoma0000000000000000000000', externalId: 'way/123' };

type Listener = (e: Record<string, unknown>) => void;

class FakeMap {
  loaded = true;
  removed = false;
  sources = new Map<string, unknown>();
  layers = new Map<string, { spec: Record<string, unknown>; paint: Record<string, unknown> }>();
  order: string[] = [
    'body-console-fill-body',
    'body-console-field-dots',
    'body-console-outline-body',
  ];
  handlers = new Map<string, Set<Listener>>();
  zoom = 12;
  /** The archive's lines in the tiles the map holds, by the key they're stamped with. */
  lines: Record<string, unknown>[] = [];
  sourceLoaded = false;
  private check() {
    if (!this.loaded || this.removed) throw new Error('Style is not done loading.');
  }
  addSource(id: string, spec: unknown) {
    this.check();
    this.sources.set(id, spec);
  }
  getSource(id: string) {
    return this.sources.get(id);
  }
  removeSource(id: string) {
    this.check();
    this.sources.delete(id);
  }
  addLayer(spec: { id: string; paint?: Record<string, unknown> }, before?: string) {
    this.check();
    this.layers.set(spec.id, { spec, paint: { ...(spec.paint ?? {}) } });
    const at = before === undefined ? -1 : this.order.indexOf(before);
    if (at < 0) this.order.push(spec.id);
    else this.order.splice(at, 0, spec.id);
  }
  getLayer(id: string) {
    return this.layers.get(id);
  }
  removeLayer(id: string) {
    this.check();
    this.layers.delete(id);
    this.order = this.order.filter((l) => l !== id);
  }
  getLayersOrder() {
    return [...this.order];
  }
  setPaintProperty(id: string, prop: string, value: unknown) {
    this.check();
    const layer = this.layers.get(id);
    if (layer) layer.paint[prop] = value;
  }
  querySourceFeatures(id: string, { filter }: { sourceLayer: string; filter: unknown[] }) {
    if (id !== CONTOUR_SOURCE_ID) return [];
    const key = filter[2];
    return this.lines.filter((l) => l.bodyId === key).map((properties) => ({ properties }));
  }
  isSourceLoaded(id: string) {
    if (!this.sources.has(id)) throw new Error(`There is no source with ID '${id}'`);
    return this.sourceLoaded;
  }
  getZoom() {
    return this.zoom;
  }
  /** The view: the whole body (the Harness's box) unless a test zooms into a stretch of it. */
  view = { west: -72.3, south: 43.5, east: -72.0, north: 43.8 };
  getBounds() {
    return {
      getWest: () => this.view.west,
      getSouth: () => this.view.south,
      getEast: () => this.view.east,
      getNorth: () => this.view.north,
    };
  }
  box = { clientWidth: 656, clientHeight: 830 };
  on(ev: string, fn: Listener) {
    if (!this.handlers.has(ev)) this.handlers.set(ev, new Set());
    this.handlers.get(ev)?.add(fn);
  }
  off(ev: string, fn: Listener) {
    this.handlers.get(ev)?.delete(fn);
  }
  fire(ev: string, e: Record<string, unknown> = {}) {
    for (const fn of [...(this.handlers.get(ev) ?? [])]) fn(e);
  }
  listening(ev: string) {
    return this.handlers.get(ev)?.size ?? 0;
  }
  // What the frame's camera code asks of any live map (`bodyMapFraming`, the surface).
  getContainer() {
    return this.box as HTMLElement;
  }
  jumpTo() {}
  setMinZoom() {}
  setMaxZoom() {}
  setMaxBounds() {}
  getMinZoom() {
    return 0;
  }
  getMaxZoom() {
    return 22;
  }
  getCenter() {
    return { lng: -72.15, lat: 43.63 };
  }
  project([x, y]: [number, number]) {
    return { x, y };
  }
  unproject([lng, lat]: [number, number]) {
    return { lng, lat };
  }
}

const shell = vi.hoisted(() => ({
  map: null as FakeMap | null,
  live: false,
  /** The credit the console last asked the map's own credits to show beside its sources'. */
  credit: undefined as string | null | undefined,
}));

vi.mock('@/lib/mapCanvas', () => ({
  MAP_CONTAINER_CLASS: 'size-full',
  // The summer aerial's archive on the page's protocol: a header that is in at once.
  pmtilesArchive: () => ({ getHeader: () => Promise.resolve({ minZoom: 7, maxZoom: 17 }) }),
  replacePmtilesArchive: () => ({ getHeader: () => Promise.resolve({ minZoom: 7, maxZoom: 17 }) }),
  useMapCanvas: (opts: { extraAttribution?: string | null }) => {
    shell.credit = opts.extraAttribution;
    const live = shell.live;
    const map = shell.map;
    // A fresh identity per readiness, as the real accessor has — and, as it does, the map as it is
    // *now* when called: a map taken down since is no longer live.
    // biome-ignore lint/correctness/useExhaustiveDependencies: the identity follows readiness; the answer is read at call time.
    const liveMap = useMemo(() => () => (shell.live ? shell.map : null), [live, map]);
    return { containerRef: { current: null }, mapRef: { current: map }, loaded: live, liveMap };
  },
}));
// The pictures are their own tests': here they draw nothing and ask nothing.
vi.mock('@/components/useFreezeUpFrame', () => ({ useFreezeUpFrame: () => {} }));
// A deployment with a summer aerial archive, so the switch is honored (blank, `aerial` is ignored);
// its date index is answered by the `fetch` stubbed below, and the photograph's layer is the real one.
const NAIP = vi.hoisted(() => 'https://tiles.example/dev/naip/naip-summer-20261130.pmtiles');
vi.mock('@/lib/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/env')>();
  return { ...actual, env: { ...actual.env, naipPmtilesUrl: NAIP } };
});
const toasts = vi.hoisted(() => [] as { id?: string; title: string; tone?: string }[]);
vi.mock('@/components/kit/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/kit/toast')>()),
  toast: (t: { id?: string; title: string; tone?: string }) => {
    toasts.push(t);
    return t.id ?? '';
  },
}));

const { AERIAL_GROUND_LAYER, useBodyMapCanvas } = await import('./useBodyMapCanvas');

/** The Body console's scene with the Bathy layer offered — on or off — or an embed's, without it. */
function Harness({
  mode = 'dark',
  bathy = true,
  offered = true,
  aerial = false,
  bodyKey = BODY.externalId,
}: {
  mode?: 'dark' | 'light';
  bathy?: boolean;
  offered?: boolean;
  aerial?: boolean;
  bodyKey?: string;
}) {
  const drawn = useMemo(() => {
    const scene = offered
      ? withBathy(
          MASCOMA_SCENE,
          bathyScene(ARCHIVE, { hasBathymetry: true }, { ...BODY, externalId: bodyKey }),
        )
      : MASCOMA_SCENE;
    return drawScene(scene, layerSwitches(scene.layers, { bathy }));
  }, [bathy, offered, bodyKey]);
  useBodyMapCanvas({
    bbox: { minLng: -72.2, minLat: 43.6, maxLng: -72.1, maxLat: 43.7 },
    mode,
    drawn,
    aerial,
  });
  return null;
}

/** The map is up: the shell hands it out live. */
function goLive(rerender: (ui: React.ReactElement) => void, ui: React.ReactElement) {
  shell.live = true;
  rerender(ui);
}

const MASCOMA_LINE = {
  bodyId: 'way/123',
  depthFt: 10,
  lane: 'surveyed',
  agency: 'NH GRANIT',
  state: 'NH',
  intervalFt: 10,
};
const map = () => shell.map as FakeMap;
const tile = () => act(() => map().fire('sourcedata', { sourceId: CONTOUR_SOURCE_ID, tile: {} }));

const NAIP_INDEX = {
  version: 1,
  archive: 'naip-summer-20261130.pmtiles',
  flights: [{ date: '2023-08-14', gsd: 0.6, state: 'NH' }],
  cells: { [quarterQuadAt(43.65, -72.15)]: [0] },
};

beforeEach(() => {
  shell.map = new FakeMap();
  shell.live = false;
  shell.credit = undefined;
  toasts.length = 0;
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => NAIP_INDEX,
  } as Response);
});
afterEach(() => {
  vi.restoreAllMocks();
  forgetNaipIndex();
});

describe('the Bathy layer on the console map', () => {
  it('asks nothing of a map that isn’t up, and nothing of the archive while the switch is off', () => {
    const { rerender } = render(<Harness bathy={false} />);
    expect(map().sources.size).toBe(0);
    goLive(rerender, <Harness bathy={false} />);
    expect(map().sources.has(CONTOUR_SOURCE_ID)).toBe(false);
    expect(map().layers.has(CONTOUR_LAYER_ID)).toBe(false);
  });

  it('never draws on a map whose scene doesn’t offer it — an embed’s', () => {
    const { rerender } = render(<Harness offered={false} />);
    goLive(rerender, <Harness offered={false} />);
    expect(map().sources.has(CONTOUR_SOURCE_ID)).toBe(false);
  });

  it('adds the archive and the body’s lines on, in their band, from the archive’s own floor', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    expect(map().sources.get(CONTOUR_SOURCE_ID)).toEqual(contourSourceSpec(ARCHIVE));
    const layer = map().layers.get(CONTOUR_LAYER_ID);
    expect(layer?.spec).toMatchObject({
      source: CONTOUR_SOURCE_ID,
      'source-layer': CONTOUR_SOURCE_LAYER,
      minzoom: CONSOLE_CONTOUR_MIN_ZOOM,
      filter: ['==', ['get', 'bodyId'], 'way/123'],
      layout: { visibility: 'visible' },
    });
    // Over the fills, under the hazard fields and every line.
    expect(map().order).toEqual([
      'body-console-fill-body',
      CONTOUR_LAYER_ID,
      'body-console-field-dots',
      'body-console-outline-body',
    ]);
    // Transparent until its lines are readable.
    expect(layer?.paint['line-opacity']).toBe(0);
  });

  it('fades the lines in once readable, and puts their credit in the map’s own', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    expect(shell.credit).toBeNull();
    // Another body's lines in the same tiles are not this body's.
    map().lines = [{ ...MASCOMA_LINE, bodyId: 'way/999' }];
    tile();
    expect(map().layers.get(CONTOUR_LAYER_ID)?.paint['line-opacity']).toBe(0);
    map().lines = [MASCOMA_LINE];
    tile();
    expect(map().layers.get(CONTOUR_LAYER_ID)?.paint['line-opacity']).toBe(CONTOUR_OPACITY);
    expect(shell.credit).toBe(
      '10 ft contours, surveyed by NH Department of Environmental Services · NH Fish and Game (NH GRANIT).',
    );
    // Another source's events are not the archive's.
    map().lines = [];
    act(() => map().fire('sourcedata', { sourceId: 'body-console-outlines', tile: {} }));
    expect(toasts).toEqual([]);
  });

  it('reads every tile again, asking the map and its credits nothing new while nothing changed', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    map().lines = [MASCOMA_LINE];
    tile();
    const credit = shell.credit;
    const writes = vi.spyOn(map(), 'setPaintProperty');
    tile();
    expect(writes).not.toHaveBeenCalled();
    expect(shell.credit).toBe(credit);
  });

  it('adopts a source and layer already on the map, and minds one already gone at teardown', () => {
    map().addSource(CONTOUR_SOURCE_ID, contourSourceSpec(ARCHIVE));
    map().addLayer({ id: CONTOUR_LAYER_ID });
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    expect(map().order.filter((id) => id === CONTOUR_LAYER_ID)).toHaveLength(1);
    map().removeLayer(CONTOUR_LAYER_ID);
    map().removeSource(CONTOUR_SOURCE_ID);
    expect(() => rerender(<Harness bathy={false} />)).not.toThrow();
  });

  it('says so once when the tiles in view are in and none carries the body', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    // The archive's header in, no tile yet: "loaded" says only that nothing was asked.
    map().sourceLoaded = true;
    act(() => map().fire('sourcedata', { sourceId: CONTOUR_SOURCE_ID }));
    expect(toasts).toEqual([]);
    // Tiles arriving, not all in.
    map().sourceLoaded = false;
    tile();
    expect(toasts).toEqual([]);
    map().sourceLoaded = true;
    tile();
    tile();
    expect(toasts).toEqual([
      expect.objectContaining({ title: BATHY_WORDS.emptyTitle, id: 'bathy-empty:way/123' }),
    ]);
    // The switch stays on and the layer stays.
    expect(map().layers.has(CONTOUR_LAYER_ID)).toBe(true);
  });

  it('judges the archive silent only with the whole body in view, in a real box', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    map().sourceLoaded = true;
    // Zoomed into a stretch of shore the lines may not cross.
    map().view = { west: -72.16, south: 43.64, east: -72.14, north: 43.66 };
    tile();
    expect(toasts).toEqual([]);
    // A hidden pane's map measures nothing, whatever its camera says.
    map().view = { west: -72.3, south: 43.5, east: -72.0, north: 43.8 };
    map().box = { clientWidth: 0, clientHeight: 0 };
    tile();
    expect(toasts).toEqual([]);
    map().box = { clientWidth: 656, clientHeight: 830 };
    tile();
    expect(toasts.map((t) => t.title)).toEqual([BATHY_WORDS.emptyTitle]);
  });

  it('says once to zoom in when switched on under the lines’ floor, and again never', () => {
    shell.map = new FakeMap();
    map().zoom = CONSOLE_CONTOUR_MIN_ZOOM - 1.2;
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    expect(toasts).toEqual([
      expect.objectContaining({ title: BATHY_WORDS.zoomTitle, id: 'bathy-zoom:way/123' }),
    ]);
    act(() => map().fire('moveend'));
    expect(toasts).toHaveLength(1);
  });

  it('says to zoom in when the view goes under the floor before any line was drawn', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    expect(toasts).toEqual([]);
    // A hidden pane's camera says nothing.
    map().zoom = CONSOLE_CONTOUR_MIN_ZOOM - 1;
    map().box = { clientWidth: 0, clientHeight: 0 };
    act(() => map().fire('moveend'));
    expect(toasts).toEqual([]);
    map().box = { clientWidth: 656, clientHeight: 830 };
    act(() => map().fire('moveend'));
    expect(toasts.map((t) => t.title)).toEqual([BATHY_WORDS.zoomTitle]);
  });

  it('says to zoom in, and not that there are none, where only the biggest lakes have tiles', () => {
    shell.map = new FakeMap();
    map().zoom = CONTOUR_EVERY_LAKE_ZOOM - 0.5;
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    // Until the tiles are in, it may be one of them.
    expect(toasts).toEqual([]);
    tile();
    expect(toasts).toEqual([]);
    map().sourceLoaded = true;
    tile();
    tile();
    expect(toasts.map((t) => t.title)).toEqual([BATHY_WORDS.zoomTitle]);
  });

  it('draws one of the biggest from out there, and says nothing', () => {
    shell.map = new FakeMap();
    map().zoom = CONTOUR_EVERY_LAKE_ZOOM - 0.5;
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    map().sourceLoaded = true;
    map().lines = [MASCOMA_LINE];
    tile();
    expect(shell.credit).not.toBeNull();
    expect(toasts).toEqual([]);
  });

  it('never says to zoom in over lines already drawn', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    map().lines = [MASCOMA_LINE];
    tile();
    map().zoom = CONSOLE_CONTOUR_MIN_ZOOM - 1;
    act(() => map().fire('moveend'));
    expect(toasts).toEqual([]);
  });

  it('says nothing of an empty view under the floor, or once lines were drawn', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    map().sourceLoaded = true;
    map().zoom = CONSOLE_CONTOUR_MIN_ZOOM - 0.5;
    tile();
    expect(toasts).toEqual([]);
    map().zoom = 12;
    map().lines = [MASCOMA_LINE];
    tile();
    // Zoomed to a stretch the lines don't cross: the body's lines were drawn, so nothing is said.
    map().lines = [];
    tile();
    expect(toasts).toEqual([]);
  });

  it('says so in a toast when the archive fails, once, and keeps the map and the switch', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    act(() => map().fire('error', { sourceId: 'body-console-outlines' }));
    expect(toasts).toEqual([]);
    act(() => map().fire('error', { sourceId: CONTOUR_SOURCE_ID, error: new Error('403') }));
    act(() => map().fire('error', { sourceId: CONTOUR_SOURCE_ID, error: new Error('403') }));
    expect(toasts).toEqual([
      expect.objectContaining({ title: BATHY_WORDS.failedTitle, tone: 'bad' }),
    ]);
    // A failed archive's empty tiles are the failure, not an absence: no second toast.
    map().sourceLoaded = true;
    tile();
    expect(toasts).toHaveLength(1);
    expect(map().layers.has(CONTOUR_LAYER_ID)).toBe(true);
  });

  it('says nothing over lines already drawn when a tile fails', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    map().lines = [MASCOMA_LINE];
    tile();
    act(() => map().fire('error', { sourceId: CONTOUR_SOURCE_ID, tile: {} }));
    expect(toasts).toEqual([]);
  });

  it('takes the layer, the source, the listeners and the credit down when switched off', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    map().lines = [MASCOMA_LINE];
    tile();
    expect(shell.credit).not.toBeNull();
    rerender(<Harness bathy={false} />);
    expect(map().layers.has(CONTOUR_LAYER_ID)).toBe(false);
    expect(map().sources.has(CONTOUR_SOURCE_ID)).toBe(false);
    expect(map().listening('error')).toBe(0);
    // Its camera listener went with it: under the floor now, nothing is said.
    map().zoom = CONSOLE_CONTOUR_MIN_ZOOM - 1;
    act(() => map().fire('moveend'));
    expect(toasts).toEqual([]);
    map().zoom = 12;
    expect(shell.credit).toBeNull();
    // And back on: added anew.
    rerender(<Harness />);
    expect(map().layers.has(CONTOUR_LAYER_ID)).toBe(true);
  });

  it('follows another body: the old one’s lines go, the new one’s filter comes', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    rerender(<Harness bodyKey="way/456" />);
    expect(map().layers.get(CONTOUR_LAYER_ID)?.spec.filter).toEqual([
      '==',
      ['get', 'bodyId'],
      'way/456',
    ]);
  });

  it('repaints in place when the inks change (the summer aerial), never re-adding', () => {
    const { rerender } = render(<Harness mode="light" />);
    goLive(rerender, <Harness mode="light" />);
    const before = map().layers.get(CONTOUR_LAYER_ID);
    const light = before?.paint['line-color'];
    rerender(<Harness mode="light" aerial />);
    const after = map().layers.get(CONTOUR_LAYER_ID);
    expect(after).toBe(before);
    expect(after?.paint['line-color']).not.toEqual(light);
  });

  it('writes nothing to a map taken down by a theme switch, and draws anew on the next one', () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    const old = map();
    // The shell re-creates the map: the old one is gone, the new one not up yet.
    old.removed = true;
    shell.map = new FakeMap();
    shell.live = false;
    expect(() => rerender(<Harness mode="light" />)).not.toThrow();
    goLive(rerender, <Harness mode="light" />);
    expect(map().layers.has(CONTOUR_LAYER_ID)).toBe(true);
    expect(old.listening('sourcedata')).toBe(0);
  });

  it('writes nothing after the page leaves', () => {
    const { rerender, unmount } = render(<Harness />);
    goLive(rerender, <Harness />);
    map().removed = true;
    shell.live = false;
    expect(() => unmount()).not.toThrow();
  });
});

describe('the Bathy lines over the summer aerial — one order, however they came', () => {
  /** The layers whose order is the contract here, as the map holds them, bottom to top. */
  const ORDER = [
    AERIAL_GROUND_LAYER,
    'body-console-fill-body',
    SUMMER_AERIAL_LAYER,
    CONTOUR_LAYER_ID,
    'body-console-field-dots',
    'body-console-outline-body',
  ];
  const stack = () =>
    map()
      .getLayersOrder()
      .filter((id) => ORDER.includes(id));
  const photographIn = () =>
    waitFor(() => expect(map().layers.has(SUMMER_AERIAL_LAYER)).toBe(true));

  it('Bathy first, then the summer aerial: the photograph goes under the lines', async () => {
    const { rerender } = render(<Harness />);
    goLive(rerender, <Harness />);
    expect(map().layers.has(CONTOUR_LAYER_ID)).toBe(true);
    rerender(<Harness aerial />);
    await photographIn();
    expect(stack()).toEqual(ORDER);
  });

  it('the summer aerial first, then Bathy: the lines go over the photograph', async () => {
    const { rerender } = render(<Harness bathy={false} aerial />);
    goLive(rerender, <Harness bathy={false} aerial />);
    await photographIn();
    rerender(<Harness aerial />);
    expect(stack()).toEqual(ORDER);
  });

  it('the same order on the new map after a theme switch, both on', async () => {
    const { rerender } = render(<Harness aerial />);
    goLive(rerender, <Harness aerial />);
    await photographIn();
    map().removed = true;
    shell.map = new FakeMap();
    shell.live = false;
    rerender(<Harness mode="light" aerial />);
    goLive(rerender, <Harness mode="light" aerial />);
    await photographIn();
    expect(stack()).toEqual(ORDER);
  });

  it('Bathy off and on again over the photograph: back between it and the fields', async () => {
    const { rerender } = render(<Harness aerial />);
    goLive(rerender, <Harness aerial />);
    await photographIn();
    rerender(<Harness aerial bathy={false} />);
    expect(map().layers.has(CONTOUR_LAYER_ID)).toBe(false);
    rerender(<Harness aerial />);
    expect(stack()).toEqual(ORDER);
  });
});
