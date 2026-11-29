import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { LedgerRepricePreviewArgs } from '../ledgerTypes';
import { PREVIEW_DEBOUNCE_MS, usePreviewAsk } from './usePreviewAsk';

const draft = (priceMicros: number): LedgerRepricePreviewArgs => ({
  meter: 'fly',
  effectiveDay: Date.UTC(2026, 9, 1),
  priceMicros,
});

describe('the reprice preview’s ask', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('asks only once the draft has rested, and only the latest draft', () => {
    const { result, rerender } = renderHook(({ args }) => usePreviewAsk(args), {
      initialProps: { args: draft(3) as LedgerRepricePreviewArgs | null },
    });
    expect(result.current).toBeNull();
    act(() => vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS - 1));
    expect(result.current).toBeNull();
    // A key pressed before the pause ends starts the wait again.
    rerender({ args: draft(35) });
    act(() => vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS - 1));
    expect(result.current).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toEqual(draft(35));
  });

  test('a draft the form refuses lets go at once and is never asked', () => {
    const { result, rerender } = renderHook(({ args }) => usePreviewAsk(args), {
      initialProps: { args: draft(35) as LedgerRepricePreviewArgs | null },
    });
    act(() => vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS));
    expect(result.current).toEqual(draft(35));
    rerender({ args: null });
    expect(result.current).toBeNull();
    act(() => vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS * 3));
    expect(result.current).toBeNull();
  });

  test('an older ask never answers for a newer draft', () => {
    const { result, rerender } = renderHook(({ args }) => usePreviewAsk(args), {
      initialProps: { args: draft(35) as LedgerRepricePreviewArgs | null },
    });
    act(() => vi.advanceTimersByTime(PREVIEW_DEBOUNCE_MS));
    rerender({ args: draft(40) });
    expect(result.current).toBeNull();
  });
});
