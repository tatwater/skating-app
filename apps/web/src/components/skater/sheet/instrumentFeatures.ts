/**
 * What the instrument's map draws (5.1) — pure, so the drawing is a unit test. One lake and the
 * track when one is linked, as GeoJSON for MapLibre; its launches and lots (the chosen one lit), the
 * live hazards at their footprints' centers and the photos placed on the water as the region map's
 * own marks, drawn over the canvas. No other lake, no labels of other bodies: the instrument
 * answers "this lake, this day".
 */

import {
  type BBox,
  type LabelableLandmark,
  type LatLng,
  landmarkLabelFeatures,
  type WherePoint,
} from '@skating/core';
import type { FeatureCollection, LineString, MultiPolygon, Polygon } from 'geojson';
import { type MappableSubArea, subAreasToFeatureCollection } from '@/lib/waterMap';
import type { MapKeyKind } from '../../kit/map-key';
import {
  HAZARD_KEY_KIND,
  type HazardTone,
  hazardMarksFrom,
  hazardRowTone,
  withBayAngles,
} from '../map/mapDerive';
import { boxAround } from './lakeLimits';
import type { SheetHazard } from './useSheetBody';

export interface InstrumentPin {
  id: string;
  coord: LatLng;
  name: string;
  kind: 'putIn' | 'parking';
}

/** The middle of what a hazard covers: where its row says it is, and what brings it into view. */
export const middleOf = ({ bbox }: { bbox: BBox }): LatLng => ({
  lat: (bbox.minLat + bbox.maxLat) / 2,
  lng: (bbox.minLng + bbox.maxLng) / 2,
});

export interface InstrumentHazard {
  id: string;
  bbox: BBox;
  /** The region map's own face for it. */
  tone: HazardTone;
}

/** A lake's hazards as the sheet's maps draw them. */
export const instrumentHazards = (
  hazards: readonly Pick<SheetHazard, 'id' | 'type' | 'bbox' | 'healingState'>[] | undefined,
): InstrumentHazard[] =>
  (hazards ?? []).map((h) => ({ id: h.id, bbox: h.bbox, tone: hazardRowTone(h) }));

/** A spot on the lake the report says something of, and what. */
export interface InstrumentSpot {
  id: string;
  said: string;
  point: WherePoint;
}

export interface InstrumentInput {
  polygon: Polygon | MultiPolygon | null;
  pins: readonly InstrumentPin[];
  chosenPinId?: string;
  hazards: readonly InstrumentHazard[];
  /** What each of them covers, as its lake's page draws it: under its mark. */
  hazardShapes?: FeatureCollection;
  photos: readonly { id: string; coord: LatLng }[];
  /** `[lng, lat]` pairs of the linked track. */
  track?: readonly (readonly number[])[];
  /** Where the report's ice, thicknesses and sightings were put on the map, each with its words. */
  spots?: readonly InstrumentSpot[];
  /** A point the author set by hand (no put-in chosen). */
  point?: LatLng;
  /** The lake's own places, by name: the same names its page's map has. */
  places?: PlaceNames;
  /** The part of it to open on, when it's opened from a bay's page: the lake's bounds otherwise. */
  frame?: BBox;
  /** What the report has chosen, anywhere on the lake: each comes into view as it's chosen. */
  chosen?: readonly LatLng[];
}

/** The names on a lake, as label points: its landmarks, and its bays with the way each one runs. */
export interface PlaceNames {
  landmarks: FeatureCollection;
  bays: FeatureCollection;
}

export const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

/** A lake's names, from what its page's map is given (`useSkaterMapData`): each point, no outlines. */
export function placeNames(
  bays: readonly MappableSubArea[],
  landmarks: readonly LabelableLandmark[],
  putIns: readonly { coord: LatLng; name?: string }[],
): PlaceNames {
  const drawn = withBayAngles(subAreasToFeatureCollection(bays));
  return {
    landmarks: landmarkLabelFeatures(landmarks, putIns),
    bays: { ...drawn, features: drawn.features.filter((f) => f.properties?.label === true) },
  };
}

export function lakeFeatures(polygon: Polygon | MultiPolygon | null): FeatureCollection {
  if (polygon === null) return EMPTY;
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', geometry: polygon, properties: {} }],
  };
}

/** The marks' share of the input: what `InstrumentMarks` draws. */
export type InstrumentMarksInput = Pick<
  InstrumentInput,
  'pins' | 'chosenPinId' | 'hazards' | 'hazardShapes' | 'photos' | 'point' | 'spots'
>;

/** One mark on the instrument: a launch or lot, a hazard, a placed photo, or the hand-set point. */
export type InstrumentMark = { id: string; coord: LatLng; chosen: boolean } & (
  | { kind: 'putIn' | 'parking' | 'photo' | 'point' }
  | { kind: 'hazard'; tone: HazardTone }
);

/** Each drawing's marks, by hazard, worked out once: the marks are asked for on every frame of a drag. */
const spotsByShapes = new WeakMap<FeatureCollection, ReadonlyMap<string, LatLng>>();

/** Where the lake's page puts each hazard's mark: on what it covers, which the middle of its box may not be. */
function hazardSpots(shapes: FeatureCollection | undefined): ReadonlyMap<string, LatLng> {
  if (shapes === undefined) return new Map();
  const known = spotsByShapes.get(shapes);
  if (known !== undefined) return known;
  const spots = new Map<string, LatLng>();
  for (const { id, memberIds, lat, lng } of hazardMarksFrom(shapes))
    for (const each of memberIds ?? [id]) spots.set(each, { lat, lng });
  spotsByShapes.set(shapes, spots);
  return spots;
}

/** The marks, bottom to top: pins (chosen lit), hazards, photos, the hand-set point. */
export function instrumentMarks(input: InstrumentMarksInput): InstrumentMark[] {
  const drawn = hazardSpots(input.hazardShapes);
  return [
    ...input.pins.map((p) => ({
      id: p.id,
      coord: p.coord,
      kind: p.kind,
      chosen: p.id === input.chosenPinId,
    })),
    ...input.hazards.map((h) => ({
      id: h.id,
      coord: drawn.get(h.id) ?? {
        lat: (h.bbox.minLat + h.bbox.maxLat) / 2,
        lng: (h.bbox.minLng + h.bbox.maxLng) / 2,
      },
      kind: 'hazard' as const,
      tone: h.tone,
      chosen: false,
    })),
    ...input.photos.map((p) => ({
      id: p.id,
      coord: p.coord,
      kind: 'photo' as const,
      chosen: false,
    })),
    ...(input.point !== undefined && input.chosenPinId === undefined
      ? [{ id: 'point', coord: input.point, kind: 'point' as const, chosen: true }]
      : []),
  ];
}

/**
 * The pin a chip is pointing at, when the instrument is drawing it: a launch, a lot, or the
 * hand-set shore point. `null` for anything else — a pin this lake doesn't draw, a hazard's or a
 * photo's id — so a chip naming nothing on the map never dims the map for nothing.
 */
export function pointedPinId(
  marks: readonly InstrumentMark[],
  id: string | null | undefined,
): string | null {
  if (id === null || id === undefined) return null;
  return marks.some(
    (m) => m.id === id && (m.kind === 'putIn' || m.kind === 'parking' || m.kind === 'point'),
  )
    ? id
    : null;
}

/** What the instrument's key lists: the kinds its marks and its track are drawing. */
export function instrumentKeyKinds(
  input: InstrumentMarksInput & Pick<InstrumentInput, 'track'>,
): MapKeyKind[] {
  const kinds = new Set<MapKeyKind>();
  for (const mark of instrumentMarks(input)) {
    if (mark.kind === 'hazard') kinds.add(HAZARD_KEY_KIND[mark.tone]);
    else if (mark.kind === 'parking') kinds.add('lot');
    else kinds.add(mark.kind === 'photo' ? 'photo' : 'putIn');
  }
  if ((input.track?.length ?? 0) >= 2) kinds.add('yourTrack');
  return [...kinds];
}

export function trackFeatures(track: InstrumentInput['track']): FeatureCollection<LineString> {
  if (track === undefined || track.length < 2) return EMPTY as FeatureCollection<LineString>;
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: track.map((c) => [c[0] ?? 0, c[1] ?? 0]) },
        properties: {},
      },
    ],
  };
}

/** `[[w, s], [e, n]]`. */
export type LngLatBox = [[number, number], [number, number]];

/** Whether a spot is inside a box, its edge included. */
export const boxHolds = ([[w, s], [e, n]]: LngLatBox, { lat, lng }: LatLng): boolean =>
  lng >= w && lng <= e && lat >= s && lat <= n;

/**
 * What the map shows of its lake: the bay it was opened from, while everything the report has chosen is
 * in it, and otherwise the whole lake with room for a choice off its water (a lot up the road).
 */
export function framedBounds(
  lake: LngLatBox | null,
  frame: BBox | undefined,
  chosen: readonly LatLng[],
): LngLatBox | null {
  if (lake === null) return null;
  if (frame !== undefined) {
    const bay: LngLatBox = [
      [frame.minLng, frame.minLat],
      [frame.maxLng, frame.maxLat],
    ];
    if (chosen.every((at) => boxHolds(bay, at))) return bay;
  }
  return boxAround(lake, chosen);
}

/** Everything the map draws that may be off the lake's water, and so has to be somewhere it can go. */
export function reachOf(
  lake: LngLatBox | null,
  {
    pins,
    track,
    chosen,
    photos,
    point,
  }: Pick<InstrumentInput, 'pins' | 'track' | 'chosen' | 'point'> &
    Partial<Pick<InstrumentInput, 'photos'>>,
): LngLatBox | null {
  if (lake === null) return null;
  return boxAround(lake, [
    ...pins.map((p) => p.coord),
    ...(chosen ?? []),
    ...(photos ?? []).map((p) => p.coord),
    ...(point !== undefined ? [point] : []),
    ...(track ?? []).map(([lng = 0, lat = 0]) => ({ lat, lng })),
  ]);
}

/** The lake's bounds, or `null` with no outline. */
export function lakeBounds(polygon: Polygon | MultiPolygon | null): LngLatBox | null {
  if (polygon === null) return null;
  const rings = polygon.type === 'Polygon' ? polygon.coordinates : polygon.coordinates.flat();
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const ring of rings) {
    for (const [lng = 0, lat = 0] of ring) {
      w = Math.min(w, lng);
      e = Math.max(e, lng);
      s = Math.min(s, lat);
      n = Math.max(n, lat);
    }
  }
  if (!Number.isFinite(w)) return null;
  return [
    [w, s],
    [e, n],
  ];
}
