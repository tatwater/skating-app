/** Recognizing a camera's address, and telling when two are the same one. */

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'youtube-nocookie.com', 'youtu.be']);
/** Parameters that say how somebody got there, never what is there. */
const TRACKING = /^(utm_.*|fbclid|gclid|msclkid|mc_[ce]id|igshid|si|feature)$/i;

export const isYouTubeVideoId = (id: string): boolean => VIDEO_ID.test(id);
export const isYouTubeChannelId = (id: string): boolean => CHANNEL_ID.test(id);

/** What a YouTube address names. A handle or an old-style name still needs its channel id looked up. */
export type YouTubeAddress =
  | { names: 'video'; videoId: string }
  | { names: 'channel'; channelId: string }
  | { names: 'handle'; handle: string }
  | { names: 'legacy'; form: 'c' | 'user'; name: string };

/**
 * An address as typed or pasted, scheme optional, as a URL: http or https, a named public host, and no
 * sign-in inside it. `null` for anything else. An address that is only numbers is refused: a camera we
 * show has an owner we can name.
 */
function webUrl(text: string | null | undefined): URL | null {
  const typed = text?.trim();
  if (!typed || /\s/.test(typed)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(typed);
  let url: URL;
  try {
    url = new URL(hasScheme ? typed : `https://${typed}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username !== '' || url.password !== '') return null;
  const host = url.hostname.replace(/\.$/, '');
  return /\.[a-z][a-z0-9-]*$/i.test(host) && !/\.(local|internal|localhost)$/i.test(host)
    ? url
    : null;
}

/** Whether this is a full address a person's browser can open: what a stored `pageUrl` must be. */
export function isWebAddress(text: string | null | undefined): text is string {
  return /^https?:\/\//i.test(text ?? '') && webUrl(text) !== null;
}

/** An address as typed, made whole for storing (`https://` where none was given), or `null`. */
export const toWebAddress = (text: string): string | null => webUrl(text)?.href ?? null;

const bareHost = (url: URL) =>
  url.hostname
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^(www|m)\./, '');

/** What a YouTube address names, in its usual forms, or `null` when it isn't one or names neither. */
export function parseYouTubeAddress(text: string): YouTubeAddress | null {
  const url = webUrl(text);
  if (url === null || !YOUTUBE_HOSTS.has(bareHost(url))) return null;
  const [first = '', second = ''] = url.pathname.split('/').filter(Boolean);
  const video = (id: string | null): YouTubeAddress | null =>
    id !== null && VIDEO_ID.test(id) ? { names: 'video', videoId: id } : null;
  const channel = (id: string | null): YouTubeAddress | null =>
    id !== null && CHANNEL_ID.test(id) ? { names: 'channel', channelId: id } : null;
  if (bareHost(url) === 'youtu.be') return video(first);
  if (first === 'watch') return video(url.searchParams.get('v'));
  if (first === 'embed' && second === 'live_stream')
    return channel(url.searchParams.get('channel'));
  if (['live', 'embed', 'shorts', 'v'].includes(first)) return video(second);
  if (first === 'channel') return channel(second);
  if (/^@[^@]+$/.test(first)) return { names: 'handle', handle: first.slice(1).toLowerCase() };
  if ((first === 'c' || first === 'user') && second !== '') {
    return { names: 'legacy', form: first, name: second.toLowerCase() };
  }
  return null;
}

/**
 * One key for an address however it was typed: the scheme, `www.`, the fragment, a closing slash,
 * tracking parameters and the parameters' order don't count. The path's case does. `null` when it
 * isn't an address we'd take.
 */
export function addressKey(text: string): string | null {
  const named = parseYouTubeAddress(text);
  if (named !== null) {
    switch (named.names) {
      case 'video':
        return `youtube:video/${named.videoId}`;
      case 'channel':
        return `youtube:channel/${named.channelId}`;
      case 'handle':
        return `youtube:@${named.handle}`;
      case 'legacy':
        return `youtube:${named.form}/${named.name}`;
    }
  }
  const url = webUrl(text);
  if (url === null) return null;
  const params = [...url.searchParams].filter(([name]) => !TRACKING.test(name));
  const query = new URLSearchParams(params.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const host = url.hostname
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^www\./, '');
  const port = url.port === '' ? '' : `:${url.port}`;
  const path = url.pathname.replace(/\/+$/, '');
  return `${host}${port}${path}${params.length > 0 ? `?${query}` : ''}`;
}

/** Names a page gives the time, or the made-up number, it puts after a picture so that a browser asks again. */
const TIME_NAME =
  /^(_|_?ts?|cache|cachebuster|cb|dummy|nc|nocache|r|rand|random|refresh|reload|rnd|time|timestamp|v)$/i;
/** What's under such a name: any long number, or a fraction. */
const MADE_UP = /^(\d{9,}(\.\d+)?|0?\.\d+)$/;
/** With no name, a time since 2014 in seconds or milliseconds, or a fraction. Any other may be a camera's own. */
const BARE_TIME = /^(1[4-9]\d{8}(\d{3})?(\.\d+)?|0?\.\d+)$/;
/** A time in milliseconds is one under any name. */
const MILLISECONDS = /^1[4-9]\d{11}$/;

function isTime([name, value]: [string, string]): boolean {
  if (value === '') return BARE_TIME.test(name);
  return MILLISECONDS.test(value) || (TIME_NAME.test(name) && MADE_UP.test(value));
}

/** A picture's key without the time its page put after it. Anything else there may say which camera it is. */
export function keyWithoutTime(key: string): string {
  const [path = key, query] = key.split('?');
  if (query === undefined) return key;
  const params = [...new URLSearchParams(query)].filter((param) => !isTime(param));
  return params.length === 0 ? path : `${path}?${new URLSearchParams(params)}`;
}

function pictureKey(url: string): string | null {
  const key = addressKey(url);
  return key === null ? null : keyWithoutTime(key);
}

/** Where a camera's picture or video comes from, as stored on its row. */
export type CameraSource =
  | {
      kind: 'youtube';
      channelId: string;
      /** Our words for its stream: a live one whose title has them all is this camera. */
      matchWords: string[];
      /** No other stream is on the channel, so a live one there is this camera whatever its title. */
      onlyStream?: boolean;
    }
  | {
      kind: 'still';
      from: 'address';
      url: string;
      /** The site's `robots.txt` rules the picture out, so no machine of ours may fetch it. */
      robotsDisallowed?: boolean;
    }
  | { kind: 'still'; from: 'vermont_roads'; netId: string; id: string }
  | { kind: 'still'; from: 'usgs'; cameraId: string }
  | { kind: 'link' };

/** Text as two typings of it compare: lowercase, its spaces tidied. */
export const foldCameraText = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

/** Our words for a stream as stored: lowercase, each once, in order. */
export const streamWords = (typed: readonly string[]): string[] =>
  [...new Set(typed.map(foldCameraText))].filter((w) => w !== '').sort();

/** Whether a live stream's title is this camera's. Nothing matches a camera we have no words for. */
export function isCamerasStream(
  source: Extract<CameraSource, { kind: 'youtube' }>,
  title: string,
): boolean {
  if (source.onlyStream === true) return true;
  const wanted = streamWords(source.matchWords);
  const has = foldCameraText(title);
  return wanted.length > 0 && wanted.every((w) => has.includes(w));
}

/**
 * Whether one live stream could be taken for either of these: the same channel, and one's words are
 * all among the other's. Stricter than {@link cameraSourceKey}: an owner's "no" to a stream mustn't be
 * got round by adding it again with one word more.
 */
export function mayBeSameStream(a: CameraSource, b: CameraSource): boolean {
  if (a.kind !== 'youtube' || b.kind !== 'youtube' || a.channelId !== b.channelId) return false;
  if (a.onlyStream === true || b.onlyStream === true) return true;
  const [few, many] = [streamWords(a.matchWords), streamWords(b.matchWords)].sort(
    (x, y) => x.length - y.length,
  ) as [string[], string[]];
  return few.every((w) => many.some((m) => m.includes(w)));
}

/**
 * The key that says two rows are the same camera. `null` when the source doesn't single one out: a page
 * can hold several, and so can a channel whose stream we have no words for. A link that used to show a
 * picture (`pictureWas`) is still known by that. A time after a picture's address doesn't count.
 */
export function cameraSourceKey(source: CameraSource, pictureWas?: string): string | null {
  if (source.kind === 'link') return pictureWas === undefined ? null : pictureKey(pictureWas);
  if (source.kind === 'youtube') {
    const channel = `youtube:channel/${source.channelId}`;
    if (source.onlyStream === true) return channel;
    const wanted = streamWords(source.matchWords);
    return wanted.length > 0 ? `${channel}#${wanted.join('|')}` : null;
  }
  if (source.from === 'address') return pictureKey(source.url);
  return source.from === 'usgs'
    ? `usgs:${source.cameraId.trim()}`
    : `vermont_roads:${foldCameraText(source.netId)}/${foldCameraText(source.id)}`;
}
