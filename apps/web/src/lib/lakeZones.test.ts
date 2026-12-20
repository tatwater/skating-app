import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { lakeZones, recordLakeZone, resetLakeZonesForTests, useLakeZones } from './lakeZones';

describe('lakeZones (D478)', () => {
  beforeEach(() => resetLakeZonesForTests());

  it('holds each lake’s zone and publishes a change, never a repeat', () => {
    const { result } = renderHook(() => useLakeZones());
    expect(result.current).toEqual({});
    act(() => recordLakeZone('c', 'America/New_York'));
    expect(result.current).toEqual({ c: 'America/New_York' });
    const snapshot = result.current;
    act(() => recordLakeZone('c', 'America/New_York'));
    expect(result.current).toBe(snapshot);
    act(() => recordLakeZone('m', 'America/Chicago'));
    expect(lakeZones()).toEqual({ c: 'America/New_York', m: 'America/Chicago' });
  });
});
