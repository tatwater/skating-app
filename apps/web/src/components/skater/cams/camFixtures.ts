import type { Id } from '@skating/convex/dataModel';
import { BOARD_NOON } from '@/test/boardNow';
import { MASCOMA_RINGS } from '../map/mapStoryData';
import type { EarlierPicture } from './useDayBack';
import type { LakeCamList, LakeCamView } from './useLakeCams';

/**
 * Lake cams for the stories and the tests (nothing in the app imports it). The lake is real; the
 * cameras and their owners are invented. "Now" is noon on the boards' day.
 */

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A stand-in for a camera's picture: 16 by 9, a shore and some sky. */
export const PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="#8fb3cf"/><path d="M0 330 L260 250 L520 320 L820 230 L1280 330 V400 H0Z" fill="#4f5f55"/><rect y="400" width="1280" height="320" fill="#b9c6cf"/></svg>',
)}`;

/** The same view after dark. */
export const DARK_PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="#0b0e12"/><path d="M0 330 L260 250 L520 320 L820 230 L1280 330 V400 H0Z" fill="#050607"/><rect y="400" width="1280" height="320" fill="#12161b"/><circle cx="910" cy="340" r="5" fill="#d9b56a"/></svg>',
)}`;

/** 7:14 PM at the lake on the boards' day: dark there, whatever zone the reader is in. */
export const EVENING = Date.UTC(2027, 0, 17, 0, 14);
/** A day of a camera that changes each hour, with a gap in the night. Its newest is from 7 PM. */
export const EARLIER: EarlierPicture[] = Array.from({ length: 23 }, (_, i) => ({
  _id: `hour${i}` as EarlierPicture['_id'],
  changedAt: EVENING - 14 * MINUTE - (23 - i) * HOUR,
  gotAt: EVENING - 13 * MINUTE - (23 - i) * HOUR,
})).filter((_, i) => i < 8 || i > 10);
export const DARK = (): LakeCamView =>
  camera({
    gotAt: EVENING - 13 * MINUTE,
    shows: { ...changed(0), url: DARK_PICTURE, changedAt: EVENING - 14 * MINUTE } as never,
  });

const LAKE = 'mascoma' as Id<'waterBodies'>;

export const OUTLINE = {
  type: 'Polygon' as const,
  coordinates: MASCOMA_RINGS.map((ring) => ring.map(([lng, lat]) => [lng, lat])),
};

export function camera(
  over: Partial<Omit<LakeCamView, '_id'>> & { _id?: string } = {},
): LakeCamView {
  return {
    waterBodyId: LAKE,
    name: 'Shaker Landing',
    place: 'Enfield, NH',
    kind: 'picture',
    ownerName: 'Shaker Landing',
    credit: null,
    pageUrl: 'https://www.shakerlanding.example/webcam',
    pin: { lat: 43.6211, lng: -72.1457 },
    facing: { bearingDeg: 60, widthDeg: 55 },
    checked: true,
    gotAt: null,
    shows: changed(4 * MINUTE),
    ...over,
    _id: (over._id ?? 'cam1') as Id<'lakeCams'>,
  } as LakeCamView;
}

/** A picture that changed this long ago, as the server would have answered then: it's the page that ages it. */
export const changed = (ago: number): LakeCamView['shows'] => ({
  as: 'picture',
  url: PICTURE,
  changedAt: BOARD_NOON - ago,
  age: 'fresh',
});

export const STILL = camera();
export const LAST = camera({ shows: changed(7 * HOUR) });
export const OLD = camera({ shows: changed(27 * HOUR) });
export const LIVE = camera({
  _id: 'cam2',
  name: 'Sunset Cam',
  kind: 'youtube',
  ownerName: 'North Dock Marina',
  credit: 'North Dock Marina, on YouTube',
  pageUrl: 'https://northdock.example/',
  pin: { lat: 43.6389, lng: -72.1606 },
  facing: { bearingDeg: 150, widthDeg: 60 },
  shows: { as: 'video', videoId: 'abcdefghijk', confirmedAt: BOARD_NOON - 3 * MINUTE },
});
export const LINKED = camera({
  _id: 'cam3',
  name: 'The Trading Post',
  kind: 'link',
  checked: false,
  ownerName: null,
  pageUrl: 'https://tradingpost.example/cam',
  pin: { lat: 43.6075, lng: -72.1214 },
  facing: null,
  shows: { as: 'link', url: 'https://tradingpost.example/cam' },
});
export const OFF = camera({
  _id: 'cam4',
  name: 'Town Beach',
  ownerName: 'Town of Enfield',
  pin: null,
  facing: null,
  shows: { as: 'off', lastSeenAt: BOARD_NOON - 19 * DAY },
});
export const ROAD = camera({
  _id: 'cam5',
  name: 'Route 4 bridge, looking east over the narrows',
  ownerName: 'State road cameras',
  credit: 'Road camera pictures come from the state’s travel service and may be delayed.',
  shows: changed(12 * MINUTE),
});

export const MANY: LakeCamView[] = [STILL, LIVE, LINKED, ROAD, OFF];

export const listOf = (cams: readonly LakeCamView[], servedAt = BOARD_NOON): LakeCamList => ({
  cams: [...cams],
  servedAt,
});
