import { openPostSheet, reportCandidate } from '@skating/core';
import type { Polygon } from 'geojson';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The phone's door from a chosen photo to a placed draft photo (D478): the time it read, a
 * recording's track or an imported GPX's, and the lake's zone — never the phone's — decide where it
 * sits. The native pieces (the file read, the SQLite stores, the id) are stubbed; the rule is core's.
 */
const processed = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const stores = vi.hoisted(() => ({
  recordings: {} as Record<string, { points: { lat: number; lng: number; t: number }[] }>,
  imports: {} as Record<string, { lat: number; lng: number; timestamp: number }[]>,
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'photo-1' }));
vi.mock('../components/photoPipeline', () => ({
  processPhoto: async () => ({ fullUri: 'f', thumbUri: 't', ...processed.value }),
}));
vi.mock('./draftStore', () => ({
  getTrack: (id: string) => stores.recordings[id] ?? null,
  getImportedTrack: (id: string) => stores.imports[id] ?? null,
}));

import { toDraftPhoto, trackPointsFor } from './sheetPhotos';

const crystal: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-72.16, 43.63],
      [-72.11, 43.63],
      [-72.11, 43.65],
      [-72.16, 43.65],
      [-72.16, 43.63],
    ],
  ],
};
const T = Date.parse('2026-01-10T19:00:00Z');
const imported = Array.from({ length: 81 }, (_, i) => ({
  lat: 43.64,
  lng: -72.145 + i * 0.00025,
  timestamp: T + i * 10_000,
}));
const MID = T + 400_000;
/** 14:06:40 at Crystal (UTC−5), as a camera with no offset tag writes it. */
const WALL = '2026-01-10T14:06:40';

function candidate(timeZone: string | null, showPutIn?: boolean) {
  const post = openPostSheet(
    'activity',
    { waterBodyId: 'c', activityId: 'act', ...(showPutIn !== undefined ? { showPutIn } : {}) },
    0,
    () => 'r',
  );
  const report = post.reports[0];
  if (!report) throw new Error('no report');
  return reportCandidate(report, {
    polygon: crystal,
    track: trackPointsFor(undefined, 'act'),
    timeZone,
  });
}

beforeEach(() => {
  processed.value = {};
  stores.recordings = {};
  stores.imports = { act: imported };
});

describe('trackPointsFor', () => {
  it('reads a local recording first, else the import held on the phone, else nothing', () => {
    stores.recordings.rec = { points: [{ lat: 1, lng: 2, t: 3 }] };
    expect(trackPointsFor('rec', 'act')).toEqual([{ lat: 1, lng: 2, timestamp: 3 }]);
    expect(trackPointsFor('gone', 'act')).toBe(imported);
    expect(trackPointsFor(undefined, 'act')).toBe(imported);
    expect(trackPointsFor(undefined, 'server-only')).toEqual([]);
    expect(trackPointsFor(undefined, undefined)).toEqual([]);
  });
});

describe('toDraftPhoto places along an imported track by the lake’s zone (D478)', () => {
  it('places a zone-less time read in the lake’s zone, and keeps the time fields', async () => {
    processed.value = { takenAtMs: MID, takenAtWall: WALL };
    const draft = await toDraftPhoto({} as never, candidate('America/New_York'));
    expect(draft).toMatchObject({
      id: 'photo-1',
      placement: 'track',
      placeOnMap: true,
      takenAtWall: WALL,
    });
    expect(draft.coord?.lng).toBeCloseTo(-72.145 + 40 * 0.00025, 6);
  });

  it('does not place a zone-less time while the lake’s zone is unknown', async () => {
    processed.value = { takenAtMs: MID, takenAtWall: WALL };
    const draft = await toDraftPhoto({} as never, candidate(null));
    expect(draft.placeOnMap).toBe(false);
    expect(draft.placement).toBeUndefined();
    expect(draft.takenAtMs).toBe(MID);
  });

  it('places an exact time without the zone, and keeps the photo’s own location first', async () => {
    processed.value = { takenAtMs: MID, takenAtExact: true };
    expect((await toDraftPhoto({} as never, candidate(null))).placement).toBe('track');
    processed.value = { takenAtMs: MID, takenAtExact: true, coord: { lat: 43.635, lng: -72.12 } };
    const own = await toDraftPhoto({} as never, candidate(null));
    expect(own.placement).toBeUndefined();
    expect(own).toMatchObject({ placeOnMap: true, coord: { lat: 43.635, lng: -72.12 } });
  });

  it('leaves a photo in the hidden put-in’s stretch unplaced', async () => {
    processed.value = { takenAtMs: T + 10_000, takenAtExact: true };
    expect((await toDraftPhoto({} as never, candidate(null, true))).placement).toBe('track');
    const hidden = await toDraftPhoto({} as never, candidate(null, false));
    expect(hidden.placeOnMap).toBe(false);
    expect(hidden.placement).toBeUndefined();
  });

  it('places nothing with no candidate — a lake the phone does not know', async () => {
    processed.value = { takenAtMs: MID, takenAtExact: true };
    expect((await toDraftPhoto({} as never, undefined)).placeOnMap).toBe(false);
  });
});
