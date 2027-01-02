/**
 * Staff's side of lake cams: adding, placing, taking down, and Machinery's reads
 * (Phase B10). Its functions, by name and shape: `plans/phases/B10-lake-cams.md` §1.4.
 *
 * Every write is `lib/lakeCams/staffWrites.ts`'s, which holds the rules. A refusal is a `ConvexError`
 * in plain words, for a toast.
 */

import {
  CAMERA_HIDDEN_REASONS,
  type CameraKind,
  type CameraPace,
  type CameraShows,
  cameraPace,
  cameraShows,
  cameraStanding,
  cameraUptime,
  checkEveryMs,
  hasUncheckedPlacement,
  isBeingChecked,
  isChecked,
  type LatLng,
  MAX_LAKE_CAMS,
  MAX_LAKE_CAMS_PER_BODY,
  needsALook,
  OWNER_NO_SOURCES,
  SCOPE_ALL,
  shakiestGuess,
  visitEveryMs,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { mutation, type QueryCtx, query } from './_generated/server';
import { cronJobRunsHere } from './cronJobs';
import { requireCapability } from './lib/auth';
import {
  allCams,
  camsOfBody,
  checksOf,
  earlierOf,
  factsFrom,
  mayVisit,
  offTillWeHear,
  rightsOf,
  stateOf,
  visitTogether,
} from './lib/lakeCams/rows';
import {
  addCamera,
  cameraEdits,
  confirmCameraPlacement,
  editCamera,
  hideCamera,
  placeCamera,
  removeCamera,
  restoreCamera,
  sayCameraOff,
  sayCameraOn,
  takeCameraDown,
  unhideCamera,
} from './lib/lakeCams/staffWrites';
import { cameraFields, staffPlacement } from './lib/lakeCams/validators';
import { mapRowFor } from './lib/mapRows';
import { OPEN_FLAG_STATUSES } from './lib/openFlags';
import { runUndo } from './lib/undo';
import { latLng, literals } from './lib/validators';
import { undoWriters } from './undo';

const DAY_MS = 86_400_000;
const cameraId = v.id('lakeCams');
const orNull = {
  point: v.optional(v.union(latLng, v.null())),
  degrees: v.optional(v.union(v.number(), v.null())),
};

// ── Writes ──────────────────────────────────────────────────────────────────────────────────────

/** Add a camera, placed by whoever adds it. Refuses one that's here already, and names it. */
export const add = mutation({
  args: {
    ...cameraFields,
    placement: v.optional(staffPlacement),
  },
  handler: async (ctx, { placement, ...fields }): Promise<{ cameraId: Id<'lakeCams'> }> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    return { cameraId: await addCamera(ctx, actor, fields, placement) };
  },
});

/** Change what staff typed of a camera: what's given, with `null` to clear a field. */
export const edit = mutation({
  args: { cameraId, ...cameraEdits },
  handler: async (ctx, { cameraId, ...edits }): Promise<null> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    await editCamera(ctx, actor, cameraId, edits);
    return null;
  },
});

/** Say where a camera stands, which way it looks and how wide it sees. `null` clears one. */
export const place = mutation({
  args: {
    cameraId,
    point: orNull.point,
    bearingDeg: orNull.degrees,
    widthDeg: orNull.degrees,
  },
  handler: async (ctx, { cameraId, ...to }): Promise<null> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    await placeCamera(ctx, actor, cameraId, to);
    return null;
  },
});

/** *That's right*: the guesses this person saw, confirmed. Refused if one has changed since. */
export const confirmPlacement = mutation({
  args: {
    cameraId,
    saw: v.object({
      point: v.optional(latLng),
      bearingDeg: v.optional(v.number()),
      widthDeg: v.optional(v.number()),
    }),
  },
  handler: async (ctx, { cameraId, saw }): Promise<null> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    await confirmCameraPlacement(ctx, actor, cameraId, saw);
    return null;
  },
});

/** An owner's "no": the picture is deleted now, and the camera stays as a link. */
export const takeDown = mutation({
  args: { cameraId, how: literals(OWNER_NO_SOURCES), note: v.optional(v.string()) },
  handler: async (ctx, { cameraId, how, note }): Promise<{ actionId: Id<'moderationActions'> }> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    return { actionId: await takeCameraDown(ctx, actor, cameraId, { how, note }) };
  },
});

/** Undo a takedown made by mistake: the camera's newest change, or it's refused. */
export const undoTakeDown = mutation({
  args: { actionId: v.id('moderationActions') },
  handler: async (ctx, { actionId }): Promise<null> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    const row = await ctx.db.get(actionId);
    if (row?.action !== 'take_down_lake_cam') {
      throw new ConvexError('That isn’t a camera’s takedown.');
    }
    await runUndo(ctx, actor, actionId, undefined, undoWriters);
    return null;
  },
});

/** The owner said yes: how they told us, and when. */
export const restore = mutation({
  args: { cameraId, ownersYes: v.object({ note: v.string(), at: v.number() }) },
  handler: async (ctx, { cameraId, ownersYes }): Promise<null> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    await restoreCamera(ctx, actor, cameraId, ownersYes);
    return null;
  },
});

/** Hide a camera from skaters completely. Its row stays. */
export const hide = mutation({
  args: { cameraId, reason: literals(CAMERA_HIDDEN_REASONS), note: v.optional(v.string()) },
  handler: async (ctx, { cameraId, reason, note }): Promise<null> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    await hideCamera(ctx, actor, cameraId, { reason, note });
    return null;
  },
});

export const unhide = mutation({
  args: { cameraId },
  handler: async (ctx, { cameraId }): Promise<null> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    await unhideCamera(ctx, actor, cameraId);
    return null;
  },
});

/** A link whose camera staff found dark, and when it last worked if they know. */
export const sayOff = mutation({
  args: { cameraId, lastSeenAt: v.optional(v.number()) },
  handler: async (ctx, { cameraId, lastSeenAt }): Promise<null> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    await sayCameraOff(ctx, actor, cameraId, lastSeenAt);
    return null;
  },
});

export const sayOn = mutation({
  args: { cameraId },
  handler: async (ctx, { cameraId }): Promise<null> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    await sayCameraOn(ctx, actor, cameraId);
    return null;
  },
});

/** Delete a camera that should never have been here, for good. */
export const remove = mutation({
  args: { cameraId },
  handler: async (ctx, { cameraId }): Promise<null> => {
    const actor = await requireCapability(ctx, 'body.cameras');
    await removeCamera(ctx, actor, cameraId);
    return null;
  },
});

// ── Reads ───────────────────────────────────────────────────────────────────────────────────────

/** A camera in staff's list: what skaters see of it now, and whether it needs somebody. */
export interface StaffCamRow {
  _id: Id<'lakeCams'>;
  waterBodyId: Id<'waterBodies'> | null;
  waterBodyName: string | null;
  name: string;
  kind: CameraKind;
  /** What skaters see. Aged on an open page with core's `cameraShowsNow`. */
  shows: CameraShows;
  /** By its own clock. Always `unknown` for YouTube and a link. */
  pace: CameraPace;
  /** Opens in the last seven days, today's so far among them. Never who. */
  opensThisWeek: number;
  openTroubles: number;
  /** Of what skaters say is wrong with it. One that says it's back is `saysBack`. */
  openFlags: number;
  /** It's off, and a skater says it's back. News, and no trouble. */
  saysBack: boolean;
  /** A guess at its place is still to check. */
  notCheckedYet: boolean;
  needsALook: boolean;
  /** Its place as the row has it, a guess or not; `null` with no pin. */
  stands: { point: LatLng; bearingDeg: number | null; widthDeg: number | null } | null;
  /** We may check it, and hold no picture or stream of it yet. */
  unseen: boolean;
}

export interface StaffCamList {
  cams: StaffCamRow[];
  /** Over every camera, whatever the filter. */
  counts: { showing: number; live: number; fresh: number; off: number; notCheckedYet: number };
  /** YouTube searches in the last 24 hours, which share one budget (core's `YOUTUBE_SEARCHES_A_DAY`). */
  youTubeSearchesToday: number;
  servedAt: number;
}

/** What `contentFlags` calls a flag on a camera. */
const CAMERA_FLAG_TARGET = 'lakeCam' as const;
/** The most open flags counted on one camera. */
const FLAGS_COUNTED = 50;

/**
 * Opens by camera over the last seven UTC days, at most seven rows a camera. One lake's are read camera
 * by camera, so an open page doesn't re-run when a skater opens one on another lake.
 */
async function opensThisWeek(
  ctx: QueryCtx,
  cameras: readonly Doc<'lakeCams'>[],
  now: number,
): Promise<(id: Id<'lakeCams'>) => number> {
  const from = Math.floor(now / DAY_MS) * DAY_MS - 6 * DAY_MS;
  const opensOf = ({ _id }: Doc<'lakeCams'>) =>
    ctx.db
      .query('lakeCamOpens')
      .withIndex('by_camera_day', (q) => q.eq('cameraId', _id).gte('day', from))
      .take(7);
  const rows =
    cameras.length <= MAX_LAKE_CAMS_PER_BODY
      ? (await Promise.all(cameras.map(opensOf))).flat()
      : await ctx.db
          .query('lakeCamOpens')
          .withIndex('by_day', (q) => q.gte('day', from))
          .take(MAX_LAKE_CAMS * 7);
  const opens = new Map<Id<'lakeCams'>, number>();
  for (const { cameraId, count } of rows) opens.set(cameraId, (opens.get(cameraId) ?? 0) + count);
  return (id) => opens.get(id) ?? 0;
}

/** A lake's name from its light rows, never the body, which carries its whole outline. */
async function lakeName(ctx: QueryCtx, id: Id<'waterBodies'>): Promise<string | null> {
  const shown = await mapRowFor(ctx, id);
  if (shown !== null) return shown.name;
  const row = await ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', id).eq('scope', SCOPE_ALL))
    .first();
  return row?.name ?? null;
}

/** What's wrong with a camera now. Not asked of one nobody checks. */
const openTroublesOf = (ctx: QueryCtx, id: Id<'lakeCams'>) =>
  ctx.db
    .query('lakeCamTroubles')
    .withIndex('by_camera_ended', (q) => q.eq('cameraId', id).eq('endedAt', undefined))
    .take(50);

async function openFlagsOn(
  ctx: QueryCtx,
  id: Id<'lakeCams'>,
): Promise<Pick<StaffCamRow, 'openFlags' | 'saysBack'>> {
  let openFlags = 0;
  let saysBack = false;
  for (const status of OPEN_FLAG_STATUSES) {
    const rows = await ctx.db
      .query('contentFlags')
      .withIndex('by_target_status_reason', (q) =>
        q.eq('targetType', CAMERA_FLAG_TARGET).eq('targetId', id).eq('status', status),
      )
      // From the last reason back: `its_back` is the first, so however many say that, a complaint is counted.
      .order('desc')
      .take(FLAGS_COUNTED);
    const wrong = rows.filter(({ reason }) => reason !== 'its_back').length;
    openFlags += wrong;
    saysBack ||= rows.length > wrong;
  }
  return { openFlags, saysBack };
}

/**
 * The rows for these cameras, in their order. **Reads nothing the checker writes at every look**
 * (`lakeCamChecks`), so an open page re-runs when something it shows changes and not each time we look.
 */
async function staffRows(
  ctx: QueryCtx,
  cameras: readonly Doc<'lakeCams'>[],
  now: number,
): Promise<StaffCamRow[]> {
  const opens = await opensThisWeek(ctx, cameras, now);
  const names = new Map<Id<'waterBodies'>, Promise<string | null>>();
  const nameOf = (id: Id<'waterBodies'>) => {
    const name = names.get(id) ?? lakeName(ctx, id);
    names.set(id, name);
    return name;
  };
  return Promise.all(
    cameras.map(async (camera) => {
      const { _id, waterBodyId, name, source, pin, direction, width } = camera;
      const state = await stateOf(ctx, _id);
      const shown = cameraStanding(rightsOf(camera)) === 'play';
      const troubles = await openTroublesOf(ctx, _id);
      const { openFlags, saysBack } = await openFlagsOn(ctx, _id);
      const pace: CameraPace =
        shown && source.kind === 'still'
          ? cameraPace(state?.changedAt, state?.usualIntervalMs, now)
          : 'unknown';
      const unchecked = shown && !isChecked(source);
      return {
        _id,
        waterBodyId: waterBodyId ?? null,
        waterBodyName: waterBodyId === undefined ? null : await nameOf(waterBodyId),
        name,
        kind: source.kind,
        shows: cameraShows(await factsFrom(ctx, camera, state, now), now),
        pace,
        opensThisWeek: opens(_id),
        openTroubles: troubles.length,
        openFlags,
        saysBack: saysBack && offTillWeHear(camera),
        notCheckedYet: hasUncheckedPlacement(camera),
        needsALook: needsALook({ openFlags, pace, unchecked, troubles }, now),
        stands:
          pin === undefined
            ? null
            : {
                point: pin.point,
                bearingDeg: direction?.bearingDeg ?? null,
                widthDeg: width?.widthDeg ?? null,
              },
        unseen:
          mayVisit(camera) && state?.pictureFileId === undefined && state?.video === undefined,
      };
    }),
  );
}

const byLake = (a: StaffCamRow, b: StaffCamRow) =>
  (a.waterBodyName ?? '').localeCompare(b.waterBodyName ?? '') || a.name.localeCompare(b.name);
const needingFirst = (a: StaffCamRow, b: StaffCamRow) =>
  Number(b.needsALook) - Number(a.needsALook) || byLake(a, b);

/**
 * The cameras, those needing a look first. `not_checked_yet` is the queue of guesses, the shakiest
 * first; `staff_only` is every one skaters see nothing of.
 */
export const list = query({
  args: { filter: literals(['needs_a_look', 'not_checked_yet', 'all', 'staff_only'] as const) },
  handler: async (ctx, { filter }): Promise<StaffCamList> => {
    await requireCapability(ctx, 'body.read');
    const servedAt = Date.now();
    const cameras = await allCams(ctx);
    const all = await staffRows(ctx, cameras, servedAt);
    const shaky = new Map(cameras.map((c) => [c._id, shakiestGuess(c) ?? 0]));
    const cams = {
      all: () => all.sort(needingFirst),
      needs_a_look: () => all.filter((c) => c.needsALook).sort(byLake),
      staff_only: () => all.filter((c) => c.shows.as === 'hidden').sort(byLake),
      not_checked_yet: () =>
        all
          .filter((c) => c.notCheckedYet)
          .sort((a, b) => (shaky.get(a._id) ?? 0) - (shaky.get(b._id) ?? 0) || byLake(a, b)),
    }[filter]();
    const count = (is: (cam: StaffCamRow) => boolean) => all.filter(is).length;
    const channels = await ctx.db.query('lakeCamChannels').take(MAX_LAKE_CAMS);
    return {
      cams,
      counts: {
        showing: count(({ shows }) => shows.as === 'picture' || shows.as === 'video'),
        live: count(({ shows }) => shows.as === 'video'),
        fresh: count(({ shows }) => shows.as === 'picture' && shows.age === 'fresh'),
        off: count(({ shows }) => shows.as === 'off' && shows.newUntil === undefined),
        notCheckedYet: count((c) => c.notCheckedYet),
      },
      youTubeSearchesToday: channels
        .flatMap((c) => c.searches)
        .filter((at) => servedAt - at < DAY_MS).length,
      servedAt,
    };
  },
});

/** One lake's cameras for its console page, hidden ones too, by name. */
export const listForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }): Promise<{ cams: StaffCamRow[]; servedAt: number }> => {
    await requireCapability(ctx, 'body.read');
    const servedAt = Date.now();
    const cams = await staffRows(ctx, await camsOfBody(ctx, waterBodyId), servedAt);
    return { cams: cams.sort(byLake), servedAt };
  },
});

export interface StaffCam extends StaffCamRow {
  /** The whole row, with who says so for each part of its place. */
  camera: Doc<'lakeCams'>;
  /**
   * The picture we hold, for placing the camera by, also where skaters are shown nothing because its age
   * isn't known (`ageKnown: false`) or it's too old. Never one we may not show: those are deleted.
   */
  storedPicture: { url: string; ageKnown: boolean } | null;
  /** Earlier pictures skaters can go back to now. Always 0 where it's its newest only. */
  earlierPictures: number;
  /** The newest looks, newest last. Empty for YouTube, which keeps no history. */
  recent: Doc<'lakeCamChecks'>['recent'];
  /** Its spells of trouble, newest first. */
  troubles: Pick<Doc<'lakeCamTroubles'>, 'trouble' | 'startedAt' | 'endedAt'>[];
  /** The usual time between its picture's changes, once learned. */
  usualIntervalMs: number | null;
  /** When it was last seen working, or its picture last changed. All staff see of a YouTube camera's past. */
  lastSeenAt: number | null;
  /** When its owner's server was last visited. */
  visitedAt: number | null;
  /** A look is waiting its turn or under way. What it finds is on the row once this is `false`. */
  checking: boolean;
  /** YouTube gave no answer at the last look, then: what the row shows is from before it. */
  noAnswerAt: number | null;
  /** Where its address now sends us for good. Its server's word: shown as text, never followed. */
  movedTo: string | null;
  /** When its server's certificate ends. */
  certificateEndsAt: number | null;
  /** Whether we ever check it: never a link, or one we may not show. */
  canCheck: boolean;
  /** When it may next be checked; `null` is now, where `canCheck`. */
  nextAt: number | null;
  /**
   * Its server keeps telling us no, so the schedule asks it only now and then: how
   * often now, and when next (`null` where the schedule doesn't run). `null` at its own pace.
   */
  turnedAway: { everyMs: number; asksAt: number | null } | null;
  /** The share of the last 30 days it was up. Always `null` for YouTube, and for one nobody checks. */
  uptime: number | null;
  /** The staff its row names: who added it, placed it, took it down. */
  people: { userId: Id<'profiles'>; displayName: string }[];
  servedAt: number;
}

/** The most past spells uptime is worked out from. With more, it isn't said. */
const SPELLS_READ = 1_000;
const SPELLS_SHOWN = 50;

export const get = query({
  args: { cameraId },
  handler: async (ctx, { cameraId }): Promise<StaffCam | null> => {
    await requireCapability(ctx, 'body.read');
    const camera = await ctx.db.get(cameraId);
    if (camera === null) return null;
    const now = Date.now();
    const [row] = (await staffRows(ctx, [camera], now)) as [StaffCamRow];
    const [state, checks] = [await stateOf(ctx, cameraId), await checksOf(ctx, cameraId)];
    const spells = await ctx.db
      .query('lakeCamTroubles')
      .withIndex('by_camera_started', (q) => q.eq('cameraId', cameraId))
      .order('desc')
      .take(SPELLS_READ);
    const seen = [state?.confirmedAt, state?.changedAt, state?.lastSeenAt].filter(
      (at): at is number => at !== undefined,
    );
    const canCheck = mayVisit(camera);
    const youTube = camera.source.kind === 'youtube';
    return {
      ...row,
      camera,
      storedPicture: await storedPicture(ctx, camera, state),
      earlierPictures: (await earlierOf(ctx, camera, now)).length,
      recent: youTube ? [] : (checks?.recent ?? []),
      troubles: spells
        .filter((s) => !youTube || s.endedAt === undefined)
        .slice(0, SPELLS_SHOWN)
        .map(({ trouble, startedAt, endedAt }) => ({
          trouble,
          startedAt,
          ...(endedAt !== undefined ? { endedAt } : {}),
        })),
      usualIntervalMs: youTube ? null : (checks?.usualIntervalMs ?? null),
      lastSeenAt: seen.length > 0 ? Math.min(now, Math.max(...seen)) : null,
      visitedAt: checks?.visitedAt ?? null,
      checking: canCheck && isBeingChecked(checks, now),
      noAnswerAt: checks?.noAnswerAt ?? null,
      movedTo: checks?.movedTo ?? null,
      certificateEndsAt: checks?.certificateEndsAt ?? null,
      canCheck,
      nextAt: canCheck ? (await visitTogether(ctx, camera, now, 'staff')).nextAt : null,
      turnedAway: canCheck ? await slowedFor(ctx, camera, now) : null,
      uptime:
        canCheck && spells.length < SPELLS_READ
          ? cameraUptime(
              { kind: camera.source.kind, createdAt: camera.createdAt },
              spells.filter((s) => s.trouble === 'dark'),
              now,
            )
          : null,
      people: await peopleOn(ctx, camera),
      servedAt: now,
    };
  },
});

async function slowedFor(
  ctx: QueryCtx,
  camera: Doc<'lakeCams'>,
  now: number,
): Promise<StaffCam['turnedAway']> {
  const { rows, turnedAway: times, nextAt } = await visitTogether(ctx, camera, now, 'schedule');
  // A shared visit is made at the pace of whichever camera in it is looked at most often.
  const visited = rows.flatMap(({ c }) => (mayVisit(c) ? [c] : []));
  const everyMs = Math.min(...visited.map((c) => visitEveryMs(c, times)));
  // One looked at once a day anyway can't be slowed down.
  if (everyMs <= Math.min(...visited.map(checkEveryMs))) return null;
  return { everyMs, asksAt: cronJobRunsHere('check lake cams') ? (nextAt ?? now) : null };
}

async function storedPicture(
  ctx: QueryCtx,
  camera: Doc<'lakeCams'>,
  state: Doc<'lakeCamStates'> | null,
): Promise<StaffCam['storedPicture']> {
  if (state?.pictureFileId === undefined || cameraStanding(rightsOf(camera)) !== 'play')
    return null;
  const url = await ctx.storage.getUrl(state.pictureFileId);
  return url === null ? null : { url, ageKnown: state.changedAt !== undefined };
}

async function peopleOn(ctx: QueryCtx, camera: Doc<'lakeCams'>): Promise<StaffCam['people']> {
  const { pin, direction, width, ownerNo, hidden, saidOff, addedByUserId } = camera;
  const ids = new Set([
    addedByUserId,
    ownerNo?.recordedByUserId,
    hidden?.byUserId,
    saidOff?.byUserId,
    ...[pin, direction, width].map((part) =>
      part?.placed.from === 'person' ? part.placed.byUserId : undefined,
    ),
  ]);
  const people: StaffCam['people'] = [];
  for (const id of ids) {
    const person = id === undefined ? null : await ctx.db.get(id);
    if (person !== null) people.push({ userId: person._id, displayName: person.displayName });
  }
  return people;
}
