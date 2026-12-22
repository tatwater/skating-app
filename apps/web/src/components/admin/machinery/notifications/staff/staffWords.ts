import type { StaffEmailKind } from '@skating/core';

/**
 * **The words of *To staff* and *Send a test to me*** (B01-8g-2, N5 (a), N6 (b), D389, D390). Counts
 * and kinds only (N2): no word here names a person, an address, a subject line or what an email
 * said. Relaxed and plain; nothing about the ice (D3); no decision numbers on screen.
 */

// ── The list ─────────────────────────────────────────────────────────────────────────────────

/**
 * The list's title: the 30 days ending today (`staffMail`'s window, keyed by the server's UTC days;
 * the rows' times are the viewer's, so only the window's edge is UTC, and it isn't said).
 */
export const LIST_TITLE = 'Last 30 days';
/** The kicker beside it: the order. */
export const LIST_KICKER = 'Newest first';
/** The list's name for a reader. */
export const LIST_LABEL = 'Email to staff, last 30 days';
/** An empty window. */
export const EMPTY = 'Nothing went to staff in the last 30 days';
/** The end tab when the window held more than the list (`more`). */
export const moreThanListed = (n: number) =>
  `The newest ${n.toLocaleString('en-US')} · there were more`;
/** The end tab otherwise. */
export const allListed = (n: number) => `All ${n.toLocaleString('en-US')}`;

/** The read failed: the toast's title (with *Try again*). */
export const READ_FAILED = 'The email to staff didn’t load';

// ── What each email was about ────────────────────────────────────────────────────────────────

/** Each kind's tag, set in caps on the row's chip. */
export const KIND_TAG: Readonly<Record<StaffEmailKind, string>> = {
  supportTicket: 'Alert',
  supportDigest: 'Alert',
  inboundFailed: 'Alert',
  inboundCapped: 'Alert',
  supportImagesCapped: 'Alert',
  supportImagesFull: 'Alert',
  supportImagesNearCap: 'Alert',
  supportImagesNearFull: 'Alert',
  safetyFlag: 'Alert',
  accidentReport: 'Alert',
  contradiction: 'Alert',
  clerkLocks: 'Alert',
  clerkFailed: 'Alert',
  exportStuck: 'Alert',
  analyticsEraseFailed: 'Alert',
  imagery: 'Imagery',
  seasonWatch: 'Ice watch',
  authCodes: 'Alert',
  authSendFailing: 'Alert',
  quotaCeiling: 'Alert',
  test: 'Test',
};

/** Each kind in words: the row's title and the detail's head. */
export const KIND_WORDS: Readonly<Record<StaffEmailKind, string>> = {
  supportTicket: 'Safety ticket',
  supportDigest: 'New in Support',
  inboundFailed: 'An email to support didn’t come in',
  inboundCapped: 'Support set new emails aside',
  // Past tense, as the row is a record: everyone's day cap was filled, or refused an image, so any
  // more are listed on their emails without being kept (kept again once the day's count drops). It
  // can be sent before anything is refused, so it never says one was.
  supportImagesCapped: 'Emailed images reached the day’s limit',
  // The room for kept images was used up, by a kept image or at a refusal: any more are listed on
  // their emails without being kept (kept again once older tickets are erased or the limit is raised).
  supportImagesFull: 'Emailed images ran out of room',
  // A heads-up, images still kept: everyone's day cap, or the room, was near (three-quarters full).
  supportImagesNearCap: 'Emailed images neared the day’s limit',
  supportImagesNearFull: 'Emailed images were running out of room',
  safetyFlag: 'Safety flag',
  accidentReport: 'Accident report',
  contradiction: 'Contradiction pattern',
  clerkLocks: 'Clerk sign-in locks',
  clerkFailed: 'Clerk change needs a hand',
  exportStuck: 'Stuck export bundle',
  analyticsEraseFailed: 'Analytics deletion needs a hand',
  imagery: 'Imagery needs a look',
  seasonWatch: 'Season watch',
  authCodes: 'Many sign-in codes',
  authSendFailing: 'Sign-in codes not sending',
  quotaCeiling: 'A service reached today’s ceiling',
  test: 'Test send',
};

/**
 * The season watch's own four emails (its `ref`), in words. About the watch's monitoring and the
 * weather that moved it, never about the ice itself (D3).
 */
export const SEASON_EMAIL_WORDS: Readonly<Record<string, string>> = {
  opened: 'Ice watch started',
  imagery: 'Time to start imagery',
  winter: 'Winter set in',
  closed: 'Ice watch ended',
};

/** Who an email was meant for, by its sender. */
export const FOUNDER_ADDRESS = 'Founder’s address';
export const EVERY_STAFF = 'Every active staff member';
export const ADMINS = 'Admins';
export const PRESSER = 'Whoever pressed it';

/** Who, as the detail's *People* sub-line says it. */
export const FOUNDER_ADDRESS_SUB = 'The one alert address';
export const EVERY_STAFF_SUB = 'Admins and moderators';
export const ADMINS_SUB = 'Admins only';

/** Nobody was set to receive it (`recipients` 0). */
export const NOBODY = 'Nobody was set to receive it';
/** A one-address alert Resend didn’t take. */
export const NOT_ACCEPTED = 'Not accepted';
/** `accepted` of `recipients`. */
export const ofRecipients = (accepted: number, recipients: number) =>
  `${accepted.toLocaleString('en-US')} of ${recipients.toLocaleString('en-US')}`;

// ── A test ───────────────────────────────────────────────────────────────────────────────────

/** A test whose sends haven't finished. */
export const STILL_SENDING = 'Still sending';
/** A test with nothing accepted (finished, or stopped past the action limit). Plain, not an error. */
export const NOTHING_ACCEPTED = 'Done · nothing was accepted';
/** A test that found no phone and no address by the time it went. */
export const NOWHERE = 'Done · there was nowhere to send it';
/** `n` phones and how many Expo took. */
export const phones = (n: number, ok: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'phone' : 'phones'} · ${ok.toLocaleString('en-US')} ok`;
export const EMAIL_ACCEPTED = 'Email accepted';
export const EMAIL_NOT_ACCEPTED = 'Email not accepted';
export const NO_EMAIL = 'No email';

// ── The detail ───────────────────────────────────────────────────────────────────────────────

export const DETAIL_LABEL = 'Email to staff';
export const SENT = 'Sent';
export const PEOPLE = 'People';
export const SENT_BY = 'Sent by';
export const PUSH = 'Push';
export const EMAIL = 'Email';
export const RESEND = 'Resend';
export const EXPO = 'Expo';
/** Beside *Expo* in the test's *Sent by* (one word to a value: a value of several words wraps). */
export const AND_RESEND = '+\u00a0Resend';
export const ADDRESSES_FROM_CLERK = 'Addresses from Clerk';
export const ALERT_ADDRESS = 'To the alert address';
/** A test goes straight to the transports: never the skaters' queue (D389). */
export const STRAIGHT_FROM_CONSOLE = 'Straight from the console';
export const PHONES_UNIT = 'phones';
export const PHONE_UNIT = 'phone';
export const okCount = (n: number) => `${n.toLocaleString('en-US')} ok`;
export const NO_PHONES = 'No phones signed in';
export const ofUnit = (n: number) => `of ${n.toLocaleString('en-US')}`;
export const ACCEPTED_BY_RESEND = 'Accepted by Resend';
export const NOT_ACCEPTED_BY_RESEND = 'Resend didn’t take it';
export const NO_ADDRESS = 'No address on file';

/** The badge at the head. */
export const BADGE_SENDING = 'Sending';
export const BADGE_NOBODY = 'Nobody to send to';
export const BADGE_NOTHING = 'Nothing accepted';
export const BADGE_SENT = 'Sent';
export const badgeSent = (accepted: number, recipients: number) =>
  `Sent · ${ofRecipients(accepted, recipients)}`;

/** A test still sending, under its tiles. */
export const SENDING_NOTE = 'Still sending. The counts fill in when it’s done.';
/** A test that finished with nothing taken, under its tiles. */
export const NOTHING_NOTE =
  'Nothing was accepted this time. If it stopped partway, it stops showing as sending after half an hour.';

/** Where an email points, as a section and its link. */
export const POINTS_TO = 'Where it points';
/** The link buttons draw their own arrow. */
export const INBOX_LINK = 'Open in the Inbox';
export const SEASONS_LINK = 'Seasons';
export const IMAGERY_LINK = 'Imagery';
export const INBOX_FOR: Readonly<Partial<Record<StaffEmailKind, string>>> = {
  supportTicket: 'The safety ticket it was about.',
  safetyFlag: 'The flag it was about.',
  contradiction: 'The flag it raised.',
};
/**
 * A ticket's own email from before senders recorded how they addressed it: every ticket had one
 * then, whatever its topic, so the row can't say it was a safety ticket.
 */
export const TICKET_BEFORE = 'Support ticket';
export const TICKET_BEFORE_FOR = 'The ticket it was about.';
/** Coined: where the Support lane's hourly email points. */
export const SUPPORT_LANE_FOR = 'The Support lane, where the new messages wait.';
/**
 * Coined: where the alerts about email coming in point (an email set aside, one not fetched, or
 * images past the day's cap or the room for them).
 */
export const INBOUND_LANE_FOR = 'The Support lane, where emailed tickets come in.';
export const SEASONS_FOR = 'The season watch, on the Seasons page.';
export const IMAGERY_FOR = 'This season’s imagery, under Machinery.';
/** A season email that asked for *Start imagery*: its button opens Imagery. */
export const SEASON_IMAGERY_FOR = 'Starting this season’s imagery, under Machinery.';

/** The URL's `mail` names an email the list doesn't hold. */
export const NOT_IN_LIST = 'That email isn’t in the last 30 days.';
export const NOT_IN_LIST_HINT =
  'It may be older, or the link may be wrong. Choose one from the list.';
/** Nothing to show beside an empty list. */
export const NOTHING_OPEN = 'Nothing to show yet';
export const BACK_TO_LIST = 'Back to the list';

// ── Send a test to me ────────────────────────────────────────────────────────────────────────

export const BAR = 'Delivery';
export const SEND_TEST = 'Send a test to me';
export const SEND_TEST_WHAT =
  'Sends a push to your signed-in phones and an email to your address, straight from here. You can send one a minute.';
/** The refusal's title; the server's sentence follows it. */
export const NOT_SENT = 'Test not sent';
/** An accepted press. */
export const SENT_TOAST = 'Test on its way';
export const SENT_TOAST_LINE = 'Check your phone and your email in a moment.';
