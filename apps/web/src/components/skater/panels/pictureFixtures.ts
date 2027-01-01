import { inchesToCm, type LngLat, type ThicknessReading } from '@skating/core';
import { BOARD_NOON } from '@/test/boardNow';

import { MASCOMA_RINGS } from '../map/mapStoryData';
import { MASCOMA_HAZARDS, MASCOMA_TRACK } from '../map/mapStoryDepth';
import type { PictureHazard, PictureInput } from './pictureModel';
import type { PictureDrawn } from './ReportPicture';
import { photosOverlay, placedReadings, readingsOverlay, trackOverlay } from './reportMap';

/** Story and test fixtures for a report's picture of its lake (`ReportPicture`), on the dev outline of one. */

const ring = (points: readonly (readonly [number, number])[]) =>
  points.map(([lng, lat]) => [lng, lat]);

export const PICTURE_WATER: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: MASCOMA_RINGS.map(ring),
};

/** An area on the lake somebody marked, as the lake's list has it. */
export function pictureHazard(
  id: string,
  points: readonly (readonly [number, number])[],
  over: Partial<PictureHazard> = {},
): PictureHazard {
  const lngs = points.map(([lng]) => lng);
  const lats = points.map(([, lat]) => lat);
  return {
    _id: id,
    waterBodyId: 'w1',
    type: 'open_water',
    geometryKind: 'polygon',
    geometry: { type: 'Polygon', coordinates: [[...ring(points), ring(points)[0] as number[]]] },
    bbox: {
      minLng: Math.min(...lngs),
      maxLng: Math.max(...lngs),
      minLat: Math.min(...lats),
      maxLat: Math.max(...lats),
    },
    freshness: 'fresh',
    provisional: false,
    firstReportedAt: BOARD_NOON,
    ...over,
  } as PictureHazard;
}

/** A spot about `across` degrees wide. */
export const spotAt = (lng: number, lat: number, across = 0.0008): LngLat[] => [
  [lng - across, lat - across / 2],
  [lng + across, lat - across / 2],
  [lng + across, lat + across / 2],
  [lng - across, lat + across / 2],
];

export const PICTURE_HAZARDS: readonly PictureHazard[] = [
  ...MASCOMA_HAZARDS.map(({ id, ring: points, hazardType, freshness, provisional }) =>
    pictureHazard(id, points, {
      type: hazardType as PictureHazard['type'],
      freshness,
      provisional,
    }),
  ),
  pictureHazard('inlet', spotAt(-72.1262, 43.6117), { freshness: 'stale' }),
  pictureHazard('crossing', spotAt(-72.1665, 43.6405), { type: 'ridge_crossing' }),
];

export const PICTURE_PHOTOS = [
  { photoId: 'p1', coord: { lat: 43.6296, lng: -72.152 }, thumbUrl: 'a' },
  { photoId: 'p2', coord: { lat: 43.6202, lng: -72.1415 }, thumbUrl: 'b' },
  { photoId: 'p3', coord: { lat: 43.6142, lng: -72.1358 }, thumbUrl: 'c' },
];

export const PICTURE_DRAWN: PictureDrawn = {
  track: trackOverlay('r1', { path: { type: 'LineString', coordinates: ring(MASCOMA_TRACK) } }),
  photos: photosOverlay('r1', PICTURE_PHOTOS),
  trackKey: { title: 'Pat’s track', credit: 'Garmin fēnix 8' },
};

const at = (lng: number, lat: number) => ({ point: { coord: { lat, lng }, radiusMeters: 20 } });
/** One of every kind: two at one hole, a guess, at least, and one somebody else gave. */
export const PICTURE_READINGS: readonly (ThicknessReading & { where: ReturnType<typeof at> })[] = [
  { valueCm: inchesToCm(4), method: 'measured', where: at(-72.1665, 43.6455) },
  { valueCm: inchesToCm(1.5), method: 'measured', where: at(-72.1262, 43.6095) },
  { valueCm: inchesToCm(3), method: 'estimated', where: at(-72.1262, 43.6095) },
  { minCm: inchesToCm(5), method: 'measured', where: at(-72.1435, 43.6325) },
];

export const PICTURE_READ: PictureDrawn = {
  ...PICTURE_DRAWN,
  readings: readingsOverlay('r1', placedReadings(PICTURE_READINGS, 'us')),
};

/** All a picture is drawn from, for a test of what it comes to. */
export const PICTURE_INPUT: PictureInput = {
  water: PICTURE_WATER,
  hazards: PICTURE_HAZARDS,
  track: PICTURE_DRAWN.track,
  photos: PICTURE_DRAWN.photos,
  width: 500,
  height: 208,
};
