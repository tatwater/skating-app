import type { MultiPolygon, Polygon } from 'geojson';
import { nearestOn } from './crossings';
import { type DrawnShore, drawnExtent, type SaidSize, saidSize } from './drawnSize';
import { type BBox, bearingDegrees, haversineMeters, type LatLng } from './geometry';
import { hazardTypeLabel } from './hazardCopy';
import type { HazardShape } from './hazardGeometry';
import { positionsOf } from './hazardReshape';
import {
  areApart,
  HAZARD_LANDMARK_RADIUS_M,
  hazardPlaceLine,
  inBay,
  landmarkNameKey,
} from './landmarks';
import { partOfLake, type SectorFrame } from './sectorGeometry';
import { type HazardType, isPassageMarker } from './types';
import { aboutLength, type Units } from './units';
import { COMPASS_WORDS } from './where';

/**
 * **What tells one hazard from another of its kind, wherever two are listed**: where it is, and how it was
 * drawn and how big. When it was seen is the third thing, and each list has its own sentence for that.
 *
 * Where someone drew something and how big they drew it, and nothing about the ice there (D3).
 */

/** A named place on a lake, and how big it is where its source drew it. */
export interface NamedPlace {
  name: string;
  kind?: string | undefined;
  point: LatLng;
  areaSqM?: number | undefined;
  /** Each place a river meets the lake, where they're apart (`mouthsApartOf`). */
  mouths?: readonly LatLng[] | undefined;
}

/** How far off a named place something is, and which way it lies from there. */
export interface FromLandmark {
  name: string;
  meters: number;
  /** From its middle, for a place so big that how far it is from its edge would be a guess. */
  fromMiddle?: true | undefined;
  way: (typeof EIGHT_WAYS)[number];
}

/** Where a hazard is: its bay and the landmark it's by, or how far it is from the nearest one. */
export interface HazardPlace {
  placeLine?: string | undefined;
  fromLandmark?: FromLandmark | undefined;
}

/** What a list knows of a hazard before telling it from the others, its place where the server has said it. */
export interface HazardToTell extends HazardPlace {
  id: string;
  type: HazardType;
  subAreaName?: string | undefined;
  /** What it covers, or just the middle of that: where it's said to be, as the server's place line is. */
  bbox?: BBox | undefined;
  coord?: LatLng | undefined;
  /** What was drawn, or just the kind and how big it is. */
  shape?: HazardShape | undefined;
  /**
   * What the lake left of it, where some was on land: beside the shape, as a hazard's row has it. Without it a
   * stretch of shore can't be known for one, and is said as "An area" (D616).
   */
  clippedFootprint?: unknown;
  geometryKind?: HazardShape['geometryKind'] | undefined;
  extentMeters?: number | undefined;
  /** For an area that was drawn as a stretch of shore. */
  shore?: DrawnShore | undefined;
}

/** What the lake has to say where something is by. */
export interface PlaceNamesNear {
  landmarks?: readonly NamedPlace[] | undefined;
  /** Its middle and its sides, or how to work them out: on a big lake that's worth doing only if they're needed. */
  frame?: SectorFrame | null | undefined | (() => SectorFrame | null);
}

export interface HazardTold {
  /** "Pressure ridge". */
  label: string;
  /** "By Shaker Bridge, the north one". Absent when nothing is known of where it is. */
  where?: string;
  /** "A line about 1,200 ft long". */
  drawn?: string;
  /** The kind and the place, for a button about it: "Pressure ridge · By Shaker Bridge, the north one". */
  called: string;
}

/** The middle of what a hazard covers: the point its place is said by, on the server and here. */
export const bboxMiddle = (bbox: BBox): LatLng => ({
  lat: (bbox.minLat + bbox.maxLat) / 2,
  lng: (bbox.minLng + bbox.maxLng) / 2,
});

/** The farthest a named place can be and still say which way to go from it, in meters: about 5 miles. */
export const FROM_LANDMARK_MAX_M = 8_000;

const EIGHT_WAYS = [
  'north',
  'northeast',
  'east',
  'southeast',
  'south',
  'southwest',
  'west',
  'northwest',
] as const;

/** Which way `to` lies from `from`, in the eight words people use. */
export function wayFrom(from: LatLng, to: LatLng): (typeof EIGHT_WAYS)[number] {
  const east = (to.lng - from.lng) * Math.cos((from.lat * Math.PI) / 180);
  const turn = Math.atan2(east, to.lat - from.lat) / (Math.PI / 4);
  return EIGHT_WAYS[(Math.round(turn) + 8) % 8] as (typeof EIGHT_WAYS)[number];
}

/** Water with a name, which no source draws: its label is out in its middle. */
const NAMED_WATER: readonly (string | undefined)[] = ['bay', 'narrows'];

/** How far from its label that water is taken to go. */
const NAMED_WATER_REACH_M = 500;

/**
 * Every river and brook of a lake's by its name, however it's spelled, and each place it meets the shore: its
 * own row's, and any other row's of that name, since a river's two ends are two rows where they're far apart.
 */
function mouthsByName(landmarks: readonly NamedPlace[]): (river: string) => readonly LatLng[] {
  const key = (name: string) => landmarkNameKey(name) || name;
  const rivers = new Map<string, LatLng[]>();
  for (const { kind, name, point, mouths = [] } of landmarks) {
    if (kind !== 'waterway') continue;
    const all = rivers.get(key(name));
    if (all) all.push(point, ...mouths);
    else rivers.set(key(name), [point, ...mouths]);
  }
  return (river) => rivers.get(key(river)) ?? [];
}

/** How much of a distance can be a guess before it's no longer "about" that far. */
const GUESSED_SHARE = 0.25;

/**
 * **Where a hazard is, from its lake's named places**: measured from the nearest edge of what was drawn, since
 * a long crack can start at a bridge and have its middle a mile off. A place's label stands at its middle, so
 * its own size comes off too, taken as round, and never by more than "by" itself reaches: past that the shape
 * matters, and it isn't known here. An island a mile across is measured from its middle, and says so: as a
 * distance from the island that would send somebody that far out from its shore.
 *
 * A brook that meets the lake at one spot is there. A river that comes in and goes out again, or comes in by two
 * mouths well apart, is at neither: how far and which way from one is wrong for whoever knows the other, and for
 * the hazard that lies on it. It's only ever what a hazard is "by", at any place it meets the shore.
 */
export function hazardPlace(
  {
    subAreaName,
    coord,
    shape,
  }: {
    subAreaName?: string | undefined;
    /** The middle of it, which stands for the whole where the drawing isn't to hand. */
    coord: LatLng;
    shape?: HazardShape | undefined;
  },
  landmarks: readonly NamedPlace[],
): HazardPlace {
  // How far past the line that was drawn it reaches on the map, each side.
  const width = shape?.bufferMeters ?? 0;
  // No part of the drawing is farther from its middle than this, so most places need no closer look.
  const reach =
    shape === undefined
      ? 0
      : positionsOf(shape.geometry.coordinates).reduce(
          (far, p) => Math.max(far, haversineMeters(coord, p)),
          0,
        ) +
        (shape.radiusMeters ?? 0) +
        width;
  let near:
    | (FromLandmark & { toMiddle: number; toLabel: number; guessed: number; by: boolean })
    | undefined;
  const mouthsOf = mouthsByName(landmarks);
  for (const { name, kind, point: label, areaSqM, mouths = [] } of landmarks) {
    const water = areaSqM === undefined && NAMED_WATER.includes(kind);
    const radius = Math.sqrt((areaSqM ?? 0) / Math.PI);
    const size = Math.min(radius, HAZARD_LANDMARK_RADIUS_M);
    const runsThrough = kind === 'waterway' && areApart(mouthsOf(name));
    for (const point of runsThrough ? [label, ...mouths] : [label]) {
      const toMiddle = haversineMeters(point, coord);
      const least = near?.meters ?? FROM_LANDMARK_MAX_M;
      if (toMiddle - reach - size > least) continue;
      const at = (shape && nearestOn(point, { shape })) ?? coord;
      const toLabel = Math.max(0, haversineMeters(point, at) - width);
      const meters = Math.max(0, toLabel - size);
      const by = meters <= (water ? NAMED_WATER_REACH_M : HAZARD_LANDMARK_RADIUS_M);
      if (runsThrough && !by) continue;
      // Two it reaches are both no way off: the nearer its middle, whatever order they come in.
      const nearer = near === undefined || meters < least || toMiddle < near.toMiddle;
      if (meters <= least && nearer)
        near = {
          name,
          meters,
          way: wayFrom(point, at),
          toMiddle,
          toLabel,
          guessed: water ? NAMED_WATER_REACH_M : radius - size,
          by,
        };
    }
  }
  const by = near?.by === true;
  const placeLine = hazardPlaceLine({
    ...(subAreaName !== undefined ? { subAreaName } : {}),
    ...(near !== undefined && by ? { landmarkName: near.name } : {}),
  });
  if (near === undefined || by || near.name.toLowerCase() === placeLine?.toLowerCase())
    return { placeLine };
  const { name, way, meters, toLabel, guessed } = near;
  const far =
    guessed <= meters * GUESSED_SHARE ? { meters } : { meters: toLabel, fromMiddle: true as const };
  return { placeLine, fromLandmark: { name, way, ...far } };
}

/**
 * "By Shaker Bridge", "About 900 ft north of Shaker Bridge", "In the Narrows, about 900 ft north of Shaker Bridge",
 * "About 0.6 miles north of the middle of Long Island".
 */
export function placeWords(
  { placeLine, fromLandmark }: HazardPlace,
  units: Units = 'us',
): string | undefined {
  if (fromLandmark === undefined) return placeLine;
  const { name, meters, fromMiddle, way } = fromLandmark;
  const from = `bout ${aboutLength(meters, units)} ${way} of ${fromMiddle ? 'the middle of ' : ''}${name}`;
  // With a distance to say, the place line is the bay alone.
  return placeLine === undefined ? `A${from}` : `${inBay(placeLine)}, a${from}`;
}

/** Nearer the middle of several than this share of the way out to the furthest is no way from it at all. */
const MIDDLE_ONE_SHARE = 0.25;
/** From one of three, the other two at least this far round from each other, and it stands between them. */
const BETWEEN_DEG = 120;
/**
 * Nearer one of them than this (about what a phone's own place can be out by), or than this share of the way
 * to the other, it's one of a pair, and not in the middle of anything.
 */
const PAIR_M = 10;
const PAIR_SHARE = 0.25;

/** Of three, the one between the other two, also in a row that bends, and whether it's one of a pair. */
function betweenTwo<T extends { coord: LatLng }>(alike: readonly T[]) {
  if (alike.length !== 3) return undefined;
  for (const one of alike) {
    const [a, b] = alike.filter((other) => other !== one).map((other) => other.coord);
    if (a === undefined || b === undefined) continue;
    const round = Math.abs(bearingDegrees(one.coord, a) - bearingDegrees(one.coord, b)) % 360;
    if (Math.min(round, 360 - round) < BETWEEN_DEG) continue;
    const far = [haversineMeters(one.coord, a), haversineMeters(one.coord, b)];
    const near = Math.min(...far);
    return { one, paired: near < Math.max(PAIR_M, Math.max(...far) * PAIR_SHARE) };
  }
  return undefined;
}

/**
 * Which of several that are said alike: "the north one" while each lies its own way from their middle, one
 * among them, or between the other two and some way from both, being "the middle one", else its place among
 * them, north to south ("2 of 4"). `one` is one of `alike`, itself and not a copy.
 */
export function whichOfAlike<T extends { coord: LatLng }>(one: T, alike: readonly T[]): string {
  const mean = (of: (p: T) => number) => alike.reduce((sum, p) => sum + of(p), 0) / alike.length;
  const middle = { lat: mean((p) => p.coord.lat), lng: mean((p) => p.coord.lng) };
  const out = Math.max(...alike.map((p) => haversineMeters(middle, p.coord)));
  const between = betweenTwo(alike);
  const way = (p: T) =>
    p === between?.one || haversineMeters(middle, p.coord) < out * MIDDLE_ONE_SHARE
      ? 'middle'
      : wayFrom(middle, p.coord);
  if (!between?.paired && new Set(alike.map(way)).size === alike.length)
    return `the ${way(one)} one`;
  const order = [...alike].sort((a, b) => b.coord.lat - a.coord.lat || a.coord.lng - b.coord.lng);
  return `${order.indexOf(one) + 1} of ${alike.length}`;
}

/** Of the middle's radius, how big a hazard can be and still be in one part of its lake: half the lake's length. */
const IN_ONE_PART = 3;

/** Where it is, before the others on the list are looked at. */
function placeOf(
  hazard: HazardToTell,
  coord: LatLng | undefined,
  extentMeters: number | undefined,
  { landmarks = [], frame }: PlaceNamesNear,
  units: Units,
): string | undefined {
  const said = placeWords(hazard, units);
  if (said !== undefined) return said;
  if (coord === undefined) return hazard.subAreaName;
  const place = placeWords(hazardPlace({ ...hazard, coord }, landmarks), units);
  if (place !== undefined) return place;
  const sides = typeof frame === 'function' ? frame() : frame;
  // Ice along the whole shore has its middle out in the lake, and isn't "near the middle".
  if (sides == null || (extentMeters ?? 0) > sides.parts.middle.radiusM * IN_ONE_PART)
    return undefined;
  const sector = partOfLake(sides, coord);
  if (sector === null) return undefined;
  return sector === 'middle' ? 'Near the middle' : `Toward the ${COMPASS_WORDS[sector]}`;
}

/**
 * "A line about 1,200 ft long", "A spot about 40 ft across", "A stretch of shore about 880 ft long, reaching
 * about 80 ft out": what was drawn, not a survey of it.
 */
export function drawnWords(
  geometryKind: HazardShape['geometryKind'],
  extentMeters: number | undefined,
  units: Units = 'us',
  shore?: DrawnShore,
): string {
  if (shore !== undefined) {
    const [along, out] = [shore.alongMeters, shore.outMeters].map((m) => aboutLength(m, units));
    return `A stretch of shore about ${along} long, reaching about ${out} out`;
  }
  const what = { point_radius: 'A spot', line: 'A line', polygon: 'An area' }[geometryKind];
  if (extentMeters === undefined || !(extentMeters > 0)) return what;
  const size = `about ${aboutLength(extentMeters, units)}`;
  return `${what} ${size} ${geometryKind === 'line' ? 'long' : 'across'}`;
}

/** The line under its kind: where, when (the list's own sentence for that), and how it was drawn. */
export const hazardDetailLine = (
  told: HazardTold | undefined,
  when?: string,
  ...more: readonly (string | undefined)[]
): string =>
  [told?.where, when, told?.drawn, ...more].filter((part) => part !== undefined).join(' · ');

/** A stored outline as one, or nothing: it comes from the server as whatever was stored. */
const onLake = (stored: unknown): Polygon | MultiPolygon | undefined => {
  const outline = stored as Polygon | MultiPolygon | null | undefined;
  return outline?.type === 'Polygon' || outline?.type === 'MultiPolygon' ? outline : undefined;
};

/** How big it's said to be: as the server has worked it out, or from its drawing and its outline here. */
function sizeOf(hazard: HazardToTell): Partial<SaidSize> {
  const { shape, geometryKind, extentMeters, shore } = hazard;
  if (shape === undefined)
    return {
      ...(geometryKind !== undefined ? { geometryKind } : {}),
      ...(extentMeters !== undefined ? { extentMeters } : {}),
      ...(shore !== undefined ? { shore } : {}),
    };
  return hazardSize(hazard.type, shape, hazard.clippedFootprint);
}

/** {@link saidSize} of a hazard as it's stored. A crossing is never said to be a size, so it stays what was drawn. */
export function hazardSize(type: HazardType, shape: HazardShape, stored: unknown): SaidSize {
  if (!isPassageMarker(type)) return saidSize(shape, onLake(stored));
  const extentMeters = drawnExtent(shape);
  return {
    geometryKind: shape.geometryKind,
    ...(extentMeters !== undefined ? { extentMeters } : {}),
  };
}

/** Each of these, by its id, in words that are its own among them. */
export function tellHazardsApart(
  hazards: readonly HazardToTell[],
  place: PlaceNamesNear = {},
  units: Units = 'us',
): Map<string, HazardTold> {
  const rows = hazards.map((hazard) => {
    const coord = hazard.coord ?? (hazard.bbox && bboxMiddle(hazard.bbox));
    const size = sizeOf(hazard);
    return { hazard, coord, size, base: placeOf(hazard, coord, size.extentMeters, place, units) };
  });
  const told = new Map<string, HazardTold>();
  for (const row of rows) {
    const { hazard, coord, size, base } = row;
    const alike = rows.filter(
      (r): r is typeof row & { coord: LatLng } =>
        r.coord !== undefined && r.hazard.type === hazard.type && r.base === base,
    );
    const which =
      coord === undefined || alike.length < 2
        ? undefined
        : whichOfAlike(row as (typeof alike)[number], alike);
    const where =
      base === undefined && which !== undefined
        ? which.replace(/^the/, 'The')
        : [base, which].filter((part) => part !== undefined).join(', ') || undefined;
    const { geometryKind } = size;
    // A crossing's size would read as how wide the way over is, which nobody measured.
    const [extent, shore] = isPassageMarker(hazard.type) ? [] : [size.extentMeters, size.shore];
    const label = hazardTypeLabel(hazard.type);
    told.set(hazard.id, {
      label,
      ...(where !== undefined ? { where } : {}),
      ...(geometryKind !== undefined
        ? { drawn: drawnWords(geometryKind, extent, units, shore) }
        : {}),
      called: where === undefined ? label : `${label} · ${where}`,
    });
  }
  return told;
}
