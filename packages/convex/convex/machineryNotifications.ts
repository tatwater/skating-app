/**
 * **Machinery › Notifications' own reads, and its one press** (B01-8g-2, D386–D391),
 * beside the family scaffold's (`machineryFamily.ts`: the two hourly crons' days and today), Health's
 * one summary (every cron's state, schedule, last run, failing and parked work) and the runs reads
 * (`machineryCrons.runsPage` / `runLog`: the flush's runs are the page's tick list).
 *
 * - **`queue({ now })`** — *In the queue now* (N3 (a)): the queue's rows not parked
 *   (`notificationQueue.by_parked_flush`, `eq(parkedAt, undefined)`, at most {@link QUEUE_CAP} + 1),
 *   split into those due (a flush behind), settling (a short debounce) and waiting for a digest's
 *   8 pm; the parked rows (`gt(parkedAt, 0)`, ≤ {@link PARKED_CAP} + 1) and the parked skate prompts
 *   (`gpsActivities.by_prompt_parked_detected`, `eq('pending').gt(promptParkedAt, 0)`, the same cap).
 *   Counts only. Paced at ten minutes by the page.
 * - **`days({ day })`** — the day counter's rows (`notificationDays.by_day_writer`, every writer's,
 *   summed per day) for the 29 UTC days before `day`: the head's 30-day totals with today's.
 *   Day-keyed: re-runs about once a day.
 * - **`today({ day })`** — that day's rows live, summed (it is patched by every delivering run, so paced).
 * - **`staffMail({ day })`** — the *To staff* tab (N6 (b)): the staff email records of the 30 days
 *   ending with `day` (`staffEmails.by_sent`, newest first, at most {@link STAFF_MAIL_LISTED} + 1).
 *   Kind, time, counts, a reference: never a body, an address or a name. Rare rows; not paced. An
 *   alert about the viewer is left out, here and in the REF box ({@link notAboutViewer}).
 * - **`lookupEmailRef({ code })`** — the REF box (B08, D443): a pasted REF to its row on either send
 *   log (`sentEmails` / `staffEmails`, `by_ref_code`, a few rows each at most). Kind, time, outcome
 *   or counts, Resend's id, the person's profile id for a link: never a body, a subject or an
 *   address. A code that can't be a REF answers `code: null`, never a throw.
 * - **`sendTest()`** — *Send a test to me* (N5 (a)): `machinery.notifications` (admin-only). Refused,
 *   thrown, one sentence each (a toast): within core's `TEST_SEND_COOLDOWN_MS` of the presser's own
 *   last press ({@link TEST_SENT_RECENTLY}); the presser with no live phone and no address on file
 *   ({@link NOWHERE_TO_SEND}). Otherwise one audit row (`send_test_notification` on the presser's own
 *   `user`), a `staffEmails` row (`kind: 'test'`, `pending`) inserted at the press, and
 *   {@link deliverTest} scheduled. A real send: nobody but the founder presses it on dev.
 * - **`deliverTest`** (internal action) — the push to the presser's own live tokens (`lib/expoPush`)
 *   and one email to their own address (`lib/resend`), the same transports a skater's notification
 *   goes through; its counts patched onto the test's record ({@link finishTest}). Never a skater,
 *   and never the support address (B06: skipped and logged, as every staff mail's is).
 *
 * Every read is `machinery.read` (admin) and answers counts and kinds: nothing about a person (N2).
 *
 * **The seams**: argument and return validators are final. The one-a-minute rule counts the
 * presser's own last press (the founder's ruling, 2026-12-02: {@link testSentRecently}'s read, by
 * `staffEmails.pressedBy`), and the page's day is the UTC day (`pageDayOf`, a founder default kept
 * in one place). The test goes straight through the transports — no queue row, no inbox row, no
 * notification type (a type needs a producer, an inbox rendering and a toggle in both apps, D168).
 */

import {
  CRON_KILLED_AFTER_MS,
  callerNow,
  EMAIL_REF_PATTERN,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  mintRefCode,
  NOTIFICATION_DAY_WRITERS,
  NOTIFICATION_RECEIPT_DELAY_MS,
  normalizeRefCode,
  SENT_EMAIL_KINDS,
  SENT_EMAIL_OUTCOMES,
  STAFF_EMAIL_KINDS,
  STAFF_EMAIL_SENT_TO,
  TEST_SEND_COOLDOWN_MS,
} from '@skating/core';
import {
  hudStamp,
  STAFF_TIME_ZONE,
  type StaffContent,
  staffEmail,
  TEST_FOOTER,
} from '@skating/email';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { composed, writeAudit } from './lib/audit';
import { requireCapability } from './lib/auth';
import { clerkEmailForSubject } from './lib/clerkEmail';
import {
  type ExpoPushMessage,
  expoErrorKind,
  isDeviceNotRegistered,
  sendExpoPush,
} from './lib/expoPush';
import { renderForSend, sendRendered } from './lib/hudMail';
import { dayTotalsOf, notificationDayOf } from './lib/notificationDays';
import { refAbout } from './lib/ownFlags';
import { recordStaffEmail, staffEmailCount } from './lib/staffEmails';
import { literals } from './lib/validators';
import { atSupportAddress, SUPPORT_ADDRESS_SKIPPED_LOG } from './operatorAlerts';

/** Unparked queue rows `queue` counts at most, plus one to say *100+*. */
export const QUEUE_CAP = 100;
/** Parked rows (notifications, prompts) `queue` counts at most, plus one to say *20+*. */
export const PARKED_CAP = 20;
/** Staff email records `staffMail` lists at most; one more read says there were more. */
export const STAFF_MAIL_LISTED = 100;

/** The press refused within a minute of the presser's own last (N5). Plain words: it is a toast. */
export const TEST_SENT_RECENTLY = 'You just sent a test. Give it a minute.';
/** The press refused when the presser has no live phone and no address on file (N5). */
export const NOWHERE_TO_SEND =
  "There's nowhere to send it yet. Open the app on your phone first, or add an email address.";

const cappedCount = v.object({ n: v.number(), capped: v.boolean() });

/** `queue`'s answer. */
export const queueView = v.object({
  answeredAt: v.number(),
  /** Rows not parked, counted to the cap. */
  waiting: cappedCount,
  /** Of those: due now (the flush is behind), settling (a short debounce), for a digest's 8 pm. */
  due: v.number(),
  settling: v.number(),
  forDigest: v.number(),
  /** The earliest `flushAfter` among those counted, or `null` with none. */
  nextAt: v.union(v.number(), v.null()),
  /** Parked notifications (the retry's work) and parked skate prompts (the daily retry's). */
  parked: cappedCount,
  promptsParked: cappedCount,
});

/** One day counter row: its UTC midnight and its counts (core's `NOTIFICATION_DAY_KEYS`). */
export const notificationDayView = v.object({
  day: v.number(),
  counts: v.record(v.string(), v.number()),
});

/** `days`' answer: the rows before the asked day, oldest first; a day with no row is absent. */
export const notificationDaysView = v.object({ days: v.array(notificationDayView) });

/** `today`'s answer: the asked day's row, or `null` before anything was counted that day. */
export const notificationTodayView = v.object({
  day: v.number(),
  row: v.union(notificationDayView, v.null()),
});

/** One staff email record, as the *To staff* tab draws it. */
export const staffEmailView = v.object({
  id: v.id('staffEmails'),
  kind: literals(STAFF_EMAIL_KINDS),
  sentAt: v.number(),
  recipients: v.number(),
  accepted: v.number(),
  ref: v.union(v.string(), v.null()),
  /** How it was addressed; `null` on a test and on a row from before senders recorded it. */
  sentTo: v.union(literals(STAFF_EMAIL_SENT_TO), v.null()),
  /** A test send's push tickets sent and accepted (`null` on every other kind). */
  pushes: v.union(v.number(), v.null()),
  pushesOk: v.union(v.number(), v.null()),
  /** A test still sending. */
  pending: v.boolean(),
});

/** `staffMail`'s answer, newest first; `more` when the window held more than the list. */
export const staffMailView = v.object({ mail: v.array(staffEmailView), more: v.boolean() });

/** `sendTest`'s receipt: the audit row (no undo) and the test's record. */
export const sendTestReceipt = v.object({
  actionId: v.id('moderationActions'),
  mailId: v.id('staffEmails'),
});

const DAY_MS = 86_400_000;
/** The days before the asked one that `days` and `staffMail` reach back: the page's 30 with today. */
const WINDOW_DAYS_BEFORE = 29;

/** The read's instant: the caller's clock within Machinery's slack (core's `callerNow`). */
const nowOf = (sent: number): number =>
  callerNow(sent, Date.now(), MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS);

/**
 * **The page's day** (D388): the UTC midnight of the day asked for — the day counter's own
 * key (`lib/notificationDays`). The one place a read turns `day` into a key: a ruling for another
 * zone's day changes this and the counter's key together.
 */
const pageDayOf = (day: number): number => notificationDayOf(day);

/** `read` rows with one past `cap`, as a count. */
const cappedOf = (read: number, cap: number) => ({ n: Math.min(read, cap), capped: read > cap });

export const queue = query({
  args: { now: v.number() },
  returns: queueView,
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'machinery.read');
    const now = nowOf(args.now);
    // Not parked: `parkedAt` absent sorts first in the index, and `eq(undefined)` is exactly those,
    // in `flushAfter` order — so the first row read is the soonest.
    const waiting = await ctx.db
      .query('notificationQueue')
      .withIndex('by_parked_flush', (q) => q.eq('parkedAt', undefined))
      .take(QUEUE_CAP + 1);
    const counted = waiting.slice(0, QUEUE_CAP);
    let due = 0;
    let forDigest = 0;
    let settling = 0;
    for (const row of counted) {
      if (row.flushAfter <= now) due++;
      else if (row.kind === 'digest') forDigest++;
      else settling++;
    }
    // Parked: the field is optional and the index not sparse, so the range takes a lower bound —
    // without it every row not parked would count as parked.
    const parked = await ctx.db
      .query('notificationQueue')
      .withIndex('by_parked_flush', (q) => q.gt('parkedAt', 0))
      .take(PARKED_CAP + 1);
    const promptsParked = await ctx.db
      .query('gpsActivities')
      .withIndex('by_prompt_parked_detected', (q) =>
        q.eq('promptState', 'pending').gt('promptParkedAt', 0),
      )
      .take(PARKED_CAP + 1);
    return {
      answeredAt: now,
      waiting: cappedOf(waiting.length, QUEUE_CAP),
      due,
      settling,
      forDigest,
      nextAt: counted[0]?.flushAfter ?? null,
      parked: cappedOf(parked.length, PARKED_CAP),
      promptsParked: cappedOf(promptsParked.length, PARKED_CAP),
    };
  },
});

export const days = query({
  args: { day: v.number() },
  returns: notificationDaysView,
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'machinery.read');
    const day = pageDayOf(args.day);
    // Every writer's row of each day (`by_day_writer`'s day prefix), summed per day, oldest first.
    const rows = await ctx.db
      .query('notificationDays')
      .withIndex('by_day_writer', (q) =>
        q.gte('day', day - WINDOW_DAYS_BEFORE * DAY_MS).lt('day', day),
      )
      .take(WINDOW_DAYS_BEFORE * NOTIFICATION_DAY_WRITERS.length);
    return { days: dayTotalsOf(rows) };
  },
});

export const today = query({
  args: { day: v.number() },
  returns: notificationTodayView,
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'machinery.read');
    const day = pageDayOf(args.day);
    const rows = await ctx.db
      .query('notificationDays')
      .withIndex('by_day_writer', (q) => q.eq('day', day))
      .take(NOTIFICATION_DAY_WRITERS.length);
    return { day, row: dayTotalsOf(rows)[0] ?? null };
  },
});

/** A staff email record as the *To staff* tab draws it: counts, a kind, a reference (N2). */
const staffEmailViewOf = (row: Doc<'staffEmails'>) => ({
  id: row._id,
  kind: row.kind,
  sentAt: row.sentAt,
  recipients: row.recipients,
  accepted: row.accepted,
  ref: row.ref ?? null,
  sentTo: row.sentTo ?? null,
  pushes: row.pushes ?? null,
  pushesOk: row.pushesOk ?? null,
  pending: row.pending === true,
});

/**
 * `rows` without the alerts about the viewer (D688): "Safety flag" beside a time would say why
 * somebody flagged them, and when, where the email itself says only that a flag waits.
 */
async function notAboutViewer(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  rows: Doc<'staffEmails'>[],
): Promise<Doc<'staffEmails'>[]> {
  const own = await Promise.all(rows.map((row) => refAbout(ctx, row.ref, viewer._id)));
  return rows.filter((_, i) => !own[i]);
}

export const staffMail = query({
  args: { day: v.number() },
  returns: staffMailView,
  handler: async (ctx, args) => {
    const viewer = await requireCapability(ctx, 'machinery.read');
    const day = pageDayOf(args.day);
    const from = day - WINDOW_DAYS_BEFORE * DAY_MS;
    // The 30 days ending with the asked one, both ends bounded: a later day's mail never takes a
    // place in an earlier window's list.
    const rows = await ctx.db
      .query('staffEmails')
      .withIndex('by_sent', (q) => q.gte('sentAt', from).lt('sentAt', day + DAY_MS))
      .order('desc')
      .take(STAFF_MAIL_LISTED + 1);
    return {
      mail: (await notAboutViewer(ctx, viewer, rows.slice(0, STAFF_MAIL_LISTED))).map(
        staffEmailViewOf,
      ),
      more: rows.length > STAFF_MAIL_LISTED,
    };
  },
});

/**
 * **One staff record by its id** (B08): what *To staff* shows for a record it was asked to open
 * outside its list — older than its 30 days (staff mail is kept core's `STAFF_EMAIL_KEEP_DAYS`) or
 * past its newest 100, as the REF box finds them. An id that isn't one, or a record pruned since,
 * is `null`.
 */
export const staffMailRecord = query({
  args: { id: v.string() },
  returns: v.union(staffEmailView, v.null()),
  handler: async (ctx, { id }) => {
    const viewer = await requireCapability(ctx, 'machinery.read');
    const key = ctx.db.normalizeId('staffEmails', id);
    const found = key === null ? null : await ctx.db.get(key);
    const [row] = await notAboutViewer(ctx, viewer, found === null ? [] : [found]);
    return row === undefined ? null : staffEmailViewOf(row);
  },
});

// ── Find an email by its REF (B08, D443) ─────────────────────────────────────────────

/**
 * Rows each log is read for one REF at most. A REF is four random bytes, so a code holds zero
 * rows or one; the cap only bounds a clash (core's `emailRef`: the lookup answers every row).
 */
export const REF_MATCHES_READ = 5;
/** Longer than any REF a person could paste, with its "REF" and spaces: not read as one. */
const REF_INPUT_MAX = 40;

/** A REF found on a person's send log: the kind, when, what Resend said, and whose page. */
export const refPersonMatchView = v.object({
  log: v.literal('person'),
  id: v.id('sentEmails'),
  kind: literals(SENT_EMAIL_KINDS),
  sentAt: v.number(),
  outcome: literals(SENT_EMAIL_OUTCOMES),
  /** Resend's id, when it accepted the email. */
  resendId: v.union(v.string(), v.null()),
  /** The person's console page, by profile id; `null` when the row has none or the account is gone. */
  profileId: v.union(v.id('profiles'), v.null()),
});

/** A REF found on the staff log: its *To staff* record, as that tab draws it. */
export const refStaffMatchView = v.object({ log: v.literal('staff'), ...staffEmailView.fields });

/**
 * `lookupEmailRef`'s answer: the code as read (`null` when what was typed can't be a REF — a search
 * box, so never a throw) and every row holding it, newest first. Never a body, a subject, an address
 * or a name: neither log holds one.
 */
export const emailRefLookupView = v.object({
  code: v.union(v.string(), v.null()),
  matches: v.array(v.union(refPersonMatchView, refStaffMatchView)),
});

/** A person's row's profile, if the account is still there (a deleted one is a tombstone). */
async function liveProfileOf(
  ctx: QueryCtx,
  profileId: Id<'profiles'> | undefined,
): Promise<Id<'profiles'> | null> {
  if (profileId === undefined) return null;
  const profile = await ctx.db.get(profileId);
  return profile === null || profile.status === 'deleted' ? null : profile._id;
}

/**
 * **The REF box** (Machinery › Notifications): an email's REF, as pasted off a forwarded email or
 * a screenshot (core's `normalizeRefCode` forgives case, spaces, the dash and a leading "REF"), to
 * its row on either send log — one `eq` on each log's `by_ref_code`, a few rows each at most.
 * `machinery.read`, as every read on the page: admins only.
 */
export const lookupEmailRef = query({
  args: { code: v.string() },
  returns: emailRefLookupView,
  handler: async (ctx, args) => {
    const viewer = await requireCapability(ctx, 'machinery.read');
    const code = args.code.length > REF_INPUT_MAX ? null : normalizeRefCode(args.code);
    if (code === null) return { code: null, matches: [] };
    const sent = await ctx.db
      .query('sentEmails')
      .withIndex('by_ref_code', (q) => q.eq('refCode', code))
      .take(REF_MATCHES_READ);
    // `refCode` is optional on the staff log; an `eq` on a code matches no row without one.
    const staff = await ctx.db
      .query('staffEmails')
      .withIndex('by_ref_code', (q) => q.eq('refCode', code))
      .take(REF_MATCHES_READ);
    const people = await Promise.all(
      sent.map(async (row) => ({
        log: 'person' as const,
        id: row._id,
        kind: row.kind,
        sentAt: row.sentAt,
        outcome: row.outcome,
        resendId: row.resendId ?? null,
        profileId: await liveProfileOf(ctx, row.profileId),
      })),
    );
    const toStaff = (await notAboutViewer(ctx, viewer, staff)).map((row) => ({
      log: 'staff' as const,
      ...staffEmailViewOf(row),
    }));
    return { code, matches: [...people, ...toStaff].sort((a, b) => b.sentAt - a.sentAt) };
  },
});

// ── Send a test to me (N5 (a), D389) ─────────────────────────────────────────────────

/**
 * **The one-a-minute rule**: the presser's own newest test press (the founder's ruling, 2026-12-02;
 * D389) — one index range on `by_presser_sent`, one row. Another admin's press never refuses yours.
 * Only `test` rows carry `pressedBy`, and the range is an `eq` on an id, so no other row matches.
 * Nothing else reads the rule.
 */
async function lastTestPressAt(
  ctx: QueryCtx | MutationCtx,
  presser: Id<'profiles'>,
): Promise<number | null> {
  const last = await ctx.db
    .query('staffEmails')
    .withIndex('by_presser_sent', (q) => q.eq('pressedBy', presser))
    .order('desc')
    .first();
  return last?.sentAt ?? null;
}

/** Whether a press at `now` is inside the cooldown of the last at `lastAt` (pure). */
export function testSentRecently(lastAt: number | null, now: number): boolean {
  return lastAt !== null && now - lastAt < TEST_SEND_COOLDOWN_MS;
}

/** The presser's own live push tokens (`disabledAt` absent): one person's devices, read by their id. */
async function liveTokensOf(ctx: QueryCtx, userId: Id<'profiles'>) {
  const rows = await ctx.db
    .query('pushTokens')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect();
  return rows.filter((t) => t.disabledAt === undefined);
}

/**
 * **The test's words** (workshop pending with the founder): plain, and nothing a skater would ever
 * be sent. The push names the channel it proves; so does the email.
 */
export const TEST_PUSH = { title: 'A test from Gli', body: 'If this reached you, push works.' };
/** The test email (B08): the staff frame, naming who pressed it. */
export function testEmail(presser: string): StaffContent {
  return {
    subject: 'A test from Gli',
    channel: 'TEST',
    meta: ['EMAIL'],
    title: 'A test from Gli',
    blocks: [
      { kind: 'lede', text: 'If this reached you, email works.' },
      {
        kind: 'facts',
        rows: [
          { label: 'Sent by', value: presser },
          { label: 'From', value: 'Machinery › Notifications › Send test' },
        ],
      },
    ],
    footer: TEST_FOOTER,
  };
}

export const sendTest = mutation({
  args: {},
  returns: sendTestReceipt,
  handler: async (ctx) => {
    const me = await requireCapability(ctx, 'machinery.notifications');
    const now = Date.now();
    if (testSentRecently(await lastTestPressAt(ctx, me._id), now)) {
      throw new ConvexError(TEST_SENT_RECENTLY);
    }
    const pushes = (await liveTokensOf(ctx, me._id)).length;
    const hasAddress = me.email !== undefined && me.email.length > 0;
    if (pushes === 0 && !hasAddress) throw new ConvexError(NOWHERE_TO_SEND);
    const actionId = await writeAudit(ctx, {
      actorId: me._id,
      action: 'send_test_notification',
      targetType: 'user',
      targetId: me._id,
      reason: composed`Sent a test to their own phones and address`,
      // Counts only: never a token, a device or an address (N2).
      metadata: { pushes, email: hasAddress },
      createdAt: now,
    });
    // Inserted at the press, so the presser's second press within the minute reads it (the rule
    // above). The presser by id only: `staffMail` never returns it.
    const mailId = await recordStaffEmail(ctx, {
      kind: 'test',
      pressedBy: me._id,
      sentAt: now,
      recipients: hasAddress ? 1 : 0,
      accepted: 0,
      pushes,
      pushesOk: 0,
      pending: true,
    });
    await ctx.scheduler.runAfter(0, internal.machineryNotifications.deliverTest, {
      mailId,
      userId: me._id,
    });
    // `deliverTest` clears `pending` in its `finally`, which a killed action never reaches: past the
    // action limit the record stops reading as sending all the same ({@link abandonTest}).
    await ctx.scheduler.runAfter(
      CRON_KILLED_AFTER_MS,
      internal.machineryNotifications.abandonTest,
      {
        mailId,
      },
    );
    return { actionId, mailId };
  },
});

/**
 * Where a test goes: the presser's own live tokens and address, read by their id — nothing about
 * anyone else is read. An account on its way out is sent nothing.
 */
export const testTargets = internalQuery({
  args: { userId: v.id('profiles') },
  returns: v.object({
    tokens: v.array(v.object({ tokenId: v.id('pushTokens'), token: v.string() })),
    email: v.union(v.string(), v.null()),
    clerkUserId: v.union(v.string(), v.null()),
    name: v.string(),
  }),
  handler: async (ctx, { userId }) => {
    const profile = await ctx.db.get(userId);
    if (profile?.status !== 'active' || profile.deletionRequestedAt !== undefined) {
      return { tokens: [], email: null, clerkUserId: null, name: '' };
    }
    const tokens = await liveTokensOf(ctx, userId);
    return {
      tokens: tokens.map((t) => ({ tokenId: t._id, token: t.token })),
      email: profile.email && profile.email.length > 0 ? profile.email : null,
      clerkUserId: profile.clerkUserId,
      name: profile.displayName,
    };
  },
});

export const deliverTest = internalAction({
  args: { mailId: v.id('staffEmails'), userId: v.id('profiles') },
  returns: v.null(),
  handler: async (ctx, { mailId, userId }) => {
    let recipients = 0;
    let accepted = 0;
    let pushes = 0;
    let pushesOk = 0;
    const refCode = mintRefCode();
    try {
      const target = await ctx.runQuery(internal.machineryNotifications.testTargets, { userId });
      const sentAt = Date.now();
      // ── Push: one message per live token of the presser's ─────────────────────────────────────
      const messages: ExpoPushMessage[] = target.tokens.map((t) => ({
        to: t.token,
        title: TEST_PUSH.title,
        body: TEST_PUSH.body,
        channelId: 'default',
        sound: 'default',
      }));
      pushes = messages.length;
      if (messages.length > 0) {
        const tickets = await sendExpoPush(messages);
        const receipts: { id: string; tokenId: Id<'pushTokens'> }[] = [];
        const dead: Id<'pushTokens'>[] = [];
        tickets.forEach((ticket, i) => {
          const owner = target.tokens[i];
          if (!owner) return;
          if (ticket.status === 'ok') {
            pushesOk++;
            receipts.push({ id: ticket.id, tokenId: owner.tokenId });
          } else if (isDeviceNotRegistered(ticket)) {
            dead.push(owner.tokenId);
          } else {
            // Its class, never its message, which can name the token.
            console.warn(`Test push ticket error: ${expoErrorKind(ticket)}`);
          }
        });
        if (dead.length > 0) {
          await ctx.runMutation(internal.notificationDelivery.disableTokens, {
            tokenIds: dead,
            sentAt,
          });
        }
        // Receipts as delivery checks them, with no run: a dead token still retires.
        if (receipts.length > 0) {
          await ctx.scheduler.runAfter(
            NOTIFICATION_RECEIPT_DELAY_MS,
            internal.notificationDelivery.checkPushReceipts,
            { tickets: receipts, sentAt },
          );
        }
      }
      // ── Email: the presser's own address, Clerk's when the profile has none ───────────────────
      let to = target.email;
      if (to === null && target.clerkUserId !== null) {
        to = await clerkEmailForSubject(target.clerkUserId);
        if (to) {
          await ctx.runMutation(internal.notificationDelivery.cacheEmail, { userId, email: to });
        }
      }
      // Never to the support address (B06), as no staff mail is: it would come back in as a
      // ticket. Skipped and logged by class, the push half still sent, and the record counts no
      // email — the presser reads that on *To staff*.
      if (to && atSupportAddress(to)) {
        console.warn(SUPPORT_ADDRESS_SKIPPED_LOG);
        to = null;
      }
      if (to) {
        recipients = 1;
        const mail = await renderForSend(
          staffEmail(testEmail(target.name), {
            stamp: hudStamp(Date.now(), STAFF_TIME_ZONE),
            webAppUrl: process.env.WEB_APP_URL ?? '',
          }),
          refCode,
        );
        const sent = await sendRendered(mail, {
          to,
          context: 'test notification',
          refCode,
          kind: 'test',
          meter: ctx,
        });
        if (sent.kind === 'accepted') accepted = 1;
      }
    } finally {
      // Whatever happened above, the record stops reading as sending.
      await ctx.runMutation(internal.machineryNotifications.finishTest, {
        mailId,
        recipients,
        accepted,
        pushes,
        pushesOk,
        ...(recipients > 0 ? { refCode } : {}),
      });
    }
    return null;
  },
});

/** The test's sends counted onto its record, `pending` cleared (called by {@link deliverTest}). */
export const finishTest = internalMutation({
  args: {
    mailId: v.id('staffEmails'),
    recipients: v.number(),
    accepted: v.number(),
    pushes: v.number(),
    pushesOk: v.number(),
    // The email's REF (B08), when an email went: optional so a send in flight at the deploy finishes.
    refCode: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.mailId);
    if (row?.kind !== 'test' || row.pending !== true) return null;
    await ctx.db.patch(args.mailId, {
      ...(args.refCode !== undefined && EMAIL_REF_PATTERN.test(args.refCode)
        ? { refCode: args.refCode }
        : {}),
      recipients: staffEmailCount(args.recipients),
      accepted: staffEmailCount(args.accepted),
      pushes: staffEmailCount(args.pushes),
      pushesOk: staffEmailCount(args.pushesOk),
      pending: undefined,
    });
    return null;
  },
});

/**
 * A test still `pending` past the action limit: its `deliverTest` was killed before its `finally`
 * (or never started). The record stops reading as sending, its counts as they were at the press
 * (nothing accepted). A test already finished is left alone.
 */
export const abandonTest = internalMutation({
  args: { mailId: v.id('staffEmails') },
  returns: v.null(),
  handler: async (ctx, { mailId }) => {
    const row = await ctx.db.get(mailId);
    if (row?.kind !== 'test' || row.pending !== true) return null;
    await ctx.db.patch(mailId, { pending: undefined });
    return null;
  },
});
