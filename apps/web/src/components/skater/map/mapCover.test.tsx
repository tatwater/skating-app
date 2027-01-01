import { render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  FIT_PADDING,
  coveredFoot,
  fitPaddingFor,
  useCoverMapFoot,
  useCoversMapFoot,
  useMapCover,
} from './mapCover';
import { MARK_FACE } from './showOnMap';

const bottom = () => useMapCover.getState().bottom;
afterEach(() => vi.restoreAllMocks());

describe('what covers the map’s foot', () => {
  it('is the tallest thing over it, for as long as it’s there', () => {
    const list = renderHook(({ px }) => useCoverMapFoot(px), { initialProps: { px: 300 } });
    // A lake's sheet arrives before the list's has left.
    const lake = renderHook(() => useCoverMapFoot(420));
    expect(bottom()).toBe(420);
    lake.unmount();
    expect(bottom()).toBe(300);
    list.rerender({ px: 340 });
    expect(bottom()).toBe(340);
    list.unmount();
    expect(bottom()).toBe(0);
    expect(useMapCover.getState().covers.size).toBe(0);
  });

  it('can be measured off the element that does it', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(44);
    function Handle() {
      return <div ref={useCoversMapFoot()} />;
    }
    const { unmount } = render(<Handle />);
    expect(bottom()).toBe(44);
    unmount();
    expect(bottom()).toBe(0);
  });
});

describe('fitPaddingFor', () => {
  it('leaves an uncovered map its own margins', () => {
    expect(fitPaddingFor(0)).toBe(FIT_PADDING);
  });

  it('frames above the sheet, and above the key and credits on its edge', () => {
    expect(fitPaddingFor(400).bottom).toBeGreaterThan(400 + coveredFoot());
  });

  it('keeps the whole mark of a hazard on the shore clear of the key and the dock, at any text size', () => {
    onTestFinished(() => void document.documentElement.style.removeProperty('font-size'));
    for (const rem of [16, 20, 32]) {
      document.documentElement.style.fontSize = `${rem}px`;
      const { bottom, right } = fitPaddingFor(400);
      expect(bottom - 400 - MARK_FACE).toBeGreaterThan(1.875 * rem);
      // The dock: its 10 px of margin, and a button of 2.75rem with its edge.
      expect(right - MARK_FACE).toBeGreaterThan(3.75 * rem);
    }
  });
});
