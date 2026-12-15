/**
 * **Sign-in and account emails, the claim and the record** (B08, D444). The webhook
 * (`lib/authEmailRoute`) claims each email Clerk asks for here before it sends — once per Clerk
 * email id, inside the hourly marks — and records what Resend said after. The send itself happens in
 * the webhook, so a code reaches the inbox without waiting on the scheduler; the code never passes
 * through here, and nothing here stores an address or an IP (`authEmails` keeps digests).
 */

import { type AuthEmailKind, mintRefCode } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { AUTH_EMAIL_SETTINGS, CODE_KIND, CODE_KINDS, codePurpose, HOUR_MS } from './lib/authEmail';
import { recordSentEmail, sentSend } from './lib/sentEmails';
import { authCodesAlert } from './lib/staffAlerts';

/** How long a claim may sit `sending` before a retry of the same email may take it over. */
export const SENDING_STALE_MS = 60_000;

/** What the claim answers: send it (as this kind, with this REF), or don't, and why. */
export type AuthClaim =
  | {
      go: true;
      rowId: Id<'authEmails'>;
      kind: AuthEmailKind;
      refCode: string;
      timeZone?: string;
    }
  | { go: false; why: 'repeat' | 'inbox' | 'network' };

/**
 * **Claim one email Clerk asked for.** The same Clerk email id again (Clerk retries until it hears a
 * 2xx) answers `repeat` while the first is sent, sending or dropped — and is taken over when the first
 * failed or stalled, under the same REF, so Resend's idempotency key (the email id) keeps it to one.
 *
 * A code is counted before it is claimed: past `inboxCodesPerHour` to its inbox, or (a sign-up code)
 * past `networkSignUpsPerHour` from its network, it is filed `dropped` and not sent. Every code —
 * dropped too — counts toward the next, so a flood keeps the inbox quiet rather than reopening it.
 * The one that brings the hour's codes to `alertCodesPerHour` mails the operator. Each claim then
 * clears a few rows past their two days.
 */
export const claim = internalMutation({
  args: {
    clerkEmailId: v.string(),
    slug: v.union(
      v.literal('verification_code'),
      v.literal('primary_email_address_changed'),
      v.literal('account_locked'),
    ),
    clerkUserId: v.union(v.string(), v.null()),
    /** The address, to tell a new address's code from a sign-in's; never stored. */
    to: v.string(),
    toKey: v.string(),
    networkKey: v.union(v.string(), v.null()),
    createdAt: v.number(),
  },
  handler: async (ctx, args): Promise<AuthClaim> => {
    const now = Date.now();
    const profile =
      args.clerkUserId === null
        ? null
        : await ctx.db
            .query('profiles')
            .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', args.clerkUserId as string))
            .first();
    const timeZone = profile?.timezone !== undefined ? { timeZone: profile.timezone } : {};

    const earlier = await ctx.db
      .query('authEmails')
      .withIndex('by_clerk_email_id', (q) => q.eq('clerkEmailId', args.clerkEmailId))
      .first();
    if (earlier !== null) {
      const stalled = earlier.status === 'sending' && now - earlier.createdAt > SENDING_STALE_MS;
      if (earlier.status !== 'failed' && !stalled) return { go: false, why: 'repeat' };
      const refCode = earlier.refCode ?? mintRefCode();
      await ctx.db.patch(earlier._id, { status: 'sending', refCode });
      return { go: true, rowId: earlier._id, kind: earlier.kind, refCode, ...timeZone };
    }

    const kind: AuthEmailKind =
      args.slug === 'verification_code'
        ? CODE_KIND[
            codePurpose({
              clerkUserId: args.clerkUserId,
              to: args.to,
              profileEmail: profile?.email,
            })
          ]
        : args.slug === 'primary_email_address_changed'
          ? 'emailChanged'
          : 'accountLocked';
    const hourAgo = now - HOUR_MS;
    const S = AUTH_EMAIL_SETTINGS;
    let dropped: 'inbox' | 'network' | undefined;
    if (CODE_KINDS.has(kind)) {
      const toInbox = await ctx.db
        .query('authEmails')
        .withIndex('by_to_key', (q) => q.eq('toKey', args.toKey).gte('createdAt', hourAgo))
        .take(S.inboxCodesPerHour + 4);
      if (toInbox.filter((r) => CODE_KINDS.has(r.kind)).length >= S.inboxCodesPerHour) {
        dropped = 'inbox';
      } else if (kind === 'signUpCode' && args.networkKey !== null) {
        const networkKey = args.networkKey;
        const fromNetwork = await ctx.db
          .query('authEmails')
          .withIndex('by_ip_key', (q) => q.eq('ipKey', networkKey).gte('createdAt', hourAgo))
          .take(S.networkSignUpsPerHour);
        if (fromNetwork.length >= S.networkSignUpsPerHour) dropped = 'network';
      }
      await alertAtTheMark(ctx, hourAgo, now);
    }

    const refCode = mintRefCode();
    const rowId = await ctx.db.insert('authEmails', {
      clerkEmailId: args.clerkEmailId,
      kind,
      toKey: args.toKey,
      ...(kind === 'signUpCode' && args.networkKey !== null ? { ipKey: args.networkKey } : {}),
      createdAt: now,
      status: dropped !== undefined ? 'dropped' : 'sending',
      ...(dropped !== undefined ? { dropped } : { refCode }),
    });
    await pruneOld(ctx, now);
    if (dropped !== undefined) return { go: false, why: dropped };
    return { go: true, rowId, kind, refCode, ...timeZone };
  },
});

/**
 * The operator hears once as the hour's codes reach the mark: the claim whose code is the mark's
 * own. Counted over the codes before this one, at most the mark's worth read.
 */
async function alertAtTheMark(ctx: MutationCtx, hourAgo: number, now: number): Promise<void> {
  const mark = AUTH_EMAIL_SETTINGS.alertCodesPerHour;
  const recent = await ctx.db
    .query('authEmails')
    .withIndex('by_created', (q) => q.gte('createdAt', hourAgo))
    .take(mark + 8);
  const codes = recent.filter((r) => CODE_KINDS.has(r.kind)).length;
  if (codes !== mark - 1) return;
  await ctx.scheduler.runAfter(0, internal.operatorAlerts.send, {
    hud: authCodesAlert({ count: mark, at: now }),
    kind: 'authCodes',
  });
}

/** A few rows past their keep, cleared by each claim: the table never outgrows two days of codes. */
async function pruneOld(ctx: MutationCtx, now: number): Promise<void> {
  const old: Doc<'authEmails'>[] = await ctx.db
    .query('authEmails')
    .withIndex('by_created', (q) => q.lt('createdAt', now - AUTH_EMAIL_SETTINGS.keepMs))
    .take(AUTH_EMAIL_SETTINGS.prunePerClaim);
  for (const row of old) await ctx.db.delete(row._id);
}

/**
 * **What Resend said**, onto the claim and the send log: `sent` or `failed` (a failed one may be
 * taken over by Clerk's retry), and the person's send-log row — the account's profile when it has
 * one, none for a sign-up.
 */
export const settle = internalMutation({
  args: {
    rowId: v.id('authEmails'),
    clerkUserId: v.union(v.string(), v.null()),
    sent: sentSend,
  },
  handler: async (ctx, { rowId, clerkUserId, sent }): Promise<void> => {
    const row = await ctx.db.get(rowId);
    if (row === null) return;
    await ctx.db.patch(rowId, { status: sent.outcome === 'accepted' ? 'sent' : 'failed' });
    const profile =
      clerkUserId === null
        ? null
        : await ctx.db
            .query('profiles')
            .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', clerkUserId))
            .first();
    await recordSentEmail(ctx, {
      kind: row.kind,
      ...sent,
      ...(profile !== null ? { profileId: profile._id } : {}),
      sentAt: Date.now(),
    });
  },
});
