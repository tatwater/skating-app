/**
 * **The send log's one writer** (B08, D443): `sentEmails`, one row per email a person got — its
 * kind, its REF, the profile it went to, when, what Resend said and Resend's id. Never a body, a
 * subject or an address.
 */

import {
  EMAIL_REF_PATTERN,
  SENT_EMAIL_KEEP_DAYS,
  SENT_EMAIL_OUTCOMES,
  type SentEmailKind,
  type SentEmailOutcome,
} from '@skating/core';
import { v } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import type { SendOutcome } from './resend';
import { literals } from './validators';

const DAY_MS = 86_400_000;

export type SentEmailFacts = {
  kind: SentEmailKind;
  refCode: string;
  profileId?: Id<'profiles'>;
  sentAt: number;
  outcome: SentEmailOutcome;
  resendId?: string;
};

/**
 * A send as an action hands it to the mutation that writes its row: the REF and what Resend said
 * (`sentOutcomeOf`). The kind, profile and time are the writer's.
 */
export const sentSend = v.object({
  refCode: v.string(),
  outcome: literals(SENT_EMAIL_OUTCOMES),
  resendId: v.optional(v.string()),
});

/** A transport outcome as the row files it. */
export function sentOutcomeOf(outcome: SendOutcome): {
  outcome: SentEmailOutcome;
  resendId?: string;
} {
  if (outcome.kind === 'accepted') {
    return outcome.id !== undefined
      ? { outcome: 'accepted', resendId: outcome.id }
      : { outcome: 'accepted' };
  }
  return { outcome: outcome.kind };
}

export async function recordSentEmail(
  ctx: MutationCtx,
  facts: SentEmailFacts,
): Promise<Id<'sentEmails'> | null> {
  // A code that isn't one would be a row nobody can find: refused, and said so in the log.
  if (!EMAIL_REF_PATTERN.test(facts.refCode)) {
    console.warn(`sentEmails: not recorded (${facts.kind}): the REF is not one`);
    return null;
  }
  return await ctx.db.insert('sentEmails', {
    kind: facts.kind,
    refCode: facts.refCode,
    ...(facts.profileId !== undefined ? { profileId: facts.profileId } : {}),
    sentAt: facts.sentAt,
    outcome: facts.outcome,
    ...(facts.resendId !== undefined ? { resendId: facts.resendId.slice(0, 100) } : {}),
    keepUntil: facts.sentAt + SENT_EMAIL_KEEP_DAYS * DAY_MS,
  });
}
