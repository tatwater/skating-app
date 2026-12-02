/**
 * **Machinery › Notifications' own reads, and its one press** (B01-8g-2, provisional D390–D396),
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
 * - **`days({ day })`** — the day counter's rows (`notificationDays.by_day`) for the 29 UTC days before
 *   `day`: the head's 30-day totals with today's. Day-keyed: re-runs about once a day.
 * - **`today({ day })`** — that day's row live (it is patched by every delivering run, so paced).
 * - **`staffMail({ day })`** — the *To staff* tab (N6 (b)): the staff email records of the 30 days
 *   ending with `day` (`staffEmails.by_sent`, newest first, at most {@link STAFF_MAIL_LISTED} + 1).
 *   Kind, time, counts, a reference: never a body, an address or a name. Rare rows; not paced.
 * - **`sendTest()`** — *Send a test to me* (N5 (a)): `machinery.notifications` (admin-only). Refused,
 *   thrown, one sentence each (a toast): within core's `TEST_SEND_COOLDOWN_MS` of the last press,
 *   anyone's ({@link TEST_SENT_RECENTLY}); the presser with no live phone and no address on file
 *   ({@link NOWHERE_TO_SEND}). Otherwise one audit row (`send_test_notification` on the presser's own
 *   `user`), a `staffEmails` row (`kind: 'test'`, `pending`) inserted at the press, and
 *   {@link deliverTest} scheduled. A real send: nobody but the founder presses it on dev.
 * - **`deliverTest`** (internal action) — the push to the presser's own live tokens (`lib/expoPush`)
 *   and one email to their own address (`lib/resend`), the same transports a skater's notification
 *   goes through; its counts patched onto the test's record ({@link finishTest}). Never a skater.
 *
 * Every read is `machinery.read` (admin) and answers counts and kinds: nothing about a person (N2).
 *
 * **The seams**: argument and return validators are final; bodies throw `not built yet` until S-B.
 */

import { STAFF_EMAIL_KINDS } from '@skating/core';
import { v } from 'convex/values';
import { internalAction, internalMutation, mutation, query } from './_generated/server';
import { requireCapability } from './lib/auth';
import { literals } from './lib/validators';

/** Unparked queue rows `queue` counts at most, plus one to say *100+*. */
export const QUEUE_CAP = 100;
/** Parked rows (notifications, prompts) `queue` counts at most, plus one to say *20+*. */
export const PARKED_CAP = 20;
/** Staff email records `staffMail` lists at most; one more read says there were more. */
export const STAFF_MAIL_LISTED = 100;

/** The press refused within a minute of the last (N5). Plain words: it is a toast. */
export const TEST_SENT_RECENTLY = 'A test just went out. Give it a minute.';
/** The press refused when the presser has no live phone and no address on file (N5). */
export const NOWHERE_TO_SEND =
  "There's nowhere to send it yet. Open the app on your phone first, or add an email address.";

const NOT_BUILT = 'not built yet';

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

export const queue = query({
  args: { now: v.number() },
  returns: queueView,
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.read');
    throw new Error(NOT_BUILT);
  },
});

export const days = query({
  args: { day: v.number() },
  returns: notificationDaysView,
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.read');
    throw new Error(NOT_BUILT);
  },
});

export const today = query({
  args: { day: v.number() },
  returns: notificationTodayView,
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.read');
    throw new Error(NOT_BUILT);
  },
});

export const staffMail = query({
  args: { day: v.number() },
  returns: staffMailView,
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.read');
    throw new Error(NOT_BUILT);
  },
});

export const sendTest = mutation({
  args: {},
  returns: sendTestReceipt,
  handler: async (ctx) => {
    await requireCapability(ctx, 'machinery.notifications');
    throw new Error(NOT_BUILT);
  },
});

export const deliverTest = internalAction({
  args: { mailId: v.id('staffEmails'), userId: v.id('profiles') },
  returns: v.null(),
  handler: async () => {
    throw new Error(NOT_BUILT);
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
  },
  returns: v.null(),
  handler: async () => {
    throw new Error(NOT_BUILT);
  },
});
