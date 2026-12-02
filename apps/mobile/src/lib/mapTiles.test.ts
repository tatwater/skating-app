import {
  type BBox,
  type MapOutline,
  type MapRow,
  type MapTileKey,
  mapTileId,
  mapTileKeys,
  type OutlineLod,
  outlineKey,
} from '@skating/core';
import { describe, expect, it, vi } from 'vitest';

// `mapTiles` reaches `expo-sqlite` through the outline store's opener (→ react-native, which Vitest
// can't load). Nothing here opens the file; `outlineStore.test.ts` covers it over Node's SQLite.
vi.mock('expo-sqlite', () => ({}));

import {
  bodyCacheSeeds,
  CACHE_SEED_MIN_ZOOM,
  cacheableFromRow,
  dimmableOf,
  drawnOutlineKeys,
  type HeldTiles,
  holdTiles,
  NO_TILES,
  rowsInView,
  tileRequests,
  viewTileKeys,
} from './mapTiles';

const square = (lng: number, lat: number, d = 0.01): MapOutline => ({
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

function row(id: string, over: Partial<MapRow> = {}): MapRow {
  return {
    id,
    name: `Lake ${id}`,
    type: 'lakePond',
    standing: 'active',
    anchor: { lat: 44.5, lng: -73.2 },
    centroid: { lat: 44.501, lng: -73.201 },
    surfaceAreaSqM: 1000,
    states: ['VT'],
    bbox: { minLat: 44.49, minLng: -73.21, maxLat: 44.51, maxLng: -73.19 },
    stamp: 's1',
    coarseVertices: 5,
    fullVertices: 5,
    ...over,
  };
}

const answer = (rows: MapRow[]) => ({ rows, truncated: false });
const A: MapTileKey = { zoom: 12, x: 1, y: 1 };
const B: MapTileKey = { zoom: 12, x: 2, y: 1 };
const C: MapTileKey = { zoom: 12, x: 3, y: 1 };
const VIEW: BBox = { minLat: 44.4, minLng: -73.3, maxLat: 44.6, maxLng: -73.1 };

describe('holdTiles — a tile’s answer is kept while it stays in view', () => {
  it('keeps every tile’s rows across a pan that keeps it, and lets a tile out of view go', () => {
    const a = [row('a')];
    const b = [row('b')];
    let held = holdTiles(NO_TILES, [A, B], {
      [mapTileId(A)]: answer(a),
      [mapTileId(B)]: answer(b),
    });
    expect(held.complete).toBe(true);
    // Pan east: B stays (its subscription re-keys and answers `undefined` for a moment), C is new.
    held = holdTiles(held, [B, C], { [mapTileId(B)]: undefined, [mapTileId(C)]: undefined });
    expect(held.byTile.get(mapTileId(B))).toBe(b);
    expect(held.byTile.has(mapTileId(A))).toBe(false);
    expect(held.complete).toBe(false);
    // The rows last settled (A and B) still draw under the view while C loads.
    const view = rowsInView(held, [B, C], [], VIEW, 12);
    expect(view.draw.map((r) => r.id).sort()).toEqual(['a', 'b']);
    // But outlines are fetched only for the tiles in view.
    expect(view.current.map((r) => r.id)).toEqual(['b']);
    // C answers: the settled rows are now B's and C's, and A's are drawn no more.
    held = holdTiles(held, [B, C], { [mapTileId(C)]: answer([row('c')]) });
    expect(held.complete).toBe(true);
    expect(
      rowsInView(held, [B, C], [], VIEW, 12)
        .draw.map((r) => r.id)
        .sort(),
    ).toEqual(['b', 'c']);
  });

  it('returns the same object for unchanged answers, so memoized views stay put', () => {
    const answers = { [mapTileId(A)]: answer([row('a')]) };
    const held = holdTiles(NO_TILES, [A], answers);
    expect(holdTiles(held, [A], answers)).toBe(held);
    expect(holdTiles(held, [A], {})).toBe(held);
  });

  it('treats a refused tile (`useQueries` hands back an Error) as answered with nothing — never a crash', () => {
    const refused = { [mapTileId(A)]: new Error('refused') };
    const held = holdTiles(NO_TILES, [A], refused);
    expect(held.complete).toBe(true);
    expect(rowsInView(held, [A], undefined, VIEW, 12).draw).toEqual([]);
    // An unchanged refusal keeps what is held.
    expect(holdTiles(held, [A], refused)).toBe(held);
  });

  it('a refused tile still covers the view, so the tiles left behind are let go', () => {
    // Zoomed in from A and B: the new tile C is refused (an Error stays one until its reads change).
    let held = holdTiles(NO_TILES, [A, B], {
      [mapTileId(A)]: answer([row('a')]),
      [mapTileId(B)]: answer([row('b')]),
    });
    held = holdTiles(held, [C], { [mapTileId(C)]: new Error('too many reads') });
    expect(held.complete).toBe(true);
    expect(rowsInView(held, [C], [], VIEW, 12).draw).toEqual([]);
  });

  it('a tile refused after it answered keeps its last rows', () => {
    const a = [row('a')];
    let held = holdTiles(NO_TILES, [A], { [mapTileId(A)]: answer(a) });
    held = holdTiles(held, [A], { [mapTileId(A)]: new Error('refused') });
    expect(held.byTile.get(mapTileId(A))).toBe(a);
  });

  it('a newer answer for a tile replaces its rows (a redrawn lake’s new stamp)', () => {
    let held: HeldTiles = holdTiles(NO_TILES, [A], { [mapTileId(A)]: answer([row('a')]) });
    held = holdTiles(held, [A], { [mapTileId(A)]: answer([row('a', { stamp: 's2' })]) });
    expect(rowsInView(held, [A], [], VIEW, 12).draw[0]?.stamp).toBe('s2');
  });
});

describe('rowsInView', () => {
  it('merges favorites whose box meets the view, pinned at every zoom, and names each body’s tile', () => {
    const held = holdTiles(NO_TILES, [A], { [mapTileId(A)]: answer([row('a')]) });
    const near = row('fav');
    const far = row('far', { bbox: { minLat: 10, minLng: 10, maxLat: 11, maxLng: 11 } });
    const view = rowsInView(held, [A], [near, far], VIEW, 12);
    expect(view.draw.map((r) => r.id)).toEqual(['a', 'fav']);
    expect(view.tileOf('a')).toEqual(A);
    expect(view.tileOf('fav')).toBeUndefined();
  });

  it('fixes the level of detail by the tiles’ zoom: coarse to z10, full from z11', () => {
    expect(rowsInView(NO_TILES, [{ zoom: 10, x: 0, y: 0 }], [], VIEW, 10.9).lod).toBe('coarse');
    expect(rowsInView(NO_TILES, [{ zoom: 11, x: 0, y: 0 }], [], VIEW, 11.2).lod).toBe('full');
    // Below z6 there are no tiles; favorites still draw (as the old read pinned them), coarse.
    expect(rowsInView(NO_TILES, [], [row('f')], VIEW, 5).lod).toBe('coarse');
    expect(rowsInView(NO_TILES, [], [row('f')], VIEW, 5).draw.map((r) => r.id)).toEqual(['f']);
  });
});

describe('viewTileKeys and tileRequests', () => {
  it('reads core’s tiles for the view, none off region, one `mapTile` subscription a key', () => {
    expect(viewTileKeys(VIEW, 12.4, false)).toEqual(mapTileKeys(VIEW, 12.4));
    expect(viewTileKeys(VIEW, 12.4, true)).toEqual([]);
    const keys = viewTileKeys(VIEW, 12.4, false);
    const requests = tileRequests(keys);
    expect(Object.keys(requests)).toEqual(keys.map(mapTileId));
    expect(Object.values(requests).map((r) => r.args.tile)).toEqual(keys);
  });
});

describe('dimmableOf — the weather dim reads the same point it read from the body', () => {
  it('samples at the row’s anchor (interiorPoint ?? representativePoint ?? centroid)', () => {
    const r = row('a');
    expect(dimmableOf(r)).toEqual({ _id: 'a', centroid: r.centroid, interiorPoint: r.anchor });
  });
});

describe('drawnOutlineKeys', () => {
  it('protects both levels of every drawn row from the memory cap', () => {
    expect([...drawnOutlineKeys([row('a')])]).toEqual([
      outlineKey('a', 's1', 'coarse'),
      outlineKey('a', 's1', 'full'),
    ]);
  });
});

describe('bodyCacheSeeds — the offline body cache’s feed (D394)', () => {
  const outlines = new Map<string, MapOutline>();
  const lookup = (id: string, stamp: string, lod: OutlineLod) =>
    outlines.get(outlineKey(id, stamp, lod));
  outlines.set(outlineKey('a', 's1', 'full'), square(-73.21, 44.49, 0.02));
  outlines.set(outlineKey('b', 's1', 'coarse'), square(-73.21, 44.49, 0.02));

  it('seeds a body in view at z11 and closer, from its row and its full outline', () => {
    const seeds = bodyCacheSeeds([row('a')], VIEW, CACHE_SEED_MIN_ZOOM, lookup, new Set());
    expect(seeds).toEqual([cacheableFromRow(row('a'), square(-73.21, 44.49, 0.02))]);
    expect(seeds[0]).toEqual({
      waterBodyId: 'a',
      name: 'Lake a',
      states: ['VT'],
      polygon: square(-73.21, 44.49, 0.02),
      centroid: { lat: 44.501, lng: -73.201 },
      surfaceAreaSqM: 1000,
    });
  });

  it('never below z11 (a fractional 10.99 included)', () => {
    expect(bodyCacheSeeds([row('a')], VIEW, 10.99, lookup, new Set())).toEqual([]);
  });

  it('never from a coarse outline — only once the full one is held', () => {
    expect(bodyCacheSeeds([row('b')], VIEW, 13, lookup, new Set())).toEqual([]);
  });

  it('once per body a session, and once more when its stamp moves (a redrawn shore)', () => {
    const seeded = new Set<string>();
    expect(bodyCacheSeeds([row('a')], VIEW, 12, lookup, seeded)).toHaveLength(1);
    expect(bodyCacheSeeds([row('a')], VIEW, 13, lookup, seeded)).toHaveLength(0);
    // The row moves to s2 before its outline lands: nothing (never the old shore under the new row).
    const moved = row('a', { stamp: 's2' });
    expect(bodyCacheSeeds([moved], VIEW, 12, lookup, seeded)).toHaveLength(0);
    outlines.set(outlineKey('a', 's2', 'full'), square(-73.2, 44.5, 0.03));
    expect(bodyCacheSeeds([moved], VIEW, 12, lookup, seeded)[0]?.polygon).toEqual(
      square(-73.2, 44.5, 0.03),
    );
  });

  it('only bodies whose box meets the viewport — the set the old viewport read returned', () => {
    const off = row('a', { bbox: { minLat: 1, minLng: 1, maxLat: 2, maxLng: 2 } });
    expect(bodyCacheSeeds([off], VIEW, 12, lookup, new Set())).toEqual([]);
  });

  it('never an outline with no ring to stand in (a non-areal body is served empty)', () => {
    outlines.set(outlineKey('e', 's1', 'full'), { type: 'MultiPolygon', coordinates: [] });
    expect(bodyCacheSeeds([row('e')], VIEW, 12, lookup, new Set())).toEqual([]);
  });

  it('leaves absent fields absent, as the body’s own were', () => {
    const bare = row('a', { states: undefined, surfaceAreaSqM: undefined });
    delete bare.states;
    delete bare.surfaceAreaSqM;
    const [seed] = bodyCacheSeeds([bare], VIEW, 12, lookup, new Set());
    expect(seed && 'states' in seed).toBe(false);
    expect(seed && 'surfaceAreaSqM' in seed).toBe(false);
  });
});
