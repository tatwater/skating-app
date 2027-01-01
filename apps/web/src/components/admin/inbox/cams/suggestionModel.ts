import type { api } from '@skating/convex/api';
import {
  DEFAULT_VIEW_WIDTH_DEG,
  foldCameraText,
  MAX_CAMERA_NAME_CHARS,
  parseYouTubeAddress,
  youTubeDataIsDue,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { ageInWords } from '@/lib/ages';
import { firstName } from '../../body/frame/bodyModel';
import { blockerOf, type CamDraft, emptyDraft, kindOf } from '../../body/tabs/cams/camDraft';
import type { Placement } from '../../cams/placing/placing';
import { shownName } from '../blocks/shownName';
import type { RequestItem, Row } from '../handlers/Request/requestModel';

/** A suggested camera in the Inbox, as data: what's drawn, and the camera *Approve* would add. */
export type Suggestion = NonNullable<FunctionReturnType<typeof api.lakeCamsAsks.suggestion>>;

const HOUR_MS = 3_600_000;

/** What YouTube said, while we may still say it: a page left open ages too. */
export const streamOf = ({ youTube }: Pick<Suggestion, 'youTube'>, now: number) =>
  youTube === null || youTubeDataIsDue(youTube.fetchedAt, now) ? null : youTube;

/** The video to play beside the map, or `null` where there's only a page to open. */
export function playable(s: Suggestion, now: number): string | null {
  const stream = streamOf(s, now);
  const named = parseYouTubeAddress(s.address);
  return named?.names === 'video' && stream?.live === true && stream.embeddable === true
    ? named.videoId
    : null;
}

/** A link's site, without the `www.`. */
export const hostOf = (address: string): string => new URL(address).host.replace(/^www\./, '');

/** What the pane calls it: whose stream it is, or the site it's on. */
export const suggestionTitle = (s: Suggestion, now: number): string =>
  streamOf(s, now)?.channelTitle ?? hostOf(s.address);

/**
 * The camera *Approve* adds, as the form would open on it. Nothing of YouTube's is copied into what we
 * keep for good: its name and its words are ours, from the lake's own name. Approving is somebody saying
 * they looked and nothing forbids it, so that's the basis it opens on.
 */
export function suggestedDraft(s: Suggestion, lake: string, now: number): CamDraft {
  const draft: CamDraft = {
    ...emptyDraft(now),
    address: s.address,
    name: (s.name ?? `${lake} camera`).slice(0, MAX_CAMERA_NAME_CHARS),
    basis: 'none_found_against',
  };
  const stream = streamOf(s, now);
  if (stream?.channelId === undefined) return draft;
  const channel = `https://www.youtube.com/channel/${stream.channelId}`;
  // A video's own address dies when the stream restarts, so a link goes to the channel too.
  if (stream.embeddable !== true) return { ...draft, picked: 'link', address: channel };
  const word = foldCameraText(lake);
  const named = foldCameraText(stream.title ?? '').includes(word);
  return { ...draft, address: channel, page: channel, matchWords: named ? [word] : [] };
}

/**
 * What has to be settled in the form before it can be added, or `null` when one press will do. A picture
 * always does: somebody has to have read its site's `robots.txt`.
 */
export function unsettled(draft: CamDraft): string | null {
  return (
    blockerOf(draft) ?? (kindOf(draft) === 'still' ? 'Say whether we may fetch its picture' : null)
  );
}

// ── The blocks ──────────────────────────────────────────────────────────────────────────────────

export function checkedRows(
  s: Suggestion,
  lake: { name: string; size: string | null },
  now: number,
) {
  const stream = streamOf(s, now);
  const rows: Row[] = [{ label: 'Link', value: linkWords(s, now) }];
  if (stream?.live === true) {
    rows.push({
      label: 'Plays here',
      value:
        stream.embeddable === true ? 'Yes, its owner allows it' : 'No, its owner doesn’t allow it',
    });
  }
  rows.push({
    label: 'On file',
    value: s.onFile.length === 0 ? 'Not yet' : s.onFile.map(onFileWords).join(' · '),
  });
  rows.push({ label: 'Lake', value: [lake.name, lake.size].filter(Boolean).join(' · ') });
  return rows;
}

function linkWords(s: Suggestion, now: number): string {
  if (s.youTubeLink === null) return `${hostOf(s.address)} · we haven’t opened it`;
  if (s.youTubeLink !== 'video') return 'YouTube · a channel, not one stream';
  const stream = streamOf(s, now);
  if (stream === null) return 'YouTube · no answer about it yet';
  const fresh = now - stream.fetchedAt < HOUR_MS;
  const when = fresh ? 'now' : ageInWords(stream.fetchedAt, now).toLowerCase();
  return `YouTube · ${stream.live ? 'live' : 'not live'} ${when}`;
}

const onFileWords = ({ name, saidNo, hidden }: Suggestion['onFile'][number]): string =>
  saidNo ? `${name}, whose owner said no` : hidden ? `${name}, hidden from skaters` : name;

/** What approving does, going by the camera it would add. */
export function approvingRows(draft: CamDraft, lake: string, tells: string): Row[] {
  const adds = {
    youtube: `The camera, live, on ${lake}`,
    still: `The camera, and its picture, on ${lake}`,
    link: `A link to it, on ${lake}`,
    feed: '',
  }[kindOf(draft)];
  return [
    { label: 'Adds', value: adds },
    { label: 'Called', value: draft.name },
    { label: 'Tells', value: tells },
  ];
}

/** Who a decision tells. */
export function tellsWords(
  item: Pick<RequestItem, 'asks' | 'memberCount' | 'memberCountIsFloor'>,
): string {
  const only = item.memberCount === 1 ? shownName(item.asks[0]?.asker ?? null) : null;
  if (only !== null) return only;
  const n = item.memberCount.toLocaleString('en-US');
  return item.memberCount === 1
    ? 'The person who sent it in'
    : `The ${n}${item.memberCountIsFloor ? '+' : ''} people who sent it in`;
}

/** What one of the people who sent it in did on the map, or `null` where that's nobody's pin we show. */
export function placedByWords(
  s: Pick<Suggestion, 'placed' | 'requestId'>,
  ask: Pick<RequestItem['asks'][number], 'requestId' | 'asker'>,
): string | null {
  const asker = shownName(ask.asker);
  const who = asker === null ? 'They' : firstName(asker);
  if (s.placed === null) return ask.requestId === s.requestId ? `${who} left the spot to us` : null;
  if (ask.requestId !== s.placed.requestId) return null;
  return s.placed.bearingDeg === undefined
    ? `${who} placed the pin`
    : `${who} placed the pin and turned it`;
}

/** What the map opens on. A skater only turns it, so it has the usual width, as it's drawn. */
export const placementAsked = ({ placed }: Pick<Suggestion, 'placed'>): Placement => ({
  point: placed?.point ?? null,
  bearingDeg: placed?.bearingDeg ?? null,
  widthDeg: placed?.widthDeg ?? (placed?.bearingDeg === undefined ? null : DEFAULT_VIEW_WIDTH_DEG),
});

/** The placement as it's sent: no pin, nothing to send. */
export const placementToSend = ({ point, bearingDeg, widthDeg }: Placement) =>
  point === null
    ? undefined
    : {
        point,
        ...(bearingDeg !== null && { bearingDeg }),
        ...(bearingDeg !== null && widthDeg !== null && { widthDeg }),
      };
