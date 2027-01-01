/**
 * Where a photo on a Report sits on the lake, and what the device may send of it (D42, D478) — the
 * one rule both apps place by, and the one gate both apps' uploads pass through.
 *
 * Placement reads three things the device may or may not hold right now: the lake's outline, the
 * Report's timed track, and the lake's zone (for a zone-less capture clock). With the put-in shown,
 * a piece arriving late only means a photo is placed late. With it hidden (D58), a photo the track
 * placed on the trimmed stretch is a pin at the launch — someone's dock — so the rule **fails
 * closed**: a track placement the device can't judge again right now, against the trimmed track, is
 * not placed and not sent (`hiddenPutInPlacement`, `sendablePlacement`).
 */

import type { MultiPolygon, Polygon } from 'geojson';
import type { DraftPhoto } from './draftQueue';
import type { LatLng } from './geometry';
import type { PassedTrackPoint } from './passedHazards';
import { photoUploadCoord } from './photo';
import { type AssignCandidate, byTheLake, onWater, placeOnLake } from './photoAssignment';
import { placementInstant } from './photoTime';
import { clipTrackEnds } from './track';

/** What this device holds of a Report's lake and track — each piece may be missing. */
export interface PlacementKnown {
  polygon?: Polygon | MultiPolygon | null;
  /** The track's timed points, whole: trimmed here when the Report hides its put-in. */
  track?: readonly PassedTrackPoint[];
  timeZone?: string | null;
}

/** What a device keeps of its lakes and tracks, by water body id and by track id. */
export interface PlacementStores {
  outlines: Readonly<Record<string, Polygon | MultiPolygon | undefined>>;
  /** By the Report's `activityId` (an imported track) or its `trackDraftId` (a recording). */
  tracks: Readonly<Record<string, readonly PassedTrackPoint[] | undefined>>;
  zones: Readonly<Record<string, string | undefined>>;
}

/** The ids a Report's placement is looked up by — a sheet's Report and a queued draft's alike. */
export interface PlacementIds {
  waterBodyId?: string | undefined;
  activityId?: string | undefined;
  trackDraftId?: string | undefined;
}

/** One Report's pieces from the device's stores: one lookup for every door and every send. */
export function placementKnownFor(ids: PlacementIds, stores: PlacementStores): PlacementKnown {
  const lake = ids.waterBodyId;
  const polygon = lake !== undefined ? stores.outlines[lake] : undefined;
  const track =
    (ids.activityId !== undefined ? stores.tracks[ids.activityId] : undefined) ??
    (ids.trackDraftId !== undefined ? stores.tracks[ids.trackDraftId] : undefined);
  const timeZone = lake !== undefined ? stores.zones[lake] : undefined;
  return {
    ...(polygon !== undefined ? { polygon } : {}),
    ...(track !== undefined ? { track } : {}),
    ...(timeZone !== undefined ? { timeZone } : {}),
  };
}

/** The track placement reads: the whole track, or trimmed at both ends when the put-in is hidden. */
export function placementTrack(
  track: readonly PassedTrackPoint[] | undefined,
  hidesPutIn: boolean,
): readonly PassedTrackPoint[] | undefined {
  if (track === undefined) return undefined;
  return hidesPutIn ? clipTrackEnds(track) : track;
}

/**
 * Where the photo's own file says it was taken. `undefined` when it had no location, or nobody can say: a
 * spot the track gave, or a `hand` one, which in a draft saved before D746 may have been either.
 */
export function ownLocation(p: DraftPhoto): LatLng | undefined {
  return p.placement === 'hand' || p.placement === 'track' || p.spotPicked ? undefined : p.coord;
}

/**
 * **What the author may do with a photo's spot on this lake** (D746, the founder): the one rule both apps
 * offer and place by. A photo that says where it was taken goes there or nowhere, so nobody can make it
 * claim a place it wasn't.
 *
 * - `own`: taken on this lake or by its shore (`byTheLake`). On the map there, or off it.
 * - `none`: taken farther out. In the report, and never on this lake's map.
 * - `pick`: it doesn't say. The author picks a spot on the map, and may pick again.
 * - `wait`: it says, and the lake's outline isn't here to tell which.
 */
export function spotRule(
  p: DraftPhoto,
  polygon: Polygon | MultiPolygon | null | undefined,
): 'own' | 'none' | 'pick' | 'wait' {
  const own = ownLocation(p);
  if (own === undefined) return 'pick';
  if (!polygon) return 'wait';
  return byTheLake(own, polygon) ? 'own' : 'none';
}

/** Said where the press would be, of a photo that can't go on its lake's map (`spotRule`'s `none`). */
export const TAKEN_TOO_FAR = 'Taken too far from the lake';

/**
 * Where a photo landing on a Report sits on that lake (D42 amendment, D478). The author's own call
 * stands: taken off the map (`off`) stays off, and a hand placement (`hand`) holds only on the water
 * of the lake it lands on — a pin from another lake never rides along. Every other photo
 * gets the phone's rule (`placeOnLake`): its own location on the water, or with none the track at its
 * capture instant on the water, else unplaced. A coordinate the track gave is not the photo's, so
 * it is dropped before the rule runs again. The instant is `placementInstant`'s: an exact time, or
 * a zone-less one read in the lake's own zone — never this device's.
 */
export function placeOnReportLake(
  photo: DraftPhoto,
  candidate: AssignCandidate | undefined,
): DraftPhoto {
  const { attachTo: _attachTo, unplacedByApp: _unplacedByApp, ...rest } = photo;
  const polygon = candidate?.polygon;
  if (photo.placement === 'off') return { ...rest, placeOnMap: false };
  if (photo.placement === 'hand') {
    return onWater(photo.coord, polygon)
      ? { ...rest, placeOnMap: true }
      : { ...rest, placeOnMap: false, unplacedByApp: true };
  }
  const { coord: _coord, placement: _placement, ...bare } = rest;
  const own = ownLocation(photo);
  const instant = placementInstant(photo, candidate?.timeZone);
  const placed = placeOnLake(
    {
      ...(instant !== undefined ? { takenAtMs: instant } : {}),
      ...(own !== undefined ? { coord: own } : {}),
    },
    polygon,
    candidate?.track ?? [],
  );
  return {
    ...bare,
    ...(placed.coord !== undefined ? { coord: placed.coord } : {}),
    placeOnMap: placed.placeOnMap,
    ...(placed.by === 'track' ? { placement: 'track' as const } : {}),
    ...(placed.placeOnMap ? {} : { unplacedByApp: true as const }),
  };
}

/**
 * Whether the author's call keeps this photo off the map (D478): it is unplaced and nothing shows
 * the app unplaced it (`unplacedByApp`). Nothing automatic places or moves such a photo — an
 * author's take-off, or an unplaced photo from a draft saved before the marker existed, whose
 * take-off left no other mark.
 */
export function heldOff(p: DraftPhoto): boolean {
  return !p.placeOnMap && p.unplacedByApp !== true;
}

/**
 * The app takes a photo off the map on its own (a lake change, D42): unplaced, marked so a return to
 * the lake it was on can place it again. A photo already unplaced is left as it is — an author's
 * take-off stays theirs.
 */
export function unplacedByTheApp(p: DraftPhoto): DraftPhoto {
  return p.placeOnMap ? { ...p, placeOnMap: false, unplacedByApp: true } : p;
}

/**
 * The author puts a photo on the map, on the lake `polygon` is: **the one door both apps place through**
 * (D746). One that says where it was taken goes there, if `spotRule` lets it, whatever spot is asked for.
 * Any other goes to `picked`, the spot they pressed, and is theirs from now on; with none, back to the spot
 * it last had, if that's on the water. As it was, when it can't go on.
 */
export function putOnTheMap(
  p: DraftPhoto,
  polygon: Polygon | MultiPolygon | null | undefined,
  picked?: LatLng,
): DraftPhoto {
  const { unplacedByApp: _unplacedByApp, ...rest } = p;
  const rule = spotRule(p, polygon);
  if (rule === 'own') {
    const { placement: _placement, ...own } = rest;
    return { ...own, placeOnMap: true };
  }
  if (rule !== 'pick' || (picked === undefined && !onWater(p.coord, polygon))) return p;
  // A map closed on the spot it opened with, or a press that opened none, picks nothing.
  const chosen =
    picked !== undefined && (picked.lat !== p.coord?.lat || picked.lng !== p.coord?.lng);
  return {
    ...rest,
    ...(chosen ? { coord: picked, spotPicked: true as const } : {}),
    placeOnMap: true,
    placement: 'hand',
  };
}

/**
 * Whether the device can place this photo along the track again right now: the outline, the
 * track's points, and — for a zone-less clock — the lake's zone are all here.
 */
export function canJudgeByTrack(p: DraftPhoto, candidate: AssignCandidate | undefined): boolean {
  if (candidate?.polygon === undefined || candidate.track === undefined) return false;
  return placementInstant(p, candidate.timeZone) !== undefined;
}

/**
 * A track placement taken back: no coordinate (it was the track's, never the photo's), unplaced, and
 * marked as the app's doing — unless the author's call already held it off (`heldOff`), which stays.
 */
export function withoutTrackPlacement(p: DraftPhoto): DraftPhoto {
  const { coord: _coord, placement: _placement, unplacedByApp: _unplacedByApp, ...rest } = p;
  return heldOff(p)
    ? { ...rest, placeOnMap: false }
    : { ...rest, placeOnMap: false, unplacedByApp: true };
}

/**
 * The author takes a photo off the map (`off`): kept on its Report, its coordinate no longer sent.
 * A coordinate the track gave goes with it: it was the track's, never the photo's, and placing it again is
 * a tap the author makes on the lake. An own location and a spot the author picked stay, each still known
 * for which it is, so putting the photo back is where it was (`putOnTheMap`).
 */
export function takenOffTheMap(p: DraftPhoto): DraftPhoto {
  const { coord, unplacedByApp: _unplacedByApp, ...rest } = p;
  return {
    ...rest,
    ...(coord !== undefined && p.placement !== 'track' ? { coord } : {}),
    placeOnMap: false,
    placement: 'off',
  };
}

/**
 * The hidden put-in's rule on one photo (D58, D478), fail closed: on a Report that hides its put-in,
 * a photo the track placed is judged again against the trimmed track when the device can, and is
 * unplaced when it can't (no outline, no track, or no zone for its clock) — never left standing on
 * a judgment the device can no longer check. The ordinary pass places it again once the missing
 * piece arrives, if it falls outside the trimmed stretch (the unplacing marks it as the app's,
 * `unplacedByApp`). `undefined` when it stays as it is; a hand placement, an own location and an
 * `off` are never touched.
 */
export function hiddenPutInPlacement(
  p: DraftPhoto,
  hidesPutIn: boolean,
  candidate: AssignCandidate | undefined,
): DraftPhoto | undefined {
  if (!hidesPutIn || p.placement !== 'track') return undefined;
  // Held off by the author (`heldOff`): never judged into a place, its track point still dropped.
  if (heldOff(p) || !canJudgeByTrack(p, candidate)) {
    return p.placeOnMap || p.coord !== undefined ? withoutTrackPlacement(p) : undefined;
  }
  const next = placeOnReportLake(p, candidate);
  if (next.placement === 'track') {
    return next.coord?.lat === p.coord?.lat && next.coord?.lng === p.coord?.lng && p.placeOnMap
      ? undefined
      : next;
  }
  return withoutTrackPlacement(p);
}

/** A Report's candidate built from what the device holds, the track trimmed when the put-in is hidden. */
export function candidateFromKnown(
  reportId: string,
  known: PlacementKnown | undefined,
  hidesPutIn: boolean,
): AssignCandidate {
  const track = placementTrack(known?.track, hidesPutIn);
  return {
    reportId,
    ...(known?.polygon ? { polygon: known.polygon } : {}),
    ...(track !== undefined ? { track } : {}),
    ...(known?.timeZone ? { timeZone: known.timeZone } : {}),
  };
}

/** Whether `sendablePlacement` reads what the device holds for this photo: only then is it asked. */
export function sendNeedsPlacementKnown(p: DraftPhoto, hidesPutIn: boolean): boolean {
  return hidesPutIn && p.placement === 'track' && p.placeOnMap;
}

/**
 * What a photo may upload with (D42, D478): the placement and coordinate the D42 gate
 * (`photoUploadCoord`) is then given. Every upload on both apps passes through here at the moment
 * it is built, and never with more than the sheet shows at that moment. A track placement on a
 * Report that hides its put-in goes with a coordinate only when the sheet shows it placed and it is
 * judged again now against the trimmed track and still placed; one the sheet shows unplaced, or the
 * device can't judge, goes without one — the send never waits on it. Everything else goes as the
 * author left it.
 */
export function sendablePlacement(
  p: DraftPhoto,
  hidesPutIn: boolean,
  known: PlacementKnown | undefined,
): RowPlacement {
  const kept: RowPlacement = {
    placeOnMap: p.placeOnMap,
    ...(p.coord !== undefined ? { coord: p.coord } : {}),
    ...(p.placement === 'hand' && p.spotPicked ? { placedByHand: true as const } : {}),
  };
  if (!hidesPutIn || p.placement !== 'track') return kept;
  // Exactly as the sheet shows it: a track placement it shows unplaced (a lake changed under it,
  // `setReportBody`) goes without a coordinate, never re-judged into one at send.
  if (!p.placeOnMap) return { placeOnMap: false };
  const candidate = candidateFromKnown('', known, true);
  if (!canJudgeByTrack(p, candidate)) return { placeOnMap: false };
  const next = placeOnReportLake(p, candidate);
  return next.placement === 'track' && next.coord !== undefined
    ? { placeOnMap: next.placeOnMap, coord: next.coord }
    : { placeOnMap: false };
}

/**
 * What a photo row was created with (D42, D478): the placement and coordinate `photos.create`
 * stored, as the device sent them. A checkpoint beside the row's id (`DraftPhoto.rowPlacement`).
 */
export interface RowPlacement {
  placeOnMap: boolean;
  coord?: LatLng;
  /** The author picked the spot on the map, so a hidden launch never takes it from readers (D746). */
  placedByHand?: true;
}

/** The row a photo would be created with now: `sendablePlacement`'s answer, through the D42 gate. */
export function rowPlacementOf(sent: RowPlacement): RowPlacement {
  const coord = photoUploadCoord(sent.placeOnMap, sent.coord);
  return {
    placeOnMap: sent.placeOnMap,
    ...(coord !== undefined ? { coord } : {}),
    ...(coord !== undefined && sent.placedByHand ? { placedByHand: true as const } : {}),
  };
}

/**
 * Whether the photo's row, made by an attempt that didn't post, still says what an upload built now
 * would (D478): the same placement, the same coordinate to the bit, and the same word on who picked it.
 * A row whose placement isn't recorded (`rowPlacement`, written beside the id since A10-10) is taken
 * not to, so it is never reused on trust.
 */
export function rowStillSays(p: DraftPhoto, now: RowPlacement): boolean {
  const row = p.rowPlacement;
  if (p.photoId === undefined || row === undefined) return false;
  return (
    row.placeOnMap === now.placeOnMap &&
    row.coord?.lat === now.coord?.lat &&
    row.coord?.lng === now.coord?.lng &&
    row.placedByHand === now.placedByHand
  );
}

/**
 * The photo with its row and both uploads forgotten (D478), to be uploaded again: a row's
 * coordinate can't be changed, and its files belong to it, so a row that no longer says what the
 * sheet does is replaced whole, never sent.
 */
export function withoutRow(p: DraftPhoto): DraftPhoto {
  const {
    photoId: _row,
    rowPlacement: _placed,
    fullStorageId: _full,
    thumbStorageId: _thumb,
    ...rest
  } = p;
  return rest;
}

/**
 * The photo as the sheet holds it now, with what an earlier attempt already uploaded for it (its
 * files, its row and what the row says, and a launch photo's settlement) — never the earlier
 * attempt's placement, which the person may have changed since (D478).
 */
export function withUploadsOf(current: DraftPhoto, prior: DraftPhoto | undefined): DraftPhoto {
  if (prior === undefined) return current;
  return {
    ...current,
    ...(prior.fullStorageId !== undefined ? { fullStorageId: prior.fullStorageId } : {}),
    ...(prior.thumbStorageId !== undefined ? { thumbStorageId: prior.thumbStorageId } : {}),
    ...(prior.photoId !== undefined ? { photoId: prior.photoId } : {}),
    ...(prior.rowPlacement !== undefined ? { rowPlacement: prior.rowPlacement } : {}),
    ...(prior.attachedAccess !== undefined ? { attachedAccess: prior.attachedAccess } : {}),
  };
}
