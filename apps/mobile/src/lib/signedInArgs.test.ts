import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ isLoading: true, isAuthenticated: false }));
vi.mock('convex/react', () => ({ useConvexAuth: () => auth }));

const { useSignedInArgs, useSignedInQueries } = await import('./signedInArgs');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const seen: unknown[] = [];
const ARGS = { reportId: 'r1' };
const QUERIES = { a: { query: 'x', args: {} } };

function Probe({ tick }: { tick: number }) {
  seen.push([useSignedInArgs(ARGS), useSignedInQueries(QUERIES)]);
  return createElement('probe', { tick });
}

beforeEach(() => {
  seen.length = 0;
  auth.isLoading = true;
  auth.isAuthenticated = false;
});

describe('a gated read waits for Convex to know the caller (B07-2)', () => {
  it('is skipped while the token loads, so it draws as loading, then asks', () => {
    let root: ReturnType<typeof create> | undefined;
    act(() => {
      root = create(createElement(Probe, { tick: 0 }));
    });
    act(() => root?.update(createElement(Probe, { tick: 1 })));
    const [first, second] = seen as [unknown[], unknown[]];
    expect(first[0]).toBe('skip');
    expect(first[1]).toEqual({});
    // The same empty record every render, so `useQueries` never re-subscribes.
    expect(second[1]).toBe(first[1]);

    auth.isLoading = false;
    auth.isAuthenticated = true;
    act(() => root?.update(createElement(Probe, { tick: 2 })));
    const last = seen.at(-1) as unknown[];
    expect(last[0]).toBe(ARGS);
    expect(last[1]).toBe(QUERIES);
  });
});
