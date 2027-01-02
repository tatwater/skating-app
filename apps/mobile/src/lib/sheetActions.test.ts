import { type DraftPhoto, openPostSheet, type PostSheet } from '@skating/core';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The phone's *Save changes* (D478): a photo row an earlier save made that no longer says what the
 * photo does is replaced, and deleted only once the update that replaces it has landed — never
 * before, since that earlier save may have landed with its answer lost, leaving the row on the live
 * Report. The native pieces (Convex, the stores, the file upload) are stubbed.
 */
const wire = vi.hoisted(() => ({
  calls: [] as { name: string; args: Record<string, unknown> }[],
  fail: new Set<string>(),
}));
vi.mock('./convex', () => ({
  convex: {
    mutation: vi.fn(async (fn: unknown, args: Record<string, unknown>) => {
      const name = getFunctionName(fn as Parameters<typeof getFunctionName>[0]);
      wire.calls.push({ name, args });
      if (wire.fail.has(name)) throw new Error('Network request failed');
      if (name === 'photos:generateUploadUrl') return 'https://upload.test/1';
      if (name === 'photos:create') return 'photo-new';
      return 'ok';
    }),
  },
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'id' }));
vi.mock('../components/photoPipeline', () => ({ uploadToStorage: async () => 'storage-1' }));
vi.mock('./draftPhotos', () => ({ isPersistedUri: () => true, persistDraftPhoto: vi.fn() }));
vi.mock('./draftStore', () => ({
  getDraft: () => null,
  getHazardItem: () => null,
  deleteHazardItem: vi.fn(),
  saveDraft: vi.fn(),
  saveHazardItem: vi.fn(),
}));
vi.mock('./flushService', () => ({
  flushDrafts: vi.fn(async () => {}),
  isDraftFlushing: () => false,
  isHazardSending: () => false,
  sendCapturedHazard: vi.fn(),
  takeFlushResult: () => undefined,
}));
vi.mock('./sheetStore', () => ({ getSheet: () => null, updateSheet: vi.fn() }));
vi.mock('./trackPoints', () => ({ phonePlacementKnown: () => undefined }));

import { saveSheetEdit } from './sheetActions';

const NOW = Date.UTC(2026, 0, 10, 20);
const pin = { lat: 43.64, lng: -72.13 };

/** The edit door on one Report holding `photo`, whose row an earlier save made with its pin. */
function edit(photo: Partial<DraftPhoto>): PostSheet {
  const post = openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Morey' }, NOW, () => 'k');
  const first = post.reports[0] as PostSheet['reports'][number];
  return {
    ...post,
    mode: { kind: 'edit', reportId: 'rep-1' },
    reports: [
      {
        ...first,
        keptPhotoIds: [],
        photos: [
          {
            id: 'p1',
            fullUri: 'file:///p1-full.jpg',
            thumbUri: 'file:///p1-thumb.jpg',
            coord: pin,
            placeOnMap: true,
            placement: 'hand',
            spotPicked: true,
            fullStorageId: 'full-old',
            thumbStorageId: 'thumb-old',
            photoId: 'photo-old',
            rowPlacement: { placeOnMap: true, coord: pin, placedByHand: true },
            ...photo,
          },
        ],
      },
    ],
  };
}
const names = () => wire.calls.map((c) => c.name);

beforeEach(() => {
  wire.calls = [];
  wire.fail = new Set();
});

describe('saveSheetEdit — a photo row made by an earlier save (D478)', () => {
  it('reuses a row that still says what the photo does, uploading nothing', async () => {
    await saveSheetEdit(edit({}), NOW);
    expect(names()).toEqual(['reports:update']);
    expect(wire.calls[0]?.args.photoIds).toEqual(['photo-old']);
  });

  it('says who put it there: the person, or nothing when the app did (D746)', async () => {
    const apps = { placeOnMap: true, coord: pin };
    await saveSheetEdit(edit({ rowPlacement: apps }), NOW);
    const byHand = wire.calls.find((c) => c.name === 'photos:create');
    expect(byHand?.args).toMatchObject({ coord: pin, placedByHand: true });
    wire.calls = [];
    await saveSheetEdit(edit({ placement: undefined }), NOW);
    const own = wire.calls.find((c) => c.name === 'photos:create');
    expect(own?.args).toMatchObject({ coord: pin, placeOnMap: true });
    expect(own?.args).not.toHaveProperty('placedByHand');
  });

  it('replaces a row that no longer does, deleting the old one only after the update lands', async () => {
    await saveSheetEdit(edit({ placeOnMap: false, placement: 'off' }), NOW);
    const create = wire.calls.find((c) => c.name === 'photos:create');
    expect(create?.args).toMatchObject({ placeOnMap: false });
    expect(create?.args).not.toHaveProperty('coord');
    expect(wire.calls.find((c) => c.name === 'reports:update')?.args.photoIds).toEqual([
      'photo-new',
    ]);
    expect(names().indexOf('photos:remove')).toBeGreaterThan(names().indexOf('reports:update'));
    expect(wire.calls.find((c) => c.name === 'photos:remove')?.args).toEqual({
      photoId: 'photo-old',
    });
  });

  it('leaves the old row alone when the update fails, so the live Report never names a deleted photo', async () => {
    wire.fail.add('reports:update');
    await expect(
      saveSheetEdit(edit({ placeOnMap: false, placement: 'off' }), NOW),
    ).rejects.toThrow();
    expect(names()).toContain('photos:create');
    expect(names()).not.toContain('photos:remove');
  });
});
