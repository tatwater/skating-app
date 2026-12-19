import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  recordSheetTrack,
  resetSheetTracksForTests,
  sheetTracks,
  useSheetTracks,
} from './sheetTracks';

describe('sheetTracks (D478)', () => {
  beforeEach(() => resetSheetTracksForTests());

  it('holds an imported track’s points with their instants, by activity, and publishes each', () => {
    const { result } = renderHook(() => useSheetTracks());
    expect(result.current).toEqual({});
    act(() =>
      recordSheetTrack('act_1', [
        { lat: 43.64, lng: -72.13, t: 1_000, elevation: 300 },
        { lat: 43.641, lng: -72.13, t: 2_000 },
      ]),
    );
    const expected = [
      { lat: 43.64, lng: -72.13, timestamp: 1_000 },
      { lat: 43.641, lng: -72.13, timestamp: 2_000 },
    ];
    expect(result.current.act_1).toEqual(expected);
    expect(sheetTracks().act_1).toEqual(expected);
    act(() =>
      recordSheetTrack('act_2', [
        { lat: 1, lng: 2, t: 3 },
        { lat: 1, lng: 2.001, t: 4 },
      ]),
    );
    expect(Object.keys(sheetTracks())).toEqual(['act_1', 'act_2']);
    // Fewer than two points is no track: nothing is held, and what was held for it goes.
    const snapshot = result.current;
    act(() => recordSheetTrack('act_2', [{ lat: 1, lng: 2, t: 3 }]));
    act(() => recordSheetTrack('act_3', []));
    expect(result.current).not.toBe(snapshot);
    expect(Object.keys(sheetTracks())).toEqual(['act_1']);
    resetSheetTracksForTests();
    expect(sheetTracks()).toEqual({});
  });
});
