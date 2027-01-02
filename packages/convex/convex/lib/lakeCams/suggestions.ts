/**
 * **Whether we have a camera somebody suggests** (B10 §7). A skater is told only of one they could find
 * themselves: one that staff keep hidden is `known`, and nothing else about it is said.
 */

import {
  addressKey,
  type CameraShows,
  cameraShows,
  cameraStanding,
  isCamerasStream,
  isOldPicture,
  keyWithoutTime,
  parseYouTubeAddress,
  youTubeDataIsDue,
} from '@skating/core';
import type { Infer } from 'convex/values';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { allCams, factsOf, mayVisit, rightsOf, showsCams, stateOf } from './rows';
import type { suggestedStream } from './validators';

type Camera = Doc<'lakeCams'>;
export type SuggestedStream = Infer<typeof suggestedStream>;

/** What a skater is told of a camera we have. */
export type HaveIt = {
  did: 'have_it';
  cameraId: Id<'lakeCams'>;
  waterBodyId: Id<'waterBodies'>;
  /** The lake it's on, where that isn't the one they're on. */
  otherLake: string | null;
  /**
   * It's off now: one we check comes back by itself, and any other waits for somebody to say so. `null`
   * where it's on, or where we check one nobody has seen working yet, which says nothing of it.
   */
  off: 'comes_back' | 'said_off' | null;
};
export type Recognized = HaveIt | { did: 'known' };

/** What a link says of a camera: the address itself, or the stream YouTube says is behind it. */
type Clue = { address: string } | { channelId: string; title: string; embeddable: boolean };

const channelKey = (channelId: string) => `youtube:channel/${channelId}`;

/** The cameras a clue could be. A page or a channel can hold several, so those count only on this lake. */
async function matches(ctx: QueryCtx, clue: Clue, here: Id<'waterBodies'>): Promise<Camera[]> {
  const cams = await allCams(ctx);
  if (!('address' in clue)) {
    return cams.filter(
      ({ source, pageKey, waterBodyId }) =>
        (source.kind === 'youtube' &&
          source.channelId === clue.channelId &&
          isCamerasStream(source, clue.title)) ||
        // One that can't play here went up as a link to its channel, and would again.
        (!clue.embeddable &&
          source.kind === 'link' &&
          waterBodyId === here &&
          pageKey === channelKey(clue.channelId)),
    );
  }
  const key = addressKey(clue.address);
  const named = parseYouTubeAddress(clue.address);
  const sure = cams.filter((c) => c.sourceKey === key || isOldPicture(c, key));
  if (named?.names === 'video') {
    const youTube = cams.filter((c) => c.source.kind === 'youtube');
    const states = await Promise.all(youTube.map((c) => stateOf(ctx, c._id)));
    sure.push(...youTube.filter((_, i) => states[i]?.video?.videoId === named.videoId));
  }
  const near = cams.filter(
    (c) =>
      c.waterBodyId === here &&
      (c.pageKey === key ||
        (named?.names === 'channel' &&
          c.source.kind === 'youtube' &&
          c.source.channelId === named.channelId)),
  );
  return [...sure, ...near];
}

function offOf(camera: Camera, shows: CameraShows): HaveIt['off'] {
  if (shows.as !== 'off') return null;
  if (!mayVisit(camera)) return 'said_off';
  return shows.lastSeenAt === null ? null : 'comes_back';
}

/** The camera this is, as a skater on `here` may hear of it, or `null` for one that's new to us. */
export async function recognize(
  ctx: QueryCtx,
  clue: Clue,
  here: Id<'waterBodies'>,
  now: number,
): Promise<Recognized | null> {
  const found = await matches(ctx, clue, here);
  if (found.length === 0) return null;
  found.sort((a, b) => Number(b.waterBodyId === here) - Number(a.waterBodyId === here));
  for (const camera of found) {
    const { waterBodyId } = camera;
    const standing = cameraStanding(rightsOf(camera));
    if (waterBodyId === undefined || standing === 'hidden') continue;
    if (!(await showsCams(ctx, waterBodyId))) continue;
    return {
      did: 'have_it',
      cameraId: camera._id,
      waterBodyId,
      otherLake: waterBodyId === here ? null : ((await ctx.db.get(waterBodyId))?.name ?? null),
      // A stream is a clue only while YouTube says it's live, which is newer than our last look.
      off:
        'address' in clue ? offOf(camera, cameraShows(await factsOf(ctx, camera, now), now)) : null,
    };
  }
  return { did: 'known' };
}

/** A camera of ours that a suggestion may be, as staff see it. */
export interface OnFile {
  cameraId: Id<'lakeCams'>;
  name: string;
  waterBodyId: Id<'waterBodies'> | null;
  saidNo: boolean;
  hidden: boolean;
}
/** The most of each kind of match staff are shown. */
const ON_FILE_READ = 5;

/** Everything staff should weigh before adding this: by its address, its page or its channel. */
export async function onFile(
  ctx: QueryCtx,
  address: string,
  stream: SuggestedStream | null,
): Promise<OnFile[]> {
  const key = addressKey(address);
  if (key === null) return [];
  const named = parseYouTubeAddress(address);
  const channelId = stream?.channelId ?? (named?.names === 'channel' ? named.channelId : undefined);
  const byKey = await ctx.db
    .query('lakeCams')
    .withIndex('by_source_key', (q) => q.eq('sourceKey', key))
    .take(ON_FILE_READ);
  // An old picture's address with the time after it is that picture's.
  const bare = keyWithoutTime(key);
  const byOld =
    bare === key
      ? []
      : (
          await ctx.db
            .query('lakeCams')
            .withIndex('by_source_key', (q) => q.eq('sourceKey', bare))
            .take(ON_FILE_READ)
        ).filter((c) => isOldPicture(c, key));
  const byPage = await ctx.db
    .query('lakeCams')
    .withIndex('by_page_key', (q) => q.eq('pageKey', key))
    .take(ON_FILE_READ);
  const channel = channelId === undefined ? null : channelKey(channelId);
  const byChannel =
    channel === null
      ? []
      : await ctx.db
          .query('lakeCams')
          // Every channel id is one length, so no other channel's key starts with this one's.
          .withIndex('by_source_key', (q) =>
            q.gte('sourceKey', channel).lt('sourceKey', `${channel}$`),
          )
          .take(ON_FILE_READ);
  const byChannelPage =
    channel === null || channel === key
      ? []
      : await ctx.db
          .query('lakeCams')
          .withIndex('by_page_key', (q) => q.eq('pageKey', channel))
          .take(ON_FILE_READ);
  const all = new Map(
    [...byKey, ...byOld, ...byChannel, ...byPage, ...byChannelPage].map((c) => [c._id, c]),
  );
  return [...all.values()].map((c) => ({
    cameraId: c._id,
    name: c.name,
    waterBodyId: c.waterBodyId ?? null,
    saidNo: c.ownerNo !== undefined,
    hidden: c.hidden !== undefined,
  }));
}

/** What YouTube told us, while we may still hold it. */
export const streamHeld = (
  stream: SuggestedStream | undefined,
  now: number,
): SuggestedStream | null =>
  stream === undefined || youTubeDataIsDue(stream.fetchedAt, now) ? null : stream;
