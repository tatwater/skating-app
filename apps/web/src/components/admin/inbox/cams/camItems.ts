/** Story and test support: the Inbox's items about a lake cam, in the handlers' own fixtures. */
import type { Id } from '@skating/convex/dataModel';

import { CAM_VIEW, LAKE_ID, STAFF_ID, staffCam } from '../../cams/camFixtures';
import type { StaffCam } from '../../cams/camTypes';
import { BOARD_NOW, MOREY, SAFETY_ITEM, SARAH_FLAG } from '../handlers/Flag/flagFixtures';
import type { FlagItem, FlagMember } from '../handlers/Flag/flagTypes';
import { inbound, ROB_APPEAL, SAM_EMAILED } from '../handlers/Ticket/ticketFixtures';
import type { TicketItem } from '../handlers/Ticket/ticketModel';

const MINUTE = 60_000;
const OWNER_ADDRESS = 'pat@lakemoreyresort.example';

/** The resort's picture, at the Inbox boards' clock. */
export const MOREY_CAM: StaffCam = staffCam(
  {
    name: 'Lake Morey Resort',
    pageUrl: 'https://www.lakemoreyresort.example/webcam',
    ownerName: 'Lake Morey Resort',
  },
  {
    waterBodyName: 'Lake Morey',
    shows: { as: 'picture', url: CAM_VIEW, changedAt: BOARD_NOW - 3 * MINUTE, age: 'fresh' },
    usualIntervalMs: 5 * MINUTE,
    recent: [{ at: BOARD_NOW - 3 * MINUTE, ok: true, ms: 300 }],
    servedAt: BOARD_NOW,
  },
);

const ownerNo = { recordedByUserId: STAFF_ID, at: BOARD_NOW, how: 'asked' as const };
export const MOREY_DOWN: StaffCam = {
  ...MOREY_CAM,
  shows: { as: 'link', url: 'https://www.lakemoreyresort.example/webcam' },
  camera: { ...MOREY_CAM.camera, ownerNo },
};
export const MOREY_HIDDEN: StaffCam = {
  ...MOREY_CAM,
  shows: { as: 'hidden' },
  camera: {
    ...MOREY_CAM.camera,
    hidden: { byUserId: STAFF_ID, at: BOARD_NOW, reason: 'shows_a_home' },
  },
};

const ASK =
  'Hi, I run the webcam on the boathouse. Please take it off your app. People are parking in our lot because of it.';

/** An owner who used *It's my camera* in the app, and asked to be answered at work. */
export const OWNER_IN_APP = {
  ...ROB_APPEAL,
  itemId: 'i_ticket_owner_app' as Id<'inboxItems'>,
  // As dev and production are set.
  answersByEmail: true,
  facet: 'other',
  ticket: {
    ...ROB_APPEAL.ticket,
    ticketId: 'tk_owner_app' as Id<'supportTickets'>,
    category: 'other',
    body: ASK,
    camera: { cameraId: MOREY_CAM._id, wants: 'link_only' },
    replyTo: OWNER_ADDRESS,
  },
  messages: [],
  messageCount: 0,
  related: { flags: [], capped: false },
} as TicketItem;

export const OWNER_WANTS_NOTHING = {
  ...OWNER_IN_APP,
  itemId: 'i_ticket_owner_nothing' as Id<'inboxItems'>,
  ticket: {
    ...OWNER_IN_APP.ticket,
    ticketId: 'tk_owner_nothing' as Id<'supportTickets'>,
    camera: { cameraId: MOREY_CAM._id, wants: 'nothing' },
  },
} as TicketItem;

/** One who emailed, before staff have said which camera it is. */
export const OWNER_EMAILED = {
  ...SAM_EMAILED,
  itemId: 'i_ticket_owner_email' as Id<'inboxItems'>,
  ticket: {
    ...SAM_EMAILED.ticket,
    ticketId: 'tk_owner_email' as Id<'supportTickets'>,
    body: ASK,
    email: {
      ...SAM_EMAILED.ticket.email,
      fromEmail: OWNER_ADDRESS,
      fromName: 'Pat Hale',
      subject: 'Our webcam',
      account: null,
    },
    newAnswerAt: null,
  },
  messages: [
    inbound('owner', SAM_EMAILED.ticket.createdAt, ASK, {
      fromEmail: OWNER_ADDRESS,
      opening: true,
      via: null,
      sender: 'unknown',
    }),
  ],
  messageCount: 1,
  matchedPerson: null,
} as TicketItem;

/** The same, its camera picked. */
export const OWNER_EMAILED_PICKED = {
  ...OWNER_EMAILED,
  ticket: { ...OWNER_EMAILED.ticket, camera: { cameraId: MOREY_CAM._id, wants: null } },
} as TicketItem;

const flag = (n: number, reason: FlagMember['reason'], note: string): FlagMember => ({
  ...SARAH_FLAG,
  flagId: `f_cam_${n}` as Id<'contentFlags'>,
  reason,
  note,
});

const cameraItem = (itemId: string, lane: FlagItem['lane'], flags: FlagMember[]) =>
  ({
    ...SAFETY_ITEM,
    itemId: itemId as Id<'inboxItems'>,
    lane,
    facet: 'reports',
    can: { dismiss: null, fixed: null },
    memberCount: flags.length,
    target: {
      targetType: 'lakeCam',
      targetId: MOREY_CAM._id,
      exists: true,
      summary: MOREY_CAM.name,
      moderationStatus: null,
      withdrawnAt: null,
      withdrawal: null,
      camera: {
        cameraId: MOREY_CAM._id,
        name: MOREY_CAM.name,
        body: { ...MOREY, waterBodyId: LAKE_ID },
      },
    },
    flags,
    author: null,
  }) as FlagItem;

export const HOME_FLAG = cameraItem('i_cam_home', 'safety', [
  flag(1, 'shows_a_home', 'You can see into the kitchen of the white house on the left.'),
]);
export const PLACE_FLAGS = cameraItem('i_cam_place', 'contentFlags', [
  flag(2, 'wrong_place', 'It’s on the boathouse, not the beach.'),
  flag(3, 'points_another_way', 'It looks north.'),
  flag(4, 'not_this_lake', 'That’s Lake Fairlee.'),
]);

/** One we only link to, marked off. */
export const MOREY_OFF: StaffCam = {
  ...MOREY_CAM,
  kind: 'link',
  canCheck: false,
  storedPicture: null,
  lastSeenAt: null,
  shows: { as: 'off', lastSeenAt: null },
  camera: { ...MOREY_CAM.camera, source: { kind: 'link' }, saidOff: { at: BOARD_NOW } },
};
export const BACK_FLAG = cameraItem('i_cam_back', 'contentFlags', [
  flag(5, 'its_back', 'I could see the dock on it this morning.'),
]);
