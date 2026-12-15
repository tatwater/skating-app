/**
 * **A staff email, recorded** (B01-8g-2, N6 (b)): the mutation the staff-mail senders (actions) call
 * once Resend has answered — `operatorAlerts.send` (support tickets, safety flags, the contradiction
 * pattern, Clerk's alerts, a stuck export) and `operatorAlerts.broadcastToStaff` (the season watch's
 * emails, the live imagery alert). One row through `lib/staffEmails.ts`, the one writer: kind, time,
 * how many staff, how many accepted, a reference, and how it was addressed (the operator address,
 * every staff member, or admins). Never a body or an address.
 */

import { STAFF_EMAIL_KINDS, STAFF_EMAIL_SENT_TO } from '@skating/core';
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
    // Optional so a send scheduled before the deploy still records (it reads by its kind's sender).
    sentTo: v.optional(literals(STAFF_EMAIL_SENT_TO)),
    // The email's REF (B08, D443); optional so a send scheduled before the deploy still records.
    refCode: v.optional(v.string()),
  },
  returns: v.id('staffEmails'),
  handler: async (ctx, args) => await recordStaffEmail(ctx, args),
});
