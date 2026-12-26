import { render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  COVERED_FOOT,
  FIT_PADDING,
  fitPaddingFor,
  useCoverMapFoot,
  useCoversMapFoot,
  useMapCover,
} from './mapCover';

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
    expect(fitPaddingFor(400).bottom).toBeGreaterThan(400 + COVERED_FOOT);
  });
});
