/**
 * **The camera checker: what each camera is doing now, and the newest picture kept** (Phase B10 §2).
 *
 * `checkDue` is the schedule's, on production only; `checkNow` is a staff press, on any deployment, and
 * dev's only way to check. Both take `claimVisit` before they ask anybody anything, so an owner hears
 * from us once an interval whoever asks, and a run that is cut off leaves at most one visit unmade. What
 * it didn't reach is still due at the next tick, so there is no chain to continue.
 *
 * Streams are asked about here. Pictures are fetched in `lakeCamsFetch.ts`, in Node: a road feed is a
 * whole state's pictures, and the cleaner needs more memory than this runtime has. Their bytes never
 * leave that action.
 */

import {
  type CronReport,
  type CronReportLine,
  cameraSourceKey,
  nextVisitAt,
  sharedVisitKey,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
} from './_generated/server';
import { recordApiCall } from './lib/apiMeter';
import { requireCapability } from './lib/auth';
import { type PicturesRan, recordPicture, recordStream, tidy } from './lib/lakeCams/looks';
import {
  allCams,
  checksOf,
  claimSearch,
  claimVisit,
  mayVisit,
  settleSearch,
  stateOf,
} from './lib/lakeCams/rows';
import { cameraSource, lookFailure } from './lib/lakeCams/validators';
import {
  heldStream,
  liveAmong,
  matchStreams,
  type StreamLook,
  searchLive,
  YOUTUBE_PAGE,
  type YouTubeCall,
  type YouTubeSource,
} from './lib/lakeCams/youtube';
import { continuesHere } from './lib/sharedJobs';
import { literals } from './lib/validators';
import { causedFetchFailure, StepTally, statusText } from './lib/weatherReport';
import { standInBaseUrl } from './weather';

const JOB = 'check lake cams';
/** The units spent on `videos.list`, in `externalApiCalls`. Searches are counted on their channels. */
export const YOUTUBE_PROVIDER = 'youtube';
/** Past this a run searches no more channels: its pictures come after. */
const SEARCH_RUN_MS = 2 * 60_000;

const ids = v.array(v.id('lakeCams'));
const searchWhy = v.union(v.literal('schedule'), v.literal('newly_down'), v.literal('staff'));
type SearchWhy = (typeof searchWhy)['type'];

/** The cameras whose turn it is, longest unvisited first; one for each visit that serves several. */
export const due = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    const cams = (await allCams(ctx)).filter(mayVisit);
    const turns = await Promise.all(
      cams.map(async (camera) => ({
        camera,
        visitedAt: (await checksOf(ctx, camera._id))?.visitedAt,
      })),
    );
    const visits = new Set<string>();
    const streams: Id<'lakeCams'>[] = [];
    const pictures: Id<'lakeCams'>[] = [];
    turns.sort((a, b) => (a.visitedAt ?? 0) - (b.visitedAt ?? 0));
    for (const { camera, visitedAt } of turns) {
      if (nextVisitAt(visitedAt, camera, now) !== null) continue;
      const shared = sharedVisitKey(camera.source);
      if (shared !== null && visits.has(shared)) continue;
      if (shared !== null) visits.add(shared);
      (camera.source.kind === 'youtube' ? streams : pictures).push(camera._id);
    }
    return { streams, pictures };
  },
});

/** Leave to visit, taken in the transaction that writes it down. Returns every camera it serves. */
export const claim = internalMutation({
  args: { cameraIds: ids, now: v.number() },
  handler: async (ctx, { cameraIds, now }): Promise<Id<'lakeCams'>[]> => {
    const claimed: Id<'lakeCams'>[] = [];
    for (const id of cameraIds) {
      const visit = await claimVisit(ctx, id, now);
      if (visit.go) claimed.push(...visit.cameraIds);
    }
    return claimed;
  },
});

const streamOf = (camera: Doc<'lakeCams'> | null): YouTubeSource | null =>
  camera !== null && mayVisit(camera) && camera.source.kind === 'youtube' ? camera.source : null;

/** What to ask YouTube about these cameras: each one's channel, and the stream it holds. */
export const streamsToAsk = internalQuery({
  args: { cameraIds: ids },
  handler: async (ctx, { cameraIds }) => {
    const asked: { cameraId: Id<'lakeCams'>; source: YouTubeSource; videoId?: string }[] = [];
    for (const cameraId of cameraIds) {
      const source = streamOf(await ctx.db.get(cameraId));
      if (source === null) continue;
      const videoId = (await stateOf(ctx, cameraId))?.video?.videoId;
      asked.push({ cameraId, source, ...(videoId !== undefined ? { videoId } : {}) });
    }
    return asked;
  },
});

/** What to fetch for these cameras. Asked again right before the fetch: a takedown stops it here. */
export const picturesToFetch = internalQuery({
  args: { cameraIds: ids },
  handler: async (ctx, { cameraIds }) => {
    const asked = [];
    for (const cameraId of cameraIds) {
      const camera = await ctx.db.get(cameraId);
      if (camera === null || !mayVisit(camera) || camera.source.kind !== 'still') continue;
      const picture = (await checksOf(ctx, cameraId))?.picture;
      const kept =
        (await stateOf(ctx, cameraId))?.pictureFileId !== undefined &&
        picture?.from === (cameraSourceKey(camera.source) ?? undefined);
      asked.push({
        cameraId,
        name: camera.name,
        source: camera.source,
        /** The kept picture's hash: the same one again isn't stored again. */
        ...(kept && picture !== undefined ? { keptHash: picture.hash } : {}),
      });
    }
    return asked;
  },
});

/** Written down before a file is stored, so one a cut-off run leaves behind is found (`files.ts`). */
export const aboutToStore = internalMutation({
  args: { cameraId: v.id('lakeCams'), at: v.number() },
  handler: async (ctx, { cameraId, at }): Promise<boolean> => {
    const checks = await checksOf(ctx, cameraId);
    if (checks === null) return false;
    await ctx.db.patch(checks._id, { storing: [...(checks.storing ?? []), at] });
    return true;
  },
});

export const pictureLooked = internalMutation({
  args: {
    cameraId: v.id('lakeCams'),
    source: cameraSource,
    at: v.number(),
    ms: v.number(),
    storingAt: v.optional(v.number()),
    movedTo: v.optional(v.string()),
    certificateEndsAt: v.optional(v.number()),
    got: v.union(
      v.object({
        ok: v.literal(true),
        hash: v.string(),
        bytes: v.number(),
        width: v.number(),
        height: v.number(),
        takenAt: v.optional(v.number()),
        fileId: v.optional(v.id('_storage')),
      }),
      v.object({ ok: v.literal(false), why: lookFailure }),
    ),
  },
  handler: (ctx, look) => recordPicture(ctx, look),
});

const streamLook = v.union(
  v.object({
    found: literals(['live', 'no_embed'] as const),
    stream: v.object({
      videoId: v.string(),
      title: v.string(),
      channelId: v.string(),
      channelTitle: v.optional(v.string()),
      embeddable: v.boolean(),
      madeForKids: v.optional(v.boolean()),
    }),
  }),
  v.object({ found: v.literal('unclear') }),
  v.object({ found: v.literal('dark') }),
);

const DAY_MS = 86_400_000;

/**
 * What YouTube said of some cameras. Returns the channels left with one unfound, and why each may be
 * searched. `searched`: this is what that channel's search found.
 */
export const streamsLooked = internalMutation({
  args: {
    looks: v.array(
      v.object({ cameraId: v.id('lakeCams'), channelId: v.string(), look: streamLook }),
    ),
    now: v.number(),
    searched: v.optional(v.string()),
  },
  handler: async (ctx, { looks, now, searched }) => {
    const unfound = new Map<string, SearchWhy>();
    let turnedOn = 0;
    let turnedOff = 0;
    for (const { cameraId, channelId, look } of looks) {
      const done = await recordStream(ctx, cameraId, look, channelId, now);
      if (done === null) continue;
      if (done.turned === 'on') turnedOn++;
      if (done.turned === 'off') turnedOff++;
      if ('stream' in look) await keepChannelName(ctx, look.stream, now);
      else if (done.wasLive) unfound.set(channelId, 'newly_down');
      else if (!unfound.has(channelId)) unfound.set(channelId, 'schedule');
    }
    if (searched !== undefined) {
      const there = (await allCams(ctx)).filter((c) => streamOf(c)?.channelId === searched);
      const states = await Promise.all(there.map((c) => stateOf(ctx, c._id)));
      if (states.every((s) => s?.video !== undefined)) await settleSearch(ctx, searched);
    }
    return {
      unfound: [...unfound].map(([channelId, why]) => ({ channelId, why })),
      turnedOn,
      turnedOff,
    };
  },
});

/** YouTube's name for a channel comes with each of its streams, so it's never asked for by itself. */
async function keepChannelName(
  ctx: Parameters<typeof settleSearch>[0],
  stream: { channelId: string; channelTitle?: string },
  now: number,
): Promise<void> {
  const name = stream.channelTitle;
  if (name === undefined) return;
  const row = await ctx.db
    .query('lakeCamChannels')
    .withIndex('by_channel', (q) => q.eq('channelId', stream.channelId))
    .unique();
  if (row === null) return;
  const { title } = row;
  if (title?.name === name && now - title.fetchedAt < DAY_MS) return;
  await ctx.db.patch(row._id, { title: { name, fetchedAt: now } });
}

/**
 * The next channel to search, of those that want it: the one searched least today that may be. Returns
 * its cameras, or `null` when none may be searched now.
 */
export const claimNextSearch = internalMutation({
  args: {
    wanted: v.array(v.object({ channelId: v.string(), why: searchWhy })),
    now: v.number(),
  },
  handler: async (ctx, { wanted, now }) => {
    const searches = new Map<string, number>();
    for (const { channelId } of wanted) {
      const row = await ctx.db
        .query('lakeCamChannels')
        .withIndex('by_channel', (q) => q.eq('channelId', channelId))
        .unique();
      searches.set(channelId, (row?.searches ?? []).filter((at) => now - at < DAY_MS).length);
    }
    const order = [...wanted].sort(
      (a, b) => (searches.get(a.channelId) as number) - (searches.get(b.channelId) as number),
    );
    for (const { channelId, why } of order) {
      if (!(await claimSearch(ctx, channelId, why, now)).go) continue;
      const cams: { cameraId: Id<'lakeCams'>; source: YouTubeSource; held: boolean }[] = [];
      for (const camera of await allCams(ctx)) {
        const source = streamOf(camera);
        if (source?.channelId !== channelId) continue;
        const held = (await stateOf(ctx, camera._id))?.video !== undefined;
        cams.push({ cameraId: camera._id, source, held });
      }
      return { channelId, cams };
    }
    return null;
  },
});

export const countYouTube = internalMutation({
  args: { now: v.number() },
  handler: (ctx, { now }) => recordApiCall(ctx, YOUTUBE_PROVIDER, 1, now),
});

/** Ask YouTube about videos, counting the unit. A lost count never stops the look. */
async function askLive(ctx: ActionCtx, call: YouTubeCall, videoIds: readonly string[]) {
  try {
    await ctx.runMutation(internal.lakeCamsChecker.countYouTube, { now: Date.now() });
  } catch (err) {
    console.warn('lake cams: a YouTube unit went uncounted', err);
  }
  return liveAmong(call, videoIds);
}

const chunks = <T>(all: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(all.length / size) }, (_, i) =>
    all.slice(i * size, (i + 1) * size),
  );

/**
 * Look at some cameras' streams, whose visits are claimed: ask about the ones held, then search the
 * channels with one missing. An answer we didn't get changes nothing: a stream is then shown until it's
 * three hours since anybody saw it live.
 */
async function lookAtStreams(
  ctx: ActionCtx,
  call: YouTubeCall,
  cameraIds: Id<'lakeCams'>[],
  tally: StepTally,
  staff = false,
): Promise<void> {
  const startedAt = Date.now();
  const wanted = new Map<string, SearchWhy>();
  const failed = (what: string, failure: Parameters<typeof causedFetchFailure>[0]) => {
    const said = failure.status !== undefined ? statusText('YouTube', failure.status) : what;
    tally.fail(causedFetchFailure(failure, said), what);
  };
  const record = async (
    looks: { cameraId: Id<'lakeCams'>; channelId: string; look: StreamLook }[],
    searched?: string,
  ) => {
    const done = await ctx.runMutation(internal.lakeCamsChecker.streamsLooked, {
      looks,
      now: Date.now(),
      ...(searched !== undefined ? { searched } : {}),
    });
    tally.add('turnedOn', done.turnedOn);
    tally.add('turnedOff', done.turnedOff);
    return done.unfound;
  };

  const asked = await ctx.runQuery(internal.lakeCamsChecker.streamsToAsk, { cameraIds });
  tally.add('looked', asked.length);
  for (const group of chunks(asked, YOUTUBE_PAGE)) {
    const held = group.flatMap((c) => c.videoId ?? []);
    const live =
      held.length > 0 ? await askLive(ctx, call, held) : { ok: true as const, found: [] };
    // Cameras that hold no stream are searched for all the same.
    if (!live.ok) failed('asking about streams', live.failure);
    const looks = group.flatMap(({ cameraId, source, videoId }) => {
      if (videoId === undefined) {
        return [{ cameraId, channelId: source.channelId, look: { found: 'dark' as const } }];
      }
      if (!live.ok) return [];
      const look = heldStream(source, videoId, live.found);
      return [{ cameraId, channelId: source.channelId, look }];
    });
    for (const { channelId, why } of await record(looks)) {
      if (wanted.get(channelId) !== 'newly_down') wanted.set(channelId, staff ? 'staff' : why);
    }
  }

  while (wanted.size > 0 && Date.now() - startedAt < SEARCH_RUN_MS) {
    const next = await ctx.runMutation(internal.lakeCamsChecker.claimNextSearch, {
      wanted: [...wanted].map(([channelId, why]) => ({ channelId, why })),
      now: Date.now(),
    });
    if (next === null) return;
    wanted.delete(next.channelId);
    tally.add('searches');
    const ids = await searchLive(call, next.channelId);
    if (!ids.ok) {
      failed('searching a channel', ids.failure);
      continue;
    }
    const live =
      ids.found.length > 0 ? await askLive(ctx, call, ids.found) : { ok: true as const, found: [] };
    if (!live.ok) {
      failed('asking about a search', live.failure);
      continue;
    }
    const matched = matchStreams(
      next.cams.map((c) => c.source),
      live.found,
    );
    // One that holds a stream was asked about by its id, which says more than a search does.
    const looks = next.cams.flatMap(({ cameraId, source, held }, i) =>
      held ? [] : [{ cameraId, channelId: source.channelId, look: matched[i] as StreamLook }],
    );
    await record(looks, next.channelId);
  }
}

/** The key and where to ask, or `null` with no key set. */
function youTubeCall(): YouTubeCall | null {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  return key ? { key, standIn: standInBaseUrl('LAKE_CAMS_BASE_URL') } : null;
}

const NO_KEY = 'YouTube cameras weren’t checked: YOUTUBE_API_KEY isn’t set here';

/** The schedule's run: what is due, streams first, then pictures. */
export async function checkDueHandler(ctx: ActionCtx): Promise<{ cronReport: CronReport } | null> {
  if (!continuesHere(JOB)) return null;
  const tally = new StepTally();
  const problems: string[] = [];
  /** One half's failure never stops the other. */
  const attempt = async (what: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      tally.fail(causedFetchFailure({ error }, `${what} stopped: ${String(error)}`), what);
      problems.push(`${what} stopped partway`);
    }
  };

  await attempt('tidying up', async () => {
    const { turnedOff } = await ctx.runMutation(internal.lakeCamsChecker.tidyUp, {});
    tally.add('turnedOff', turnedOff);
  });
  let turn: { streams: Id<'lakeCams'>[]; pictures: Id<'lakeCams'>[] } = {
    streams: [],
    pictures: [],
  };
  await attempt('finding what is due', async () => {
    turn = await ctx.runQuery(internal.lakeCamsChecker.due, { now: Date.now() });
  });
  const call = youTubeCall();
  if (turn.streams.length > 0 && call === null) {
    problems.push(NO_KEY);
    tally.line('fail', NO_KEY);
  } else if (call !== null) {
    await attempt('checking streams', async () => {
      for (const group of chunks(turn.streams, YOUTUBE_PAGE)) {
        const cameraIds = await ctx.runMutation(internal.lakeCamsChecker.claim, {
          cameraIds: group,
          now: Date.now(),
        });
        await lookAtStreams(ctx, call, cameraIds, tally);
      }
    });
  }
  if (turn.pictures.length > 0) {
    await attempt('fetching pictures', async () => {
      const ran: PicturesRan & { lines: string[] } = await ctx.runAction(
        internal.lakeCamsFetch.visitAll,
        {
          cameraIds: turn.pictures,
        },
      );
      const { lines, ...counts } = ran;
      for (const [name, n] of Object.entries(counts)) tally.add(name, n);
      for (const line of lines) tally.line('warn', line);
      if (ran.stopped > 0) problems.push(`${ran.stopped} looks stopped partway`);
    });
  }

  const { counts } = tally;
  const causes = tally.causes();
  tally.causeLines('request');
  // One owner's server being down is the camera's trouble, on its own row. YouTube is everybody's.
  const outcome = problems.length > 0 || causes.length > 0 ? ('failed' as const) : undefined;
  const did = ['stored', 'searches', 'turnedOn', 'turnedOff'].some((k) => (counts[k] ?? 0) > 0);
  const lines: CronReportLine[] = tally.lines;
  return {
    cronReport: {
      worked: did || outcome !== undefined,
      ...(outcome !== undefined ? { outcome } : {}),
      detail: [...problems, `${counts.looked ?? 0} cameras looked at`].join(' · '),
      counts,
      lines,
      ...(causes.length > 0 ? { causes } : {}),
    },
  };
}

export const checkDue = internalAction({ args: {}, handler: checkDueHandler });

/** A staff press's look at a stream. Its visit is already claimed. */
export const lookAtStream = internalAction({
  args: { cameraId: v.id('lakeCams') },
  handler: async (ctx, { cameraId }): Promise<null> => {
    const call = youTubeCall();
    if (call === null) {
      console.warn(NO_KEY);
      return null;
    }
    const tally = new StepTally();
    await lookAtStreams(ctx, call, [cameraId], tally, true);
    for (const cause of tally.causes()) console.warn(`lake cams: ${cause.sampleText}`);
    return null;
  },
});

/**
 * **Check a camera now**, for staff. `nextAt` is when it may be asked about again, or `null` for a
 * camera we never ask about. What it finds is on its row a few seconds later.
 */
export const checkNow = mutation({
  args: { cameraId: v.id('lakeCams') },
  handler: async (
    ctx,
    { cameraId },
  ): Promise<{ started: true } | { started: false; nextAt: number | null }> => {
    await requireCapability(ctx, 'body.cameras');
    const onYouTube = (await ctx.db.get(cameraId))?.source.kind === 'youtube';
    // Before the visit is claimed: a press that can't look mustn't use the camera's turn.
    if (onYouTube && youTubeCall() === null) {
      throw new ConvexError('YouTube cameras can’t be checked here: there is no YouTube key yet.');
    }
    const visit = await claimVisit(ctx, cameraId, Date.now());
    if (!visit.go) return { started: false, nextAt: visit.nextAt };
    if (onYouTube) {
      await ctx.scheduler.runAfter(0, internal.lakeCamsChecker.lookAtStream, { cameraId });
    } else {
      await ctx.scheduler.runAfter(0, internal.lakeCamsFetch.look, { cameraIds: visit.cameraIds });
    }
    return { started: true };
  },
});

/** {@link tidy}, at the start of each scheduled run. */
export const tidyUp = internalMutation({ args: {}, handler: (ctx) => tidy(ctx, Date.now()) });

/**
 * **Erase what YouTube told us before its 30 days are up** (§2.5), daily and on every deployment. Where
 * the schedule doesn't run, this is also what takes down a mark and deletes a file left behind.
 */
export const eraseOldYouTube = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    await tidy(ctx, Date.now());
    return null;
  },
});
