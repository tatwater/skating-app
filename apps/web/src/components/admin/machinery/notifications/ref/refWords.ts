import {
  SENT_EMAIL_KEEP_DAYS,
  type SentEmailKind,
  type SentEmailOutcome,
  STAFF_EMAIL_KEEP_DAYS,
} from '@skating/core';

import { TYPE_WORDS } from '../notificationsWords';

/**
 * **The REF box's words** (B08): find one email by the code on its meta line. Kinds, times and
 * what Resend said: no word here names a person, an address, a subject or what an email said.
 * Relaxed and plain; nothing about the ice; no decision numbers on screen.
 */

/** The box's name for a reader, and its placeholder. */
export const BOX_LABEL = 'Find an email by its REF';
export const PLACEHOLDER = 'Find an email by its REF';
export const FIND = 'Find';
export const CLOSE = 'Close';
/** The card's head: the code as read. */
export const refHead = (code: string | null) => (code === null ? 'REF' : `REF ${code}`);
/** The card's name for a reader. */
export const CARD_LABEL = 'The email with that REF';

/** What was typed can't be a REF: said in the card, calmly (it's a search box, not an error). */
export const NOT_A_REF = 'That doesn’t look like a REF';
export const NOT_A_REF_HINT = 'A REF is eight letters and digits, like 4C1D-90AE.';
/** A REF no log holds. */
export const NOT_FOUND = 'No email with that REF';
export const NOT_FOUND_HINT = `Mail to people is kept for ${SENT_EMAIL_KEEP_DAYS} days and mail to staff for ${STAFF_EMAIL_KEEP_DAYS}, so an older one is gone.`;
export const LOOKING = 'Looking';

/** The read failed: the toast's title (with *Try again*). */
export const LOOKUP_FAILED = 'The REF lookup didn’t load';

/** Who the email went to, at the card's head. */
export const TO_A_PERSON = 'To a person';
export const TO_STAFF = 'To staff';

/** The facts. */
export const SENT = 'Sent';
export const OUTCOME = 'Outcome';
export const RESEND_ID = 'Resend';
export const PEOPLE = 'People';

/** What Resend said of a person's email. */
export const OUTCOME_WORDS: Readonly<Record<SentEmailOutcome, string>> = {
  accepted: 'Accepted by Resend',
  rejected: 'Resend turned it down',
  unknown: 'Resend never answered',
};

/** A person's email, by kind: the notification emails as the page names their type. */
export const PERSON_KIND_WORDS: Readonly<Record<SentEmailKind, string>> = {
  nearby_report_digest: `${TYPE_WORDS.nearby_report_digest.title} of nearby reports`,
  activity_detected: TYPE_WORDS.activity_detected.title,
  bounty_request: TYPE_WORDS.bounty_request.title,
  bounty_answered: TYPE_WORDS.bounty_answered.title,
  content_flag_resolved: TYPE_WORDS.content_flag_resolved.title,
  moderator_decision: TYPE_WORDS.moderator_decision.title,
  dataExport: 'Data export',
  terms: 'Copy of the terms',
  supportReply: 'Support reply',
  signInCode: 'Sign-in code',
  signUpCode: 'Sign-up code',
  newAddressCode: 'Code for a new address',
  emailChanged: 'Their email changed',
  accountLocked: 'Sign-in paused',
  groupPost: 'Post shared to a skating group',
  groupReplyCode: 'Code for a group reply address',
  passkeyAdded: 'A passkey added',
  passkeyRemoved: 'A passkey removed',
  signInNoAccount: 'Sign-in, no account for the address',
  signUpExisting: 'Sign-up, the address already has an account',
  invitation: 'Invitation',
  newDeviceSignIn: 'A sign-in from a new device',
};

/** The links. The link buttons draw their own arrow. */
export const OPEN_PERSON = 'Open their page';
export const OPEN_STAFF_MAIL = 'Open in To staff';
/** More than one row held the code (a REF is random, so this is a rare clash). */
export const matchesNote = (n: number) => `${n.toLocaleString('en-US')} emails have this REF`;
