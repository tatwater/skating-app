import { groupShareDayOf } from '@skating/core';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHARE_DAY_CHECK_MS, useShareDay } from './shareDay';

// 11:59:30 pm in New York on Dec 16 (EST, UTC−5).
const BEFORE_MIDNIGHT = Date.parse('2026-12-17T04:59:30Z');

describe('useShareDay', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BEFORE_MIDNIGHT);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('turns with the US Eastern day, so the share reads are asked again', () => {
    const { result, unmount } = renderHook(() => useShareDay());
    const first = result.current;
    expect(first).toBe(groupShareDayOf(BEFORE_MIDNIGHT));
    // A minute on, it's the 17th in New York: the page's day moves with it.
    act(() => {
      vi.advanceTimersByTime(SHARE_DAY_CHECK_MS);
    });
    expect(result.current).toBe(groupShareDayOf(BEFORE_MIDNIGHT + SHARE_DAY_CHECK_MS));
    expect(result.current).not.toBe(first);
    // Within a day it holds still: the same value, so no read is asked again for nothing.
    const held = result.current;
    act(() => {
      vi.advanceTimersByTime(10 * SHARE_DAY_CHECK_MS);
    });
    expect(result.current).toBe(held);
    unmount();
  });
});
