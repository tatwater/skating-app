/**
 * **The map's outlines on the device** (B01-3x, D382) — the mobile half of "outlines fetched once by
 * `(id, stamp, lod)` and kept". A stamp names one outline for ever, so an outline once held is never
 * stale: it is kept in memory for drawing and in its own SQLite file for the next launch, and asked of
 * the server only when neither holds it.
 *
 * - {@link OutlineStore.fetchOutline} is **the one function every single-outline fetch passes
 *   through** (register row Ma189: its source may later become an immutable file, and only it would
 *   change). The tile batch (`mapTiles.mapOutlines`, once per tile whose rows hold an outline the
 *   device lacks) lands in the same store under the same key.
 * - {@link OutlineStore.load} decides what to ask with core's `outlinesWanted`: tiles for the bodies a
 *   tile carries, singles for the bodies it leaves out (a great lake past
 *   `OUTLINE_TILE_MAX_VERTICES`, like Champlain) and for favorites no tile holds.
 * - {@link OutlineStore.lookup} is what the drawing code reads: memory only, synchronous.
 *
 * **Best-effort on disk, never required.** The SQLite file may be missing, full or corrupt: every disk
 * call is caught, a file that cannot be opened is deleted and made again once, and if that fails too
 * the store runs from memory for the session. The map then draws exactly as it would have, only
 * fetching what a working disk would have held. Nothing here may throw into the map.
 *
 * **Its own file** (`skating-map-outlines.db`), never the offline body cache's: the two have different
 * caps and lifetimes, and a corrupt outline file must not be able to take on-ice detection with it.
 * A new install and an upgraded one start the same way — the file is created on first use; nothing
 * existing is read or migrated.
 */

import type { MapRow } from '@skating/core';
import {
  type MapOutline,
  type MapTileKey,
  mapTileId,
  type OutlineLod,
  outlineKey,
  outlinesWanted,
} from '@skating/core';
import * as SQLite from 'expo-sqlite';

// ── The server, as the store sees it ──────────────────────────────────────────────────────────────

/** `mapTiles.outline`'s answer. */
export type OutlineAnswer =
  | { status: 'ok'; stamp: string; polygon: MapOutline }
  | { status: 'moved'; stamp: string }
  | { status: 'gone' };

/** `mapTiles.mapOutlines`' answer. */
export interface TileOutlinesAnswer {
  lod: OutlineLod;
  outlines: { id: string; stamp: string; polygon: MapOutline }[];
  alone: { id: string; stamp: string }[];
}

/** Where outlines come from: the two server reads, bound to a client in `mapTiles.ts`. */
export interface OutlineSource {
  outline(id: string, stamp: string, lod: OutlineLod): Promise<OutlineAnswer>;
  tileOutlines(tile: MapTileKey): Promise<TileOutlinesAnswer>;
}

// ── The disk ──────────────────────────────────────────────────────────────────────────────────────

/** The outlines kept on the device between launches. Every method is best-effort and never throws. */
export interface OutlineDisk {
  /** The outlines held under `keys` (a key absent from the answer is not held). Marks them used. */
  read(keys: readonly string[], now: number): Promise<Map<string, MapOutline>>;
  /** Keep these outlines, then trim the file to its caps, least recently used out. */
  write(entries: readonly { key: string; polygon: MapOutline }[], now: number): Promise<void>;
}

/** The slice of `expo-sqlite`'s database the disk uses (Node's `node:sqlite` backs it under test). */
export interface OutlineSql {
  runAsync(sql: string, params: (string | number)[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params: (string | number)[]): Promise<T[]>;
}

/** At most this many outlines on disk (≈ 5,000 × 0.5–1.4 KB ≈ 2.5–7 MB; a great lake is more). */
export const OUTLINE_DISK_MAX_ROWS = 5_000;
/** And at most this many bytes of outline JSON, whichever binds first. */
export const OUTLINE_DISK_MAX_BYTES = 25 * 1024 * 1024;
/** Keys per statement: well under SQLite's bound-parameter limit on every Android build. */
const KEYS_PER_STATEMENT = 400;

export const OUTLINE_TABLE_SQL =
  'CREATE TABLE IF NOT EXISTS outlines (key TEXT PRIMARY KEY, polygon TEXT NOT NULL, usedAt INTEGER NOT NULL)';

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Whether a parsed value is an outline the map can draw (a row written by a bad build is skipped). */
function isOutline(value: unknown): value is MapOutline {
  const v = value as { type?: unknown; coordinates?: unknown } | null;
  return (
    v !== null &&
    typeof v === 'object' &&
    (v.type === 'Polygon' || v.type === 'MultiPolygon') &&
    Array.isArray(v.coordinates)
  );
}

/**
 * The SQLite disk over an opened database. `open` is called lazily and once; `null` (or a throw)
 * means no disk, and every call then answers as an empty disk would.
 */
export function sqliteOutlineDisk(
  open: () => Promise<OutlineSql | null>,
  caps: { maxRows: number; maxBytes: number } = {
    maxRows: OUTLINE_DISK_MAX_ROWS,
    maxBytes: OUTLINE_DISK_MAX_BYTES,
  },
): OutlineDisk {
  let opened: Promise<OutlineSql | null> | null = null;
  const db = (): Promise<OutlineSql | null> => {
    opened ??= open().catch(() => null);
    return opened;
  };
  return {
    async read(keys, now) {
      const found = new Map<string, MapOutline>();
      if (keys.length === 0) return found;
      try {
        const sql = await db();
        if (sql === null) return found;
        for (const part of chunks(keys, KEYS_PER_STATEMENT)) {
          const marks = part.map(() => '?').join(',');
          const rows = await sql.getAllAsync<{ key: string; polygon: string }>(
            `SELECT key, polygon FROM outlines WHERE key IN (${marks})`,
            [...part],
          );
          const bad: string[] = [];
          for (const row of rows) {
            try {
              const polygon: unknown = JSON.parse(row.polygon);
              if (isOutline(polygon)) found.set(row.key, polygon);
              else bad.push(row.key);
            } catch {
              bad.push(row.key);
            }
          }
          const held = rows.map((r) => r.key).filter((k) => !bad.includes(k));
          if (held.length > 0) {
            await sql.runAsync(
              `UPDATE outlines SET usedAt = ? WHERE key IN (${held.map(() => '?').join(',')})`,
              [now, ...held],
            );
          }
          if (bad.length > 0) {
            await sql.runAsync(
              `DELETE FROM outlines WHERE key IN (${bad.map(() => '?').join(',')})`,
              bad,
            );
          }
        }
      } catch {
        // A disk that fails mid-read answers with what it found; the rest is fetched.
      }
      return found;
    },
    async write(entries, now) {
      if (entries.length === 0) return;
      try {
        const sql = await db();
        if (sql === null) return;
        for (const part of chunks(entries, KEYS_PER_STATEMENT / 4)) {
          await sql.runAsync(
            `INSERT INTO outlines (key, polygon, usedAt) VALUES ${part.map(() => '(?, ?, ?)').join(', ')}
             ON CONFLICT(key) DO UPDATE SET polygon = excluded.polygon, usedAt = excluded.usedAt`,
            part.flatMap((e) => [e.key, JSON.stringify(e.polygon), now]),
          );
        }
        // Least recently used out: past the row cap, then past the byte cap (a running total, newest
        // first, so the outlines just written are the last to go).
        await sql.runAsync(
          `DELETE FROM outlines WHERE key NOT IN
             (SELECT key FROM outlines ORDER BY usedAt DESC, key LIMIT ?)`,
          [caps.maxRows],
        );
        await sql.runAsync(
          `DELETE FROM outlines WHERE key IN (
             SELECT key FROM (
               SELECT key, SUM(length(polygon)) OVER (ORDER BY usedAt DESC, key) AS running
               FROM outlines)
             WHERE running > ?)`,
          [caps.maxBytes],
        );
      } catch {
        // A full or read-only disk keeps nothing; the outline is still held in memory.
      }
    },
  };
}

/** The outline file's name: its own, never the offline body cache's (`skating-body-cache.db`). */
export const OUTLINE_DB_NAME = 'skating-map-outlines.db';

/** The slice of `expo-sqlite` the opener uses (a fake backs it under test). */
export interface OutlineSqliteModule {
  openDatabaseAsync(name: string): Promise<{
    execAsync(sql: string): Promise<void>;
    getAllAsync<T>(sql: string, params: (string | number)[]): Promise<T[]>;
    runAsync(sql: string, params: (string | number)[]): Promise<unknown>;
    closeAsync(): Promise<void>;
  }>;
  deleteDatabaseAsync(name: string): Promise<void>;
}

/**
 * Open the outline file, made if missing. A file that will not open or answer (corrupt, or written
 * by something else) is deleted and made again, once — it holds nothing a fetch can't bring back;
 * if that fails too (no space, no storage), `null`: the store runs from memory for the session.
 */
export async function openOutlineSql(
  sqlite: OutlineSqliteModule = SQLite as unknown as OutlineSqliteModule,
  name: string = OUTLINE_DB_NAME,
): Promise<OutlineSql | null> {
  const attempt = async (): Promise<OutlineSql> => {
    const db = await sqlite.openDatabaseAsync(name);
    try {
      await db.execAsync(OUTLINE_TABLE_SQL);
      // A probe that reads the table's columns, so a file whose pages are damaged, or whose table
      // has another shape, fails here and is made again, rather than failing every read mid-map.
      await db.getAllAsync('SELECT key, polygon, usedAt FROM outlines LIMIT 1', []);
    } catch (error) {
      await db.closeAsync().catch(() => undefined);
      throw error;
    }
    return {
      runAsync: (sql, params) => db.runAsync(sql, params),
      getAllAsync: <T>(sql: string, params: (string | number)[]) => db.getAllAsync<T>(sql, params),
    };
  };
  try {
    return await attempt();
  } catch {
    // Fall through: start the file again.
  }
  try {
    await sqlite.deleteDatabaseAsync(name);
  } catch {
    // Already gone, or not deletable; the second open says which.
  }
  try {
    return await attempt();
  } catch {
    return null;
  }
}

// ── The store ─────────────────────────────────────────────────────────────────────────────────────

/** Outlines held in memory before the least recently used not on screen are let go. */
export const OUTLINE_MEMORY_MAX = 4_000;
/** Single fetches in flight at once (a favorites list or a screen of great lakes). */
const SINGLE_CONCURRENCY = 4;

export interface OutlineStoreOptions {
  now?: () => number;
  memoryMax?: number;
}

/**
 * Outlines in memory over an optional disk and a server source. One per Convex client (see
 * `outlineStoreFor` in `mapTiles.ts`), so every map mount shares what was fetched.
 */
export class OutlineStore {
  /** In arrival order; `prune` lets the oldest go first, but never one on screen. */
  private readonly memory = new Map<string, MapOutline>();
  /** Keys being asked for now, so a second `load` while one runs asks nothing twice. */
  private readonly inflight = new Set<string>();
  private readonly tilesInflight = new Set<string>();
  /**
   * Loads that found a tile already being asked: re-run when that ask settles, because the rows they
   * wanted may carry a stamp the running ask can't answer (a lake redrawn meanwhile).
   */
  private readonly tileWaiters = new Map<string, (() => void)[]>();
  /**
   * Keys the server answered without an outline (`moved`, `gone`, or a tile that left one out): not
   * asked again this session. A redrawn body's row carries a new stamp, so a new key, which is asked.
   */
  private readonly settled = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  private changes = 0;
  private readonly now: () => number;
  private readonly memoryMax: number;

  constructor(
    private readonly source: OutlineSource,
    private readonly disk: OutlineDisk | null,
    options: OutlineStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.memoryMax = options.memoryMax ?? OUTLINE_MEMORY_MAX;
  }

  /** Whether memory holds the outline under `key`. */
  has(key: string): boolean {
    return this.memory.has(key);
  }

  /** The drawing code's read (core's `OutlineLookup`): memory only. */
  readonly lookup = (id: string, stamp: string, lod: OutlineLod): MapOutline | undefined =>
    this.memory.get(outlineKey(id, stamp, lod));

  /** A count of landings told to subscribers: what a render keys on (the lookup itself is stable). */
  get version(): number {
    return this.changes;
  }

  /** Be told when outlines land (coalesced: one call for a burst). Returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private changed(): void {
    if (this.notifyTimer !== null) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      this.changes++;
      for (const listener of [...this.listeners]) listener();
    }, 16);
  }

  private keep(key: string, polygon: MapOutline, toDisk: { key: string; polygon: MapOutline }[]) {
    this.memory.delete(key);
    this.memory.set(key, polygon);
    toDisk.push({ key, polygon });
  }

  /** Let the least recently used outlines go past the memory cap, never one in `keep`. */
  prune(keep: ReadonlySet<string>): void {
    let over = this.memory.size - this.memoryMax;
    if (over <= 0) return;
    for (const key of this.memory.keys()) {
      if (over <= 0) break;
      if (keep.has(key)) continue;
      this.memory.delete(key);
      over--;
    }
  }

  /** Bring the disk's copies of `keys` into memory. */
  private async hydrate(keys: readonly string[]): Promise<void> {
    if (this.disk === null || keys.length === 0) return;
    const found = await this.disk.read(keys, this.now());
    if (found.size === 0) return;
    for (const [key, polygon] of found) {
      if (!this.memory.has(key)) this.memory.set(key, polygon);
    }
    this.changed();
  }

  /**
   * **The one function every single-outline fetch passes through** (Ma189), keyed by
   * `(id, stamp, lod)`: memory, then the disk, then `mapTiles.outline`. An `ok` answer is kept in both
   * for ever; `moved` and `gone` keep nothing (the body's row will carry the stamp to ask next). A
   * network failure rejects; nothing is remembered, so the next `load` asks again.
   */
  async fetchOutline(id: string, stamp: string, lod: OutlineLod): Promise<OutlineAnswer> {
    const key = outlineKey(id, stamp, lod);
    const held = this.memory.get(key);
    if (held !== undefined) return { status: 'ok', stamp, polygon: held };
    await this.hydrate([key]);
    const disk = this.memory.get(key);
    if (disk !== undefined) return { status: 'ok', stamp, polygon: disk };
    const answer = await this.source.outline(id, stamp, lod);
    if (answer.status === 'ok' && isOutline(answer.polygon)) {
      const toDisk: { key: string; polygon: MapOutline }[] = [];
      this.keep(key, answer.polygon, toDisk);
      this.changed();
      void this.disk?.write(toDisk, this.now());
    } else {
      this.settled.add(key);
    }
    return answer;
  }

  /** A tile's outlines (`mapTiles.mapOutlines`), kept under their keys; its `alone` returned. */
  private async fetchTile(
    tile: MapTileKey,
    wanted: readonly string[],
  ): Promise<{ id: string; stamp: string; lod: OutlineLod }[]> {
    const answer = await this.source.tileOutlines(tile);
    const toDisk: { key: string; polygon: MapOutline }[] = [];
    for (const o of answer.outlines) {
      if (isOutline(o.polygon)) this.keep(outlineKey(o.id, o.stamp, answer.lod), o.polygon, toDisk);
    }
    const alone = answer.alone.map((a) => ({ ...a, lod: answer.lod }));
    const aloneKeys = new Set(alone.map((a) => outlineKey(a.id, a.stamp, a.lod)));
    // A body the tile was asked for but did not carry (its stamp moved between the row and this
    // answer, or it was unlisted meanwhile) is not asked of this tile again; its next row decides.
    for (const key of wanted) {
      if (!this.memory.has(key) && !aloneKeys.has(key)) this.settled.add(key);
    }
    if (toDisk.length > 0) {
      this.changed();
      void this.disk?.write(toDisk, this.now());
    }
    return alone;
  }

  private busy(key: string): boolean {
    return this.memory.has(key) || this.inflight.has(key) || this.settled.has(key);
  }

  /**
   * **Fetch what drawing `rows` at `lod` still lacks**: the disk first, then each tile whose rows
   * want an outline (once, however many bodies it holds), then the bodies asked alone. Resolves when
   * every fetch it started has settled; never rejects. `tileOf` names the tile that returned a body
   * (absent for a favorite no tile holds).
   */
  async load(
    rows: readonly MapRow[],
    lod: OutlineLod,
    tileOf: (id: string) => MapTileKey | undefined,
  ): Promise<void> {
    try {
      const busy = (key: string) => this.busy(key);
      const missing = rows.map((r) => outlineKey(r.id, r.stamp, lod)).filter((k) => !busy(k));
      if (missing.length === 0) return;
      for (const key of missing) this.inflight.add(key);
      try {
        await this.hydrate(missing);
      } finally {
        for (const key of missing) this.inflight.delete(key);
      }

      const want = outlinesWanted(rows, lod, busy, tileOf);
      const tileJobs = want.tiles
        .filter((tile) => {
          const id = mapTileId(tile);
          if (!this.tilesInflight.has(id)) return true;
          // Asked already: look again once that answer is in, for what it couldn't carry.
          const again = () => void this.load(rows, lod, tileOf);
          this.tileWaiters.set(id, [...(this.tileWaiters.get(id) ?? []), again]);
          return false;
        })
        .map(async (tile) => {
          const id = mapTileId(tile);
          const wantedHere = rows
            .filter((r) => {
              const t = tileOf(r.id);
              return t !== undefined && mapTileId(t) === id;
            })
            .map((r) => outlineKey(r.id, r.stamp, lod))
            .filter((k) => !busy(k));
          this.tilesInflight.add(id);
          for (const key of wantedHere) this.inflight.add(key);
          let alone: { id: string; stamp: string; lod: OutlineLod }[] = [];
          try {
            alone = await this.fetchTile(tile, wantedHere);
          } catch {
            // Offline or refused: nothing remembered, so the next `load` asks again.
          } finally {
            this.tilesInflight.delete(id);
            for (const key of wantedHere) this.inflight.delete(key);
            const waiters = this.tileWaiters.get(id) ?? [];
            this.tileWaiters.delete(id);
            for (const again of waiters) again();
          }
          await this.fetchSingles(alone);
        });
      await Promise.all([...tileJobs, this.fetchSingles(want.alone.map((a) => ({ ...a, lod })))]);
    } catch {
      // Never into the map.
    }
  }

  /** Fetch these one at a time through {@link fetchOutline}, a few at once. */
  private async fetchSingles(
    items: readonly { id: string; stamp: string; lod: OutlineLod }[],
  ): Promise<void> {
    const queue = items.filter((i) => !this.busy(outlineKey(i.id, i.stamp, i.lod)));
    for (const i of queue) this.inflight.add(outlineKey(i.id, i.stamp, i.lod));
    const worker = async () => {
      for (;;) {
        const item = queue.shift();
        if (item === undefined) return;
        try {
          await this.fetchOutline(item.id, item.stamp, item.lod);
        } catch {
          // Asked again on the next `load`.
        } finally {
          this.inflight.delete(outlineKey(item.id, item.stamp, item.lod));
        }
      }
    };
    await Promise.all(Array.from({ length: SINGLE_CONCURRENCY }, worker));
  }
}
