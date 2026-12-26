import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { usePhotoViewer } from './usePhotoViewer';

const list = (ids: string) => [...ids].map((id) => ({ id }));

function open(ids: string, at: number) {
  const view = renderHook((photos: { id: string }[]) => usePhotoViewer(photos), {
    initialProps: list(ids),
  });
  act(() => view.result.current.open(at, document.body));
  return {
    index: () => view.result.current.viewer.index,
    left: (now: string) => view.rerender(list(now)),
    view,
  };
}

describe('the photo open in a viewer', () => {
  it('stays the same photo when one ahead of it is taken down', () => {
    const { index, left } = open('abcd', 2);
    left('bcd');
    expect(index()).toBe(1);
    left('cd');
    expect(index()).toBe(0);
  });

  it('hands over to the next one along when it’s the one taken down, then to the last', () => {
    const { index, left } = open('abcd', 1);
    left('acd');
    expect(index()).toBe(1);
    // It's c now, wherever c goes.
    left('cd');
    expect(index()).toBe(0);
    left('d');
    expect(index()).toBe(0);
  });

  it('closes when none are left, and stays closed', () => {
    const { index, left } = open('a', 0);
    left('');
    expect(index()).toBeNull();
    left('b');
    expect(index()).toBeNull();
  });

  it('moves and closes as it’s told', () => {
    const { index, view } = open('abc', 0);
    act(() => view.result.current.viewer.onIndexChange(2));
    expect(index()).toBe(2);
    act(() => view.result.current.viewer.onClose());
    expect(index()).toBeNull();
    act(() => view.result.current.open(9, document.body));
    expect(index()).toBeNull();
  });
});
