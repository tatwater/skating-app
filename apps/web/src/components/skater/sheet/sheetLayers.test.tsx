import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { closeTopSheetLayer, useSheetLayer } from './sheetLayers';

describe('sheetLayers', () => {
  it('closes the last one opened, and says when there is none', () => {
    expect(closeTopSheetLayer()).toBe(false);
    const under = vi.fn();
    const over = vi.fn();
    const first = renderHook(() => useSheetLayer(under));
    const second = renderHook(() => useSheetLayer(over));
    expect(closeTopSheetLayer()).toBe(true);
    expect(over).toHaveBeenCalledTimes(1);
    expect(under).not.toHaveBeenCalled();
    second.unmount();
    expect(closeTopSheetLayer()).toBe(true);
    expect(under).toHaveBeenCalledTimes(1);
    first.unmount();
    expect(closeTopSheetLayer()).toBe(false);
  });

  it('closes by the latest handler, without changing places', () => {
    const calls: string[] = [];
    const under = renderHook(({ n }) => useSheetLayer(() => calls.push(`under ${n}`)), {
      initialProps: { n: 1 },
    });
    const over = renderHook(() => useSheetLayer(() => calls.push('over')));
    under.rerender({ n: 2 });
    closeTopSheetLayer();
    over.unmount();
    closeTopSheetLayer();
    under.unmount();
    expect(calls).toEqual(['over', 'under 2']);
  });
});
