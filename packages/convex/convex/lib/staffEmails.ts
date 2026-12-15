/**
 * **The staff mail record's one writer** (B01-8g-2, N6 (b)): `staffEmails`, one row per staff email
 * — its kind, when, how many staff it was meant for, how many Resend accepted, and a reference. Never
 * a body, an address, a name or a subject line: the *To staff* tab answers *did it go, to how many*,
 * not *what did it say to whom*.
 *
 * Called from `staffEmails.record` (the senders are actions: `operatorAlerts.send` and
 * `operatorAlerts.broadcastToStaff` call it after Resend answers) and from *Send a test to me*
 * (`machineryNotifications.sendTest`, which inserts its row at the press so the one-a-minute rule
 * holds for two presses at once).
 */

import {
  EMAIL_REF_PATTERN,
  STAFF_EMAIL_KEEP_DAYS,
  type StaffEmailKind,
  type StaffEmailSentTo,
} from '@skating/core';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

const DAY_MS = 86_400_000;
/** A reference's length, at most: an Inbox item key or a season email's kind. */
export const STAFF_EMAIL_REF_MAX = 120;

/** One staff email's facts, as the sender knows them after Resend answered. */
export type StaffEmailFacts = {
  kind: StaffEmailKind;
  sentAt: number;
  recipients: number;
  accepted: number;
  ref?: string;
  /** How it was addressed; never on a test send. */
  sentTo?: StaffEmailSentTo;
  pushes?: number;
  pushesOk?: number;
  pending?: boolean;
  /** A test send's presser (`kind: 'test'` only): the one-a-minute rule reads their own last press. */
  pressedBy?: Id<'profiles'>;
  /** The email's REF (B08, D443): kept only when it is one (core's `EMAIL_REF_PATTERN`). */
  refCode?: string;
};

/** A count made storable: whole, at least zero (the test send's finish patches through it too). */
export const staffEmailCount = (n: number): number =>
  Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
const count = staffEmailCount;

/** Insert one staff email's record; counts made whole, the reference trimmed. */
export async function recordStaffEmail(
  ctx: MutationCtx,
  facts: StaffEmailFacts,
): Promise<Id<'staffEmails'>> {
  const ref = facts.ref?.trim().slice(0, STAFF_EMAIL_REF_MAX);
  return await ctx.db.insert('staffEmails', {
    kind: facts.kind,
    sentAt: facts.sentAt,
    recipients: count(facts.recipients),
    accepted: count(facts.accepted),
    ...(ref !== undefined && ref.length > 0 ? { ref } : {}),
    ...(facts.sentTo !== undefined ? { sentTo: facts.sentTo } : {}),
    ...(facts.pushes !== undefined ? { pushes: count(facts.pushes) } : {}),
    ...(facts.pushesOk !== undefined ? { pushesOk: count(facts.pushesOk) } : {}),
    ...(facts.pending === true ? { pending: true } : {}),
    ...(facts.kind === 'test' && facts.pressedBy !== undefined
      ? { pressedBy: facts.pressedBy }
      : {}),
    ...(facts.refCode !== undefined && EMAIL_REF_PATTERN.test(facts.refCode)
      ? { refCode: facts.refCode }
      : {}),
    keepUntil: facts.sentAt + STAFF_EMAIL_KEEP_DAYS * DAY_MS,
  });
}
