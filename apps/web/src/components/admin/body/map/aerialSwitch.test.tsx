import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AERIAL_KEY, readAerial, useAerialSwitch, writeAerial } from './aerialSwitch';

beforeEach(() => window.localStorage.removeItem(AERIAL_KEY));
afterEach(() => vi.restoreAllMocks());

describe('the summer aerial’s switch, per viewer', () => {
  it('is off until this browser turned it on, and remembers each change', () => {
    expect(readAerial()).toBe(false);
    const { result, unmount } = renderHook(() => useAerialSwitch());
    expect(result.current[0]).toBe(false);
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    expect(window.localStorage.getItem(AERIAL_KEY)).toBe('on');
    unmount();
    // The next map, the next visit: on.
    expect(renderHook(() => useAerialSwitch()).result.current[0]).toBe(true);
    writeAerial(false);
    expect(window.localStorage.getItem(AERIAL_KEY)).toBeNull();
  });

  it('reads anything but its own word as off', () => {
    window.localStorage.setItem(AERIAL_KEY, 'true');
    expect(readAerial()).toBe(false);
  });

  it('a blocked store reads as off, and still switches the map', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const { result } = renderHook(() => useAerialSwitch());
    expect(result.current[0]).toBe(false);
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
  });
});
