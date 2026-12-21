/**
 * **A delivered activity**: one activity a watch maker's server sends Gli, already mapped by that
 * maker's adapter, and the pure rules about it (B09 §4). The server half is `convex/deliveries.ts`.
 *
 * Whatever the maker calls the activity (a run, a ride, a skate), it is kept only when it was in the
 * skating season and on or near a lake Gli lists; anything else is discarded as it arrives, before
 * any write. What is kept depends on how much of it was on the ice:
 *
 * - **On the ice** (at least {@link DELIVERY_KEEP}`.onIceSamples` sampled points inside a listed
 *   lake's outline): the track and a time on each point, held until it is posted or deleted.
 * - **Only near a lake** (a run along the lake road): no points at all, only the lake, when it
 *   started and ended, and the device. The person is still invited to report on the lake.
 */

import { FRESHNESS_WINDOW_MS } from './endTimeChips';
import { zonedParts } from './zonedTime';

/** One timed point of a delivered activity: degrees, meters, epoch ms. */
export interface DeliveredPoint {
  lat: number;
  lng: number;
  /** Meters, when the maker gives one. */
  ele?: number;
  /** Epoch ms. */
  t: number;
}

/** What a maker's adapter hands the provider-neutral half, once per activity (B09 §3.1). */
export interface DeliveredActivity {
  /** The maker: a `WatchMakerId`, checked on arrival. */
  provider: string;
  /** The maker's id for the person: finds their connection. */
  externalUserId: string;
  /** The maker's id for the activity: a second delivery of it is a duplicate. */
  providerActivityId: string;
  /** Epoch ms. */
  startTime: number;
  /** Epoch ms. */
  endTime: number;
  /** Moving time in seconds, when the maker gives one. */
  elapsedSeconds?: number;
  /** In time order. */
  points: readonly DeliveredPoint[];
  /** The device as it is named to its owner (*fēnix 8*), when the maker says. */
  deviceModel?: string;
}

/** What became of a delivery: the word logged, and the only thing about it that ever is. */
export type DeliveryOutcome =
  | 'kept'
  | 'keptNearOnly'
  | 'duplicate'
  | 'invalid'
  | 'unknownPerson'
  | 'cannotPost'
  | 'outOfSeason'
  | 'tooOld'
  | 'offWater';

/**
 * **The knobs of the two tests and the hold**, in one place (B09 §4.1). Tunable; each is a product
 * call, not a constant of nature.
 */
export const DELIVERY_KEEP = {
  /** Points sampled along a track for both tests (the resolver's own count). */
  sampleCount: 24,
  /** Samples inside a listed lake's outline itself for the track to be kept. */
  onIceSamples: 4,
  /** How long a skate that isn't posted is kept, from its arrival. */
  keepMs: 14 * 24 * 60 * 60 * 1000,
  /** How long after it ended a skate can still be posted from: D199's window. */
  postableMs: FRESHNESS_WINDOW_MS,
} as const;

/** The season watch's zone, which every `imageryIngestSeasons` date is a day in (D212). */
export const SEASON_WATCH_TIME_ZONE = 'America/New_York';

/** Where a sampled point fell: inside an outline, within the shore buffer, off, or not known. */
export type SampleHit = 'inside' | 'near' | 'off' | 'unknown';

/**
 * **The two tests** over one lookup of the samples (B09 §4.1, the founder's answer 7):
 *
 * - `track`: enough samples inside a listed lake's outline, so the track is kept and may be drawn.
 * - `nearOnly`: near a lake (inside, or within the shore buffer), not enough on the ice; the person
 *   is invited, and no point is kept.
 * - `off`: nowhere near a listed lake; discarded.
 *
 * A short track with fewer samples than the bar needs every sample inside. A sample the lookups
 * couldn't vouch for counts as neither inside nor near.
 */
export function onWaterVerdict(
  hits: readonly SampleHit[],
  onIceSamples: number = DELIVERY_KEEP.onIceSamples,
): 'track' | 'nearOnly' | 'off' {
  const inside = hits.filter((h) => h === 'inside').length;
  const near = inside + hits.filter((h) => h === 'near').length;
  if (near === 0) return 'off';
  const bar = Math.max(1, Math.min(onIceSamples, hits.length));
  return inside >= bar ? 'track' : 'nearOnly';
}

/** A season's two markers, as `imageryIngestSeasons` holds them (`YYYY-MM-DD`, New York days). */
export interface SeasonMarkers {
  imageryNudgeOn?: string;
  closesOn?: string;
}

/** The New York day an instant falls on, as the season watch writes its dates. */
export function seasonWatchDay(ms: number): string {
  const p = zonedParts(ms, SEASON_WATCH_TIME_ZONE);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * **The season window** (ruling 6, the founder's answer 8): open from the first night a sentinel
 * reached the imagery line (`imageryNudgeOn`, set by the watch on its own) through the day it
 * closed (`closesOn`), both days counted. No row, or no opening yet, is shut.
 */
export function seasonWindowHolds(row: SeasonMarkers | null, startTime: number): boolean {
  if (row?.imageryNudgeOn === undefined) return false;
  const day = seasonWatchDay(startTime);
  if (day < row.imageryNudgeOn) return false;
  return row.closesOn === undefined || day <= row.closesOn;
}

/** The most a timestamp may sit past now before a delivery is called malformed (a clock off). */
const FUTURE_SLACK_MS = 60 * 60 * 1000;

/**
 * Why a delivery can't be read as a track, or `null` (B09 §4.1, step 1): two points at least, each a
 * real position with a finite time, in time order, inside the activity's start and end (a minute of
 * slack each side), and an activity that ends after it starts and not in the future.
 */
export function deliveryShapeRefusal(a: DeliveredActivity, now: number): string | null {
  if (!Number.isFinite(a.startTime) || !Number.isFinite(a.endTime)) return 'invalid time';
  if (!(a.endTime > a.startTime)) return 'ends before it starts';
  if (a.endTime > now + FUTURE_SLACK_MS) return 'in the future';
  if (
    a.elapsedSeconds !== undefined &&
    !(Number.isFinite(a.elapsedSeconds) && a.elapsedSeconds >= 0)
  ) {
    return 'invalid moving time';
  }
  if (a.points.length < 2) return 'too few points';
  let last = Number.NEGATIVE_INFINITY;
  for (const p of a.points) {
    const ok =
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lng) &&
      p.lat >= -90 &&
      p.lat <= 90 &&
      p.lng >= -180 &&
      p.lng <= 180 &&
      Number.isFinite(p.t) &&
      (p.ele === undefined || Number.isFinite(p.ele));
    if (!ok) return 'invalid point';
    if (p.t < last) return 'points out of order';
    if (p.t < a.startTime - 60_000 || p.t > a.endTime + 60_000) return 'point outside the activity';
    last = p.t;
  }
  return null;
}

/**
 * Thin a timed track to at most `max` points, keeping the first and the last and spacing the rest
 * evenly by index, so the line and its times stay one-to-one (B09 §4.1). A track within `max` comes
 * back as it was.
 */
export function thinTimedTrack<P>(points: readonly P[], max: number): P[] {
  if (max < 2) throw new Error('thinTimedTrack: max must be at least 2');
  if (points.length <= max) return [...points];
  const out: P[] = [];
  const step = (points.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) out.push(points[Math.round(i * step)] as P);
  return out;
}

/** Where a held skate stands, from when it arrived and when it ended. */
export type HeldSkateState = 'postable' | 'tooOld' | 'expired';

/**
 * **Offered while it can be posted, kept until 14 days** (the founder's answer 2): `postable` while
 * the skate ended within D199's window, `tooOld` after that while it is still kept, `expired` once
 * it has been held its 14 days from arrival (the sweep deletes it).
 */
export function heldSkateState(
  row: { detectedAt: number; startTime: number; endTime?: number },
  now: number,
): HeldSkateState {
  if (now - row.detectedAt >= DELIVERY_KEEP.keepMs) return 'expired';
  const ended = row.endTime ?? row.startTime;
  return now - ended <= DELIVERY_KEEP.postableMs ? 'postable' : 'tooOld';
}

/**
 * The order *New report*'s list offers a person's held skates in (the founder's answer 4): newest
 * first, except that a skate whose invitation was dismissed sorts below every one that wasn't.
 */
export function compareHeldSkates(
  a: { startTime: number; dismissed: boolean },
  b: { startTime: number; dismissed: boolean },
): number {
  if (a.dismissed !== b.dismissed) return a.dismissed ? 1 : -1;
  return b.startTime - a.startTime;
}
