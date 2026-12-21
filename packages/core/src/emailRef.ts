/**
 * **An email's REF** (D443): the short code on every email's meta line, sent to Resend as a tag and
 * kept on its send-log row (`sentEmails` for mail a person gets, `staffEmails` for staff mail), so a
 * forwarded email or a screenshot of one finds its row in the console.
 *
 * Eight hex digits in two groups, `4C1D-90AE`: random, minted before the email is rendered (the
 * render needs it, and the row is written after Resend answers). 2³² codes against a few thousand
 * emails a season, so a clash is a curiosity, not a fault; the lookup answers every row that holds
 * the code.
 */

/** The form a REF is stored and shown in. */
export const EMAIL_REF_PATTERN = /^[0-9A-F]{4}-[0-9A-F]{4}$/;

/** Four random bytes as a REF. */
export function refCodeOf(bytes: ArrayLike<number>): string {
  if (bytes.length < 4) throw new Error('A REF takes four bytes');
  const hex = Array.from({ length: 4 }, (_, i) =>
    ((bytes[i] ?? 0) & 0xff).toString(16).padStart(2, '0'),
  )
    .join('')
    .toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4)}`;
}

/** A fresh REF, from the runtime's own random source. */
export function mintRefCode(): string {
  return refCodeOf(crypto.getRandomValues(new Uint8Array(4)));
}

/**
 * What a person typed into the console's REF box, as a REF — or `null` if it can't be one. Case,
 * spaces, a missing dash and a leading "REF" are forgiven: it is read off an email, often by hand.
 */
export function normalizeRefCode(input: string): string | null {
  const bare = input
    .trim()
    .toUpperCase()
    .replace(/^REF[\s:#]*/, '')
    .replace(/[\s-]/g, '');
  if (!/^[0-9A-F]{8}$/.test(bare)) return null;
  return `${bare.slice(0, 4)}-${bare.slice(4)}`;
}

/**
 * **The sign-in and account emails** (B08, D444, D479), each a send-log kind: the three codes Clerk's
 * one `verification_code` template stands for, the old address's word that the email changed, the
 * pause after too many wrong codes, a passkey added or removed, the two notices Clerk sends in a
 * code's place when an address has no account or already has one, an invitation, and a sign-in from
 * a new device.
 */
export const AUTH_EMAIL_KINDS = [
  'signInCode',
  'signUpCode',
  'newAddressCode',
  // The code that confirms a group reply address (B08-3b): Clerk's new-address code, asked for by
  // the group reply setting rather than a change of sign-in address.
  'groupReplyCode',
  'emailChanged',
  'accountLocked',
  // D479: the rest of Clerk's emails that can reach a skater.
  'passkeyAdded',
  'passkeyRemoved',
  'signInNoAccount',
  'signUpExisting',
  'invitation',
  // D480: a sign-in from a device the account hadn't been used on.
  'newDeviceSignIn',
] as const;
export type AuthEmailKind = (typeof AUTH_EMAIL_KINDS)[number];

/**
 * The kinds of mail a person gets, as their send-log rows file them: the six notification emails by
 * their type, then each of the others. Staff mail is `STAFF_EMAIL_KINDS`' (`notificationsPage.ts`).
 */
export const SENT_EMAIL_KINDS = [
  'nearby_report_digest',
  'activity_detected',
  'bounty_request',
  'bounty_answered',
  'content_flag_resolved',
  'moderator_decision',
  'dataExport',
  'terms',
  'supportReply',
  // A post shared to a skating group (B08-3b): filed under its author, since a group has no profile.
  'groupPost',
  // Sign-in and account emails (B08, D444): Clerk asks, we send.
  ...AUTH_EMAIL_KINDS,
] as const;
export type SentEmailKind = (typeof SENT_EMAIL_KINDS)[number];

/** What became of one send, as the row records it (`lib/resend`'s outcome, by its kind). */
export const SENT_EMAIL_OUTCOMES = ['accepted', 'rejected', 'unknown'] as const;
export type SentEmailOutcome = (typeof SENT_EMAIL_OUTCOMES)[number];

/**
 * How long a person's send-log row is kept: a season's support question ("I never got the email")
 * usually comes within weeks, and the row holds no body and no address.
 */
export const SENT_EMAIL_KEEP_DAYS = 90;
