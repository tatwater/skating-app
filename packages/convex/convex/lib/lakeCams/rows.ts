/**
 * The lake cams' rows as every builder reads and writes them: a camera's facts for core's
 * `cameraShows`, the caps, and the one way a kept picture is put up or taken down.
 */

import {
  type CameraFound,
  type CameraRights,
  cameraHoldsLake,
  cameraStanding,
  isChecked,
  MAX_LAKE_CAMS,
  MAX_LAKE_CAMS_PER_BODY,
  nextVisitAt,
  pictureAge,
  SEARCH_WAIT_MS,
  type Season,
  searchWaitMs,
  seasonStartMs,
  sharedVisitKey,
  YOUTUBE_SEARCHES_A_DAY,
  YOUTUBE_SEARCHES_WITH_STAFF,
  youTubeDataIsDue,
} from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../../_generated/server';
import { closeFlagsUnder, openFlagsOn } from '../inboxFlags';
import { deleteStoredBlob } from '../storageBlobs';

/** What `cameraStanding` and `cameraMark` ask of a row. */
export function rightsOf(
  camera: Pick<
    Doc<'lakeCams'>,
    | 'source'
    | 'waterBodyId'
    | 'pageUrl'
    | 'noLink'
    | 'permission'
    | 'ownerNo'
    | 'hidden'
    | 'saidOff'
    | 'onSince'
  >,
): CameraRights & { onSince?: number } {
  const { source, waterBodyId, pageUrl, noLink, permission, ownerNo, hidden, saidOff, onSince } =
    camera;
  return {
    kind: source.kind,
    waterBodyId,
    pageUrl,
    noLink,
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
  return factsFrom(ctx, camera, await stateOf(ctx, camera._id), now);
}

/** {@link factsOf} for a caller that has read the camera's state. */
export async function factsFrom(
  ctx: QueryCtx,
  camera: Doc<'lakeCams'>,
  state: Doc<'lakeCamStates'> | null,
  now: number,
): Promise<CameraRights & CameraFound> {
  const rights = rightsOf(camera);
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

/**
 * The most cameras the rollover reads for one lake, each with its state: twice what staff may add, for a
 * lake that took in another's. Past it the lake is kept, as one with too many put-ins to read is.
 */
export const HOLDING_CAMS_READ = 2 * MAX_LAKE_CAMS_PER_BODY;

/**
 * **The cameras that keep this lake active at the rollover into `season`** (D740): core's
 * `cameraHoldsLake`, asked as of that 1 July when it's still ahead. A dry run and the console then
 * answer as the July pass will, unless a camera changes first.
 */
export async function camsHoldingLake(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  season: Season,
): Promise<{ holding: number; capped: boolean; keeps: boolean }> {
  const at = Math.max(Date.now(), seasonStartMs(season));
  const cams = await ctx.db
    .query('lakeCams')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(HOLDING_CAMS_READ + 1);
  const capped = cams.length > HOLDING_CAMS_READ;
  const holds = await Promise.all(
    cams.slice(0, HOLDING_CAMS_READ).map(async (camera) => {
      const state = await stateOf(ctx, camera._id);
      const { confirmedAt, changedAt, lastSeenAt } = state ?? {};
      return cameraHoldsLake({ ...rightsOf(camera), confirmedAt, changedAt, lastSeenAt }, at);
    }),
  );
  const holding = holds.filter(Boolean).length;
  return { holding, capped, keeps: holding > 0 || capped };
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
 * both go: one visit an interval, whoever asks. `cameraIds` are the cameras the one visit answers for,
 * which is a road feed's whole network and otherwise just this one. Refused for a camera we may not show
 * or may not fetch, whose address is never asked for; `nextAt` is when it may be, or `null` for never.
 */
export async function claimVisit(
  ctx: MutationCtx,
  cameraId: Id<'lakeCams'>,
  now: number,
): Promise<{ go: true; cameraIds: Id<'lakeCams'>[] } | { go: false; nextAt: number | null }> {
  const camera = await ctx.db.get(cameraId);
  if (camera === null || !mayVisit(camera)) return { go: false, nextAt: null };
  const { rows, nextAt } = await visitTogether(ctx, camera, now);
  if (nextAt !== null) return { go: false, nextAt };
  for (const { c, checks } of rows) {
    if (checks !== null) await ctx.db.patch(checks._id, { visitedAt: now });
    else {
      await ctx.db.insert('lakeCamChecks', {
        cameraId: c._id,
        visitedAt: now,
        failuresInARow: 0,
        recent: [],
        changes: [],
      });
    }
  }
  return { go: true, cameraIds: rows.map(({ c }) => c._id) };
}

/** Whether the checker ever asks after this camera: one we may show, from a source we may fetch. */
export const mayVisit = (camera: Doc<'lakeCams'>): boolean =>
  cameraStanding(rightsOf(camera)) === 'play' && isChecked(camera.source);

/** The cameras one visit answers for, and when it may next be made: `null` for now. */
export async function visitTogether(ctx: QueryCtx, camera: Doc<'lakeCams'>, now: number) {
  const shared = sharedVisitKey(camera.source);
  const together =
    shared === null
      ? [camera]
      : (await allCams(ctx)).filter((c) => mayVisit(c) && sharedVisitKey(c.source) === shared);
  const rows = await Promise.all(
    together.map(async (c) => ({ c, checks: await checksOf(ctx, c._id) })),
  );
  // The last visit to any of them was a visit to them all.
  const visits = rows.flatMap(({ checks }) => checks?.visitedAt ?? []);
  const last = visits.length > 0 ? Math.max(...visits) : undefined;
  return { rows, nextAt: nextVisitAt(last, camera, now) };
}

const DAY_MS = 86_400_000;

/**
 * **Leave to search YouTube for a channel's live streams, taken before the search.** Every channel's
 * searches in the last 24 hours share one budget, and a channel that stays dark waits longer each time.
 * Counted as unsettled until {@link settleSearch} says otherwise.
 *
 * `newly_down` (another camera there just went down) and `staff` (a press) don't wait their turn, and
 * leave the steps where they were, but never come within an hour of the channel's last search. Only
 * `staff` may use the part of the budget kept for it.
 */
export async function claimSearch(
  ctx: MutationCtx,
  channelId: string,
  why: 'schedule' | 'newly_down' | 'staff',
  now: number,
): Promise<{ go: true } | { go: false; nextAt: number }> {
  const channels = await ctx.db.query('lakeCamChannels').take(MAX_LAKE_CAMS);
  const row = channels.find((c) => c.channelId === channelId);
  const recent = (searches: readonly number[]) => searches.filter((at) => now - at < DAY_MS);
  const ownSearches = recent(row?.searches ?? []);
  const soonest = ownSearches.length > 0 ? Math.max(...ownSearches) + SEARCH_WAIT_MS : now;
  const nextAt = why === 'schedule' ? Math.max(soonest, row?.nextSearchAt ?? now) : soonest;
  if (now < nextAt) return { go: false, nextAt };
  const spent = channels.flatMap((c) => recent(c.searches)).sort((a, b) => a - b);
  const budget = why === 'staff' ? YOUTUBE_SEARCHES_WITH_STAFF : YOUTUBE_SEARCHES_A_DAY;
  if (spent.length >= budget) {
    // When enough of them are a day old for one more.
    return { go: false, nextAt: (spent[spent.length - budget] as number) + DAY_MS };
  }
  const steps = why === 'schedule' || row === undefined || row.unsettled === 0;
  const unsettled = (row?.unsettled ?? 0) + (steps ? 1 : 0);
  const next = {
    searches: [...ownSearches, now],
    unsettled,
    nextSearchAt: steps ? now + searchWaitMs(unsettled) : row?.nextSearchAt,
  };
  if (row !== undefined) await ctx.db.patch(row._id, next);
  else await ctx.db.insert('lakeCamChannels', { channelId, ...next });
  return { go: true };
}

/** A search found every camera it was for: the channel's wait starts over. */
export async function settleSearch(ctx: MutationCtx, channelId: string): Promise<void> {
  const row = await ctx.db
    .query('lakeCamChannels')
    .withIndex('by_channel', (q) => q.eq('channelId', channelId))
    .unique();
  if (row !== null) await ctx.db.patch(row._id, { unsettled: 0, nextSearchAt: undefined });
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
    usualIntervalMs: (await checksOf(ctx, cameraId))?.usualIntervalMs,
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

/**
 * **Delete a camera for good**, and remember that it was (`lakeCamsGone`), so a later load
 * can't bring it back. Its picture goes first: one that storage won't delete stops the whole thing.
 * For a row that should never have been here; an owner's "no" or a hidden camera keeps its row.
 *
 * **Every open flag on it closes as handled**, so nobody is left with one that points at nothing: the
 * remover's own too, since that's the camera going and no ruling of theirs on it. An owner's support
 * ticket stays open: somebody is waiting for an answer.
 */
export async function deleteCamera(
  ctx: MutationCtx,
  cameraId: Id<'lakeCams'>,
  byUserId: Id<'profiles'>,
  now: number,
): Promise<void> {
  const camera = await ctx.db.get(cameraId);
  if (camera === null) return;
  if (!(await dropPicture(ctx, cameraId))) {
    throw new Error('Its picture could not be deleted, so the camera was kept');
  }
  const state = await stateOf(ctx, cameraId);
  const checks = await checksOf(ctx, cameraId);
  // The day counts and old spells past these bounds are left: they name nobody, and no read finds them.
  const troubles = await ctx.db
    .query('lakeCamTroubles')
    .withIndex('by_camera_started', (q) => q.eq('cameraId', cameraId))
    .take(1_000);
  const opens = await ctx.db
    .query('lakeCamOpens')
    .withIndex('by_camera_day', (q) => q.eq('cameraId', cameraId))
    .take(1_000);
  for (const row of [state, checks, ...troubles, ...opens]) {
    if (row !== null) await ctx.db.delete(row._id);
  }
  const { key, sourceKey, name: cameraName } = camera;
  const actor = await ctx.db.get(byUserId);
  const flags = await openFlagsOn(ctx, 'lakeCam', cameraId);
  if (actor !== null && flags.length > 0) {
    await closeFlagsUnder(ctx, actor, flags, {
      resolution: 'actioned',
      decision: 'removed',
      reason: 'The camera was removed',
      defaulted: false,
      now,
    });
  }
  await ctx.db.insert('lakeCamsGone', {
    key,
    sourceKey,
    cameraName,
    at: now,
    byUserId,
  });
  await ctx.db.delete(cameraId);
}
