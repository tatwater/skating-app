/** Story and test support: Machinery's Lake cams page, a camera in each state it can be in. */
import { CAM_NOW, CAM_VIEW, camId, STAFF_ID, staffCam } from '../../cams/camFixtures';
import type { StaffCam } from '../../cams/camTypes';
import type { CamsList } from './camsPageModel';

export const NOW = CAM_NOW;
export const ZONE = 'America/New_York';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const placed = { from: 'person' as const, byUserId: STAFF_ID, at: NOW };
const pin = { point: { lat: 44.1876, lng: -73.4338 }, placed };
const looks = (ms: number) => [{ at: NOW - 10 * MINUTE, ok: true, ms }];

/** Answers, and has sent the same picture since breakfast: late by its own clock, amber for skaters. */
export const LATE: StaffCam = staffCam(
  {
    _id: camId(1),
    name: 'Westport Marina, main dock',
    ownerName: 'Westport Marina',
    pin,
    permission: { basis: 'none_found_against', lookedAt: NOW },
  },
  {
    waterBodyName: 'Lake Champlain',
    shows: { as: 'picture', url: CAM_VIEW, changedAt: NOW - 8 * HOUR, age: 'last' },
    pace: 'late',
    needsALook: true,
    notCheckedYet: false,
    openTroubles: 1,
    opensThisWeek: 212,
    usualIntervalMs: 2 * MINUTE,
    lastSeenAt: NOW - 8 * HOUR,
    visitedAt: NOW - 10 * MINUTE,
    uptime: 0.957,
    recent: looks(412),
    troubles: [
      { trouble: 'stuck', startedAt: NOW - 8 * HOUR },
      { trouble: 'dark', startedAt: NOW - 14 * DAY, endedAt: NOW - 14 * DAY + 21 * HOUR },
      { trouble: 'tiny_file', startedAt: NOW - 23 * DAY, endedAt: NOW - 23 * DAY + 6 * HOUR },
    ],
  },
);

const youTube = {
  kind: 'youtube' as const,
  channelId: `UC${'a'.repeat(22)}`,
  matchWords: ['cottages'],
} as unknown as StaffCam['camera']['source'];

/** A stream we can't tell from its channel's others. */
export const UNCLEAR: StaffCam = staffCam(
  { _id: camId(2), name: 'Misty Morning Cottages', source: youTube, pin },
  {
    kind: 'youtube',
    waterBodyName: 'Moosehead Lake',
    shows: { as: 'off', lastSeenAt: NOW - 5 * HOUR },
    storedPicture: null,
    pace: 'unknown',
    needsALook: true,
    opensThisWeek: 148,
    usualIntervalMs: null,
    uptime: null,
    lastSeenAt: NOW - 5 * HOUR,
    troubles: [{ trouble: 'unclear_match', startedAt: NOW - 5 * HOUR }],
  },
);

/** Skaters say it shows a home. */
export const FLAGGED: StaffCam = staffCam(
  { _id: camId(3), name: 'Milton sandbar, US-2', pin },
  {
    waterBodyName: 'Lake Champlain',
    openFlags: 2,
    needsALook: true,
    opensThisWeek: 611,
    recent: looks(880),
  },
);

/** A picture as it should be. */
export const SHOWING: StaffCam = staffCam(
  { _id: camId(4), name: 'Lake Morey Resort', pin },
  {
    waterBodyName: 'Lake Morey',
    shows: { as: 'picture', url: CAM_VIEW, changedAt: NOW - 4 * MINUTE, age: 'fresh' },
    opensThisWeek: 905,
    recent: looks(301),
  },
);

/** A stream that's on. */
export const LIVE: StaffCam = staffCam(
  { _id: camId(5), name: 'Mirror Lake', source: youTube, pin },
  {
    kind: 'youtube',
    waterBodyName: 'Mirror Lake',
    shows: { as: 'video', videoId: 'aaaaaaaaaaa', confirmedAt: NOW - 5 * MINUTE },
    storedPicture: null,
    pace: 'unknown',
    opensThisWeek: 540,
    usualIntervalMs: null,
    uptime: null,
    lastSeenAt: NOW - 5 * MINUTE,
  },
);

/** One we can only link to. */
export const LINK: StaffCam = staffCam(
  {
    _id: camId(6),
    name: 'Point Bay Marina',
    source: { kind: 'link' },
    permission: { basis: 'link_only', lookedAt: NOW - DAY },
  },
  {
    kind: 'link',
    waterBodyName: 'Lake Champlain',
    shows: { as: 'link', url: 'https://example.com/beach' },
    storedPicture: null,
    pace: 'unknown',
    opensThisWeek: 166,
    usualIntervalMs: null,
    uptime: null,
    lastSeenAt: null,
    visitedAt: null,
    canCheck: false,
  },
);

/** Off since June. */
export const OFF: StaffCam = staffCam(
  { _id: camId(7), name: 'Schoodic Lake, north end' },
  {
    waterBodyName: 'Schoodic Lake',
    shows: { as: 'off', lastSeenAt: Date.UTC(2026, 5, 23, 15) },
    storedPicture: null,
    pace: 'unknown',
    opensThisWeek: 1,
    uptime: 0,
    lastSeenAt: Date.UTC(2026, 5, 23, 15),
    recent: [{ at: NOW - 10 * MINUTE, ok: false, why: 'no_answer' }],
    troubles: [{ trouble: 'dark', startedAt: Date.UTC(2026, 5, 23, 16) }],
  },
);

/** Its owner asked, so it's down; skaters get the link. */
export const DOWN: StaffCam = staffCam(
  {
    _id: camId(8),
    name: 'Goodnow Mountain',
    ownerNo: { how: 'asked', at: NOW - DAY, recordedByUserId: STAFF_ID },
  },
  {
    waterBodyName: 'Rich Lake',
    shows: { as: 'link', url: 'https://example.com/beach' },
    storedPicture: null,
    pace: 'unknown',
    opensThisWeek: 8,
    usualIntervalMs: null,
    uptime: null,
    visitedAt: null,
    canCheck: false,
  },
);

/** Just added, and nobody has looked. */
export const NEW: StaffCam = staffCam(
  { _id: camId(9), name: 'Keeler Bay', permission: undefined },
  {
    waterBodyName: null,
    waterBodyId: null,
    shows: { as: 'hidden' },
    storedPicture: null,
    pace: 'unknown',
    opensThisWeek: 0,
    usualIntervalMs: null,
    uptime: null,
    lastSeenAt: null,
    visitedAt: null,
    canCheck: false,
  },
);

export const CAMS: readonly StaffCam[] = [
  LATE,
  UNCLEAR,
  FLAGGED,
  SHOWING,
  LIVE,
  LINK,
  OFF,
  DOWN,
  NEW,
];

export const listOf = (cams: readonly StaffCam[], rest: Partial<CamsList> = {}): CamsList => ({
  cams: [...cams],
  counts: { showing: 0, live: 0, fresh: 0, off: 0, notCheckedYet: 0 },
  youTubeSearchesToday: 17,
  servedAt: NOW,
  ...rest,
});
