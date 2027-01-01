/**
 * What answering *where* does to a `where` (D193, D202, D532), and what a lake offers to answer it with.
 * Shared by the phone and the console, so a press means the same on both.
 *
 * A lake or a bay longer than `PARTS_MAX_LENGTH_M` isn't offered its ends, sides and middle: the question
 * there is which bay, which point, and where on the water. One already given stays while it's the answer.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import {
  type LngLat,
  offeredSectors,
  type SilhouetteData,
  silhouetteRings,
} from './bodySilhouette';
import {
  type BBox,
  distanceToShorelineMeters,
  expandBBox,
  type LatLng,
  pointInPolygon,
  polygonBBox,
} from './geometry';
import { stepSize } from './hazardDraft';
import { type LakeAxis, outlineReachMeters, tooLongForParts } from './lakeParts';
import { landmarkNameKey } from './landmarks';
import {
  LANDMARK_SNAP_M,
  landmarkKeepMeters,
  nearestLandmark,
  pointFromTap,
  pressLandmarkChip,
  SHEET_LANDMARK_CHIPS,
  type SheetLandmark,
  searchLandmarks,
} from './landmarkWhere';
import { spotOnWater } from './pinPlacement';
import { labelUnknown, landmarkPointsOf, meansLess, whereNamesPinShape } from './sightingHazards';
import { COMPASS_SECTORS, type Sector } from './types';
import { aboutLength, type Units } from './units';
import {
  describeChipPlace,
  describeWhere,
  saysWholeLake,
  WHERE_SPOT_RADIUS_M,
  type Where,
  type WherePoint,
} from './where';

/** A bay as the question wants it. */
export interface WhereBay {
  id: string;
  name: string;
  /** What else it's called, for the search. */
  aliases?: readonly string[];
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
  if (patch.extent === 'whole') return { extent: 'whole' };
  const next: Where = { ...where, ...patch };
  for (const key of Object.keys(next) as (keyof Where)[]) {
    if (next[key] === undefined) delete next[key];
  }
  // It goes with any place said after it. "All of the bay", less the bay, was never said of the lake either.
  if (next.extent === 'whole' && saysWholeLake(where) !== saysWholeLake(next)) delete next.extent;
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

/** Is this spot in the bay, or right by it? A bay nobody has the shape of is taken at their word. */
function byBay(coord: LatLng, bay: WhereBay | undefined): boolean {
  return (
    bay?.polygon === undefined ||
    pointInPolygon(coord, bay.polygon) ||
    distanceToShorelineMeters(coord, bay.polygon) <= LANDMARK_SNAP_M
  );
}

const bayOf = (lake: Pick<WhereLake, 'bays'> | null, id: string | undefined) =>
  lake?.bays.find((b) => b.id === id);

/** The bay, and its part, let go of by an answer that's somewhere else. */
const NO_BAY = { subAreaId: undefined, sector: undefined };

const lengthOf = (lake: Pick<WhereLake, 'polygon'> | null): number | undefined =>
  lake?.polygon ? outlineReachMeters(lake.polygon) : undefined;

/**
 * A landmark's chip pressed (`pressLandmarkChip`). A bay chosen before that it isn't in goes: they've said
 * somewhere else, and the two together would be a hazard over all of that bay.
 */
export function pressLandmark(
  where: Where | undefined,
  landmark: SheetLandmark,
  lake: WhereLake | null,
): Where | undefined {
  const point = pressLandmarkChip(where?.point, landmark, WHERE_SPOT_RADIUS_M, lengthOf(lake));
  const there =
    point === undefined ||
    where?.subAreaId === undefined ||
    landmark.subAreaId === where.subAreaId ||
    byBay(landmark.point, bayOf(lake, where.subAreaId));
  return patchWhere(where, { point, ...(there ? {} : NO_BAY) });
}

/**
 * A bay chosen, or let go when it's the one chosen. *Head* and *mouth* are a bay's words, and go with it. A
 * landmark or a spot that isn't in the bay goes too, as {@link pressLandmark} lets go of a bay.
 */
export function pressBay(
  where: Where | undefined,
  bayId: string,
  lake: Pick<WhereLake, 'bays' | 'landmarks'> | null,
): Where | undefined {
  const on = where?.subAreaId === bayId;
  const point = where?.point;
  const inIt =
    point === undefined ||
    byBay(point.coord, bayOf(lake, bayId)) ||
    (point.byName === true &&
      lake?.landmarks.find((l) => l._id === point.landmarkId)?.subAreaId === bayId);
  const bayWord = where?.sector === 'head' || where?.sector === 'mouth';
  return patchWhere(where, {
    subAreaId: on ? undefined : bayId,
    ...(on && bayWord ? { sector: undefined } : {}),
    ...(on || inIt ? {} : { point: undefined }),
  });
}

/** The author's own words for it, as typed; nothing but spaces is nothing said. */
export const patchWords = (where: Where | undefined, words: string): Where | undefined =>
  patchWhere(where, { words: words.trim() === '' ? undefined : words });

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
 * saying "north end" about a spot in the south would be wrong. So would a bay it isn't in.
 */
export function markSpot(
  where: Where | undefined,
  coord: LatLng,
  lake: Pick<WhereLake, 'landmarks' | 'polygon' | 'bays'> | null,
  letGo?: LetGo | null,
): Where | undefined {
  const was = where?.point;
  return patchWhere(where, {
    point: pointFromTap(coord, lake?.landmarks ?? [], WHERE_SPOT_RADIUS_M, {
      from: was?.landmarkId === undefined && letGo ? letGo.from : was,
      lakeLengthM: lengthOf(lake),
    }),
    sector: undefined,
    ...(byBay(coord, bayOf(lake, where?.subAreaId)) ? {} : NO_BAY),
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
  lake: Pick<WhereLake, 'landmarks' | 'polygon' | 'bays'> | null,
  {
    marksWater = false,
    radiusMeters,
    letGo,
  }: { marksWater?: boolean; radiusMeters?: number; letGo?: LetGo | null | undefined } = {},
): Where | null {
  const was = where?.point;
  const size =
    radiusMeters ?? (was === undefined || was.byName ? WHERE_SPOT_RADIUS_M : was.radiusMeters);
  const at = lake?.polygon ? spotOnWater(coord, size, lake.polygon) : coord;
  if (at === null && (marksWater || nearestLandmark(coord, lake?.landmarks ?? []) === null)) {
    return null;
  }
  // Where it was already: only its size is another, and a name they gave it stays.
  if (was !== undefined && was.byName !== true && samePlace(was.coord, coord)) {
    return { ...where, point: { ...was, radiusMeters: size } };
  }
  const marked = markSpot(where, at ?? coord, lake, letGo);
  const point = marked?.point;
  return point === undefined ? null : { ...marked, point: { ...point, radiusMeters: size } };
}

const samePlace = (a: LatLng, b: LatLng): boolean => a.lat === b.lat && a.lng === b.lng;

/** The least of the lake shown round a spot already marked, meters each way: enough to know it by. */
const SPOT_ROOM_M = 1_000;

const boxAbout = ({ lat, lng }: LatLng, meters: number): BBox =>
  expandBBox({ minLat: lat, maxLat: lat, minLng: lng, maxLng: lng }, meters);

/**
 * The stretch of a lake a question's answer is on, for a map to go to: a bay, and on a long lake a landmark with
 * all the water that's near it, or round a spot that's marked. `null` with none of them: a lake short enough to
 * show whole has those in sight already.
 */
export function placeBox(lake: WhereLake | null, where: Where | undefined): BBox | null {
  if (!lake?.polygon) return null;
  const point = asksForPlace(lake) ? where?.point : undefined;
  if (point?.byName === true)
    return boxAbout(point.coord, landmarkKeepMeters(outlineReachMeters(lake.polygon)));
  if (point !== undefined)
    return boxAbout(point.coord, Math.max(SPOT_ROOM_M, point.radiusMeters * 2));
  const bay = lake.bays.find((b) => b.id === where?.subAreaId)?.polygon;
  return bay ? polygonBBox(bay) : null;
}

/** A landmark whose name a spot was marked too far off to keep. */
export interface LetGo {
  name: string;
  /** The answer that had it: a mark nearer in is still by the landmark they chose. */
  from: WherePoint;
}

/**
 * Whose name a spot has lost by being moved, for the one who chose it to be told. Kept (`earlier`) for as long
 * as it's true: till a spot has a landmark again, or there's none. A name taken off on purpose, the spot where
 * it was, is no loss.
 */
export function landmarkLetGo(
  before: Where | undefined,
  after: Where | undefined,
  earlier: LetGo | null = null,
): LetGo | null {
  const [had, has] = [before?.point, after?.point];
  if (has === undefined || has.landmarkId !== undefined) return null;
  if (had?.landmarkId === undefined) return earlier;
  return samePlace(had.coord, has.coord) || had.name === undefined
    ? null
    : { name: had.name, from: had };
}

/** What someone is told of a landmark's name a spot has lost. */
export const landmarkLetGoWords = (name: string): string =>
  `That’s too far from ${name} to say it’s near there, so your report won’t name it.`;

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
      .filter((b) => [b.name, ...(b.aliases ?? [])].some((n) => landmarkNameKey(n).includes(key)))
      .slice(0, SHEET_LANDMARK_CHIPS),
    landmarks: searchLandmarks(lake.landmarks, query),
  };
}

/** What a search says when it finds nothing, over the two ways to say it all the same. */
export const NO_PLACE_BY_THAT_NAME =
  'We don’t have a place by that name. Point to it on the map, or say it in your words.';

/** Under the box a marked spot is named in, before anything's typed: who sees the name first. */
export const SPOT_NAME_HINT =
  'If you name it, a moderator checks the name before other people see it on the map. Or say where it was in your own words, below.';

/**
 * Has someone named a place for open water or skim ice, and not said which water? A landmark's name stands
 * on land, so it puts nothing on the map by itself (`landmarkChosenByName`); a bay or a part beside it does.
 * With no landmark to know it by (a phone with no signal has none), it's as they said: a name.
 */
export function waterUnmarked(
  where: Where | undefined,
  lake: Pick<WhereLake, 'landmarks'> | null,
): boolean {
  if (where?.point?.byName !== true) return false;
  const points = landmarkPointsOf(lake);
  const { point, ...rest } = where;
  return !whereNamesPinShape(labelUnknown(point, points) ? rest : where, points);
}

/**
 * The water to ask for, for open water or skim ice: "the water you mean by Savage Island". `null` with nothing
 * to ask. Somewhere with no water marked at all still has it to answer (`waterUnmarked`); a bay or a part that
 * `meansLess` than it names is answered already, and only asked.
 */
export function waterMeant(
  where: Where | undefined,
  lake: Pick<WhereLake, 'landmarks' | 'bays'> | null,
): string | null {
  if (where === undefined) return null;
  const landmarkPoints = landmarkPointsOf(lake);
  const bays = Object.fromEntries(
    (lake?.bays ?? []).flatMap((b) => (b.polygon ? [[b.id, b.polygon]] : [])),
  );
  const ground = { bays, ...(landmarkPoints !== undefined ? { landmarkPoints } : {}) };
  if (!waterUnmarked(where, lake) && !meansLess(where, ground)) return null;
  if (where.point !== undefined) return `the water you mean by ${where.point.name ?? 'that name'}`;
  return `the water you mean in ${bayOf(lake, where.subAreaId)?.name ?? 'that bay'}`;
}

/** An answer's place, and nothing else it says: neither how much of it, nor all of the lake. */
export function placeOnly(where: Where | undefined): Where | undefined {
  return where === undefined ? undefined : patchWhere(where, { extent: undefined });
}

/** Is it the same place, whatever else each says of it? */
export const samePlaceSaid = (a: Where | undefined, b: Where | undefined): boolean =>
  a !== undefined &&
  b !== undefined &&
  a.subAreaId === b.subAreaId &&
  a.sector === b.sector &&
  sameSpot(a.point, b.point) &&
  a.words === b.words;

/** Has a place been picked, whatever else was said? Words by themselves put it nowhere. */
const pickedAny = (where: Where | undefined): boolean =>
  where?.subAreaId !== undefined || where?.sector !== undefined || where?.point !== undefined;

const sameSpot = (a: WherePoint | undefined, b: WherePoint | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && samePlace(a.coord, b.coord));

/**
 * Did this press put one place where another was? A part for a part, a bay for a bay, a spot for a part. Not a
 * place let go of, nor one said more closely: a part of the bay chosen, or the water off the landmark.
 */
export function placeSwapped(before: Where | undefined, after: Where | undefined): boolean {
  if (before === undefined || after === undefined) return false;
  const [was, is] = [before.point, after.point];
  // A landmark asked for by name is where to look, and its spot is the same answer, closer.
  const closer = was?.byName === true && is !== undefined && is.byName !== true;
  const spotMoved = !closer && !sameSpot(was, is);
  const lost =
    (before.subAreaId !== undefined && before.subAreaId !== after.subAreaId) ||
    (before.sector !== undefined && before.sector !== after.sector) ||
    (was !== undefined && spotMoved);
  const gained =
    (after.subAreaId !== undefined && before.subAreaId !== after.subAreaId) ||
    (after.sector !== undefined && before.sector !== after.sector) ||
    (is !== undefined && spotMoved);
  return lost && gained;
}

/** The place an answer had before the last press put another there, or `null`. Kept while the new one stands. */
export function placeBefore(
  before: Where | undefined,
  after: Where | undefined,
  earlier: Where | null = null,
): Where | null {
  if (placeSwapped(before, after)) return before ?? null;
  return pickedAny(after) ? earlier : null;
}

/** What's in the line an answer goes in, with nothing said yet. */
export const NO_PLACE_YET = 'Nothing picked yet';

/** The answer as it stands, in words: a mark is said to be one, and a place with no name is part of the lake. */
export function answerSoFar(
  where: Where | undefined,
  bayNames?: Readonly<Record<string, string>>,
  axisDeg?: LakeAxis,
): string {
  if (where === undefined) return NO_PLACE_YET;
  if (saysWholeLake(where)) return 'The whole lake';
  const words = describeChipPlace(where, bayNames, axisDeg) || 'part of the lake';
  return `${words[0]?.toUpperCase()}${words.slice(1)}`;
}

/** The bay an answer is in, as the ring to light on a small drawing of the lake. */
export function bayRingOf(
  lake: Pick<WhereLake, 'bays'> | null,
  where: Where | undefined,
): LngLat[] | undefined {
  const shape = bayOf(lake, where?.subAreaId)?.polygon;
  return shape && silhouetteRings(shape).rings[0];
}

/**
 * What a card says once one place has taken another's: which it was, and that both can be said. A measurement was
 * taken in one place, so of that it's only which (`oneOnly`).
 */
export function movedFromWords(
  was: Where,
  bayNames?: Readonly<Record<string, string>>,
  axisDeg?: LakeAxis,
  oneOnly = false,
): string {
  const moved = `Moved from ${placeCalled(was, bayNames, axisDeg)}.`;
  return oneOnly ? moved : `${moved} Want both?`;
}

/** An answer's place by the closest thing said of it, to go in a sentence: "the north end of Mill Cove". */
function placeCalled(
  { point, sector, subAreaId }: Where,
  bayNames?: Readonly<Record<string, string>>,
  axisDeg?: LakeAxis,
): string {
  if (point !== undefined) return point.name ?? 'the other spot';
  const bay = subAreaId === undefined ? undefined : (bayNames?.[subAreaId] ?? 'that bay');
  if (sector === undefined) return bay ?? 'the other place';
  const part = { sector, ...(subAreaId !== undefined ? { subAreaId } : {}) };
  const words = describeWhere(part, undefined, axisDeg);
  // "Near shore" is said without one: it's along all of it.
  const named = sector === 'near_shore' ? words : words.startsWith('the ') ? words : `the ${words}`;
  return bay === undefined ? named : `${named} of ${bay}`;
}
