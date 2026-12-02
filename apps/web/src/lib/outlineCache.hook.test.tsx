/**
 * `useOutlines` in a page: the lookup it returns changes identity when an outline lands (so the
 * features memo re-runs), and the app's own cache draws with **no IndexedDB at all** — jsdom has
 * none, and here the platform's `indexedDB` getter throws outright, as a sandboxed frame's does.
 */

import type { MapRow, MapTileKey } from '@skating/core';
import { outlineKey } from '@skating/core';
import { act, renderHook, waitFor } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
const client = {
  query: async (ref: unknown, args: { id?: string; stamp?: string; tile?: MapTileKey }) => {
    const name = getFunctionName(ref as never);
    calls.push(name);
    if (name === 'mapTiles:mapOutlines') {
      return {
        lod: 'coarse',
        outlines: [{ id: 'a', stamp: 's1', polygon: { type: 'Polygon', coordinates: [] } }],
        alone: [],
      };
    }
    return { status: 'ok', stamp: args.stamp, polygon: { type: 'Polygon', coordinates: [[]] } };
  },
};

vi.mock('convex/react', () => ({ useConvex: () => client }));

const TILE: MapTileKey = { zoom: 10, x: 75, y: 95 };

function row(id: string, stamp = 's1'): MapRow {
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
  };
}

const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
beforeAll(() => {
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      throw new DOMException('denied', 'SecurityError');
    },
  });
});
afterAll(() => {
  if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor);
  else Reflect.deleteProperty(globalThis, 'indexedDB');
});

const { useOutlines, outlineCache, fetchOutline, OutlineCache, OutlineFetcher } = await import(
  './outlineCache'
);

describe('useOutlines', () => {
  it('draws from the app cache with no IndexedDB, and the lookup changes when one lands', async () => {
    const rows = [row('a'), row('fav')];
    const tileOf = (id: string) => (id === 'a' ? TILE : undefined);
    const view = renderHook(() => useOutlines(rows, 'coarse', tileOf));
    const first = view.result.current;
    expect(first('a', 's1', 'coarse')).toBeUndefined();
    await waitFor(() => expect(view.result.current('fav', 's1', 'coarse')).toBeDefined());
    expect(view.result.current('a', 's1', 'coarse')).toBeDefined();
    expect(view.result.current).not.toBe(first);
    expect(outlineCache.persistent).toBe(false);
    expect(calls.filter((c) => c === 'mapTiles:mapOutlines')).toHaveLength(1);
    expect(calls.filter((c) => c === 'mapTiles:outline')).toHaveLength(1);

    // A second map on the page asks nothing more.
    const before = calls.length;
    const second = renderHook(() => useOutlines(rows, 'coarse', tileOf));
    await act(async () => {});
    expect(second.result.current('a', 's1', 'coarse')).toBeDefined();
    expect(calls.length).toBe(before);
  });

  it('does nothing with no rows', async () => {
    const fetcher = new OutlineFetcher(new OutlineCache());
    const want = vi.spyOn(fetcher, 'want');
    renderHook(() => useOutlines(undefined, 'coarse', () => undefined, fetcher));
    renderHook(() => useOutlines([], 'coarse', () => undefined, fetcher));
    await act(async () => {});
    expect(want).not.toHaveBeenCalled();
  });

  it('reads one outline through the module function, from memory once held', async () => {
    const before = calls.length;
    const answer = await fetchOutline(client as never, 'fav', 's1', 'coarse');
    expect(answer.status).toBe('ok');
    expect(calls.length).toBe(before);
    expect(outlineCache.has(outlineKey('fav', 's1', 'coarse'))).toBe(true);
  });
});
