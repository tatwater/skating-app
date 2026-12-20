import { type PostSheet, postSheetForEdit, updateReport } from '@skating/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { whenSheetPhotosSettled } from './sheetPhotos';
import {
  bindSheetOwner,
  clearStoredSheet,
  forgetSheet,
  resetSheetStoreForTests,
  restoreStoredSheet,
  setSheet,
  updateSheet,
} from './sheetStore';
import {
  DAY_MS,
  fakeTrackStore,
  installFakeStore,
  mint,
  openSheet,
  reloadPage,
  stubObjectUrls,
} from './sheetStore.fixtures';
import { recordSheetTrack, sheetTracks, whenSheetTracksSettled } from './sheetTracks';

vi.mock('../components/photoPipeline', () => import('./sheetPhotoPipeline.fake'));

const POINTS = [
  { lat: 43.64, lng: -72.13, t: 1_000 },
  { lat: 43.641, lng: -72.13, t: 2_000 },
  { lat: 43.642, lng: -72.13, t: 3_000 },
];
const HELD = POINTS.map((p) => ({ lat: p.lat, lng: p.lng, timestamp: p.t }));

const settled = async () => {
  await whenSheetPhotosSettled();
  await whenSheetTracksSettled();
};

beforeEach(async () => {
  await settled();
  stubObjectUrls();
  installFakeStore();
  bindSheetOwner('user_a');
});

afterEach(() => {
  vi.restoreAllMocks();
  resetSheetStoreForTests();
  window.localStorage.clear();
});

/** A sheet whose Report links `act_1`, imported in this tab, and stored. */
async function sheetWithTrack(): Promise<{ post: PostSheet; reportId: string }> {
  const post = openSheet();
  setSheet({ ...post, dirty: true });
  const reportId = post.reports[0]?.id as string;
  recordSheetTrack('act_1', POINTS);
  updateSheet((p) => updateReport(p, reportId, (r) => ({ ...r, activityId: 'act_1' })));
  await settled();
  return { post, reportId };
}

describe('the timed tracks survive a reload (D478)', () => {
  it('stores an imported track under its activity, draft and owner — never on the server', async () => {
    const { post } = await sheetWithTrack();
    expect(fakeTrackStore().rows.get('act_1')).toMatchObject({
      activityId: 'act_1',
      owner: 'user_a',
      draftId: post.draftId,
      points: HELD,
    });
  });

  it('brings the track back with the restored sheet', async () => {
    await sheetWithTrack();
    reloadPage('user_a');
    expect(sheetTracks()).toEqual({});
    const restored = await restoreStoredSheet(Date.now());
    await settled();
    expect(restored?.sheet.reports[0]?.activityId).toBe('act_1');
    expect(sheetTracks().act_1).toEqual(HELD);
    // Another account's draft never brings it back.
    reloadPage('user_b');
    await restoreStoredSheet(Date.now());
    await settled();
    expect(sheetTracks()).toEqual({});
  });

  it('a track the import replaces is stored again; one with too few points goes', async () => {
    await sheetWithTrack();
    recordSheetTrack('act_1', POINTS.slice(0, 2));
    await settled();
    expect(fakeTrackStore().rows.get('act_1')?.points).toEqual(HELD.slice(0, 2));
    recordSheetTrack('act_1', POINTS.slice(0, 1));
    await settled();
    expect(fakeTrackStore().rows.has('act_1')).toBe(false);
  });

  it('goes when the Report’s track is removed, the draft is cleared, or the author leaves', async () => {
    const { reportId } = await sheetWithTrack();
    updateSheet((p) =>
      updateReport(p, reportId, (r) => {
        const { activityId: _gone, ...rest } = r;
        return rest;
      }),
    );
    await settled();
    expect(fakeTrackStore().rows.size).toBe(0);

    await sheetWithTrack();
    clearStoredSheet();
    await settled();
    expect(fakeTrackStore().rows.size).toBe(0);

    await sheetWithTrack();
    forgetSheet();
    await settled();
    expect(fakeTrackStore().rows.size).toBe(0);
    expect(sheetTracks()).toEqual({});
  });

  it('an expired draft’s track is swept on the next page load', async () => {
    await sheetWithTrack();
    expect(fakeTrackStore().rows.size).toBe(1);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * DAY_MS);
    reloadPage('user_a');
    await settled();
    expect(fakeTrackStore().rows.size).toBe(0);
  });

  it('an edit stores no track', async () => {
    setSheet(
      postSheetForEdit(
        { reportId: 'rep', waterBodyId: 'wb1', skateEndTime: 1, photoIds: [] },
        null,
        Date.now(),
        mint,
      ),
    );
    recordSheetTrack('act_1', POINTS);
    updateSheet((p) => updateReport(p, 'rep', (r) => ({ ...r, activityId: 'act_1' })));
    await settled();
    expect(fakeTrackStore().rows.size).toBe(0);
  });
});

describe('a store that fails costs the reload, never the sheet', () => {
  it('a full disk keeps the track in the tab', async () => {
    fakeTrackStore().faults.put = 'quota';
    await sheetWithTrack();
    expect(fakeTrackStore().rows.size).toBe(0);
    expect(sheetTracks().act_1).toEqual(HELD);
  });

  it('a store that never opens restores the words without the track', async () => {
    await sheetWithTrack();
    reloadPage('user_a');
    fakeTrackStore().faults.open = 'error';
    const restored = await restoreStoredSheet(Date.now());
    await settled();
    expect(restored?.sheet.reports[0]?.activityId).toBe('act_1');
    expect(sheetTracks()).toEqual({});
  });

  it('a torn row is not brought back', async () => {
    const { post } = await sheetWithTrack();
    fakeTrackStore().rows.set('act_1', {
      activityId: 'act_1',
      owner: 'user_a',
      draftId: post.draftId,
      points: [] as never,
      storedAt: 1,
    });
    reloadPage('user_a');
    await restoreStoredSheet(Date.now());
    await settled();
    expect(sheetTracks()).toEqual({});
  });
});
