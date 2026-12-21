import type { PassedTrackPoint } from '@skating/core';
import {
  createScopedDb,
  type DeadlineTimers,
  type ScopedDb,
  type SheetPhotoScope,
} from './sheetPhotoDb';

/**
 * The IndexedDB half of the sheet's timed tracks (D478): one object store of an imported GPX
 * file's points, each with its instant, filed under the activity the import made and the draft and
 * account it belongs to. The photos' store's pattern exactly (`createScopedDb`): every operation
 * settles, and a failure is a rejection the caller degrades from. Never sent, never synced.
 */
export interface SheetTrackRow extends SheetPhotoScope {
  activityId: string;
  points: PassedTrackPoint[];
  storedAt: number;
}

export type SheetTrackDb = ScopedDb<SheetTrackRow>;

export function createSheetTrackDb(
  getFactory?: () => IDBFactory | undefined,
  deadlineMs?: number,
  timers?: DeadlineTimers,
): SheetTrackDb {
  return createScopedDb<SheetTrackRow>(
    { name: 'skating.reportSheet.tracks', version: 1, store: 'tracks', keyPath: 'activityId' },
    getFactory,
    deadlineMs,
    timers,
  );
}
