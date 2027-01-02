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
  RELIST_ALIVE_MS,
  RELIST_ASKED_MS,
  RELIST_QUIET_MS,
  SEARCH_WAIT_MS,
  type Season,
  searchWaitMs,
  seasonStartMs,
  serverFreeAt,
  sharedVisitKey,
  visitHost,
  YOUTUBE_LIST_UNITS_A_DAY,
  YOUTUBE_SEARCHES_A_DAY,
  YOUTUBE_SEARCHES_WITH_STAFF,
  youTubeDataIsDue,
} from '@skating/core';
import { internal } from '../../_generated/api';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../../_generated/server';
import { apiCallDayMs } from '../apiMeter';
import { closeFlagsUnder, openFlagsOn } from '../inboxFlags';
import { mapRowFor } from '../mapRows';
import { deleteStoredBlob } from '../storageBlobs';
import { dropDay, heldDay, isServed, keepForTheDay } from './day';

/** The units spent on YouTube, in `externalApiCalls`. Searches are counted on their channels. */
export const YOUTUBE_PROVIDER = 'youtube';

/** Whether skaters have a day back of this camera: a picture we may show, on a lake they see. */
export async function hasADay(ctx: QueryCtx, camera: Doc<'lakeCams'> | null): Promise<boolean> {
  return (
    camera !== null &&
    camera.source.kind === 'still' &&
    camera.newestOnly !== true &&
    cameraStanding(rightsOf(camera)) === 'play' &&
    camera.waterBodyId !== undefined &&
    (await showsCams(ctx, camera.waterBodyId))
  );
}

/** The earlier pictures skaters may go back to now, oldest first. */
export async function earlierOf(
  ctx: QueryCtx,
  camera: Doc<'lakeCams'> | null,
  now: number,
): Promise<Doc<'lakeCamDay'>[]> {
  if (camera === null || !(await hasADay(ctx, camera))) return [];
  return (await heldDay(ctx, camera._id, now)).filter((row) => isServed(row, now));
}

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
    mayNotFetch: source.kind === 'still' && source.from === 'address' && source.robotsDisallowed,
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
  const { video, confirmedAt, changedAt, lastSeenAt, pictureFileId, firstPictureAt } = state;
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
    ...(pictureFileId !== undefined ? { firstPictureAt } : {}),
    ...(url !== null ? { pictureUrl: url } : {}),
  };
}

/** Whether skaters see a lake's cameras: on the map, and not one that was taken off it. */
export async function showsCams(ctx: QueryCtx, waterBodyId: Id<'waterBodies'>): Promise<boolean> {
  // The map's short row, never the body: a body carries its whole outline.
  const row = await mapRowFor(ctx, waterBodyId);
  return row !== null && row.standing !== 'removed';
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
 * `cameraHoldsLake`, which counts from that season's 1 July whatever day it's asked. A dry run and the
 * console then answer as the July pass will, unless a camera changes first.
 */
export async function camsHoldingLake(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  season: Season,
): Promise<{ holding: number; capped: boolean; keeps: boolean }> {
  const july = seasonStartMs(season);
  const now = Date.now();
  const cams = await ctx.db
    .query('lakeCams')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(HOLDING_CAMS_READ + 1);
  const capped = cams.length > HOLDING_CAMS_READ;
  const holds = await Promise.all(
    cams.slice(0, HOLDING_CAMS_READ).map(async (camera) => {
      const state = await stateOf(ctx, camera._id);
      const { confirmedAt, changedAt, lastSeenAt } = state ?? {};
      const found = { confirmedAt, changedAt, lastSeenAt };
      return cameraHoldsLake({ ...rightsOf(camera), ...found }, july, now);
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
  const inAll = moving === undefined ? (await allCams(ctx)).length : 0;
  const here =
    waterBodyId === undefined
      ? 0
      : (await camsOfBody(ctx, waterBodyId)).filter((c) => c._id !== moving).length;
  return roomRefusal(inAll, here);
}

/** {@link camRoomRefusal} for a caller that has counted: every camera there is, and this lake's. */
export function roomRefusal(inAll: number, onLake: number): string | null {
  if (inAll >= MAX_LAKE_CAMS) {
    return `There are already ${MAX_LAKE_CAMS} cameras, which is the most we keep.`;
  }
  return onLake >= MAX_LAKE_CAMS_PER_BODY
    ? `This lake already has ${onLake} cameras, and the most is ${MAX_LAKE_CAMS_PER_BODY}.`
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
 * both go: one visit an interval, whoever asks (`who` only matters to a server that turns us away). `cameraIds` are the cameras the one visit answers for,
 * which is a road feed's whole network and otherwise just this one. `at` is when to go: later than now
 * when its server was asked moments ago, or is promised to another camera first; more than `patience` from
 * now, it's refused and stays due. Refused for a camera we may not show or may not fetch, whose address is
 * never asked for; `nextAt` is when it may be, or `null` for never.
 */
export async function claimVisit(
  ctx: MutationCtx,
  cameraId: Id<'lakeCams'>,
  now: number,
  who: 'schedule' | 'staff',
  patience = Number.POSITIVE_INFINITY,
): Promise<
  { go: true; cameraIds: Id<'lakeCams'>[]; at: number } | { go: false; nextAt: number | null }
> {
  const camera = await ctx.db.get(cameraId);
  if (camera === null || !mayVisit(camera)) return { go: false, nextAt: null };
  const { rows, nextAt } = await visitTogether(ctx, camera, now, who);
  if (nextAt !== null) return { go: false, nextAt };
  const at = await serverTurn(ctx, camera, now);
  if (at - now > patience) return { go: false, nextAt: at };
  const visited = rows.filter(({ c }) => mayVisit(c));
  for (const { c, checks } of visited) {
    if (checks !== null) await ctx.db.patch(checks._id, { visitedAt: at });
    else {
      await ctx.db.insert('lakeCamChecks', {
        cameraId: c._id,
        visitedAt: at,
        failuresInARow: 0,
        recent: [],
        changes: [],
      });
    }
  }
  return { go: true, cameraIds: visited.map(({ c }) => c._id), at };
}

/**
 * Leave for the one retry of a failed look, at its server's next turn. It's written down as a visit, so the
 * next look is counted from it. `null` when that's more than `patience` away, or we may not ask any more.
 */
export async function claimRetry(
  ctx: MutationCtx,
  cameraId: Id<'lakeCams'>,
  now: number,
  patience: number,
): Promise<number | null> {
  const camera = await ctx.db.get(cameraId);
  const checks = await checksOf(ctx, cameraId);
  if (camera === null || checks === null || !mayVisit(camera)) return null;
  const at = await serverTurn(ctx, camera, now);
  if (at - now > patience) return null;
  await ctx.db.patch(checks._id, { visitedAt: at });
  return at;
}

/** When this camera's server may be asked: whoever asks, two visits to one server are kept apart. */
async function serverTurn(ctx: QueryCtx, camera: Doc<'lakeCams'>, now: number): Promise<number> {
  const host = visitHost(camera.source);
  if (host === null) return now;
  const there = (await allCams(ctx)).filter((c) => visitHost(c.source) === host);
  const checks = await Promise.all(there.map((c) => checksOf(ctx, c._id)));
  return serverFreeAt(
    checks.flatMap((c) => c?.visitedAt ?? []),
    now,
  );
}

/** Whether the checker ever asks after this camera: one we may show, from a source we may fetch. */
export const mayVisit = (camera: Doc<'lakeCams'>): boolean =>
  cameraStanding(rightsOf(camera)) === 'play' && isChecked(camera.source);

/** Whether a camera is off until somebody tells us: shown as off, and one we never check. */
export const offTillWeHear = (camera: Doc<'lakeCams'>): boolean => {
  const standing = cameraStanding(rightsOf(camera));
  return standing === 'link'
    ? camera.saidOff !== undefined
    : standing === 'play' && !mayVisit(camera);
};

/**
 * How often the server of these cameras, which share a visit, has turned us away since it last sent a picture.
 * It sends them while any of them gets one. Otherwise it's the longest run of noes: one added since, or that
 * failed some other way, says nothing of them. A picture of one ends the run of all (`endNoesTogether`).
 */
function timesTurnedAway(rows: readonly (Doc<'lakeCamChecks'> | null)[]): number {
  if (rows.some((checks) => checks?.recent.at(-1)?.ok === true)) return 0;
  return Math.max(0, ...rows.map((checks) => checks?.turnedAway ?? 0));
}

/**
 * A picture of one camera says its server lets us in, for every camera that shares its visit. One that's
 * offline gets none of its own, and would keep an old count for the next "no" to add to.
 */
export async function endNoesTogether(ctx: MutationCtx, camera: Doc<'lakeCams'>): Promise<void> {
  const shared = sharedVisitKey(camera.source);
  if (shared === null) return;
  for (const c of await allCams(ctx)) {
    if (sharedVisitKey(c.source) !== shared) continue;
    const checks = await checksOf(ctx, c._id);
    if (checks?.turnedAway) await ctx.db.patch(checks._id, { turnedAway: undefined });
  }
}

/**
 * The cameras one visit answers for, and when it may next be made: `null` for now. The schedule leaves a
 * server that turns us away alone for longer (core's `visitEveryMs`), and a staff press doesn't.
 */
export async function visitTogether(
  ctx: QueryCtx,
  camera: Doc<'lakeCams'>,
  now: number,
  who: 'schedule' | 'staff',
) {
  const shared = sharedVisitKey(camera.source);
  const together =
    shared === null
      ? [camera]
      : (await allCams(ctx)).filter((c) => sharedVisitKey(c.source) === shared);
  const rows = await Promise.all(
    together.map(async (c) => ({ c, checks: await checksOf(ctx, c._id) })),
  );
  // The last visit to any of them was a visit to them all, even one that has come down since.
  const visits = rows.flatMap(({ checks }) => checks?.visitedAt ?? []);
  const last = visits.length > 0 ? Math.max(...visits) : undefined;
  // Due when any of them is: one that staff look at daily mustn't hold back the rest.
  const turnedAway = timesTurnedAway(
    rows.flatMap(({ c, checks }) => (mayVisit(c) ? [checks] : [])),
  );
  const nexts = rows.flatMap(({ c }) =>
    mayVisit(c) ? [nextVisitAt(last, c, now, who === 'staff' ? 0 : turnedAway) ?? 0] : [],
  );
  const nextAt = Math.min(...nexts);
  return { rows, turnedAway, nextAt: nextAt > now && nexts.length > 0 ? nextAt : null };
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
    nextSearchAt:
      steps || row.nextSearchAt === undefined ? now + searchWaitMs(unsettled) : row.nextSearchAt,
  };
  if (row !== undefined) await ctx.db.patch(row._id, next);
  else await ctx.db.insert('lakeCamChannels', { channelId, ...next });
  return { go: true };
}

/**
 * A stream there just ended, and its camera is owed a search as soon as the hour allows, whether or not
 * the look that saw it gets one.
 */
export async function searchSoon(ctx: MutationCtx, channelId: string): Promise<void> {
  const row = await ctx.db
    .query('lakeCamChannels')
    .withIndex('by_channel', (q) => q.eq('channelId', channelId))
    .unique();
  if (row?.nextSearchAt !== undefined) await ctx.db.patch(row._id, { nextSearchAt: undefined });
}

/**
 * Leave to read one more page of a search, which costs another of the day's. Held to the budget alone: the
 * search it belongs to has had its turn.
 */
export async function claimSearchPage(
  ctx: MutationCtx,
  channelId: string,
  why: 'schedule' | 'newly_down' | 'staff',
  now: number,
): Promise<boolean> {
  const channels = await ctx.db.query('lakeCamChannels').take(MAX_LAKE_CAMS);
  const row = channels.find((c) => c.channelId === channelId);
  const spent = channels.flatMap((c) => c.searches).filter((at) => now - at < DAY_MS).length;
  const budget = why === 'staff' ? YOUTUBE_SEARCHES_WITH_STAFF : YOUTUBE_SEARCHES_A_DAY;
  if (row === undefined || spent >= budget) return false;
  await ctx.db.patch(row._id, { searches: [...row.searches, now] });
  return true;
}

/**
 * **Leave to read a channel's list of videos, taken before it's read.** It costs units, never a search, so
 * it goes first. A stream that just ended, or a staff press, doesn't wait the channel's turn. One reading
 * serves every camera `missing` when it began, so a run of presses makes one (`just_read`).
 */
export async function claimList(
  ctx: MutationCtx,
  channelId: string,
  why: 'schedule' | 'newly_down' | 'staff',
  now: number,
  missing: Id<'lakeCams'>[],
): Promise<'go' | 'wait' | 'just_read'> {
  const row = await ctx.db
    .query('lakeCamChannels')
    .withIndex('by_channel', (q) => q.eq('channelId', channelId))
    .unique();
  if (row?.listedAt !== undefined) {
    const { listedAt, lastList } = row;
    const alive = lastList !== undefined && lastList.at >= listedAt && lastList.live > 0;
    const usual = alive ? RELIST_ALIVE_MS : RELIST_QUIET_MS;
    const forThese = missing.every((id) => row.listedFor?.includes(id));
    if (forThese && now - listedAt < RELIST_ASKED_MS) return 'just_read';
    if (why === 'schedule' && now - listedAt < usual) return 'wait';
  }
  const today = await ctx.db
    .query('externalApiCalls')
    .withIndex('by_provider_day', (q) =>
      q.eq('provider', YOUTUBE_PROVIDER).eq('dayMs', apiCallDayMs(now)),
    )
    .first();
  if ((today?.calls ?? 0) >= YOUTUBE_LIST_UNITS_A_DAY) return 'wait';
  const next = { listedAt: now, listedFor: missing };
  if (row !== null) await ctx.db.patch(row._id, next);
  else await ctx.db.insert('lakeCamChannels', { channelId, searches: [], unsettled: 0, ...next });
  return 'go';
}

/** What a channel's list or search came to. */
export async function keepChannelRead(
  ctx: MutationCtx,
  channelId: string,
  of: 'list' | 'search',
  read: NonNullable<Doc<'lakeCamChannels'>['lastList']>,
): Promise<void> {
  const row = await ctx.db
    .query('lakeCamChannels')
    .withIndex('by_channel', (q) => q.eq('channelId', channelId))
    .unique();
  if (row === null) return;
  await ctx.db.patch(row._id, { [of === 'list' ? 'lastList' : 'lastSearch']: read });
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
export async function deleteFiles(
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
 * **Put up a new picture**, in place of the last, which joins the day back or is deleted. Asks the camera's rights again in
 * this transaction: one taken down while its picture was being fetched keeps nothing, and the new file
 * goes too. Returns whether it was kept.
 */
export async function keepPicture(
  ctx: MutationCtx,
  cameraId: Id<'lakeCams'>,
  /** `firstAt`: when we first got any picture from this address. */
  picture: { fileId: Id<'_storage'>; changedAt?: number; firstAt?: number },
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
  const replaced = old !== undefined && old !== picture.fileId;
  const stays =
    replaced && (await keepForTheDay(ctx, camera, { ...state, fileId: old }, picture.changedAt));
  const owed = await deleteFiles(ctx, [
    ...(state?.filesOwed ?? []),
    ...(replaced && !stays ? [old] : []),
  ]);
  const next = {
    pictureFileId: picture.fileId,
    changedAt: picture.changedAt,
    gotAt: old === picture.fileId ? state?.gotAt : Date.now(),
    firstPictureAt: picture.changedAt === undefined ? picture.firstAt : undefined,
    usualIntervalMs: (await checksOf(ctx, cameraId))?.usualIntervalMs,
    filesOwed: owed.length > 0 ? owed : undefined,
  };
  if (state === null) await ctx.db.insert('lakeCamStates', { cameraId, ...next });
  else await ctx.db.patch(state._id, next);
  return true;
}

/**
 * **Take a camera's pictures and video down**, its day back with the newest. Every file is deleted in this
 * transaction; its address then answers nothing, for anyone who has it. One that storage won't delete
 * leaves every reader at once all the same, and is owed (`filesOwed`, {@link dropDay}) until a retry. What YouTube told us goes
 * too, and the map's word that it's on (`onSince`). Keeps when it was last seen.
 * Returns whether every file is gone.
 */
export async function dropPicture(ctx: MutationCtx, cameraId: Id<'lakeCams'>): Promise<boolean> {
  const camera = await ctx.db.get(cameraId);
  if (camera?.onSince !== undefined) await ctx.db.patch(cameraId, { onSince: undefined });
  const state = await stateOf(ctx, cameraId);
  const dayGone = await dropDay(ctx, cameraId);
  if (state === null) return dayGone;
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
  return owed.length === 0 && dayGone;
}

/** How long after a deletion storage refused we ask it again. */
const OWED_AGAIN_MS = [10, 60, 6 * 60].map((minutes) => minutes * 60_000);

/** Why {@link deleteCamera} kept a camera, in words for whoever asked: it’s being fetched. */
export class PictureInTheWay extends Error {}

/**
 * **Delete a camera for good**, and remember that it was (`lakeCamsGone`), so a later load
 * can't bring it back. Its pictures go with it. One that storage won't delete is never served again, and
 * its row stays behind to find it by: the day's for the hourly cleanup, the newest's for `gone.ts`.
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
  const checks = await checksOf(ctx, cameraId);
  // Its row is what finds a file left behind by a run that was cut off.
  if ((checks?.storing ?? []).length > 0) {
    throw new PictureInTheWay(
      'Its picture is being fetched right now, so the camera is still here. Try again in a minute.',
    );
  }
  if (!(await dropPicture(ctx, cameraId))) {
    // No row of it is left for a look to try again from, and the daily pass could be a day away.
    for (const ms of OWED_AGAIN_MS) {
      await ctx.scheduler.runAfter(ms, internal.lakeCamsChecker.eraseGone, {});
    }
  }
  const left = await stateOf(ctx, cameraId);
  const state = left?.filesOwed === undefined ? left : null;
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
