import type { MapOutline, MapRow, MapTileKey, OutlineLod } from '@skating/core';
import { mapTileId, OUTLINE_TILE_MAX_VERTICES, outlineKey } from '@skating/core';
import { getFunctionName } from 'convex/server';
import { describe, expect, it, vi } from 'vitest';
import {
  createIdbOutlineStore,
  type OutlineAnswer,
  OutlineCache,
  type OutlineClient,
  OutlineFetcher,
  type OutlineStore,
} from './outlineCache';

// ── Fixtures ──────────────────────────────────────────────────────────────────────────────────

const square = (n: number): MapOutline => ({
  type: 'Polygon',
  coordinates: [
    [
      [n, n],
      [n + 1, n],
      [n + 1, n + 1],
      [n, n],
    ],
  ],
});

function row(id: string, stamp = 's1', over: Partial<MapRow> = {}): MapRow {
  return {
    id,
    name: id,
    type: 'lakePond',
    standing: 'active',
    anchor: { lat: 44.5, lng: -73.2 },
    centroid: { lat: 44.5, lng: -73.2 },
    bbox: { minLat: 44.4, minLng: -73.3, maxLat: 44.6, maxLng: -73.1 },
    stamp,
    coarseVertices: 10,
    fullVertices: 40,
    ...over,
  };
}

const TILE_A: MapTileKey = { zoom: 10, x: 75, y: 95 };
const TILE_B: MapTileKey = { zoom: 10, x: 76, y: 95 };

/**
 * A server that answers `mapTiles.outline` and `mapTiles.mapOutlines` from a table of current stamps,
 * counting every call; `hold` keeps answers back until `release`, to watch what's in flight.
 */
function fakeServer(opts: { tiles?: Record<string, string[]>; heavy?: Set<string> } = {}) {
  const stamps = new Map<string, string>();
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  let held: (() => void)[] | null = null;
  let inFlight = 0;
  let maxInFlight = 0;
  const answer = <T>(value: () => T): Promise<T> => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    return new Promise<T>((resolve, reject) => {
      const go = () => {
        inFlight--;
        try {
          resolve(value());
        } catch (e) {
          reject(e);
        }
      };
      if (held) held.push(go);
      else queueMicrotask(go);
    });
  };
  const client: OutlineClient = {
    query: ((ref: unknown, args: Record<string, unknown>) => {
      const name = getFunctionName(ref as never);
      calls.push({ name, args });
      if (name === 'mapTiles:outline') {
        return answer<OutlineAnswer>(() => {
          if (stamps.get('fail') === args.id) throw new Error('network');
          const current = stamps.get(args.id as string);
          if (current === undefined) return { status: 'gone' };
          if (current !== args.stamp) return { status: 'moved', stamp: current };
          return { status: 'ok', stamp: current, polygon: square(1) };
        });
      }
      if (name === 'mapTiles:mapOutlines') {
        const tile = args.tile as MapTileKey;
        const ids = opts.tiles?.[mapTileId(tile)] ?? [];
        return answer(() => ({
          lod: (tile.zoom >= 11 ? 'full' : 'coarse') as OutlineLod,
          outlines: ids
            .filter((id) => !opts.heavy?.has(id) && stamps.has(id))
            .map((id) => ({ id, stamp: stamps.get(id) as string, polygon: square(2) })),
          alone: ids
            .filter((id) => opts.heavy?.has(id) && stamps.has(id))
            .map((id) => ({ id, stamp: stamps.get(id) as string })),
        }));
      }
      throw new Error(`unexpected ${name}`);
    }) as OutlineClient['query'],
  };
  return {
    client,
    stamps,
    calls,
    count: (name: string) => calls.filter((c) => c.name === name).length,
    hold: () => {
      held = [];
    },
    release: () => {
      const go = held ?? [];
      held = null;
      for (const g of go) g();
    },
    maxInFlight: () => maxInFlight,
  };
}

/** A persistent store in memory, shared across caches as a reload shares IndexedDB. */
function memoryStore(fail: { get?: boolean; put?: boolean; throws?: boolean } = {}) {
  const rows = new Map<string, MapOutline>();
  let gets = 0;
  const store: OutlineStore = {
    getMany: async (keys) => {
      if (fail.throws) throw new Error('sync');
      gets++;
      if (fail.get) throw new Error('get failed');
      return new Map(keys.flatMap((k) => (rows.has(k) ? [[k, rows.get(k) as MapOutline]] : [])));
    },
    putMany: (entries) => {
      if (fail.throws) throw new Error('sync');
      if (fail.put) return Promise.reject(new Error('put failed'));
      for (const e of entries) rows.set(e.key, e.polygon);
      return Promise.resolve();
    },
  };
  return { store, rows, gets: () => gets };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

// ── fetchOutline ──────────────────────────────────────────────────────────────────────────────

describe('fetchOutline — the one per-body read', () => {
  it('reads once per (id, stamp, lod), across two caches sharing a store (a reload)', async () => {
    const server = fakeServer();
    server.stamps.set('a', 's1');
    const disk = memoryStore();
    const first = new OutlineCache({ store: disk.store });
    expect((await first.fetchOutline(server.client, 'a', 's1', 'coarse')).status).toBe('ok');
    expect((await first.fetchOutline(server.client, 'a', 's1', 'coarse')).status).toBe('ok');
    await settle();
    const second = new OutlineCache({ store: disk.store });
    const again = await second.fetchOutline(server.client, 'a', 's1', 'coarse');
    expect(again).toEqual({ status: 'ok', stamp: 's1', polygon: square(1) });
    expect(server.count('mapTiles:outline')).toBe(1);
    expect(second.get(outlineKey('a', 's1', 'coarse'))).toEqual(square(1));
  });

  it('keys by the stamp: a new stamp reads again, and both are kept', async () => {
    const server = fakeServer();
    const cache = new OutlineCache();
    server.stamps.set('a', 's1');
    await cache.fetchOutline(server.client, 'a', 's1', 'coarse');
    server.stamps.set('a', 's2');
    await cache.fetchOutline(server.client, 'a', 's2', 'coarse');
    expect(server.count('mapTiles:outline')).toBe(2);
    expect(cache.has(outlineKey('a', 's1', 'coarse'))).toBe(true);
    expect(cache.has(outlineKey('a', 's2', 'coarse'))).toBe(true);
  });

  it('keys by the level: coarse and full are two reads', async () => {
    const server = fakeServer();
    const cache = new OutlineCache();
    server.stamps.set('a', 's1');
    await cache.fetchOutline(server.client, 'a', 's1', 'coarse');
    await cache.fetchOutline(server.client, 'a', 's1', 'full');
    expect(server.calls.map((c) => c.args.lod)).toEqual(['coarse', 'full']);
  });

  it('shares one read between concurrent asks for one key', async () => {
    const server = fakeServer();
    const cache = new OutlineCache();
    server.stamps.set('a', 's1');
    await Promise.all([
      cache.fetchOutline(server.client, 'a', 's1', 'coarse'),
      cache.fetchOutline(server.client, 'a', 's1', 'coarse'),
    ]);
    expect(server.count('mapTiles:outline')).toBe(1);
  });

  it('keeps nothing for moved or gone', async () => {
    const server = fakeServer();
    const cache = new OutlineCache();
    server.stamps.set('a', 's2');
    expect(await cache.fetchOutline(server.client, 'a', 's1', 'coarse')).toEqual({
      status: 'moved',
      stamp: 's2',
    });
    expect(await cache.fetchOutline(server.client, 'b', 's1', 'coarse')).toEqual({
      status: 'gone',
    });
    expect(cache.has(outlineKey('a', 's1', 'coarse'))).toBe(false);
    expect(cache.getVersion()).toBe(0);
  });

  it('runs from memory alone when the store rejects, throws, or is absent', async () => {
    for (const fail of [{ get: true }, { put: true }, { throws: true }]) {
      const server = fakeServer();
      server.stamps.set('a', 's1');
      const cache = new OutlineCache({ store: memoryStore(fail).store });
      const answer = await cache.fetchOutline(server.client, 'a', 's1', 'coarse');
      expect(answer.status).toBe('ok');
      await settle();
      expect(cache.persistent).toBe(false);
      await cache.fetchOutline(server.client, 'a', 's1', 'coarse');
      expect(server.count('mapTiles:outline')).toBe(1);
    }
    const server = fakeServer();
    server.stamps.set('a', 's1');
    const bare = new OutlineCache({ store: null });
    expect((await bare.fetchOutline(server.client, 'a', 's1', 'coarse')).status).toBe('ok');
  });

  it('drops a store whose write throws outright', () => {
    const cache = new OutlineCache({
      store: {
        getMany: async () => new Map(),
        putMany: () => {
          throw new Error('sync');
        },
      },
    });
    cache.remember([{ key: 'a', polygon: square(1) }]);
    expect(cache.persistent).toBe(false);
    expect(cache.has('a')).toBe(true);
  });

  it('stops asking a store after it fails once', async () => {
    const disk = memoryStore({ get: true });
    const cache = new OutlineCache({ store: disk.store });
    await cache.probe(['x']);
    await cache.probe(['y']);
    expect(disk.gets()).toBe(1);
  });

  it('lets the longest-held go past the memory cap', async () => {
    const cache = new OutlineCache({ memoryMax: 2 });
    cache.remember([
      { key: 'a', polygon: square(1) },
      { key: 'b', polygon: square(2) },
      { key: 'c', polygon: square(3) },
    ]);
    expect([cache.has('a'), cache.has('b'), cache.has('c')]).toEqual([false, true, true]);
  });

  it('tells subscribers when an outline lands', () => {
    const cache = new OutlineCache();
    let told = 0;
    const off = cache.subscribe(() => told++);
    cache.remember([{ key: 'a', polygon: square(1) }]);
    cache.remember([]);
    off();
    cache.remember([{ key: 'b', polygon: square(1) }]);
    expect(told).toBe(1);
  });
});

// ── The fetcher ───────────────────────────────────────────────────────────────────────────────

describe('OutlineFetcher — what the map lacks, asked once', () => {
  const tileOfFor =
    (map: Record<string, MapTileKey>) =>
    (id: string): MapTileKey | undefined =>
      map[id];

  it('asks a tile once for all its outlines, and nothing on a second pass', async () => {
    const server = fakeServer({ tiles: { [mapTileId(TILE_A)]: ['a', 'b'] } });
    server.stamps.set('a', 's1');
    server.stamps.set('b', 's1');
    const fetcher = new OutlineFetcher(new OutlineCache());
    const rows = [row('a'), row('b')];
    const tileOf = tileOfFor({ a: TILE_A, b: TILE_A });
    fetcher.want(server.client, rows, 'coarse', tileOf);
    fetcher.want(server.client, rows, 'coarse', tileOf);
    await settle();
    fetcher.want(server.client, rows, 'coarse', tileOf);
    await settle();
    expect(server.count('mapTiles:mapOutlines')).toBe(1);
    expect(server.count('mapTiles:outline')).toBe(0);
    expect(fetcher.cache.get(outlineKey('a', 's1', 'coarse'))).toEqual(square(2));
  });

  it("doesn't ask a tile again while its outlines are on the way", async () => {
    const server = fakeServer({ tiles: { [mapTileId(TILE_A)]: ['a', 'b'] } });
    server.stamps.set('a', 's1');
    server.stamps.set('b', 's1');
    const fetcher = new OutlineFetcher(new OutlineCache());
    const rows = [row('a'), row('b')];
    const tileOf = tileOfFor({ a: TILE_A, b: TILE_A });
    server.hold();
    fetcher.want(server.client, rows, 'coarse', tileOf);
    await settle();
    expect(server.count('mapTiles:mapOutlines')).toBe(1);
    // A re-render while the tile's answer is out (one more row in view, say) asks nothing new.
    fetcher.want(server.client, rows, 'coarse', tileOf);
    fetcher.want(server.client, [rows[1] as MapRow], 'coarse', tileOf);
    server.release();
    await settle();
    expect(server.count('mapTiles:mapOutlines')).toBe(1);
  });

  it('reads the store before the server: a reload asks the server nothing', async () => {
    const server = fakeServer({ tiles: { [mapTileId(TILE_A)]: ['a'] } });
    server.stamps.set('a', 's1');
    const disk = memoryStore();
    const tileOf = tileOfFor({ a: TILE_A });
    new OutlineFetcher(new OutlineCache({ store: disk.store })).want(
      server.client,
      [row('a')],
      'coarse',
      tileOf,
    );
    await settle();
    const reloaded = new OutlineFetcher(new OutlineCache({ store: disk.store }));
    reloaded.want(server.client, [row('a')], 'coarse', tileOf);
    await settle();
    expect(server.count('mapTiles:mapOutlines')).toBe(1);
    expect(reloaded.cache.has(outlineKey('a', 's1', 'coarse'))).toBe(true);
  });

  it('asks again for a tile whose row carries a new stamp', async () => {
    const server = fakeServer({ tiles: { [mapTileId(TILE_A)]: ['a'] } });
    server.stamps.set('a', 's1');
    const fetcher = new OutlineFetcher(new OutlineCache());
    const tileOf = tileOfFor({ a: TILE_A });
    fetcher.want(server.client, [row('a', 's1')], 'coarse', tileOf);
    await settle();
    server.stamps.set('a', 's2');
    fetcher.want(server.client, [row('a', 's2')], 'coarse', tileOf);
    await settle();
    expect(server.count('mapTiles:mapOutlines')).toBe(2);
    expect(fetcher.cache.has(outlineKey('a', 's2', 'coarse'))).toBe(true);
  });

  it("marks a row the tile left out (a stale stamp) and doesn't ask for it again", async () => {
    const server = fakeServer({ tiles: { [mapTileId(TILE_A)]: ['a'] } });
    server.stamps.set('a', 's2');
    const fetcher = new OutlineFetcher(new OutlineCache());
    const tileOf = tileOfFor({ a: TILE_A });
    fetcher.want(server.client, [row('a', 's1')], 'coarse', tileOf);
    await settle();
    fetcher.want(server.client, [row('a', 's1')], 'coarse', tileOf);
    await settle();
    // The tile answers s2's outline, not the s1 the row asked for: kept, and s1 is never asked again.
    expect(server.count('mapTiles:mapOutlines')).toBe(1);
    expect(fetcher.dead.has(outlineKey('a', 's1', 'coarse'))).toBe(true);
  });

  it('asks a favorite no tile holds, and a body too large for a tile, one by one', async () => {
    const server = fakeServer({ tiles: { [mapTileId(TILE_A)]: ['a'] } });
    for (const id of ['a', 'fav', 'huge']) server.stamps.set(id, 's1');
    const fetcher = new OutlineFetcher(new OutlineCache());
    const rows = [
      row('a'),
      row('fav'),
      row('huge', 's1', { coarseVertices: OUTLINE_TILE_MAX_VERTICES + 1 }),
    ];
    fetcher.want(server.client, rows, 'coarse', tileOfFor({ a: TILE_A, huge: TILE_A }));
    await settle();
    expect(server.calls.filter((c) => c.name === 'mapTiles:outline').map((c) => c.args.id)).toEqual(
      ['fav', 'huge'],
    );
    expect(server.count('mapTiles:mapOutlines')).toBe(1);
  });

  it("asks the bodies a tile's answer names alone, once", async () => {
    const server = fakeServer({
      tiles: { [mapTileId(TILE_A)]: ['a', 'lake'] },
      heavy: new Set(['lake']),
    });
    server.stamps.set('a', 's1');
    server.stamps.set('lake', 's1');
    const fetcher = new OutlineFetcher(new OutlineCache());
    // The row undercounts (another level's count): the tile's answer is what sends it alone.
    fetcher.want(
      server.client,
      [row('a'), row('lake')],
      'coarse',
      tileOfFor({ a: TILE_A, lake: TILE_A }),
    );
    await settle();
    expect(server.calls.filter((c) => c.name === 'mapTiles:outline').map((c) => c.args.id)).toEqual(
      ['lake'],
    );
    expect(fetcher.cache.has(outlineKey('lake', 's1', 'coarse'))).toBe(true);
  });

  it('drops gone; after moved asks the new stamp only once a row carries it', async () => {
    const server = fakeServer();
    server.stamps.set('m', 's2');
    const fetcher = new OutlineFetcher(new OutlineCache());
    const none = () => undefined;
    fetcher.want(server.client, [row('m', 's1'), row('g', 's1')], 'coarse', none);
    await settle();
    fetcher.want(server.client, [row('m', 's1'), row('g', 's1')], 'coarse', none);
    await settle();
    expect(server.count('mapTiles:outline')).toBe(2);
    expect(fetcher.cache.has(outlineKey('m', 's2', 'coarse'))).toBe(false);
    fetcher.want(server.client, [row('m', 's2')], 'coarse', none);
    await settle();
    expect(server.count('mapTiles:outline')).toBe(3);
    expect(fetcher.cache.has(outlineKey('m', 's2', 'coarse'))).toBe(true);
  });

  it('retries a read that failed on the next pass', async () => {
    const server = fakeServer();
    server.stamps.set('a', 's1');
    server.stamps.set('fail', 'a');
    const fetcher = new OutlineFetcher(new OutlineCache());
    const none = () => undefined;
    fetcher.want(server.client, [row('a')], 'coarse', none);
    await settle();
    expect(fetcher.cache.has(outlineKey('a', 's1', 'coarse'))).toBe(false);
    server.stamps.delete('fail');
    fetcher.want(server.client, [row('a')], 'coarse', none);
    await settle();
    expect(fetcher.cache.has(outlineKey('a', 's1', 'coarse'))).toBe(true);
  });

  it('keeps at most a few reads in flight', async () => {
    const server = fakeServer();
    const rows = Array.from({ length: 12 }, (_, i) => row(`b${i}`));
    for (const r of rows) server.stamps.set(r.id, 's1');
    const fetcher = new OutlineFetcher(new OutlineCache(), 3);
    server.hold();
    fetcher.want(server.client, rows, 'coarse', () => undefined);
    await settle();
    server.release();
    for (let i = 0; i < 6; i++) {
      await settle();
      server.release();
    }
    await settle();
    expect(server.maxInFlight()).toBe(3);
    expect(server.count('mapTiles:outline')).toBe(12);
  });

  it('fetches two tiles once each', async () => {
    const server = fakeServer({
      tiles: { [mapTileId(TILE_A)]: ['a'], [mapTileId(TILE_B)]: ['b'] },
    });
    server.stamps.set('a', 's1');
    server.stamps.set('b', 's1');
    const fetcher = new OutlineFetcher(new OutlineCache());
    fetcher.want(
      server.client,
      [row('a'), row('b')],
      'coarse',
      tileOfFor({ a: TILE_A, b: TILE_B }),
    );
    await settle();
    expect(server.calls.map((c) => mapTileId(c.args.tile as MapTileKey))).toEqual([
      mapTileId(TILE_A),
      mapTileId(TILE_B),
    ]);
  });
});

// ── The IndexedDB store ───────────────────────────────────────────────────────────────────────

interface FakeFaults {
  open?: 'throw' | 'error' | 'blocked' | 'hang';
  /** Writes abort with `QuotaExceededError` this many more times. */
  quota?: number;
}

/**
 * A minimal in-memory `IDBFactory`: what `createIdbOutlineStore` calls and no more — jsdom and Node
 * have no IndexedDB, and `fake-indexeddb` isn't a dependency. A transaction's requests run in order
 * when it commits; an abort leaves nothing behind. Rows survive a reopen, as a reload's would.
 */
function fakeIdb() {
  const rows = new Map<string, { key: string; polygon: MapOutline; usedAt: number }>();
  const faults: FakeFaults = {};
  let opens = 0;
  const fail = (name: string) => new DOMException(`fake ${name}`, name);
  const db = {
    onversionchange: null as (() => void) | null,
    close: () => {},
    createObjectStore: () => ({ createIndex: () => {} }),
    transaction: () => {
      const ops: (() => void)[] = [];
      let writes = false;
      const req = <T>(run: () => T) => {
        const r = { result: undefined as T | undefined };
        ops.push(() => {
          r.result = run();
        });
        return r;
      };
      const store = {
        get: (key: string) => req(() => rows.get(key)),
        put: (value: { key: string; polygon: MapOutline; usedAt: number }) => {
          writes = true;
          ops.push(() => rows.set(value.key, value));
        },
        delete: (key: string) => {
          writes = true;
          ops.push(() => rows.delete(key));
        },
        count: () => req(() => rows.size),
        index: () => ({
          getAllKeys: (_q: null, n: number) =>
            req(() =>
              [...rows.values()]
                .sort((a, b) => a.usedAt - b.usedAt)
                .slice(0, n)
                .map((r) => r.key),
            ),
        }),
      };
      const tx = {
        error: null as DOMException | null,
        oncomplete: null as (() => void) | null,
        onabort: null as (() => void) | null,
        onerror: null as (() => void) | null,
        objectStore: () => store,
      };
      setTimeout(() => {
        if (writes && (faults.quota ?? 0) > 0) {
          faults.quota = (faults.quota ?? 0) - 1;
          tx.error = fail('QuotaExceededError');
          tx.onabort?.();
          return;
        }
        for (const op of ops) op();
        tx.oncomplete?.();
      }, 0);
      return tx;
    },
  };
  const factory = {
    open: () => {
      if (faults.open === 'throw') throw fail('SecurityError');
      const request = {
        result: db,
        error: null as DOMException | null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      const mode = faults.open;
      setTimeout(() => {
        if (mode === 'hang') return;
        if (mode === 'blocked') return request.onblocked?.();
        if (mode === 'error') {
          request.error = fail('UnknownError');
          return request.onerror?.();
        }
        opens++;
        if (opens === 1) request.onupgradeneeded?.();
        request.onsuccess?.();
      }, 0);
      return request;
    },
  };
  return { factory: factory as unknown as IDBFactory, rows, faults, opens: () => opens, db };
}

describe('the IndexedDB store', () => {
  it('keeps outlines across a reopen (a reload), and opens once', async () => {
    const idb = fakeIdb();
    let t = 0;
    const store = createIdbOutlineStore(() => idb.factory, { now: () => ++t });
    await store.putMany([{ key: 'a', polygon: square(1) }]);
    expect(await store.getMany(['a', 'b'])).toEqual(new Map([['a', square(1)]]));
    expect(await store.getMany([])).toEqual(new Map());
    await store.putMany([]);
    expect(idb.opens()).toBe(1);
    const reopened = createIdbOutlineStore(() => idb.factory);
    expect((await reopened.getMany(['a'])).get('a')).toEqual(square(1));
  });

  it('moves the used clock on a read', async () => {
    const idb = fakeIdb();
    let t = 0;
    const store = createIdbOutlineStore(() => idb.factory, { now: () => ++t });
    await store.putMany([{ key: 'a', polygon: square(1) }]);
    const before = idb.rows.get('a')?.usedAt ?? 0;
    await store.getMany(['a']);
    await settle();
    expect(idb.rows.get('a')?.usedAt).toBeGreaterThan(before);
  });

  it('evicts the least recently used past its cap', async () => {
    const idb = fakeIdb();
    let t = 0;
    const store = createIdbOutlineStore(() => idb.factory, { max: 10, now: () => ++t });
    for (let i = 0; i < 10; i++) await store.putMany([{ key: `k${i}`, polygon: square(i) }]);
    await store.getMany(['k0']);
    await settle();
    await store.putMany([{ key: 'k10', polygon: square(10) }]);
    // 11 > 10: trimmed to 9, the oldest used first — k0 was just read, so k1 and k2 go.
    expect(idb.rows.size).toBe(9);
    expect(idb.rows.has('k0')).toBe(true);
    expect(idb.rows.has('k1')).toBe(false);
    expect(idb.rows.has('k2')).toBe(false);
    expect(idb.rows.has('k10')).toBe(true);
  });

  it('makes room once when full, and a second refusal stands', async () => {
    const idb = fakeIdb();
    let t = 0;
    const store = createIdbOutlineStore(() => idb.factory, { now: () => ++t });
    for (let i = 0; i < 8; i++) await store.putMany([{ key: `k${i}`, polygon: square(i) }]);
    idb.faults.quota = 1;
    await store.putMany([{ key: 'new', polygon: square(9) }]);
    expect(idb.rows.size).toBe(7);
    expect(idb.rows.has('new')).toBe(true);
    expect(idb.rows.has('k0')).toBe(false);
    idb.faults.quota = 2;
    await expect(store.putMany([{ key: 'newer', polygon: square(9) }])).rejects.toThrow(
      'QuotaExceededError',
    );
  });

  it('rejects, never hangs, in every way it is unavailable', async () => {
    await expect(createIdbOutlineStore(() => undefined).getMany(['a'])).rejects.toThrow(
      'not available',
    );
    for (const open of ['throw', 'error', 'blocked', 'hang'] as const) {
      const idb = fakeIdb();
      idb.faults.open = open;
      const store = createIdbOutlineStore(() => idb.factory, { deadlineMs: 30 });
      await expect(store.getMany(['a'])).rejects.toBeTruthy();
    }
  });

  it('gives up on an open that never answers well before an operation would', async () => {
    vi.useFakeTimers();
    try {
      const idb = fakeIdb();
      idb.faults.open = 'hang';
      const store = createIdbOutlineStore(() => idb.factory);
      const read = store.getMany(['a']);
      const failed = expect(read).rejects.toThrow('did not answer');
      // Past the open's own deadline, far short of the 10 s an operation is given.
      await vi.advanceTimersByTimeAsync(1_600);
      await failed;
    } finally {
      vi.useRealTimers();
    }
  });

  it('reopens after another tab upgrades', async () => {
    const idb = fakeIdb();
    const store = createIdbOutlineStore(() => idb.factory);
    await store.getMany(['a']);
    idb.db.onversionchange?.();
    await store.getMany(['a']);
    expect(idb.opens()).toBe(2);
  });

  it('a cache over a store that is absent draws from the server', async () => {
    const server = fakeServer({ tiles: { [mapTileId(TILE_A)]: ['a'] } });
    server.stamps.set('a', 's1');
    const fetcher = new OutlineFetcher(
      new OutlineCache({ store: createIdbOutlineStore(() => undefined) }),
    );
    fetcher.want(server.client, [row('a')], 'coarse', () => TILE_A);
    await settle();
    expect(fetcher.cache.has(outlineKey('a', 's1', 'coarse'))).toBe(true);
    expect(fetcher.cache.persistent).toBe(false);
  });
});
