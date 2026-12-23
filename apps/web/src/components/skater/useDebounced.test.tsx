import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useDebounced } from './useDebounced';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('holds the old value until the new one has been still, and restarts on every change', () => {
  const { result, rerender } = renderHook(({ v }) => useDebounced(v, 100), {
    initialProps: { v: 'a' },
  });
  rerender({ v: 'ab' });
  act(() => vi.advanceTimersByTime(80));
  rerender({ v: 'abc' });
  act(() => vi.advanceTimersByTime(80));
  expect(result.current).toBe('a');
  act(() => vi.advanceTimersByTime(20));
  expect(result.current).toBe('abc');
});
