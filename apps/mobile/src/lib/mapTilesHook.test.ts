/**
 * `useHeldTiles` against a stand-in for Convex's `useQueries` that behaves as the real one does on
 * the point that matters: it keys its subscription on the request object's identity and, when that
 * identity changes, sets state during render (`convex/react`'s `useSubscription`). A request object
 * rebuilt every render therefore re-renders for ever — React's "Too many re-renders" — which is the
 * crash a code review found before this file existed. The hook must hand over the same object until
 * the keys change.
 */

import { type MapTileKey, mapTileId } from '@skating/core';
import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-sqlite', () => ({}));

const seen: object[] = [];

vi.mock('convex/react', async () => {
  const React = await import('react');
  return {
    useQueries: (requests: Record<string, unknown>) => {
      const [state, setState] = React.useState({ requests, value: {} as Record<string, unknown> });
      seen.push(requests);
      if (state.requests !== requests) setState({ requests, value: {} });
      return state.value;
    },
  };
});

const { useHeldTiles } = await import('./mapTiles');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ keys, tick }: { keys: readonly MapTileKey[]; tick: number }) {
  useHeldTiles(keys);
  return createElement('probe', { tick });
}

const A: MapTileKey[] = [
  { zoom: 10, x: 302, y: 368 },
  { zoom: 10, x: 303, y: 368 },
];
const B: MapTileKey[] = [{ zoom: 12, x: 1212, y: 1473 }];

describe('useHeldTiles', () => {
  it('hands Convex one request object until the keys change, so a render never re-subscribes', () => {
    seen.length = 0;
    let root: ReturnType<typeof create> | undefined;
    act(() => {
      root = create(createElement(Probe, { keys: A, tick: 0 }));
    });
    act(() => root?.update(createElement(Probe, { keys: A, tick: 1 })));
    act(() => root?.update(createElement(Probe, { keys: A, tick: 2 })));
    expect(new Set(seen).size).toBe(1);
    expect(Object.keys(seen[0] as object)).toEqual(A.map(mapTileId));

    act(() => root?.update(createElement(Probe, { keys: B, tick: 3 })));
    const distinct = [...new Set(seen)];
    expect(distinct).toHaveLength(2);
    expect(Object.keys(distinct[1] as object)).toEqual(B.map(mapTileId));
    act(() => root?.unmount());
  });
});
