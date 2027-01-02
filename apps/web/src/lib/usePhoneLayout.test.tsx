import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PHONE_QUERY, useIsPhone } from './usePhoneLayout';

const { matchMedia } = window;
afterEach(() => {
  window.matchMedia = matchMedia;
  Reflect.deleteProperty(document, 'fullscreenElement');
});

it('keeps the layout while a video fills the screen, and takes the new one once it doesn’t', () => {
  let narrow = true;
  const turned = new Set<() => void>();
  window.matchMedia = ((query: string) => ({
    matches: query === PHONE_QUERY && narrow,
    addEventListener: (_: string, heard: () => void) => turned.add(heard),
    removeEventListener: (_: string, heard: () => void) => turned.delete(heard),
  })) as never;
  const fills = (el: Element | null) =>
    Object.defineProperty(document, 'fullscreenElement', { value: el, configurable: true });
  const { result, unmount } = renderHook(useIsPhone);
  expect(result.current).toBe(true);
  act(() => {
    fills(document.body);
    narrow = false;
    for (const heard of turned) heard();
  });
  expect(result.current).toBe(true);
  act(() => {
    fills(null);
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  expect(result.current).toBe(false);
  unmount();
  expect(turned.size).toBe(0);
});
