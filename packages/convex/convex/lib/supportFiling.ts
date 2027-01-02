/**
 * **Filing a ticket from inside the app, once** (B10): the Support form and the Feedback button
 * (`support.create`), and an owner's ask about their camera (`lakeCamsAsks.itsMyCamera`). One set of
 * gates, caps and the same five an hour, whichever door it came through.
 */

import {
  isOwnDomain,
  isSupportRoute,
  isSupportViewport,
  MAX_FEEDBACK_LENGTH,
  MAX_SUPPORT_BODY_LENGTH,
  MAX_SUPPORT_CONTEXT_LABEL_LENGTH,
  MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH,
  SUPPORT_REFUSAL_MESSAGES,
  type SupportRefusalCode,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { getCurrentProfile } from './auth';
import { fileMember, ticketSource } from './inboxItems';
import { profileEmailKeyOf } from './profileEmail';
import { isSeedProfile } from './seedPeople';
import { noteNewSupportTicket } from './supportDigest';
import { supportInboundAddress } from './supportThread';

/**
 * A coded refusal (D268): the code to branch on, core's words to show. The web shows them as a toast;
 * the phone app shows its own generic failure line until it is updated to read the code.
 */
function refuse(code: SupportRefusalCode): never {
  throw new ConvexError({ code, message: SUPPORT_REFUSAL_MESSAGES[code] });
}

/** Whether an optional context string is absent or within `max` characters. */
const within = (value: string | undefined, max: number) =>
  value === undefined || value.length <= max;

/**
 * Whether what the client attached is the shape the row stores: a page that is a bare pathname, a
 * screen size that is `<width>x<height>` (core's `isSupportRoute` / `isSupportViewport`), and the
 * app version, platform, device model and Sentry event id each within core's cap. A validator says
 * only "a string", so the shape is held here, before anything is written — and the row stays the
 * size `ROW_MAX.supportTicket` budgets for.
 */
function contextFits(context: Doc<'supportTickets'>['context']): boolean {
  if (context === undefined) return true;
  const { route, viewport, appVersion, platform, deviceModel, sentryEventId } = context;
  return (
    (route === undefined || isSupportRoute(route)) &&
    (viewport === undefined || isSupportViewport(viewport)) &&
    within(appVersion, MAX_SUPPORT_CONTEXT_LABEL_LENGTH) &&
    within(platform, MAX_SUPPORT_CONTEXT_LABEL_LENGTH) &&
    within(deviceModel, MAX_SUPPORT_CONTEXT_LABEL_LENGTH) &&
    within(sentryEventId, MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH)
  );
}

/**
 * Per-submitter abuse bound. `create` is deliberately status-blind (a banned user must be able to
 * appeal), so the boundary can't be `requireProfile` — it's *authenticated identity + a rate limit*.
 * Five tickets an hour is far above any honest use (a person filing a bug, then a follow-up) and caps
 * table growth at 5/hour/account. The one staff email still sent per ticket, a safety ticket's, mailed
 * at once to every staff member, is bounded for the lane as a whole too — the filer picks the
 * category — past which a safety ticket waits for the lane's email; every other ticket's mail is the
 * lane's, at most one an hour however many arrive (`lib/supportDigest`), so no account's tickets set
 * its pace.
 */
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const MAX_TICKETS_PER_WINDOW = 5;

/** What's said when the address somebody asked to be answered at can't be one. */
export const NOT_AN_ADDRESS = 'That doesn’t look like an email address. Could you check it?';
/** And when it's one of ours, which would only land back with us. */
export const OUR_OWN_ADDRESS = 'That’s one of our own addresses. Which one reaches you?';

/**
 * The address a ticket keeps for its answers, or `undefined` for the account's own, which is never
 * copied: it's read when the answer is sent, so a changed one is followed.
 */
function answerAddress(
  asked: string | undefined,
  profile: Doc<'profiles'> | null,
): string | undefined {
  if (asked === undefined || asked.trim() === '') return undefined;
  const key = profileEmailKeyOf(asked);
  if (key === undefined) throw new ConvexError(NOT_AN_ADDRESS);
  if (isOwnDomain(key, supportInboundAddress())) throw new ConvexError(OUR_OWN_ADDRESS);
  return key === profileEmailKeyOf(profile?.email) ? undefined : key;
}

export interface TicketArgs {
  category: Doc<'supportTickets'>['category'];
  body: string;
  context?: Doc<'supportTickets'>['context'];
  /** The camera its owner asks about, and what they'd like done with it (B10). */
  lakeCam?: { id: Id<'lakeCams'>; wants: NonNullable<Doc<'supportTickets'>['lakeCamWants']> };
  /** Where to answer, when they'd rather it weren't their account's address (B10). */
  replyTo?: string;
}

/** File a ticket for a signed-in caller, known by their Clerk subject alone (see `support.create`). */
export async function fileTicket(
  ctx: MutationCtx,
  clerkUserId: string,
  { category, body, context, lakeCam, replyTo }: TicketArgs,
): Promise<Id<'supportTickets'>> {
  const trimmed = body.trim();
  if (trimmed.length === 0) throw new ConvexError('Please describe the issue');
  // Feedback holds its own, stricter cap (B06); every other category the ticket body's.
  if (category === 'feedback' && trimmed.length > MAX_FEEDBACK_LENGTH) refuse('feedback_too_long');
  if (trimmed.length > MAX_SUPPORT_BODY_LENGTH) refuse('support_too_long');
  if (!contextFits(context)) refuse('context_invalid');
  const profile = await getCurrentProfile(ctx);
  // This mutation gates on *identity*, not on `requireProfile` — deliberately, so a banned or
  // profile-less user can still write to support (an appeal is exactly what support is for). That
  // exemption has one edge it must not cover: an account being finalized (PR #29 review). A ticket
  // is private free text that D62 erases, and `erase` finds tickets by Clerk subject — which the
  // tombstone is seconds from scrubbing — so one filed now would survive the deletion with nothing
  // able to find it again. Unlike a ban, there is no appeal left to make: the account is going.
  if (profile?.status === 'deleting' || profile?.status === 'deleted') {
    throw new ConvexError('Account is not active');
  }
  const answerAt = answerAddress(replyTo, profile);

  const now = Date.now();
  const recent = await ctx.db
    .query('supportTickets')
    .withIndex('by_clerk_user_created', (q) =>
      q.eq('clerkUserId', clerkUserId).gte('createdAt', now - RATE_LIMIT_WINDOW_MS),
    )
    .take(MAX_TICKETS_PER_WINDOW);
  // Every category together: Feedback, the Settings form and the phone's form share the five.
  if (recent.length >= MAX_TICKETS_PER_WINDOW) refuse('support_rate_limited');

  const ticketId = await ctx.db.insert('supportTickets', {
    ...(profile ? { userId: profile._id } : {}),
    clerkUserId,
    category,
    body: trimmed,
    status: 'open',
    ...(context !== undefined ? { context } : {}),
    ...(lakeCam !== undefined ? { lakeCamId: lakeCam.id, lakeCamWants: lakeCam.wants } : {}),
    ...(answerAt !== undefined ? { replyToEmail: answerAt } : {}),
    createdAt: now,
  });
  // The Inbox's Support item for it (B01-5).
  await fileMember(ctx, ticketSource(ticketId), { now });

  // Tell staff (D38, amended 2026-12-14): a safety ticket at once (up to the lane's hourly bound),
  // anything else in the lane's hourly email (`lib/supportDigest`). Never for a fake person from the dev seed (D287): a seeded
  // ticket must not send real mail.
  if (isSeedProfile(clerkUserId)) return ticketId;
  await noteNewSupportTicket(ctx, {
    ticketId,
    category,
    createdAt: now,
    origin: 'member',
    fromName: profile ? profile.displayName : 'a signed-in user with no profile yet',
    body: trimmed,
  });
  return ticketId;
}
