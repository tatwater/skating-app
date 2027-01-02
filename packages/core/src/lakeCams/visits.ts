/**
 * What the checker owes the people it asks: an owner's server hears from us once an interval, and
 * what YouTube tells us is gone within its 30 days.
 */

import { type CameraSource, cameraSourceKey, foldCameraText } from './address';
import {
  DEFAULT_CHECK_EVERY_MS,
  LOOK_TAKES_MS,
  MAX_CHECK_EVERY_MS,
  MAX_SEARCH_WAIT_MS,
  MAX_TURNED_AWAY_WAIT_MS,
  MIN_CHECK_EVERY_MS,
  ROAD_FEED_EVERY_MS,
  SAME_HOST_GAP_MS,
  SEARCH_WAIT_MS,
  TINY_PICTURE_BYTES,
  YOUTUBE_KEEP_MS,
} from './settings';
import type { LookFailure } from './vocabulary';

/** What the pace of a camera's visits is read from. */
export interface VisitPace {
  source: CameraSource;
  /** Staff's own number for it. */
  checkEveryMs?: number;
  /** How often its picture changes, as measured or as its source states. */
  expectedEveryMs?: number;
}

/**
 * How often a camera may be visited: staff's number; else no faster than its picture is known to
 * change, and never faster than the default. Held to the bounds. A road feed's own pace is the floor for
 * all of its cameras, since a visit for one fetches the whole state.
 */
export function checkEveryMs(camera: VisitPace): number {
  const road = camera.source.kind === 'still' && camera.source.from === 'vermont_roads';
  const usual = road ? ROAD_FEED_EVERY_MS : DEFAULT_CHECK_EVERY_MS;
  const given = (ms: number | undefined) =>
    ms !== undefined && Number.isFinite(ms) ? ms : undefined;
  const every = given(camera.checkEveryMs) ?? Math.max(usual, given(camera.expectedEveryMs) ?? 0);
  return Math.min(
    MAX_CHECK_EVERY_MS,
    Math.max(road ? ROAD_FEED_EVERY_MS : MIN_CHECK_EVERY_MS, every),
  );
}

/**
 * Whether the checker ever asks after this camera: never for a link, nor an address its site's
 * `robots.txt` rules out, nor a stream we have no words for. Those show by their standing alone.
 */
export function isChecked(source: CameraSource): boolean {
  if (source.kind === 'link') return false;
  if (source.kind === 'youtube') return cameraSourceKey(source) !== null;
  return source.from !== 'address' || source.robotsDisallowed !== true;
}

/** Cameras with one key are one visit: a road feed answers for its whole network at once. */
export function sharedVisitKey(source: CameraSource): string | null {
  return source.kind === 'still' && source.from === 'vermont_roads'
    ? `vermont_roads:${foldCameraText(source.netId)}`
    : null;
}

/** How long to leave a channel after this many searches in a row that didn't settle it. */
export function searchWaitMs(unsettled: number): number {
  return Math.min(MAX_SEARCH_WAIT_MS, SEARCH_WAIT_MS * 2 ** Math.max(0, unsettled - 1));
}

/**
 * How often its server has turned us away since it last sent a picture, after one more look. Another failure
 * neither adds to that nor ends it, and nor does its feed saying it's off.
 */
export function turnedAwayAfter(before: number, failure: LookFailure | undefined): number {
  if (failure === undefined) return 0;
  return failure === 'turned_away' ? before + 1 : before;
}

/** {@link checkEveryMs}, doubled for each time its server has turned us away, up to a day. */
export function visitEveryMs(camera: VisitPace, turnedAway: number): number {
  return Math.min(MAX_TURNED_AWAY_WAIT_MS, checkEveryMs(camera) * 2 ** turnedAway);
}

/**
 * When a camera may next be visited, or `null` for now. One visit an interval, whoever asks. `turnedAway` is
 * the count that slows the schedule; a staff press gives none.
 */
export function nextVisitAt(
  visitedAt: number | undefined,
  camera: VisitPace,
  now: number,
  turnedAway = 0,
): number | null {
  if (visitedAt === undefined) return null;
  const next = visitedAt + visitEveryMs(camera, turnedAway);
  return now < next ? next : null;
}

/**
 * The server a visit is kept apart from others at, or `null` for one built to be asked: a road feed,
 * USGS and YouTube.
 */
export function visitHost(source: CameraSource): string | null {
  if (source.kind !== 'still' || source.from !== 'address' || !URL.canParse(source.url))
    return null;
  return new URL(source.url).hostname;
}

/** When a server may next be asked, given the visits made and promised to it: one waits for the last. */
export function serverFreeAt(visits: readonly number[], now: number): number {
  return Math.max(now, ...visits.map((at) => at + SAME_HOST_GAP_MS));
}

/** Whether a visit is promised or under way, and hasn't said what it found. */
export function isBeingChecked(
  checks: { visitedAt?: number; lastCheckedAt?: number } | null,
  now: number,
): boolean {
  const { visitedAt, lastCheckedAt } = checks ?? {};
  if (visitedAt === undefined || (lastCheckedAt ?? Number.NEGATIVE_INFINITY) >= visitedAt)
    return false;
  return now < visitedAt + LOOK_TAKES_MS;
}

/** Whether something YouTube told us must be asked for again or erased. An unsure time is overdue. */
export function youTubeDataIsDue(fetchedAt: number, now: number): boolean {
  const held = now - fetchedAt;
  return !(held >= 0 && held < YOUTUBE_KEEP_MS);
}

/** Whether a picture's file is too small to show anything: blank, black or empty. Never decoded. */
export const looksBlank = (bytes: number): boolean => !(bytes >= TINY_PICTURE_BYTES);
