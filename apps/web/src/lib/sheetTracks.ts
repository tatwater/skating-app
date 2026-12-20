import type { PassedTrackPoint, TrackPoint } from '@skating/core';
import { useSyncExternalStore } from 'react';
import type { SheetPhotoScope } from './sheetPhotoDb';
import { createSheetTrackDb, type SheetTrackDb } from './sheetTrackDb';

/**
 * The tracks this tab holds with a time on every fix (D478), keyed by the activity a Report links.
 *
 * The server keeps a track as a line with its start and end, and no time on any point between, so
 * a track read back from it can't say where the skater was at a given minute. A GPX file imported
 * here was parsed in this tab with a time on every point; those points are kept here, never sent,
 * and the sheet places photos along them (`placeAlongTracks`). A module store, like
 * `bodyOutlines`, because a track outlives any one tab of the sheet.
 *
 * **The map is what the tab uses; IndexedDB is how it survives a reload**, the photos' pattern
 * (`sheetPhotos`): the sheet record's claim — the activities its Reports link, under its owner and
 * draft — is the one rule for what is stored. A stored track the claim does not name goes, however
 * it stopped being named: the Post went out, the draft was discarded or replaced, the Report's
 * track was removed, the draft expired (`sheetStore`'s seven days, then the next page load sweeps
 * it), the account changed. A failure here costs the track on a reload — today's in-tab behavior —
 * and never the sheet.
 */
const tracks: Record<string, readonly PassedTrackPoint[]> = {};
const listeners = new Set<() => void>();
let snapshot: Readonly<Record<string, readonly PassedTrackPoint[]>> = { ...tracks };
/** Activities whose points changed in memory since the store last heard: written again, or removed. */
const changed = new Set<string>();
let db: SheetTrackDb = createSheetTrackDb();
/**
 * Moves on every release (`releaseAllSheetTracks`), an empty store's included: a restore asked for
 * before a release brings nothing back after it, so a sign-out or a discard is never undone by a
 * read that was still in flight.
 */
let generation = 0;

/** The tracks the stored sheet record says exist, and whose they are. */
export interface SheetTrackClaim extends SheetPhotoScope {
  activityIds: readonly string[];
}

function publish(): void {
  snapshot = { ...tracks };
  for (const l of listeners) l();
}

/**
 * Hold an imported track's timed points under the activity the import made. Fewer than two is no
 * track to place along (a file whose times name no zone gives none, `planGpxImport`): nothing is
 * held, and whatever was held for that activity goes.
 */
export function recordSheetTrack(activityId: string, points: readonly TrackPoint[]): void {
  if (points.length < 2) delete tracks[activityId];
  else tracks[activityId] = points.map((p) => ({ lat: p.lat, lng: p.lng, timestamp: p.t }));
  changed.add(activityId);
  publish();
  // The claim may already name this activity (a second import over the first): store it now.
  if (wanted !== null) syncSheetTracks(wanted);
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
const get = () => snapshot;

/** Every held track, by activity — for a read inside an update, outside React. */
export function sheetTracks(): Readonly<Record<string, readonly PassedTrackPoint[]>> {
  return snapshot;
}

/** Every held track, by activity. */
export function useSheetTracks(): Readonly<Record<string, readonly PassedTrackPoint[]>> {
  return useSyncExternalStore(subscribe, get, get);
}

/** Forget every held track — after a Post lands, a discard, an account change. */
export function releaseAllSheetTracks(): void {
  generation += 1;
  if (Object.keys(tracks).length === 0) return;
  for (const k of Object.keys(tracks)) delete tracks[k];
  changed.clear();
  publish();
}

/** Store operations run one at a time, in order, so a restore never reads across a sweep. */
let tail: Promise<unknown> = Promise.resolve();
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const run = tail.then(work);
  tail = run.catch(() => {});
  return run;
}

/**
 * Bring the store in line with the claim: anything it does not name goes; anything it names that is
 * held here and not yet stored, or changed since, is written; a named one no longer held is removed.
 * Each write is its own transaction, so one track over quota does not cost the others.
 */
async function reconcile(claim: SheetTrackClaim | null): Promise<void> {
  const claimed = new Set(claim?.activityIds ?? []);
  const dirty = new Set(changed);
  changed.clear();
  try {
    const keys = await db.keys(claim);
    const inScope = new Set(keys.inScope);
    const kept = new Set(
      [...claimed].filter((id) => inScope.has(id) && (!dirty.has(id) || tracks[id] !== undefined)),
    );
    await db.remove(keys.all.filter((id) => !kept.has(id)));
    if (claim === null) return;
    for (const activityId of claimed) {
      const points = tracks[activityId];
      if (points === undefined || (kept.has(activityId) && !dirty.has(activityId))) continue;
      try {
        await db.put({
          activityId,
          owner: claim.owner,
          draftId: claim.draftId,
          points: [...points],
          storedAt: Date.now(),
        });
      } catch {
        // Over quota, or a store that took the read and refused the write: this one stays in the tab.
      }
    }
  } catch {
    // A store that cannot answer: the tracks stay in the tab, as they did before they were stored.
  }
}

let wanted: SheetTrackClaim | null = null;
let syncQueued = false;

/**
 * Reconcile the store with `claim`, in the background. Calls that arrive while one is waiting
 * collapse into it, and each pass reads the latest claim. Never rejects.
 */
export function syncSheetTracks(claim: SheetTrackClaim | null): void {
  wanted = claim;
  if (syncQueued) return;
  syncQueued = true;
  void enqueue(async () => {
    syncQueued = false;
    await reconcile(wanted);
  });
}

/**
 * Bring back the tracks a reload left for `claim` — filed under its own owner and draft, and named
 * by it — unless this tab already holds one for that activity, or the tab released its tracks after
 * the restore was asked for. Never rejects: a store that cannot answer has no tracks, and the sheet
 * places nothing new along them, as before.
 */
export function restoreSheetTracks(claim: SheetTrackClaim): Promise<void> {
  const asked = generation;
  return enqueue(async () => {
    // Released since it was asked for (a sign-out, a discard): nothing comes back.
    if (asked !== generation) return;
    let rows: Awaited<ReturnType<SheetTrackDb['read']>>;
    try {
      rows = await db.read(claim);
    } catch {
      return;
    }
    // Released while the read was out: what it read is the released sheet's.
    if (asked !== generation) return;
    let any = false;
    for (const row of rows) {
      if (!claim.activityIds.includes(row.activityId) || tracks[row.activityId] !== undefined) {
        continue;
      }
      if (!Array.isArray(row.points) || row.points.length < 2) continue;
      tracks[row.activityId] = row.points;
      any = true;
    }
    if (any) publish();
  });
}

/** Resolves once every store operation queued so far, and any queued meanwhile, has finished. */
export async function whenSheetTracksSettled(): Promise<void> {
  let seen: Promise<unknown>;
  do {
    seen = tail;
    await seen;
  } while (seen !== tail);
}

/** Test seam: run against this store, with nothing held. */
export function setSheetTrackDbForTests(next: SheetTrackDb): void {
  db = next;
  wanted = null;
  for (const k of Object.keys(tracks)) delete tracks[k];
  changed.clear();
  snapshot = { ...tracks };
}

/** Test seam. */
export function resetSheetTracksForTests(): void {
  for (const k of Object.keys(tracks)) delete tracks[k];
  changed.clear();
  wanted = null;
  snapshot = { ...tracks };
}
