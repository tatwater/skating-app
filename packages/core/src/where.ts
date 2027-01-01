/**
 * `where` — the location a chip or a reading is about (A10 / D193).
 *
 * Half of the corpus's reports locate something, and mostly by compass — "north end", "west of the
 * Broads" — not by bay name. Named bays (A09) are the right object where they exist and the wrong
 * one where they don't; sectors are the honest 90% of painting without a brush. So a `where` is a
 * **composition** rather than a choice: a bay narrows the scope, a sector narrows it inside the
 * bay ("the north end of Malletts Bay"), an extent qualifies how much of that scope the claim
 * covers ("patches"), and a point from a tap on the mini-map is the finest grain the sheet offers.
 *
 * Words are for a place the map can't be shown: "off the red barn". They draw nothing and hold nobody to a
 * spot, so a place picked beside them is the one that counts, and they stay as what the author calls it.
 *
 * Every part is optional and at least one must be present — `{}` says nothing and is rejected, so
 * that "no `where`" (the whole body) is spelled by *absence*, never by an empty object two readers
 * could interpret differently. Open water is the one thing said of the whole lake outright
 * (`isWholeLakeOpen`): with no place it may be one hole. The bay-relative sectors (`head`, `mouth`)
 * require the bay.
 *
 * **A `where` is a label inside the Report, never membership.** A chip located in a bay does not
 * make the Report a member of that bay (`reportSubAreas` stays track- or point-derived, A09);
 * surfacing chip-located reports in a bay feed is a later read enhancement. Nothing here is a safety
 * claim (D3) — it says where the author looked, not where the ice is good.
 */

import { isValidCoord, type LatLng } from './geometry';
import { type LakeAxis, partNoun } from './lakeParts';
import { humanizeEnum, SIGHTING_LABELS } from './reportView';
import { MAX_LANDMARK_NAME_LENGTH, MAX_WHERE_WORDS_CHARS } from './textCaps';
import {
  BAY_SECTORS,
  COMPASS_SECTORS,
  type CompassSector,
  SECTORS,
  type Sector,
  type Sighting,
  WHERE_EXTENTS,
  type WhereExtent,
} from './types';

/** A coarse point from a tap — the A05b tap-to-place primitive, with the radius it was placed at. */
export interface WherePoint {
  coord: LatLng;
  /** The tap's uncertainty, in meters. Coarse by design: this is "about here", not a survey. */
  radiusMeters: number;
  /**
   * The place's name, as the reader sees it ("near Apple Island"). Copied at the write, so an old
   * report still reads right after the landmark is renamed or removed. With `landmarkId` it is a
   * known landmark's (D202); without, it is what the skater typed for a spot no map has — which
   * also files a proposal for it (`name_landmark`).
   */
  name?: string;
  /** The `bodyLandmarks` row the point stands for; the server checks it is the body's own. */
  landmarkId?: string;
  /**
   * The skater chose the landmark itself — a chip or the search — so `coord` is its label point,
   * not a spot they marked (D202). Only `landmarkPoint` sets it: a tap that took a landmark's name
   * never carries it, however near the label the thumb landed, and so always pins its circle.
   * Meaningless without `landmarkId`, and dropped with it.
   */
  byName?: boolean;
}

export interface Where {
  extent?: WhereExtent;
  /** A named bay (A09). Stored as the sub-area id; the sheet shows the name. */
  subAreaId?: string;
  sector?: Sector;
  point?: WherePoint;
  /**
   * The place in the author's own words, for one they can't put on the map. Never on its own a hazard, and
   * never the whole lake. Empty only on a row whose author's words have been erased: it still says there
   * was a place (`contentPurge`), and no client may send one.
   */
  words?: string;
}

/**
 * The coarse kind of a `where`, for display and for the eval's per-field buckets — finest grain
 * wins, because "a point in the north end of the bay" is a point. `words` is a place only said, and
 * `whole` an extent alone.
 */
export const WHERE_KINDS = ['whole', 'subArea', 'sector', 'point', 'words'] as const;
export type WhereKind = (typeof WHERE_KINDS)[number];

export function whereKind(where: Where): WhereKind {
  if (where.point) return 'point';
  if (where.sector) return 'sector';
  if (where.subAreaId) return 'subArea';
  if (where.words !== undefined) return 'words';
  return 'whole';
}

/** Is this place on the lake only said, with no bay, part or spot picked? */
export const onlyInWords = (where: Where): boolean => whereKind(where) === 'words';

export interface WhereValidationError {
  field: string;
  message: string;
}

/** Bounds on a tap radius — below a meter is a survey pin, above this is "somewhere on the lake". */
export const WHERE_POINT_RADIUS_MIN_M = 1;
export const WHERE_POINT_RADIUS_MAX_M = 2_000;

/**
 * Validate one `where`, pushing path-prefixed problems into `errors` and returning the normalized
 * value (strings trimmed, empty name dropped) or `null` when anything was wrong. Shape only: whether
 * `subAreaId` belongs to the report's body is the server's check, made with the body in hand.
 */
export function validateWhere(
  where: Where,
  path: string,
  errors: WhereValidationError[],
): Where | null {
  const before = errors.length;
  const normalized: Where = {};

  if (where.extent !== undefined) {
    if (!(WHERE_EXTENTS as readonly string[]).includes(where.extent)) {
      errors.push({ field: `${path}.extent`, message: 'is not a known extent' });
    } else normalized.extent = where.extent;
  }

  const subAreaId = typeof where.subAreaId === 'string' ? where.subAreaId.trim() : undefined;
  if (where.subAreaId !== undefined) {
    if (!subAreaId) errors.push({ field: `${path}.subAreaId`, message: 'must be an id' });
    else normalized.subAreaId = subAreaId;
  }

  if (where.sector !== undefined) {
    if (!(SECTORS as readonly string[]).includes(where.sector)) {
      errors.push({ field: `${path}.sector`, message: 'is not a known sector' });
    } else if ((BAY_SECTORS as readonly string[]).includes(where.sector) && !subAreaId) {
      // "The back of the bay" is a direction relative to a bay's shape; without the bay it names
      // nothing, and a reader would have no mouth line to render it from.
      errors.push({ field: `${path}.sector`, message: 'head and mouth need a bay' });
    } else normalized.sector = where.sector;
  }

  if (where.point !== undefined) {
    const { coord, radiusMeters, name } = where.point;
    if (coord === undefined || !isValidCoord(coord)) {
      errors.push({ field: `${path}.point.coord`, message: 'is not a valid coordinate' });
    }
    if (
      !Number.isFinite(radiusMeters) ||
      radiusMeters < WHERE_POINT_RADIUS_MIN_M ||
      radiusMeters > WHERE_POINT_RADIUS_MAX_M
    ) {
      errors.push({
        field: `${path}.point.radiusMeters`,
        message: `must be between ${WHERE_POINT_RADIUS_MIN_M} and ${WHERE_POINT_RADIUS_MAX_M} meters`,
      });
    }
    const trimmed = name?.trim().replace(/\s+/g, ' ');
    if (trimmed && trimmed.length > MAX_LANDMARK_NAME_LENGTH) {
      errors.push({
        field: `${path}.point.name`,
        message: `must be ${MAX_LANDMARK_NAME_LENGTH} characters or fewer`,
      });
    }
    const landmarkId = where.point.landmarkId?.trim();
    // A landmark's point carries its name, so the words survive the landmark (D202).
    if (landmarkId && !trimmed) {
      errors.push({ field: `${path}.point.name`, message: "is required with a landmark's id" });
    }
    if (errors.length === before) {
      const point: WherePoint = { coord, radiusMeters };
      if (trimmed) point.name = trimmed;
      if (landmarkId) point.landmarkId = landmarkId;
      if (landmarkId && where.point.byName === true) point.byName = true;
      normalized.point = point;
    }
  }

  const words = where.words?.trim().replace(/\s+/g, ' ');
  if (words) {
    if (words.length > MAX_WHERE_WORDS_CHARS) {
      errors.push({
        field: `${path}.words`,
        message: `must be ${MAX_WHERE_WORDS_CHARS} characters or fewer`,
      });
    } else normalized.words = words;
  }

  if (errors.length > before) return null;
  if (Object.keys(normalized).length === 0) {
    errors.push({ field: path, message: 'says nothing — omit it for the whole body' });
    return null;
  }
  return normalized;
}

/** A tapped spot's first size, in meters about it (A05b): "about here", not a survey. */
export const WHERE_SPOT_RADIUS_M = 75;

/**
 * That a place was marked, where no name says so: "at one spot", or "in one area" once its author made it bigger
 * than a tap. `spots` is how many of them one line speaks for.
 */
function markedWords(point: WherePoint, spots = 1): string {
  const spot = point.radiusMeters <= WHERE_SPOT_RADIUS_M;
  if (spots > 1) return spot ? `at ${spots} spots` : `in ${spots} areas`;
  return spot ? 'at one spot' : 'in one area';
}

/** A spot the skater marked that has no name to be called by, so its line has to say it was only a spot. */
export const unnamedSpot = (where: Where | undefined): WherePoint | undefined =>
  where?.point !== undefined && !where.point.name ? where.point : undefined;

/** Is this sector one of the eight compass wedges (as opposed to middle, near shore, head, mouth)? */
export function isCompassSector(sector: Sector): sector is (typeof COMPASS_SECTORS)[number] {
  return (COMPASS_SECTORS as readonly string[]).includes(sector);
}

/** The eight compass words, bare. */
export const COMPASS_WORDS: Record<(typeof COMPASS_SECTORS)[number], string> = {
  N: 'north',
  NE: 'northeast',
  E: 'east',
  SE: 'southeast',
  S: 'south',
  SW: 'southwest',
  W: 'west',
  NW: 'northwest',
};

/** "north end", "northwest corner": a compass word and what its water is on this lake. */
const compassPart = (sector: CompassSector, axisDeg: LakeAxis): string =>
  `${COMPASS_WORDS[sector]} ${partNoun(sector, axisDeg)}`;

/** A part of a lake as its chip says it, in the words its line will use. */
export function sectorLabel(sector: Sector, axisDeg?: LakeAxis): string {
  if (sector === 'head') return 'Back of the bay';
  if (sector === 'mouth') return 'Mouth of the bay';
  const words = isCompassSector(sector) ? compassPart(sector, axisDeg) : humanizeEnum(sector);
  return `${words[0]?.toUpperCase()}${words.slice(1).toLowerCase()}`;
}

/**
 * A `where` in words — "in patches, north end of Malletts Bay", "near shore", "off Shelburne Point" —
 * for a chip's or a reading's line on the sheet and on the detail. `bayNames` resolves a bay id
 * to its name; without it (or for a bay that is gone) the bay is left unsaid rather than shown as
 * an id. `axisDeg` is how the lake lies (`lakeAxis`), where it's known, so a part is called the end,
 * side or corner it is there. The author's own words come last and in quotes, so nobody takes them for
 * ours. Empty string for a `where` that says nothing the reader can use.
 *
 * A spot with no name is said too ("Hogback Bay, at one spot"), or a mark on one would read as all of the bay.
 * By itself it's left to the caller, as a bay it has no name for is: each says that in words of its own.
 */
export function describeWhere(
  where: Where,
  bayNames?: Readonly<Record<string, string>>,
  axisDeg?: LakeAxis,
  spots?: number,
): string {
  const parts: string[] = [];
  // "Mostly south end", but "in patches, south end": how it lay there, and then where.
  const lay =
    where.extent === 'patches' || where.extent === 'large_areas'
      ? [`in ${humanizeEnum(where.extent).toLowerCase()}`]
      : [];
  if (where.extent === 'mostly') parts.push('mostly');
  const bay = where.subAreaId !== undefined ? bayNames?.[where.subAreaId] : undefined;
  if (where.sector) {
    const sector =
      where.sector === 'middle' || where.sector === 'near_shore'
        ? humanizeEnum(where.sector).toLowerCase()
        : where.sector === 'head' || where.sector === 'mouth'
          ? `the ${where.sector}`
          : // In a bay, the lake's own shape says nothing of the bay's.
            compassPart(where.sector, where.subAreaId === undefined ? axisDeg : undefined);
    parts.push(bay ? `${sector} of ${bay}` : sector);
  } else if (bay) {
    parts.push(bay);
  }
  // "Near", whatever the kind: "off" suits a point or an island and not a town, and nothing here
  // may say more about the place than that the author was by it (D3).
  if (where.point?.name) parts.push(`near ${where.point.name}`);
  const spot = unnamedSpot(where);
  const marked =
    spot && (lay.length + parts.length > 0 || where.words) ? [markedWords(spot, spots)] : [];
  const place = [...lay, ...(parts.length > 0 ? [parts.join(' ')] : []), ...marked].join(', ');
  if (!where.words) return place;
  return place ? `${place}: “${where.words}”` : `“${where.words}”`;
}

/**
 * A chip's place in words. One that was only said in its author's own is part of the lake, and says so: a wide
 * "mostly" by itself, or nothing at all once those words are erased, would read as the whole of it. So would a
 * spot with nothing said, which is "at one spot".
 */
export function describeChipPlace(
  where: Where,
  bayNames?: Readonly<Record<string, string>>,
  axisDeg?: LakeAxis,
  spots?: number,
): string {
  const partly = where.extent === 'patches' || where.extent === 'large_areas';
  if (!onlyInWords(where) || partly) {
    const spot = unnamedSpot(where);
    const words = describeWhere(where, bayNames, axisDeg, spots);
    return words === '' && spot ? markedWords(spot, spots) : words;
  }
  const part = where.extent === 'mostly' ? 'mostly, part of the lake' : 'part of the lake';
  return where.words ? `${part}: “${where.words}”` : part;
}

/** A located chip's line — "Black ice, north end". The type alone when the `where` says nothing. */
export function describeLocatedChip(
  chip: { type: string; where?: Where },
  bayNames?: Readonly<Record<string, string>>,
  axisDeg?: LakeAxis,
): string {
  const label = humanizeEnum(chip.type);
  const where = chip.where ? describeChipPlace(chip.where, bayNames, axisDeg) : '';
  return where ? `${label}, ${where}` : label;
}

/** "The whole lake", said outright: the extent, and no place or words beside it. */
export const saysWholeLake = (where: Where | undefined): boolean =>
  where?.extent === 'whole' && whereCoversBody(where);

/** Is this how much of it they said? All of a bay isn't all of the lake. */
export const saysExtent = (where: Where | undefined, extent: WhereExtent): boolean =>
  extent === 'whole' ? saysWholeLake(where) : where?.extent === extent;

/**
 * Did its author say there's no ice on any of the lake (D695)? Never guessed from a place nobody gave. No
 * other sighting is read so: nobody is asked it of one.
 */
export const isWholeLakeOpen = (sighting: { type: string; where?: Where }): boolean =>
  sighting.type === 'open' && saysWholeLake(sighting.where);

/**
 * Where a sighting was, in words; `undefined` where its author didn't say.
 *
 * A place this surface cannot put in words — a bay whose name it was not given (the feed card
 * carries none) — is still a part of the body, and says so: from the ice a
 * sighting may only be one (D210), and a bare "Frozen over" would claim the whole lake. So does one said
 * only in the author's words. `spots` is how many marked spots the one line is for.
 */
export function describeSightingPlace(
  sighting: { type: string; where?: Where },
  bayNames?: Readonly<Record<string, string>>,
  axisDeg?: LakeAxis,
  spots?: number,
): string | undefined {
  if (sighting.where === undefined) return undefined;
  if (isWholeLakeOpen(sighting)) return 'the whole lake';
  const place = describeChipPlace(sighting.where, bayNames, axisDeg, spots);
  if (place) return place;
  return whereCoversBody(sighting.where) ? undefined : 'part of the lake';
}

/**
 * A sighting's line — "Open water, south end" (D210): the reader's label for the state, then the
 * place when the author gave one. A card and a detail both say it this way.
 */
export function describeSighting(
  sighting: { type: Sighting; where?: Where },
  bayNames?: Readonly<Record<string, string>>,
  axisDeg?: LakeAxis,
  spots?: number,
): string {
  const label = SIGHTING_LABELS[sighting.type];
  const place = describeSightingPlace(sighting, bayNames, axisDeg, spots);
  return place === undefined ? label : `${label}, ${place}`;
}

/**
 * Could two `where`s be about the same water? The aggregates' question (A10 §12.2): "black ice,
 * north end" and "black ice, south end" are two observations, not one corroborated twice. Absent
 * (the whole body) overlaps everything; two bays overlap only when they are the same bay, and a bay
 * overlaps a claim with no bay; a compass word and `middle` overlap only themselves (their water can
 * meet at the edges, but trust is earned by saying the same thing, not a neighboring one), `near_shore` everything (the band runs the whole shore), and the
 * bay-relative `head` / `mouth` anything — a still label cannot place them against a wedge. The
 * extent never matters: patches in the north are still in the north. Conservative by design —
 * when it cannot tell, it says yes.
 *
 * Two places only said are the same when they're said the same: nothing tells whether "off the red barn"
 * and "past the culvert" are one. Beside a place that was picked, words have no say.
 *
 * Sectors are compared only inside **one frame** — both on the body, or both in the same bay. A
 * bay's north end is a bearing from the bay's own origin, and can lie in the lake's south; a still
 * label cannot place one against the other, so a bay-relative wedge and a body-relative one are
 * another case of "cannot tell".
 */
export function whereOverlaps(a: Where | undefined, b: Where | undefined): boolean {
  if (!a || !b) return true;
  if (onlyInWords(a) && onlyInWords(b)) return wordsKey(a) === wordsKey(b);
  if (a.subAreaId !== undefined && b.subAreaId !== undefined && a.subAreaId !== b.subAreaId)
    return false;
  if (a.subAreaId !== b.subAreaId) return true;
  const sa = a.sector;
  const sb = b.sector;
  if (sa === undefined || sb === undefined) return true;
  if (sa === 'near_shore' || sb === 'near_shore') return true;
  if (sa === 'head' || sa === 'mouth' || sb === 'head' || sb === 'mouth') return true;
  return sa === sb;
}

const wordsKey = (where: Where): string | undefined => where.words?.trim().toLowerCase();

/** Does a `where` claim the whole body — nothing narrower than "mostly"? Absent counts as whole. */
export function whereCoversBody(where: Where | undefined): boolean {
  if (!where) return true;
  return (
    where.subAreaId === undefined &&
    where.sector === undefined &&
    where.point === undefined &&
    where.words === undefined &&
    where.extent !== 'patches' &&
    where.extent !== 'large_areas'
  );
}
