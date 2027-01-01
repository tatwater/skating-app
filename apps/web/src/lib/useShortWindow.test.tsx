import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useShortWindow } from './useShortWindow';

/** What a phone says of the part of the page that can be seen, changed as its keyboard comes and goes. */
function seen(height: number, offsetTop = 0, scale = 1) {
  vi.stubGlobal('innerHeight', height * scale);
  const view = Object.assign(new EventTarget(), { height, offsetTop, scale });
  vi.stubGlobal('visualViewport', view);
  return (next: Partial<{ height: number; offsetTop: number; scale: number }>, type = 'resize') =>
    act(() => {
      Object.assign(view, next);
      view.dispatchEvent(new Event(type));
    });
}

afterEach(() => vi.unstubAllGlobals());

describe('useShortWindow', () => {
  it('follows a keyboard up and down, and the page slid to clear it', () => {
    const change = seen(844);
    const { result } = renderHook(() => useShortWindow());
    expect(result.current).toBeNull();
    change({ height: 480 });
    expect(result.current).toBe(0);
    change({ offsetTop: 120.4 }, 'scroll');
    expect(result.current).toBe(120);
    change({ height: 844, offsetTop: 0 });
    expect(result.current).toBeNull();
  });

  it('knows a keyboard over a tall phone or a tablet, and not its own bars', () => {
    const change = seen(1180);
    const { result } = renderHook(() => useShortWindow());
    change({ height: 1100 });
    expect(result.current).toBeNull();
    change({ height: 760 });
    expect(result.current).toBe(0);
  });

  it('isn’t fooled by zooming in', () => {
    seen(422, 30, 2);
    expect(renderHook(() => useShortWindow()).result.current).toBeNull();
  });

  it('goes by the window where that’s all there is, and lets go', () => {
    vi.stubGlobal('visualViewport', undefined);
    vi.stubGlobal('innerHeight', 400);
    const { result, unmount } = renderHook(() => useShortWindow());
    expect(result.current).toBe(0);
    vi.stubGlobal('innerHeight', 900);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toBeNull();
    unmount();
  });
});
