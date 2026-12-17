import { featureFlagsOff } from '@skating/core';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_FLAGS, FeatureFlagsProvider, useFeatureFlag } from './featureFlags';

const mocks = vi.hoisted(() => ({
  values: undefined as Record<string, boolean> | undefined,
  useQuery: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useQuery: (...args: unknown[]) => {
    mocks.useQuery(...args);
    return mocks.values;
  },
}));

const inApp = ({ children }: { children: ReactNode }) => (
  <FeatureFlagsProvider>{children}</FeatureFlagsProvider>
);

beforeEach(() => {
  mocks.values = undefined;
  mocks.useQuery.mockClear();
});

describe('useFeatureFlag', () => {
  it('reads the value Convex holds', () => {
    mocks.values = { ...featureFlagsOff(), 'gpx-import': true };
    expect(
      renderHook(() => useFeatureFlag('gpx-import', false), { wrapper: inApp }).result.current,
    ).toBe(true);
    expect(
      renderHook(() => useFeatureFlag('latest-text-search', true), { wrapper: inApp }).result
        .current,
    ).toBe(false);
  });

  it('gives the fallback while the read is in flight', () => {
    expect(
      renderHook(() => useFeatureFlag('gpx-import', false), { wrapper: inApp }).result.current,
    ).toBe(false);
    expect(
      renderHook(() => useFeatureFlag('gpx-import', true), { wrapper: inApp }).result.current,
    ).toBe(true);
  });

  it('gives the fallback outside the provider, with no Convex to ask (a story, a test)', () => {
    expect(renderHook(() => useFeatureFlag('latest-skater-filter', false)).result.current).toBe(
      false,
    );
    expect(mocks.useQuery).not.toHaveBeenCalled();
  });

  it('follows the value when staff turn a flag on', () => {
    const hook = renderHook(() => useFeatureFlag('latest-skater-filter', false), {
      wrapper: inApp,
    });
    expect(hook.result.current).toBe(false);
    mocks.values = { ...featureFlagsOff(), 'latest-skater-filter': true };
    hook.rerender();
    expect(hook.result.current).toBe(true);
  });

  it('registers exactly the three B03 flags, still', () => {
    expect([...FEATURE_FLAGS]).toEqual([
      'latest-text-search',
      'latest-skater-filter',
      'gpx-import',
    ]);
  });
});
