/**
 * The lake cams' rows as every builder reads and writes them: a camera's facts for core's
 * `cameraShows`, the caps, and the one way a kept picture is put up or taken down.
 */

import {
  type CameraFound,
  type CameraRights,
  cameraStanding,
  MAX_LAKE_CAMS,
  MAX_LAKE_CAMS_PER_BODY,
  nextVisitAt,
  pictureAge,
  youTubeDataIsDue,
} from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../../_generated/server';
import { deleteStoredBlob } from '../storageBlobs';

/** What `cameraStanding` and `cameraMark` ask of a row. */
export function rightsOf(camera: Doc<'lakeCams'>): CameraRights & { onSince?: number } {
  const { source, waterBodyId, pageUrl, permission, ownerNo, hidden, saidOff, onSince } = camera;
  return {
    kind: source.kind,
    waterBodyId,
    pageUrl,
    permission,
    ownerNo,
    hidden,
    saidOff,
    onSince,
  };
}

export function stateOf(
  ctx: QueryCtx,
  cameraId: Id<'lakeCams'>,
): Promise<Doc<'lakeCamStates'> | null> {
  return ctx.db
    .query('lakeCamStates')
    .withIndex('by_camera', (q) => q.eq('cameraId', cameraId))
    .unique();
}

/**
 * A camera's row and state as `cameraShows` takes them. The kept picture's address is looked up only
 * where it may be shown, so a taken-down or old one's never leaves the server.
 */
export async function factsOf(
  ctx: QueryCtx,
  camera: Doc<'lakeCams'>,
  now: number,
): Promise<CameraRights & CameraFound> {
  const rights = rightsOf(camera);
  const state = await stateOf(ctx, camera._id);
  if (state === null) return rights;
  const { video, confirmedAt, changedAt, lastSeenAt, pictureFileId } = state;
  const mayShow = cameraStanding(rights) === 'play' && pictureAge(changedAt, now) !== 'gone';
  const url =
    mayShow && pictureFileId !== undefined ? await ctx.storage.getUrl(pictureFileId) : null;
  return {
    ...rights,
    // Past YouTube's 30 days it isn't shown, even if the sweep that erases it is late.
    ...(video !== undefined && !youTubeDataIsDue(video.fetchedAt, now)
      ? { videoId: video.videoId }
      : {}),
    confirmedAt,
    changedAt,
    lastSeenAt,
    ...(url !== null ? { pictureUrl: url } : {}),
  };
}

/** Every camera on a lake, staff-only ones too. Past the per-lake cap only after a merge. */
export function camsOfBody(ctx: QueryCtx, waterBodyId: Id<'waterBodies'>) {
  return ctx.db
    .query('lakeCams')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(MAX_LAKE_CAMS);
}

/** Every camera there is: {@link camRoomRefusal} holds the table to the cap. */
export function allCams(ctx: QueryCtx) {
  return ctx.db.query('lakeCams').take(MAX_LAKE_CAMS);
}

/** Why no camera can be added here, or `null`. Asked by every insert, and by a move to another lake. */
export async function camRoomRefusal(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'> | undefined,
  /** The camera being moved, which is in the table already. */
  moving?: Id<'lakeCams'>,
): Promise<string | null> {
  if (moving === undefined && (await allCams(ctx)).length >= MAX_LAKE_CAMS) {
    return `There are already ${MAX_LAKE_CAMS} cameras, which is the most we keep.`;
  }
  if (waterBodyId === undefined) return null;
  const here = (await camsOfBody(ctx, waterBodyId)).filter((c) => c._id !== moving);
  return here.length >= MAX_LAKE_CAMS_PER_BODY
    ? `This lake already has ${here.length} cameras, and the most is ${MAX_LAKE_CAMS_PER_BODY}.`
    : null;
}

/** A camera's row of checks, or `null` before the first. */
export function checksOf(
  ctx: QueryCtx,
  cameraId: Id<'lakeCams'>,
): Promise<Doc<'lakeCamChecks'> | null> {
  return ctx.db
    .query('lakeCamChecks')
    .withIndex('by_camera', (q) => q.eq('cameraId', cameraId))
    .unique();
}

/**
 * **Leave to visit a camera's owner, taken before the visit**, so the schedule and a staff press can't
 * both go: one visit an interval, whoever asks. Refused too for a camera we may not show, whose address
 * is never fetched again. `nextAt` is when it may next be visited, or `null` where it may not be.
 */
export async function claimVisit(
  ctx: MutationCtx,
  cameraId: Id<'lakeCams'>,
  now: number,
): Promise<{ go: true } | { go: false; nextAt: number | null }> {
  const camera = await ctx.db.get(cameraId);
  if (camera === null || cameraStanding(rightsOf(camera)) !== 'play') {
    return { go: false, nextAt: null };
  }
  const checks = await checksOf(ctx, cameraId);
  const nextAt = nextVisitAt(checks?.visitedAt, camera.checkEveryMs, now);
  if (nextAt !== null) return { go: false, nextAt };
  if (checks !== null) await ctx.db.patch(checks._id, { visitedAt: now });
  else {
    await ctx.db.insert('lakeCamChecks', {
      cameraId,
      visitedAt: now,
      failuresInARow: 0,
      recent: [],
      changes: [],
    });
  }
  return { go: true };
}

/** Deletes files, and returns the ones storage wouldn't. */
async function deleteFiles(
  ctx: MutationCtx,
  files: readonly Id<'_storage'>[],
): Promise<Id<'_storage'>[]> {
  const owed: Id<'_storage'>[] = [];
  for (const file of files) {
    if ((await deleteStoredBlob(ctx, file)) !== null) owed.push(file);
  }
  return owed;
}

/**
 * **Put up a new picture**, in place of the last, which is deleted. Asks the camera's rights again in
 * this transaction: one taken down while its picture was being fetched keeps nothing, and the new file
 * goes too. Returns whether it was kept.
 */
export async function keepPicture(
  ctx: MutationCtx,
  cameraId: Id<'lakeCams'>,
  picture: { fileId: Id<'_storage'>; changedAt?: number },
): Promise<boolean> {
  const camera = await ctx.db.get(cameraId);
  if (camera?.source.kind !== 'still' || cameraStanding(rightsOf(camera)) !== 'play') {
    const owed = await deleteFiles(ctx, [picture.fileId]);
    // Nothing would name the file again, so the whole write fails rather than lose track of it.
    if (owed.length > 0) throw new Error('A picture we may not keep could not be deleted');
    return false;
  }
  const state = await stateOf(ctx, cameraId);
  const old = state?.pictureFileId;
  const owed = await deleteFiles(ctx, [
    ...(state?.filesOwed ?? []),
    ...(old !== undefined && old !== picture.fileId ? [old] : []),
  ]);
  const next = {
    pictureFileId: picture.fileId,
    changedAt: picture.changedAt,
    filesOwed: owed.length > 0 ? owed : undefined,
  };
  if (state === null) await ctx.db.insert('lakeCamStates', { cameraId, ...next });
  else await ctx.db.patch(state._id, next);
  return true;
}

/**
 * **Take a camera's picture and video down.** The file is deleted in this transaction; its address
 * then answers nothing, for anyone who has it. One that storage won't delete leaves every reader at
 * once all the same, and is owed (`filesOwed`) until the checker's retry. What YouTube told us goes
 * too. Keeps when it was last seen.
 * Returns whether every file is gone.
 */
export async function dropPicture(ctx: MutationCtx, cameraId: Id<'lakeCams'>): Promise<boolean> {
  const state = await stateOf(ctx, cameraId);
  if (state === null) return true;
  const owed = await deleteFiles(ctx, [
    ...(state.filesOwed ?? []),
    ...(state.pictureFileId !== undefined ? [state.pictureFileId] : []),
  ]);
  const seen = [state.changedAt, state.confirmedAt, state.lastSeenAt].filter(
    (t): t is number => t !== undefined,
  );
  await ctx.db.replace(state._id, {
    cameraId,
    ...(seen.length > 0 ? { lastSeenAt: Math.max(...seen) } : {}),
    ...(owed.length > 0 ? { filesOwed: owed } : {}),
  });
  return owed.length === 0;
}
