/**
 * The map's data layer reads tiles, favorites as map rows and outlines — never `listInViewport` nor
 * `listForUser` — and hands the drawing code rows plus an outline lookup (B01-3x). Convex is faked by
 * function name; the outline cache is the app's own, which under jsdom has no IndexedDB, so these also
 * run the map with no store at all.
 */

import { type BBox, type MapRow, mapTileId, mapTileKeys } from '@skating/core';
import { renderHook, waitFor } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const named = new Set<string>();
const results = new Map<string, unknown>();
const tileAnswers = new Map<string, { rows: MapRow[]; truncated: boolean }>();
const subscribedTiles = new Set<string>();

const square = {
  type: 'Polygon',
  coordinates: [
    [
      [-73.3, 44.4],
      [-73.1, 44.4],
      [-73.1, 44.6],
      [-73.3, 44.4],
    ],
  ],
};

vi.mock('convex/react', () => ({
  useMutation: () => async () => null,
  useQuery: (ref: unknown, args: unknown) => {
    const name = getFunctionName(ref as never);
    named.add(name);
    return args === 'skip' ? undefined : results.get(name);
  },
  useQueries: (record: Record<string, { query: unknown }>) => {
    subscribedTiles.clear();
    for (const [key, req] of Object.entries(record)) {
      named.add(getFunctionName(req.query as never));
      subscribedTiles.add(key);
    }
    return Object.fromEntries(Object.keys(record).map((k) => [k, tileAnswers.get(k)]));
  },
  useConvex: () => ({
    query: async (ref: unknown, args: { stamp?: string; tile?: unknown }) => {
      const name = getFunctionName(ref as never);
      named.add(name);
      if (name === 'mapTiles:mapOutlines') {
        const id = mapTileId(args.tile as never);
        return {
          lod: 'coarse',
          outlines: (tileAnswers.get(id)?.rows ?? []).map((r) => ({
            id: r.id,
            stamp: r.stamp,
            polygon: square,
          })),
          alone: [],
        };
      }
      return { status: 'ok', stamp: args.stamp, polygon: square };
    },
  }),
}));

const { useSkaterMapData, rowAsLabelable } = await import('./useSkaterMapData');
const { exploreMapSpec, defineMapSpec } = await import('./mapSpec');

function row(id: string, over: Partial<MapRow> = {}): MapRow {
  return {
    id,
    name: id,
    type: 'lakePond',
    standing: 'active',
    anchor: { lat: 44.5, lng: -73.2 },
    centroid: { lat: 44.5, lng: -73.21 },
    bbox: { minLat: 44.4, minLng: -73.3, maxLat: 44.6, maxLng: -73.1 },
    stamp: 's1',
    coarseVertices: 10,
    fullVertices: 40,
    ...over,
  };
}

const VIEW: BBox = { minLng: -73.4, minLat: 44.3, maxLng: -72.9, maxLat: 44.7 };
const NOW = Date.UTC(2026, 0, 15, 17);

beforeEach(() => {
  named.clear();
  results.clear();
  tileAnswers.clear();
  subscribedTiles.clear();
});

describe('useSkaterMapData', () => {
  it('draws the tiles and the favorites from rows and outlines, never the old viewport read', async () => {
    const [first, second] = mapTileKeys(VIEW, 10).map(mapTileId) as [string, string];
    tileAnswers.set(first, {
      rows: [row('champlain'), row('dormant', { standing: 'dormant' })],
      truncated: false,
    });
    tileAnswers.set(second, { rows: [], truncated: false });
    results.set('waterBodyFavorites:mapRowsForUser', [row('fav', { stamp: 's9' })]);
    results.set('contentFlags:myAccessFlags', []);

    const view = renderHook(() =>
      useSkaterMapData({ query: { viewport: VIEW, zoom: 10 }, spec: exploreMapSpec(), now: NOW }),
    );
    expect(view.result.current.rows?.map((r) => r.id).sort()).toEqual([
      'champlain',
      'dormant',
      'fav',
    ]);
    expect(view.result.current.lod).toBe('coarse');
    await waitFor(() => expect(view.result.current.water.features).toHaveLength(3));
    const props = view.result.current.water.features.map((f) => f.properties);
    expect(props.find((p) => p?._id === 'dormant')?.inactive).toBe(true);
    expect(view.result.current.outlineOf('fav', 's9', 'coarse')).toEqual(square);
    // The favorite star reads the favorites' map rows.
    expect(view.result.current.labels.find((l) => l.id === 'fav')?.favorite).toBe(true);
    expect(view.result.current.labels.find((l) => l.id === 'champlain')?.favorite).toBe(false);

    expect(named.has('waterBodies:listInViewport')).toBe(false);
    expect(named.has('waterBodyFavorites:listForUser')).toBe(false);
    expect(named.has('mapTiles:mapTile')).toBe(true);
    expect(named.has('waterBodyFavorites:mapRowsForUser')).toBe(true);
  });

  it('holds no tile while the pane is hidden', () => {
    const hidden = defineMapSpec({ id: 'none', visible: false });
    const view = renderHook(() =>
      useSkaterMapData({ query: { viewport: VIEW, zoom: 10 }, spec: hidden, now: NOW }),
    );
    expect(subscribedTiles.size).toBe(0);
    expect(view.result.current.rows).toBeUndefined();
    expect(view.result.current.water.features).toHaveLength(0);
  });

  it('holds no tile once the region is off screen', () => {
    const away: BBox = { minLng: 10, minLat: 10, maxLng: 11, maxLat: 11 };
    const view = renderHook(() =>
      useSkaterMapData({ query: { viewport: away, zoom: 10 }, spec: exploreMapSpec(), now: NOW }),
    );
    expect(view.result.current.offscreen).toBe(true);
    expect(subscribedTiles.size).toBe(0);
  });
});

describe('rowAsLabelable', () => {
  it('reads the anchor as the label point, and an inactive row as not active', () => {
    const active = rowAsLabelable(row('a', { surfaceAreaSqM: 5 }));
    expect(active).toEqual({
      _id: 'a',
      name: 'a',
      centroid: { lat: 44.5, lng: -73.21 },
      interiorPoint: { lat: 44.5, lng: -73.2 },
      surfaceAreaSqM: 5,
    });
    expect(rowAsLabelable(row('d', { standing: 'dormant' })).removedAt).toBe(0);
    expect(rowAsLabelable(row('r', { standing: 'removed' })).removedAt).toBe(0);
  });
});
