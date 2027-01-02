/**
 * Reconnect flush for the offline draft queue (Phase 02a §6.2; Posts since A10 §9.1) — wires the pure `@skating/core` `flushPost`
 * orchestration to the real effects (Convex mutations/queries + the storage upload + the sqlite
 * store). The hard logic (checkpointing, idempotency, transient-vs-permanent) lives in core; this is
 * the thin adapter. Untested native glue.
 */

import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  type AccessReason,
  compactTrack,
  createCoalescedRunner,
  createKeyedSingleFlight,
  flushableHazardItems,
  flushablePosts,
  flushableTracks,
  flushHazardItem,
  flushPost,
  flushTrack,
  type HazardFlushEffects,
  type HazardFlushResult,
  type HazardQueueItem,
  type HazardRefResolution,
  hazardRetryAt,
  heldWakeDelayMs,
  isDue,
  isFlushable,
  isHazardItemFlushable,
  isTrackFlushable,
  nextRetryAt,
  type PostFlushEffects,
  type PostFlushResult,
  postDraftPhotoUris,
  queuedHazardResolution,
  type ReportInput,
  referencedHazardLocalIds,
  referencedTrackIds,
  removableHazardItems,
  resendHazardItem,
  resendPostDraft,
  type TrackFlushEffects,
  trackRetention,
} from '@skating/core';
import { uploadToStorage } from '../components/photoPipeline';
import { spotPinIds } from './accidentPin';
import { convex } from './convex';
import { deleteDraftPhotoFiles } from './draftPhotos';
import {
  deleteDraft,
  deleteHazardItem,
  deleteTrack,
  getDraft,
  getHazardItem,
  getTrack,
  listDrafts,
  listHazardItems,
  listTracks,
  saveDraft,
  saveHazardItem,
  saveTrack,
} from './draftStore';
import { getSheet } from './sheetStore';
import { settleStravaPush } from './stravaPushAnswer';
import { announceToast, limitToastKey } from './toastQueue';
import { queuedPlacementKnown } from './trackPoints';

/**
 * Map one core report input to `posts.create`'s inline Report args (branded Convex ids reapplied).
 *
 * The content goes through **whole**: the wire args are core's `ReportInput` plus the ids, so
 * every field the sheet serializes — the vantage, the sightings, the suitability, the D194 snow
 * object, the end time's precision, the put-in — reaches the server. An earlier version listed the
 * fields by name and silently dropped what it did not list (a queued draft's snow depth never
 * posted); naming them again is how the next field goes missing.
 */
function toReportArgs(
  input: ReportInput & {
    idempotencyKey: string;
    photoIds: string[];
    activityId?: string;
    attachHazardIds?: string[];
    leaveOutHazardIds?: string[];
  },
) {
  const { waterBodyId, photoIds, activityId, attachHazardIds, leaveOutHazardIds, ...content } =
    input;
  return {
    ...content,
    waterBodyId: waterBodyId as Id<'waterBodies'>,
    photoIds: photoIds as Id<'photos'>[],
    ...(activityId !== undefined ? { activityId: activityId as Id<'gpsActivities'> } : {}),
    ...(attachHazardIds !== undefined
      ? { attachHazardIds: attachHazardIds as Id<'hazards'>[] }
      : {}),
    ...(leaveOutHazardIds !== undefined
      ? { leaveOutHazardIds: leaveOutHazardIds as Id<'hazards'>[] }
      : {}),
  };
}

function effects(): PostFlushEffects {
  return {
    // A retry's wait counts from the failure, not from when the drain began (B07).
    clock: Date.now,
    // Each photo's coordinate is decided as it uploads, against what the phone holds then (D478).
    placementKnown: queuedPlacementKnown,
    resolveBody: async (coord) => {
      const res = await convex.query(api.waterBodies.resolveBodyForCoord, { coord });
      return res?.waterBodyId ?? null;
    },
    uploadPhoto: async (uri) => {
      const url = await convex.mutation(api.photos.generateUploadUrl, {});
      return uploadToStorage(url, uri);
    },
    removeBlob: async (storageId) => {
      await convex.mutation(api.photos.removeBlob, { storageId: storageId as Id<'_storage'> });
    },
    removePhotoRow: async (photoId) => {
      await convex.mutation(api.photos.remove, { photoId: photoId as Id<'photos'> });
    },
    canPostHazards: async () =>
      (await convex.query(api.profiles.current, {}))?.canPostHazards !== false,
    createPhotoRow: async ({ storageId, thumbStorageId, placeOnMap, coord, placedByHand }) =>
      convex.mutation(api.photos.create, {
        storageId: storageId as Id<'_storage'>,
        thumbStorageId: thumbStorageId as Id<'_storage'>,
        placeOnMap,
        coord,
        ...(placedByHand ? { placedByHand: true } : {}),
      }),
    // A Post that failed inside the server (B07, D3): each Report's sighting pins go on their own.
    fileSightingPins: async ({ waterBodyId, coveredBy, ...rest }) =>
      convex.mutation(api.posts.fileSightingPins, {
        ...rest,
        waterBodyId: waterBodyId as Id<'waterBodies'>,
        coveredBy: coveredBy as Id<'hazards'>[],
      }),
    // One `posts.create` for the whole Post (A10 §9.1 / D186) — the Post's key and each Report's.
    createPost: async (input) =>
      convex.mutation(api.posts.create, {
        idempotencyKey: input.idempotencyKey,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
        reports: input.reports.map(toReportArgs),
      }),
    // Phase 08: resolve a report draft's LOCAL track id to a server activity id, flushing the track
    // first if it hasn't landed. Best-effort — see `flushOneTrack`: a track that can't be sent must
    // never hold back the report it belongs to (D24).
    resolveActivityId: async (trackDraftId) => {
      const queued = getTrack(trackDraftId);
      if (!queued) return null;
      if (queued.activityId !== undefined) return queued.activityId;
      if (!isTrackFlushable(queued)) return null;
      const result = await flushOneTrack(queued.id, Date.now());
      return result?.activityId ?? null;
    },
    // D55 offline (A10 §9.1): a hazard captured on the ice and bundled into a report before either
    // had signal. The hazard queue runs first in every drain, so this usually finds the server id
    // already checkpointed on the row; if the row is still pending it is flushed now, and one that
    // cannot go yet holds the Post rather than being left out of it.
    resolveHazardId: resolveQueuedHazard,
    // A pool photo the author sent to the put-in or the lot (A10-7): attached as an access photo
    // (A06d) once uploaded, after the Post lands.
    attachAccessPhoto: async (input) => {
      await convex.mutation(api.accessPoints.attachPhoto, {
        targetType: input.target.kind,
        ...(input.target.kind === 'put_in' ? { putInId: input.target.id as Id<'putIns'> } : {}),
        ...(input.target.kind === 'parking_area'
          ? { parkingAreaId: input.target.id as Id<'parkingAreas'> }
          : {}),
        photoId: input.photoId as Id<'photos'>,
      });
    },
    // The sheet's condition chips (D197 / A10 §7.2), filed once the Post exists with its Report as
    // provenance and the queue's key per reason, so a replayed flush returns the same row.
    createAccessAlert: async (input) => {
      await convex.mutation(api.accessAlerts.create, {
        targetType: input.targetType,
        ...(input.putInId !== undefined ? { putInId: input.putInId as Id<'putIns'> } : {}),
        ...(input.parkingAreaId !== undefined
          ? { parkingAreaId: input.parkingAreaId as Id<'parkingAreas'> }
          : {}),
        reason: input.reason as AccessReason,
        ...(input.note !== undefined ? { note: input.note } : {}),
        ...(input.noteAbout !== undefined ? { noteAbout: input.noteAbout } : {}),
        ...(input.observedAt !== undefined ? { observedAt: input.observedAt } : {}),
        reportId: input.reportId as Id<'reports'>,
        idempotencyKey: input.idempotencyKey,
      });
    },
    persist: async (draft) => {
      saveDraft(draft);
    },
  };
}

/**
 * What a Post draft's bundled local hazard is at flush (D55 offline, A10 §9.1): the row is flushed
 * now if it hasn't landed, then read again — sent, still waiting, refused, or deleted by the
 * author (core's `queuedHazardResolution` says which, and `flushPost` what each means for the Post).
 * An edit asks the same of its accident's spot (`saveSheetEdit`).
 *
 * **The spot where someone went in never holds its story back** (D503): refused, it stays on *Waiting to
 * send* with the server's words, the report goes without it, and the sheet says so (`spotLeftOff`).
 */
export async function resolveQueuedHazard(localId: string): Promise<HazardRefResolution> {
  const queued = getHazardItem(localId);
  if (queued?.kind === 'hazard' && queued.hazardId === undefined && isHazardItemFlushable(queued)) {
    await flushOneHazard(localId);
  }
  const item = getHazardItem(localId);
  const resolution = queuedHazardResolution(item);
  const isSpot = item?.kind === 'hazard' && item.wentThroughAt !== undefined;
  return resolution.kind === 'refused' && isSpot ? { kind: 'gone' } : resolution;
}

/** The recorded-track adapter (Phase 08) — ingest, then the optional Strava courtesy copy. */
function trackEffects(): TrackFlushEffects {
  const shared = effects();
  return {
    resolveBody: shared.resolveBody,
    ingestTrack: async (input) =>
      convex.mutation(api.gpsActivities.ingestTrack, {
        idempotencyKey: input.idempotencyKey,
        path: input.path,
        startTime: input.startTime,
        endTime: input.endTime,
        elapsedSeconds: input.elapsedSeconds,
        ...(input.waterBodyId !== undefined
          ? { waterBodyId: input.waterBodyId as Id<'waterBodies'> }
          : {}),
      }),
    // The courtesy copy — "record once, get both" only holds if this is actually wired. `pushActivity`
    // is an action (it talks to Strava over HTTP and may refresh a token first) and it *returns* its
    // failures rather than throwing, so a bad result has to be translated here; only a transport
    // error escapes as an exception, which `flushTrack` treats as `retry`.
    pushToStrava: async ({ activityId }) => {
      const res = await convex.action(api.strava.pushActivity, {
        activityId: activityId as Id<'gpsActivities'>,
      });
      // How each answer settles, and the toast it owes, live in `settleStravaPush`.
      const settled = settleStravaPush(res);
      if (settled.toast !== undefined) announceToast(settled.toast.text, settled.toast.key);
      return settled.outcome;
    },
    persist: async (track) => {
      saveTrack(track);
    },
  };
}

/**
 * Flush one recorded track by local id, returning its result. Shared by the queue drain and by a
 * report draft that needs its linked track's server id *now* (`resolveActivityId`), so a skater who
 * records and reports in one offline session gets both, in the right order, without being told to
 * wait. A finished track's row is **kept** after a successful flush (unlike a report draft's, which is
 * deleted): the local id is what a not-yet-flushed report draft still points at, and the row now
 * carries the `activityId` that resolves it.
 */
async function flushOneTrack(id: string, now: number): Promise<{ activityId: string } | null> {
  const fresh = getTrack(id);
  if (!fresh || !isTrackFlushable(fresh)) return null;
  const result = await flushTrack(fresh, trackEffects(), now);
  return result.ok ? { activityId: result.activityId } : null;
}

/**
 * The hazard-queue adapter (Phase 09a offline). Shares the photo/body effects with the report queue —
 * an uploaded photo is an uploaded photo — and adds the two hazard mutations.
 */
function hazardEffects(): HazardFlushEffects {
  const shared = effects();
  return {
    clock: Date.now,
    resolveBody: shared.resolveBody,
    // A hazard's photos count under their own limit (B07-2), never behind the skater's other photos.
    uploadPhoto: async (uri) => {
      const url = await convex.mutation(api.photos.generateUploadUrl, { purpose: 'hazard' });
      return uploadToStorage(url, uri);
    },
    removeBlob: shared.removeBlob,
    // Made from uploads granted for a hazard, so the row is a hazard's and goes only on one (B07-2).
    createPhotoRow: async ({ storageId, thumbStorageId, placeOnMap, coord }) =>
      convex.mutation(api.photos.create, {
        storageId: storageId as Id<'_storage'>,
        thumbStorageId: thumbStorageId as Id<'_storage'>,
        placeOnMap,
        coord,
        purpose: 'hazard',
      }),
    createHazard: async (input) =>
      convex.mutation(api.hazards.create, {
        waterBodyId: input.waterBodyId as Id<'waterBodies'>,
        idempotencyKey: input.idempotencyKey,
        type: input.type,
        geometryKind: input.shape.geometryKind,
        geometry: input.shape.geometry,
        ...(input.shape.radiusMeters !== undefined
          ? { radiusMeters: input.shape.radiusMeters }
          : {}),
        ...(input.shape.bufferMeters !== undefined
          ? { bufferMeters: input.shape.bufferMeters }
          : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        photoIds: input.photoIds as Id<'photos'>[],
        capturedAt: input.capturedAt,
        ...(input.wentThroughAt !== undefined ? { wentThroughAt: input.wentThroughAt } : {}),
        ...(input.dismissedDuplicateOf !== undefined
          ? { dismissedDuplicateOf: input.dismissedDuplicateOf as Id<'hazards'> }
          : {}),
      }),
    confirmHazard: async (input) => {
      await convex.mutation(api.hazardConfirmations.confirm, {
        hazardId: input.hazardId as Id<'hazards'>,
        verdict: input.verdict,
        // Carry the real trigger through — a drawer confirmation must not masquerade as a stronger
        // proximity_alert just because it queued offline (the origin is preserved on the queue item).
        via: input.via,
        ...(input.atCoord ? { atCoord: input.atCoord } : {}),
        observedAt: input.observedAt,
      });
    },
    persist: async (item) => {
      saveHazardItem(item);
    },
  };
}

// Ids currently being flushed. The edit form checks this (`isDraftFlushing`) and refuses to save
// over an in-flight draft — otherwise an edit-during-flush would be clobbered by the flush's
// checkpoint writes and then deleted, silently losing the edit (idempotency would re-serve the
// pre-edit report). Set membership is mutated synchronously around each draft, so the check +
// synchronous `saveDraft` in `handleSaveDraft` can't interleave with a flush claiming the same id.
const flushingIds = new Set<string>();

/** Is this draft currently being flushed? The edit form blocks a save over an in-flight draft. */
export function isDraftFlushing(id: string | undefined): boolean {
  return id !== undefined && flushingIds.has(id);
}

const sendingListeners = new Set<() => void>();

/**
 * Hear each Post go out, and come back landed or not: when `isDraftFlushing` changes. For a screen whose
 * rows say which, while it's the one in front. Not for a count of what's waiting, which every ordinary
 * Post would flick up and down.
 */
export function onDraftFlushing(listener: () => void): () => void {
  sendingListeners.add(listener);
  return () => {
    sendingListeners.delete(listener);
  };
}

function notifySending(): void {
  for (const listener of sendingListeners) listener();
}

/**
 * Flush every pending queue once. Reconnect, app-foreground, "Sync now" and the Strava retry button
 * all land here, and only one drain runs at a time.
 *
 * **A call made during a drain is served by a follow-up drain, not dropped.** Each queue is
 * snapshotted at the top of the run below, so an item written a moment later — the whole point of the
 * Retry button, which marks a track flushable and then asks for a flush — is in none of the batches
 * the current run is working through. Returning early would report success while doing nothing, and
 * leave that upload waiting on an unrelated reconnect. `createCoalescedRunner` instead folds every
 * mid-drain request into one extra drain and resolves them all against it, so `await flushDrafts()`
 * means the caller's item has actually been through a run.
 */
export function flushDrafts(): Promise<void> {
  return drain();
}

const drain = createCoalescedRunner(() => drainOnce(Date.now()));

/**
 * The drain that comes back for an item waiting out a server failure (B07): one timer, set for the
 * soonest `retryAt` after every drain. A phone asleep or an app closed meanwhile is caught by the
 * foreground and reconnect drains instead, which take whatever is due by then.
 */
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleRetry(): void {
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
  const next = nextRetryAt([...listDrafts(), ...listHazardItems()]);
  if (next === null) return;
  retryTimer = setTimeout(
    () => {
      retryTimer = null;
      // No one pressed anything, so a screen showing the queue is told it changed (`onHeldWakeDrained`).
      void flushDrafts().then(notifyTimedDrain);
    },
    Math.max(0, next - Date.now()),
  );
}

/**
 * A hazard from the capture, sent through the queue (B07, D3): written to the phone before
 * anything goes out — so closing the app at any point leaves it here to send — then flushed now,
 * through the same single flight a drain uses, so the two never send it twice. The result says
 * what became of it (`capturedHazardOutcome`); an item the server failed on waits its turn.
 */
export async function sendCapturedHazard(item: HazardQueueItem): Promise<HazardFlushResult | null> {
  saveHazardItem(item);
  capturing.add(item.id);
  try {
    return await flushOneHazard(item.id);
  } finally {
    capturing.delete(item.id);
    scheduleRetry();
  }
}

/** The hazards the capture is sending this moment: its own toast speaks for them. */
const capturing = new Set<string>();

/**
 * A hazard vote the server failed on when it was sent straight (B07): queued the way the capture
 * queues a hazard — its first failure counted and its next try timed — so a drain sends it shortly,
 * on the queue's rule, rather than when the connection next changes.
 */
export function queueAfterServerFailure(item: HazardQueueItem): void {
  saveHazardItem({ ...item, serverFailures: 1, retryAt: hazardRetryAt(1, Date.now()) });
  scheduleRetry();
}

/** A hazard still trying after server failures, sent again now by the person's hand (B07). */
export async function resendHazardNow(id: string): Promise<void> {
  const item = getHazardItem(id);
  if (!item) return;
  saveHazardItem(resendHazardItem(item, Date.now()));
  await flushDrafts();
}

/** A Post still trying after server failures, sent again now by the person's hand (B07). */
export async function resendPostNow(id: string): Promise<void> {
  const draft = getDraft(id);
  if (!draft || !isFlushable(draft) || isDraftFlushing(id)) return;
  saveDraft(resendPostDraft(draft, Date.now()));
  await flushDrafts();
}

/**
 * One pass over the queues, oldest first. Each draft that succeeds has its photo files deleted and its
 * row removed; a transient failure leaves it `pending` (retried next drain), a permanent one parks it
 * in `error` for the user — both persisted by `flushDraft` itself.
 *
 * Each draft is **re-read from sqlite immediately before flushing** (not taken from the initial batch
 * snapshot) and held under `flushingIds` for the duration, so an edit saved after the snapshot is
 * either picked up fresh here or blocked by `isDraftFlushing` in the form — never silently lost.
 */
/**
 * The last outcome per draft from a drain, so the sheet can learn where its Post landed. Bounded:
 * every reconnect drain writes one per draft and only the sheet's own Post ever reads one, and a
 * result holds the whole draft — its sheet state, its photo list — so the oldest go when the map
 * outgrows the few a session can be waiting on.
 */
const lastResults = new Map<string, PostFlushResult>();
const LAST_RESULTS_MAX = 16;

function rememberResult(id: string, result: PostFlushResult): void {
  lastResults.delete(id); // re-insert last, so the map's order is recency
  lastResults.set(id, result);
  for (const key of lastResults.keys()) {
    if (lastResults.size <= LAST_RESULTS_MAX) break;
    lastResults.delete(key);
  }
}

/**
 * What the last drain did with a draft — the sheet reads this after `flushDrafts()` to land on the
 * Report it just posted, because a draft that posted is deleted from the queue and cannot say so
 * itself. Cleared on read.
 */
export function takeFlushResult(id: string): PostFlushResult | null {
  const result = lastResults.get(id) ?? null;
  lastResults.delete(id);
  return result;
}

async function drainOnce(now: number): Promise<void> {
  // Hazards first, deliberately. They're safety content that another skater may be about to need,
  // and a queue of report drafts with photos can take a while to drain on a weak connection —
  // sending the ridge before the trip write-up is the right order to lose a connection in.
  await flushHazardQueue(now);
  // Then tracks, before reports: a report draft linked to one needs its `activityId`. A report
  // whose track is still queued resolves it on demand anyway (`resolveActivityId`), so this is an
  // ordering optimization, not a correctness requirement.
  await flushTrackQueue(now);
  const eff = effects();
  // When the windows that held a Post end, so a drain wakes for them (B07-2).
  const heldUntil: (number | null)[] = [];
  // Only what is due: a Post waiting out a server failure is passed over until its time (B07).
  for (const { id } of flushablePosts(listDrafts(), now)) {
    flushingIds.add(id);
    notifySending();
    try {
      // Re-read the latest on-disk state — an edit between the snapshot and now must flush its
      // new content, not the stale snapshot.
      const fresh = getDraft(id);
      if (!fresh || !isFlushable(fresh) || !isDue(fresh, now)) continue;
      const result = await flushPost(fresh, eff, now);
      rememberResult(id, result);
      // What the person should hear from a drain with no screen of its own (B07-2, D268): a limit
      // that holds a Post in the queue, once per limit, and the photos a limit left off a Post that
      // went anyway because it files a hazard.
      if (!result.ok && result.refusal !== undefined) {
        announceToast(result.refusal.message, limitToastKey(result.refusal.limit));
        heldUntil.push(result.refusal.retryAt);
      }
      if (result.ok && result.notice !== undefined) announceToast(result.notice);
      // A Post whose open water or thin ice still isn't up after three server failures (B07, D3):
      // said now, wherever the person is, not only when they open *Waiting to send*.
      if (!result.ok && result.announce !== undefined) announceToast(result.announce);
      if (result.ok) {
        deleteDraftPhotoFiles(postDraftPhotoUris(result.draft));
        deleteDraft(result.draft.id);
      }
    } finally {
      flushingIds.delete(id);
      notifySending();
    }
  }
  // Last, deliberately: the drafts that just flushed have released their track and hazard
  // references, so a track finished with weeks ago — or a flushed hazard kept for a report that has
  // now gone out — is free to go on this pass rather than the next one.
  sweepTracks(now);
  sweepFlushedHazards();
  wakeForHeldPosts(heldUntil);
  // Apart from the limit windows: a server failure keeps its own retry clock (B07).
  scheduleRetry();
}

let heldWake: ReturnType<typeof setTimeout> | undefined;
const wokenListeners = new Set<() => void>();

/**
 * Hear when a drain a timer started has finished — the held-Post timer (B07-2) or the server-failure
 * retry (B07) — so a screen showing the queue reads it again: no one pressed anything, so no caller
 * is awaiting it to refresh.
 */
export function onHeldWakeDrained(listener: () => void): () => void {
  wokenListeners.add(listener);
  return () => {
    wokenListeners.delete(listener);
  };
}

function notifyTimedDrain(): void {
  for (const listener of wokenListeners) listener();
}

/**
 * A Post a limit held goes out once its window clears, with no reconnect, foreground or tap needed:
 * one timer, for the soonest window, replaced by each drain (B07-2). A drain that finds nothing held
 * clears it. Lost with the process, which is fine: a launch drains anyway.
 */
function wakeForHeldPosts(retryAts: readonly (number | null)[]): void {
  if (heldWake !== undefined) clearTimeout(heldWake);
  heldWake = undefined;
  const delay = heldWakeDelayMs(retryAts, Date.now());
  if (delay === null) return;
  heldWake = setTimeout(() => {
    void flushDrafts().then(notifyTimedDrain);
  }, delay);
}

/**
 * Drop the flushed hazards no Post draft bundles any more (A10 §9.1). A flushed hazard's row is
 * kept — `done`, with its server id — while a draft still points at it by local id, the way a
 * flushed track's row is kept for the report it belongs to; this is the other half of that rule. The
 * open sheet's accident spot (D503) holds its row the same way before there is a draft.
 */
function sweepFlushedHazards(): void {
  try {
    const referenced = new Set([
      ...referencedHazardLocalIds(listDrafts()),
      ...spotPinIds(getSheet()),
    ]);
    for (const item of removableHazardItems(listHazardItems(), referenced)) {
      deleteHazardItem(item.id);
    }
  } catch {
    // Housekeeping must never surface as a failed flush.
  }
}

/**
 * Apply the retention policy to the recorded-track rows (Phase 08).
 *
 * Runs after every drain rather than on a timer: a flush is exactly when rows change state, it's
 * already off the render path, and a device that never syncs has nothing worth sweeping. The policy
 * itself — what may be compacted, what may be deleted, and the report-draft reference guard that
 * stops a still-composing report from losing its path — lives in `@skating/core` where it's tested.
 */
function sweepTracks(now: number): void {
  try {
    applyTrackRetention(now);
  } catch {
    // Housekeeping must never surface as a failed flush. A sweep that can't run today runs next time;
    // the rows it would have tidied are inert either way.
  }
}

function applyTrackRetention(now: number): void {
  const referencedIds = referencedTrackIds(listDrafts());
  const { compact, remove } = trackRetention(listTracks(), { now, referencedIds });
  for (const track of compact) saveTrack(compactTrack(track, now));
  for (const track of remove) deleteTrack(track.id);
}

/**
 * Flush one queued hazard or confirmation by local id, returning its result. Shared by the queue
 * drain and by a Post draft's flush that needs a bundled hazard's server id *now*
 * (`resolveHazardId`), the way `flushOneTrack` serves a report's track, so the paths cannot
 * disagree about what a successful flush leaves behind: the photo files go at once, and the row waits for `sweepFlushedHazards`,
 * because a report draft may still bundle this hazard by its local id and needs the server id the
 * row now carries (D55).
 *
 * **One flush per row at a time** (`createKeyedSingleFlight`). Every caller runs inside the
 * coalesced drain today, but two that reached one row together would each upload its photos, create
 * photo rows and race each other's checkpoint writes — the server's idempotency keeps one hazard,
 * but not the orphaned rows or the clobbered queue state — so the guard stays at the row, where a
 * new entry point cannot miss it. A second caller joins the flush already running and gets its
 * result. One that arrives just after it settled finds the row `done` and is handed its server id.
 */
const flushOneHazard = createKeyedSingleFlight(async (id: string) => {
  sendingHazards.add(id);
  try {
    return await flushHazardNow(id);
  } finally {
    sendingHazards.delete(id);
  }
});

const sendingHazards = new Set<string>();

/**
 * Is this hazard's row going out right now? Its checkpoints would write over a change made meanwhile,
 * so the accident's pin (D503), the one queued hazard whose facts can still change, is left alone.
 */
export function isHazardSending(id: string): boolean {
  return sendingHazards.has(id);
}

async function flushHazardNow(id: string): Promise<HazardFlushResult | null> {
  const fresh = getHazardItem(id);
  if (fresh?.kind === 'hazard' && fresh.hazardId !== undefined)
    return { ok: true, item: fresh, hazardId: fresh.hazardId };
  const now = Date.now();
  // Not before its time: one waiting out a server failure (B07) waits, whoever asks.
  if (!fresh || !isHazardItemFlushable(fresh) || !isDue(fresh, now)) return null;
  const result = await flushHazardItem(fresh, hazardEffects(), now);
  if (!result.ok) {
    // The third server failure in a row (B07, D3): it isn't on the map, said now, wherever the
    // person is. The capture's own send says it in its toast instead.
    if (result.announce !== undefined && !capturing.has(id)) announceToast(result.announce);
    return result;
  }
  // The hazard went without photos a limit held back (B07-2, D3): say so.
  if (result.notice !== undefined) announceToast(result.notice);
  if (result.item.kind === 'hazard') {
    deleteDraftPhotoFiles(result.item.photos.flatMap((p) => [p.fullUri, p.thumbUri]));
  }
  return result;
}

/**
 * Drain the hazard queue once, oldest first. A transient failure is left `pending` for the next
 * flush and a permanent one parks in `error` — both persisted by `flushHazardItem` itself; a
 * successful one is settled by `flushOneHazard`.
 *
 * Unlike report drafts there's no edit-during-flush race to guard: a queued hazard is immutable once
 * captured (the capture bar is gone by then), so there's nothing for an edit to clobber. The one that
 * can still change, an accident's pin (D503), is left alone while it sends (`isHazardSending`).
 */
async function flushHazardQueue(now: number): Promise<void> {
  for (const { id } of flushableHazardItems(listHazardItems(), now)) {
    await flushOneHazard(id);
  }
}

/**
 * Drain the recorded-track queue once, oldest first. Only **finished** sessions are flushable, so a
 * recording still in progress is never sent half-done.
 *
 * A successful track's row is deliberately **not deleted**: a report draft may still reference it by
 * local id, the row now carries the `activityId` that resolves that reference, and `TrackHistory`
 * reads those rows to show what became of each skate's Strava copy. Nothing prunes them yet — the
 * rows are small (points included) but they do accumulate; a retention pass is still owed.
 *
 * A track whose Strava push is still unanswered is re-admitted here even though it's `done` (see
 * `isTrackFlushable`), which is what makes the bounded push retry happen at all.
 */
async function flushTrackQueue(now: number): Promise<void> {
  for (const { id } of flushableTracks(listTracks())) {
    await flushOneTrack(id, now);
  }
}
