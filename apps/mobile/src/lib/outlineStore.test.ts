import { DatabaseSync } from 'node:sqlite';
import {
  type MapOutline,
  type MapRow,
  type MapTileKey,
  mapTileId,
  OUTLINE_TILE_MAX_VERTICES,
  type OutlineLod,
  outlineKey,
} from '@skating/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The default opener reaches for `expo-sqlite` (→ react-native, which Vitest can't load). Every test
// here hands the store Node's own SQLite instead — the same engine and SQL — through the opener's
// injectable module, so the file's real statements run.
vi.mock('expo-sqlite', () => ({}));

import {
  type OutlineAnswer,
  type OutlineSource,
  type OutlineSql,
  type OutlineSqliteModule,
  OutlineStore,
  openOutlineSql,
  sqliteOutlineDisk,
  type TileOutlinesAnswer,
} from './outlineStore';

const square = (lng: number, d = 0.01): MapOutline => ({
  type: 'Polygon',
  coordinates: [
    [
      [lng, 44],
      [lng + d, 44],
      [lng + d, 44 + d],
      [lng, 44 + d],
      [lng, 44],
    ],
  ],
});

/** Node's SQLite as the slice of `expo-sqlite` the opener uses: one file a name, in memory. */
function nodeSqlite(): OutlineSqliteModule & { files: Map<string, DatabaseSync> } {
  const files = new Map<string, DatabaseSync>();
  return {
    files,
    async openDatabaseAsync(name) {
      let db = files.get(name);
      if (db === undefined) {
        db = new DatabaseSync(':memory:');
        files.set(name, db);
      }
      const d = db;
      return {
        execAsync: async (sql) => {
          d.exec(sql);
        },
        getAllAsync: async <T>(sql: string, params: (string | number)[]) =>
          d.prepare(sql).all(...params) as T[],
        runAsync: async (sql, params) => d.prepare(sql).run(...params),
        closeAsync: async () => undefined,
      };
    },
    async deleteDatabaseAsync(name) {
      files.delete(name);
    },
  };
}

/** The server, faked: one body table `id → { stamp, full, coarse }`, every call counted. */
function fakeServer(bodies: Map<string, { stamp: string; full: MapOutline; coarse: MapOutline }>) {
  const calls: string[] = [];
  let offline = false;
  const tiles = new Map<string, string[]>();
  const source: OutlineSource = {
    async outline(id, stamp, lod): Promise<OutlineAnswer> {
      calls.push(`outline ${id} ${stamp} ${lod}`);
      if (offline) throw new Error('offline');
      const body = bodies.get(id);
      if (body === undefined) return { status: 'gone' };
      if (body.stamp !== stamp) return { status: 'moved', stamp: body.stamp };
      return { status: 'ok', stamp, polygon: structuredClone(body[lod]) };
    },
    async tileOutlines(tile: MapTileKey): Promise<TileOutlinesAnswer> {
      calls.push(`tile ${mapTileId(tile)}`);
      if (offline) throw new Error('offline');
      const lod: OutlineLod = tile.zoom >= 11 ? 'full' : 'coarse';
      const out: TileOutlinesAnswer = { lod, outlines: [], alone: [] };
      for (const id of tiles.get(mapTileId(tile)) ?? []) {
        const body = bodies.get(id);
        if (body === undefined) continue;
        if (id.startsWith('giant')) out.alone.push({ id, stamp: body.stamp });
        else out.outlines.push({ id, stamp: body.stamp, polygon: structuredClone(body[lod]) });
      }
      return out;
    },
  };
  return {
    source,
    calls,
    tiles,
    setOffline: (v: boolean) => {
      offline = v;
    },
  };
}

const TILE: MapTileKey = { zoom: 12, x: 5, y: 3 };

function row(id: string, stamp: string, vertices = 5): MapRow {
  return {
    id,
    name: id,
    type: 'lakePond',
    standing: 'active',
    anchor: { lat: 44, lng: -73 },
    centroid: { lat: 44, lng: -73 },
    bbox: { minLat: 44, minLng: -73, maxLat: 44.01, maxLng: -72.99 },
    stamp,
    coarseVertices: vertices,
    fullVertices: vertices,
  };
}

/** Let the store's coalesced notify and its fire-and-forget disk writes run. */
async function settle() {
  await vi.advanceTimersByTimeAsync(50);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function world() {
  const bodies = new Map([
    ['a', { stamp: 's1', full: square(1), coarse: square(1, 0.02) }],
    ['b', { stamp: 's1', full: square(2), coarse: square(2, 0.02) }],
    ['giant', { stamp: 's1', full: square(3, 1), coarse: square(3, 2) }],
    ['fav', { stamp: 's1', full: square(4), coarse: square(4, 0.02) }],
  ]);
  const server = fakeServer(bodies);
  server.tiles.set(mapTileId(TILE), ['a', 'b', 'giant']);
  const sqlite = nodeSqlite();
  const disk = sqliteOutlineDisk(() => openOutlineSql(sqlite, 'outlines.db'));
  const store = new OutlineStore(server.source, disk);
  const tileOf = (id: string) => (id === 'fav' ? undefined : TILE);
  const rows = [
    row('a', 's1'),
    row('b', 's1'),
    row('giant', 's1', OUTLINE_TILE_MAX_VERTICES + 1),
    row('fav', 's1'),
  ];
  return { bodies, server, sqlite, disk, store, tileOf, rows };
}

describe('fetchOutline — the one function, keyed by (id, stamp, lod)', () => {
  it('asks the server once, then answers from memory', async () => {
    const { store, server, bodies } = world();
    const first = await store.fetchOutline('a', 's1', 'full');
    expect(first).toEqual({ status: 'ok', stamp: 's1', polygon: bodies.get('a')?.full });
    await store.fetchOutline('a', 's1', 'full');
    expect(server.calls).toEqual(['outline a s1 full']);
    expect(store.lookup('a', 's1', 'full')).toEqual(bodies.get('a')?.full);
  });

  it('keys by level: the coarse outline is not the full one, and is asked for apart', async () => {
    const { store, server, bodies } = world();
    await store.fetchOutline('a', 's1', 'full');
    expect(store.lookup('a', 's1', 'coarse')).toBeUndefined();
    await store.fetchOutline('a', 's1', 'coarse');
    expect(store.lookup('a', 's1', 'coarse')).toEqual(bodies.get('a')?.coarse);
    expect(server.calls).toHaveLength(2);
  });

  it('keys by stamp: a new stamp asks again and draws the new shore', async () => {
    const { store, server, bodies } = world();
    await store.fetchOutline('a', 's1', 'full');
    bodies.set('a', { stamp: 's2', full: square(9), coarse: square(9, 0.02) });
    await store.fetchOutline('a', 's2', 'full');
    expect(server.calls).toEqual(['outline a s1 full', 'outline a s2 full']);
    expect(store.lookup('a', 's2', 'full')).toEqual(square(9));
    // The old outline is still true for the old stamp (it never goes stale).
    expect(store.lookup('a', 's1', 'full')).toEqual(square(1));
  });

  it('keeps nothing for `moved` or `gone`', async () => {
    const { store, bodies } = world();
    bodies.set('a', { stamp: 's2', full: square(9), coarse: square(9) });
    expect(await store.fetchOutline('a', 's1', 'full')).toEqual({ status: 'moved', stamp: 's2' });
    expect(await store.fetchOutline('zzz', 's1', 'full')).toEqual({ status: 'gone' });
    expect(store.lookup('a', 's1', 'full')).toBeUndefined();
    expect(store.lookup('a', 's2', 'full')).toBeUndefined();
  });

  it('answers from the device’s file after a restart, with no network', async () => {
    const first = world();
    await first.store.fetchOutline('a', 's1', 'full');
    await settle();
    // A new store over the same file (the app relaunched), offline.
    const server = fakeServer(new Map());
    server.setOffline(true);
    const disk = sqliteOutlineDisk(() => openOutlineSql(first.sqlite, 'outlines.db'));
    const again = new OutlineStore(server.source, disk);
    expect(await again.fetchOutline('a', 's1', 'full')).toEqual({
      status: 'ok',
      stamp: 's1',
      polygon: square(1),
    });
    expect(server.calls).toEqual([]);
  });
});

describe('load — what drawing the rows still lacks', () => {
  it('asks a tile once for its bodies, a great lake alone, and a favorite no tile holds alone', async () => {
    const { store, server, rows, tileOf } = world();
    await store.load(rows, 'full', tileOf);
    expect(server.calls.sort()).toEqual(
      [`tile ${mapTileId(TILE)}`, 'outline giant s1 full', 'outline fav s1 full'].sort(),
    );
    for (const id of ['a', 'b', 'giant', 'fav']) {
      expect(store.lookup(id, 's1', 'full')).toBeDefined();
    }
    // Everything held: a second load (a pan inside held tiles) asks nothing.
    await store.load(rows, 'full', tileOf);
    expect(server.calls).toHaveLength(3);
  });

  it('two loads at once ask nothing twice', async () => {
    const { store, server, rows, tileOf } = world();
    await Promise.all([store.load(rows, 'full', tileOf), store.load(rows, 'full', tileOf)]);
    expect(server.calls).toHaveLength(3);
  });

  it('after a restart, draws what was seen from the file and asks the network for nothing', async () => {
    const first = world();
    await first.store.load(first.rows, 'full', first.tileOf);
    await settle();
    const server = fakeServer(new Map());
    const disk = sqliteOutlineDisk(() => openOutlineSql(first.sqlite, 'outlines.db'));
    const again = new OutlineStore(server.source, disk);
    await again.load(first.rows, 'full', first.tileOf);
    expect(server.calls).toEqual([]);
    expect(again.lookup('giant', 's1', 'full')).toEqual(square(3, 1));
  });

  it('offline: asks, fails quietly, and asks again on the next load once back', async () => {
    const { store, server, rows, tileOf } = world();
    server.setOffline(true);
    await expect(store.load(rows, 'full', tileOf)).resolves.toBeUndefined();
    expect(store.lookup('a', 's1', 'full')).toBeUndefined();
    server.setOffline(false);
    await store.load(rows, 'full', tileOf);
    expect(store.lookup('a', 's1', 'full')).toEqual(square(1));
  });

  it('a body the tile no longer carries under that stamp is not asked of it again', async () => {
    const { store, server, rows, tileOf, bodies } = world();
    bodies.set('b', { stamp: 's2', full: square(8), coarse: square(8) });
    await store.load(rows, 'full', tileOf);
    const asked = server.calls.length;
    await store.load(rows, 'full', tileOf);
    expect(server.calls).toHaveLength(asked);
    // Its next row carries the new stamp, which is asked.
    await store.load([row('b', 's2')], 'full', tileOf);
    expect(store.lookup('b', 's2', 'full')).toEqual(square(8));
  });

  it('a lake redrawn while its tile is being asked is asked again once that answer is in', async () => {
    const { store, server, tileOf, bodies } = world();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const ask = server.source.tileOutlines;
    // The tile answers as the server stood when asked, and arrives only once released.
    server.source.tileOutlines = async (tile) => {
      const answer = await ask(tile);
      await gate;
      return answer;
    };
    const first = store.load([row('a', 's1'), row('b', 's1')], 'full', tileOf);
    await settle();
    // `b` is redrawn while the tile is in flight: its row now carries a stamp that answer can't.
    bodies.set('b', { stamp: 's2', full: square(8), coarse: square(8) });
    await store.load([row('a', 's1'), row('b', 's2')], 'full', tileOf);
    release();
    await first;
    await settle();
    expect(server.calls.filter((c) => c.startsWith('tile'))).toHaveLength(2);
    expect(store.lookup('b', 's2', 'full')).toEqual(square(8));
  });

  it('tells subscribers once for a burst of landings', async () => {
    const { store, rows, tileOf } = world();
    const told = vi.fn();
    store.subscribe(told);
    const before = store.version;
    await store.load(rows, 'full', tileOf);
    await settle();
    expect(told).toHaveBeenCalledTimes(1);
    expect(store.version).toBe(before + 1);
  });
});

describe('the device’s file can be missing, full or corrupt — the map still draws', () => {
  it('a file that will not open runs from memory, and nothing throws', async () => {
    const { server, rows, tileOf } = world();
    const broken: OutlineSqliteModule = {
      openDatabaseAsync: async () => {
        throw new Error('disk I/O error');
      },
      deleteDatabaseAsync: async () => {
        throw new Error('no');
      },
    };
    expect(await openOutlineSql(broken)).toBeNull();
    const store = new OutlineStore(
      server.source,
      sqliteOutlineDisk(() => openOutlineSql(broken)),
    );
    await store.load(rows, 'full', tileOf);
    await settle();
    expect(store.lookup('a', 's1', 'full')).toEqual(square(1));
  });

  it('a corrupt file is deleted and made again, once', async () => {
    const sqlite = nodeSqlite();
    // A table of the same name in another shape (a file written by something else): the probe fails.
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE outlines (nope TEXT)');
    sqlite.files.set('outlines.db', db);
    const sql = await openOutlineSql(sqlite, 'outlines.db');
    expect(sql).not.toBeNull();
    expect(sqlite.files.get('outlines.db')).not.toBe(db);
  });

  it('a disk that throws on every read and write is an empty disk', async () => {
    const { server, rows, tileOf } = world();
    const failing: OutlineSql = {
      runAsync: async () => {
        throw new Error('database or disk is full');
      },
      getAllAsync: async () => {
        throw new Error('database disk image is malformed');
      },
    };
    const store = new OutlineStore(
      server.source,
      sqliteOutlineDisk(async () => failing),
    );
    await store.load(rows, 'full', tileOf);
    await settle();
    expect(store.lookup('fav', 's1', 'full')).toEqual(square(4));
  });

  it('a row that is not an outline is skipped and dropped, and fetched again', async () => {
    const sqlite = nodeSqlite();
    const sql = await openOutlineSql(sqlite, 'o.db');
    await sql?.runAsync('INSERT INTO outlines (key, polygon, usedAt) VALUES (?, ?, ?), (?, ?, ?)', [
      outlineKey('a', 's1', 'full'),
      '{not json',
      1,
      outlineKey('b', 's1', 'full'),
      '{"type":"Point","coordinates":[0,0]}',
      1,
    ]);
    const disk = sqliteOutlineDisk(async () => sql);
    const found = await disk.read(
      [outlineKey('a', 's1', 'full'), outlineKey('b', 's1', 'full')],
      2,
    );
    expect(found.size).toBe(0);
    const left = await sql?.getAllAsync<{ n: number }>('SELECT COUNT(*) AS n FROM outlines', []);
    expect(left?.[0]?.n).toBe(0);
  });
});

describe('the file’s caps — least recently used out', () => {
  async function filled(caps: { maxRows: number; maxBytes: number }) {
    const sqlite = nodeSqlite();
    const sql = await openOutlineSql(sqlite, 'o.db');
    const disk = sqliteOutlineDisk(async () => sql, caps);
    return { sql, disk };
  }
  const keys = async (sql: OutlineSql | null) =>
    (await sql?.getAllAsync<{ key: string }>('SELECT key FROM outlines ORDER BY key', []))?.map(
      (r) => r.key,
    );

  it('past the row cap, the least recently used go', async () => {
    const { sql, disk } = await filled({ maxRows: 2, maxBytes: 1e9 });
    await disk.write([{ key: 'k1', polygon: square(1) }], 1);
    await disk.write([{ key: 'k2', polygon: square(2) }], 2);
    await disk.read(['k1'], 3); // k1 used again: k2 is now the oldest
    await disk.write([{ key: 'k3', polygon: square(3) }], 4);
    expect(await keys(sql)).toEqual(['k1', 'k3']);
  });

  it('past the byte cap, the least recently used go', async () => {
    const one = JSON.stringify(square(1)).length;
    const { sql, disk } = await filled({ maxRows: 100, maxBytes: one * 2 + 1 });
    await disk.write([{ key: 'k1', polygon: square(1) }], 1);
    await disk.write([{ key: 'k2', polygon: square(2) }], 2);
    await disk.write([{ key: 'k3', polygon: square(3) }], 3);
    expect(await keys(sql)).toEqual(['k2', 'k3']);
  });

  it('memory lets the least recently used go past its cap, never one drawn', async () => {
    const { server } = world();
    const store = new OutlineStore(server.source, null, { memoryMax: 1 });
    await store.fetchOutline('a', 's1', 'full');
    await store.fetchOutline('b', 's1', 'full');
    store.prune(new Set([outlineKey('a', 's1', 'full')]));
    expect(store.has(outlineKey('a', 's1', 'full'))).toBe(true);
    expect(store.has(outlineKey('b', 's1', 'full'))).toBe(false);
  });
});
