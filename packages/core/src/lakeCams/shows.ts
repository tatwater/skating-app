/**
 * **What a skater may see of a camera: the one rule.** Every reader goes through it, server and
 * client: {@link cameraShows} where the rows are read, {@link cameraShowsNow} on a page that stays
 * open while the picture ages, and {@link cameraMark} for the map. All three ask {@link cameraStanding}
 * first, so a camera taken down in one place is down in all of them.
 */

import { isWebAddress, isYouTubeVideoId } from './address';
import { agoMs, type PictureAge, pictureAge } from './age';
import { NEW_CAMERA_MS, VIDEO_TRUST_MS } from './settings';
import type { CameraHiddenReason, CameraKind, CameraPermission, OwnerNoSource } from './vocabulary';

/** What the rule needs of a camera's row: who may see it, and how. */
export interface CameraRights {
  kind: CameraKind;
  /** Absent: on no lake yet, so staff only. */
  waterBodyId?: string;
  /** The owner's page. */
  pageUrl?: string;
  /** Why that page must not be linked: browsers warn people off it. Staff still see it. */
  noLink?: string;
  permission?: { basis: CameraPermission };
  /** The owner said no: a link, and never a picture or a player, until they say yes. */
  ownerNo?: { how?: OwnerNoSource };
  hidden?: { reason: CameraHiddenReason };
  /** Its site rules the picture out for machines (`robots.txt`), so we can only ever link to it. */
  mayNotFetch?: boolean;
  /** A link whose camera staff found dark. We can't check a link's camera ourselves. */
  saidOff?: object;
}

/** What the checker last found. */
export interface CameraFound {
  videoId?: string;
  /** When we last saw the stream live. */
  confirmedAt?: number;
  /** Our kept picture's address. */
  pictureUrl?: string;
  /** When the picture last changed ({@link pictureChangedAt}). */
  changedAt?: number;
  /** When it was last seen working, where nothing above says: staff's word, or a stream that ended. */
  lastSeenAt?: number;
  /** When we first kept a picture from it, while none of them has an age yet. */
  firstPictureAt?: number;
}

export type CameraShows =
  | { as: 'picture'; url: string; changedAt: number; age: Exclude<PictureAge, 'gone'> }
  | { as: 'video'; videoId: string; confirmedAt: number }
  | { as: 'link'; url: string }
  /**
   * `lastSeenAt: null`: we haven't seen it working yet. **With `newUntil`, it isn't off as far as we know:**
   * we have its first picture, and can't say how old that is until it changes. Until then it's just been added.
   */
  | { as: 'off'; lastSeenAt: number | null; newUntil?: number }
  | { as: 'hidden' };

/** `play`: its own picture or video may be shown. `link`: only the owner's page. `hidden`: nothing. */
export type CameraStanding = 'play' | 'link' | 'hidden';

/** The owner's page, where we may send somebody there. */
export function cameraLink(camera: Pick<CameraRights, 'pageUrl' | 'noLink'>): string | null {
  return camera.noLink === undefined && isWebAddress(camera.pageUrl) ? camera.pageUrl : null;
}

/** Who may see a camera at all. Anything unsaid (no lake, no permission on record) is the stricter. */
export function cameraStanding(camera: CameraRights): CameraStanding {
  if (camera.hidden !== undefined || camera.waterBodyId === undefined) return 'hidden';
  const allowed =
    camera.ownerNo === undefined &&
    camera.permission !== undefined &&
    camera.permission.basis !== 'link_only';
  if (allowed && camera.kind !== 'link' && camera.mayNotFetch !== true) return 'play';
  // With no page to open there is nothing to list, unless it's listed as off.
  return camera.saidOff !== undefined || cameraLink(camera) !== null ? 'link' : 'hidden';
}

/** The latest of these times that isn't ahead of `now`, or `null`. */
export function latestSeen(now: number, ...times: (number | undefined)[]): number | null {
  const told = times.filter((t): t is number => agoMs(t, now) !== null);
  return told.length === 0 ? null : Math.min(now, Math.max(...told));
}

/** What a skater may see of this camera at `now`. */
export function cameraShows(camera: CameraRights & CameraFound, now: number): CameraShows {
  const standing = cameraStanding(camera);
  if (standing === 'hidden') return { as: 'hidden' };
  if (standing === 'link') {
    return camera.saidOff !== undefined
      ? { as: 'off', lastSeenAt: latestSeen(now, camera.lastSeenAt) }
      : { as: 'link', url: cameraLink(camera) as string };
  }
  if (camera.kind === 'youtube') {
    const { videoId, confirmedAt } = camera;
    return videoId !== undefined && isYouTubeVideoId(videoId) && confirmedAt !== undefined
      ? cameraShowsNow({ as: 'video', videoId, confirmedAt }, now)
      : { as: 'off', lastSeenAt: latestSeen(now, confirmedAt, camera.lastSeenAt) };
  }
  const { pictureUrl, changedAt } = camera;
  return pictureUrl !== undefined && changedAt !== undefined
    ? cameraShowsNow({ as: 'picture', url: pictureUrl, changedAt, age: 'fresh' }, now)
    : stillOff(camera, now);
}

function stillOff(
  { changedAt, lastSeenAt: seen, firstPictureAt }: CameraFound,
  now: number,
): Extract<CameraShows, { as: 'off' }> {
  const off = { as: 'off', lastSeenAt: latestSeen(now, changedAt, seen) } as const;
  // One that has a time has worked before, or has an age: it's no new camera.
  if (off.lastSeenAt !== null || changedAt !== undefined) return off;
  if (firstPictureAt === undefined || agoMs(firstPictureAt, now) === null) return off;
  const newUntil = firstPictureAt + NEW_CAMERA_MS;
  return now < newUntil ? { ...off, newUntil } : off;
}

/**
 * What the server answered, as it stands by `now`: a page left open ages its picture, and takes it
 * down, without asking again. Give it {@link cameraClock}'s clock.
 */
export function cameraShowsNow(shows: CameraShows, now: number): CameraShows {
  if (shows.as === 'picture') {
    const age = pictureAge(shows.changedAt, now);
    return age === 'gone'
      ? { as: 'off', lastSeenAt: latestSeen(now, shows.changedAt) }
      : { ...shows, age };
  }
  if (shows.as === 'video') {
    const ago = agoMs(shows.confirmedAt, now);
    return ago === null || ago >= VIDEO_TRUST_MS
      ? { as: 'off', lastSeenAt: latestSeen(now, shows.confirmedAt) }
      : shows;
  }
  if (shows.as === 'off' && shows.newUntil !== undefined && !(now < shows.newUntil)) {
    return { as: 'off', lastSeenAt: shows.lastSeenAt };
  }
  return shows;
}

export type CameraMark = 'on' | 'off' | 'link' | 'hidden';

/**
 * How a camera is marked on the map, from its row alone: `onSince` is set by the checker while
 * {@link cameraShows} gives a picture or a video, and cleared when it stops. The mark says where a
 * camera is, never how old its picture is; opening it asks {@link cameraShows}.
 */
export function cameraMark(camera: CameraRights & { onSince?: number }): CameraMark {
  const standing = cameraStanding(camera);
  if (standing === 'hidden') return 'hidden';
  if (standing === 'link') return camera.saidOff !== undefined ? 'off' : 'link';
  return camera.onSince !== undefined ? 'on' : 'off';
}
