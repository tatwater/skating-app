import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ isLoading: true, isAuthenticated: false }));
vi.mock('convex/react', () => ({ useConvexAuth: () => auth }));

import { useSignedInArgs, useSignedInQueries } from './signedInArgs';

beforeEach(() => {
  auth.isLoading = true;
  auth.isAuthenticated = false;
});

describe('a gated read waits for Convex to know the caller (B07-2)', () => {
  it('is skipped while the token loads, so it draws as loading, then asks', () => {
    const args = { reportId: 'r1' };
    const { result, rerender } = renderHook(() => useSignedInArgs(args));
    expect(result.current).toBe('skip');
    auth.isLoading = false;
    auth.isAuthenticated = true;
    rerender();
    expect(result.current).toBe(args);
  });

  it('a skip asked for stays a skip once signed in', () => {
    auth.isAuthenticated = true;
    expect(renderHook(() => useSignedInArgs('skip')).result.current).toBe('skip');
  });

  it('a useQueries record is no queries until signed in, the same empty record every render', () => {
    const queries = { a: { query: 'x', args: {} } };
    const { result, rerender } = renderHook(() => useSignedInQueries(queries));
    const first = result.current;
    expect(first).toEqual({});
    rerender();
    expect(result.current).toBe(first);
    auth.isAuthenticated = true;
    rerender();
    expect(result.current).toBe(queries);
  });
});
