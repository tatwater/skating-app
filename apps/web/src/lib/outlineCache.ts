/**
 * **The skater map's outlines, kept on the device** (B01-3x, D390, D391) — fetched once per
 * `(id, stamp, lod)` and never again: a stamp names one outline for ever, so a kept outline never goes
 * stale; a redrawn body arrives with a new stamp, which is a new key.
 *
 * Two layers, both keyed by `outlineKey(id, stamp, lod)`:
 * - **memory**, what the map draws from (`OutlineCache.get`, synchronous);
 * - **IndexedDB**, so a reload or a second visit reads nothing for the outlines it already drew. It
 *   is a convenience, never a dependency: absent (a private window, a sandboxed frame), throwing, or
 *   full, the cache stops asking it and runs from memory alone — the map draws the same.
 *
 * **The one per-body outline read is {@link fetchOutline}** (register Ma207): every
 * `mapTiles.outline` call passes through it, so its source can later become an immutable file
 * without touching a caller. A tile's outlines (`mapTiles.mapOutlines`) arrive in one answer and are
 * remembered under the same keys.
 */

import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  type MapOutline,
  type MapRow,
  type MapTileKey,
  mapTileId,
  OUTLINE_TILE_MAX_VERTICES,
  type OutlineLod,
  type OutlineLookup,
  outlineKey,
  outlinesWanted,
} from '@skating/core';
import { type ConvexReactClient, useConvex } from 'convex/react';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

// ── The persistent store ──────────────────────────────────────────────────────────────────────

/** What the cache asks of a persistent store. Every call may reject; the cache then stops asking. */
export interface OutlineStore {
  /** The outlines held under `keys` (absent keys are absent from the answer). */
  getMany(keys: readonly string[]): Promise<Map<string, MapOutline>>;
  /** Keep these, evicting the least recently used past the cap. */
  putMany(entries: readonly { key: string; polygon: MapOutline }[]): Promise<void>;
}

const DB_NAME = 'skating.mapOutlines';
const DB_VERSION = 1;
const STORE = 'outlines';
const USED_INDEX = 'byUsedAt';
/**
 * The most outlines kept on disk. At the measured means (coarse ~0.5 KB, full ~1.4 KB) this is
 * ~10–30 MB; past it the least recently drawn go first.
 */
export const OUTLINE_STORE_MAX = 20_000;
/** What an eviction trims to, so a full store doesn't evict on every write. */
const EVICT_TO = Math.floor(OUTLINE_STORE_MAX * 0.9);
/** IndexedDB has shipped `open` calls that never answer: past this, an operation has failed. */
const DEADLINE_MS = 10_000;
/**
 * The first open is shorter: every outline the map first draws waits on the store's answer, and a
 * healthy open takes milliseconds. Past this the store is dropped and the map asks the server.
 */
const OPEN_DEADLINE_MS = 1_500;

interface StoredOutline {
  key: string;
  polygon: MapOutline;
  usedAt: number;
}

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('IndexedDB did not answer in time')), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Whether a failure is the disk being full (an abort carrying `QuotaExceededError`). */
function isQuota(error: unknown): boolean {
  return (error as { name?: string } | null)?.name === 'QuotaExceededError';
}

/** The platform's IndexedDB. Reading it can throw in a sandboxed frame: that is "none". */
function platformIndexedDb(): IDBFactory | undefined {
  try {
    return globalThis.indexedDB;
  } catch {
    return undefined;
  }
}

/**
 * The IndexedDB store: a small wrapper over the platform's callbacks, every operation a promise that
 * settles (a deadline catches a hang). `getFactory` is injected because reading `indexedDB` can itself
 * throw, and because tests stand one in.
 */
export function createIdbOutlineStore(
  getFactory: () => IDBFactory | undefined = platformIndexedDb,
  {
    max = OUTLINE_STORE_MAX,
    deadlineMs = DEADLINE_MS,
    openDeadlineMs = Math.min(deadlineMs, OPEN_DEADLINE_MS),
    now = Date.now,
  }: { max?: number; deadlineMs?: number; openDeadlineMs?: number; now?: () => number } = {},
): OutlineStore {
  const evictTo = max === OUTLINE_STORE_MAX ? EVICT_TO : Math.floor(max * 0.9);
  let connection: Promise<IDBDatabase> | null = null;

  const open = (): Promise<IDBDatabase> => {
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      const factory = getFactory();
      if (!factory) {
        reject(new Error('IndexedDB is not available here'));
        return;
      }
      const request = factory.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex(USED_INDEX, 'usedAt');
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          connection = null;
        };
        resolve(db);
      };
    });
    return withDeadline(opening, openDeadlineMs).catch((error) => {
      connection = null;
      throw error;
    });
  };

  const run = async <T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => () => T,
  ): Promise<T> => {
    connection ??= open();
    const db = await connection;
    return withDeadline(
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const answer = work(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(answer());
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
      }),
      deadlineMs,
    );
  };

  /** Delete the least recently used until `target` remain. */
  const evict = async (target: number) => {
    const count = await run('readonly', (store) => {
      const request = store.count();
      return () => request.result;
    });
    if (count <= target) return;
    const oldest = await run('readonly', (store) => {
      const request = store.index(USED_INDEX).getAllKeys(null, count - target);
      return () => request.result as string[];
    });
    await run('readwrite', (store) => {
      for (const key of oldest) store.delete(key);
      return () => undefined;
    });
  };

  const write = (entries: readonly { key: string; polygon: MapOutline }[]) =>
    run('readwrite', (store) => {
      const usedAt = now();
      for (const { key, polygon } of entries) store.put({ key, polygon, usedAt });
      const count = store.count();
      return () => count.result;
    });

  return {
    getMany: async (keys) => {
      const out = new Map<string, MapOutline>();
      if (keys.length === 0) return out;
      const found = await run('readonly', (store) => {
        const requests = keys.map((key) => store.get(key));
        return () =>
          requests
            .map((r) => r.result as StoredOutline | undefined)
            .filter((r): r is StoredOutline => r !== undefined);
      });
      for (const row of found) out.set(row.key, row.polygon);
      if (found.length > 0) {
        // Drawn again: the least-recently-used clock moves. Best effort — a failure loses nothing.
        const usedAt = now();
        run('readwrite', (store) => {
          for (const row of found) store.put({ ...row, usedAt });
          return () => undefined;
        }).catch(() => {});
      }
      return out;
    },
    putMany: async (entries) => {
      if (entries.length === 0) return;
      let count: number;
      try {
        count = await write(entries);
      } catch (error) {
        if (!isQuota(error)) throw error;
        // Full: make room once (a quarter of what's kept), then try again; a second refusal stands.
        const held = await run('readonly', (store) => {
          const request = store.count();
          return () => request.result;
        });
        await evict(Math.floor(held * 0.75));
        count = await write(entries);
      }
      if (count > max) await evict(evictTo);
    },
  };
}

// ── The cache ─────────────────────────────────────────────────────────────────────────────────

/** `mapTiles.outline`'s answer. */
export type OutlineAnswer =
  | { status: 'ok'; stamp: string; polygon: MapOutline }
  | { status: 'moved'; stamp: string }
  | { status: 'gone' };

/** The client calls the cache makes: one-shot reads, never subscriptions. */
export type OutlineClient = Pick<ConvexReactClient, 'query'>;

/** The most outlines held in memory; past it the longest held are let go (disk keeps them). */
export const OUTLINE_MEMORY_MAX = 20_000;

export interface OutlineCacheOptions {
  /** The persistent store, or `null` for memory only. */
  store?: OutlineStore | null;
  memoryMax?: number;
}

/**
 * The device's outlines: memory in front, the persistent store behind. One per app (the module's
 * {@link outlineCache}); tests make their own.
 */
export class OutlineCache {
  private readonly memory = new Map<string, MapOutline>();
  private store: OutlineStore | null;
  private readonly memoryMax: number;
  /** Keys the store was asked for and didn't hold: the next stop is the server. */
  readonly storeMissed = new Set<string>();
  private readonly inflight = new Map<string, Promise<OutlineAnswer>>();
  private readonly listeners = new Set<() => void>();
  private version = 0;

  constructor({ store = null, memoryMax = OUTLINE_MEMORY_MAX }: OutlineCacheOptions = {}) {
    this.store = store;
    this.memoryMax = memoryMax;
  }

  /** Whether a persistent store is still in use (it is dropped after its first failure). */
  get persistent(): boolean {
    return this.store !== null;
  }

  /** The outline held under `key`, if any. */
  get(key: string): MapOutline | undefined {
    return this.memory.get(key);
  }

  has(key: string): boolean {
    return this.memory.has(key);
  }

  /** Changes when an outline lands, so a lookup built on it re-runs its consumers. */
  getVersion = (): number => this.version;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private changed() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  private hold(key: string, polygon: MapOutline) {
    this.memory.delete(key);
    this.memory.set(key, polygon);
    this.storeMissed.delete(key);
    while (this.memory.size > this.memoryMax) {
      const oldest = this.memory.keys().next().value as string;
      this.memory.delete(oldest);
    }
  }

  /** A store that failed is dropped for the session: memory alone from here on. */
  private storeFailed() {
    this.store = null;
  }

  /** Keep outlines the server sent: in memory now, and on disk (best effort). */
  remember(entries: readonly { key: string; polygon: MapOutline }[]) {
    if (entries.length === 0) return;
    for (const { key, polygon } of entries) this.hold(key, polygon);
    this.changed();
    const store = this.store;
    if (store) {
      try {
        store.putMany(entries).catch(() => this.storeFailed());
      } catch {
        this.storeFailed();
      }
    }
  }

  /**
   * Read `keys` from the persistent store into memory; each one it lacks is marked so it is not asked
   * again. Without a store (or once it fails) every key counts as missed.
   */
  async probe(keys: readonly string[]): Promise<void> {
    const ask = keys.filter((k) => !this.memory.has(k) && !this.storeMissed.has(k));
    if (ask.length === 0) return;
    let found = new Map<string, MapOutline>();
    const store = this.store;
    if (store) {
      try {
        found = await store.getMany(ask);
      } catch {
        this.storeFailed();
      }
    }
    for (const key of ask) {
      const polygon = found.get(key);
      if (polygon === undefined) this.storeMissed.add(key);
      else this.hold(key, polygon);
    }
    if (found.size > 0) this.changed();
  }

  /** Whether `key` still has to be read from the store before the server is asked. */
  unprobed(key: string): boolean {
    return !this.memory.has(key) && !this.storeMissed.has(key);
  }

  /**
   * **The one per-body outline read** (Ma207): memory, then the store, then `mapTiles.outline`. An
   * `ok` answer is kept; `moved` and `gone` are returned for the caller to act on. Concurrent asks
   * for one key share one read.
   */
  fetchOutline(
    convex: OutlineClient,
    id: string,
    stamp: string,
    lod: OutlineLod,
  ): Promise<OutlineAnswer> {
    const key = outlineKey(id, stamp, lod);
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const read = (async (): Promise<OutlineAnswer> => {
      if (this.unprobed(key)) await this.probe([key]);
      const held = this.memory.get(key);
      if (held !== undefined) return { status: 'ok', stamp, polygon: held };
      const answer = (await convex.query(api.mapTiles.outline, {
        id: id as Id<'waterBodies'>,
        stamp,
        lod,
      })) as OutlineAnswer;
      if (answer.status === 'ok') this.remember([{ key, polygon: answer.polygon }]);
      return answer;
    })();
    this.inflight.set(key, read);
    const done = () => this.inflight.delete(key);
    read.then(done, done);
    return read;
  }

  /** A tile's outlines (`mapTiles.mapOutlines`), every one kept; returns the bodies it left out. */
  async fetchTileOutlines(
    convex: OutlineClient,
    tile: MapTileKey,
  ): Promise<{ lod: OutlineLod; alone: { id: string; stamp: string }[] }> {
    const answer = await convex.query(api.mapTiles.mapOutlines, { tile });
    const entries = answer.outlines.map((o) => ({
      key: outlineKey(o.id, o.stamp, answer.lod),
      polygon: o.polygon as MapOutline,
    }));
    this.remember(entries);
    return { lod: answer.lod, alone: answer.alone };
  }
}

/** The app's cache, over the platform's IndexedDB when there is one. */
export const outlineCache = new OutlineCache({ store: createIdbOutlineStore() });

/** Module-level convenience for {@link OutlineCache.fetchOutline} on the app's cache. */
export function fetchOutline(
  convex: OutlineClient,
  id: string,
  stamp: string,
  lod: OutlineLod,
  cache: OutlineCache = outlineCache,
): Promise<OutlineAnswer> {
  return cache.fetchOutline(convex, id, stamp, lod);
}

// ── The fetcher ───────────────────────────────────────────────────────────────────────────────

/** The most outline reads in flight at once. */
export const OUTLINE_CONCURRENCY = 4;

/**
 * What one cache's fetcher has asked and learned, shared by every map on the page: the keys in flight,
 * and the keys the server said it won't answer under (a stamp `moved` on, a body `gone`, a tile's
 * answer that left a stale row's outline out) — a new stamp is a new key, so these are never
 * asked again.
 */
export class OutlineFetcher {
  readonly pending = new Set<string>();
  readonly dead = new Set<string>();
  private readonly pendingTiles = new Set<string>();
  private readonly queue: (() => Promise<void>)[] = [];
  private running = 0;

  constructor(
    readonly cache: OutlineCache,
    private readonly concurrency: number = OUTLINE_CONCURRENCY,
  ) {}

  private enqueue(job: () => Promise<void>) {
    this.queue.push(job);
    this.pump();
  }

  private pump() {
    while (this.running < this.concurrency && this.queue.length > 0) {
      const job = this.queue.shift() as () => Promise<void>;
      this.running++;
      job()
        .catch(() => {})
        .finally(() => {
          this.running--;
          this.pump();
        });
    }
  }

  /** Whether the device has, or is getting, or will never get, the outline under `key`. */
  private settled(key: string): boolean {
    return this.cache.has(key) || this.pending.has(key) || this.dead.has(key);
  }

  /**
   * Fetch what `rows` lack at `lod`: first from the store (one batch), then from the server — one
   * `mapOutlines` per tile holding a missing outline, one `outline` per body asked alone.
   */
  want(
    convex: OutlineClient,
    rows: readonly MapRow[],
    lod: OutlineLod,
    tileOf: (id: string) => MapTileKey | undefined,
  ) {
    const missing = rows
      .map((row) => outlineKey(row.id, row.stamp, lod))
      .filter((key) => !this.settled(key));
    const unprobed = missing.filter((key) => this.cache.unprobed(key));
    if (unprobed.length > 0) {
      for (const key of unprobed) this.pending.add(key);
      this.cache
        .probe(unprobed)
        .finally(() => {
          for (const key of unprobed) this.pending.delete(key);
          // The keys the store lacked are now asked of the server.
          this.want(convex, rows, lod, tileOf);
        })
        .catch(() => {});
      return;
    }
    const wanted = outlinesWanted(rows, lod, (key) => this.settled(key), tileOf);
    for (const tile of wanted.tiles) {
      const tileId = `${mapTileId(tile)}|${lod}`;
      if (this.pendingTiles.has(tileId)) continue;
      const keys = rows
        .filter((row) => {
          const t = tileOf(row.id);
          const vertices = lod === 'coarse' ? row.coarseVertices : row.fullVertices;
          return (
            t !== undefined &&
            mapTileId(t) === mapTileId(tile) &&
            vertices <= OUTLINE_TILE_MAX_VERTICES
          );
        })
        .map((row) => outlineKey(row.id, row.stamp, lod))
        .filter((key) => !this.settled(key));
      this.pendingTiles.add(tileId);
      for (const key of keys) this.pending.add(key);
      this.enqueue(async () => {
        try {
          const answer = await this.cache.fetchTileOutlines(convex, tile);
          const alone = new Set(answer.alone.map((b) => outlineKey(b.id, b.stamp, lod)));
          for (const key of keys) {
            this.pending.delete(key);
            // The tile left it out and didn't name it alone: that row's stamp is behind (its next
            // answer carries the new one, a new key).
            if (!this.cache.has(key) && !alone.has(key)) this.dead.add(key);
          }
          for (const body of answer.alone) this.fetchAlone(convex, body.id, body.stamp, lod);
        } finally {
          this.pendingTiles.delete(tileId);
          for (const key of keys) this.pending.delete(key);
        }
      });
    }
    for (const body of wanted.alone) this.fetchAlone(convex, body.id, body.stamp, lod);
  }

  private fetchAlone(convex: OutlineClient, id: string, stamp: string, lod: OutlineLod) {
    const key = outlineKey(id, stamp, lod);
    if (this.settled(key)) return;
    this.pending.add(key);
    this.enqueue(async () => {
      try {
        const answer = await this.cache.fetchOutline(convex, id, stamp, lod);
        // `moved`: this stamp is dead; the row's next answer carries the new one, a new key, asked
        // then and only if a row carries it. `gone`: nothing to draw, ever, under this key.
        if (answer.status !== 'ok') this.dead.add(key);
      } finally {
        this.pending.delete(key);
      }
    });
  }
}

const appFetcher = new OutlineFetcher(outlineCache);

/**
 * **The outlines the map draws**: fetches what `rows` lack at `lod` (store first, then the server,
 * a few at a time) and returns a lookup whose identity changes when an outline lands, so the features
 * built from it re-run. `rows` are the rows worth fetching for (`useMapTiles`' `outlineRows`).
 */
export function useOutlines(
  rows: readonly MapRow[] | undefined,
  lod: OutlineLod,
  tileOf: (id: string) => MapTileKey | undefined,
  fetcher: OutlineFetcher = appFetcher,
): OutlineLookup {
  const convex = useConvex();
  const cache = fetcher.cache;
  const version = useSyncExternalStore(cache.subscribe, cache.getVersion, cache.getVersion);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-asks when an outline lands, too.
  useEffect(() => {
    if (rows === undefined || rows.length === 0) return;
    fetcher.want(convex, rows, lod, tileOf);
  }, [convex, fetcher, rows, lod, tileOf, version]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new identity each time one lands.
  return useCallback<OutlineLookup>(
    (id, stamp, level) => cache.get(outlineKey(id, stamp, level)),
    [cache, version],
  );
}
