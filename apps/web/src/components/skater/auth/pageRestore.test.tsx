import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useOnPageRestore } from './pageRestore';

describe('useOnPageRestore', () => {
  it('runs only when the page comes back from the browser’s cache, with the latest callback', () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender, unmount } = renderHook(({ cb }) => useOnPageRestore(cb), {
      initialProps: { cb: first },
    });
    rerender({ cb: latest });
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    expect(latest).not.toHaveBeenCalled();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(latest).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
    unmount();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(latest).toHaveBeenCalledOnce();
  });
});
