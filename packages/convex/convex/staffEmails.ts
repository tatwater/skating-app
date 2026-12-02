/**
 * **A staff email, recorded** (B01-8g-2, N6 (b)): the mutation the staff-mail senders (actions) call
 * once Resend has answered — `operatorAlerts.send` (support tickets, safety flags, the contradiction
 * pattern, Clerk's alerts, a stuck export) and `operatorAlerts.broadcastToStaff` (the season watch's
 * emails, the live imagery alert). One row through `lib/staffEmails.ts`, the one writer: kind, time,
 * how many staff, how many accepted, a reference. Never a body or an address.
 */

import { STAFF_EMAIL_KINDS } from '@skating/core';
import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { recordStaffEmail } from './lib/staffEmails';
import { literals } from './lib/validators';

export const record = internalMutation({
  args: {
    kind: literals(STAFF_EMAIL_KINDS),
    sentAt: v.number(),
    recipients: v.number(),
    accepted: v.number(),
    ref: v.optional(v.string()),
  },
  returns: v.id('staffEmails'),
  handler: async (ctx, args) => await recordStaffEmail(ctx, args),
});
