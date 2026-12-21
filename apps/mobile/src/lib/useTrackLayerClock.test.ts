/**
 * The phone's tracks clock moves on by itself: on the hour while the map is open, and as the app
 * comes back to the front — never only when something else happens to render the map.
 */

import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const listeners: Array<(state: string) => void> = [];
const removed = vi.fn();
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_: string, listener: (state: string) => void) => {
      listeners.push(listener);
      return { remove: removed };
    },
  },
}));

const { useTrackLayerClock } = await import('./useTrackLayerClock');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 21, 18, 59, 30);
const seen: number[] = [];

function Probe() {
  seen.push(useTrackLayerClock());
  return null;
}

describe('useTrackLayerClock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    seen.length = 0;
    listeners.length = 0;
    removed.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('moves on at the hour with no render from outside, and again as the app comes back', () => {
    let root: ReturnType<typeof create> | undefined;
    act(() => {
      root = create(createElement(Probe));
    });
    expect(seen.at(-1)).toBe(Date.UTC(2026, 11, 21, 18));
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(seen.at(-1)).toBe(Date.UTC(2026, 11, 21, 19));
    act(() => {
      vi.advanceTimersByTime(HOUR);
    });
    expect(seen.at(-1)).toBe(Date.UTC(2026, 11, 21, 20));

    // Asleep in the background, where timers don't run: the clock catches up on the way back.
    vi.setSystemTime(Date.UTC(2026, 11, 23, 7, 10));
    act(() => {
      for (const listener of listeners) listener('background');
    });
    expect(seen.at(-1)).toBe(Date.UTC(2026, 11, 21, 20));
    act(() => {
      for (const listener of listeners) listener('active');
    });
    expect(seen.at(-1)).toBe(Date.UTC(2026, 11, 23, 7));

    act(() => root?.unmount());
    expect(removed).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
