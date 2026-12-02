import { describe, expect, it } from 'vitest';
import type { MapRow } from './mapRow';
import { mergeMapRows, outlineKey, outlinesWanted } from './mapTileSet';
import { OUTLINE_TILE_MAX_VERTICES } from './mapTiles';

const row = (id: string, at: number, over: Partial<MapRow> = {}): MapRow => ({
  id,
  name: id,
  type: 'lakePond',
  standing: 'active',
  anchor: { lat: 44, lng: at },
  centroid: { lat: 44, lng: at },
  bbox: { minLat: 43.99, minLng: at - 0.01, maxLat: 44.01, maxLng: at + 0.01 },
  stamp: 's1',
  coarseVertices: 10,
  fullVertices: 40,
  ...over,
});
const viewport = { minLat: 43.9, minLng: -73.1, maxLat: 44.1, maxLng: -72.9 };

describe('mergeMapRows', () => {
  it('one row a body, the later answer winning, favorites only in view', () => {
    const a = row('a', -73);
    const newer = row('a', -73, { stamp: 's2' });
    const fav = row('f', -73.05);
    const far = row('g', -60);
    const merged = mergeMapRows([[a], undefined, [newer, row('b', -72.95)]], [fav, far], viewport);
    expect(merged.map((r) => r.id).sort()).toEqual(['a', 'b', 'f']);
    expect(merged.find((r) => r.id === 'a')?.stamp).toBe('s2');
    expect(mergeMapRows([], undefined, viewport)).toEqual([]);
  });
});

describe('outlinesWanted', () => {
  const tile = { zoom: 12, x: 1, y: 2 };
  it('asks a tile for what rides in it, and alone for the giant and the favorite no tile holds', () => {
    const rows = [
      row('held', -73),
      row('small', -73.01),
      row('giant', -73.02, { fullVertices: OUTLINE_TILE_MAX_VERTICES + 1 }),
      row('fav', -73.03),
    ];
    const has = (key: string) => key === outlineKey('held', 's1', 'full');
    const tileOf = (id: string) => (id === 'fav' ? undefined : tile);
    expect(outlinesWanted(rows, 'full', has, tileOf)).toEqual({
      tiles: [tile],
      alone: [
        { id: 'giant', stamp: 's1' },
        { id: 'fav', stamp: 's1' },
      ],
    });
    // The giant's coarse cut rides in its tile.
    expect(outlinesWanted(rows, 'coarse', () => false, tileOf).alone).toEqual([
      { id: 'fav', stamp: 's1' },
    ]);
    // A new stamp is a new outline.
    expect(outlinesWanted([row('held', -73, { stamp: 's2' })], 'full', has, tileOf).tiles).toEqual([
      tile,
    ]);
  });
});
