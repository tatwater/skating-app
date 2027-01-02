import {
  type BBox,
  BODY_FEATURE_TYPE_LABELS,
  type BodyFeatureType,
  bboxIntersects,
  clipFootprintToBody,
  type HazardFreshness,
  knownHere,
  type LatLng,
  type LngLat,
  lineToPath,
  NO_KNOWN_HAZARDS_SHORT,
  outlineInBox,
  type Projection,
  polygonBBox,
  representativePoint,
  ringsToPath,
  shareMapRings,
  silhouetteProjection,
  simplifyPath,
  surfaceAreaSqM,
} from '@skating/core';

import type { HazardTone } from '@/components/kit/map-marks';
import {
  bodyFeaturesToFeatureCollection,
  FRESHNESS_FILL_OPACITY,
  hazardsToFeatureCollection,
  type MappableBodyFeature,
  type MappableHazard,
  PROVISIONAL_OPACITY_SCALE,
} from '@/lib/hazardMap';

import { placeHazards, standsFor, TONE_RANK, worstTone } from '../map/hazardCrowds';
import { type HazardMarkRow, hazardMarksFrom } from '../map/mapDerive';
import type { MapOverlay } from '../map/mapSpec';
import { photoPinsOf } from '../map/photoPins';
import { boxAround, type PlacedTag, placeReadings, readingsOf } from '../map/readingSpots';
import { overlaysBox, reachOf } from './panelPhoneFit';
import { type ReportTold, tellsOfHazards } from './reportHazards';

/**
 * **A report's map as a picture**, for the report open over Latest, where there's no map to look at: the lake,
 * what the report drew, and every hazard the lake's own map has. Worked out here as shapes in pixels, from
 * the outline and the rows the page has already read, so it takes no tiles and no graphics card, and leaves
 * nothing behind when the report closes.
 *
 * **Hazards are the lake's map's, by its own rules**: the same read, the same footprints and fading, the same
 * marks that stand for several. One that isn't in the picture is counted (`outside`), so that none is left out
 * without a word. Nothing here says anything of water with no mark on it (D3).
 */

/** A lake's hazard, as `hazards.listForBody` has it. */
export type PictureHazard = MappableHazard & HazardMarkRow;

export interface PictureInput {
  water: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  hazards: readonly PictureHazard[];
  track: MapOverlay | null;
  photos: MapOverlay | null;
  /** Its thickness readings that have a spot. */
  readings?: MapOverlay | null;
  /** Where someone went through, to keep in the frame. */
  spot?: MapOverlay | null;
  /** Its hazard, to pick out as the lake's map does. */
  openHazardId?: string | null;
  /** The hazards this report lists: kept in the frame with what else it drew. */
  listed?: ReadonlySet<string>;
  /** What's around the report couldn't be read, so its page says there may be more hazards, and so does this. */
  unsure?: boolean;
  /** What the report says of hazards, some of which may have no mark, like open water on the whole lake. */
  told: ReportTold;
  /** What the lake is known for every season (D53): no hazard anyone reported, and never nothing. */
  features: readonly MappableBodyFeature[];
  width: number;
  height: number;
}

/** What its frame is worked out from: nothing in words. */
type Framing = Omit<PictureInput, 'told' | 'features'>;

interface At {
  x: number;
  y: number;
}

export interface PictureFootprint {
  id: string;
  path: string;
  tone: HazardTone;
  opacity: number;
  /** One report nobody has confirmed: its edge is dashed. */
  provisional: boolean;
}

export interface PictureHazardMark extends At {
  id: string;
  tone: HazardTone;
  count: number;
  spread: boolean;
  selected: boolean;
  dim: boolean;
}

export interface PicturePhoto extends At {
  n: number;
  /** How many others are under it. */
  under: number;
}

export interface PictureDot extends At {
  letter: string;
  thin: boolean;
}

export interface Picture {
  water: string;
  track: string | null;
  footprints: PictureFootprint[];
  /** The one to draw last, and so on top, is last. */
  hazards: PictureHazardMark[];
  photos: PicturePhoto[];
  readings: { tags: PlacedTag[]; dots: PictureDot[] };
  /** The known hazards it shows, and the ones it doesn't. */
  shown: number;
  outside: number;
  /** There may be others. */
  unsure: boolean;
  /** What the report itself says of them. */
  told: ReportTold;
  /** What the lake is known for every season: the ice there, as shapes, and the kinds. */
  features: { paths: string[]; types: string[] };
  /** Some of the lake is outside it. */
  partOfLake: boolean;
}

/** Room around what's framed, px: half a mark and its halo. */
const EDGE_PX = 16;
/** Kept clear along the foot, px, for the line that says what isn't shown, when there is one. */
const FOOT_PX = 22;
/** A mark nearer the edge than this, px, would be cut. */
const FACE_PX = 10;
/** The least the picture spans, degrees of latitude: a short skate still has some shore around it. */
const LEAST_SPAN = 0.006;
/**
 * Of a lake that would be at least this much as big as what was drawn on it, the whole is shown: where on the
 * lake it was is worth more than size.
 */
const WHOLE_LAKE_SHARE = 1 / 3;
/** Two photo pins nearer than this, px, would hide one another's numbers. */
const PIN_PX = 14;

const around = (a: BBox, b: BBox): BBox => ({
  minLat: Math.min(a.minLat, b.minLat),
  maxLat: Math.max(a.maxLat, b.maxLat),
  minLng: Math.min(a.minLng, b.minLng),
  maxLng: Math.max(a.maxLng, b.maxLng),
});

/** `box`, and the hazards the report lists in it: the ones near the lake, as of what it drew (`reachOf`). */
export const withListed = (
  box: BBox,
  hazards: PictureInput['hazards'],
  listed: PictureInput['listed'],
  lake: BBox | null | undefined,
): BBox =>
  hazards.reduce(
    (all, { _id, bbox }) =>
      bbox && listed?.has(_id) && (!lake || bboxIntersects(bbox, reachOf(lake)))
        ? around(all, bbox)
        : all,
    box,
  );

function grown(box: BBox): BBox {
  const lat = Math.max(0, LEAST_SPAN - (box.maxLat - box.minLat)) / 2;
  const lng = Math.max(0, LEAST_SPAN - (box.maxLng - box.minLng)) / 2;
  return {
    minLat: box.minLat - lat,
    maxLat: box.maxLat + lat,
    minLng: box.minLng - lng,
    maxLng: box.maxLng + lng,
  };
}

/**
 * What the picture is fitted to: what the report drew, or the lake when that's nothing, or nearly the lake. A
 * photo can be from the road, or from another place altogether: then it's the whole lake, with the photo on it
 * while the lake is still of a size to be looked at, and without it past that.
 */
export const pictureFrame = (input: Framing): BBox => framed(input).box;

/**
 * The part of its lake a report is about, for a map to go to: what the picture goes in to, and `null` where the
 * picture would be of the whole lake.
 */
export function partOfLake(input: Framing): BBox | null {
  const { box, close } = framed(input);
  return close ? box : null;
}

function framed(input: Framing): { box: BBox; close: boolean } {
  const { water, hazards, track, photos, readings = null, spot = null, listed } = input;
  const { width, height } = input;
  const lake = polygonBBox(water);
  const drawn = overlaysBox(lake, track, photos, readings, spot);
  // Hazards alone don't make a frame: the lake is what says where they are.
  if (drawn === null) return { box: lake, close: false };
  const own = withListed(drawn, hazards, listed, lake);
  const close = grown(own);
  const whole = around(lake, own);
  const shown = (box: BBox) => silhouetteProjection(box, width, height, EDGE_PX);
  const size = (box: BBox) => shown(box).pxPerMeter;
  if (size(whole) >= size(close) * WHOLE_LAKE_SHARE) return { box: whole, close: false };
  const near = outlineInBox(water, boxShown(shown(close), width, height, EDGE_PX));
  // An island's shore, or a bay's mouth it lies in, cuts to a shape with no water in it.
  if (near !== null && surfaceAreaSqM(near) > 1) return { box: close, close: true };
  return { box: size(whole) >= size(lake) * WHOLE_LAKE_SHARE ? whole : lake, close: false };
}

/** The box of the lake that `width × height` px of it shows, less `inset` px on every side. */
function boxShown(p: Projection, width: number, height: number, inset: number): BBox {
  const [minLng, maxLat] = p.fromXY([inset, inset]);
  const [maxLng, minLat] = p.fromXY([width - inset, height - inset]);
  return { minLng, maxLng, minLat, maxLat };
}

const rectangle = ({ minLng, minLat, maxLng, maxLat }: BBox): GeoJSON.Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [minLng, minLat],
      [maxLng, minLat],
      [maxLng, maxLat],
      [minLng, maxLat],
      [minLng, minLat],
    ],
  ],
});

const ringsOf = (shape: GeoJSON.Polygon | GeoJSON.MultiPolygon) =>
  (shape.type === 'Polygon' ? shape.coordinates : shape.coordinates.flat()) as LngLat[][];

export function drawPicture(input: PictureInput): Picture {
  const whole = drawOver(input, 0);
  return footLine(whole) === null ? whole : drawOver(input, FOOT_PX);
}

/** The picture, with `foot` px along its foot kept clear of everything but the lake. */
function drawOver(input: PictureInput, foot: number): Picture {
  const { width, track, openHazardId = null } = input;
  const height = input.height - foot;
  const p = silhouetteProjection(pictureFrame({ ...input, height }), width, height, EDGE_PX);
  const at = (lng: number, lat: number): At => {
    const [x, y] = p.toXY([lng, lat]);
    return { x, y };
  };
  const view = boxShown(p, width, input.height, 0);
  const lake = polygonBBox(input.water);
  const clear = boxShown(p, width, height, FACE_PX);
  const isClear = ({ x, y }: At) =>
    x >= FACE_PX && x <= width - FACE_PX && y >= FACE_PX && y <= height - FACE_PX;

  /** In it at all: only the whole lake, drawn with nothing else in the frame, leaves one of these out. */
  const isIn = ({ x, y }: At) => x >= 0 && x <= width && y >= 0 && y <= input.height;

  const drawn = hazardsToFeatureCollection(input.hazards);
  const shapes = new Map(
    drawn.features.map((f) => [
      String(f.properties?.hazardId),
      f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon,
    ]),
  );
  const marks = hazardMarksFrom(drawn, input.hazards).flatMap((mark) => {
    if (isClear(at(mark.lng, mark.lat))) return [mark];
    // A long one can reach into the picture with its middle outside: its mark is on the part that shows.
    const shape = shapes.get(mark.id);
    const here =
      shape && bboxIntersects(polygonBBox(shape), clear)
        ? clipFootprintToBody(shape, rectangle(clear))
        : null;
    const point: LatLng | null = here && representativePoint(here);
    return point === null ? [] : [{ ...mark, lng: point.lng, lat: point.lat }];
  });
  const shown = marks.reduce((n, mark) => n + (mark.memberIds?.length ?? 1), 0);
  const tones = new Map(marks.map((mark) => [mark.id, mark]));
  const anyOpen = marks.some((mark) => standsFor(mark, openHazardId));
  const hazards = placeHazards(([lng, lat]) => at(lng, lat), marks, openHazardId)
    .map(({ id, ids, spread, x, y }): PictureHazardMark => {
      const all = ids.flatMap((one) => tones.get(one) ?? []);
      const selected = all.some((one) => standsFor(one, openHazardId));
      return {
        id,
        x,
        y,
        tone: worstTone(all),
        count: ids.length,
        spread,
        selected,
        dim: anyOpen && !selected,
      };
    })
    .sort(
      (a, b) => Number(a.selected) - Number(b.selected) || TONE_RANK[b.tone] - TONE_RANK[a.tone],
    );

  const photos: PicturePhoto[] = [];
  for (const { n, lng, lat } of photoPinsOf(input.photos)) {
    const pin = at(lng, lat);
    if (!isIn(pin)) continue;
    const under = photos.find((other) => Math.hypot(other.x - pin.x, other.y - pin.y) < PIN_PX);
    if (under) under.under += 1;
    else photos.push({ n, ...pin, under: 0 });
  }

  const readings = readingsOf(input.readings ?? null).filter(({ lng, lat }) => isIn(at(lng, lat)));

  return {
    water: ringsToPath(shareMapRings(input.water, view, 0.5 / p.pxPerMeter), p),
    track: trackPath(track, 0.5 / p.pxPerMeter, p),
    footprints: marks.flatMap((mark) => {
      const shape = shapes.get(mark.id);
      const freshness = drawn.features.find((f) => f.properties?.hazardId === mark.id)?.properties
        ?.freshness as HazardFreshness;
      if (!shape) return [];
      return [
        {
          id: mark.id,
          path: ringsToPath(ringsOf(shape), p),
          tone: mark.tone,
          opacity:
            FRESHNESS_FILL_OPACITY[freshness] * (mark.provisional ? PROVISIONAL_OPACITY_SCALE : 1),
          provisional: mark.provisional,
        },
      ];
    }),
    hazards,
    // The lowest number is the one on top.
    photos: photos.reverse(),
    readings: {
      tags: placeReadings(([lng, lat]) => at(lng, lat), readings, {
        clearOf: hazards.map((mark) => boxAround(mark, FACE_PX)),
        avoid: photos.map((mark) => boxAround(mark, FACE_PX)),
        size: { width, height },
      }),
      dots: readings.map(({ letter, thin, lng, lat }) => ({ letter, thin, ...at(lng, lat) })),
    },
    shown,
    outside: input.hazards.length - shown,
    unsure: input.unsure === true,
    told: input.told,
    features: {
      paths: bodyFeaturesToFeatureCollection(input.features).features.map(({ geometry }) =>
        ringsToPath(ringsOf(geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon), p),
      ),
      types: input.features.map(({ type }) => type),
    },
    partOfLake:
      lake.minLng < view.minLng ||
      lake.maxLng > view.maxLng ||
      lake.minLat < view.minLat ||
      lake.maxLat > view.maxLat,
  };
}

/** The line to half a pixel: a day's fixes are thousands, and this is a few hundred px across. */
function trackPath(track: MapOverlay | null, within: number, p: Projection): string | null {
  const path = (track?.data.features ?? [])
    .flatMap(({ geometry }) => {
      if (geometry.type !== 'LineString') return [];
      const line = geometry.coordinates.map(([lng = 0, lat = 0]) => ({ lat, lng }));
      return [
        lineToPath(
          simplifyPath(line, within).map(({ lng, lat }): LngLat => [lng, lat]),
          p,
        ),
      ];
    })
    .join(' ');
  return path === '' ? null : path;
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * "2 more known hazards are outside this picture", or `null` when it has them all. Where there may be others it
 * never reads as all of them: "2+ more", or that there may be. A map that moves has a `view`, and no picture.
 */
export function footLine(
  { shown, outside, unsure }: Pick<Picture, 'shown' | 'outside' | 'unsure'>,
  of: 'picture' | 'view' = 'picture',
): string | null {
  const more = shown > 0 ? 'more ' : '';
  if (outside <= 0) return unsure ? `There may be ${more}known hazards` : null;
  const are = outside === 1 && !unsure ? 'hazard is' : 'hazards are';
  return `${outside}${unsure ? '+' : ''} ${more}known ${are} outside this ${of}`;
}

/** Until all of it is read: an empty map with nothing said over it would look like a lake with no hazards. */
export const LOADING_MAP = 'Loading the map and its hazards…';

/** Under a picture with no hazard on it, where the report has one: none is never what's known then. */
export const NOT_ON_THE_MAP = 'This report has hazards that aren’t on the map.';

/** What a lake is known for, where no hazard is up: "Weak every season: spring / current, gas hole". */
export function featuresLine(types: readonly string[]): string | null {
  if (types.length === 0) return null;
  const kinds = [...new Set(types)].flatMap((type) =>
    type !== 'other' && type in BODY_FEATURE_TYPE_LABELS
      ? [BODY_FEATURE_TYPE_LABELS[type as BodyFeatureType].toLowerCase()]
      : [],
  );
  const spots = counted(types.length, 'spot', 'spots');
  // Three kinds or more, or one with no name, are on the lake's page.
  const named = kinds.length > 0 && kinds.length <= 2 && !types.includes('other');
  return `Weak every season: ${named ? kinds.join(', ') : `${spots} on this lake`}`;
}

/**
 * Under a picture with no hazard on it: an empty one under *Good* would look like a clear lake. Never where some
 * are outside it or there may be more, which the line on the picture says ({@link footLine}), nor beside a plate in
 * the warning's color, which says what was found, nor on a page that says someone went through the ice there: that's
 * right over the small map, and it's the last thing to follow with *No known hazards*.
 *
 * Both of a report's maps say this, its small one and its full one. What the report tells of and what the lake is
 * known for aren't optional: a caller without them can't say that none is known.
 */
export const noneLine = ({
  shown,
  outside,
  unsure,
  told,
  features,
  readings,
}: Pick<Picture, 'shown' | 'outside' | 'unsure' | 'told'> & {
  /** The lake's own, by kind: with any of them it isn't so that nothing is known. */
  features: Pick<Picture['features'], 'types'>;
  readings: { dots: readonly Pick<PictureDot, 'thin'>[] };
}): string | null => {
  if (shown > 0 || outside > 0 || unsure) return null;
  if (tellsOfHazards(told)) return NOT_ON_THE_MAP;
  const known = featuresLine(features.types);
  if (known !== null) return known;
  const here = knownHere({
    hazards: shown,
    features: features.types.length,
    wentThrough: told.accidentHere !== null,
  });
  return here !== 'none' || readings.dots.some(({ thin }) => thin) ? null : NO_KNOWN_HAZARDS_SHORT;
};

/**
 * The same words in a report's card, with a full map that has none over it: a phone's (D690). Not what it says while
 * it's loading, nor beside hazards the report lists, which say it all.
 */
export const noneInCard = (words: string | null, told: ReportTold | null): string | null =>
  told === null || told.listed.length > 0 || words === LOADING_MAP ? null : words;

/** Said of a picture that goes in to what was drawn: without it, its edge could pass for the lake's. */
export const PART_OF_LAKE = 'Part of the lake';

/**
 * What the picture shows, for somebody who can't see it: "Map of Lake Morey: 6 hazards known now, 3 photos". With
 * no hazard known it says the line under it, or that someone went through there, which is drawn over it: never that
 * there are none and no more (D3).
 */
export function pictureWords(
  lake: string,
  picture: Picture,
  { trackTitle }: { trackTitle: string | null },
): string {
  const photos = picture.photos.reduce((n, { under }) => n + 1 + under, 0);
  const parts = [
    ...(picture.shown > 0 ? [counted(picture.shown, 'hazard known now', 'hazards known now')] : []),
    ...(photos > 0 ? [counted(photos, 'photo', 'photos')] : []),
    ...(picture.readings.dots.length > 0
      ? [counted(picture.readings.dots.length, 'thickness reading', 'thickness readings')]
      : []),
    ...(picture.track !== null && trackTitle !== null ? [trackTitle] : []),
    // Where the line under it doesn't say so.
    ...(picture.features.types.length > 0 &&
    noneLine(picture) !== featuresLine(picture.features.types)
      ? [`${counted(picture.features.types.length, 'spot', 'spots')} weak every season`]
      : []),
  ];
  const foot = (
    footLine(picture) ??
    noneLine(picture) ??
    (picture.shown === 0 ? picture.told.accidentHere : null)
  )?.replace(/\.$/, '');
  return [
    `Map of ${picture.partOfLake ? 'part of ' : ''}${lake}${parts.length > 0 ? `: ${parts.join(', ')}` : ''}`,
    ...(foot ? [foot] : []),
    OPEN_MAP,
  ].join('. ');
}

/** What pressing it does. */
export const OPEN_MAP = 'Open the full map';
