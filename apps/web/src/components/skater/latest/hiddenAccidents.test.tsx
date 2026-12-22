import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useHiddenAccidents } from './hiddenAccidents';

const KEY = 'gli:accident-strip-hidden';
beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

const hiddenNow = () => [...renderHook(() => useHiddenAccidents()).result.current.hidden];

describe('putting a card away on this device', () => {
  it('stays away on the next visit', () => {
    const { result } = renderHook(() => useHiddenAccidents());
    expect(result.current.hidden.size).toBe(0);
    act(() => result.current.hide('r1'));
    expect(result.current.hidden.has('r1')).toBe(true);
    expect(hiddenNow()).toEqual(['r1']);
  });

  it('keeps what another tab put away since, and no more than it needs', () => {
    const { result } = renderHook(() => useHiddenAccidents());
    window.localStorage.setItem(KEY, JSON.stringify(Array.from({ length: 30 }, (_, i) => `o${i}`)));
    act(() => result.current.hide('r1'));
    expect(hiddenNow()).toHaveLength(20);
    expect(hiddenNow().slice(0, 2)).toEqual(['r1', 'o0']);
  });

  it('reads nonsense as nothing', () => {
    window.localStorage.setItem(KEY, '{"r1":true}');
    expect(hiddenNow()).toEqual([]);
    window.localStorage.setItem(KEY, '["r1",4]');
    expect(hiddenNow()).toEqual(['r1']);
  });

  it('holds for the visit where storage is refused', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const { result } = renderHook(() => useHiddenAccidents());
    act(() => result.current.hide('r1'));
    expect(result.current.hidden.has('r1')).toBe(true);
  });
});
