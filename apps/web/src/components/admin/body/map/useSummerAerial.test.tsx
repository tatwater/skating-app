import { quarterQuadAt } from '@skating/core';
import { act, renderHook, waitFor } from '@testing-library/react';
import type * as maplibregl from 'maplibre-gl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The summer aerial's hook (`useSummerAerial`) against a fake map that behaves as MapLibre does where
 * it matters here: **every write to a removed map throws**, events reach only the handlers listening,
 * and `isSourceLoaded` is what the test says. The page's `pmtiles` protocol is a stand-in that hands
 * out one archive instance per URL (and a fresh one on *Try again*), each with a header the test
 * resolves or fails; the index is fetched through the real `loadNaipIndex` over a mocked `fetch`.
 */

const PILOT =
  'https://pub-0123456789abcdef.r2.dev/dev/naip/pilot/champlain-nhma-me-ny/naip-summer-20261126.pmtiles';
const INDEX_URL = PILOT.replace(/\.pmtiles$/, '-cells.json');

/** A header read the test settles. */
function deferred<T>() {
  let resolve: (v: T) => void = () => {};
  let reject: (e: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const protocol = vi.hoisted(() => ({
  /** Every archive instance handed out, in order, with how it was asked for. */
  made: [] as { url: string; fresh: boolean; header: () => Promise<unknown> }[],
  /** What the next instance's header read does. */
  header: (() => Promise.resolve({ minZoom: 7, maxZoom: 17 })) as () => Promise<unknown>,
}));

vi.mock('@/lib/mapCanvas', () => ({
  pmtilesArchive: (url: string) => {
    const known = [...protocol.made].reverse().find((m) => m.url === url);
    if (known) return { getHeader: known.header };
    const made = { url, fresh: false, header: protocol.header };
    protocol.made.push(made);
    return { getHeader: made.header };
  },
  replacePmtilesArchive: (url: string) => {
    const made = { url, fresh: true, header: protocol.header };
    protocol.made.push(made);
    return { getHeader: made.header };
  },
}));

const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock('@sentry/tanstackstart-react', () => sentry);
vi.mock('@/lib/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/env')>();
  return { ...actual, isConfigured: { ...actual.isConfigured, sentry: true } };
});

const { AERIAL_PAINT, forgetAerialReport, useSummerAerial } = await import('./consoleAerial');
const { forgetNaipIndex, tilesUnder } = await import('./summerAerial');

/** Champlain's north end on the pilot: a New York 2024 cell beside a Vermont 2025 one. */
const INDEX = {
  version: 1,
  archive: 'naip-summer-20261126.pmtiles',
  flights: [
    { date: '2024-07-14', gsd: 0.6, state: 'NY' },
    { date: '2025-08-02', gsd: 0.3, state: 'VT' },
  ],
  cells: { [quarterQuadAt(44.95, -73.3)]: [0], [quarterQuadAt(44.95, -73.2)]: [1] },
};
const NY_VIEW = { minLat: 44.94, minLng: -73.31, maxLat: 44.96, maxLng: -73.29 };
const ACROSS = { minLat: 44.94, minLng: -73.31, maxLat: 44.96, maxLng: -73.19 };
const QUEBEC = { minLat: 45.1, minLng: -73.4, maxLat: 45.2, maxLng: -73.2 };

type Handler = (e: unknown) => void;

class FakeMap {
  removed = false;
  sources = new Map<string, unknown>();
  layers = new Map<string, { spec: unknown; before?: string }>();
  order = [
    'water',
    'body-console-fill-body',
    'body-console-field-dots',
    'body-console-outline-body',
  ];
  handlers = new Map<string, Set<Handler>>();
  bounds = NY_VIEW;
  zoom = 12;
  loadedSource = false;
  adds = 0;
  private check() {
    if (this.removed) throw new Error('Style is not done loading.');
  }
  addSource(id: string, spec: unknown) {
    this.check();
    this.adds++;
    this.sources.set(id, spec);
  }
  removeSource(id: string) {
    this.check();
    this.sources.delete(id);
  }
  getSource(id: string) {
    return this.sources.get(id);
  }
  addLayer(spec: { id: string }, before?: string) {
    this.check();
    this.layers.set(spec.id, { spec, ...(before !== undefined && { before }) });
  }
  removeLayer(id: string) {
    this.check();
    this.layers.delete(id);
  }
  getLayer(id: string) {
    return this.layers.get(id);
  }
  getLayersOrder() {
    return [...this.order];
  }
  isSourceLoaded(id: string) {
    if (!this.sources.has(id)) throw new Error(`There is no source with ID '${id}'`);
    return this.loadedSource;
  }
  getBounds() {
    const b = this.bounds;
    return {
      getSouth: () => b.minLat,
      getNorth: () => b.maxLat,
      getWest: () => b.minLng,
      getEast: () => b.maxLng,
    };
  }
  getZoom() {
    return this.zoom;
  }
  on(ev: string, fn: Handler) {
    if (!this.handlers.has(ev)) this.handlers.set(ev, new Set());
    this.handlers.get(ev)?.add(fn);
  }
  off(ev: string, fn: Handler) {
    this.handlers.get(ev)?.delete(fn);
  }
  fire(ev: string, e: Record<string, unknown> = {}) {
    for (const fn of this.handlers.get(ev) ?? []) fn(e);
  }
  /** A tile of this source came. */
  tileIn(key: string) {
    this.fire('sourcedata', { sourceId: 'summer-aerial', tile: tileOf(key) });
  }
  /** A tile of this source failed. */
  tileFailed(key: string) {
    this.fire('error', { sourceId: 'summer-aerial', tile: tileOf(key), error: new Error('x') });
  }
  /** Every tile it wants is in: MapLibre's `sourcedata` with `isSourceLoaded`. */
  settle() {
    this.loadedSource = true;
    this.fire('sourcedata', { sourceId: 'summer-aerial' });
  }
  /** The operator panned: MapLibre says so once it settles. */
  panTo(bounds: typeof NY_VIEW, zoom = this.zoom) {
    this.bounds = bounds;
    this.zoom = zoom;
    this.fire('moveend');
  }
}

const tileOf = (key: string) => {
  const [z, x, y] = key.split('/').map(Number);
  return { tileID: { canonical: { z, x, y } } };
};
const asMap = (m: FakeMap) => m as unknown as maplibregl.Map;

let fetchSpy: ReturnType<typeof vi.spyOn>;
const answer = (json: unknown) => ({ ok: true, status: 200, json: async () => json }) as Response;

beforeEach(() => {
  protocol.made = [];
  protocol.header = () => Promise.resolve({ minZoom: 7, maxZoom: 17 });
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(answer(INDEX));
});
afterEach(() => {
  vi.restoreAllMocks();
  forgetNaipIndex();
  forgetAerialReport();
  sentry.captureException.mockClear();
});

/** The hook on `map` (live, or down when `null`), with the switch and the URL as said. */
function mount(map: FakeMap | null, { on = true, url = PILOT } = {}) {
  const live = { map };
  const accessor = () => () => (live.map === null ? null : asMap(live.map));
  const hook = renderHook(
    ({ liveMap, on: o, url: u }) => useSummerAerial({ liveMap, on: o, url: u }),
    { initialProps: { liveMap: accessor(), on, url } },
  );
  return {
    ...hook,
    /** Another map comes up (a theme switch re-creates it): a new accessor, as the shell gives. */
    swap(next: FakeMap | null) {
      live.map = next;
      hook.rerender({ liveMap: accessor(), on, url });
    },
    setOn(o: boolean) {
      on = o;
      hook.rerender({ liveMap: accessor(), on: o, url });
    },
  };
}

describe('useSummerAerial — off, or no archive', () => {
  it('draws nothing and asks nothing while off', async () => {
    const map = new FakeMap();
    const { result } = mount(map, { on: false });
    await act(async () => {});
    expect(result.current).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(map.sources.size).toBe(0);
  });

  it('with no archive configured: no layer, no credit, nothing fetched, whatever the switch', async () => {
    const map = new FakeMap();
    const { result } = mount(map, { url: '  ' });
    await act(async () => {});
    expect(result.current).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(protocol.made).toHaveLength(0);
    expect(map.sources.size).toBe(0);
  });

  it('waits for a live map: nothing is asked of a map that isn’t up', async () => {
    const { result } = mount(null);
    await act(async () => {});
    expect(result.current).toMatchObject({ load: 'loading', credit: null });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('useSummerAerial — never undated (D318)', () => {
  it('adds nothing until the index is in, though the header is', async () => {
    const index = deferred<Response>();
    fetchSpy.mockReturnValueOnce(index.promise);
    const map = new FakeMap();
    const { result } = mount(map);
    await act(async () => {});
    // The header read went to the shared protocol's own instance, in parallel with the index.
    expect(protocol.made).toEqual([expect.objectContaining({ url: PILOT, fresh: false })]);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(INDEX_URL);
    expect(map.sources.size).toBe(0);
    expect(result.current).toMatchObject({ load: 'loading', credit: null });
    await act(async () => index.resolve(answer(INDEX)));
    expect(map.sources.has('summer-aerial')).toBe(true);
    expect(result.current).toMatchObject({ load: 'loading', credit: 'NAIP Jul 2024' });
  });

  it('adds nothing until the header is in, though the index is', async () => {
    const header = deferred<unknown>();
    protocol.header = () => header.promise;
    const map = new FakeMap();
    const { result } = mount(map);
    await act(async () => {});
    expect(map.sources.size).toBe(0);
    expect(result.current?.credit).toBeNull();
    await act(async () => header.resolve({}));
    expect(map.sources.has('summer-aerial')).toBe(true);
  });

  it('an index that fails is the layer failing: Didn’t load, nothing drawn, not reported', async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const map = new FakeMap();
    const { result } = mount(map);
    await waitFor(() => expect(result.current?.load).toBe('failed'));
    expect(result.current?.credit).toBeNull();
    expect(result.current?.onRetry).toBeTypeOf('function');
    expect(map.sources.size).toBe(0);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('a header that fails is the layer failing too', async () => {
    protocol.header = () => Promise.reject(new Error('503'));
    const map = new FakeMap();
    const { result } = mount(map);
    await waitFor(() => expect(result.current?.load).toBe('failed'));
    expect(map.sources.size).toBe(0);
  });

  it('an index naming another archive fails the layer and is reported once a session', async () => {
    fetchSpy.mockResolvedValue(answer({ ...INDEX, archive: 'naip-summer-20250101.pmtiles' }));
    const first = new FakeMap();
    const a = mount(first);
    await waitFor(() => expect(a.result.current?.load).toBe('failed'));
    expect(first.sources.size).toBe(0);
    const b = mount(new FakeMap());
    await waitFor(() => expect(b.result.current?.load).toBe('failed'));
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('a URL that names no archive fails the layer — reported, never a crash', async () => {
    const map = new FakeMap();
    const { result } = mount(map, { url: 'https://x.r2.dev/dev/naip/' });
    await waitFor(() => expect(result.current?.load).toBe('failed'));
    expect(map.sources.size).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('reports a URL that names no archive without the URL: a query may carry a token', async () => {
    const map = new FakeMap();
    const { result } = mount(map, { url: 'https://x.r2.dev/dev/naip/?token=s3cret-value' });
    await waitFor(() => expect(result.current?.load).toBe('failed'));
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
    const [reported, context] = sentry.captureException.mock.calls[0] ?? [];
    // Everything Sentry would carry: the message, the stack, every cause, the context.
    const carried: string[] = [JSON.stringify(context ?? null)];
    for (let e: unknown = reported; e instanceof Error; e = e.cause) {
      carried.push(e.message, e.stack ?? '');
    }
    expect(carried.join('\n')).not.toMatch(/s3cret|r2\.dev|token/);
  });

  it('a retry that refuses at once (a URL that names no archive) is never stuck on Trying again…', async () => {
    const map = new FakeMap();
    const { result } = mount(map, { url: 'https://x.r2.dev/dev/naip/' });
    await waitFor(() => expect(result.current?.load).toBe('failed'));
    act(() => result.current?.onRetry?.());
    await act(async () => {});
    expect(result.current).toMatchObject({ load: 'failed', pending: false });
  });
});

describe('useSummerAerial — on the live map', () => {
  /** Mounted and its dates in: the source is on the map. */
  async function drawn(view = NY_VIEW, zoom = 12) {
    const map = new FakeMap();
    map.bounds = view;
    map.zoom = zoom;
    const hook = mount(map);
    await waitFor(() => expect(map.sources.has('summer-aerial')).toBe(true));
    return { map, ...hook };
  }

  it('lays the photograph at the console’s raster band, painted, from the archive’s URL', async () => {
    const { map } = await drawn();
    expect(map.sources.get('summer-aerial')).toEqual({
      type: 'raster',
      url: `pmtiles://${PILOT}`,
      tileSize: 512,
      attribution: 'USDA NAIP',
    });
    expect(map.layers.get('summer-aerial')).toEqual({
      before: 'body-console-field-dots',
      spec: { id: 'summer-aerial', type: 'raster', source: 'summer-aerial', paint: AERIAL_PAINT },
    });
  });

  it('is loading until the first view settles, then in — and a later pan never says loading', async () => {
    const { map, result } = await drawn();
    expect(result.current?.load).toBe('loading');
    act(() => {
      for (const t of tilesUnder(NY_VIEW, 12)) map.tileIn(t);
      map.settle();
    });
    expect(result.current).toMatchObject({ load: 'loaded', credit: 'NAIP Jul 2024' });
    map.loadedSource = false;
    act(() => map.panTo(ACROSS));
    expect(result.current).toMatchObject({ load: 'loaded', credit: 'NAIP Jul 2024 – Aug 2025' });
  });

  it('dates the view on every pan: none in view past the border, zoom in below the floor', async () => {
    const { map, result } = await drawn();
    act(() => map.settle());
    act(() => map.panTo(QUEBEC));
    expect(result.current).toMatchObject({ load: 'none', credit: null });
    act(() => map.panTo(ACROSS, 6));
    expect(result.current).toMatchObject({ load: 'zoomIn', credit: null });
    act(() => map.panTo(NY_VIEW, 12));
    expect(result.current).toMatchObject({ load: 'loaded', credit: 'NAIP Jul 2024' });
  });

  it('Part didn’t load from a failed tile under the view; in again once it leaves the view', async () => {
    const { map, result } = await drawn(ACROSS);
    const ny = tilesUnder(NY_VIEW, 12);
    const first = [...ny][0] as string;
    // A tile on the Vermont side: under the view across the line, not under New York's.
    const second = [...tilesUnder(ACROSS, 12)].find((t) => !ny.has(t)) as string;
    act(() => {
      map.tileIn(first);
      map.loadedSource = true;
      // The last tile to answer failed: no `sourcedata` follows it, the error settles the view.
      map.tileFailed(second);
    });
    expect(result.current).toMatchObject({ load: 'partial', credit: 'NAIP Jul 2024 – Aug 2025' });
    expect(result.current?.onRetry).toBeTypeOf('function');
    act(() => map.panTo(NY_VIEW));
    expect(result.current?.load).toBe('loaded');
    act(() => map.panTo(ACROSS));
    expect(result.current?.load).toBe('partial');
  });

  it('Didn’t load — keeping its dates — when every tile that answered failed', async () => {
    const { map, result } = await drawn();
    act(() => {
      map.loadedSource = true;
      for (const t of tilesUnder(NY_VIEW, 12)) map.tileFailed(t);
    });
    expect(result.current).toMatchObject({ load: 'failed', credit: 'NAIP Jul 2024' });
  });

  it('Didn’t load from the archive itself failing (an error with no tile)', async () => {
    const { map, result } = await drawn();
    act(() => map.fire('error', { sourceId: 'summer-aerial', error: new Error('x') }));
    expect(result.current?.load).toBe('failed');
  });

  it('hears only its own source', async () => {
    const { map, result } = await drawn();
    act(() => {
      map.fire('error', { sourceId: 'basemap', error: new Error('x') });
      map.loadedSource = true;
      map.fire('sourcedata', { sourceId: 'basemap' });
    });
    expect(result.current?.load).toBe('loading');
  });

  it('Try again replaces the archive’s instance on the protocol and adds the source again', async () => {
    const { map, result } = await drawn();
    act(() => {
      map.loadedSource = true;
      for (const t of tilesUnder(NY_VIEW, 12)) map.tileFailed(t);
    });
    expect(result.current?.load).toBe('failed');
    const added = map.adds;
    act(() => result.current?.onRetry?.());
    // Trying again… while the answer is out.
    expect(result.current).toMatchObject({ load: 'loading', pending: true });
    await waitFor(() => expect(map.adds).toBe(added + 1));
    expect(protocol.made.at(-1)).toEqual(expect.objectContaining({ url: PILOT, fresh: true }));
    act(() => {
      for (const t of tilesUnder(NY_VIEW, 12)) map.tileIn(t);
      map.settle();
    });
    expect(result.current).toMatchObject({ load: 'loaded' });
    expect(result.current?.pending).toBeUndefined();
    expect(result.current?.onRetry).toBeUndefined();
  });

  it('Try again after a failed index asks for the index again', async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const map = new FakeMap();
    const { result } = mount(map);
    await waitFor(() => expect(result.current?.load).toBe('failed'));
    act(() => result.current?.onRetry?.());
    await waitFor(() => expect(map.sources.has('summer-aerial')).toBe(true));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('a retry that fails again offers Try again again — never stuck on Trying again…', async () => {
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'));
    const map = new FakeMap();
    const { result } = mount(map);
    await waitFor(() => expect(result.current?.load).toBe('failed'));
    act(() => result.current?.onRetry?.());
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current?.pending).toBe(false));
    expect(result.current?.load).toBe('failed');
  });

  it('off takes the layer and the source off, and the credit with them', async () => {
    const { map, result, setOn } = await drawn();
    setOn(false);
    expect(result.current).toBeNull();
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
  });

  it('off forgets a Try again still out: the next switch on is an ordinary load, never Trying again…', async () => {
    const { map, result, setOn } = await drawn();
    act(() => {
      map.loadedSource = true;
      for (const t of tilesUnder(NY_VIEW, 12)) map.tileFailed(t);
    });
    act(() => result.current?.onRetry?.());
    expect(result.current).toMatchObject({ load: 'loading', pending: true });
    setOn(false);
    setOn(true);
    expect(result.current?.load).toBe('loading');
    expect(result.current?.pending).toBeUndefined();
    expect(result.current?.onRetry).toBeUndefined();
    await waitFor(() => expect(map.sources.has('summer-aerial')).toBe(true));
  });

  it('only the live map is written to: a theme switch’s new map gets it anew, the old one nothing', async () => {
    const { map: old, result, swap } = await drawn();
    // The old map goes with its style: any write to it now throws.
    old.removed = true;
    swap(null);
    expect(result.current).toMatchObject({ load: 'loading', credit: null });
    const next = new FakeMap();
    swap(next);
    await waitFor(() => expect(next.sources.has('summer-aerial')).toBe(true));
    // The index was kept for the session; the header is read through the new protocol's instance.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(result.current?.credit).toBe('NAIP Jul 2024');
  });

  it('never writes to a map taken down while its index was on the way', async () => {
    const index = deferred<Response>();
    fetchSpy.mockReturnValueOnce(index.promise);
    const map = new FakeMap();
    const { swap } = mount(map);
    await act(async () => {});
    map.removed = true;
    swap(null);
    await act(async () => index.resolve(answer(INDEX)));
    expect(map.sources.size).toBe(0);
  });
});
