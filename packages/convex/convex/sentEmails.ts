/**
 * **An email a person got, recorded** (B08, D443): the mutation the senders (actions) call once
 * Resend has answered. One row through `lib/sentEmails.ts`, the one writer.
 */

import { SENT_EMAIL_KINDS, SENT_EMAIL_OUTCOMES } from '@skating/core';
import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { recordSentEmail } from './lib/sentEmails';
import { literals } from './lib/validators';

export const record = internalMutation({
  args: {
    kind: literals(SENT_EMAIL_KINDS),
    refCode: v.string(),
    profileId: v.optional(v.id('profiles')),
    sentAt: v.number(),
    outcome: literals(SENT_EMAIL_OUTCOMES),
    resendId: v.optional(v.string()),
  },
  returns: v.union(v.id('sentEmails'), v.null()),
  handler: async (ctx, args) => await recordSentEmail(ctx, args),
});
