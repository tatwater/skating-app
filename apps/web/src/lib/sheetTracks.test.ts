import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SheetTrackDb, SheetTrackRow } from './sheetTrackDb';
import { createSheetTrackDb } from './sheetTrackDb';
import {
  recordSheetTrack,
  releaseAllSheetTracks,
  resetSheetTracksForTests,
  restoreSheetTracks,
  setSheetTrackDbForTests,
  sheetTracks,
  useSheetTracks,
  whenSheetTracksSettled,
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

/**
 * A release (a sign-out, a discard) is never undone by a restore that was asked for before it: the
 * read may still be out, and what it brings back is the released sheet's points.
 */
describe('a release beats a restore still in flight (D478)', () => {
  const claim = { owner: 'u1', draftId: 'd1', activityIds: ['act_1'] };
  const row: SheetTrackRow = {
    owner: 'u1',
    draftId: 'd1',
    activityId: 'act_1',
    points: [
      { lat: 43.64, lng: -72.13, timestamp: 1_000 },
      { lat: 43.641, lng: -72.13, timestamp: 2_000 },
    ],
    storedAt: 1,
  };
  /** A store whose reads wait until the test lets them answer. */
  function deferredDb(): { db: SheetTrackDb; answer: () => void; reads: () => number } {
    const waiting: (() => void)[] = [];
    let reads = 0;
    const db: SheetTrackDb = {
      keys: async () => ({ all: [], inScope: [] }),
      read: () => {
        reads += 1;
        return new Promise((resolve) => waiting.push(() => resolve([row])));
      },
      put: async () => {},
      remove: async () => {},
    };
    const answer = () => {
      for (const go of waiting.splice(0)) go();
    };
    return { db, answer, reads: () => reads };
  }
  afterEach(() => setSheetTrackDbForTests(createSheetTrackDb()));

  it('brings back nothing when the tab released its tracks while the read was out', async () => {
    const fake = deferredDb();
    setSheetTrackDbForTests(fake.db);
    const restoring = restoreSheetTracks(claim);
    await vi.waitFor(() => expect(fake.reads()).toBe(1));
    // The store held nothing yet: the release must count all the same.
    releaseAllSheetTracks();
    fake.answer();
    await restoring;
    expect(sheetTracks()).toEqual({});
  });

  it('never reads for a restore released before its turn came', async () => {
    const fake = deferredDb();
    setSheetTrackDbForTests(fake.db);
    const first = restoreSheetTracks(claim);
    const second = restoreSheetTracks(claim);
    await vi.waitFor(() => expect(fake.reads()).toBe(1));
    releaseAllSheetTracks();
    fake.answer();
    await Promise.all([first, second]);
    await whenSheetTracksSettled();
    expect(fake.reads()).toBe(1);
    expect(sheetTracks()).toEqual({});
  });

  it('brings the tracks back when nothing released them', async () => {
    const fake = deferredDb();
    setSheetTrackDbForTests(fake.db);
    const restoring = restoreSheetTracks(claim);
    await vi.waitFor(() => expect(fake.reads()).toBe(1));
    fake.answer();
    await restoring;
    expect(sheetTracks().act_1).toEqual(row.points);
    // A restore asked for after a release reads and restores as ever.
    releaseAllSheetTracks();
    const again = restoreSheetTracks(claim);
    await vi.waitFor(() => expect(fake.reads()).toBe(2));
    fake.answer();
    await again;
    expect(sheetTracks().act_1).toEqual(row.points);
  });
});
