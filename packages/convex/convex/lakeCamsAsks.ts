/**
 * What people ask about a camera: a flag, "it's my camera", and one they'd like added (Phase B10). Its
 * functions, by name and shape: `plans/phases/B10-lake-cams.md` §1.4.
 *
 * All reuse the Inbox, so an ask keeps its lanes, its limits, its undo and its erasure. An owner's is
 * kept easy: no proof, and a banned or half-made account may still send it, as any word to support may.
 * Their address goes on the ticket and never on the camera.
 *
 * **A suggestion's link was typed by a stranger.** Nothing of ours ever opens it: YouTube's API is asked
 * about a YouTube video's id, and that is all.
 */

import {
  addressKey,
  cameraStanding,
  MAX_CAMERA_ADDRESS_CHARS,
  MAX_CAMERA_ASK_CHARS,
  MAX_CAMERA_NAME_CHARS,
  MAX_OPEN_CAMERA_SUGGESTIONS_PER_USER,
  MAX_REQUEST_NOTE_LENGTH,
  parseYouTubeAddress,
  tooLongMessage,
  toWebAddress,
  YOUTUBE_KEEP_MS,
  YOUTUBE_UNITS_BEFORE_LINKS_STOP,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  type ActionCtx,
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { fileFlag } from './contentFlags';
import { WITHDRAWN_BY_ASKER } from './corpusRequests';
import { apiCallDayMs, recordApiCall } from './lib/apiMeter';
import { requireCapability, requireContributor } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { queueLibraryRefresh } from './lib/bodyLibrary';
import { type InboxDecisionResult, inboxDecisionResult } from './lib/decisionResult';
import { CAMERA_OWNER_WANTS, CAMERA_REASONS } from './lib/enums';
import { openFlagsOn } from './lib/inboxFlags';
import { fileMember, flagLane, requestSource } from './lib/inboxItems';
import { capabilitiesFor, DECIDED_REFUSAL } from './lib/inboxRules';
import { readPlacement } from './lib/lakeCams/fields';
import { rightsOf, showsCams, YOUTUBE_PROVIDER } from './lib/lakeCams/rows';
import { addCamera } from './lib/lakeCams/staffWrites';
import {
  type OnFile,
  onFile,
  type Recognized,
  recognize,
  type SuggestedStream,
  streamHeld,
} from './lib/lakeCams/suggestions';
import { cameraFields, staffPlacement, suggestedStream } from './lib/lakeCams/validators';
import { liveAmong, type YouTubeCall } from './lib/lakeCams/youtube';
import { takeLimit, tryTakeLimit } from './lib/limits';
import { mapRowFor } from './lib/mapRows';
import { assertMayDecide, decide, QUEUE_CAP } from './lib/requestDecisions';
import { fileTicket } from './lib/supportFiling';
import { latLng, literals } from './lib/validators';
import { standInBaseUrl } from './weather';

/** Flag a camera: one rule with every other flag (`contentFlags.fileFlag`). */
export const flag = mutation({
  args: {
    cameraId: v.id('lakeCams'),
    reason: literals(CAMERA_REASONS),
    note: v.optional(v.string()),
  },
  handler: (ctx, { cameraId, reason, note }) =>
    fileFlag(ctx, {
      targetType: 'lakeCam',
      targetId: cameraId,
      reason,
      ...(note !== undefined ? { note } : {}),
    }),
});

/**
 * The open flag on a camera to read first, for staff coming to it from Machinery: somebody's home, else the
 * oldest. Found by the camera and not its lake, since one flagged *not this lake* is moved to another.
 */
export const openFlag = query({
  args: { cameraId: v.id('lakeCams') },
  handler: async (ctx, { cameraId }): Promise<Id<'contentFlags'> | null> => {
    await requireCapability(ctx, 'inbox.read');
    const flags = await openFlagsOn(ctx, 'lakeCam', cameraId);
    const first =
      flags.find((f) => flagLane(f) === 'safety') ??
      flags.find((f) => f.reason !== 'its_back') ??
      flags[0];
    return first?._id ?? null;
  },
});

/** Said to an owner whose camera staff deleted or hid while they were writing. */
export const CAMERA_ALREADY_GONE = 'We’ve already taken that camera off Gli, the link too.';

/**
 * "It's my camera": a support ticket that names the camera. Taken whoever sends it, and for a camera
 * already down to its link, so an owner is never turned away for asking twice.
 */
export const itsMyCamera = mutation({
  args: {
    cameraId: v.id('lakeCams'),
    /** Anything else they'd like us to know. May be empty. */
    message: v.string(),
    /** `link_only`: the picture goes and the link to their page stays. `nothing`: both go. */
    wants: literals(CAMERA_OWNER_WANTS),
    /** Where to answer them. Absent or blank: their account's own address. */
    replyTo: v.optional(v.string()),
  },
  handler: async (ctx, { cameraId, message, wants, replyTo }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError('Sign in to contact support');
    const tooLong = tooLongMessage('What you wrote', message, MAX_CAMERA_ASK_CHARS);
    if (tooLong !== null) throw new ConvexError(tooLong);
    const camera = await ctx.db.get(cameraId);
    if (camera === null || cameraStanding(rightsOf(camera)) === 'hidden') {
      throw new ConvexError(CAMERA_ALREADY_GONE);
    }
    const lake = camera.waterBodyId ? await mapRowFor(ctx, camera.waterBodyId) : null;
    return await fileTicket(ctx, identity.subject, {
      category: 'other',
      body: askBody(camera, lake?.name ?? null, wants, message),
      lakeCam: { id: cameraId, wants },
      ...(replyTo !== undefined ? { replyTo } : {}),
    });
  },
});

/** The ask in the owner's own voice: it's what staff read, and what our answer quotes back to them. */
function askBody(
  camera: Doc<'lakeCams'>,
  lake: string | null,
  wants: 'link_only' | 'nothing',
  message: string,
): string {
  const shown = camera.source.kind === 'youtube' ? 'video' : 'picture';
  const ask =
    wants === 'nothing'
      ? 'Please take it off Gli completely, the link too.'
      : `Please take its ${shown} down. A link to my site is fine.`;
  const which = lake === null ? `“${camera.name}”` : `“${camera.name}” on ${lake}`;
  return [`${which} is my camera. ${ask}`, message.trim()]
    .filter((part) => part !== '')
    .join('\n\n');
}

// ── Know a camera here? ─────────────────────────────────────────────────────────────────────────

export const NOT_A_LINK = 'That doesn’t look like a web address.';
export const ALREADY_SENT = 'You’ve sent this one in already. It’s with the moderators.';
export const TOO_MANY_OPEN =
  'You have a few cameras waiting on a moderator already. Give them a chance to catch up.';

/** The link as typed, made whole, with the key it's recognized by. */
function readLink(typed: string): { address: string; key: string } | null {
  if (typed.length > MAX_CAMERA_ADDRESS_CHARS) return null;
  const [address, key] = [toWebAddress(typed), addressKey(typed)];
  return address === null || key === null ? null : { address, key };
}

/** The lake a camera is suggested on, past any merge. */
async function lakeShown(ctx: QueryCtx, waterBodyId: Id<'waterBodies'>) {
  const lake = await resolveSurvivor(ctx, waterBodyId);
  if (lake === null || !(await showsCams(ctx, lake._id))) {
    throw new ConvexError('That lake isn’t on the map.');
  }
  return lake;
}

const videoIn = (address: string): string | null => {
  const named = parseYouTubeAddress(address);
  return named?.names === 'video' ? named.videoId : null;
};

function youTubeCall(): YouTubeCall | null {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  return key ? { key, standIn: standInBaseUrl('LAKE_CAMS_BASE_URL') } : null;
}

/** Count a unit about to be spent on a link. Skaters' stop at a part of the day's, and staff's don't. */
export const spendOnLink = internalMutation({
  args: { staff: v.boolean(), now: v.number() },
  handler: async (ctx, { staff, now }): Promise<boolean> => {
    const today = await ctx.db
      .query('externalApiCalls')
      .withIndex('by_provider_day', (q) =>
        q.eq('provider', YOUTUBE_PROVIDER).eq('dayMs', apiCallDayMs(now)),
      )
      .first();
    if (!staff && (today?.calls ?? 0) >= YOUTUBE_UNITS_BEFORE_LINKS_STOP) return false;
    await recordApiCall(ctx, YOUTUBE_PROVIDER, 1, now);
    return true;
  },
});

/** Ask YouTube about one video, counting the unit. `null`: no answer, which says nothing of the video. */
async function askAbout(
  ctx: ActionCtx,
  videoId: string,
  staff = false,
): Promise<SuggestedStream | null> {
  const call = youTubeCall();
  if (call === null) return null;
  // As the checker's: a lost count never stops the look.
  try {
    const may = await ctx.runMutation(internal.lakeCamsAsks.spendOnLink, {
      staff,
      now: Date.now(),
    });
    if (!may) return null;
  } catch (err) {
    console.warn('lake cams: a YouTube unit went uncounted', err);
  }
  const got = await liveAmong(call, [videoId]);
  if (!got.ok) return null;
  const [stream] = got.found;
  const fetchedAt = Date.now();
  if (stream === undefined) return { live: false, fetchedAt };
  const { embeddable, channelId, channelTitle, title } = stream;
  return { live: true, embeddable, channelId, channelTitle, title, fetchedAt };
}

/** What we can say of a link while the form is open. */
export type LinkCheck =
  | Recognized
  | {
      did: 'new';
      /**
       * `plays`, `link_only` (its owner lets no other site play it) and `not_live` are YouTube's answer
       * about a video. `youtube` is any other YouTube link, or a video we got no answer about. `page` is
       * any other address, which we never open.
       */
      looks: 'plays' | 'link_only' | 'not_live' | 'youtube' | 'page';
    }
  | { did: 'not_a_link' };

/** Whether we have it, and whether YouTube is worth asking: counted against the person who pasted it. */
export const startCheck = internalMutation({
  args: { waterBodyId: v.id('waterBodies'), address: v.string() },
  handler: async (ctx, { waterBodyId, address }) => {
    const profile = await requireContributor(ctx);
    const link = readLink(address);
    if (link === null) return { told: { did: 'not_a_link' } satisfies LinkCheck, videoId: null };
    const lake = await lakeShown(ctx, waterBodyId);
    const known = await recognize(ctx, link, lake._id, Date.now());
    if (known !== null) return { told: known, videoId: null };
    const looks = parseYouTubeAddress(link.address) === null ? 'page' : 'youtube';
    const videoId = videoIn(link.address);
    const ask =
      videoId !== null &&
      youTubeCall() !== null &&
      (await tryTakeLimit(ctx, profile, 'cameraLinkCheck')) === null;
    return {
      told: { did: 'new', looks } satisfies LinkCheck,
      videoId: ask ? videoId : null,
    };
  },
});

export const recognizeStream = internalQuery({
  args: {
    waterBodyId: v.id('waterBodies'),
    channelId: v.string(),
    title: v.string(),
    embeddable: v.boolean(),
  },
  handler: async (ctx, { waterBodyId, ...stream }): Promise<Recognized | null> =>
    recognize(ctx, stream, (await lakeShown(ctx, waterBodyId))._id, Date.now()),
});

/** Look at a link somebody pasted, before they send it. It never stands in the way of sending. */
export const checkLink = action({
  args: { waterBodyId: v.id('waterBodies'), address: v.string() },
  handler: async (ctx, args): Promise<LinkCheck> => {
    const started: { told: LinkCheck; videoId: string | null } = await ctx.runMutation(
      internal.lakeCamsAsks.startCheck,
      args,
    );
    if (started.videoId === null) return started.told;
    const stream = await askAbout(ctx, started.videoId);
    if (stream === null) return started.told;
    if (!stream.live) return { did: 'new', looks: 'not_live' };
    const { channelId, title } = stream;
    const have: Recognized | null =
      channelId === undefined || title === undefined
        ? null
        : await ctx.runQuery(internal.lakeCamsAsks.recognizeStream, {
            waterBodyId: args.waterBodyId,
            channelId,
            title,
            embeddable: stream.embeddable === true,
          });
    return have ?? { did: 'new', looks: stream.embeddable === true ? 'plays' : 'link_only' };
  },
});

/** Send a camera in. One we have files nothing, and says so. */
export const suggest = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    address: v.string(),
    name: v.optional(v.string()),
    /** Only where they placed it themselves. */
    point: v.optional(latLng),
    bearingDeg: v.optional(v.number()),
    widthDeg: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ did: 'sent' } | Recognized> => {
    const profile = await requireContributor(ctx);
    const now = Date.now();
    const link = readLink(args.address);
    if (link === null) throw new ConvexError(NOT_A_LINK);
    const [name, note] = [args.name?.trim(), args.note?.trim()];
    const tooLong =
      tooLongMessage('The name', name, MAX_CAMERA_NAME_CHARS) ??
      tooLongMessage('What you wrote', note, MAX_REQUEST_NOTE_LENGTH);
    if (tooLong !== null) throw new ConvexError(tooLong);
    const lake = await lakeShown(ctx, args.waterBodyId);
    const known = await recognize(ctx, link, lake._id, now);
    if (known !== null) return known;

    const open = await ctx.db
      .query('waterBodyRequests')
      .withIndex('by_requester_status', (q) =>
        q.eq('requesterId', profile._id).eq('status', 'open'),
      )
      .take(QUEUE_CAP);
    const mine = open.filter((r) => r.kind === 'suggest_camera');
    if (mine.some((r) => r.waterBodyId === lake._id && r.nameKey === link.key)) {
      throw new ConvexError(ALREADY_SENT);
    }
    if (mine.length >= MAX_OPEN_CAMERA_SUGGESTIONS_PER_USER) throw new ConvexError(TOO_MANY_OPEN);
    await takeLimit(ctx, profile, 'corpusRequest');

    const requestId = await ctx.db.insert('waterBodyRequests', {
      kind: 'suggest_camera',
      status: 'open',
      requesterId: profile._id,
      coord: args.point ?? lake.interiorPoint ?? lake.centroid,
      waterBodyId: lake._id,
      nameKey: link.key,
      camera: {
        address: link.address,
        ...(name ? { name } : {}),
        ...placeTyped(args),
      },
      ...(note ? { note } : {}),
      createdAt: now,
    });
    await fileMember(ctx, requestSource(requestId), { now });
    await queueLibraryRefresh(ctx, [lake._id], now);
    if (videoIn(link.address) !== null) {
      await ctx.scheduler.runAfter(0, internal.lakeCamsAsks.lookUp, { requestId });
    }
    return { did: 'sent' };
  },
});

/** Where they say it stands. A direction means nothing without a place to look from. */
function placeTyped(args: {
  point?: { lat: number; lng: number };
  bearingDeg?: number;
  widthDeg?: number;
}) {
  const { point, bearingDeg, widthDeg } = args;
  if (point === undefined) return {};
  const placed = { from: 'guess' } as const;
  const read = readPlacement({
    pin: { point, placed },
    ...(bearingDeg !== undefined ? { direction: { bearingDeg, placed } } : {}),
    ...(widthDeg !== undefined ? { width: { widthDeg, placed } } : {}),
  });
  if (read === null) throw new ConvexError('That isn’t a place on the map.');
  return {
    point,
    ...(read.direction ? { bearingDeg: read.direction.bearingDeg } : {}),
    ...(read.width ? { widthDeg: read.width.widthDeg } : {}),
  };
}

// ── What YouTube says of a suggestion ───────────────────────────────────────────────────────────

export const videoToLookUp = internalQuery({
  args: { requestId: v.id('waterBodyRequests') },
  handler: async (ctx, { requestId }): Promise<string | null> => {
    const request = await ctx.db.get(requestId);
    return request?.status === 'open' && request.camera ? videoIn(request.camera.address) : null;
  },
});

export const keepLookUp = internalMutation({
  args: { requestId: v.id('waterBodyRequests'), youTube: suggestedStream },
  handler: async (ctx, { requestId, youTube }): Promise<null> => {
    const request = await ctx.db.get(requestId);
    if (!request?.camera) return null;
    await ctx.db.patch(requestId, { camera: { ...request.camera, youTube } });
    await ctx.scheduler.runAt(
      youTube.fetchedAt + YOUTUBE_KEEP_MS,
      internal.lakeCamsAsks.forgetLookUp,
      { requestId, fetchedAt: youTube.fetchedAt },
    );
    return null;
  },
});

/** YouTube's data goes at 28 days, whatever became of the request. A later look has its own day. */
export const forgetLookUp = internalMutation({
  args: { requestId: v.id('waterBodyRequests'), fetchedAt: v.number() },
  handler: async (ctx, { requestId, fetchedAt }): Promise<null> => {
    const camera = (await ctx.db.get(requestId))?.camera;
    if (camera?.youTube?.fetchedAt !== fetchedAt) return null;
    const { youTube: _gone, ...ours } = camera;
    await ctx.db.patch(requestId, { camera: ours });
    return null;
  },
});

/** Ask YouTube about a request's video and keep the answer, or why there's none. */
async function lookUpVideo(
  ctx: ActionCtx,
  requestId: Id<'waterBodyRequests'>,
  staff = false,
): Promise<'kept' | 'nothing_to_ask' | 'no_key' | 'no_answer'> {
  const videoId: string | null = await ctx.runQuery(internal.lakeCamsAsks.videoToLookUp, {
    requestId,
  });
  if (videoId === null) return 'nothing_to_ask';
  if (youTubeCall() === null) return 'no_key';
  const youTube = await askAbout(ctx, videoId, staff);
  if (youTube === null) return 'no_answer';
  await ctx.runMutation(internal.lakeCamsAsks.keepLookUp, { requestId, youTube });
  return 'kept';
}

export const lookUp = internalAction({
  args: { requestId: v.id('waterBodyRequests') },
  handler: async (ctx, { requestId }): Promise<null> => {
    await lookUpVideo(ctx, requestId);
    return null;
  },
});

export const assertMayLook = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    await requireCapability(ctx, 'inbox.request');
    return null;
  },
});

const NO_LOOK = {
  nothing_to_ask: 'Somebody has answered this one already.',
  no_key: 'YouTube isn’t set up here, so there’s nothing to ask.',
  no_answer: 'YouTube didn’t answer. Try again in a minute.',
} as const;

/** Staff: ask YouTube about it again. A stream that was live when it was sent in may not be now. */
export const lookAgain = action({
  args: { requestId: v.id('waterBodyRequests') },
  handler: async (ctx, { requestId }): Promise<null> => {
    await ctx.runMutation(internal.lakeCamsAsks.assertMayLook, {});
    const got = await lookUpVideo(ctx, requestId, true);
    if (got !== 'kept') throw new ConvexError(NO_LOOK[got]);
    return null;
  },
});

// ── Staff ───────────────────────────────────────────────────────────────────────────────────────

/** A suggested camera as the Inbox reads it, beside the item it's in. */
export interface SuggestionView {
  requestId: Id<'waterBodyRequests'>;
  waterBodyId: Id<'waterBodies'>;
  /** A stranger's link: a page staff open themselves. */
  address: string;
  /** What a YouTube link names; `null` for any other. Only a `video` can be looked up. */
  youTubeLink: 'video' | 'channel' | 'handle' | 'legacy' | null;
  name: string | null;
  /**
   * Where a skater put it, and which ask says so: this one, or the newest other ask for the same camera
   * that does. `null` where they all left that to us.
   */
  placed: {
    requestId: Id<'waterBodyRequests'>;
    point: { lat: number; lng: number };
    bearingDeg?: number;
    widthDeg?: number;
  } | null;
  youTube: SuggestedStream | null;
  onFile: OnFile[];
}

/** The ask that says where it is: this one, or another for the same camera, open or answered with it. */
async function placedAsk(ctx: QueryCtx, request: Doc<'waterBodyRequests'>) {
  if (request.camera?.point !== undefined) return request;
  const others = await ctx.db
    .query('waterBodyRequests')
    .withIndex('by_water_body_name', (q) =>
      q
        .eq('waterBodyId', request.waterBodyId)
        .eq('kind', 'suggest_camera')
        .eq('status', request.status)
        .eq('nameKey', request.nameKey),
    )
    .order('desc')
    .take(QUEUE_CAP);
  const withIt = others.filter((r) => r.decidedAt === request.decidedAt);
  return withIt.find((r) => r.camera?.point !== undefined) ?? null;
}

export const suggestion = query({
  args: { requestId: v.id('waterBodyRequests') },
  handler: async (ctx, { requestId }): Promise<SuggestionView | null> => {
    await requireCapability(ctx, 'body.read');
    const request = await ctx.db.get(requestId);
    if (!request?.camera || request.waterBodyId === undefined) return null;
    const { address, name, youTube } = request.camera;
    const placer = await placedAsk(ctx, request);
    const { point, bearingDeg, widthDeg } = placer?.camera ?? {};
    const stream = streamHeld(youTube, Date.now());
    return {
      requestId,
      waterBodyId: request.waterBodyId,
      address,
      youTubeLink: parseYouTubeAddress(address)?.names ?? null,
      name: name ?? null,
      placed:
        placer === null || point === undefined
          ? null
          : {
              requestId: placer._id,
              point,
              ...(bearingDeg !== undefined ? { bearingDeg } : {}),
              ...(widthDeg !== undefined ? { widthDeg } : {}),
            },
      youTube: stream,
      onFile: await onFile(ctx, address, stream),
    };
  },
});

/**
 * Staff: say yes to a suggestion by adding the camera, with what *Add* takes. The camera's own rules hold
 * (`addCamera`), so one that matches another whose owner said no is refused, and that camera isn't
 * touched. The decision's undo takes the camera off again. Declining is `corpusRequests.decline`.
 */
export const approveSuggestion = mutation({
  args: {
    requestId: v.id('waterBodyRequests'),
    ...cameraFields,
    placement: v.optional(staffPlacement),
  },
  handler: async (
    ctx,
    { requestId, placement, ...fields },
  ): Promise<
    { cameraId: Id<'lakeCams'>; requestId: Id<'waterBodyRequests'> } & InboxDecisionResult
  > => {
    const request = await ctx.db.get(requestId);
    if (!request) throw new ConvexError('Request not found');
    if (request.kind !== 'suggest_camera') throw new ConvexError('That isn’t about a camera.');
    let actor: Doc<'profiles'> | undefined;
    for (const cap of capabilitiesFor('approve', { requestKind: request.kind })) {
      actor = await requireCapability(ctx, cap);
    }
    if (!actor) throw new ConvexError('Not signed in');
    if (request.status === 'retracted') throw new ConvexError(WITHDRAWN_BY_ASKER);
    if (request.status !== 'open') throw new ConvexError(DECIDED_REFUSAL);
    const now = Date.now();
    await assertMayDecide(ctx, request, actor._id, 'approved', { asOf: now, stage: 'who' });
    const cameraId = await addCamera(
      ctx,
      actor,
      // The lake is the request's, which is the one its senders are told about.
      { ...fields, waterBodyId: request.waterBodyId },
      placement,
      requestId,
    );
    const added = await ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', 'lakeCam').eq('targetId', cameraId))
      .first();
    const actionId = await decide(
      ctx,
      request,
      'approved',
      actor._id,
      now,
      undefined,
      undefined,
      undefined,
      undefined,
      added?._id,
    );
    return {
      cameraId,
      requestId,
      ...(await inboxDecisionResult(ctx, actor._id, requestSource(requestId), actionId)),
    };
  },
});
