import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMinuteNow } from './useMinuteNow';

const MINUTE = 60_000;
const START = Date.UTC(2027, 0, 16, 21, 12, 40);

beforeEach(() => vi.useFakeTimers({ now: START }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const page = (state: DocumentVisibilityState) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
};
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

it('moves on as the minute turns, and once each minute after', () => {
  const { result } = renderHook(useMinuteNow);
  expect(result.current).toBe(START);
  pass(19_999);
  expect(result.current).toBe(START);
  pass(1);
  expect(result.current).toBe(START + 20_000);
  pass(MINUTE - 1);
  expect(result.current).toBe(START + 20_000);
  pass(1);
  expect(result.current).toBe(START + 20_000 + MINUTE);
});

it('stops while nobody is looking, and is right the moment they are back', () => {
  const { result, unmount } = renderHook(useMinuteNow);
  page('hidden');
  expect(vi.getTimerCount()).toBe(0);
  pass(10 * MINUTE);
  expect(result.current).toBe(START);
  page('visible');
  expect(result.current).toBe(START + 10 * MINUTE);
  pass(20_000);
  expect(result.current).toBe(START + 10 * MINUTE + 20_000);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
