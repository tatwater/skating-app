/**
 * What answering *where* does to a `where` (D193, D202, D532), and what a lake offers to answer it with.
 * Shared by the phone and the console, so a press means the same on both.
 *
 * A lake or a bay longer than `PARTS_MAX_LENGTH_M` isn't offered its ends, sides and middle: the question
 * there is which bay, which point, and where on the water. One already given stays while it's the answer.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import { offeredSectors, type SilhouetteData } from './bodySilhouette';
import { type BBox, expandBBox, type LatLng, polygonBBox } from './geometry';
import { stepSize } from './hazardDraft';
import { outlineReachMeters, tooLongForParts } from './lakeParts';
import { landmarkNameKey } from './landmarks';
import {
  landmarkKeepMeters,
  nearestLandmark,
  pointFromTap,
  SHEET_LANDMARK_CHIPS,
  type SheetLandmark,
  searchLandmarks,
} from './landmarkWhere';
import { spotOnWater } from './pinPlacement';
import { landmarkPointsOf, whereNamesPinShape } from './sightingHazards';
import { COMPASS_SECTORS, type Sector } from './types';
import { aboutLength, type Units } from './units';
import type { Where } from './where';

/** A bay as the question wants it. */
export interface WhereBay {
  id: string;
  name: string;
  /** Absent where only its name is known. */
  polygon?: Polygon | MultiPolygon;
}

/** What a *where* question reads of its lake. Either app's own record of one is this and more. */
export interface WhereLake {
  /** `null` until it's known, or where it can't be: a phone that never saw this lake, with no signal. */
  polygon: Polygon | MultiPolygon | null;
  silhouette: Pick<SilhouetteData, 'rings'> | null;
  /** The outline is on its way, so nothing that hangs on its shape is offered yet, to be taken back. */
  outlinePending?: true;
  bays: readonly WhereBay[];
  landmarks: readonly SheetLandmark[];
}

/** Compose a patch onto a `where`, dropping the keys it clears; `undefined` when nothing is left. */
export function patchWhere(where: Where | undefined, patch: Partial<Where>): Where | undefined {
  const next: Where = { ...where, ...patch };
  for (const key of Object.keys(next) as (keyof Where)[]) {
    if (next[key] === undefined) delete next[key];
  }
  return Object.keys(next).length === 0 ? undefined : next;
}

/**
 * A part of the lake asked for by name. It takes the place of a tapped spot, one that took a nearby
 * landmark's name among them; only a landmark asked for by name itself stays beside it.
 */
export function patchPart(where: Where | undefined, sector: Sector | undefined): Where | undefined {
  const spot = where?.point !== undefined && where.point.byName !== true;
  return patchWhere(where, {
    sector,
    ...(spot && sector !== undefined ? { point: undefined } : {}),
  });
}

/** A bay chosen, or let go when it's the one chosen. *Head* and *mouth* are a bay's words, and go with it. */
export function pressBay(where: Where | undefined, bayId: string): Where | undefined {
  const on = where?.subAreaId === bayId;
  const bayWord = where?.sector === 'head' || where?.sector === 'mouth';
  return patchWhere(where, {
    subAreaId: on ? undefined : bayId,
    ...(on && bayWord ? { sector: undefined } : {}),
  });
}

/** The author's own words for it, as typed; nothing but spaces is nothing said. */
export const patchWords = (where: Where | undefined, words: string): Where | undefined =>
  patchWhere(where, { words: words.trim() === '' ? undefined : words });

/** A tapped spot's first size, in meters about it (A05b): "about here", not a survey. */
export const WHERE_SPOT_RADIUS_M = 75;

/**
 * The sizes a spot steps through. A hazard drawn by hand stops at 400 m, past which it's drawn as an area;
 * this one has only its size to say "all along there" with, so it goes on to the most a `where` may be.
 */
export const WHERE_SPOT_STEPS_M = [10, 25, 50, 75, 100, 200, 400, 800, 1_200, 2_000] as const;

/** A spot one size up or down; the same `where` at the end of the sizes, or with no spot to size. */
export function resizeSpot(where: Where | undefined, direction: 1 | -1): Where | undefined {
  const point = where?.point;
  if (point === undefined || point.byName === true) return where;
  const radiusMeters = stepSize(point.radiusMeters, WHERE_SPOT_STEPS_M, direction);
  return radiusMeters === point.radiusMeters
    ? where
    : { ...where, point: { ...point, radiusMeters } };
}

/** How much water a spot is said of: "About 500 ft across". */
export const spotSizeWords = (radiusMeters: number, units: Units = 'us'): string =>
  `About ${aboutLength(radiusMeters * 2, units)} across`;

/**
 * What a press on the water while the question is open makes of the answer: a spot, named for the landmark
 * it's by (`pointFromTap`). It takes the place of a part of the lake: a spot is the finer answer, and one
 * saying "north end" about a spot in the south would be wrong.
 */
export function markSpot(
  where: Where | undefined,
  coord: LatLng,
  lake: Pick<WhereLake, 'landmarks' | 'polygon'> | null,
): Where | undefined {
  return patchWhere(where, {
    point: pointFromTap(coord, lake?.landmarks ?? [], WHERE_SPOT_RADIUS_M, {
      from: where?.point,
      lakeLengthM: lake?.polygon ? outlineReachMeters(lake.polygon) : undefined,
    }),
    sector: undefined,
  });
}

/**
 * A press on the lake, answered: {@link markSpot} where it lands on the water, or on the shore it just missed
 * it by; `null` for one that's off the lake. An island or a beach is a place on the lake though its name stands
 * on land, so a press near one of those is taken, except for open water, which isn't there (`marksWater`).
 */
export function pressSpot(
  where: Where | undefined,
  coord: LatLng,
  lake: Pick<WhereLake, 'landmarks' | 'polygon'> | null,
  { marksWater = false, radiusMeters }: { marksWater?: boolean; radiusMeters?: number } = {},
): Where | null {
  const was = where?.point;
  const size =
    radiusMeters ?? (was === undefined || was.byName ? WHERE_SPOT_RADIUS_M : was.radiusMeters);
  const at = lake?.polygon ? spotOnWater(coord, size, lake.polygon) : coord;
  if (at === null && (marksWater || nearestLandmark(coord, lake?.landmarks ?? []) === null)) {
    return null;
  }
  const marked = markSpot(where, at ?? coord, lake);
  const point = marked?.point;
  return point === undefined ? null : { ...marked, point: { ...point, radiusMeters: size } };
}

/** The least of the lake shown round a spot already marked, meters each way: enough to know it by. */
const SPOT_ROOM_M = 1_000;

const boxAbout = ({ lat, lng }: LatLng, meters: number): BBox =>
  expandBBox({ minLat: lat, maxLat: lat, minLng: lng, maxLng: lng }, meters);

/**
 * The stretch of a long lake a question's answer is on, for a map to go to: a landmark with all the water
 * that's near it, a bay, or round a spot that's marked. `null` with none of them, or on a lake short enough to
 * show whole.
 */
export function placeBox(lake: WhereLake | null, where: Where | undefined): BBox | null {
  if (!asksForPlace(lake) || !lake?.polygon) return null;
  const point = where?.point;
  if (point?.byName === true)
    return boxAbout(point.coord, landmarkKeepMeters(outlineReachMeters(lake.polygon)));
  if (point !== undefined)
    return boxAbout(point.coord, Math.max(SPOT_ROOM_M, point.radiusMeters * 2));
  const bay = lake.bays.find((b) => b.id === where?.subAreaId)?.polygon;
  return bay ? polygonBBox(bay) : null;
}

/** The landmark whose name a spot has just been marked too far off to keep, for the one who chose it to be told. */
export function landmarkLetGo(before: Where | undefined, after: Where | undefined): string | null {
  const had = before?.point;
  if (had?.landmarkId === undefined || after?.point === undefined) return null;
  return after.point.landmarkId === undefined ? (had.name ?? null) : null;
}

/** What someone is told of a landmark's name a spot has lost. */
export const landmarkLetGoWords = (name: string): string =>
  `That’s too far from ${name} to say it’s near there, so your report only says it’s one spot on the lake.`;

const LAKE_SECTORS: readonly Sector[] = [...COMPASS_SECTORS, 'middle', 'near_shore'];
const BAY_PARTS: readonly Sector[] = [...LAKE_SECTORS, 'head', 'mouth'];
/** True of any length of shore. */
const ANY_LENGTH: readonly Sector[] = ['near_shore'];

/** Is this a lake to ask for a place on, rather than a part of? */
export const asksForPlace = (lake: Pick<WhereLake, 'polygon'> | null | undefined): boolean =>
  lake?.polygon != null && tooLongForParts(lake.polygon);

/** The parts worth offering of the lake, or of the bay chosen on it. */
export function partsToOffer(lake: WhereLake | null, where?: Where): readonly Sector[] {
  const offered = offeredOf(lake, where?.subAreaId);
  const chosen = where?.sector;
  if (chosen === undefined || offered.includes(chosen)) return offered;
  // One this water wouldn't be offered stays while it's the answer: an old report may say it.
  return BAY_PARTS.filter((s) => s === chosen || offered.includes(s));
}

function offeredOf(lake: WhereLake | null, bayId: string | undefined): readonly Sector[] {
  if (bayId !== undefined) {
    const outline = lake?.bays.find((b) => b.id === bayId)?.polygon;
    return outline !== undefined && tooLongForParts(outline) ? ANY_LENGTH : BAY_PARTS;
  }
  if (lake?.outlinePending) return ANY_LENGTH;
  if (asksForPlace(lake)) return ANY_LENGTH;
  if (!lake?.silhouette) return LAKE_SECTORS;
  const offered = offeredSectors(lake.silhouette);
  return LAKE_SECTORS.filter((s) => offered.includes(s));
}

/** Which of a lake's outlines are too long for a part to be a place, for what's read from writing. */
export interface PlacesTooLong {
  lake: boolean;
  bayIds: readonly string[];
}

export const placesTooLong = (lake: WhereLake | null): PlacesTooLong => ({
  lake: asksForPlace(lake),
  bayIds: (lake?.bays ?? []).flatMap((b) =>
    b.polygon && tooLongForParts(b.polygon) ? [b.id] : [],
  ),
});

/** What a search for a place finds: the bays first, each a whole stretch of water, then the landmarks. */
export function searchPlaces(
  lake: Pick<WhereLake, 'bays' | 'landmarks'> | null,
  query: string,
): { bays: WhereBay[]; landmarks: SheetLandmark[] } {
  const key = landmarkNameKey(query);
  if (!key || lake === null) return { bays: [], landmarks: [] };
  return {
    bays: lake.bays
      .filter((b) => landmarkNameKey(b.name).includes(key))
      .slice(0, SHEET_LANDMARK_CHIPS),
    landmarks: searchLandmarks(lake.landmarks, query),
  };
}

/**
 * Has someone named a place for open water or skim ice, and not said which water? A landmark's name stands
 * on land, so it puts nothing on the map by itself (`landmarkChosenByName`); a bay or a part beside it does.
 */
export function waterUnmarked(
  where: Where | undefined,
  lake: Pick<WhereLake, 'landmarks'> | null,
): boolean {
  return where?.point?.byName === true && !whereNamesPinShape(where, landmarkPointsOf(lake));
}
