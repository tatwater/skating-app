import {
  createPostDraft,
  createReportDraft,
  type DraftPhoto,
  emptyReportForm,
  flushPost,
  type PostFlushEffects,
  processTrack,
} from '@skating/core';
import type { Polygon } from 'geojson';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What the phone holds of a Report's lake and track, read as each photo uploads (D478, Review 10):
 * the queue's `placementKnown` effect. The SQLite stores are stubbed; the rule is core's.
 */
const stores = vi.hoisted(() => ({
  recordings: {} as Record<string, { points: { lat: number; lng: number; t: number }[] }>,
  imports: {} as Record<string, { lat: number; lng: number; timestamp: number }[]>,
  outlines: {} as Record<string, unknown>,
  zones: {} as Record<string, string>,
}));
vi.mock('./draftStore', () => ({
  getTrack: (id: string) => stores.recordings[id] ?? null,
  getImportedTrack: (id: string) => stores.imports[id] ?? null,
}));
vi.mock('./bodyCache', () => ({
  cachedBodyPolygon: (id: string) => stores.outlines[id] ?? null,
  cachedBodyTimeZone: (id: string) => stores.zones[id] ?? null,
}));

import { phonePlacementKnown, queuedPlacementKnown, trackPointsFor } from './trackPoints';

const NOW = Date.UTC(2026, 0, 10, 22);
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
const recorded = Array.from({ length: 81 }, (_, i) => ({
  lat: 43.64,
  lng: -72.145 + i * 0.00025,
  t: T + i * 10_000,
  accuracy: 5,
}));

beforeEach(() => {
  stores.recordings = {};
  stores.imports = {};
  stores.outlines = {};
  stores.zones = {};
});

describe('trackPointsFor', () => {
  it('reads a recording as its upload cleans it, else the import held on the phone, else nothing', () => {
    stores.recordings.rec = { points: recorded };
    const imported = [{ lat: 1, lng: 2, timestamp: 3 }];
    stores.imports.act = imported;
    expect(trackPointsFor('rec', 'act')).toEqual(
      processTrack(recorded).points.map((p) => ({ lat: p.lat, lng: p.lng, timestamp: p.t })),
    );
    expect(trackPointsFor('gone', 'act')).toBe(imported);
    expect(trackPointsFor(undefined, 'act')).toBe(imported);
    expect(trackPointsFor(undefined, 'server-only')).toEqual([]);
    expect(trackPointsFor(undefined, undefined)).toEqual([]);
  });
});

describe('phonePlacementKnown', () => {
  it('names only the pieces the phone holds', () => {
    expect(phonePlacementKnown({ waterBodyId: 'c', activityId: 'none' })).toEqual({});
    stores.outlines.c = crystal;
    stores.zones.c = 'America/New_York';
    stores.recordings.rec = { points: recorded };
    const known = phonePlacementKnown({ waterBodyId: 'c', trackDraftId: 'rec' });
    expect(known.polygon).toBe(crystal);
    expect(known.timeZone).toBe('America/New_York');
    expect(known.track?.length).toBeGreaterThan(2);
    expect(phonePlacementKnown({})).toEqual({});
  });
});

/** One queued Post through core's flush with the phone's effect; the photo rows it made. */
async function sent(photo: DraftPhoto, showPutIn: boolean) {
  const rows: Parameters<PostFlushEffects['createPhotoRow']>[0][] = [];
  const draft = createPostDraft({
    id: 'd',
    idempotencyKey: 'k',
    now: NOW,
    reports: [
      createReportDraft({
        id: 'r',
        idempotencyKey: 'rk',
        form: {
          ...emptyReportForm(NOW, { showPutIn }),
          skateQuality: 'good',
          iceTypes: ['black_ice'],
        },
        waterBodyId: 'c',
        trackDraftId: 'rec',
        photos: [photo],
      }),
    ],
  });
  const result = await flushPost(
    draft,
    {
      resolveBody: async () => 'c',
      uploadPhoto: async (uri) => `s-${uri}`,
      createPhotoRow: async (input) => {
        rows.push(input);
        return 'p';
      },
      createPost: async (input) => ({ postId: 'post', reportIds: input.reports.map(() => 'rep') }),
      persist: async () => {},
      resolveActivityId: async () => null,
      placementKnown: queuedPlacementKnown,
    },
    NOW,
  );
  expect(result.ok).toBe(true);
  return rows;
}

describe('the queue sends a coordinate only as judged at that moment (Review 10)', () => {
  const mid: DraftPhoto = {
    id: 'mid',
    fullUri: 'f',
    thumbUri: 't',
    takenAtMs: T + 400_000,
    takenAtExact: true,
    coord: { lat: 43.64, lng: -72.145 + 40 * 0.00025 },
    placeOnMap: true,
    placement: 'track',
  };

  it('placed online, sent offline with no cached outline and the put-in hidden: no coordinate', async () => {
    stores.recordings.rec = { points: recorded };
    stores.zones.c = 'America/New_York';
    const rows = await sent(mid, false);
    expect(rows[0]).toMatchObject({ placeOnMap: false });
    expect(rows[0]?.coord).toBeUndefined();
  });

  it('with the outline cached it goes placed; with the put-in shown it goes as it was', async () => {
    stores.recordings.rec = { points: recorded };
    stores.outlines.c = crystal;
    expect((await sent(mid, false))[0]).toMatchObject({ placeOnMap: true });
    stores.outlines = {};
    expect((await sent(mid, true))[0]).toMatchObject({ placeOnMap: true, coord: mid.coord });
  });
});
