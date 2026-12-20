/**
 * On-device cache of recently-viewed water-body reference data (Phase 02a §6.2 Layer 2) — the `expo-sqlite`
 * glue behind the pure resolver in `offlineBody.ts`. Every time a lake's detail loads
 * (`waterBodies.get`), we upsert its polygon + centroid + name here (LRU-capped); offline, a device
 * GPS fix resolves the lake against this cache so a report can be captured with no signal. Polygons
 * are tiny (avg ~600 bytes), so ~50 bodies is KBs. Untested native glue (like `photoPipeline`), with
 * the decision logic factored into `offlineBody.ts`; **designed to gain a tile-pack column later**
 * (Phase 09a offline basemap) without a reshape.
 */

import type { LatLng } from '@skating/core';
import * as SQLite from 'expo-sqlite';
import type { MultiPolygon, Polygon } from 'geojson';
import { type CachedBody, nearestCachedBody } from './offlineBody';

/** Keep the 50 most-recently-viewed bodies — polygons are tiny, and it covers a day's browsing. */
const MAX_CACHED_BODIES = 50;

let db: SQLite.SQLiteDatabase | null = null;
function getDb(): SQLite.SQLiteDatabase {
  if (db === null) {
    db = SQLite.openDatabaseSync('skating-body-cache.db');
    db.execSync(
      `CREATE TABLE IF NOT EXISTS cached_bodies (
        waterBodyId TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        states TEXT NOT NULL,
        polygon TEXT NOT NULL,
        centroidLat REAL NOT NULL,
        centroidLng REAL NOT NULL,
        surfaceAreaSqM REAL NOT NULL,
        cachedAt INTEGER NOT NULL
      )`,
    );
    // A lake's IANA zone (D478), its own table so `cached_bodies` needs no migration. Written by the
    // report sheet from `waterBodies.timeZone`, which answers once the lake's weather has been read;
    // what reads a photo's zone-less capture time with no signal.
    db.execSync(
      `CREATE TABLE IF NOT EXISTS cached_body_zones (
        waterBodyId TEXT PRIMARY KEY,
        timeZone TEXT NOT NULL,
        cachedAt INTEGER NOT NULL
      )`,
    );
  }
  return db;
}

/**
 * The fields the offline cache needs: from `waterBodies.get` (a lake's drawer), or from a map row and
 * the body's **full** outline (the map, at z11 and closer: `cacheableFromRow` in `mapTiles.ts`, D385)
 * — the same fields with the same meaning either way, proven in `bodyCache.test.ts`.
 */
export interface CacheableBody {
  waterBodyId: string;
  name: string;
  states?: string[];
  polygon: Polygon | MultiPolygon;
  centroid: LatLng;
  surfaceAreaSqM?: number;
}

/**
 * Cache (upsert) a viewed body, then LRU-evict beyond `MAX_CACHED_BODIES`. **Best-effort** — a cache
 * write must never break viewing a lake, so any sqlite error is swallowed.
 */
export function cacheBody(body: CacheableBody, now: number = Date.now()): void {
  try {
    const d = getDb();
    d.runSync(
      `INSERT INTO cached_bodies
         (waterBodyId, name, states, polygon, centroidLat, centroidLng, surfaceAreaSqM, cachedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(waterBodyId) DO UPDATE SET
         name = excluded.name, states = excluded.states, polygon = excluded.polygon,
         centroidLat = excluded.centroidLat, centroidLng = excluded.centroidLng,
         surfaceAreaSqM = excluded.surfaceAreaSqM, cachedAt = excluded.cachedAt`,
      [
        body.waterBodyId,
        body.name,
        JSON.stringify(body.states ?? []),
        JSON.stringify(body.polygon),
        body.centroid.lat,
        body.centroid.lng,
        body.surfaceAreaSqM ?? 0,
        now,
      ],
    );
    d.runSync(
      `DELETE FROM cached_bodies WHERE waterBodyId NOT IN
         (SELECT waterBodyId FROM cached_bodies ORDER BY cachedAt DESC LIMIT ?)`,
      [MAX_CACHED_BODIES],
    );
  } catch {
    // Best-effort cache — a write failure never blocks the read path.
  }
}

/**
 * Remember a lake's zone, LRU-capped like the bodies. Best-effort, as `cacheBody` is: a failed write
 * costs placement by a zone-less time with no signal, never viewing the lake.
 */
export function cacheBodyTimeZone(
  waterBodyId: string,
  timeZone: string,
  now: number = Date.now(),
): void {
  try {
    const d = getDb();
    d.runSync(
      `INSERT INTO cached_body_zones (waterBodyId, timeZone, cachedAt) VALUES (?, ?, ?)
       ON CONFLICT(waterBodyId) DO UPDATE SET timeZone = excluded.timeZone, cachedAt = excluded.cachedAt`,
      [waterBodyId, timeZone, now],
    );
    d.runSync(
      `DELETE FROM cached_body_zones WHERE waterBodyId NOT IN
         (SELECT waterBodyId FROM cached_body_zones ORDER BY cachedAt DESC LIMIT ?)`,
      [MAX_CACHED_BODIES],
    );
  } catch {
    // Best-effort cache.
  }
}

/** A lake's remembered zone, or `null` — never seen, or a read that failed. */
export function cachedBodyTimeZone(waterBodyId: string): string | null {
  try {
    const row = getDb().getFirstSync<{ timeZone: string }>(
      'SELECT timeZone FROM cached_body_zones WHERE waterBodyId = ?',
      [waterBodyId],
    );
    return row?.timeZone ?? null;
  } catch {
    return null;
  }
}

interface CachedBodyRow {
  waterBodyId: string;
  name: string;
  states: string;
  polygon: string;
  centroidLat: number;
  centroidLng: number;
  surfaceAreaSqM: number;
  cachedAt: number;
}

function loadAll(): CachedBody[] {
  return getDb()
    .getAllSync<CachedBodyRow>('SELECT * FROM cached_bodies')
    .map((r) => ({
      waterBodyId: r.waterBodyId,
      name: r.name,
      states: JSON.parse(r.states) as string[],
      polygon: JSON.parse(r.polygon) as Polygon | MultiPolygon,
      centroid: { lat: r.centroidLat, lng: r.centroidLng },
      surfaceAreaSqM: r.surfaceAreaSqM,
      cachedAt: r.cachedAt,
    }));
}

/**
 * The recently viewed bodies by name — the sheet's body picker with no signal (A10-3). Every lake
 * a skater has opened is here, which is every lake they are likely to be reporting on. Empty on
 * any sqlite error.
 */
export function listCachedBodies(): { waterBodyId: string; name: string; states: string[] }[] {
  try {
    return loadAll()
      .sort((a, b) => b.cachedAt - a.cachedAt)
      .map((b) => ({ waterBodyId: b.waterBodyId, name: b.name, states: b.states }));
  } catch {
    return [];
  }
}

/**
 * The cached polygon for one body, or `null` if it isn't in the cache.
 *
 * Snap-to-shoreline (A05b) reads through here rather than through `waterBodies.get`, because the
 * skater it's for is standing on the ice: the affordance needs the lake's outline, and on the ice
 * there is frequently no signal to fetch one with. The cache already holds exactly this — a body's
 * polygon is written on every detail view — so the shore band works offline for any lake the skater
 * has looked at, which is every lake they are standing on (the layout opens its detail on arrival).
 */
export function cachedBodyPolygon(waterBodyId: string): Polygon | MultiPolygon | null {
  try {
    const row = getDb().getFirstSync<Pick<CachedBodyRow, 'polygon'>>(
      'SELECT polygon FROM cached_bodies WHERE waterBodyId = ?',
      [waterBodyId],
    );
    return row ? (JSON.parse(row.polygon) as Polygon | MultiPolygon) : null;
  } catch {
    return null;
  }
}

/**
 * Resolve a GPS coord to a recently-viewed body — the offline auto-select entry point (delegates to
 * the pure `nearestCachedBody`). Returns null if the cache is empty / nothing is within the buffer.
 */
export function resolveCachedBody(
  coord: LatLng,
  bufferMeters?: number,
): { waterBodyId: string; name: string } | null {
  try {
    return nearestCachedBody(loadAll(), coord, bufferMeters);
  } catch {
    return null;
  }
}
