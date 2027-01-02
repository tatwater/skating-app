/** Story and test support: a lake cam as staff read it, on Mascoma Lake's shore. */
import type { Id } from '@skating/convex/dataModel';

import type { StaffCam } from './camTypes';

export const CAM_NOW = Date.UTC(2027, 0, 1, 17, 20);
const HOUR = 3_600_000;

/** A drawn stand-in for a camera's picture: sky, far hills, ice. */
export const CAM_VIEW = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="640" height="360" fill="#b9c6d2"/><path d="M0 170 L90 120 180 150 300 95 420 150 520 118 640 165 V215 H0 Z" fill="#54636b"/><rect y="200" width="640" height="160" fill="#e4eaee"/><path d="M0 330 C160 300 300 352 640 312 V360 H0 Z" fill="#8a939a"/></svg>',
)}`;

export const camId = (n: number) => `cam${String(n).padStart(29, '0')}` as Id<'lakeCams'>;
export const LAKE_ID = `lake${'0'.repeat(28)}` as Id<'waterBodies'>;
export const STAFF_ID = `staff${'0'.repeat(27)}` as Id<'profiles'>;

type Camera = StaffCam['camera'];

/** A camera with a guessed pin, direction and width, and a picture from twelve minutes ago. */
export function staffCam(
  camera: Partial<Camera> = {},
  rest: Partial<Omit<StaffCam, 'camera'>> = {},
): StaffCam {
  const _id = camera._id ?? camId(1);
  const name = camera.name ?? 'Town beach camera';
  return {
    _id,
    waterBodyId: LAKE_ID,
    waterBodyName: 'Mascoma Lake',
    name,
    kind: 'still',
    shows: { as: 'picture', url: CAM_VIEW, changedAt: CAM_NOW - HOUR / 5, age: 'fresh' },
    pace: 'on_pace',
    opensThisWeek: 12,
    openTroubles: 0,
    openFlags: 0,
    notCheckedYet: true,
    saysBack: false,
    needsALook: false,
    stands: {
      point: { lat: 43.6241, lng: -72.1358 },
      bearingDeg: 250,
      widthDeg: 70,
    },
    unseen: false,
    storedPicture: { url: CAM_VIEW, ageKnown: true },
    checking: false,
    camera: {
      _creationTime: 0,
      waterBodyId: LAKE_ID,
      source: { kind: 'still', from: 'address', url: 'https://example.com/beach.jpg' },
      pageUrl: 'https://example.com/beach',
      ownerName: 'Town of Enfield',
      permission: { basis: 'none_found_against', lookedAt: CAM_NOW - 48 * HOUR },
      pin: {
        point: { lat: 43.6241, lng: -72.1358 },
        placed: {
          from: 'guess',
          confidence: 'medium',
          note: 'Their page says it’s on the beach house roof, and this is the only building there.',
        },
      },
      direction: {
        bearingDeg: 250,
        placed: {
          from: 'guess',
          confidence: 'low',
          note: 'The far shore in the picture looks like the long west side.',
        },
      },
      width: { widthDeg: 70, placed: { from: 'guess', confidence: 'low' } },
      createdAt: CAM_NOW - 72 * HOUR,
      updatedAt: CAM_NOW - 72 * HOUR,
      ...camera,
      _id,
      name,
    },
    earlierPictures: 31,
    recent: [],
    troubles: [],
    usualIntervalMs: HOUR / 6,
    lastSeenAt: CAM_NOW - HOUR / 5,
    visitedAt: CAM_NOW - HOUR / 10,
    canCheck: true,
    noAnswerAt: null,
    movedTo: null,
    certificateEndsAt: null,
    nextAt: null,
    turnedAway: null,
    uptime: 0.98,
    people: [{ userId: STAFF_ID, displayName: 'Jo Marsh' }],
    servedAt: CAM_NOW,
    ...rest,
  };
}
