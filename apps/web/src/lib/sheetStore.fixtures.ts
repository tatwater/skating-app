/**
 * What the sheet persistence tests share: a fake IndexedDB behind the real store, object URLs jsdom
 * lacks, and the moves an author makes. Each test file mocks `../components/photoPipeline` itself
 * (`vi.mock` is per file), with `sheetPhotoPipeline.fake`.
 */

import { type DraftPhoto, openPostSheet, type PostSheet } from '@skating/core';
import { vi } from 'vitest';
import { createSheetPhotoDb, type SheetPhotoRow } from './sheetPhotoDb';
import {
  createFakeClock,
  createFakeIndexedDb,
  type FakeIndexedDb,
  type FakeTimers,
} from './sheetPhotoDb.fake';
import {
  addSheetPhoto,
  releaseAllSheetPhotos,
  setSheetPhotoDbForTests,
  whenSheetPhotosSettled,
} from './sheetPhotos';
import { bindSheetOwner, resetSheetStoreForTests, updateSheet } from './sheetStore';
import { createSheetTrackDb, type SheetTrackRow } from './sheetTrackDb';
import { setSheetTrackDbForTests } from './sheetTracks';

export const DAY_MS = 24 * 3600_000;

export const pickedFile = (name = 'photo.jpg') =>
  new File(['some bytes'], name, { type: 'image/jpeg' });

let seq = 0;
export const mint = () => `id-${++seq}`;

export function openSheet(openedAtMs: number = Date.now()): PostSheet {
  return openPostSheet('body', { waterBodyId: 'wb1', bodyName: 'Morey' }, openedAtMs, mint);
}

/** jsdom has no object URLs; the fake counts them, so a test can say none leaked. */
export function stubObjectUrls() {
  const live = new Set<string>();
  let next = 0;
  URL.createObjectURL = vi.fn(() => {
    const url = `blob:fake-${++next}`;
    live.add(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => {
    live.delete(url);
  });
  return live;
}

/**
 * The stores' deadline, on the fakes' own clock (`createFakeClock`): no real time is counted, so a
 * hang is given up on within a few turns of the event loop and a healthy answer never is.
 */
const DEADLINE_MS = 15;
let installed: FakeIndexedDb<SheetPhotoRow> | null = null;
let installedTracks: FakeIndexedDb<SheetTrackRow> | null = null;
let clock: FakeTimers | null = null;

function connectToInstalled(): void {
  const fake = installed as FakeIndexedDb<SheetPhotoRow>;
  const timers = clock as FakeTimers;
  setSheetPhotoDbForTests(createSheetPhotoDb(() => fake.factory, DEADLINE_MS, timers));
  const tracks = installedTracks as FakeIndexedDb<SheetTrackRow>;
  setSheetTrackDbForTests(createSheetTrackDb(() => tracks.factory, DEADLINE_MS, timers));
}

/** Put the store on a fresh fake (and the tracks' store on one of its own, `fakeTrackStore`). */
export function installFakeStore(): FakeIndexedDb<SheetPhotoRow> {
  clock = createFakeClock();
  installed = createFakeIndexedDb<SheetPhotoRow>(undefined, clock);
  installedTracks = createFakeIndexedDb<SheetTrackRow>((row) => row.activityId, clock);
  connectToInstalled();
  return installed;
}

/** The fake behind the timed tracks' store (D478), as `installFakeStore` last put it. */
export function fakeTrackStore(): FakeIndexedDb<SheetTrackRow> {
  return installedTracks as FakeIndexedDb<SheetTrackRow>;
}

/**
 * A page reload: every module variable gone and the connection with them, `localStorage` and the
 * fake's rows left as they are. The new page's first bind sweeps, as `AuthGate`'s would.
 */
export function reloadPage(owner: string | null): void {
  releaseAllSheetPhotos();
  resetSheetStoreForTests();
  connectToInstalled();
  bindSheetOwner(owner);
}

/** The panel's move: process a file, then put its record on the sheet. */
export async function pickPhoto(
  where: { pool: true } | { reportId: string },
  overrides: Partial<DraftPhoto> = {},
): Promise<DraftPhoto> {
  const draft = { ...(await addSheetPhoto(pickedFile())), ...overrides };
  updateSheet((p) =>
    'pool' in where
      ? { ...p, photos: [...(p.photos ?? []), draft], dirty: true }
      : {
          ...p,
          dirty: true,
          reports: p.reports.map((r) =>
            r.id === where.reportId ? { ...r, photos: [...r.photos, draft] } : r,
          ),
        },
  );
  return draft;
}

export const settled = whenSheetPhotosSettled;
