import { featureFlagsOff } from '@skating/core';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_FLAGS, FeatureFlagsProvider, useFeatureFlag } from './featureFlags';

const mocks = vi.hoisted(() => ({
  values: undefined as unknown,
  useQuery: vi.fn(),
  specs: new Set<unknown>(),
}));

// `useQueries` hands an error back as a value, as the real client does for a function that is
// missing (the website deployed before the backend) or that throws.
vi.mock('convex/react', () => ({
  useQueries: (spec: unknown) => {
    mocks.useQuery(spec);
    mocks.specs.add(spec);
    return { flags: mocks.values };
  },
}));

const inApp = ({ children }: { children: ReactNode }) => (
  <FeatureFlagsProvider>{children}</FeatureFlagsProvider>
);

beforeEach(() => {
  mocks.values = undefined;
  mocks.useQuery.mockClear();
  mocks.specs.clear();
});

describe('a flags read that fails', () => {
  it.each([
    [
      'missing (the website deployed before the backend)',
      new Error('Could not find public function for featureFlags:current'),
    ],
    ['throwing', new Error('[CONVEX Q(featureFlags:current)] Server Error')],
    ['answering something else', 'nonsense'],
    ['answering null', null],
  ])('%s: the page renders and every flag reads its fallback', (_label, answer) => {
    mocks.values = answer;
    const on = renderHook(() => useFeatureFlag('gpx-import', true), { wrapper: inApp });
    expect(on.result.current).toBe(true);
    const off = renderHook(() => useFeatureFlag('gpx-import', false), { wrapper: inApp });
    expect(off.result.current).toBe(false);
  });

  it('a non-boolean value for one flag reads that flag’s fallback', () => {
    mocks.values = { 'gpx-import': 'yes' };
    expect(
      renderHook(() => useFeatureFlag('gpx-import', false), { wrapper: inApp }).result.current,
    ).toBe(false);
  });

  it('asks with one stable spec, so a render never re-subscribes', () => {
    const hook = renderHook(() => useFeatureFlag('gpx-import', false), { wrapper: inApp });
    hook.rerender();
    expect(mocks.specs.size).toBe(1);
  });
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

  it('registers exactly the three B03 flags and the two watch posting switches (B09)', () => {
    expect([...FEATURE_FLAGS]).toEqual([
      'latest-text-search',
      'latest-skater-filter',
      'gpx-import',
      'garmin-posts',
      'garmin-posts-invited',
    ]);
  });
});
