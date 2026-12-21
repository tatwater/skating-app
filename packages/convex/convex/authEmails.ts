/**
 * **Sign-in and account emails, the claim and the record** (B08, D444). The webhook
 * (`lib/authEmailRoute`) claims each email Clerk asks for here before it sends — once per Clerk
 * email id, inside the hourly marks — and records what Resend said after. The send itself happens in
 * the webhook, so a code reaches the inbox without waiting on the scheduler; the code never passes
 * through here, and nothing here stores an address or an IP (`authEmails` keeps keyed hashes).
 */

import { AUTH_EMAIL_KINDS, type AuthEmailKind, mintRefCode } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import {
  AUTH_EMAIL_SETTINGS,
  CLERK_NOTICE_SLUGS,
  CODE_KIND,
  CODE_KINDS,
  codePurpose,
  groupReplyKind,
  HOUR_MS,
  NETWORK_MARK_KINDS,
  OUR_EMAIL_SLUGS,
} from './lib/authEmail';
import { busyUntil, setBusyUntil } from './lib/dailyThrottle';
import { recordSentEmail, sentSend } from './lib/sentEmails';
import { authCodesAlert, authSendFailingAlert } from './lib/staffAlerts';
import { literals } from './lib/validators';

/**
 * How long a claim may sit `sending` before a retry of the same email may take it over: past the
 * longest one send can run (four 20-second tries and their waits on Resend's limit, ~95 s), so a
 * takeover never sends beside a send still running.
 */
export const SENDING_STALE_MS = 120_000;

/** The network key of a code whose request Clerk saw no address for. */
export const UNKNOWN_NETWORK = 'unknown';

/** What the claim answers: send it (as this kind, with this REF, stamped when), or don't, and why. */
export type AuthClaim =
  | {
      go: true;
      rowId: Id<'authEmails'>;
      kind: AuthEmailKind;
      refCode: string;
      /** Clerk's time for the email: its stamp, the same on every retry. */
      stampAt: number;
      timeZone?: string;
    }
  | { go: false; why: 'repeat' | 'busy' | 'inbox' | 'network' | 'quiet' };

/**
 * **Claim one email Clerk asked for.** The same Clerk email id again (Clerk retries until it hears a
 * 2xx) answers `repeat` once the first is sent or dropped, and `busy` while the first is still
 * sending — the webhook answers that 503, so Clerk comes back rather than marking it delivered. A
 * failed claim, or one sending past {@link SENDING_STALE_MS}, is taken over under the same REF and
 * stamp, so Resend's idempotency key (the email id) sees the same email and keeps it to one.
 *
 * A code is counted before it is claimed (D448), against Clerk's times over the last hour, and so is
 * each notice Clerk sends in a code's place (D479, `CODE_KINDS`):
 * - a **sign-in or new-address code** against the sign-in and new-address codes to its inbox *from
 *   its network*: someone asking for another person's codes from elsewhere fills only their own
 *   network's count, never the person's, and nobody's sign-ups with the address count there, so
 *   nobody is kept out of their account;
 * - a **sign-up code**, or word that the address has an account, or that it has none, against every
 *   code to its inbox, and the same three from its network: none of them gets anyone into an account
 *   they have, so a network that sends too many is held.
 * A **new-device sign-in** (D481) is held to its own mark per address, from any network; one by a
 * code emailed to the address, right after we sent that inbox a sign-in code, is `quiet`: not sent,
 * and no row (`quietNewDeviceMethods`).
 * Past a mark it is filed `dropped` and not sent; dropped ones count too, so a flood stays held.
 * The code that brings the hour to `alertCodesPerHour` mails the operator, once an hour. Each claim
 * then clears a few rows past their two days.
 */
export const claim = internalMutation({
  args: {
    clerkEmailId: v.string(),
    slug: literals(OUR_EMAIL_SLUGS),
    clerkUserId: v.union(v.string(), v.null()),
    /** The address, to tell a new address's code from a sign-in's; never stored. */
    to: v.string(),
    toKey: v.string(),
    networkKey: v.union(v.string(), v.null()),
    createdAt: v.number(),
    /**
     * A new-device sign-in Clerk says was by a code emailed to the address
     * (`signedInByEmailCode`): sent nothing if a sign-in code went to this inbox just before it.
     */
    byEmailCode: v.optional(v.boolean()),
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
      if (earlier.status === 'sent' || earlier.status === 'dropped') {
        return { go: false, why: 'repeat' };
      }
      if (earlier.status === 'sending' && now - earlier.claimedAt <= SENDING_STALE_MS) {
        return { go: false, why: 'busy' };
      }
      const refCode = earlier.refCode ?? mintRefCode();
      await ctx.db.patch(earlier._id, { status: 'sending', refCode, claimedAt: now });
      return {
        go: true,
        rowId: earlier._id,
        kind: earlier.kind,
        refCode,
        stampAt: earlier.createdAt,
        ...timeZone,
      };
    }

    const kind: AuthEmailKind =
      args.slug === 'verification_code'
        ? groupReplyKind(
            CODE_KIND[
              codePurpose({
                clerkUserId: args.clerkUserId,
                to: args.to,
                profileEmail: profile?.email,
              })
            ],
            args.to,
            profile,
            now,
          )
        : args.slug === 'primary_email_address_changed'
          ? 'emailChanged'
          : args.slug === 'account_locked'
            ? 'accountLocked'
            : CLERK_NOTICE_SLUGS[args.slug];
    if (kind === 'newDeviceSignIn' && args.byEmailCode === true) {
      if (await codeJustSent(ctx, args.toKey, args.createdAt)) return { go: false, why: 'quiet' };
    }
    const code = CODE_KINDS.has(kind);
    const ipKey = args.networkKey ?? UNKNOWN_NETWORK;
    const dropped = code
      ? await markPassed(ctx, kind, args.toKey, ipKey, now - HOUR_MS)
      : kind === 'newDeviceSignIn'
        ? // From the earlier of now and Clerk's time: a batch Clerk delivers late, after an outage,
          // still counts itself, since each row keeps Clerk's time.
          await newDevicePassed(ctx, args.toKey, Math.min(now, args.createdAt) - HOUR_MS)
        : undefined;
    if (code) await alertAtTheMark(ctx, now);

    const refCode = mintRefCode();
    const rowId = await ctx.db.insert('authEmails', {
      clerkEmailId: args.clerkEmailId,
      kind,
      toKey: args.toKey,
      ...(code ? { ipKey, isCode: true as const } : {}),
      createdAt: args.createdAt,
      claimedAt: now,
      status: dropped !== undefined ? 'dropped' : 'sending',
      ...(dropped !== undefined ? { dropped } : { refCode }),
    });
    await pruneOld(ctx, now);
    if (dropped !== undefined) return { go: false, why: dropped };
    return { go: true, rowId, kind, refCode, stampAt: args.createdAt, ...timeZone };
  },
});

/** Which mark a code is past, if any (D448): see {@link claim}. At most a mark's worth read each. */
async function markPassed(
  ctx: MutationCtx,
  kind: AuthEmailKind,
  toKey: string,
  ipKey: string,
  hourAgo: number,
): Promise<'inbox' | 'network' | undefined> {
  const S = AUTH_EMAIL_SETTINGS;
  if (!NETWORK_MARK_KINDS.has(kind)) {
    // The sign-in kinds alone, kind by kind: a stranger's sign-ups with the address from the
    // owner's network (word that it has an account) never fill the owner's own sign-in count.
    let ours = 0;
    for (const signInKind of CODE_KINDS) {
      if (NETWORK_MARK_KINDS.has(signInKind)) continue;
      const left = S.inboxCodesPerHour - ours;
      if (left <= 0) break;
      ours += (
        await ctx.db
          .query('authEmails')
          .withIndex('by_to_ip_kind', (q) =>
            q
              .eq('toKey', toKey)
              .eq('ipKey', ipKey)
              .eq('kind', signInKind)
              .gte('createdAt', hourAgo),
          )
          .take(left)
      ).length;
    }
    return ours >= S.inboxCodesPerHour ? 'inbox' : undefined;
  }
  const toInbox = await ctx.db
    .query('authEmails')
    .withIndex('by_to_code', (q) =>
      q.eq('toKey', toKey).eq('isCode', true).gte('createdAt', hourAgo),
    )
    .take(S.inboxCodesPerHour);
  if (toInbox.length >= S.inboxCodesPerHour) return 'inbox';
  if (ipKey === UNKNOWN_NETWORK) return undefined;
  // Every such email from the network, whichever it was: a code for a new address, or word that the
  // address has an account, or has none. Counted kind by kind, at most the mark's worth in all.
  let fromNetwork = 0;
  for (const markKind of NETWORK_MARK_KINDS) {
    const left = S.networkSignUpsPerHour - fromNetwork;
    if (left <= 0) break;
    fromNetwork += (
      await ctx.db
        .query('authEmails')
        .withIndex('by_ip_kind', (q) =>
          q.eq('ipKey', ipKey).eq('kind', markKind).gte('createdAt', hourAgo),
        )
        .take(left)
    ).length;
  }
  return fromNetwork >= S.networkSignUpsPerHour ? 'network' : undefined;
}

/**
 * Whether a sign-in code went to this inbox, and was sent, in the code's ten minutes before `at` (a
 * new-device sign-in's time, D481): the code that sign-in used. A few rows read at most.
 */
async function codeJustSent(ctx: MutationCtx, toKey: string, at: number): Promise<boolean> {
  const since = at - AUTH_EMAIL_SETTINGS.codeValidMinutes * 60_000;
  const codes = await ctx.db
    .query('authEmails')
    .withIndex('by_to_kind', (q) =>
      q.eq('toKey', toKey).eq('kind', 'signInCode').gte('createdAt', since).lte('createdAt', at),
    )
    .take(AUTH_EMAIL_SETTINGS.inboxCodesPerHour);
  return codes.some((r) => r.status === 'sent');
}

/**
 * Whether an address has had its hour's new-device sign-ins (D481): counted by its own kind, from any
 * network, at most the mark's worth read. Codes never count here, so a stranger asking for codes
 * can't hold back word of a sign-in; and these never count against the codes.
 */
async function newDevicePassed(
  ctx: MutationCtx,
  toKey: string,
  hourAgo: number,
): Promise<'inbox' | undefined> {
  const mark = AUTH_EMAIL_SETTINGS.newDevicePerHour;
  const ours = await ctx.db
    .query('authEmails')
    .withIndex('by_to_kind', (q) =>
      q.eq('toKey', toKey).eq('kind', 'newDeviceSignIn').gte('createdAt', hourAgo),
    )
    .take(mark);
  return ours.length >= mark ? 'inbox' : undefined;
}

/**
 * The operator hears as the hour's codes reach the mark — the claim whose code is the mark's own —
 * and at most once an hour: a count hovering at the mark doesn't mail again while the last alert is
 * under an hour old. Reads at most the mark's worth of counted rows: the codes, and the two notices
 * that stand in for one.
 */
async function alertAtTheMark(ctx: MutationCtx, now: number): Promise<void> {
  const mark = AUTH_EMAIL_SETTINGS.alertCodesPerHour;
  const codes = await ctx.db
    .query('authEmails')
    .withIndex('by_code_created', (q) => q.eq('isCode', true).gte('createdAt', now - HOUR_MS))
    .take(mark);
  if (codes.length !== mark - 1) return;
  if (!(await reserveTheHour(ctx, 'authCodes', now))) return;
  await ctx.scheduler.runAfter(0, internal.operatorAlerts.send, {
    hud: authCodesAlert({ count: mark, at: now }),
    kind: 'authCodes',
  });
}

/**
 * **Take this hour's alert**, or learn it's taken: the hold is written in the same mutation that
 * schedules the email, so a burst of claims or failures can never schedule two (the staff-mail
 * record lands only after the send, too late to dedupe on).
 */
async function reserveTheHour(
  ctx: MutationCtx,
  kind: 'authCodes' | 'authSendFailing',
  now: number,
): Promise<boolean> {
  const key = `${kind}Alert`;
  const until = await busyUntil(ctx, key);
  if (until !== null && until > now) return false;
  await setBusyUntil(ctx, key, now + HOUR_MS);
  return true;
}

/**
 * **Resend refused a code for a reason no retry fixes** — no sender set up, a key it won't take, a
 * domain it won't send from. The operator hears at once, and at most once an hour.
 */
export const alertSendFailing = internalMutation({
  args: { why: v.string() },
  handler: async (ctx, { why }): Promise<void> => {
    const now = Date.now();
    if (!(await reserveTheHour(ctx, 'authSendFailing', now))) return;
    await ctx.scheduler.runAfter(0, internal.operatorAlerts.send, {
      hud: authSendFailingAlert({ why, at: now }),
      kind: 'authSendFailing',
    });
  },
});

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
    /** The kind the send went as, when Clerk's answer moved it (a new address that was a sign-in). */
    kind: v.optional(literals(AUTH_EMAIL_KINDS)),
  },
  handler: async (ctx, { rowId, clerkUserId, sent, kind }): Promise<void> => {
    const row = await ctx.db.get(rowId);
    if (row === null) return;
    await ctx.db.patch(rowId, {
      status: sent.outcome === 'accepted' ? 'sent' : 'failed',
      ...(kind !== undefined ? { kind } : {}),
    });
    const profile =
      clerkUserId === null
        ? null
        : await ctx.db
            .query('profiles')
            .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', clerkUserId))
            .first();
    await recordSentEmail(ctx, {
      kind: kind ?? row.kind,
      ...sent,
      ...(profile !== null ? { profileId: profile._id } : {}),
      sentAt: Date.now(),
    });
  },
});
