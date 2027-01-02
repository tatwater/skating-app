/**
 * Photos that assign themselves (A10-7 / §8.1, founder call 2026-09-23). A photo added to a Post
 * lands on a Report by **when** it was taken — inside that Report's skate window, with a margin —
 * else by **where**, its EXIF coordinate on or near that Report's lake; a photo the day cannot
 * explain stays in the Post's pool wearing a `?`, and the author says (a lake, the put-in, the lot,
 * a hazard, or leave it out). A coordinate on the water also **places** the photo (D42's opt-in,
 * pre-answered by the location being on the lake — never a coordinate off it, which is where a
 * home would be; the author can un-place it with one tap).
 *
 * The two questions use two shapes on purpose. *Which Report* reads the lake's box plus a margin where
 * nothing better can be asked (`looksUp`): a wrong answer there only moves a photo between the author's
 * own tabs. *Placed* reads the lake's
 * outline, clear of every shore: a wrong answer there publishes a coordinate, and a box also
 * holds the islands, the coves and the houses around them.
 *
 * Pure, so the two surfaces agree on which lake a lunch photo is *not* on. Nothing here is a
 * safety claim (D3).
 */

import type { MultiPolygon, Polygon } from 'geojson';
import {
  type BBox,
  distanceToShorelineMeters,
  expandBBox,
  haversineMeters,
  type LatLng,
  pointInPolygon,
} from './geometry';
import type { PassedTrackPoint } from './passedHazards';
import { PHOTO_WINDOW_PAD_MS } from './photoWindow';

/** Before a Report's start (or its end, without one) and after its end — the library query's own pad. */
export const PHOTO_WINDOW_MARGIN_MS = PHOTO_WINDOW_PAD_MS;
/** Without a start, how far before the end a Report's photos are looked for. */
export const PHOTO_WINDOW_NO_START_MS = 2 * 60 * 60_000;
/** How far off the lake's bounding box a coordinate still counts as on it — for assignment only. */
export const PHOTO_LOCATION_MARGIN_M = 250;
/**
 * How far inside the outline, from every shore (an island's included), a coordinate must be for the
 * app to place a photo by itself. A phone's fix in a photo is often off by tens of meters and a
 * mapped shoreline by a few more; a dock, a beach or a house on the bank must not read as the lake.
 */
export const PHOTO_PLACE_SHORE_SETBACK_M = 50;
/** How near a hazard's pin a photo has to be to be suggested for it. */
export const PHOTO_NEAR_HAZARD_M = 150;

// ── Placing along a track: the knobs, in one place (tunable; founder 2026-12-15) ────────────────
/**
 * The longest stretch between two fixes a photo's time may be placed across. A recorder keeps no
 * fix while the skater stands still, so a stop to take a photo is a gap of minutes between two
 * fixes a few meters apart, and placing inside it is honest; a longer silence is no longer a stop
 * the track can speak for.
 */
export const PHOTO_TRACK_MAX_GAP_MS = 15 * 60_000;
/**
 * The farthest apart two fixes may be for a photo to be placed between them. Linear interpolation
 * is a guess at where the skater was between two fixes, and a guess is only as good as the fixes
 * are close: a recording keeps one every few meters while moving, so a jump past this is a lost
 * signal, and the skater could have been anywhere along a curve the track never saw.
 */
export const PHOTO_TRACK_MAX_SPAN_M = 100;

export interface AssignCandidate {
  reportId: string;
  startMs?: number;
  endMs?: number;
  /**
   * This surface looks up the lake a photo was taken at. Until it has, one that isn't on this Report's
   * lake for certain (`mayBeAnothers`) waits: neither the time nor being near says it was this skate.
   */
  looksUp?: true;
  /** The Report's lake, to know it by where a photo's was looked up. */
  waterBodyId?: string;
  /** The lake's bounding box, when its geometry is known — which Report a photo is about. */
  bbox?: BBox;
  /** The lake's outline, when known — whether a photo on this Report is placed by itself. */
  polygon?: Polygon | MultiPolygon;
  /**
   * The Report's track with a real instant on every fix, when this device holds one — already
   * clipped at both ends when the Report hides its put-in (`clipTrackEnds`, D58), so it may be empty.
   */
  track?: readonly PassedTrackPoint[];
  /** The lake's IANA zone, when known: what a photo's zone-less wall clock is read in (D478). */
  timeZone?: string;
}

export interface AssignablePhoto {
  takenAtMs?: number;
  coord?: LatLng;
  /** No lake we list is at `coord` (`DraftPhoto.coordUnlisted`). */
  coordUnlisted?: true;
  /** The lake we list at `coord` (`DraftPhoto.coordLakeId`). */
  coordLakeId?: string;
}

export type AssignmentBasis = 'time' | 'location';

/** The window a Report's photos fall in: [start − margin, end + margin], or two hours back without a start. */
export function assignmentWindow(startMs: number | undefined, endMs: number): [number, number] {
  const from = (startMs ?? endMs - PHOTO_WINDOW_NO_START_MS) - PHOTO_WINDOW_MARGIN_MS;
  return [from, endMs + PHOTO_WINDOW_MARGIN_MS];
}

function inBBox(coord: LatLng, bbox: BBox, marginM: number): boolean {
  const box = expandBBox(bbox, marginM);
  return (
    coord.lat >= box.minLat &&
    coord.lat <= box.maxLat &&
    coord.lng >= box.minLng &&
    coord.lng <= box.maxLng
  );
}

/** Is this coordinate on (or within the margin of) the lake's box? Assignment's test, never placement's. */
export function onLake(coord: LatLng | undefined, bbox: BBox | undefined): boolean {
  if (!coord || !bbox) return false;
  return inBBox(coord, bbox, PHOTO_LOCATION_MARGIN_M);
}

/**
 * Is this coordinate on the water — inside the lake's outline and at least
 * `PHOTO_PLACE_SHORE_SETBACK_M` from every shore? The test for placing a photo by itself (D42
 * amendment). No outline, no placement.
 */
export function onWater(
  coord: LatLng | undefined,
  polygon: Polygon | MultiPolygon | null | undefined,
): boolean {
  if (!coord || !polygon) return false;
  return (
    pointInPolygon(coord, polygon) &&
    distanceToShorelineMeters(coord, polygon) >= PHOTO_PLACE_SHORE_SETBACK_M
  );
}

/**
 * Was this taken on the lake, or within `PHOTO_PLACE_SHORE_SETBACK_M` of a shore of it, on either side and
 * an island's included? Past that, a photo can't go on this lake's map at all (D746).
 */
export function byTheLake(coord: LatLng, polygon: Polygon | MultiPolygon): boolean {
  return (
    pointInPolygon(coord, polygon) ||
    distanceToShorelineMeters(coord, polygon) <= PHOTO_PLACE_SHORE_SETBACK_M
  );
}

/**
 * Where the track was at instant `t`: interpolated between the two fixes either side of it, or
 * `null` when the track can't say — fewer than two fixes, `t` before the first or after the last
 * (never clamped to an end: the launch, or the spot the skater stepped off, D42 and D58), or the two
 * fixes further apart than `PHOTO_TRACK_MAX_GAP_MS` in time or `PHOTO_TRACK_MAX_SPAN_M` on the
 * ground. An instant on a fix is that fix, whatever its neighbors. The fixes must be in time order, as a recording and a parsed GPX file both are.
 */
export function trackPositionAt(t: number, track: readonly PassedTrackPoint[]): LatLng | null {
  if (!Number.isFinite(t) || track.length < 2) return null;
  for (let i = 0; i + 1 < track.length; i++) {
    const a = track[i] as PassedTrackPoint;
    const b = track[i + 1] as PassedTrackPoint;
    if (!(t >= a.timestamp && t <= b.timestamp)) continue;
    // On a fix, the fix: nothing is guessed.
    if (t === a.timestamp) return { lat: a.lat, lng: a.lng };
    if (t === b.timestamp) return { lat: b.lat, lng: b.lng };
    if (b.timestamp - a.timestamp > PHOTO_TRACK_MAX_GAP_MS) return null;
    if (!(haversineMeters(a, b) <= PHOTO_TRACK_MAX_SPAN_M)) return null;
    const f = (t - a.timestamp) / (b.timestamp - a.timestamp);
    return { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f };
  }
  return null;
}

/**
 * Where a photo sits on its Report's lake when the app places it (A10-7; every phone door since
 * A10-8; the web since A10-10, D478) — one rule for both surfaces:
 *
 * 1. its own location, when that is on the water;
 * 2. else, with a capture instant and the track, where the track was when the shutter fired
 *    (`trackPositionAt`), when that point is on the water too — a time outside the track, or in a
 *    gap the track can't speak for, places nothing. The track beats a location off the water (D478);
 * 3. else unplaced. One with a location keeps it, and by the shore the author's press puts it on the map
 *    there (`putOnTheMap`, D746).
 *
 * The caller passes `takenAtMs` only when it is an instant it trusts (`placementInstant`: an EXIF
 * time with its offset, a zone-less one read in the lake's own zone, a library's capture time for a
 * file with none): a wall clock read in the wrong zone would put the photo on the ice an hour away. `by: 'track'` says the coordinate is the track's, not the
 * photo's.
 */
export function placeOnLake(
  photo: { takenAtMs?: number; coord?: LatLng },
  polygon: Polygon | MultiPolygon | null | undefined,
  track: readonly PassedTrackPoint[],
): { coord?: LatLng; placeOnMap: boolean; by?: 'track' } {
  const own = photo.coord === undefined ? {} : { coord: photo.coord };
  if (onWater(photo.coord, polygon)) return { ...own, placeOnMap: true };
  if (photo.takenAtMs !== undefined) {
    const along = trackPositionAt(photo.takenAtMs, track);
    if (along && onWater(along, polygon)) return { coord: along, placeOnMap: true, by: 'track' };
  }
  return { ...own, placeOnMap: false };
}

/** Whether the photo's place could be a lake no Report is about: until it's looked up, it could. */
export function mayBeAnothers(photo: AssignablePhoto): boolean {
  return photo.coord !== undefined && photo.coordUnlisted !== true;
}

/**
 * Is it this Report's lake and no other? The one its place was found to be, or inside the outline. The box
 * and its margin (`onLake`) hold the pond next door too, so where that can be asked they don't answer.
 */
function surelyOn(photo: AssignablePhoto, c: AssignCandidate): boolean {
  if (photo.coordLakeId !== undefined) return photo.coordLakeId === c.waterBodyId;
  return (
    photo.coord !== undefined && c.polygon !== undefined && pointInPolygon(photo.coord, c.polygon)
  );
}

/**
 * Which Report a photo belongs to, if the day can say. Time first: the Report whose window holds
 * the photo, the nearest end winning a tie (two visits to one lake). Then location: the Report
 * whose lake the coordinate is on. `null` is the pool. Where the surface looks a photo's lake up
 * (`looksUp`), nothing is said against its place: one taken off a Report's lake waits, unless we know of
 * no lake there. However the lake was picked, and whoever gave the time.
 */
export function assignPhoto(
  photo: AssignablePhoto,
  candidates: readonly AssignCandidate[],
): { reportId: string; by: AssignmentBasis } | null {
  if (photo.takenAtMs !== undefined) {
    let best: { reportId: string; gap: number } | null = null;
    for (const c of candidates) {
      if (c.endMs === undefined) continue;
      if (c.looksUp && mayBeAnothers(photo) && !surelyOn(photo, c)) continue;
      const [from, to] = assignmentWindow(c.startMs, c.endMs);
      if (photo.takenAtMs < from || photo.takenAtMs > to) continue;
      const gap = Math.abs(c.endMs - photo.takenAtMs);
      if (best === null || gap < best.gap) best = { reportId: c.reportId, gap };
    }
    if (best) return { reportId: best.reportId, by: 'time' };
  }
  if (photo.coord !== undefined) {
    for (const c of candidates) {
      const on =
        c.looksUp && mayBeAnothers(photo) ? surelyOn(photo, c) : onLake(photo.coord, c.bbox);
      if (on) return { reportId: c.reportId, by: 'location' };
    }
  }
  return null;
}

/** The photos within reach of a pin, nearest first — the hazard form's suggestions. */
export function photosNearPoint<P extends { coord?: LatLng }>(
  photos: readonly P[],
  point: LatLng,
  withinM = PHOTO_NEAR_HAZARD_M,
): P[] {
  return photos
    .flatMap((p) => (p.coord ? [{ p, d: haversineMeters(p.coord, point) }] : []))
    .filter((x) => x.d <= withinM)
    .sort((a, b) => a.d - b.d)
    .map((x) => x.p);
}
