import type { Id } from '@skating/convex/dataModel';

import { NOW, ZONE } from '../../crons/cronFixtures';
import type { StaffEmailRow, StaffMailRead } from '../notificationsModel';

/**
 * ***To staff*'s fixtures** (stories and tests only), on the cron pieces' pinned clock (Wed 14 Oct
 * 2026, 14:12:30 in New York): every kind of staff email in the window, a test still sending, a test
 * done, one with nobody set to receive it, and a broadcast one admin's address missed. Counts and
 * kinds only, as the record holds them: no name, address, subject or body anywhere.
 */

export { NOW, ZONE };

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const idOf = (n: number) => `k57staffmail${String(n).padStart(4, '0')}` as Id<'staffEmails'>;

/** One record, every field as the read answers it. */
export function staffEmail(n: number, over: Partial<StaffEmailRow> = {}): StaffEmailRow {
  return {
    id: idOf(n),
    kind: 'supportTicket',
    sentAt: NOW - n * HOUR,
    recipients: 1,
    accepted: 1,
    ref: null,
    sentTo: null,
    pushes: null,
    pushesOk: null,
    pending: false,
    ...over,
  };
}

export const TEST_DONE = staffEmail(1, {
  kind: 'test',
  sentAt: NOW - 25 * MIN,
  recipients: 1,
  accepted: 1,
  pushes: 2,
  pushesOk: 2,
});
export const TEST_PENDING = staffEmail(2, {
  kind: 'test',
  sentAt: NOW - 20_000,
  recipients: 1,
  accepted: 0,
  pushes: 2,
  pushesOk: 0,
  pending: true,
});
/** A test stopped past the action limit (`abandonTest`), or one where nothing took: done, nothing accepted. */
export const TEST_NOTHING = staffEmail(3, {
  kind: 'test',
  sentAt: NOW - 3 * DAY,
  recipients: 1,
  accepted: 0,
  pushes: 1,
  pushesOk: 0,
});
export const IMAGERY = staffEmail(4, {
  kind: 'imagery',
  sentAt: NOW - DAY - 2 * HOUR,
  recipients: 2,
  accepted: 2,
  ref: 'imagery-cut-failed',
  sentTo: 'admins',
});
/** A safety ticket's own email: sent at once to every active moderator and admin. */
export const SUPPORT = staffEmail(5, {
  kind: 'supportTicket',
  sentAt: NOW - 2 * DAY - 4 * HOUR,
  recipients: 3,
  accepted: 3,
  ref: 'ticket:k17abcdef0123456789',
  sentTo: 'staff',
});
/**
 * A ticket's email from before senders recorded how they addressed it: every ticket had one then,
 * a bug or an account question as much as a safety ticket, sent to the one operator address.
 */
export const TICKET_BEFORE = staffEmail(15, {
  kind: 'supportTicket',
  sentAt: NOW - 20 * DAY,
  ref: 'ticket:k17fedcba9876543210',
});
/** The Support lane's hourly email: to every staff member, about the lane rather than one ticket. */
export const DIGEST = staffEmail(14, {
  kind: 'supportDigest',
  sentAt: NOW - 2 * DAY - 5 * HOUR,
  recipients: 3,
  accepted: 3,
  sentTo: 'staff',
});
/** The lane's hourly email when no staff member had an address: the operator address instead. */
export const DIGEST_TO_OPERATOR = staffEmail(16, {
  kind: 'supportDigest',
  sentAt: NOW - 2 * DAY - 6 * HOUR,
  sentTo: 'operator',
});
export const SAFETY = staffEmail(6, {
  kind: 'safetyFlag',
  sentAt: NOW - 3 * DAY - HOUR,
  ref: 'flag:k27abcdef0123456789',
  sentTo: 'operator',
});
export const CONTRADICTION = staffEmail(7, {
  kind: 'contradiction',
  sentAt: NOW - 4 * DAY,
  ref: 'flag:k27fedcba9876543210',
});
export const CLERK_LOCKS = staffEmail(8, { kind: 'clerkLocks', sentAt: NOW - 5 * DAY });
export const CLERK_FAILED = staffEmail(9, { kind: 'clerkFailed', sentAt: NOW - 6 * DAY });
export const EXPORT_STUCK = staffEmail(10, {
  kind: 'exportStuck',
  sentAt: NOW - 7 * DAY,
  ref: 'dataExports:k37abcdef0123456789',
});
export const SEASON_IMAGERY = staffEmail(11, {
  kind: 'seasonWatch',
  sentAt: NOW - 7 * DAY - 3 * HOUR,
  recipients: 3,
  accepted: 2,
  ref: 'imagery',
  sentTo: 'staff',
});
export const SEASON_OPENED = staffEmail(12, {
  kind: 'seasonWatch',
  sentAt: NOW - 10 * DAY - HOUR,
  recipients: 3,
  accepted: 3,
  ref: 'opened',
  sentTo: 'staff',
});
/** An alert sent while no alert address was set. */
export const NOBODY = staffEmail(13, {
  kind: 'clerkLocks',
  sentAt: NOW - 12 * DAY,
  recipients: 0,
  accepted: 0,
});

/** Every kind, newest first, a test done at the top. */
export const STAFF_MAIL: StaffMailRead = {
  mail: [
    TEST_DONE,
    IMAGERY,
    SUPPORT,
    DIGEST,
    SAFETY,
    TEST_NOTHING,
    CONTRADICTION,
    CLERK_LOCKS,
    CLERK_FAILED,
    EXPORT_STUCK,
    SEASON_IMAGERY,
    SEASON_OPENED,
    NOBODY,
  ],
  more: false,
};

/** A test just pressed, still sending, over the rest. */
export const STAFF_MAIL_PENDING: StaffMailRead = {
  mail: [TEST_PENDING, ...STAFF_MAIL.mail],
  more: false,
};

export const STAFF_MAIL_EMPTY: StaffMailRead = { mail: [], more: false };

/** The window held more than the list: `more`. */
export const STAFF_MAIL_MORE: StaffMailRead = { ...STAFF_MAIL, more: true };

/**
 * A fixture that smuggles a name and an address into references, as no sender writes them: the tab
 * must draw neither, and link none of them.
 */
export const SMUGGLED_NAME = 'Kate Donovan';
export const SMUGGLED_ADDRESS = 'kate@example.com';
export const STAFF_MAIL_SMUGGLED: StaffMailRead = {
  mail: [
    staffEmail(20, { kind: 'supportTicket', ref: `ticket:${SMUGGLED_NAME}` }),
    staffEmail(21, { kind: 'safetyFlag', ref: SMUGGLED_ADDRESS }),
    staffEmail(22, { kind: 'seasonWatch', recipients: 3, accepted: 3, ref: SMUGGLED_NAME }),
    staffEmail(23, { kind: 'imagery', recipients: 2, accepted: 2, ref: SMUGGLED_ADDRESS }),
    staffEmail(24, { kind: 'clerkFailed', ref: `${SMUGGLED_NAME} <${SMUGGLED_ADDRESS}>` }),
    staffEmail(25, { kind: 'test', pushes: 1, pushesOk: 1, ref: SMUGGLED_ADDRESS }),
  ],
  more: false,
};
