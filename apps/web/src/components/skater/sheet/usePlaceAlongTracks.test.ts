import {
  type DraftPhoto,
  openPostSheet,
  type PostSheet,
  placePhotoByHand,
  sheetReducer,
  unplacePhotoByHand,
  updateReport,
} from '@skating/core';
import { act, renderHook } from '@testing-library/react';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordBodyOutline, resetBodyOutlinesForTests } from '@/lib/bodyOutlines';
import {
  bindSheetOwner,
  getSheet,
  resetSheetStoreForTests,
  setSheet,
  updateSheet,
  useSheet,
} from '@/lib/sheetStore';
import { recordSheetTrack, resetSheetTracksForTests } from '@/lib/sheetTracks';
import { usePlaceAlongTracks } from './usePlaceAlongTracks';

const NOW = Date.UTC(2026, 0, 10, 20);
const T = NOW - 3600_000;
let seq = 0;
const mint = () => `id-${++seq}`;
const crystal: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-72.15, 43.63],
      [-72.12, 43.63],
      [-72.12, 43.65],
      [-72.15, 43.65],
      [-72.15, 43.63],
    ],
  ],
};
const track = [
  { lat: 43.645, lng: -72.13, t: T },
  { lat: 43.6454, lng: -72.13, t: T + 60_000 },
];
const photo = (id: string): DraftPhoto => ({
  id,
  fullUri: `${id}:full`,
  thumbUri: `${id}:thumb`,
  placeOnMap: false,
  takenAtMs: T + 30_000,
  takenAtExact: true,
});

/** Crystal, two photos on it with instants and no location, its track linked as `act`. */
function sheet(): PostSheet {
  const post = openPostSheet('body', { waterBodyId: 'c', bodyName: 'Crystal' }, NOW, mint);
  return updateReport(post, post.reports[0]?.id as string, (r) => ({
    ...r,
    activityId: 'act',
    photos: [photo('a'), photo('b')],
    sheet: sheetReducer(r.sheet, {
      type: 'select',
      field: 'endTime',
      key: 'gps',
      value: { ms: T + 60_000, precision: 'gps' },
    }),
  }));
}

/** The sheet as it stands, rendered so the hook re-runs on every change, as the sheet does. */
function mount() {
  return renderHook(() => {
    const post = useSheet();
    usePlaceAlongTracks(post?.reports ?? []);
  });
}

const at = (id: string) => getSheet()?.reports[0]?.photos.find((p) => p.id === id);

beforeEach(() => {
  bindSheetOwner('user_a');
  resetBodyOutlinesForTests();
  resetSheetTracksForTests();
});

afterEach(() => {
  resetSheetStoreForTests();
  window.localStorage.clear();
});

describe('usePlaceAlongTracks — a track imported after the photos (D478)', () => {
  it('places the photos once the track and the outline are both here', () => {
    setSheet(sheet());
    mount();
    expect(at('a')?.placeOnMap).toBe(false);
    act(() => recordBodyOutline('c', crystal));
    expect(at('a')?.placeOnMap).toBe(false);
    act(() => recordSheetTrack('act', track));
    expect(at('a')).toMatchObject({ placeOnMap: true, placement: 'track' });
    expect(at('b')).toMatchObject({ placeOnMap: true, placement: 'track' });
  });

  it('never moves a photo the author placed or took off the map, before or after the track', () => {
    setSheet(sheet());
    mount();
    act(() => recordBodyOutline('c', crystal));
    act(() => updateSheet((p) => placePhotoByHand(p, 'a', { lat: 43.64, lng: -72.14 })));
    act(() => recordSheetTrack('act', track));
    expect(at('a')).toMatchObject({ coord: { lat: 43.64, lng: -72.14 }, placement: 'hand' });
    // The track placed `b`; the author takes it off the map, and a track imported again leaves it.
    expect(at('b')?.placement).toBe('track');
    act(() => updateSheet((p) => unplacePhotoByHand(p, 'b')));
    act(() => recordSheetTrack('act', [...track]));
    expect(at('b')).toMatchObject({ placeOnMap: false, placement: 'off' });
  });

  it('places a hand pin held while the lake’s outline loaded, once it loads, on its water only', () => {
    const held = (id: string, coord: { lat: number; lng: number }): DraftPhoto => ({
      ...photo(id),
      coord,
      placement: 'hand',
    });
    const post = sheet();
    setSheet(
      updateReport(post, post.reports[0]?.id as string, (r) => ({
        ...r,
        activityId: undefined,
        photos: [
          held('pin', { lat: 43.64, lng: -72.14 }),
          held('shore', { lat: 43.7, lng: -72.3 }),
        ],
      })),
    );
    mount();
    expect(at('pin')?.placeOnMap).toBe(false);
    act(() => recordBodyOutline('c', crystal));
    expect(at('pin')).toMatchObject({ placeOnMap: true, placement: 'hand' });
    expect(at('shore')).toMatchObject({ placeOnMap: false, placement: 'hand' });
  });
});
