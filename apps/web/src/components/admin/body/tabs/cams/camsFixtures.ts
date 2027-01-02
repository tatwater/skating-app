/** Story and test support: Mascoma Lake's cameras, one of each kind staff meet. */
import { CAM_NOW, camId, staffCam } from '../../../cams/camFixtures';
import type { StaffCam } from '../../../cams/camTypes';

const DAY = 86_400_000;
const CHANNEL = 'UC0000000000000000000000';

export const BEACH: StaffCam = staffCam();

export const LIVE: StaffCam = staffCam(
  {
    _id: camId(2),
    name: 'Shaker Hill live',
    source: { kind: 'youtube', channelId: CHANNEL, matchWords: ['lake'] },
    place: 'Above the south shore',
  },
  {
    kind: 'youtube',
    shows: { as: 'video', videoId: 'aaaaaaaaaaa', confirmedAt: CAM_NOW - 600_000 },
    stands: { point: { lat: 43.6102, lng: -72.1221 }, bearingDeg: 300, widthDeg: 60 },
    notCheckedYet: false,
    storedPicture: null,
  },
);

/** Its owner asked for it down, and it's a link now. */
export const DOWN: StaffCam = staffCam(
  {
    _id: camId(3),
    name: 'The lodge',
    ownerNo: {
      how: 'asked',
      at: CAM_NOW - DAY,
      recordedByUserId: BEACH.people[0]?.userId as never,
      note: 'They’d rather people see it on their own site.',
    },
  },
  {
    shows: { as: 'link', url: 'https://example.com/beach' },
    notCheckedYet: false,
    storedPicture: null,
    canCheck: false,
    stands: null,
  },
);

/** A link, hidden since it shows a home. */
export const HIDDEN: StaffCam = staffCam(
  {
    _id: camId(4),
    name: 'West shore porch',
    source: { kind: 'link' },
    hidden: { reason: 'shows_a_home', at: CAM_NOW - 3 * DAY },
  },
  {
    kind: 'link',
    shows: { as: 'hidden' },
    notCheckedYet: false,
    storedPicture: null,
    canCheck: false,
    stands: null,
  },
);

/** A plain link staff can say is off. */
export const LINK: StaffCam = staffCam(
  {
    _id: camId(5),
    name: 'Yacht club',
    source: { kind: 'link' },
    permission: { basis: 'link_only', lookedAt: CAM_NOW - DAY },
  },
  {
    kind: 'link',
    shows: { as: 'link', url: 'https://example.com/beach' },
    notCheckedYet: false,
    storedPicture: null,
    canCheck: false,
  },
);

export const MASCOMA_CAMS: readonly StaffCam[] = [BEACH, LIVE, DOWN, HIDDEN];
