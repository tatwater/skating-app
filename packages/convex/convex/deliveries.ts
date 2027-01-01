/**
 * **A watch maker's deliveries** (B09 §4): what becomes of each activity a maker's server sends.
 *
 * The provider-neutral half: a maker's adapter (`lib/watchAdapters`) reads an activity and maps it onto
 * core's `DeliveredActivity`, and the route it came in by (`lib/watchNotifyRoute`) calls
 * {@link receiveDelivery} from the same action. Everything after that is here, for every maker alike.
 *
 * **Filtered in memory, before any write** (B09 §2.1 item 5, §4.1). The person, the key, the season
 * window and the two on-water tests are asked in one query that is handed 24 sampled points, never
 * the track; anything refused is dropped there, and nothing about it is stored, scheduled or logged
 * but its outcome's word. Only a kept skate reaches a mutation, and no scheduled job is ever handed
 * a point, a time or a device. Two tests read the one lookup of the samples:
 *
 * - **near a listed lake** decides whether the person is invited at all;
 * - **on the ice** (enough samples inside an outline itself) decides whether a track is kept. An
 *   activity that only passed near a lake keeps no points: the lake, its start and end, the device.
 *
 * **Every way a held skate goes** deletes it through `lib/deliveredSkates`, with its leftovers: the
 * hourly expiry at 14 days, a disconnect, the maker letting go, losing the dedup, its report erased.
 * Dismissing an invitation deletes nothing (the founder's answer 4).
 */

import {
  ACTIVITY_DEDUP_START_WINDOW_MS,
  ACTIVITY_PROVIDERS,
  activitiesMatch,
  archiveSeasonAt,
  cleanDeviceModel,
  compareHeldSkates,
  DELIVERY_KEEP,
  type DeliveredActivity,
  type DeliveredPoint,
  type DeliveryOutcome,
  deliveryShapeRefusal,
  deviceCredit,
  freshnessRefusal,
  heldSkateState,
  isAccountBoundTrackProvider,
  isMinor,
  isWatchMaker,
  NOTIFICATIONS_INVITE_JOB,
  onWaterVerdict,
  parseGpx,
  type SampleHit,
  samplePath,
  seasonWindowHolds,
  thinTimedTrack,
  type WatchMakerId,
} from '@skating/core';
import { ConvexError, getDocumentSize, v } from 'convex/values';
import type { LineString } from 'geojson';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type QueryCtx,
  query,
} from './_generated/server';
import { addToTickRun } from './cronRuns';
import { bayStampFor, MAX_TRACK_POINTS, toDedupActivity, trackRefusal } from './gpsActivities';
import { scheduleLetGo } from './lib/activityConnections';
import { getCurrentProfile } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { deleteDeliveredSkate } from './lib/deliveredSkates';
import { isDev } from './lib/deployment';
import { ACCOUNT_BOUND_TRACK_PROVIDERS } from './lib/enums';
import { isListed } from './lib/listing';
import { classifyTrackSamples, rankSampleBodies } from './lib/trackBodies';
import { literals } from './lib/validators';

const maker = literals(ACCOUNT_BOUND_TRACK_PROVIDERS);
const sample = v.object({ lat: v.number(), lng: v.number() });
const lineString = v.object({
  type: v.literal('LineString'),
  coordinates: v.array(v.array(v.number())),
});

/** Whether a person can post a report right now: what a delivery is for (the founder's answer 6). */
function canPostNow(profile: Doc<'profiles'> | null, now: number): profile is Doc<'profiles'> {
  return (
    profile !== null &&
    profile.status === 'active' &&
    profile.deletionRequestedAt === undefined &&
    !isMinor(profile.dateOfBirth, now) &&
    profile.canPostReports !== false
  );
}

/** Their connection to this maker, found by the maker's id for them. */
function connectionOf(ctx: QueryCtx, provider: WatchMakerId, externalUserId: string) {
  return ctx.db
    .query('activityConnections')
    .withIndex('by_provider_external', (q) =>
      q.eq('provider', provider).eq('externalUserId', externalUserId),
    )
    .first();
}

function existingCopy(ctx: QueryCtx, provider: WatchMakerId, providerActivityId: string) {
  return ctx.db
    .query('gpsActivities')
    .withIndex('by_provider_activity', (q) =>
      q.eq('provider', provider).eq('providerActivityId', providerActivityId),
    )
    .first();
}

/** One line, the maker and the outcome's word: never a person, a place, a time or a device. */
function logged(provider: string, outcome: DeliveryOutcome): DeliveryOutcome {
  console.log(`deliveries: ${provider} ${outcome}`);
  return outcome;
}

/**
 * **Receive one delivered activity** (B09 §4.1), from inside the action that received or fetched
 * it. Answers what became of it. Never throws for anything about the activity itself: a malformed
 * one is `invalid`, and the adapter answers the maker as its own rules say.
 */
export async function receiveDelivery(
  ctx: ActionCtx,
  activity: DeliveredActivity,
  opts: { ignoreSeason?: boolean } = {},
): Promise<DeliveryOutcome> {
  if (!isWatchMaker(activity.provider)) return logged(activity.provider, 'invalid');
  const provider = activity.provider;
  const now = Date.now();
  if (deliveryShapeRefusal(activity, now) !== null) return logged(provider, 'invalid');
  // Past the seven days a report can be about (D199): it could only ever be held for nothing.
  if (freshnessRefusal(activity.endTime, now) === 'too_old') return logged(provider, 'tooOld');
  const line: LineString = {
    type: 'LineString',
    coordinates: activity.points.map((p) => [p.lng, p.lat]),
  };
  const check = await ctx.runQuery(internal.deliveries.arrivalCheck, {
    provider,
    externalUserId: activity.externalUserId,
    providerActivityId: activity.providerActivityId,
    startTime: activity.startTime,
    samples: samplePath(line, DELIVERY_KEEP.sampleCount),
    ...(opts.ignoreSeason === true ? { ignoreSeason: true } : {}),
  });
  if (check.outcome !== 'kept' && check.outcome !== 'keptNearOnly') {
    return logged(provider, check.outcome);
  }
  const track = check.outcome === 'kept' ? timedTrack(activity.points) : null;
  const stored = await ctx.runMutation(internal.deliveries.storeDelivery, {
    provider,
    externalUserId: activity.externalUserId,
    providerActivityId: activity.providerActivityId,
    startTime: activity.startTime,
    endTime: activity.endTime,
    ...(activity.elapsedSeconds !== undefined ? { elapsedSeconds: activity.elapsedSeconds } : {}),
    ...(activity.deviceModel !== undefined ? { deviceModel: activity.deviceModel } : {}),
    waterBodyIds: check.waterBodyIds,
    ...(track !== null ? { track } : {}),
  });
  return logged(provider, stored);
}

/** The kept track, thinned to what a row can hold, its times one-to-one with its points. */
function timedTrack(points: readonly DeliveredPoint[]): { path: LineString; times: number[] } {
  const thin = thinTimedTrack(points, MAX_TRACK_POINTS);
  return {
    path: {
      type: 'LineString',
      coordinates: thin.map((p) => (p.ele !== undefined ? [p.lng, p.lat, p.ele] : [p.lng, p.lat])),
    },
    times: thin.map((p) => p.t),
  };
}

/** What the arrival check answers: a refusal's word, or what to keep. */
type ArrivalCheck =
  | { outcome: Exclude<DeliveryOutcome, 'kept' | 'keptNearOnly'> }
  | { outcome: 'kept' | 'keptNearOnly'; waterBodyIds: Id<'waterBodies'>[] };

/**
 * Internal: **the arrival's questions, in one read** (B09 §4.1, steps 2 to 5), cheapest first: the
 * person, the key, the season window, then the samples' lakes. Handed the samples, never the track.
 */
export const arrivalCheck = internalQuery({
  args: {
    provider: maker,
    externalUserId: v.string(),
    providerActivityId: v.string(),
    startTime: v.number(),
    samples: v.array(sample),
    /** Only `deliverFromGpx` on dev, for the months the window is shut. */
    ignoreSeason: v.optional(v.literal(true)),
  },
  handler: async (ctx, args): Promise<ArrivalCheck> => {
    // Skipping the window is dev's door only, whoever passes it.
    if (args.ignoreSeason === true) assertDev();
    const now = Date.now();
    const connection = await connectionOf(ctx, args.provider, args.externalUserId);
    if (connection === null) return { outcome: 'unknownPerson' };
    if (!canPostNow(await ctx.db.get(connection.userId), now)) return { outcome: 'cannotPost' };
    if (await existingCopy(ctx, args.provider, args.providerActivityId)) {
      return { outcome: 'duplicate' };
    }
    if (args.ignoreSeason !== true) {
      const season = await ctx.db
        .query('imageryIngestSeasons')
        .withIndex('by_season', (q) => q.eq('season', archiveSeasonAt(args.startTime)))
        .first();
      if (!seasonWindowHolds(season, args.startTime)) return { outcome: 'outOfSeason' };
    }
    const classes = await classifyTrackSamples(ctx, args.samples);
    const hits: SampleHit[] = classes.map((c) =>
      c === null
        ? 'unknown'
        : c.inside.length > 0
          ? 'inside'
          : !c.complete
            ? 'unknown'
            : c.near !== null
              ? 'near'
              : 'off',
    );
    const verdict = onWaterVerdict(hits);
    if (verdict === 'off') return { outcome: 'offWater' };
    // The lake is the generous resolver's, the one a recording's is: where most samples were near.
    const { all } = rankSampleBodies(
      classes.map((c) =>
        c === null ? null : c.inside.length > 0 ? c.inside : c.near !== null ? [c.near] : [],
      ),
    );
    return { outcome: verdict === 'track' ? 'kept' : 'keptNearOnly', waterBodyIds: all };
  },
});

/**
 * Internal: **store a kept delivery** (B09 §4.1 step 6, §4.2). Asks again what can change while the
 * action works (the connection, the person, the key, the lake still listed), then writes the row,
 * `pending` for the invitation, and its times when a track was kept.
 */
export const storeDelivery = internalMutation({
  args: {
    provider: maker,
    externalUserId: v.string(),
    providerActivityId: v.string(),
    startTime: v.number(),
    endTime: v.number(),
    elapsedSeconds: v.optional(v.number()),
    deviceModel: v.optional(v.string()),
    /** Primary first. */
    waterBodyIds: v.array(v.id('waterBodies')),
    /** Only for a skate on the ice: the track and a time per point. */
    track: v.optional(v.object({ path: lineString, times: v.array(v.number()) })),
  },
  handler: async (ctx, args): Promise<DeliveryOutcome> => {
    const now = Date.now();
    const connection = await connectionOf(ctx, args.provider, args.externalUserId);
    if (connection === null) return 'unknownPerson';
    if (!canPostNow(await ctx.db.get(connection.userId), now)) return 'cannotPost';
    if (await existingCopy(ctx, args.provider, args.providerActivityId)) return 'duplicate';
    // A lake merged away since the check is its survivor; one no longer listed holds nothing.
    const bodies: Id<'waterBodies'>[] = [];
    // One that only passed near keeps its one lake (the privacy notice's "the lake").
    for (const id of args.track === undefined ? args.waterBodyIds.slice(0, 1) : args.waterBodyIds) {
      const body = await resolveSurvivor(ctx, id);
      if (body && isListed(body) && !bodies.includes(body._id)) bodies.push(body._id);
    }
    const primary = bodies[0];
    if (primary === undefined) return 'offWater';
    const track = args.track;
    if (track !== undefined) {
      const refused = trackRefusal({
        path: track.path,
        startTime: args.startTime,
        endTime: args.endTime,
      });
      if (refused !== null || track.times.length !== track.path.coordinates.length)
        return 'invalid';
    }
    const bays =
      track !== undefined ? await bayStampFor(ctx, primary, track.path as LineString) : undefined;
    const device = cleanDeviceModel(args.deviceModel);
    const activityId = await ctx.db.insert('gpsActivities', {
      userId: connection.userId,
      provider: args.provider,
      providerActivityId: args.providerActivityId,
      // The maker's activity type is never stored: nothing reads it (B09 §4.2).
      sportType: 'IceSkate',
      startTime: args.startTime,
      endTime: args.endTime,
      // Moving time is a fact about the route: kept only with one.
      ...(track !== undefined && args.elapsedSeconds !== undefined
        ? { elapsedSeconds: args.elapsedSeconds }
        : {}),
      ...(track !== undefined ? { path: track.path } : {}),
      waterBodyId: primary,
      ...(bodies.length > 1 ? { waterBodyIds: bodies } : {}),
      ...(bays?.subAreaId !== undefined ? { subAreaId: bays.subAreaId } : {}),
      ...(bays?.subAreaIds !== undefined ? { subAreaIds: bays.subAreaIds } : {}),
      ...(bays?.leftSubArea !== undefined ? { leftSubArea: bays.leftSubArea } : {}),
      ...(device !== undefined ? { deviceModel: device } : {}),
      promptState: 'pending',
      detectedAt: now,
    });
    if (track !== undefined) {
      await ctx.db.insert('heldTrackTimes', {
        activityId,
        userId: connection.userId,
        times: track.times,
      });
      // The invitation's map (B09 §5.2), drawn now so it's there when the invitation goes a quarter
      // of an hour on. Handed the skate's id alone; an invitation that goes first goes without it.
      await ctx.scheduler.runAfter(0, internal.mapImages.drawInviteMap, { activityId });
    }
    // Not standing evidence for a dormant lake, unlike our own recordings: a held skate is used to
    // invite its owner to report, and for nothing else. A posted report is the evidence.
    return track !== undefined ? 'kept' : 'keptNearOnly';
  },
});

// ── Every way a held skate goes (B09 §4.3) ─────────────────────────────────────────────────────

/**
 * **Held skates a pass deletes at most**, the expiry's and a disconnect's alike; each continues
 * itself past a full pass. A kept track's row is ~240 KB at its 8,192 points and its times ~75 KB,
 * and one delete reads, at its worst, the row in the pass's range, the row again as it goes, its
 * times twice, and the twelve rows around its start that might point at it
 * (`lib/deliveredSkates`): about 3.6 MB. Three stay inside the 12 MiB a transaction here allows
 * itself (`lib/readBudget`'s `TX_BUDGET`) when every one of them is one person's at the window's
 * worst. Ten, as first built, read past the 16 MiB limit on a throwaway local backend once one
 * person had thirteen full tracks starting within ten minutes, and the expiry would then have
 * stopped for everyone (B09 §20).
 */
export const HELD_DELETE_BATCH = 3;
/** The states an unposted skate can be in. `converted` is always linked, so never unposted. */
const UNPOSTED_STATES = ['pending', 'prompted', 'dismissed'] as const;

/**
 * Internal: **the 14 days** (the founder's answer 2), handed out by the invitation sweep's tick
 * (`skateInvitations.sweepSkateInvitations`, every five minutes) in a transaction of its own, and
 * adding what it deleted to that tick's run (`tickAt`, carried by each continuation). Every maker's skate
 * that hasn't been posted and arrived 14 days ago or more is deleted, with its leftovers. A skate a
 * report took (`converted`) is never in the range; one that kept a report's link while losing the
 * dedup is `converted` too.
 */
export const expireHeld = internalMutation({
  args: { now: v.optional(v.number()), tickAt: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ expired: number; healed: number; more: boolean }> => {
    const before = (args.now ?? Date.now()) - DELIVERY_KEEP.keepMs;
    let expired = 0;
    let healed = 0;
    let more = false;
    for (const provider of ACCOUNT_BOUND_TRACK_PROVIDERS) {
      for (const state of UNPOSTED_STATES) {
        const room = HELD_DELETE_BATCH - expired - healed;
        if (room <= 0) {
          more = true;
          break;
        }
        const rows = await ctx.db
          .query('gpsActivities')
          .withIndex('by_provider_prompt_detected', (q) =>
            q.eq('provider', provider).eq('promptState', state).lte('detectedAt', before),
          )
          .take(room);
        for (const row of rows) {
          // A posted skate in an unposted state (an older write) is put right, so it leaves the range
          // rather than sitting at its front for ever.
          if (row.linkedReportId !== undefined) {
            await ctx.db.patch(row._id, { promptState: 'converted' });
            healed++;
          } else {
            await deleteDeliveredSkate(ctx, row);
            expired++;
          }
        }
        if (rows.length === room) more = true;
      }
    }
    if (more) {
      await ctx.scheduler.runAfter(0, internal.deliveries.expireHeld, {
        ...(args.now !== undefined ? { now: args.now } : {}),
        ...(args.tickAt !== undefined ? { tickAt: args.tickAt } : {}),
      });
    }
    if (expired > 0) {
      console.log(`deliveries.expireHeld: ${expired} deleted`);
      // The tick's run. Never its day: the day counter's `expired` is the queue's rows let go.
      if (args.tickAt !== undefined) {
        await addToTickRun(
          ctx,
          NOTIFICATIONS_INVITE_JOB,
          args.tickAt,
          { expired },
          { exact: true },
        );
      }
    }
    return { expired, healed, more };
  },
});

/**
 * Internal: **a disconnect, or the maker letting go** (B09 §4.3): every one of the person's skates
 * from this maker that isn't on a posted report is deleted. Posted ones stay with their reports.
 * Walks the person's rows a page a pass, continuing itself.
 *
 * Only skates that arrived (`detectedAt`, Gli's own clock) before `arrivedBefore`, the moment the
 * drop was asked for: a reconnect schedules this for the account it let go, and the new account's
 * deliveries can land while the passes run. A skate stored in that same millisecond stays, and the
 * expiry takes it at 14 days.
 */
export const dropUnposted = internalMutation({
  args: {
    userId: v.id('profiles'),
    provider: maker,
    arrivedBefore: v.number(),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ deleted: number }> => {
    const page = await ctx.db
      .query('gpsActivities')
      .withIndex('by_user_provider_start', (q) =>
        q.eq('userId', args.userId).eq('provider', args.provider),
      )
      .paginate({ cursor: args.cursor ?? null, numItems: HELD_DELETE_BATCH });
    let deleted = 0;
    for (const row of page.page) {
      if (row.linkedReportId !== undefined || row.detectedAt >= args.arrivedBefore) continue;
      await deleteDeliveredSkate(ctx, row);
      deleted++;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.deliveries.dropUnposted, {
        userId: args.userId,
        provider: args.provider,
        arrivedBefore: args.arrivedBefore,
        cursor: page.continueCursor,
      });
    }
    return { deleted };
  },
});

/**
 * Internal: **one delivered skate, gone** (B09 §4.3), for a path that can't afford the delete in
 * its own write: a report's erasure unlinks the skate in its tick and schedules this. Asks again, so
 * a skate linked to another report since is kept.
 */
export const dropDeliveredSkate = internalMutation({
  args: { activityId: v.id('gpsActivities') },
  handler: async (ctx, { activityId }): Promise<boolean> => {
    const row = await ctx.db.get(activityId);
    if (row === null || !isWatchMaker(row.provider) || row.linkedReportId !== undefined) {
      return false;
    }
    await deleteDeliveredSkate(ctx, row);
    return true;
  },
});

/** A person's bell rows a pass reads, newest first. */
const BELL_PAGE = 200;

/**
 * Internal: **the bell rows naming a deleted skate** (B09 §4.3): deleted, so nothing reads *Add a
 * report?* about a skate that's gone; or, for one that lost the dedup, handed to the copy that
 * stayed, so the bell still opens the skate. Reads the person's rows newest first, back to when the
 * skate arrived (nothing older can name it), a page a pass.
 */
export const dropBellRows = internalMutation({
  args: {
    userId: v.id('profiles'),
    activityId: v.id('gpsActivities'),
    since: v.number(),
    handTo: v.optional(v.id('gpsActivities')),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ changed: number }> => {
    const page = await ctx.db
      .query('notifications')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .order('desc')
      .paginate({ cursor: args.cursor ?? null, numItems: BELL_PAGE });
    let changed = 0;
    let reachedOlder = false;
    for (const row of page.page) {
      if (row._creationTime < args.since) {
        reachedOlder = true;
        break;
      }
      const payload = row.payload as { activityId?: unknown } | null;
      if (row.type !== 'activity_detected' || payload?.activityId !== args.activityId) continue;
      if (args.handTo !== undefined) {
        // What it said about this skate (its device, its end, kept without a track) isn't true of
        // the copy that stayed: the row reads as that copy's from here.
        const {
          credit: _credit,
          endTime: _endTime,
          nearOnly: _nearOnly,
          ...rest
        } = payload as Record<string, unknown>;
        await ctx.db.patch(row._id, { payload: { ...rest, activityId: args.handTo } });
      } else await ctx.db.delete(row._id);
      changed++;
    }
    if (!page.isDone && !reachedOlder) {
      await ctx.scheduler.runAfter(0, internal.deliveries.dropBellRows, {
        ...args,
        cursor: page.continueCursor,
      });
    }
    return { changed };
  },
});

/**
 * Internal: **the maker says this person is gone** (B09 §3.1), once `connections.confirmLetGo` has
 * asked: the connection goes, and so does every skate of theirs not yet posted. `tellMaker` when the
 * maker still counts them as connected (they only stopped sharing), so neither side holds half of it.
 */
export const forgetConnection = internalMutation({
  args: {
    provider: maker,
    externalUserId: v.string(),
    tellMaker: v.optional(v.boolean()),
    /** Only while the row still holds this refresh token (or none): a connect since is left alone. */
    holding: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args): Promise<{ forgotten: boolean }> => {
    const connection = await connectionOf(ctx, args.provider, args.externalUserId);
    if (connection === null) return { forgotten: false };
    if (args.holding !== undefined && (connection.refreshToken ?? null) !== args.holding) {
      return { forgotten: false };
    }
    await ctx.db.delete(connection._id);
    if (args.tellMaker === true) await scheduleLetGo(ctx, connection);
    await ctx.scheduler.runAfter(0, internal.deliveries.dropUnposted, {
      userId: connection.userId,
      provider: args.provider,
      arrivedBefore: Date.now(),
    });
    console.log(`deliveries: ${args.provider} let go by the maker`);
    return { forgotten: true };
  },
});

// ── The owner's reads (B09 §7) ───────────────────────────────────────────────────────────────────

/**
 * Of a person's skates from one maker, the newest a list reads: two weeks of skates, several a day,
 * each up to ~250 KB, well inside a query's read limit.
 */
const MINE_READ = 30;
/** The most points of a track the list hands back: enough for its small drawing. */
const LIST_PATH_POINTS = 256;

/** A track thinned to at most `max` points, its ends kept, for a drawing that small. */
function thinForList(path: LineString, max: number): LineString {
  const c = path.coordinates;
  if (c.length <= max) return path;
  const step = (c.length - 1) / (max - 1);
  return {
    type: 'LineString',
    coordinates: Array.from({ length: max }, (_, i) => c[Math.round(i * step)] as number[]),
  };
}

/** One of the owner's watch skates, as *New report*'s list draws it. */
export interface WatchSkateView {
  activityId: Id<'gpsActivities'>;
  provider: WatchMakerId;
  /** *Garmin fēnix 8*, or the brand alone. */
  credit: string;
  startTime: number;
  endTime?: number;
  elapsedSeconds?: number;
  waterBodyId?: Id<'waterBodies'>;
  /** Every lake it touched, when more than one: what the same-skate rule compares. */
  waterBodyIds?: Id<'waterBodies'>[];
  waterBodyName: string | null;
  /**
   * The track, thinned for the list's drawing, when one was kept (on the ice); `null` for one that
   * only passed near a lake. The sheet reads it whole (`skateForSheet`).
   */
  path: LineString | null;
  /**
   * `postable` may start a report; `reported` is on one already, or another copy of the same skate
   * is (`reportedCopies`): the file of it they posted from, say.
   */
  state: 'postable' | 'reported';
  /** The invitation was dismissed: listed below every one that wasn't (the founder's answer 4). */
  dismissed: boolean;
  linkedReportId?: Id<'reports'>;
}

/**
 * The most {@link reportedCopies} reads, as the tracks really weigh: twenty of the longest, which
 * with the list's own `MINE_READ` stay inside a query's read limit, or hundreds of an ordinary one.
 */
const COPIES_BYTES = 5 * 1024 * 1024;
/** Where a copy that didn't come from a watch maker can be from. */
const OTHER_PROVIDERS = ACTIVITY_PROVIDERS.filter((p) => !isAccountBoundTrackProvider(p));

/** The stretches of time a copy of any of these skates would start in, none overlapping, newest first. */
function copyWindows(skates: readonly Doc<'gpsActivities'>[]): { from: number; to: number }[] {
  const windows: { from: number; to: number }[] = [];
  for (const { startTime } of [...skates].sort((a, b) => b.startTime - a.startTime)) {
    const from = startTime - ACTIVITY_DEDUP_START_WINDOW_MS;
    const to = startTime + ACTIVITY_DEDUP_START_WINDOW_MS;
    const last = windows.at(-1);
    if (last !== undefined && to >= last.from) last.from = from;
    else windows.push({ from, to });
  }
  return windows;
}

/**
 * **The report each of these skates is on by another copy of it**: the file or the phone's recording
 * of the same skate (`activitiesMatch`), or another watch's. The hourly dedup looks only at copies
 * nobody has been asked about, so a watch skate they were invited to and then posted from a file
 * would otherwise be offered until it's too old. Reads only: which copy the report shows is as it was.
 *
 * Asked of the tracks by when they started, each once: what a report says of its times is its
 * author's to change, and tracks of other days cost nothing here. `held` are the person's watch
 * skates when a caller has them in hand, so only the other copies are read.
 *
 * Past `maxBytes` a skate counts as on none. Opening one asks again for it alone.
 *
 * A report its author deleted counts only for `takenBack`: they may post the skate again, and nobody
 * asks them to.
 */
export async function reportedCopies(
  ctx: QueryCtx,
  userId: Id<'profiles'>,
  skates: readonly Doc<'gpsActivities'>[],
  held?: readonly Doc<'gpsActivities'>[],
  { maxBytes = COPIES_BYTES, takenBack = false }: { maxBytes?: number; takenBack?: boolean } = {},
): Promise<Map<Id<'gpsActivities'>, Id<'reports'>>> {
  const on = new Map<Id<'gpsActivities'>, Id<'reports'>>();
  const settle = async (copy: Doc<'gpsActivities'>) => {
    if (copy.linkedReportId === undefined) return;
    const its = skates.filter(
      (s) => !on.has(s._id) && activitiesMatch(toDedupActivity(s), toDedupActivity(copy)),
    );
    if (its.length === 0) return;
    // One its author deleted keeps its link till it's erased.
    const report = await ctx.db.get(copy.linkedReportId);
    if (report === null || (report.authorDeletedAt !== undefined && !takenBack)) return;
    for (const skate of its) on.set(skate._id, report._id);
  };
  for (const copy of held ?? []) await settle(copy);
  let left = maxBytes;
  for (const { from, to } of copyWindows(skates.filter((s) => !on.has(s._id)))) {
    for (const provider of held === undefined ? ACTIVITY_PROVIDERS : OTHER_PROVIDERS) {
      const near = ctx.db
        .query('gpsActivities')
        .withIndex('by_user_provider_start', (q) =>
          q
            .eq('userId', userId)
            .eq('provider', provider)
            .gte('startTime', from)
            .lte('startTime', to),
        );
      for await (const copy of near) {
        await settle(copy);
        left -= getDocumentSize(copy);
        if (left <= 0) return on;
      }
    }
  }
  return on;
}

/**
 * **The signed-in person's watch skates** for *New report* (B09 §7.3): the ones that can still be
 * posted (ended within 7 days), newest first with dismissed ones at the bottom, then the ones
 * reported within the 14 days. One reported from another copy of it is among those only while it could
 * still be posted itself. A skate past its posting window isn't listed, though it is kept until
 * its 14 days end. Owner-only by construction.
 */
export const myWatchSkates = query({
  args: {},
  handler: async (ctx): Promise<WatchSkateView[]> => {
    const profile = await getCurrentProfile(ctx);
    if (!profile) return [];
    const now = Date.now();
    const rows: Doc<'gpsActivities'>[] = [];
    for (const provider of ACCOUNT_BOUND_TRACK_PROVIDERS) {
      rows.push(
        ...(await ctx.db
          .query('gpsActivities')
          .withIndex('by_user_provider_start', (q) =>
            q.eq('userId', profile._id).eq('provider', provider),
          )
          .order('desc')
          .take(MINE_READ)),
      );
    }
    const listed = rows.filter(
      (row) =>
        row.supersededByActivityId === undefined &&
        now - row.detectedAt < DELIVERY_KEEP.keepMs &&
        (row.linkedReportId !== undefined || heldSkateState(row, now) === 'postable'),
    );
    const byCopy = await reportedCopies(
      ctx,
      profile._id,
      listed.filter((row) => row.linkedReportId === undefined),
      rows,
    );
    // Each lake is read once: a big one's document is most of a megabyte.
    const names = new Map<Id<'waterBodies'>, string | null>();
    const lakeName = async (id: Id<'waterBodies'> | undefined): Promise<string | null> => {
      if (id === undefined) return null;
      const known = names.get(id);
      if (known !== undefined) return known;
      const name = (await ctx.db.get(id))?.name ?? null;
      names.set(id, name);
      return name;
    };
    const postable: WatchSkateView[] = [];
    const reported: WatchSkateView[] = [];
    for (const row of listed) {
      if (!isWatchMaker(row.provider)) continue;
      const reportId = row.linkedReportId ?? byCopy.get(row._id);
      const linked = reportId !== undefined;
      const view: WatchSkateView = {
        activityId: row._id,
        provider: row.provider,
        credit: deviceCredit(row.provider, row.deviceModel) ?? '',
        startTime: row.startTime,
        ...(row.endTime !== undefined ? { endTime: row.endTime } : {}),
        ...(row.elapsedSeconds !== undefined ? { elapsedSeconds: row.elapsedSeconds } : {}),
        ...(row.waterBodyId !== undefined ? { waterBodyId: row.waterBodyId } : {}),
        ...(row.waterBodyIds !== undefined ? { waterBodyIds: row.waterBodyIds } : {}),
        waterBodyName: await lakeName(row.waterBodyId),
        path:
          row.path?.type === 'LineString'
            ? thinForList(row.path as LineString, LIST_PATH_POINTS)
            : null,
        state: linked ? 'reported' : 'postable',
        dismissed: row.promptState === 'dismissed',
        ...(linked ? { linkedReportId: reportId } : {}),
      };
      (linked ? reported : postable).push(view);
    }
    postable.sort(compareHeldSkates);
    reported.sort((a, b) => b.startTime - a.startTime);
    return [...postable, ...reported];
  },
});

/** What the sheet's skate door is told about one of the owner's watch skates. */
export type SkateForSheet =
  | { state: 'gone' }
  | { state: 'posted'; reportId: Id<'reports'> }
  | { state: 'tooOld' }
  | {
      state: 'postable';
      activityId: Id<'gpsActivities'>;
      provider: WatchMakerId;
      credit: string;
      startTime: number;
      endTime?: number;
      waterBodyId?: Id<'waterBodies'>;
      subAreaId?: Id<'waterBodySubAreas'>;
      /** The track and a time per point, for placing photos (D478); `null` when none was kept. */
      track: { path: LineString; times: number[] } | null;
    };

/**
 * **One of the owner's watch skates, for the report sheet** (B09 §7.1, §7.2): what the skate door
 * fills in, with the track's times for placing photos along it. Anyone else's skate, or one that
 * isn't a watch skate, reads as gone, and one already reported from another copy of it as posted.
 */
export const skateForSheet = query({
  args: { activityId: v.id('gpsActivities') },
  handler: async (ctx, { activityId }): Promise<SkateForSheet> => {
    const profile = await getCurrentProfile(ctx);
    const row = await ctx.db.get(activityId);
    if (!profile || !row || row.userId !== profile._id || !isWatchMaker(row.provider)) {
      return { state: 'gone' };
    }
    if (row.linkedReportId !== undefined) return { state: 'posted', reportId: row.linkedReportId };
    const now = Date.now();
    const held = heldSkateState(row, now);
    if (held === 'expired') return { state: 'gone' };
    if (held === 'tooOld') return { state: 'tooOld' };
    const byCopy = (await reportedCopies(ctx, profile._id, [row])).get(row._id);
    if (byCopy !== undefined) return { state: 'posted', reportId: byCopy };
    const times =
      row.path?.type === 'LineString'
        ? await ctx.db
            .query('heldTrackTimes')
            .withIndex('by_activity', (q) => q.eq('activityId', row._id))
            .first()
        : null;
    const path = row.path as LineString | undefined;
    return {
      state: 'postable',
      activityId: row._id,
      provider: row.provider,
      credit: deviceCredit(row.provider, row.deviceModel) ?? '',
      startTime: row.startTime,
      ...(row.endTime !== undefined ? { endTime: row.endTime } : {}),
      ...(row.waterBodyId !== undefined ? { waterBodyId: row.waterBodyId } : {}),
      ...(row.subAreaId !== undefined ? { subAreaId: row.subAreaId } : {}),
      track:
        path !== undefined && times !== null && times.times.length === path.coordinates.length
          ? { path, times: times.times }
          : null,
    };
  },
});

// ── Dev only: a delivery without the maker (B09 §4.5, §13) ─────────────────────────────────────

/** Refuses anywhere but dev, before anything is read. */
function assertDev(): void {
  if (!isDev()) throw new ConvexError('Only on dev: this makes a delivery without the maker.');
}

/**
 * Internal, **dev only**: give a person a connection to a maker with placeholder tokens, so a
 * synthetic delivery can find them. Dev can never complete a real sign-in (B09 §2.1 item 11).
 * Answers the external id the deliveries should name.
 */
export const connectForTest = internalMutation({
  args: { userId: v.id('profiles'), provider: maker },
  handler: async (ctx, { userId, provider }): Promise<{ externalUserId: string }> => {
    assertDev();
    const existing = (
      await ctx.db
        .query('activityConnections')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .take(20)
    ).find((c) => c.provider === provider);
    if (existing) return { externalUserId: existing.externalUserId };
    const externalUserId = `test-${userId}`;
    await ctx.db.insert('activityConnections', {
      userId,
      provider,
      externalUserId,
      scopes: [],
      connectedAt: Date.now(),
    });
    return { externalUserId };
  },
});

/** Internal, dev only: the external id a person's connection to a maker carries, or `null`. */
export const testConnectionOf = internalQuery({
  args: { userId: v.id('profiles'), provider: maker },
  handler: async (ctx, { userId, provider }): Promise<string | null> => {
    assertDev();
    const rows = await ctx.db
      .query('activityConnections')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(20);
    return rows.find((c) => c.provider === provider)?.externalUserId ?? null;
  },
});

/**
 * Internal, **dev only** (B09 §4.5): deliver a GPX file's track as if the maker had sent it, through
 * exactly the path a real delivery takes. `startAt` moves every point's time so the track lines up
 * with photos of another day; `ignoreSeason` skips the season window for the months it is shut. The
 * tracks are synthetic or Gli's own recordings, never exported from a maker's app.
 *
 * `pnpm exec convex run deliveries:deliverFromGpx '{"userId": "…", "provider": "garmin", "gpx": "…"}'`
 * on dev, after `deliveries:connectForTest` for the same person.
 */
export const deliverFromGpx = internalAction({
  args: {
    userId: v.id('profiles'),
    provider: maker,
    gpx: v.string(),
    deviceModel: v.optional(v.string()),
    startAt: v.optional(v.number()),
    ignoreSeason: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<DeliveryOutcome> => {
    assertDev();
    const externalUserId = await ctx.runQuery(internal.deliveries.testConnectionOf, {
      userId: args.userId,
      provider: args.provider,
    });
    if (externalUserId === null) {
      throw new ConvexError('No connection to that maker: run deliveries:connectForTest first.');
    }
    const parsed = parseGpx(args.gpx);
    if (!parsed) throw new ConvexError('That isn’t a GPX track with times in it.');
    const first = parsed.points[0]?.t ?? 0;
    const shift = args.startAt !== undefined ? args.startAt - first : 0;
    const points = parsed.points.map((p) => ({
      lat: p.lat,
      lng: p.lng,
      t: p.t + shift,
      ...(p.elevation !== undefined ? { ele: p.elevation } : {}),
    }));
    const startTime = points[0]?.t ?? 0;
    const endTime = points[points.length - 1]?.t ?? 0;
    return await receiveDelivery(
      ctx,
      {
        provider: args.provider,
        externalUserId,
        providerActivityId: `gpx-test:${startTime}:${endTime}:${points.length}`,
        startTime,
        endTime,
        points,
        ...(args.deviceModel !== undefined ? { deviceModel: args.deviceModel } : {}),
      },
      { ignoreSeason: args.ignoreSeason === true },
    );
  },
});
