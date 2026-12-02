import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BBox } from './geometry';
import {
  isMapTileKey,
  MAP_TILE_MAX_ZOOM,
  MAP_TILE_MIN_ZOOM,
  MAX_MAP_TILES,
  type MapTileKey,
  mapTileBox,
  mapTileId,
  mapTileKeys,
  mapTileScanBox,
  mapTileZoom,
  outlineLodFor,
  viewportLngSpans,
} from './mapTiles';
import { cellsCovering } from './spatialCells';

/** Whether a point is inside some tile's closed box. */
function covered(keys: MapTileKey[], lng: number, lat: number): boolean {
  return keys.some((k) => {
    const b = mapTileBox(k);
    return lng >= b.minLng && lng <= b.maxLng && lat >= b.minLat && lat <= b.maxLat;
  });
}

/** A viewport about the size a real screen shows at `zoom` (MapLibre's 512-pixel tiles). */
const screenViewport = fc
  .record({
    zoom: fc.double({ min: MAP_TILE_MIN_ZOOM, max: 20, noNaN: true }),
    lng: fc.double({ min: -540, max: 540, noNaN: true }),
    lat: fc.double({ min: -90, max: 90, noNaN: true }),
    w: fc.integer({ min: 200, max: 3840 }),
    h: fc.integer({ min: 200, max: 2160 }),
  })
  .map(({ zoom, lng, lat, w, h }) => {
    const degPerPx = 360 / (512 * 2 ** zoom);
    const halfW = (w * degPerPx) / 2;
    const halfH = (h * degPerPx) / 2;
    const viewport: BBox = {
      minLng: lng - halfW,
      maxLng: lng + halfW,
      minLat: Math.max(-90, lat - halfH),
      maxLat: Math.min(90, lat + halfH),
    };
    return { zoom, viewport };
  });

/** Wrap a longitude onto [−180°, 180°]. */
const wrap = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;

describe('mapTileKeys', () => {
  it('covers the viewport whole at every zoom, across the antimeridian and at the poles', () => {
    fc.assert(
      fc.property(
        screenViewport,
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        ({ zoom, viewport }, fx, fy) => {
          const keys = mapTileKeys(viewport, zoom);
          if (keys.length === 0) return;
          const lng = viewport.minLng + fx * (viewport.maxLng - viewport.minLng);
          const lat = viewport.minLat + fy * (viewport.maxLat - viewport.minLat);
          const w = wrap(lng);
          // A point on the antimeridian is on both edges of the grid.
          expect(covered(keys, w, lat) || (Math.abs(w) === 180 && covered(keys, -w, lat))).toBe(
            true,
          );
        },
      ),
      { numRuns: 2000 },
    );
  });

  it('covers every corner and the poles exactly', () => {
    for (const lat of [-90, 90]) {
      for (const zoom of [6, 10, 14, 16]) {
        const keys = mapTileKeys(
          { minLng: 170, maxLng: 190, minLat: lat - 0.001, maxLat: lat },
          zoom,
        );
        expect(covered(keys, 170, lat)).toBe(true);
        expect(covered(keys, -170, lat)).toBe(true);
        expect(covered(keys, 180, lat) || covered(keys, -180, lat)).toBe(true);
      }
    }
  });

  it('gives a real screen at most six tiles, every one a valid key, and the same keys twice', () => {
    fc.assert(
      fc.property(screenViewport, ({ zoom, viewport }) => {
        const keys = mapTileKeys(viewport, zoom);
        expect(keys.length).toBeGreaterThan(0);
        // 3,840 px is under two tiles wide (2,048 px at the tile zoom), so ≤ 3 columns; 2,160 px is
        // ≤ 3 rows only where a degree of latitude is far shorter than one of longitude on screen —
        // the grid is square in degrees — so the bound that holds everywhere is the cap.
        expect(keys.length).toBeLessThanOrEqual(MAX_MAP_TILES);
        for (const k of keys) expect(isMapTileKey(k)).toBe(true);
        expect(new Set(keys.map(mapTileId)).size).toBe(keys.length);
        expect(mapTileKeys(viewport, zoom)).toEqual(keys);
      }),
    );
  });

  it('reads no tile below the widest zoom, and z16 tiles past it', () => {
    const box = { minLng: -73.3, maxLng: -73.1, minLat: 44.4, maxLat: 44.6 };
    expect(mapTileKeys(box, 5.99)).toEqual([]);
    expect(mapTileZoom(Number.NaN)).toBeNull();
    expect(mapTileZoom(18.4)).toBe(MAP_TILE_MAX_ZOOM);
    const small = { minLng: -73.2, maxLng: -73.199, minLat: 44.5, maxLat: 44.501 };
    expect(mapTileKeys(small, 18).every((k) => k.zoom === MAP_TILE_MAX_ZOOM)).toBe(true);
    expect(mapTileKeys({ ...box, minLng: Number.NaN }, 10)).toEqual([]);
    expect(mapTileKeys({ ...box, minLat: Number.NaN }, 10)).toEqual([]);
  });

  it('steps out a zoom when a box is far wider than its zoom', () => {
    const keys = mapTileKeys({ minLng: -80, maxLng: -60, minLat: 40, maxLat: 48 }, 14);
    expect(keys.length).toBeLessThanOrEqual(MAX_MAP_TILES);
    expect(keys[0]?.zoom).toBeLessThan(14);
    // The widest zoom's keys come back whatever their count.
    expect(mapTileKeys({ minLng: -180, maxLng: 180, minLat: -90, maxLat: 90 }, 6).length).toBe(128);
  });
});

describe('viewportLngSpans', () => {
  it('wraps, splits at the antimeridian, and takes a full turn as the world', () => {
    expect(viewportLngSpans({ minLng: -190, maxLng: -170, minLat: 0, maxLat: 1 })).toEqual([
      [170, 180],
      [-180, -170],
    ]);
    expect(viewportLngSpans({ minLng: 170, maxLng: -170, minLat: 0, maxLat: 1 })).toEqual([
      [170, 180],
      [-180, -170],
    ]);
    expect(viewportLngSpans({ minLng: -200, maxLng: 200, minLat: 0, maxLat: 1 })).toEqual([
      [-180, 180],
    ]);
    expect(viewportLngSpans({ minLng: 10, maxLng: 20, minLat: 0, maxLat: 1 })).toEqual([[10, 20]]);
  });
});

describe('the tile grid', () => {
  it('is the cell grid: a tile at zoom z is the cell at level z − 2', () => {
    fc.assert(
      fc.property(screenViewport, ({ zoom, viewport }) => {
        for (const k of mapTileKeys(viewport, zoom)) {
          const scan = mapTileScanBox(k);
          // The scan box lies in its own cell only, at its level and every coarser one.
          for (let level = 0; level <= k.zoom - 2; level++) {
            expect(cellsCovering(scan, level)).toHaveLength(1);
          }
          expect(cellsCovering(scan, k.zoom - 2)[0]).toEqual({ z: k.zoom - 2, x: k.x, y: k.y });
        }
      }),
      { numRuns: 300 },
    );
  });

  it('refuses keys it can never produce', () => {
    expect(isMapTileKey({ zoom: 5, x: 0, y: 0 })).toBe(false);
    expect(isMapTileKey({ zoom: 17, x: 0, y: 0 })).toBe(false);
    expect(isMapTileKey({ zoom: 10, x: -1, y: 0 })).toBe(false);
    expect(isMapTileKey({ zoom: 10, x: 256, y: 0 })).toBe(false);
    expect(isMapTileKey({ zoom: 10, x: 0, y: 128 })).toBe(false);
    expect(isMapTileKey({ zoom: 10, x: 1.5, y: 0 })).toBe(false);
    expect(isMapTileKey({ zoom: 10, x: 255, y: 127 })).toBe(true);
  });
});

describe('outlineLodFor', () => {
  it('draws coarse to z10 and full from z11', () => {
    expect(outlineLodFor(6)).toBe('coarse');
    expect(outlineLodFor(10)).toBe('coarse');
    expect(outlineLodFor(11)).toBe('full');
    expect(outlineLodFor(16)).toBe('full');
  });
});
