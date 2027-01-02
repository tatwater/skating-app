/**
 * **What the checker asks YouTube**, with our key and by three calls: `videos.list` about the streams we
 * hold, and for a missing one `playlistItems.list`, a channel's own list of its videos, then
 * `search.list`, which is dear and leaves live streams out. Neither list says a stream is live: only
 * `videos.list` does. Never its public feed, which its `robots.txt`
 * rules out (B10 §11.7). Everything here is YouTube's data: kept 28 days at most, and never counted
 * into a figure of our own (§2.5).
 */

import {
  type CameraSource,
  type FetchFailure,
  isCamerasStream,
  isYouTubeVideoId,
} from '@skating/core';

export type YouTubeSource = Extract<CameraSource, { kind: 'youtube' }>;

/** The most ids one `videos.list` takes, and the most streams one search gives. */
export const YOUTUBE_PAGE = 50;
const TIMEOUT_MS = 20_000;
/** YouTube allows 100. */
const MAX_TITLE_CHARS = 200;
const API = 'https://www.googleapis.com/youtube/v3';

/** A live stream, as YouTube describes it. */
export interface LiveStream {
  videoId: string;
  title: string;
  channelId: string;
  channelTitle?: string;
  embeddable: boolean;
  madeForKids?: boolean;
}

export type YouTubeAnswer<T> = { ok: true; found: T } | { ok: false; failure: FetchFailure };

export interface YouTubeCall {
  key: string;
  /** A local stand-in's base URL, for a proof on a throwaway backend. */
  standIn: string | null;
}

type Item = Record<string, Record<string, unknown> | undefined> & { id?: unknown };

async function ask(
  call: YouTubeCall,
  what: string,
  params: Record<string, string>,
): Promise<YouTubeAnswer<Item[]> & { next?: string }> {
  const base = call.standIn === null ? API : `${call.standIn}/www.googleapis.com/youtube/v3`;
  try {
    // The key goes in a header, so no address that could be logged holds it.
    const answer = await fetch(`${base}/${what}?${new URLSearchParams(params)}`, {
      headers: { 'X-Goog-Api-Key': call.key },
      // The key would go along to wherever it sent us.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!answer.ok) return { ok: false, failure: { status: answer.status } };
    const { items, nextPageToken } = (await answer.json()) as Record<string, unknown>;
    // An answer with no list isn't "no such stream": nothing goes dark on it.
    if (!Array.isArray(items)) return { ok: false, failure: { empty: true } };
    return {
      ok: true,
      found: items.filter((i): i is Item => typeof i === 'object' && i !== null),
      ...(typeof nextPageToken === 'string' && nextPageToken !== '' ? { next: nextPageToken } : {}),
    };
  } catch (error) {
    return { ok: false, failure: { error } };
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

/** Which of these videos are live now. One that ended, went private or was deleted isn't among them. */
export async function liveAmong(
  call: YouTubeCall,
  videoIds: readonly string[],
): Promise<YouTubeAnswer<LiveStream[]>> {
  const got = await ask(call, 'videos', {
    part: 'snippet,status,liveStreamingDetails',
    id: videoIds.join(','),
    maxResults: String(YOUTUBE_PAGE),
  });
  if (!got.ok) return got;
  const found = got.found.flatMap(({ id, snippet, status, liveStreamingDetails: live }) => {
    const [videoId, title, channelId] = [text(id), text(snippet?.title), text(snippet?.channelId)];
    if (videoId === undefined || !isYouTubeVideoId(videoId)) return [];
    if (title === undefined || channelId === undefined) return [];
    if (snippet?.liveBroadcastContent !== 'live' || live?.actualEndTime !== undefined) return [];
    const channelTitle = text(snippet.channelTitle);
    const kids = status?.madeForKids;
    return [
      {
        videoId,
        title: title.slice(0, MAX_TITLE_CHARS),
        channelId,
        embeddable: status?.embeddable === true,
        ...(channelTitle !== undefined
          ? { channelTitle: channelTitle.slice(0, MAX_TITLE_CHARS) }
          : {}),
        ...(typeof kids === 'boolean' ? { madeForKids: kids } : {}),
      },
    ];
  });
  return { ok: true, found };
}

/** One page of a channel's videos or of a search: ids alone, and where the next page starts if there is one. */
export type VideoPage = YouTubeAnswer<string[]> & { next?: string };

const pageOf = (
  got: YouTubeAnswer<Item[]> & { next?: string },
  idOf: (item: Item) => unknown,
): VideoPage => {
  if (!got.ok) return got;
  const ids = got.found.map(idOf).filter((id): id is string => isYouTubeVideoId(text(id) ?? ''));
  return { ok: true, found: ids, ...(got.next !== undefined ? { next: got.next } : {}) };
};

/**
 * A page of everything public on a channel, newest first, its running streams among the rest. The list's
 * id is the channel's with `UU` for `UC`. A channel with nothing on it has no list, which is a 404.
 */
export async function channelVideos(
  call: YouTubeCall,
  channelId: string,
  page?: string,
): Promise<VideoPage> {
  const got = await ask(call, 'playlistItems', {
    part: 'contentDetails',
    playlistId: `UU${channelId.slice(2)}`,
    maxResults: String(YOUTUBE_PAGE),
    ...(page !== undefined ? { pageToken: page } : {}),
  });
  if (!got.ok && got.failure.status === 404) return { ok: true, found: [] };
  return pageOf(got, (item) => item.contentDetails?.videoId);
}

/**
 * A page of a channel's live streams, **never to be taken for all of them**: on 2027-01-01 a search left
 * out three that were live. Only ids: its titles come escaped, so they aren't read.
 */
export async function searchLive(
  call: YouTubeCall,
  channelId: string,
  page?: string,
): Promise<VideoPage> {
  const got = await ask(call, 'search', {
    part: 'id',
    channelId,
    type: 'video',
    eventType: 'live',
    maxResults: String(YOUTUBE_PAGE),
    ...(page !== undefined ? { pageToken: page } : {}),
  });
  return pageOf(got, (item) => (item.id as { videoId?: unknown } | undefined)?.videoId);
}

/** What a look at a stream came to. Only `live` is shown. */
export type StreamLook =
  | { found: 'live' | 'no_embed'; stream: LiveStream }
  | { found: 'unclear' }
  | { found: 'dark' };

const lookOf = (stream: LiveStream): StreamLook => ({
  found: stream.embeddable ? 'live' : 'no_embed',
  stream,
});

/** The stream a camera holds, among what is live now. Under another name it's another stream. */
export function heldStream(
  source: YouTubeSource,
  videoId: string,
  live: readonly LiveStream[],
): StreamLook {
  const stream = live.find((s) => s.videoId === videoId);
  return stream !== undefined &&
    stream.channelId === source.channelId &&
    isCamerasStream(source, stream.title)
    ? lookOf(stream)
    : { found: 'dark' };
}

/**
 * Which live stream on a channel is whose, by our words for each. Two streams that fit one camera, or
 * two cameras that fit one stream, are unclear: staff are asked, and nothing is picked.
 */
export function matchStreams(
  sources: readonly YouTubeSource[],
  live: readonly LiveStream[],
): StreamLook[] {
  const fits = sources.map((source) =>
    live.filter((s) => s.channelId === source.channelId && isCamerasStream(source, s.title)),
  );
  return fits.map((mine, i) => {
    const [stream, another] = mine;
    if (stream === undefined) return { found: 'dark' };
    const shared = fits.some((theirs, j) => j !== i && theirs.includes(stream));
    return another !== undefined || shared ? { found: 'unclear' } : lookOf(stream);
  });
}
