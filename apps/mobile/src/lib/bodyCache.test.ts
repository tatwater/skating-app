import { DatabaseSync } from 'node:sqlite';
import {
  COARSE_OUTLINE_TOLERANCE_M,
  coarseOutline,
  type LatLng,
  type MapOutline,
  type MapRow,
  type MapTileKey,
  mapRowFieldsOf,
  mapTileId,
  OUTLINE_TILE_MAX_VERTICES,
  type OutlineLod,
  outlinePositions,
  type StandingInput,
} from '@skating/core';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * **On-ice detection offline behaves exactly as today** (B01-3x, D385).
 *
 * The offline body cache was fed from whole bodies (`listInViewport`) at z11 and closer; it is now fed
 * from a map row and the body's **full** outline. Every reader of the cache — `resolveCachedBody`
 * (on-ice and the sheet's auto-pick), `listCachedBodies` (the body picker) and `cachedBodyPolygon`
 * (snap-to-shoreline) — runs here over the real `bodyCache.ts` and its real SQL, backed by Node's
 * SQLite, against a cache filled **the old way** and one filled **the new way** (tiles, the outline
 * store and its own SQLite file, the seed rule), and must give the same answers: the same stored rows
 * field for field, the same lake at every point of a grid over each body and its parking buffer.
 */

/** A fresh in-memory database per `openDatabaseSync`, so each module instance below is one device. */
const opened: DatabaseSync[] = [];
vi.mock('expo-sqlite', () => ({
  openDatabaseSync: () => {
    const db = new DatabaseSync(':memory:');
    opened.push(db);
    type P = (string | number | null)[];
    return {
      execSync: (sql: string) => db.exec(sql),
      runSync: (sql: string, params: P = []) => db.prepare(sql).run(...params),
      getAllSync: (sql: string, params: P = []) => db.prepare(sql).all(...params),
      getFirstSync: (sql: string, params: P = []) => db.prepare(sql).get(...params) ?? null,
    };
  },
}));

type BodyCacheModule = typeof import('./bodyCache');

/** One device: a fresh `bodyCache` module over its own database. */
async function device(): Promise<BodyCacheModule & { db: () => DatabaseSync }> {
  vi.resetModules();
  const mod = await import('./bodyCache');
  // Opened lazily on first use: touch it so `db()` names this device's file.
  mod.listCachedBodies();
  const db = opened[opened.length - 1] as DatabaseSync;
  return { ...mod, db: () => db };
}

// ── Bodies as the server stores them ─────────────────────────────────────────────────────────────

interface StoredBody extends StandingInput {
  _id: string;
  name: string;
  type: 'lakePond' | 'bay';
  states?: string[];
  polygon: Polygon | MultiPolygon;
  centroid: LatLng;
  interiorPoint?: LatLng;
  surfaceAreaSqM?: number;
  bbox: { minLat: number; minLng: number; maxLat: number; maxLng: number };
}

function ring(cx: number, cy: number, rx: number, ry: number, n: number, wobble = 0): Position[] {
  const out: Position[] = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    const w = 1 + wobble * Math.sin(7 * t) * Math.cos(3 * t);
    out.push([cx + rx * w * Math.cos(t), cy + ry * w * Math.sin(t)]);
  }
  out.push(out[0] as Position);
  return out;
}

function bboxOf(geom: Polygon | MultiPolygon) {
  const pts = (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates).flat(2);
  const lngs = pts.map((p) => p[0] as number);
  const lats = pts.map((p) => p[1] as number);
  return {
    minLng: Math.min(...lngs),
    maxLng: Math.max(...lngs),
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
  };
}

function stored(
  id: string,
  polygon: Polygon | MultiPolygon,
  over: Partial<StoredBody> = {},
): StoredBody {
  const bbox = bboxOf(polygon);
  return {
    _id: id,
    name: `Lake ${id}`,
    type: 'lakePond',
    states: ['VT'],
    polygon,
    centroid: { lat: (bbox.minLat + bbox.maxLat) / 2, lng: (bbox.minLng + bbox.maxLng) / 2 },
    surfaceAreaSqM: (bbox.maxLat - bbox.minLat) * (bbox.maxLng - bbox.minLng) * 1e10,
    bbox,
    dedupStatus: 'clean',
    ...over,
  };
}

/**
 * Burlington-ish: a "Champlain" past the tile cap at the full level (so it comes through the single
 * `outline` path), with an island hole and a second part; a bay drawn inside it (smaller, so it wins
 * a point inside both); a pond; a lake with no states and no area; a dormant one; and a removed one.
 */
function corpus(): StoredBody[] {
  const champlain: MultiPolygon = {
    type: 'MultiPolygon',
    coordinates: [
      [ring(-73.3, 44.5, 0.08, 0.3, 4_800, 0.05), ring(-73.31, 44.6, 0.01, 0.01, 40).reverse()],
      [ring(-73.2, 44.95, 0.02, 0.03, 300)],
    ],
  };
  return [
    stored('champlain', champlain, { name: 'Lake Champlain', states: ['VT', 'NY'] }),
    stored(
      'bay',
      { type: 'Polygon', coordinates: [ring(-73.32, 44.42, 0.015, 0.012, 120, 0.1)] },
      { type: 'bay', name: 'Shelburne Bay' },
    ),
    stored('pond', { type: 'Polygon', coordinates: [ring(-73.1, 44.45, 0.004, 0.003, 60, 0.2)] }),
    stored(
      'bare',
      { type: 'Polygon', coordinates: [ring(-73.12, 44.47, 0.003, 0.003, 30)] },
      { states: undefined, surfaceAreaSqM: undefined },
    ),
    stored(
      'dormant',
      { type: 'Polygon', coordinates: [ring(-73.14, 44.43, 0.003, 0.002, 30)] },
      { dormant: { since: 1, reason: 'inactive' } },
    ),
    stored(
      'removed',
      { type: 'Polygon', coordinates: [ring(-73.16, 44.41, 0.003, 0.002, 30)] },
      { removedAt: 1, removalReason: 'junk' },
    ),
  ].map((b) => {
    // Absent stays absent, as a stored document's would.
    if (b.states === undefined) delete b.states;
    if (b.surfaceAreaSqM === undefined) delete b.surfaceAreaSqM;
    return b;
  });
}

const VIEWPORT = { minLng: -73.45, minLat: 44.15, maxLng: -73.0, maxLat: 45.0 };
const ZOOM = 12;
const TILE: MapTileKey = { zoom: ZOOM, x: 1, y: 1 };

// ── The old way: `MapView` as it was, fed whole bodies by `listInViewport` ──────────────────────

function seedTheOldWay(cache: BodyCacheModule, bodies: readonly StoredBody[]) {
  // Verbatim from the old `MapView` effect (the body as `listInViewport` served it: JSON on the wire).
  for (const body of structuredClone(bodies)) {
    cache.cacheBody({
      waterBodyId: body._id,
      name: body.name,
      states: body.states,
      polygon: body.polygon as unknown as GeoJSON.Polygon | GeoJSON.MultiPolygon,
      centroid: body.centroid,
      surfaceAreaSqM: body.surfaceAreaSqM,
    });
  }
}

// ── The new way: tiles, the outline store over its own SQLite file, the seed rule ───────────────

/** The server's cut of a body (core's one rule; vertex counts as `mapRowOf` counts them). */
function rowOf(body: StoredBody, stamp: string): MapRow {
  return {
    id: body._id,
    ...mapRowFieldsOf(body, {
      stamp,
      coarseVertices: outlinePositions(coarseOutline(body.polygon, COARSE_OUTLINE_TOLERANCE_M)),
      fullVertices: outlinePositions(body.polygon),
    }),
  };
}

function serverOf(bodies: () => readonly StoredBody[], stampOf: (b: StoredBody) => string) {
  const calls: string[] = [];
  let offline = false;
  const cut = (b: StoredBody, lod: OutlineLod): MapOutline =>
    structuredClone(
      lod === 'full' ? b.polygon : coarseOutline(b.polygon, COARSE_OUTLINE_TOLERANCE_M),
    ) as MapOutline;
  return {
    calls,
    setOffline: (v: boolean) => {
      offline = v;
    },
    rows: () => bodies().map((b) => rowOf(b, stampOf(b))),
    source: {
      async outline(id: string, stamp: string, lod: OutlineLod) {
        calls.push(`outline ${id}`);
        if (offline) throw new Error('offline');
        const b = bodies().find((x) => x._id === id);
        if (b === undefined) return { status: 'gone' as const };
        if (stampOf(b) !== stamp) return { status: 'moved' as const, stamp: stampOf(b) };
        return { status: 'ok' as const, stamp, polygon: cut(b, lod) };
      },
      async tileOutlines(tile: MapTileKey) {
        calls.push(`tile ${mapTileId(tile)}`);
        if (offline) throw new Error('offline');
        const lod: OutlineLod = tile.zoom >= 11 ? 'full' : 'coarse';
        const outlines: { id: string; stamp: string; polygon: MapOutline }[] = [];
        const alone: { id: string; stamp: string }[] = [];
        for (const b of bodies()) {
          const row = rowOf(b, stampOf(b));
          const n = lod === 'full' ? row.fullVertices : row.coarseVertices;
          if (n > OUTLINE_TILE_MAX_VERTICES) alone.push({ id: b._id, stamp: row.stamp });
          else outlines.push({ id: b._id, stamp: row.stamp, polygon: cut(b, lod) });
        }
        return { lod, outlines, alone };
      },
    },
  };
}

async function seedTheNewWay(
  cache: BodyCacheModule,
  server: ReturnType<typeof serverOf>,
  outlineFile: DatabaseSync,
  online = true,
) {
  const { OutlineStore, sqliteOutlineDisk, openOutlineSql } = await import('./outlineStore');
  const { bodyCacheSeeds, holdTiles, NO_TILES, rowsInView } = await import('./mapTiles');
  const sqlite = {
    openDatabaseAsync: async () => ({
      execAsync: async (sql: string) => outlineFile.exec(sql),
      getAllAsync: async <T>(sql: string, p: (string | number)[]) =>
        outlineFile.prepare(sql).all(...p) as T[],
      runAsync: async (sql: string, p: (string | number)[]) => outlineFile.prepare(sql).run(...p),
      closeAsync: async () => undefined,
    }),
    deleteDatabaseAsync: async () => undefined,
  };
  const store = new OutlineStore(
    server.source,
    sqliteOutlineDisk(() => openOutlineSql(sqlite)),
  );
  // `MapView`'s data flow, minus React: the tile answers, the rows in view, the outlines, the seed.
  // Online, a tile answers; offline it never does (`useQuery` answers nothing with no signal).
  const answer = online ? { rows: server.rows(), truncated: false } : undefined;
  const held = holdTiles(NO_TILES, [TILE], { [mapTileId(TILE)]: answer });
  const view = rowsInView(held, [TILE], [], VIEWPORT, ZOOM);
  const seeded = new Set<string>();
  // Seeds run on every render; outlines land in between (the effect re-runs on each landing).
  const seedNow = () => {
    for (const body of bodyCacheSeeds(view.current, VIEWPORT, ZOOM, store.lookup, seeded)) {
      cache.cacheBody(body);
    }
  };
  seedNow();
  await store.load(view.current, view.lod, view.tileOf);
  seedNow();
  // Let the store's fire-and-forget disk writes land.
  await new Promise((r) => setTimeout(r, 30));
  return { store, seeded };
}

// ── Comparing two devices' caches ─────────────────────────────────────────────────────────────

function storedRows(db: DatabaseSync) {
  return db
    .prepare(
      'SELECT waterBodyId, name, states, polygon, centroidLat, centroidLng, surfaceAreaSqM FROM cached_bodies ORDER BY waterBodyId',
    )
    .all();
}

/** A grid over every body's box, widened past the 300 m parking buffer, plus the telling points. */
function probes(bodies: readonly StoredBody[]): LatLng[] {
  const out: LatLng[] = [];
  const pad = 0.006; // ≈ 480–670 m: past the buffer on every side
  const n = 10;
  for (const b of bodies) {
    const { minLat, maxLat, minLng, maxLng } = b.bbox;
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n; j++) {
        out.push({
          lat: minLat - pad + ((maxLat - minLat + 2 * pad) * i) / n,
          lng: minLng - pad + ((maxLng - minLng + 2 * pad) * j) / n,
        });
      }
    }
  }
  out.push({ lat: 44.6, lng: -73.31 }); // on Champlain's island (the hole)
  out.push({ lat: 44.42, lng: -73.32 }); // in the bay, inside Champlain too: the bay wins
  out.push({ lat: 44.95, lng: -73.2 }); // Champlain's second part
  return out;
}

async function expectSameAnswers(a: BodyCacheModule, b: BodyCacheModule, bodies: StoredBody[]) {
  let resolved = 0;
  for (const coord of probes(bodies)) {
    const left = a.resolveCachedBody(coord);
    expect(b.resolveCachedBody(coord), JSON.stringify(coord)).toEqual(left);
    if (left !== null) resolved++;
    // A tighter buffer and none at all, as the sheet's doors ask.
    expect(b.resolveCachedBody(coord, 0)).toEqual(a.resolveCachedBody(coord, 0));
  }
  // The grid is not vacuous: plenty of points land on a lake, plenty don't.
  expect(resolved).toBeGreaterThan(200);
  const byId = (l: { waterBodyId: string }[]) =>
    [...l].sort((x, y) => x.waterBodyId.localeCompare(y.waterBodyId));
  expect(byId(b.listCachedBodies())).toEqual(byId(a.listCachedBodies()));
  for (const body of bodies) {
    expect(b.cachedBodyPolygon(body._id)).toEqual(a.cachedBodyPolygon(body._id));
  }
}

beforeEach(() => {
  opened.length = 0;
});

/**
 * The equivalence runs resolve a dense grid of points against Champlain's real-sized shore, both
 * ways: ~2.5 s here, past the suite's 20 s on CI's coverage-instrumented runner (it timed out there
 * on #226). Heavy by design, not slow logic — the grid's breadth is the proof.
 */
const EQUIVALENCE_TIMEOUT_MS = 120_000;

describe('the offline body cache, filled the new way, answers as the old way did', () => {
  it(
    'stores the same rows and resolves every point the same — Champlain through the single path',
    async () => {
      const bodies = corpus();
      const old = await device();
      seedTheOldWay(old, bodies);

      const fresh = await device();
      const server = serverOf(
        () => bodies,
        () => 's1',
      );
      await seedTheNewWay(fresh, server, new DatabaseSync(':memory:'));
      // Champlain really came alone (past the tile cap), the rest through the tile.
      expect(server.calls).toContain('outline champlain');
      expect(server.calls.filter((c) => c.startsWith('outline'))).toEqual(['outline champlain']);

      expect(storedRows(fresh.db())).toEqual(storedRows(old.db()));
      expect(storedRows(fresh.db())).toHaveLength(bodies.length);
      await expectSameAnswers(old, fresh, bodies);
    },
    EQUIVALENCE_TIMEOUT_MS,
  );

  it(
    'a lake whose stamp moved since the device kept its outline: the new shore, as the old way',
    async () => {
      const before = corpus();
      const after = corpus();
      // The pond is redrawn: a different shore under a new stamp.
      const pond = after.find((b) => b._id === 'pond') as StoredBody;
      pond.polygon = {
        type: 'Polygon',
        coordinates: [ring(-73.105, 44.452, 0.006, 0.004, 80, 0.1)],
      };
      pond.bbox = bboxOf(pond.polygon);

      // Yesterday: the device saw the old pond and kept its outline (s1) in its outline file.
      const outlineFile = new DatabaseSync(':memory:');
      const yesterday = await device();
      await seedTheNewWay(
        yesterday,
        serverOf(
          () => before,
          () => 's1',
        ),
        outlineFile,
      );
      expect(
        outlineFile.prepare('SELECT COUNT(*) AS n FROM outlines').get() as { n: number },
      ).toEqual({ n: before.length });

      // Today, a fresh launch over the same outline file: the pond's row carries s2.
      const stampOf = (b: StoredBody) => (b._id === 'pond' ? 's2' : 's1');
      const server = serverOf(() => after, stampOf);
      const today = await device();
      await seedTheNewWay(today, server, outlineFile);
      // Everything else came from the file (Champlain too); only the tile was asked, for the pond.
      expect(server.calls).toEqual([`tile ${mapTileId(TILE)}`]);
      const old = await device();
      seedTheOldWay(old, after);
      expect(storedRows(today.db())).toEqual(storedRows(old.db()));
      expect(today.cachedBodyPolygon('pond')).toEqual(pond.polygon);
      await expectSameAnswers(old, today, after);
    },
    EQUIVALENCE_TIMEOUT_MS,
  );

  it('never seeds the old shore under the new stamp, even when the new one can’t be fetched', async () => {
    const before = corpus();
    const after = corpus();
    const pond = after.find((b) => b._id === 'pond') as StoredBody;
    pond.polygon = { type: 'Polygon', coordinates: [ring(-73.105, 44.452, 0.006, 0.004, 80)] };
    pond.bbox = bboxOf(pond.polygon);
    const outlineFile = new DatabaseSync(':memory:');
    await seedTheNewWay(
      await device(),
      serverOf(
        () => before,
        () => 's1',
      ),
      outlineFile,
    );
    // The row says s2, the tile's outlines can't be fetched (signal drops mid-load).
    const server = serverOf(
      () => after,
      (b) => (b._id === 'pond' ? 's2' : 's1'),
    );
    const realTile = server.source.tileOutlines;
    server.source.tileOutlines = async () => {
      throw new Error('offline');
    };
    const today = await device();
    await seedTheNewWay(today, server, outlineFile);
    server.source.tileOutlines = realTile;
    // Every other lake seeds from the file; the pond does not seed at all (not with s1's shore).
    expect(today.cachedBodyPolygon('pond')).toBeNull();
    expect(today.listCachedBodies()).toHaveLength(after.length - 1);
  });

  it('with no signal nothing is seeded, as before (no tile answers, as no viewport read did)', async () => {
    const bodies = corpus();
    const server = serverOf(
      () => bodies,
      () => 's1',
    );
    const fresh = await device();
    await seedTheNewWay(fresh, server, new DatabaseSync(':memory:'), false);
    expect(fresh.listCachedBodies()).toEqual([]);
  });

  it(
    'an existing install’s cache (filled the old way) is read as it always was',
    async () => {
      // No migration: the table, its columns and their meaning are unchanged, so a cache written by the
      // previous build answers the same before and after the new writer adds to it.
      const bodies = corpus();
      const upgraded = await device();
      seedTheOldWay(upgraded, bodies.slice(0, 3));
      const before = probes(bodies).map((c) => upgraded.resolveCachedBody(c));
      await seedTheNewWay(
        upgraded,
        serverOf(
          () => bodies.slice(0, 3),
          () => 's1',
        ),
        new DatabaseSync(':memory:'),
      );
      expect(probes(bodies).map((c) => upgraded.resolveCachedBody(c))).toEqual(before);
    },
    EQUIVALENCE_TIMEOUT_MS,
  );
});

describe('a lake’s zone, remembered for a sheet with no signal (D478)', () => {
  it('answers the last zone written, nothing for a lake never seen, and keeps only the newest', async () => {
    const d = await device();
    expect(d.cachedBodyTimeZone('a')).toBeNull();
    d.cacheBodyTimeZone('a', 'America/New_York', 1);
    d.cacheBodyTimeZone('a', 'America/Chicago', 2);
    expect(d.cachedBodyTimeZone('a')).toBe('America/Chicago');
    for (let i = 0; i < 60; i++) d.cacheBodyTimeZone(`l${i}`, 'America/Denver', 10 + i);
    // LRU like the bodies: the oldest went, the newest stayed.
    expect(d.cachedBodyTimeZone('a')).toBeNull();
    expect(d.cachedBodyTimeZone('l59')).toBe('America/Denver');
    expect(d.cachedBodyTimeZone('l0')).toBeNull();
  });
});
