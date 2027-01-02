import { inchesToCm, type LngLat, type ThicknessReading } from '@skating/core';
import { BOARD_NOON } from '@/test/boardNow';

import { MASCOMA_RINGS } from '../map/mapStoryData';
import { MASCOMA_HAZARDS, MASCOMA_TRACK } from '../map/mapStoryDepth';
import { noneLine, type PictureHazard, type PictureInput } from './pictureModel';
import type { ReportPanelData } from './ReportPanelView';
import type { PictureDrawn } from './ReportPicture';
import type { ReportTold } from './reportHazards';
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

type Told = Pick<ReportPanelData, 'hazards' | 'takenBack' | 'thinIce' | 'lake'>;

/** A report that tells of no hazard. */
export const NOTHING_TOLD: ReportTold = {
  report: {},
  listed: [],
  thinIceMarked: false,
  accidentHere: null,
};

/** A spring and the narrows by the bridge, which the lake has every season. */
export const PICTURE_FEATURES: PictureInput['features'] = [
  {
    _id: 'f1',
    type: 'spring_current',
    geometryKind: 'point_radius',
    geometry: { type: 'Point', coordinates: [-72.171, 43.6425] },
    radiusMeters: 180,
  },
  {
    _id: 'f2',
    type: 'bridge_narrows',
    geometryKind: 'point_radius',
    geometry: { type: 'Point', coordinates: [-72.1567, 43.6338] },
    radiusMeters: 140,
  },
];

/** What the report on a card tells of, by its own list, as its page has it from the same rows. */
export const toldBy = ({ hazards, takenBack, thinIce, lake }: Told): ReportTold => ({
  report: {},
  listed: [...hazards, ...takenBack],
  thinIceMarked: thinIce !== null,
  accidentHere: lake?.accident?.line ?? null,
});

/** A report with no hazard of its own, on a lake with none up, where someone went through lately. */
export const whereSomeoneWentThrough = (data: ReportPanelData): ReportPanelData => ({
  ...data,
  hazards: [],
  lake: {
    bodyId: 'w1',
    others: null,
    accident: {
      reportId: 'r8',
      line: 'Someone went through the ice on Mascoma Lake on Sun, Jan 3.',
    },
  },
});

/** What a report's full map says with this many hazards on it: by the page's own rule, never typed into a story. */
export const wordsOver = (data: Told, shown: number): string | null =>
  noneLine({
    shown,
    outside: 0,
    unsure: false,
    told: toldBy(data),
    features: { types: [] },
    readings: { dots: [] },
  });

export const PICTURE_DRAWN: PictureDrawn = {
  track: trackOverlay('r1', { path: { type: 'LineString', coordinates: ring(MASCOMA_TRACK) } }),
  photos: photosOverlay('r1', PICTURE_PHOTOS),
  trackKey: { title: 'Pat’s track' },
  told: NOTHING_TOLD,
  features: [],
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
  told: NOTHING_TOLD,
  features: [],
  width: 500,
  height: 208,
};

/** A made-up lake is laid out on a grid, `[east, north]`, in the sea off Africa: this many squares to a degree. */
const SQUARES = 2000;
type Square = readonly [east: number, north: number];

const box = (west: number, south: number, east: number, north: number): LngLat[] =>
  (
    [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
    ] as const
  ).map(([x, y]) => [x / SQUARES, y / SQUARES]);

/** What one report drew on a plain box of a lake, and the hazards known on it. */
function crowded(
  lake: readonly LngLat[],
  hazards: readonly LngLat[][],
  readings: readonly (readonly [inches: number, spot: Square])[],
  photos: readonly Square[],
): Omit<PictureInput, 'width' | 'height' | 'told' | 'features'> {
  return {
    water: { type: 'Polygon', coordinates: [[...ring(lake), ring(lake)[0] as number[]]] },
    hazards: hazards.map((points, i) => pictureHazard(`h${i}`, points)),
    track: null,
    // The report lists them, so they're in its frame.
    listed: new Set(hazards.map((_, i) => `h${i}`)),
    photos: photosOverlay(
      'r1',
      photos.map(([x, y], i) => ({
        photoId: `p${i}`,
        coord: { lat: y / SQUARES, lng: x / SQUARES },
        thumbUrl: 'a',
      })),
    ),
    readings: readingsOverlay(
      'r1',
      placedReadings(
        readings.map(([inches, [x, y]]) => ({
          valueCm: inchesToCm(inches),
          method: 'measured',
          where: at(x / SQUARES, y / SQUARES),
        })),
        'us',
      ),
    ),
  };
}

/** Made-up lakes with many marks close together: a hazard is beside, or on, nearly every reading. */
export const CROWDED_LAKES = {
  narrow: crowded(
    box(-25, -250, 100, 110),
    [
      box(38, 4, 39, 6),
      box(35, 14, 52, 19),
      box(23, 52, 55, 54),
      box(10, 96, 19, 100),
      box(36, 0, 39, 3),
    ],
    [
      [5, [1, 87]],
      [4.5, [18, 69]],
      [5.5, [41, 47]],
      [3.5, [43, 23]],
      [1, [41, 17]],
      [6, [55, 42]],
      [5, [16, 95]],
    ],
    [
      [21, 94],
      [20, 96],
    ],
  ),
  broad: crowded(
    box(-60, -900, 140, 400),
    [
      box(20, 48, 44, 50),
      box(23, 49, 23.5, 49.5),
      box(16, 57, 17, 58),
      box(1, 80, 17, 81),
      box(26, 12, 27, 13),
    ],
    [
      [6.5, [24, 0]],
      [4, [26, 7]],
      [3.5, [25, 16]],
      [5.5, [20, 28]],
      [4, [18, 39]],
      [6, [18, 65]],
      [5, [9, 79]],
      [4.5, [0, 99]],
    ],
    [
      [26, 47],
      [38, 57],
    ],
  ),
  // Taller than it's wide, so it's small in a phone's strip, with hazards on and beside where two were measured.
  tall: crowded(
    box(0, 0, 60, 104),
    [
      box(49, 20, 51, 22),
      box(46, 12, 49, 15),
      box(51, 13, 53, 15),
      box(20, 48, 23, 51),
      box(26, 70, 30, 72),
      box(9, 86, 11, 88),
      box(15, 65, 17, 67),
      box(31, 37, 32, 38),
    ],
    [
      [3.5, [26, 30]],
      [3, [33, 54]],
      [3.25, [21, 43]],
      [3, [44, 16]],
    ],
    [
      [9, 50],
      [42, 55],
      [40, 62],
    ],
  ),
  // More in one part of it than there's room for the figures of: two measured beside each other have only letters.
  full: crowded(
    box(0, 0, 60, 104),
    [
      box(8, 34, 10, 36),
      box(25, 51, 27, 53),
      box(33, 62, 35, 64),
      box(52, 56, 54, 58),
      box(5, 59, 7, 61),
      box(46, 64, 48, 66),
      box(17, 68, 19, 70),
      box(30, 48, 32, 50),
      box(11, 48, 13, 50),
    ],
    [
      [1.5, [8, 50]],
      [4, [35, 59]],
      [5, [47, 43]],
      [3, [19, 61]],
      [6, [41, 50]],
      [4.5, [12, 45]],
      [3.5, [38, 48]],
    ],
    [],
  ),
  // Photos where something else is: one under a hazard, two that would hide each other, one where the ice was measured.
  photos: crowded(
    box(0, 0, 200, 100),
    [box(38, 40, 42, 44), box(120, 28, 126, 32)],
    [
      [4, [150, 60]],
      [5, [80, 72]],
    ],
    [
      [40, 42],
      [90, 30],
      [92, 31],
      [150, 60],
    ],
  ),
} as const;
