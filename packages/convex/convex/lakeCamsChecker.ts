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
  type CameraSource,
  type CronReport,
  type CronReportLine,
  cameraSourceKey,
  type FetchFailure,
  isBeingChecked,
  MAX_LIST_PAGES,
  MAX_SEARCH_PAGES,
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
  type QueryCtx,
} from './_generated/server';
import { recordApiCall } from './lib/apiMeter';
import { requireCapability } from './lib/auth';
import { eraseGoneBy } from './lib/lakeCams/day';
import { clearGone, GONE_TABLES } from './lib/lakeCams/gone';
import {
  CAMS_A_PASS,
  type PicturesRan,
  recordPicture,
  recordStream,
  type StreamSeen,
  type TidyPlace,
  tidy,
} from './lib/lakeCams/looks';
import {
  allCams,
  checksOf,
  claimList,
  claimRetry,
  claimSearch,
  claimSearchPage,
  claimVisit,
  keepChannelRead,
  mayVisit,
  searchSoon,
  settleSearch,
  stateOf,
  YOUTUBE_PROVIDER,
} from './lib/lakeCams/rows';
import { cameraAnswer, cameraSource, channelRead, lookFailure } from './lib/lakeCams/validators';
import {
  channelVideos,
  heldStream,
  type LiveStream,
  liveAmong,
  matchStreams,
  searchLive,
  type VideoPage,
  YOUTUBE_PAGE,
  type YouTubeCall,
  type YouTubeSource,
} from './lib/lakeCams/youtube';
import { continuesHere } from './lib/sharedJobs';
import { literals } from './lib/validators';
import { causedFetchFailure, StepTally, statusText } from './lib/weatherReport';
import { standInBaseUrl } from './weather';

const JOB = 'check lake cams';
/** Past this a run looks through no more channels: its pictures come after. */
const SEARCH_RUN_MS = 2 * 60_000;

const ids = v.array(v.id('lakeCams'));
const tidyPlace = v.optional(
  v.object({
    of: literals(['cameras', 'channels'] as const),
    cursor: v.union(v.string(), v.null()),
  }),
);
const searchWhy = v.union(v.literal('schedule'), v.literal('newly_down'), v.literal('staff'));
type SearchWhy = (typeof searchWhy)['type'];

type Turn = {
  cameraId: Id<'lakeCams'>;
  kind: CameraSource['kind'];
  visitedAt: number;
  /** What it shares a visit by, if anything. */
  shared: string | null;
};

/** The cameras whose turn it is, among one page of them. */
export const due = internalQuery({
  args: { now: v.number(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { now, cursor }): Promise<{ turns: Turn[]; next: string | null }> => {
    const cams = await ctx.db.query('lakeCams').paginate({ numItems: CAMS_A_PASS, cursor });
    const turns: Turn[] = [];
    for (const camera of cams.page) {
      if (!mayVisit(camera)) continue;
      const { _id: cameraId, source } = camera;
      const { visitedAt, turnedAway } = (await checksOf(ctx, cameraId)) ?? {};
      const shared = sharedVisitKey(source);
      // How long a shared visit waits goes by all of its cameras: `claim` reads them, and may still say no.
      const noes = shared === null ? turnedAway : 0;
      if (nextVisitAt(visitedAt, camera, now, noes) !== null) continue;
      turns.push({
        cameraId,
        kind: source.kind,
        visitedAt: visitedAt ?? 0,
        shared,
      });
    }
    return { turns, next: cams.isDone ? null : cams.continueCursor };
  },
});

/** Every camera whose turn it is, longest unvisited first; one for each visit that serves several. */
async function allDue(ctx: ActionCtx) {
  const now = Date.now();
  const turns: Turn[] = [];
  let cursor: string | null = null;
  do {
    const page: { turns: Turn[]; next: string | null } = await ctx.runQuery(
      internal.lakeCamsChecker.due,
      { now, cursor },
    );
    turns.push(...page.turns);
    cursor = page.next;
  } while (cursor !== null);
  turns.sort((a, b) => a.visitedAt - b.visitedAt);
  const first = turns.filter(
    ({ shared }, i) => shared === null || turns.findIndex((t) => t.shared === shared) === i,
  );
  const of = (youTube: boolean) =>
    first.filter((t) => (t.kind === 'youtube') === youTube).map((t) => t.cameraId);
  return { streams: of(true), pictures: of(false) };
}

/** Leave to visit, taken in the transaction that writes it down: every camera it serves, and when to go. */
export const claim = internalMutation({
  args: { cameraIds: ids, now: v.number(), patience: v.optional(v.number()) },
  handler: async (
    ctx,
    { cameraIds, now, patience },
  ): Promise<{ claimed: Id<'lakeCams'>[]; at: number }> => {
    const claimed: Id<'lakeCams'>[] = [];
    let at = now;
    for (const id of cameraIds) {
      const visit = await claimVisit(ctx, id, now, 'schedule', patience);
      if (!visit.go) continue;
      claimed.push(...visit.cameraIds);
      at = Math.max(at, visit.at);
    }
    return { claimed, at };
  },
});

/** {@link claimRetry}, for a look that failed. */
export const claimAgain = internalMutation({
  args: { cameraId: v.id('lakeCams'), now: v.number(), patience: v.number() },
  handler: (ctx, { cameraId, now, patience }) => claimRetry(ctx, cameraId, now, patience),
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
      v.object({ ok: v.literal(false), why: lookFailure, answer: v.optional(cameraAnswer) }),
    ),
    retried: v.optional(v.object({ answer: v.optional(cameraAnswer) })),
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
  v.object({ found: literals(['unclear', 'dark', 'ended', 'waiting', 'no_answer'] as const) }),
);

const DAY_MS = 86_400_000;

/**
 * What YouTube said of some cameras. Returns the channels a stream ended on, and why each may be
 * looked through. `channel`: this is what looking through that one found.
 */
export const streamsLooked = internalMutation({
  args: {
    looks: v.array(
      v.object({
        cameraId: v.id('lakeCams'),
        channelId: v.string(),
        look: streamLook,
        /** The stream the camera held when we asked. */
        held: v.optional(v.string()),
      }),
    ),
    now: v.number(),
    channel: v.optional(v.string()),
  },
  handler: async (ctx, { looks, now, channel }) => {
    const unfound = new Map<string, SearchWhy>();
    let turnedOn = 0;
    let turnedOff = 0;
    for (const { cameraId, channelId, look, held } of looks) {
      const done = await recordStream(ctx, cameraId, look, channelId, now, held);
      if (done === null) continue;
      if (done.turned === 'on') turnedOn++;
      if (done.turned === 'off') turnedOff++;
      if ('stream' in look) await keepChannelName(ctx, look.stream, now);
      else if (look.found !== 'ended') continue;
      else if (done.wasLive) {
        await searchSoon(ctx, channelId);
        unfound.set(channelId, 'newly_down');
      } else if (!unfound.has(channelId)) unfound.set(channelId, 'schedule');
    }
    if (channel !== undefined) {
      const states = (await camsOn(ctx, channel)).map((c) => c.held);
      if (states.every(Boolean)) await settleSearch(ctx, channel);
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

/** The cameras we may ask about on a channel, and whether each holds a stream. */
async function camsOn(ctx: QueryCtx, channelId: string): Promise<ChannelCam[]> {
  const cams: ChannelCam[] = [];
  for (const camera of await allCams(ctx)) {
    const source = streamOf(camera);
    if (source?.channelId !== channelId) continue;
    const held = (await stateOf(ctx, camera._id))?.video !== undefined;
    cams.push({ cameraId: camera._id, source, held });
  }
  return cams;
}
type ChannelCam = { cameraId: Id<'lakeCams'>; source: YouTubeSource; held: boolean };

/** Leave to read a channel's videos ({@link claimList}), and its cameras. */
export const claimChannelList = internalMutation({
  args: { channelId: v.string(), why: searchWhy, now: v.number() },
  handler: async (ctx, { channelId, why, now }) => {
    const cams = await camsOn(ctx, channelId);
    const missing = cams.filter((c) => !c.held).map((c) => c.cameraId);
    return { may: await claimList(ctx, channelId, why, now, missing), cams };
  },
});

/** {@link claimSearchPage}. */
export const claimAnotherPage = internalMutation({
  args: { channelId: v.string(), why: searchWhy, now: v.number() },
  handler: (ctx, { channelId, why, now }) => claimSearchPage(ctx, channelId, why, now),
});

/** {@link keepChannelRead}. */
export const channelLooked = internalMutation({
  args: { channelId: v.string(), of: literals(['list', 'search'] as const), read: channelRead },
  handler: (ctx, { channelId, of, read }) => keepChannelRead(ctx, channelId, of, read),
});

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
      return { channelId, why, cams: await camsOn(ctx, channelId) };
    }
    return null;
  },
});

export const countYouTube = internalMutation({
  args: { now: v.number() },
  handler: (ctx, { now }) => recordApiCall(ctx, YOUTUBE_PROVIDER, 1, now),
});

/** Count a unit about to be spent. A lost count never stops the look. */
async function countUnit(ctx: ActionCtx): Promise<void> {
  try {
    await ctx.runMutation(internal.lakeCamsChecker.countYouTube, { now: Date.now() });
  } catch (err) {
    console.warn('lake cams: a YouTube unit went uncounted', err);
  }
}

/** Ask YouTube which of these, at most a page, are live. */
async function askLive(ctx: ActionCtx, call: YouTubeCall, videoIds: readonly string[]) {
  await countUnit(ctx);
  return liveAmong(call, videoIds);
}

/** The streams live on a channel, as far as one way of looking through it found. */
interface ChannelLive {
  live: LiveStream[];
  /** What broke it off, where something did. Another that fits may be in what wasn't read. */
  failure?: FetchFailure;
  /** Read to its end, not only as far as we go. */
  whole: boolean;
}

/**
 * Page after page of a channel's videos, each id asked about: `next` gives a page, or `null` to stop there.
 * Only what `videos.list` says is live comes back. What it came to goes on the channel's row.
 */
async function lookThrough(
  ctx: ActionCtx,
  call: YouTubeCall,
  channelId: string,
  of: 'list' | 'search',
  next: (page: string | undefined, done: number) => Promise<VideoPage | null>,
): Promise<ChannelLive> {
  const at = Date.now();
  const live: LiveStream[] = [];
  let videos = 0;
  let page: string | undefined;
  let failure: FetchFailure | undefined;
  for (let done = 0; done === 0 || page !== undefined; done++) {
    const got = await next(page, done);
    if (got === null) break;
    if (!got.ok) {
      failure = got.failure;
      break;
    }
    videos += got.found.length;
    page = got.next;
    if (got.found.length === 0) continue;
    const answer = await askLive(ctx, call, got.found);
    if (!answer.ok) {
      failure = answer.failure;
      break;
    }
    live.push(...answer.found.filter((s) => !live.some((l) => l.videoId === s.videoId)));
  }
  if (failure !== undefined) return { live, failure, whole: false };
  await ctx.runMutation(internal.lakeCamsChecker.channelLooked, {
    channelId,
    of,
    read: { at, videos, live: live.length, more: page !== undefined },
  });
  return { live, whole: page === undefined };
}

const chunks = <T>(all: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(all.length / size) }, (_, i) =>
    all.slice(i * size, (i + 1) * size),
  );

/**
 * Look at some cameras' streams, whose visits are claimed: ask about the ones held, then look through the
 * channels with one missing, by their own lists of videos first and by a search for what those leave. A
 * stream neither gives is only ever *not found*, and both look again. An answer we didn't get, or got part
 * of, changes nothing: a stream is then shown until it's three hours since anybody saw it live. Every camera's look ends here, answered or not, and not before
 * its search: staff watch for the end of it.
 */
async function lookAtStreams(
  ctx: ActionCtx,
  call: YouTubeCall,
  cameraIds: Id<'lakeCams'>[],
  tally: StepTally,
  searchUntil: number,
  staff = false,
): Promise<void> {
  const wanted = new Map<string, SearchWhy>();
  const failed = (what: string, failure: Parameters<typeof causedFetchFailure>[0]) => {
    const said = failure.status !== undefined ? statusText('YouTube', failure.status) : what;
    tally.fail(causedFetchFailure(failure, said), what);
  };
  type Looked = { cameraId: Id<'lakeCams'>; channelId: string; look: StreamSeen; held?: string };
  /** Those whose look isn't over, by camera; and the channels YouTube wouldn't answer for. */
  const open = new Map<Id<'lakeCams'>, string>();
  const unanswered = new Set<string>();
  const want = (channelId: string, why: SearchWhy) => {
    if (wanted.get(channelId) !== 'newly_down') wanted.set(channelId, staff ? 'staff' : why);
  };
  const record = async (looks: Looked[], channel?: string) => {
    const done = await ctx.runMutation(internal.lakeCamsChecker.streamsLooked, {
      looks,
      now: Date.now(),
      ...(channel !== undefined ? { channel } : {}),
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
    const looks = group.flatMap(({ cameraId, source, videoId }): Looked[] => {
      const { channelId } = source;
      if (videoId === undefined) {
        open.set(cameraId, channelId);
        want(channelId, 'schedule');
        return [];
      }
      if (!live.ok) {
        return [{ cameraId, channelId, look: { found: 'no_answer' }, held: videoId }];
      }
      const held = heldStream(source, videoId, live.found);
      if ('stream' in held) return [{ cameraId, channelId, look: held, held: videoId }];
      open.set(cameraId, channelId);
      return [{ cameraId, channelId, look: { found: 'ended' }, held: videoId }];
    });
    for (const { channelId, why } of await record(looks)) want(channelId, why);
  }

  /** What was live on each channel looked through, so a search adds to its list and doesn't replace it. */
  const found = new Map<string, LiveStream[]>();
  /** Those from a reading that didn't break off. One from the rest may not be the only one that fits. */
  const sure = new Set<string>();
  const keepFound = (channelId: string, { live, failure }: ChannelLive, what: string) => {
    const had = found.get(channelId) ?? [];
    const more = live.filter((s) => !had.some((h) => h.videoId === s.videoId));
    found.set(channelId, [...had, ...more]);
    if (failure !== undefined) {
      failed(what, failure);
      unanswered.add(channelId);
    } else for (const { videoId } of live) sure.add(videoId);
  };
  /** Channels whose whole list was read, and holds no stream for what's still missing. */
  const noneListed = new Set<string>();
  /** Write down what is live on a channel for its cameras; whether one is still missing. */
  const settle = async (channelId: string, cams: ChannelCam[], over: boolean): Promise<boolean> => {
    const matched = matchStreams(
      cams.map((c) => c.source),
      found.get(channelId) ?? [],
    );
    let missing = false;
    const looks = cams.flatMap(({ cameraId, held }, i): Looked[] => {
      // One that holds a stream was asked about by its id, which says more than a list does.
      if (held) return [];
      const look = matched[i] as StreamSeen;
      const counts = 'stream' in look ? sure.has(look.stream.videoId) : look.found !== 'dark';
      if (counts) return [{ cameraId, channelId, look }];
      missing = true;
      if (!over) return [];
      return [{ cameraId, channelId, look: unanswered.has(channelId) ? NO_ANSWER : DARK }];
    });
    await record(looks, channelId);
    for (const { cameraId } of looks) open.delete(cameraId);
    return missing;
  };

  for (const [channelId, why] of [...wanted]) {
    if (Date.now() >= searchUntil) break;
    const now = Date.now();
    const { may, cams } = await ctx.runMutation(internal.lakeCamsChecker.claimChannelList, {
      channelId,
      why,
      now,
    });
    // Another look is on this channel, for all of its cameras.
    if (may === 'just_read') wanted.delete(channelId);
    if (may !== 'go') continue;
    tally.add('lists');
    const read = await lookThrough(ctx, call, channelId, 'list', async (page, done) => {
      if (done === MAX_LIST_PAGES) return null;
      await countUnit(ctx);
      return channelVideos(call, channelId, page);
    });
    keepFound(channelId, read, 'reading a channel’s videos');
    if (read.whole) noneListed.add(channelId);
    if (!(await settle(channelId, cams, false))) wanted.delete(channelId);
  }

  while (wanted.size > 0 && Date.now() < searchUntil) {
    const next = await ctx.runMutation(internal.lakeCamsChecker.claimNextSearch, {
      wanted: [...wanted].map(([channelId, why]) => ({ channelId, why })),
      now: Date.now(),
    });
    if (next === null) break;
    const { channelId, why, cams } = next;
    wanted.delete(channelId);
    const read = await lookThrough(ctx, call, channelId, 'search', async (page, done) => {
      if (done === MAX_SEARCH_PAGES) return null;
      const go =
        done === 0 ||
        (await ctx.runMutation(internal.lakeCamsChecker.claimAnotherPage, {
          channelId,
          why,
          now: Date.now(),
        }));
      if (!go) return null;
      tally.add('searches');
      return searchLive(call, channelId, page);
    });
    keepFound(channelId, read, 'searching a channel');
    await settle(channelId, cams, true);
  }
  await record(
    [...open].map(([cameraId, channelId]) => ({
      cameraId,
      channelId,
      look: unanswered.has(channelId)
        ? NO_ANSWER
        : noneListed.has(channelId)
          ? DARK
          : { found: 'waiting' as const },
    })),
  );
}

/** The key and where to ask, or `null` with no key set. */
function youTubeCall(): YouTubeCall | null {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  return key ? { key, standIn: standInBaseUrl('LAKE_CAMS_BASE_URL') } : null;
}

const NO_ANSWER = { found: 'no_answer' } as const;
const DARK = { found: 'dark' } as const;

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
    let from: TidyPlace | undefined;
    do {
      const pass: { turnedOff: number; next: TidyPlace | null } = await ctx.runMutation(
        internal.lakeCamsChecker.tidyUp,
        { from },
      );
      tally.add('turnedOff', pass.turnedOff);
      from = pass.next ?? undefined;
    } while (from !== undefined);
  });
  let turn: { streams: Id<'lakeCams'>[]; pictures: Id<'lakeCams'>[] } = {
    streams: [],
    pictures: [],
  };
  await attempt('finding what is due', async () => {
    turn = await allDue(ctx);
  });
  const call = youTubeCall();
  if (turn.streams.length > 0 && call === null) {
    problems.push(NO_KEY);
    tally.line('fail', NO_KEY);
  } else if (call !== null) {
    await attempt('checking streams', async () => {
      const searchUntil = Date.now() + SEARCH_RUN_MS;
      for (const group of chunks(turn.streams, YOUTUBE_PAGE)) {
        const { claimed } = await ctx.runMutation(internal.lakeCamsChecker.claim, {
          cameraIds: group,
          now: Date.now(),
        });
        await lookAtStreams(ctx, call, claimed, tally, searchUntil);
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
  const did = ['stored', 'searches', 'lists', 'turnedOn', 'turnedOff'].some(
    (k) => (counts[k] ?? 0) > 0,
  );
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
    await lookAtStreams(ctx, call, [cameraId], tally, Date.now() + SEARCH_RUN_MS, true);
    for (const cause of tally.causes()) console.warn(`lake cams: ${cause.sampleText}`);
    return null;
  },
});

/** What a press of *Check now* did. */
export type CheckNowAnswer =
  /** Under way, or from `startsAt` when its owner's server was asked moments ago. The look answers for
   *  every camera in `cameraIds`: a road feed's whole network. */
  | { started: true; startsAt: number; cameraIds: Id<'lakeCams'>[] }
  /** `checking`: a look is waiting or under way. `checked_lately`: its owner is left alone until
   *  `nextAt`. `never_checked`: one we may not show or may not ask for. */
  | { started: false; why: 'checking' | 'checked_lately'; nextAt: number }
  | { started: false; why: 'never_checked'; nextAt: null };

/**
 * **Check a camera now**, for staff. Presses may come in a row: each takes its turn at its owner's
 * server. One the schedule has slowed down for, since its server turns us away, is asked all the same. What one finds is on the camera's row once the look is over (staff's `get` says `checking`).
 */
export const checkNow = mutation({
  args: { cameraId: v.id('lakeCams') },
  handler: async (ctx, { cameraId }): Promise<CheckNowAnswer> => {
    await requireCapability(ctx, 'body.cameras');
    const camera = await ctx.db.get(cameraId);
    const onYouTube = streamOf(camera) !== null;
    // Before the visit is claimed: a press that can't look mustn't use the camera's turn.
    if (onYouTube && youTubeCall() === null) {
      throw new ConvexError('YouTube cameras can’t be checked here: there is no YouTube key yet.');
    }
    const now = Date.now();
    const visit = await claimVisit(ctx, cameraId, now, 'staff');
    if (!visit.go) {
      const { nextAt } = visit;
      if (nextAt === null) return { started: false, why: 'never_checked', nextAt };
      const checking = isBeingChecked(await checksOf(ctx, cameraId), now);
      return { started: false, why: checking ? 'checking' : 'checked_lately', nextAt };
    }
    const { cameraIds, at } = visit;
    if (onYouTube) {
      await ctx.scheduler.runAfter(0, internal.lakeCamsChecker.lookAtStream, { cameraId });
    } else {
      await ctx.scheduler.runAt(at, internal.lakeCamsFetch.look, { cameraIds });
    }
    return { started: true, startsAt: at, cameraIds };
  },
});

/** {@link tidy}, at the start of each scheduled run. */
export const tidyUp = internalMutation({
  args: { from: tidyPlace },
  handler: (ctx, { from }) => tidy(ctx, Date.now(), from),
});

/**
 * **Erase what YouTube told us before its 30 days are up** (§2.5), daily and on every deployment. Where
 * the schedule doesn't run, this is also what takes down a mark and deletes a file left behind.
 */
export const eraseOldYouTube = internalMutation({
  args: { from: tidyPlace },
  handler: async (ctx, { from }): Promise<null> => {
    const { next } = await tidy(ctx, Date.now(), from);
    if (next !== null) {
      await ctx.scheduler.runAfter(0, internal.lakeCamsChecker.eraseOldYouTube, { from: next });
    } else {
      await ctx.scheduler.runAfter(0, internal.lakeCamsChecker.eraseGone, {});
    }
    return null;
  },
});

/**
 * {@link eraseGoneBy}, hourly and on every deployment: dev keeps pictures too, from a staff press. No
 * reader waits for it, since each asks what hasn't gone by now.
 */
export const eraseOldPictures = internalMutation({
  args: { from: v.optional(v.object({ cursor: v.string(), now: v.number() })) },
  handler: async (ctx, { from }): Promise<null> => {
    const now = from?.now ?? Date.now();
    const cursor = await eraseGoneBy(ctx, now, from?.cursor ?? null);
    if (cursor !== null) {
      await ctx.scheduler.runAfter(0, internal.lakeCamsChecker.eraseOldPictures, {
        from: { cursor, now },
      });
    }
    return null;
  },
});

/** {@link clearGone} over each table, after the daily tidying. */
export const eraseGone = internalMutation({
  args: {
    table: v.optional(literals(GONE_TABLES)),
    after: v.optional(v.id('lakeCams')),
  },
  handler: async (ctx, { table = GONE_TABLES[0], after }): Promise<null> => {
    const { done, last } = await clearGone(ctx, table, after ?? null, Date.now());
    const next = done ? GONE_TABLES[GONE_TABLES.indexOf(table) + 1] : table;
    if (next !== undefined) {
      await ctx.scheduler.runAfter(0, internal.lakeCamsChecker.eraseGone, {
        table: next,
        ...(!done && last !== null ? { after: last } : {}),
      });
    }
    return null;
  },
});
