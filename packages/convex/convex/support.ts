/**
 * Support tickets (D35/D37/D38). A lightweight in-app inbox — NOT Zendesk (D35) — that auto-captures
 * context (app version, platform, device, a recent Sentry event id) an email can't. `create` is open to
 * any signed-in user on **web and mobile** (the one Expo-touching Phase-07 bit — a submission path, not
 * the operator surface); appeals/reinstatement reuse this table via `category: 'account'` rather than a
 * new table. A Feedback ticket (`category: 'feedback'`, B06) is the skater web app's Feedback button
 * filing through the same `create`: the same identity gate, the same five an hour, the same Inbox
 * item. Reading and answering the inbox is staff's — every moderator and admin (`inbox.support.read`,
 * `inbox.support`; moderators since the founder's ruling of 2026-12-14, B06, which lowered D37's
 * admin line for the Support lane). Tickets carry PII, so nothing below staff reads one.
 *
 * **Answering one** (B01-5f, D284): a staffer adds a staff-only note, replies by email, resolves or
 * reopens — four writes behind `inbox.support`, each through the Inbox's one rule (`lib/inboxRules`:
 * what the item's `can` offers is what the write enforces, in its order: the capability, a decided
 * ticket, the staffer's own filing), each audited with the verb's default reason (never the text) and
 * answering as every Inbox decision does: its item, its audit row and the undo it offers. A reply is
 * stored `settling` and sent by `sendReply` once its window (`SETTLE_MS`) has run, re-reading the row;
 * `cancelReply` is its undo inside the window, through the undo engine. There is no assignee and no
 * "in progress" (D284), and no write that sets either.
 */

import {
  emailKeyOf,
  isOwnDomain,
  isSupportRoute,
  isSupportViewport,
  MAX_FEEDBACK_LENGTH,
  MAX_SUPPORT_BODY_LENGTH,
  MAX_SUPPORT_CONTEXT_LABEL_LENGTH,
  MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH,
  mintRefCode,
  mintThreadToken,
  parseEmailAddress,
  type ReplyThreading,
  SUPPORT_REFUSAL_MESSAGES,
  type SupportRefusalCode,
} from '@skating/core';
import { hudStamp, hudWhen } from '@skating/email';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalAction, internalMutation, type MutationCtx, mutation } from './_generated/server';
import { writeAudit } from './lib/audit';
import { getCurrentProfile, requireCapability } from './lib/auth';
import { clerkEmailLookup } from './lib/clerkEmail';
import { deleteKeptImage } from './lib/emailImages';
import { SUPPORT_CATEGORIES } from './lib/enums';
import { recipientZone, sendHud } from './lib/hudMail';
import { fileMember, itemToDecide, ticketSource } from './lib/inboxItems';
import { assertInboxVerb } from './lib/inboxRules';
import { SETTLE_MS } from './lib/notificationQueue';
import { profileEmailKeyOf } from './lib/profileEmail';
import { isSeedProfile } from './lib/seedPeople';
import { sentOutcomeOf } from './lib/sentEmails';
import { noteNewSupportTicket } from './lib/supportDigest';
import { keptImageOf, SUPPORT_IMAGE_LANE } from './lib/supportEmailImages';
import { isClosedRecord, isErasing, isLegallyHeld, ticketOrigin } from './lib/supportLookups';
import {
  assertNotOwnAddress,
  bodyRefusal,
  clientKeyRefusal,
  INBOUND_KEPT_REFUSAL,
  insertStaffMessage,
  MESSAGE_GONE_REFUSAL,
  messageByClientKey,
  NOT_A_NOTE_REFUSAL,
  REPLY_SEND_ATTEMPTS,
  REPLY_SKIPPED_LOG,
  REPLY_WATCH_MS,
  replyBlockedOf,
  replyOwnDomainRefusal,
  replyQuote,
  replyThreadingFor,
  SEND_ACTION_LIMIT_MS,
  SUPPORT_REASONS,
  seedTicket,
  staffFirstName,
  staffRefusal,
  supportInboundAddress,
  supportReplyMessage,
  supportReplyTo,
  supportSendability,
  TICKET_GONE_REFUSAL,
} from './lib/supportThread';
import { replyStamp } from './lib/supportWaiting';
import { removeNoteImpl, reopenTicketImpl, resolveTicketImpl } from './lib/supportWrites';
import { runUndo, undoRowOf } from './lib/undo';
import { literals, supportContext } from './lib/validators';
import { undoOfferAfterWrite } from './moderation';
import { undoWriters } from './undo';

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

/**
 * File a support ticket / bug report (D35) — the one Phase-07 path that ships on **web and mobile**.
 *
 * Two gates, deliberately split (2026-07-24 review):
 *  - **Authentication is required** — a Clerk identity must be present. Without it, an anonymous client
 *    could loop this mutation into unbounded rows *and* unbounded D38 operator emails. Both clients
 *    already sit behind sign-in, so this costs no real submitter anything.
 *  - **Account status is NOT checked** — `getCurrentProfile`, not `requireProfile`, so a **suspended or
 *    banned** user can still file an **appeal** (`category: 'account'`). That's the whole point of the
 *    channel. A signed-in caller whose profile isn't provisioned yet files with `userId` absent; the
 *    Clerk subject is stamped either way so the rate limit still binds them.
 *
 * On top of that, `MAX_TICKETS_PER_WINDOW` per submitter per hour bounds the abuse an authenticated
 * account can do, every category together; past it the refusal is coded (`support_rate_limited`,
 * core's `SUPPORT_REFUSAL_MESSAGES`), so the web's toast says the server's own words (the phone app
 * shows its own generic failure line until it is updated to read the code). The client
 * supplies auto-captured `context` (app version / platform / device / recent Sentry event id, and
 * from the Feedback button the page's pathname and the screen's size) an email can't.
 */
export const create = mutation({
  args: {
    category: literals(SUPPORT_CATEGORIES),
    body: v.string(),
    // The schema's own shape (`lib/validators.supportContext`): a strict object, so a field the
    // stored row lacks is refused here rather than written.
    context: v.optional(supportContext),
  },
  handler: async (ctx, { category, body, context }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError('Sign in to contact support');
    const trimmed = body.trim();
    if (trimmed.length === 0) throw new ConvexError('Please describe the issue');
    // Feedback holds its own, stricter cap (B06); every other category the ticket body's.
    if (category === 'feedback' && trimmed.length > MAX_FEEDBACK_LENGTH)
      refuse('feedback_too_long');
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

    const now = Date.now();
    const recent = await ctx.db
      .query('supportTickets')
      .withIndex('by_clerk_user_created', (q) =>
        q.eq('clerkUserId', identity.subject).gte('createdAt', now - RATE_LIMIT_WINDOW_MS),
      )
      .take(MAX_TICKETS_PER_WINDOW);
    // Every category together: Feedback, the Settings form and the phone's form share the five.
    if (recent.length >= MAX_TICKETS_PER_WINDOW) refuse('support_rate_limited');

    const ticketId = await ctx.db.insert('supportTickets', {
      ...(profile ? { userId: profile._id } : {}),
      clerkUserId: identity.subject,
      category,
      body: trimmed,
      status: 'open',
      ...(context !== undefined ? { context } : {}),
      createdAt: now,
    });
    // The Inbox's Support item for it (B01-5).
    await fileMember(ctx, ticketSource(ticketId), { now });

    // Tell staff (D38, amended 2026-12-14): a safety ticket at once (up to the lane's hourly bound),
    // anything else in the lane's hourly email (`lib/supportDigest`). Never for a fake person from the dev seed (D287): a seeded
    // ticket must not send real mail.
    if (isSeedProfile(identity.subject)) return ticketId;
    await noteNewSupportTicket(ctx, {
      ticketId,
      category,
      createdAt: now,
      origin: 'member',
      fromName: profile ? profile.displayName : 'a signed-in user with no profile yet',
      body: trimmed,
    });
    return ticketId;
  },
});

// ── Answering a ticket (B01-5f, D284) ────────────────────────────────────────────────────────────

/**
 * What every support write answers, as every Inbox decision does (`inboxWrites.InboxWriteResult`): the
 * ticket's item, the audit row the toast's Undo undoes, and — only when this viewer can undo that row
 * right now — whether the undo asks a reason (none of these does). **A published contract** for the
 * web's Ticket handler.
 */
export type SupportWriteResult = {
  itemId: Id<'inboxItems'>;
  ticketId: Id<'supportTickets'>;
  actionId: Id<'moderationActions'>;
} & ({ undoable: true; undoNeedsReason: boolean } | { undoable: false });

/** `addNote`'s answer: the note's row besides. */
export type SupportNoteResult = SupportWriteResult & { messageId: Id<'supportMessages'> };

/**
 * `reply`'s answer: the reply's row, and how it stands — `settling` until `sendAfter` (the toast's
 * *Sending in 60 s · Undo*), or `failed` at once for a seeded ticket (`failedWhy: 'seed'`: the seed is
 * never mailed).
 */
export type SupportReplyResult = SupportWriteResult & {
  messageId: Id<'supportMessages'>;
  /**
   * As it stands: a fresh reply is `settling` or `failed` (blocked); a repeat of a `clientKey` answers
   * the first reply as it now stands, which may be `sent` or `canceled` by then.
   */
  status: 'settling' | 'sent' | 'canceled' | 'failed';
  sendAfter: number;
  failedWhy: Doc<'supportMessages'>['failedWhy'] | null;
};

/** `deleteImage`'s answer: the message the image was on, and the image's id. */
export type SupportImageDeleteResult = SupportWriteResult & {
  messageId: Id<'supportMessages'>;
  imageId: Id<'emailImages'>;
};

/** `cancelReply`'s answer: the cancel's own row (which has no undo: a canceled reply is written anew). */
export type SupportCancelResult = {
  itemId: Id<'inboxItems'>;
  ticketId: Id<'supportTickets'>;
  messageId: Id<'supportMessages'>;
  actionId: Id<'moderationActions'>;
  undoable: false;
};

type Actor = Doc<'profiles'>;

/** The ticket and its Inbox item, the item filed first if the backfill hasn't reached it. */
async function ticketAndItem(
  ctx: MutationCtx,
  ticketId: Id<'supportTickets'>,
  now: number,
): Promise<{ ticket: Doc<'supportTickets'>; item: Doc<'inboxItems'> }> {
  const ticket = await ctx.db.get(ticketId);
  if (!ticket) throw new ConvexError(TICKET_GONE_REFUSAL);
  // An admin's Erase is running on it (a stale tab): refused in its own words, coded, before the
  // Inbox reads it as no row.
  if (isErasing(ticket)) throw staffRefusal('support_conversation_erasing');
  const item = await itemToDecide(ctx, ticketSource(ticketId), { now });
  // A ticket is always an Inbox item (`lib/inboxItems.ticketFacts`); none means it is going.
  if (!item) throw new ConvexError(TICKET_GONE_REFUSAL);
  return { ticket, item };
}

async function answer<T extends object>(
  ctx: MutationCtx,
  actor: Actor,
  base: {
    itemId: Id<'inboxItems'>;
    ticketId: Id<'supportTickets'>;
    actionId: Id<'moderationActions'>;
  },
  extra: T,
): Promise<SupportWriteResult & T> {
  return { ...base, ...extra, ...(await undoOfferAfterWrite(ctx, actor._id, base.actionId)) };
}

/**
 * Add a staff-only note to a ticket (D284). Asks the Inbox's rule (`note`), then the note's own words
 * (empty, past `MAX_SUPPORT_NOTE_LENGTH`). Its undo removes it.
 */
export const addNote = mutation({
  args: { ticketId: v.id('supportTickets'), body: v.string(), clientKey: v.optional(v.string()) },
  handler: async (ctx, { ticketId, body, clientKey }): Promise<SupportNoteResult> => {
    const actor = await requireCapability(ctx, 'inbox.support');
    const now = Date.now();
    const keyRefused = clientKeyRefusal(clientKey);
    if (keyRefused !== null) throw new ConvexError(keyRefused);
    const { ticket, item } = await ticketAndItem(ctx, ticketId, now);
    // The same request again (a Send pressed twice): the first write's answer, nothing written.
    const earlier = await messageByClientKey(ctx, {
      ticketId,
      clientKey,
      kind: 'note',
      authorId: actor._id,
    });
    if (earlier?.actionId) {
      return answer(
        ctx,
        actor,
        { itemId: item._id, ticketId, actionId: earlier.actionId },
        { messageId: earlier._id },
      );
    }
    await assertInboxVerb(ctx, actor, item, 'note');
    // D289 read by address (B06): an email from this staffer's own account address is another's.
    assertNotOwnAddress(actor, ticket);
    const refused = bodyRefusal('note', body);
    if (refused !== null) throw new ConvexError(refused);
    const messageId = await insertStaffMessage(ctx, {
      ticketId,
      kind: 'note',
      authorId: actor._id,
      body: body.trim(),
      createdAt: now,
      ...(clientKey !== undefined ? { clientKey } : {}),
    });
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'support_note',
      targetType: 'supportTicket',
      targetId: ticketId,
      reason: SUPPORT_REASONS.support_note,
      metadata: { messageId, kind: 'note', reasonDefaulted: true },
      createdAt: now,
    });
    await ctx.db.patch(messageId, { actionId });
    return answer(ctx, actor, { itemId: item._id, ticketId, actionId }, { messageId });
  },
});

/**
 * Reply to the person who filed a ticket, by email (D284). Asks the Inbox's rule (`reply`), then the
 * reply's words. Stored `settling`, sent by {@link sendReply} at `sendAfter` (one settle window on),
 * which re-reads the row and sends only a reply still settling — so {@link cancelReply} inside the
 * window means nothing is sent. **A reply that can't go reads `failed` from the start** (the plan's
 * "with the sender unset the reply reads `failed`"): a seeded ticket (`seed`, D287) or a deployment
 * without its sender or the provider's key (`unconfigured`, the skip logged) is stored `failed` here,
 * and nothing is scheduled; the send asks both again besides.
 */
export const reply = mutation({
  args: { ticketId: v.id('supportTickets'), body: v.string(), clientKey: v.optional(v.string()) },
  handler: async (ctx, { ticketId, body, clientKey }): Promise<SupportReplyResult> => {
    const actor = await requireCapability(ctx, 'inbox.support');
    const now = Date.now();
    const keyRefused = clientKeyRefusal(clientKey);
    if (keyRefused !== null) throw new ConvexError(keyRefused);
    const { ticket, item } = await ticketAndItem(ctx, ticketId, now);
    // A closed record (D458): kept for a legal reason past its account, it takes no reply.
    if (isClosedRecord(ticket)) throw staffRefusal('support_conversation_account_gone');
    // The same request again (a Send pressed twice): the first reply's answer — no second row, no
    // second send scheduled.
    const earlier = await messageByClientKey(ctx, {
      ticketId,
      clientKey,
      kind: 'reply',
      authorId: actor._id,
    });
    if (earlier?.actionId) {
      return answer(
        ctx,
        actor,
        { itemId: item._id, ticketId, actionId: earlier.actionId },
        {
          messageId: earlier._id,
          status: earlier.status ?? 'failed',
          sendAfter: earlier.sendAfter ?? earlier.createdAt,
          failedWhy: earlier.failedWhy ?? null,
        },
      );
    }
    await assertInboxVerb(ctx, actor, item, 'reply');
    assertNotOwnAddress(actor, ticket);
    const refused = bodyRefusal('reply', body);
    if (refused !== null) throw new ConvexError(refused);
    const profile = ticket.userId ? await ctx.db.get(ticket.userId) : null;
    // Never a reply to our own domain (B06): it could only loop back into the Inbox. Known here for
    // an emailed ticket and a profile's mirrored address — the item's `can.reply` asks the same
    // rule; the send asks again of the address it resolves.
    if (replyOwnDomainRefusal(ticket, profile) !== null) {
      throw staffRefusal('support_reply_own_domain');
    }
    // A reply that can't go is stored `failed` at once, with nothing scheduled — the ruling: it
    // *reads* failed, never a countdown for a reply that can never be sent (a seeded person, D287;
    // a deployment without its sender). The same function answers the read's `replyBlocked`.
    const blocked = replyBlockedOf(ticket, profile);
    if (blocked === 'unconfigured') console.warn(REPLY_SKIPPED_LOG);
    const sendAfter = now + SETTLE_MS;
    const messageId = await insertStaffMessage(ctx, {
      ticketId,
      kind: 'reply',
      authorId: actor._id,
      body: body.trim(),
      createdAt: now,
      sendAfter,
      ...(clientKey !== undefined ? { clientKey } : {}),
      ...(blocked
        ? { status: 'failed' as const, failedWhy: blocked }
        : { status: 'settling' as const }),
    });
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'support_reply',
      targetType: 'supportTicket',
      targetId: ticketId,
      reason: SUPPORT_REASONS.support_reply,
      metadata: { messageId, kind: 'reply', reasonDefaulted: true },
      createdAt: now,
    });
    await ctx.db.patch(messageId, { actionId });
    if (!blocked) {
      await ctx.scheduler.runAt(sendAfter, internal.support.sendReply, { messageId });
      // Its watch: a send that dies never leaves the reply settling for good (`REPLY_WATCH_MS`).
      await ctx.scheduler.runAt(sendAfter + REPLY_WATCH_MS, internal.support.watchReply, {
        messageId,
        attempt: 1,
      });
    }
    return answer(
      ctx,
      actor,
      { itemId: item._id, ticketId, actionId },
      {
        messageId,
        status: blocked ? ('failed' as const) : ('settling' as const),
        sendAfter,
        failedWhy: blocked,
      },
    );
  },
});

/**
 * Remove a staff note (B01-5f): soft-removed, its words kept for its undo, which puts it back. The
 * support undo's one rule decides it (`lib/supportThread.supportUndoRefusal`: the capability, the
 * staffer's own ticket, a note already removed) — the same answer the thread's `remove` gives.
 */
export const removeNote = mutation({
  args: { messageId: v.id('supportMessages') },
  handler: async (ctx, { messageId }): Promise<SupportNoteResult> => {
    const actor = await requireCapability(ctx, 'inbox.support');
    const message = await ctx.db.get(messageId);
    if (!message) throw new ConvexError(MESSAGE_GONE_REFUSAL);
    if (message.kind === 'inbound') throw new ConvexError(INBOUND_KEPT_REFUSAL);
    if (message.kind !== 'note') throw new ConvexError(NOT_A_NOTE_REFUSAL);
    const now = Date.now();
    const { item } = await ticketAndItem(ctx, message.ticketId, now);
    const actionId = await removeNoteImpl(ctx, actor, {
      ticketId: message.ticketId,
      messageId,
      now,
    });
    return answer(
      ctx,
      actor,
      { itemId: item._id, ticketId: message.ticketId, actionId },
      { messageId },
    );
  },
});

/**
 * Cancel a reply still settling — its undo, through the undo engine (`undo.run` on the reply's row
 * answers the same): refused once it was sent ("Sent replies can't be unsent"), or is on its way.
 */
export const cancelReply = mutation({
  args: { messageId: v.id('supportMessages') },
  handler: async (ctx, { messageId }): Promise<SupportCancelResult> => {
    const actor = await requireCapability(ctx, 'inbox.support');
    const message = await ctx.db.get(messageId);
    // An answer emailed in is on screen and stays there: said as that, never as gone.
    if (message?.kind === 'inbound') throw new ConvexError(INBOUND_KEPT_REFUSAL);
    if (message?.kind !== 'reply') throw new ConvexError(MESSAGE_GONE_REFUSAL);
    const row = message.actionId ? await ctx.db.get(message.actionId) : null;
    if (!row) throw new ConvexError('This reply’s record is missing, so it can’t be canceled.');
    await runUndo(ctx, actor, row._id, undefined, undoWriters);
    const cancel = await undoRowOf(ctx, row);
    const item = await itemToDecide(ctx, ticketSource(message.ticketId));
    if (!cancel || !item) throw new Error('cancelReply: the cancel wrote no row');
    return {
      itemId: item._id,
      ticketId: message.ticketId,
      messageId,
      actionId: cancel._id,
      undoable: false,
    };
  },
});

/**
 * Resolve a ticket — any staff member, moderators included (D429). Stamps `resolvedBy`/`resolvedAt`
 * and closes it; audited.
 */
export const resolve = mutation({
  args: { ticketId: v.id('supportTickets') },
  handler: async (ctx, { ticketId }): Promise<SupportWriteResult> => {
    const actor = await requireCapability(ctx, 'inbox.support');
    const now = Date.now();
    // The Inbox's one rule (B01-5): a decided ticket takes no second resolve (D283), and no staffer
    // resolves a ticket they filed themselves (D289) — the same answer the item's `can` gives. A ticket
    // the backfill hasn't reached is filed first, so it gets that answer too.
    const { ticket, item } = await ticketAndItem(ctx, ticketId, now);
    await assertInboxVerb(ctx, actor, item, 'resolve');
    assertNotOwnAddress(actor, ticket);
    const actionId = await resolveTicketImpl(ctx, actor, { ticketId, now });
    return answer(ctx, actor, { itemId: item._id, ticketId, actionId }, {});
  },
});

/** Reopen a resolved ticket (B01-5f): open again, its item reopened; audited. Its undo resolves it. */
export const reopen = mutation({
  args: { ticketId: v.id('supportTickets') },
  handler: async (ctx, { ticketId }): Promise<SupportWriteResult> => {
    const actor = await requireCapability(ctx, 'inbox.support');
    const now = Date.now();
    const { ticket, item } = await ticketAndItem(ctx, ticketId, now);
    await assertInboxVerb(ctx, actor, item, 'reopen');
    assertNotOwnAddress(actor, ticket);
    const actionId = await reopenTicketImpl(ctx, actor, { ticketId, now });
    return answer(ctx, actor, { itemId: item._id, ticketId, actionId }, {});
  },
});

/**
 * **Delete an emailed image a ticket kept** (B06-6) — any staff member, moderators included, on an
 * open or a resolved ticket (an image is no decision: the Inbox's rule for `deleteImage` passes a
 * decided ticket, as the item's `can.deleteImage` says before a click), never on one emailed from
 * their own address. Permanent: its file is deleted in this write
 * (the mechanism's `lib/emailImages.deleteKeptImage`, with the support lane's binding; a delete that
 * fails leaves a tombstone the sweep retries),
 * the message lists it "Deleted by staff" in its place, and the staff route answers its empty 404
 * from then on. Audited on the ticket with the message's id and no file name; its undo refuses ("A
 * deleted image can’t be brought back."). Refused, coded, when the image is already gone, or its
 * message or ticket is.
 */
export const deleteImage = mutation({
  args: { imageId: v.id('emailImages') },
  handler: async (ctx, { imageId }): Promise<SupportImageDeleteResult> => {
    const actor = await requireCapability(ctx, SUPPORT_IMAGE_LANE.deleteCapability);
    const now = Date.now();
    const kept = await keptImageOf(ctx, imageId);
    if (kept === 'imageGone') throw staffRefusal('support_image_gone');
    if (kept === 'messageGone') throw staffRefusal('support_message_gone');
    if ((await ctx.db.get(kept.ticketId)) === null) throw staffRefusal('support_ticket_gone');
    const { ticket, item } = await ticketAndItem(ctx, kept.ticketId, now);
    // Kept for a legal reason (D458): its images stay, whoever asks.
    if (isLegallyHeld(ticket)) throw staffRefusal('support_conversation_held');
    // The Inbox's rule, as the item's `can.deleteImage` asks it: a resolved ticket's images too.
    await assertInboxVerb(ctx, actor, item, 'deleteImage');
    assertNotOwnAddress(actor, ticket);
    await deleteKeptImage(ctx, SUPPORT_IMAGE_LANE, kept, now);
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'delete_support_image',
      targetType: 'supportTicket',
      targetId: ticket._id,
      reason: SUPPORT_REASONS.delete_support_image,
      metadata: { messageId: kept.message._id, kind: 'image', reasonDefaulted: true },
      createdAt: now,
    });
    return answer(
      ctx,
      actor,
      { itemId: item._id, ticketId: ticket._id, actionId },
      { messageId: kept.message._id, imageId },
    );
  },
});

// ── The send ─────────────────────────────────────────────────────────────────────────────────────

/** What the send needs, once it has claimed the reply. */
type ReplyClaim = {
  body: string;
  /**
   * The address it goes to when the claim knows a usable one ({@link usableAddress}): an emailed
   * ticket's sender, a profile's mirror. `null`: the send asks Clerk.
   */
  email: string | null;
  clerkUserId: string | null;
  seed: boolean;
  /** The claim's stamp (`sentAt` while it settles): the send's answer names it, so only it lands. */
  claimedAt: number;
  /**
   * **How it can be answered** (B06, D431): with `SUPPORT_INBOUND_EMAIL` set, the ticket's reply
   * address (its token minted and stored by this claim, if it had none), its subject and threading
   * headers — fixed here, in the claim's transaction, so the email carries exactly the token the
   * ticket stores. `null` with the variable unset: the reply goes as it always has.
   */
  threading: ReplyThreading | null;
  /**
   * Record where it went on the reply (`recipientEmail`): an app ticket's answerable reply only. The
   * claim records it when it knows the address (the profile's mirror); the send, when it learns it
   * from Clerk, before the email leaves ({@link replyRecipient}).
   */
  recordRecipient: boolean;
  /** The reply's frame (B08): the author's first name, the person's last words, their zone, profile. */
  staffName?: string;
  theirs?: { text: string; at: number; inApp: boolean };
  timeZone?: string;
  profileId?: Id<'profiles'>;
};

/**
 * How many of the person's newest emailed answers a reply's claim reads to find one still standing
 * with words in it: a bounded read, never the thread.
 */
const THEIRS_LOOKBACK = 10;

/**
 * What the person last wrote before `before` (B08): the newest emailed answer on the ticket from the
 * address this reply goes to (of its {@link THEIRS_LOOKBACK} newest, however many replies and notes
 * came after), else the ticket's own words (an app ticket's, in the app).
 *
 * **Only the recipient's own words** are quoted as theirs: a ticket's token lets anyone who has it
 * answer onto the thread, and a reply never shows one sender's words to another under "YOU WROTE".
 * With no known recipient (an app ticket whose address the send learns from Clerk), no emailed
 * answer is quoted — only the ticket's own words, which are the account's.
 */
async function theirLastWords(
  ctx: MutationCtx,
  ticket: Doc<'supportTickets'>,
  before: number,
  recipient: string | null,
): Promise<{ text: string; at: number; inApp: boolean } | undefined> {
  const to = recipient === null ? '' : emailKeyOf(recipient);
  const recent =
    to === ''
      ? []
      : await ctx.db
          .query('supportMessages')
          .withIndex('by_ticket_kind_created', (q) =>
            q.eq('ticketId', ticket._id).eq('kind', 'inbound').lt('createdAt', before),
          )
          .order('desc')
          .take(THEIRS_LOOKBACK);
  const inbound = recent.find(
    (m) =>
      m.removedAt === undefined &&
      m.body.trim().length > 0 &&
      m.fromEmail !== undefined &&
      emailKeyOf(m.fromEmail) === to,
  );
  if (inbound !== undefined) {
    return {
      text: replyQuote(inbound.body),
      at: inbound.receivedAt ?? inbound.createdAt,
      inApp: false,
    };
  }
  if (ticket.body.trim().length === 0) return undefined;
  return {
    text: replyQuote(ticket.body),
    at: ticket.createdAt,
    inApp: ticketOrigin(ticket) !== 'email',
  };
}

/**
 * The recipient's address as a reply records it, or `null`: an app ticket's reply goes to the
 * account's own address (its mirror, else Clerk's), so it is keyed by the one rule an account's
 * address is keyed by (`profileEmailKeyOf`: trimmed, lowercased, `null` for an implausible one, which
 * then matches no answer — the safe direction).
 */
function recipientKey(recipient: string | undefined): string | null {
  return profileEmailKeyOf(recipient) ?? null;
}

/**
 * **Where a reply may go, and from when** (B06): `recipientEmail` and `recipientFixedAt`, always
 * written together — the instant the address was fixed for this send, which is when an answer starts
 * being read against it (`lib/supportThread.inboundSenders`). A row already holding this key keeps
 * its instant (the claim's, or the record made before the email left); a new key is fixed `now`.
 */
function recipientFields(
  message: Pick<Doc<'supportMessages'>, 'recipientEmail' | 'recipientFixedAt'>,
  key: string,
  now: number,
): { recipientEmail: string; recipientFixedAt: number } {
  const kept = message.recipientEmail === key ? message.recipientFixedAt : undefined;
  return { recipientEmail: key, recipientFixedAt: kept ?? now };
}

/** Nowhere it went, and no instant: the two cleared together, by a send known not to have left. */
const NO_RECIPIENT = { recipientEmail: undefined, recipientFixedAt: undefined };

/**
 * **The address a claim carries, or `null` when it carries none usable** (B06): absent, empty,
 * whitespace, or anything that keys to nothing by the account rule ({@link recipientKey}: a
 * display-name form, a list, junk). Trimmed, case kept. The one rule for where a reply's address
 * comes from: `null` means the send learns it from Clerk — and then records it before the email can
 * leave, since the claim had nothing to record ({@link sendReply} reads the one value for both). Clerk's
 * answer is held to the same rule: one that isn't usable fails the send `noAddress`, nothing sent.
 * Never sent to an unusable mirror: it would reach nobody, or, for a display-name form, reach
 * someone with no record of where it went.
 */
function usableAddress(address: string | undefined): string | null {
  return address === undefined || recipientKey(address) === null ? null : address.trim();
}

/**
 * **The send's claim** — the re-read the snippet's `replyToSend` is, as a mutation: a reply still
 * settling (not canceled, not claimed before) is stamped `sentAt` while it still reads `settling`, and
 * from then on its cancel is refused — so a cancel and a send can't both land (they write the same row,
 * and one of them retries and sees the other). `null`: canceled, gone, being erased, already sent or
 * claimed.
 */
export const claimReply = internalMutation({
  args: { messageId: v.id('supportMessages') },
  handler: async (ctx, { messageId }): Promise<ReplyClaim | null> => {
    const message = await ctx.db.get(messageId);
    if (message?.kind !== 'reply') return null;
    if (message.status !== 'settling' || message.sentAt !== undefined) return null;
    const ticket = await ctx.db.get(message.ticketId);
    // A ticket an admin's Erase is running on is read as one already gone (`isErasing`): pressed
    // while this reply was still settling, nothing is sent, and the reply is failed as one whose
    // ticket vanished, until the erase's pass takes it. A closed record (D458) takes no reply either.
    if (!ticket || isErasing(ticket) || isClosedRecord(ticket)) {
      await ctx.db.patch(messageId, { status: 'failed', failedWhy: 'noAddress' });
      return null;
    }
    // An emailed ticket (B06) has no profile and no Clerk subject: its replies go to its own
    // `fromEmail`, never to an account a match suggests (D430). An app ticket's go to the profile's
    // mirrored address, else its Clerk subject's, resolved by the send.
    const emailed = ticketOrigin(ticket) === 'email';
    const profile = !emailed && ticket.userId ? await ctx.db.get(ticket.userId) : null;
    const seed = seedTicket(ticket, profile);
    // **Answerable** (B06): every ticket carries its reply token once email in is on. An app ticket
    // gets one here, at its first reply's claim, from the runtime's CSPRNG — stored in this same
    // transaction, before the send that carries it is even started. An OCC retry re-runs the whole
    // claim, so a token minted by a run that didn't commit is never seen by any send; two claims on
    // one ticket conflict on its row, and the second reads the first's token. Stored once: a ticket
    // that has one keeps it.
    const support = supportInboundAddress();
    let threading: ReplyThreading | null = null;
    if (!seed && support !== '' && parseEmailAddress(support) !== null) {
      let token = ticket.threadToken;
      if (token === undefined) {
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        token = mintThreadToken(bytes);
        await ctx.db.patch(ticket._id, { threadToken: token });
      }
      threading = replyThreadingFor(ticket, support, token);
    }
    const claimedAt = Date.now();
    const email = usableAddress(emailed ? ticket.fromEmail : profile?.email);
    const recordRecipient = !emailed && threading !== null;
    // **Where it may go, recorded before it can go** (B06): with the address known here, the key is
    // on the row from the claim on — so a reply the watch later marks `outcomeUnknown` still says
    // where it may have reached, and the person's answer to it is theirs (`inboundSenders`). A
    // definite failure clears it (`replyFailed`); nothing else does.
    const key = recordRecipient && email !== null ? recipientKey(email) : null;
    await ctx.db.patch(messageId, {
      sentAt: claimedAt,
      ...(key !== null ? recipientFields(message, key, claimedAt) : {}),
    });
    const author = message.authorId !== undefined ? await ctx.db.get(message.authorId) : null;
    const staffName = staffFirstName(author?.displayName);
    const theirs = await theirLastWords(ctx, ticket, message.createdAt, email);
    return {
      body: message.body,
      email,
      clerkUserId: emailed ? null : (ticket.clerkUserId ?? profile?.clerkUserId ?? null),
      seed,
      claimedAt,
      threading,
      recordRecipient,
      ...(staffName !== undefined ? { staffName } : {}),
      ...(theirs !== undefined ? { theirs } : {}),
      ...(profile?.timezone !== undefined ? { timeZone: profile.timezone } : {}),
      ...(profile !== null ? { profileId: profile._id } : {}),
    };
  },
});

/**
 * Whether the send's answer for `claimedAt` may still land: the reply is still that claim's — settling
 * under it, or marked `outcomeUnknown` by the watch while it was out (a late answer knows; it wins).
 */
function claimAnswerable(
  message: Doc<'supportMessages'> | null,
  claimedAt: number,
): message is Doc<'supportMessages'> {
  if (!message || message.sentAt !== claimedAt) return false;
  return (
    message.status === 'settling' ||
    (message.status === 'failed' && message.failedWhy === 'outcomeUnknown')
  );
}

/**
 * The claimed reply went: `sent`, stamped when the provider took it — with where an app ticket's
 * answerable reply went (`recipient`, B06), recorded as `recipientEmail` — and its ticket's
 * `lastReplyWrittenAt` moved to when it was written (its `createdAt`), so an answer filed before then
 * no longer reads as waiting on staff (`lib/supportWaiting`). The ticket's item and the lane's
 * waiting count follow in this transaction. The only place a reply becomes `sent`, so a failed,
 * canceled or removed reply never counts.
 */
export const replySent = internalMutation({
  args: {
    messageId: v.id('supportMessages'),
    claimedAt: v.number(),
    recipient: v.optional(v.string()),
  },
  handler: async (ctx, { messageId, claimedAt, recipient }) => {
    const message = await ctx.db.get(messageId);
    if (!claimAnswerable(message, claimedAt)) return;
    const key = recipientKey(recipient);
    const now = Date.now();
    await ctx.db.patch(messageId, {
      status: 'sent',
      sentAt: now,
      failedWhy: undefined,
      ...(key !== null ? recipientFields(message, key, now) : {}),
    });
    const ticket = await ctx.db.get(message.ticketId);
    const stamp = ticket !== null ? replyStamp(ticket, message.createdAt) : null;
    if (ticket !== null && stamp !== null) {
      await ctx.db.patch(ticket._id, stamp);
      await fileMember(ctx, ticketSource(ticket._id), { now });
    }
  },
});

/**
 * **Where a claimed reply is about to go**, learned by the send from Clerk (B06): recorded as the
 * claim records a mirror's, before the email leaves, so a send that never reports back still leaves
 * the row saying where it may have reached. Only while the claim is still settling.
 */
export const replyRecipient = internalMutation({
  args: { messageId: v.id('supportMessages'), claimedAt: v.number(), recipient: v.string() },
  handler: async (ctx, { messageId, claimedAt, recipient }) => {
    const message = await ctx.db.get(messageId);
    if (message?.status !== 'settling' || message.sentAt !== claimedAt) return;
    const key = recipientKey(recipient);
    if (key !== null) await ctx.db.patch(messageId, recipientFields(message, key, Date.now()));
  },
});

/**
 * The claimed reply didn't go: `failed`, with its class (never the provider's words or an address).
 * `recipientEmail` (and its `recipientFixedAt`) is then present exactly when the email may have been
 * delivered: kept (or set) for `outcomeUnknown`, cleared for every failure known not to have left.
 */
export const replyFailed = internalMutation({
  args: {
    messageId: v.id('supportMessages'),
    claimedAt: v.number(),
    why: literals(['unconfigured', 'seed', 'noAddress', 'sendFailed', 'outcomeUnknown'] as const),
    /** Where it may have gone (`outcomeUnknown` only): recorded as `replySent` records it. */
    recipient: v.optional(v.string()),
  },
  handler: async (ctx, { messageId, claimedAt, why, recipient }) => {
    const message = await ctx.db.get(messageId);
    if (!claimAnswerable(message, claimedAt)) return;
    const unknown = why === 'outcomeUnknown';
    // It may have reached them, and they may answer: where it went is kept as for a sent reply.
    const key = unknown ? recipientKey(recipient) : null;
    // An unknown outcome keeps the claim's stamp, as the watch's mark does (a later answer from that
    // claim may still say how it went); a definite failure clears it, and where it would have gone.
    await ctx.db.patch(messageId, {
      status: 'failed',
      failedWhy: why,
      sentAt: unknown ? claimedAt : undefined,
      ...(key !== null ? recipientFields(message, key, Date.now()) : unknown ? {} : NO_RECIPIENT),
    });
  },
});

/**
 * The send found nothing it could trust about the address (a Clerk lookup that errored): nothing was
 * sent, so the claim is let go — the reply settles again, past its window (no cancel), and its watch
 * schedules the send again, within `REPLY_SEND_ATTEMPTS`. Never recorded as "no address", which the
 * person may well have.
 */
export const releaseClaim = internalMutation({
  args: { messageId: v.id('supportMessages'), claimedAt: v.number() },
  handler: async (ctx, { messageId, claimedAt }) => {
    const message = await ctx.db.get(messageId);
    if (message?.status !== 'settling' || message.sentAt !== claimedAt) return;
    // Nothing left: no stamp, and nowhere it went.
    await ctx.db.patch(messageId, { sentAt: undefined, ...NO_RECIPIENT });
  },
});

/**
 * **A reply's watch** (`lib/supportThread.REPLY_WATCH_MS`): one point read of its row. Settled → done.
 * Not claimed → no send ran: the send again (at most one email, by the claim) and another watch, up
 * to `REPLY_SEND_ATTEMPTS`, then `failed` (`sendFailed`). Claimed with no answer → once the claim is
 * older than an action can run, `failed` (`outcomeUnknown`), never resent; before that, watched again
 * when it would be.
 */
export const watchReply = internalMutation({
  args: { messageId: v.id('supportMessages'), attempt: v.number() },
  handler: async (ctx, { messageId, attempt }) => {
    const message = await ctx.db.get(messageId);
    if (message?.kind !== 'reply' || message.status !== 'settling') return;
    const now = Date.now();
    if (message.sentAt === undefined) {
      if (attempt >= REPLY_SEND_ATTEMPTS) {
        await ctx.db.patch(messageId, { status: 'failed', failedWhy: 'sendFailed' });
        return;
      }
      await ctx.scheduler.runAfter(0, internal.support.sendReply, { messageId });
      await ctx.scheduler.runAfter(REPLY_WATCH_MS, internal.support.watchReply, {
        messageId,
        attempt: attempt + 1,
      });
      return;
    }
    const deadAt = message.sentAt + SEND_ACTION_LIMIT_MS;
    if (now < deadAt) {
      await ctx.scheduler.runAt(deadAt, internal.support.watchReply, { messageId, attempt });
      return;
    }
    // Keeps `sentAt` (the claim's stamp), so a late answer from that claim still lands.
    await ctx.db.patch(messageId, { status: 'failed', failedWhy: 'outcomeUnknown' });
  },
});

/**
 * **The reply's send** (B01-5f), scheduled at `sendAfter`: claim the row (still settling, or nothing
 * is sent); with no `SUPPORT_FROM_EMAIL`, `failed` (`unconfigured`) with the skip logged — never sent
 * from the general address (ruled); a seeded ticket `failed` (`seed`) **before any address is
 * resolved**; then the address — the profile's, else the ticket's Clerk subject's, so a ticket filed
 * before provisioning is answered — `failed` (`noAddress`) only when Clerk said there is none or answered with no usable address, the
 * claim let go for the watch's retry when the lookup errored; then the email, with its footer, from
 * the support sender, under an idempotency key from the message's id, recorded by what became of it
 * (`lib/resend.SendOutcome`): `sent`, `failed` (`sendFailed`: definitely not sent), or `failed`
 * (`outcomeUnknown`: it may have gone).
 */
export const sendReply = internalAction({
  args: { messageId: v.id('supportMessages') },
  handler: async (ctx, { messageId }) => {
    const claim = await ctx.runMutation(internal.support.claimReply, { messageId });
    if (claim === null) return; // canceled, gone, or already sent
    const from = process.env.SUPPORT_FROM_EMAIL;
    // Asked again at send: the deployment's variables may have changed since the write.
    if (!supportSendability().sendable || !from) {
      console.warn(REPLY_SKIPPED_LOG);
      await ctx.runMutation(internal.support.replyFailed, {
        messageId,
        claimedAt: claim.claimedAt,
        why: 'unconfigured',
      });
      return;
    }
    if (claim.seed) {
      await ctx.runMutation(internal.support.replyFailed, {
        messageId,
        claimedAt: claim.claimedAt,
        why: 'seed',
      });
      return;
    }
    // One value says where the address comes from, for the lookup and the record alike: the
    // claim's own (usable, and recorded by the claim), or Clerk's (`null`).
    const { email } = claim;
    const fromClerk = email === null;
    let to: string;
    if (fromClerk) {
      const lookup = claim.clerkUserId
        ? await clerkEmailLookup(claim.clerkUserId)
        : ({ kind: 'none' } as const);
      if (lookup.kind === 'error') {
        // Nothing sent, and nothing known about the address: the watch tries the send again.
        await ctx.runMutation(internal.support.releaseClaim, {
          messageId,
          claimedAt: claim.claimedAt,
        });
        return;
      }
      // Clerk's answer meets the claim's rule: one plausible address, trimmed. Anything else (a
      // display-name form, a list, junk) is no address we can write to and record — never sent to.
      const found = lookup.kind === 'found' ? usableAddress(lookup.email) : null;
      if (found === null) {
        await ctx.runMutation(internal.support.replyFailed, {
          messageId,
          claimedAt: claim.claimedAt,
          why: 'noAddress',
        });
        return;
      }
      to = found;
    } else {
      to = email;
    }
    // Never to our own domain (B06): it would only come back in as mail to ourselves. Email in never
    // files such a sender and the write refuses an address it knows; this is the address the send
    // resolved (a Clerk lookup). Nothing is sent, so `noAddress`: none we can write to.
    if (isOwnDomain(to, supportInboundAddress())) {
      console.warn(REPLY_OWN_DOMAIN_LOG);
      await ctx.runMutation(internal.support.replyFailed, {
        messageId,
        claimedAt: claim.claimedAt,
        why: 'noAddress',
      });
      return;
    }
    // An address learned from Clerk is recorded before the email can leave, as the claim records a
    // mirror's: from here on it may reach them.
    if (claim.recordRecipient && fromClerk) {
      await ctx.runMutation(internal.support.replyRecipient, {
        messageId,
        claimedAt: claim.claimedAt,
        recipient: to,
      });
    }
    // Resend's idempotency key, from the message's id: a repeat of this reply within Resend's 24 hours
    // (the watch's send of a reply never claimed, a send that lost its answer) is refused by Resend.
    // Answerable (B06): the claim's reply address, subject and threading headers, and the footer that
    // says so. Otherwise as before: the skater's answer goes to `SUPPORT_REPLY_TO_EMAIL` when it holds
    // one address; without it, no reply-to, and the reply goes all the same (not part of sendability).
    const zone = recipientZone(claim.timeZone);
    const mail = supportReplyMessage({
      to,
      body: claim.body,
      frame: {
        stamp: hudStamp(Date.now(), zone),
        ...(claim.staffName !== undefined ? { staffName: claim.staffName } : {}),
        ...(claim.theirs !== undefined
          ? {
              theirs: {
                text: claim.theirs.text,
                stamp: hudWhen(claim.theirs.at, zone),
                inApp: claim.theirs.inApp,
              },
            }
          : {}),
      },
      threading: claim.threading,
      plainReplyTo: claim.threading === null ? supportReplyTo() : undefined,
    });
    const refCode = mintRefCode();
    const { content, ...envelope } = mail;
    const outcome = await sendHud(content, {
      ...envelope,
      from,
      context: 'support reply',
      idempotencyKey: `support-reply/${messageId}`,
      refCode,
      kind: 'supportReply',
      meter: ctx,
    });
    // The send log is a convenience: a failed write never stands between Resend's answer and the
    // reply's own record, or the watch would call an accepted reply's outcome unknown.
    try {
      await ctx.runMutation(internal.sentEmails.record, {
        kind: 'supportReply',
        refCode,
        ...(claim.profileId !== undefined ? { profileId: claim.profileId } : {}),
        sentAt: Date.now(),
        ...sentOutcomeOf(outcome),
      });
    } catch (err) {
      console.warn('support reply: its send-log row was not written', err);
    }
    const recipient = claim.recordRecipient ? { recipient: to } : {};
    if (outcome.kind === 'accepted') {
      await ctx.runMutation(internal.support.replySent, {
        messageId,
        claimedAt: claim.claimedAt,
        ...recipient,
      });
      return;
    }
    // Definitely not sent → `sendFailed`, or `unconfigured` for a missing key. A request that may
    // have gone with no trustworthy answer (thrown, timed out, 5xx, 409) → `outcomeUnknown`: never
    // read as "not sent", so no one sends it again thinking it didn't go.
    await ctx.runMutation(internal.support.replyFailed, {
      messageId,
      claimedAt: claim.claimedAt,
      why:
        outcome.kind === 'unknown'
          ? 'outcomeUnknown'
          : outcome.code === 'unconfigured'
            ? 'unconfigured'
            : 'sendFailed',
      ...(outcome.kind === 'unknown' ? recipient : {}),
    });
  },
});

/** What a reply refused at its send for an address at our own domain logs: the class, never the address. */
export const REPLY_OWN_DOMAIN_LOG = 'support reply not sent: the address is at our own domain';
