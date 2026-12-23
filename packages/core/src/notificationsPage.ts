/**
 * **Machinery › Notifications' shared facts** (B01-8g-2, D386–D391): its four crons, what
 * each reports, the day counter's keys, the staff mail record's kinds, and the clocks a run that waits
 * on delivery and on Expo's receipts keeps.
 *
 * The founder's rulings (2026-12-02) this module encodes:
 *
 * - **N1 (a)**: a run row for every flush tick that changed something; the one-line fallback, *a row
 *   only when something went wrong*, is {@link NOTIFICATIONS_FLUSH_CHANGED_FALLBACK} swapped into
 *   {@link NOTIFICATIONS_COUNTS}' flush `changed` — the one place the `worked` rule is kept.
 * - **N2 (a)**: counts and kinds only. Every key here is a count; a notification type is a *kind*
 *   ({@link notificationTypeCountKey}), never a person, a message or a read time.
 * - **N3 (a)**: the head's numbers come from the day counter ({@link NOTIFICATION_DAY_KEYS}) or one
 *   bounded queue read; nothing about how people behave.
 * - **N4 (b)**: a tick's run follows its messages through delivery and Expo's receipts: the delivery
 *   and receipt keys below are added to the flush's (or the retry's) run after the tick, and the run
 *   keeps what it still owes (`cronRuns.owed`, {@link deliveryOwedUntil}, {@link receiptsOwedUntil}).
 * - **N5 (a)**: *Send a test to me*, refused within {@link TEST_SEND_COOLDOWN_MS} of the last press.
 * - **N6 (b)**: a `staffEmails` record per staff email ({@link STAFF_EMAIL_KINDS}): kind, time, how
 *   many staff, how many Resend accepted, a reference. No body, no address.
 *
 * The Convex package's tests hold these to the registry (`cronJobs.ts`) and to `HEALTH_FAMILY_OF`.
 */

import type { CronCountSpec } from './cronFamilyPage';
import { CONVEX_ACTION_LIMIT_MS } from './cronLiveness';
import { NOTIFICATION_TYPES, type NotificationType } from './notifications';

/** The Notifications family's crons (core's `HEALTH_FAMILY_OF` says `notifications` for each). */
export const NOTIFICATIONS_JOBS = [
  'flush notification queue',
  'retry parked notifications',
  'prompt unreported skates',
  'invite watch skates',
] as const;
export type NotificationsJob = (typeof NOTIFICATIONS_JOBS)[number];

/** The flush: the cron whose runs are the page's tick list. */
export const NOTIFICATIONS_FLUSH_JOB = 'flush notification queue' satisfies NotificationsJob;
/** The hourly retry of parked rows: it delivers too, so its runs carry delivery's keys as well. */
export const NOTIFICATIONS_RETRY_JOB = 'retry parked notifications' satisfies NotificationsJob;
/** The hourly prompt sweep: it enqueues; the next flush delivers. */
export const NOTIFICATIONS_PROMPT_JOB = 'prompt unreported skates' satisfies NotificationsJob;
/**
 * The five-minute sweep of watch makers' skates (B09 §5.1): their invitations, their evening
 * reminders, and the 14-day expiry. It enqueues; the next flush delivers.
 */
export const NOTIFICATIONS_INVITE_JOB = 'invite watch skates' satisfies NotificationsJob;

/** A count of one notification type, by kind of outcome: `written_report_rated`, `dropped_…`. */
export type NotificationTypeCountKey = `${'written' | 'dropped'}_${NotificationType}`;

/**
 * The count key for `n` notifications of `type` written to inboxes or dropped at the re-check (N2:
 * a type is a kind). Every key matches the recorder's count-key rule (a letter, then letters, digits
 * or `_`, at most 64).
 */
export function notificationTypeCountKey(
  outcome: 'written' | 'dropped',
  type: NotificationType,
): NotificationTypeCountKey {
  return `${outcome}_${type}`;
}

const TYPE_COUNT_KEYS: readonly NotificationTypeCountKey[] = NOTIFICATION_TYPES.flatMap((type) => [
  notificationTypeCountKey('written', type),
  notificationTypeCountKey('dropped', type),
]);

/**
 * **What delivery and the receipts add to a tick's run** (N4 (b)), after the tick: Expo's tickets
 * (`pushMessages` sent, `pushOk`, `pushErrors` other than a dead device), `deadTokens` (tickets or
 * receipts that said the device is gone; each token retired), `emailed` / `emailFailed` (Resend),
 * `emailSkipped` (due an email but with no address or unsubscribe link, so never sent),
 * `receiptsChecked` / `receiptsOk` / `receiptErrors` (Expo's receipts, 15 minutes on), and
 * `unreported` (a delivery batch or a receipt check that never reported back by its clock: the run
 * stopped waiting on it, `cronRuns.settleOwedRuns`). None of them is a change the tick made: a tick
 * is a run because of what it wrote to inboxes.
 */
export const NOTIFICATION_DELIVERY_KEYS = [
  'pushMessages',
  'pushOk',
  'pushErrors',
  'deadTokens',
  'emailed',
  'emailFailed',
  'emailSkipped',
  'receiptsChecked',
  'receiptsOk',
  'receiptErrors',
  'unreported',
] as const;
export type NotificationDeliveryKey = (typeof NOTIFICATION_DELIVERY_KEYS)[number];

/**
 * **What each Notifications cron reports** (D376's rule, N1): its counts, and the ones that mean it
 * changed something — a tick that wrote to inboxes, dropped a row at the re-check or expired one past
 * its window is a run; a tick whose rows only failed or parked is quiet (its failures are its failing
 * work on Health, as Retention's are). `rows` is the queue rows a tick took off the queue, `batches`
 * the delivery batches it scheduled (up to 200 inbox rows each), `reads` the flush's read tally
 * against its budget, `passes` its self-continuations (added to the tick's run as they end).
 */
export const NOTIFICATIONS_COUNTS: Readonly<Record<NotificationsJob, CronCountSpec>> = {
  'flush notification queue': {
    keys: [
      'rows',
      'written',
      'dropped',
      'expired',
      'failed',
      'parked',
      'batches',
      'reads',
      'passes',
      ...TYPE_COUNT_KEYS,
      ...NOTIFICATION_DELIVERY_KEYS,
    ],
    changed: ['written', 'dropped', 'expired'],
  },
  'retry parked notifications': {
    keys: [
      'tried',
      'written',
      'dropped',
      'expired',
      'failed',
      'batches',
      'forgotten',
      'passes',
      ...TYPE_COUNT_KEYS,
      ...NOTIFICATION_DELIVERY_KEYS,
    ],
    changed: ['written', 'dropped', 'expired'],
  },
  'prompt unreported skates': {
    keys: ['scanned', 'prompted', 'superseded', 'settled', 'failed', 'parked', 'passes'],
    changed: ['prompted', 'superseded', 'settled'],
  },
  'invite watch skates': {
    keys: [
      'scanned',
      'prompted',
      'superseded',
      'settled',
      'reminded',
      'expired',
      'failed',
      'parked',
    ],
    changed: ['prompted', 'superseded', 'settled', 'reminded', 'expired'],
  },
};

/**
 * **N1's fallback** (a run only when something went wrong): put this in the flush's `changed` above
 * if the usage page disagrees with a run per delivering tick. Nothing else changes: the day counter
 * still counts every run's work, and the head still reads it.
 */
export const NOTIFICATIONS_FLUSH_CHANGED_FALLBACK = [
  'dropped',
  'expired',
  'failed',
  'parked',
] as const;

// ── The day counter (N3) ──────────────────────────────────────────────────────────────────────────

/**
 * **The day counter's keys** (`notificationDays.counts`): one UTC day's sums of the delivering runs'
 * counts (the flush's and the retry's), the prompt sweep's `prompted`, and the same per-type keys.
 * Written only by `lib/notificationDays.ts`, and only with a run's counts (a tick that is a run, or an
 * addition that reached its run), so the day's totals equal the sums of its runs' (the property the
 * server's tests hold). Keyed by the UTC day of the tick, never of the delivery: a receipt checked
 * after midnight counts to its tick's day.
 */
export const NOTIFICATION_DAY_KEYS = [
  'written',
  'dropped',
  'expired',
  'batches',
  'prompted',
  ...NOTIFICATION_DELIVERY_KEYS,
  ...TYPE_COUNT_KEYS,
] as const;
export type NotificationDayKey = (typeof NOTIFICATION_DAY_KEYS)[number];

/** How long a day counter row is kept: the page's 30 days and five of slack (as `cronDays`). */
export const NOTIFICATION_DAY_KEEP_DAYS = 35;

/**
 * **Who adds to a day** (D388): one `notificationDays` row per UTC day *and writer*, summed
 * on read, so writers that run at once never contend on one row. A flush tick and every delivery
 * batch and receipt check of the minute before it would otherwise patch the same row, and a tick that
 * lost its retries to them failed whole. `flush` and `retry` are those jobs' own ticks (with what
 * their settle stops waiting on); `pass` their continuations; `prompt` the skate-prompt sweep, tick
 * and passes; `invite` the watch skates' sweep; `delivery` what delivery batches and receipt checks
 * add to their runs.
 */
export const NOTIFICATION_DAY_WRITERS = [
  'flush',
  'retry',
  'pass',
  'prompt',
  'invite',
  'delivery',
] as const;
export type NotificationDayWriter = (typeof NOTIFICATION_DAY_WRITERS)[number];

// ── The flush's bounds (the server's, the page's words) ──────────────────────────────────────────

/**
 * Document reads one flush transaction spends before it stops and hands the rest to its
 * continuation (`notifications.FLUSH_READ_BUDGET`): Convex fails a function past 4,096 reads, and the
 * flush's tally is an estimate, so this leaves a wide margin. The page's *Reads N of 3,000* reads it.
 */
export const NOTIFICATIONS_FLUSH_READ_BUDGET = 3_000;

/**
 * Inbox rows per delivery action (`lib/notificationQueue.DELIVERY_BATCH`): the flush chunks what it
 * wrote into batches of this many, so one action's reads and sends stay bounded. The page's
 * *Delivery batches · up to 200 each* reads it.
 */
export const NOTIFICATIONS_DELIVERY_BATCH = 200;

// ── What a run still owes (N4 (b)) ────────────────────────────────────────────────────────────────

/** Expo asks for receipts at least 15 minutes after the send (`notificationDelivery`'s delay). */
export const NOTIFICATION_RECEIPT_DELAY_MS = 15 * 60 * 1000;

/**
 * When a delivery batch scheduled at `at` must have reported by: an action's limit and a minute. Past
 * it, the run stops waiting (`cronRuns.settleOwedRuns`): the batch counts as `unreported`.
 */
export function deliveryOwedUntil(at: number): number {
  return at + CONVEX_ACTION_LIMIT_MS + 60_000;
}

/** When a receipt check for a send at `sentAt` must have reported by: the delay, its run, a minute. */
export function receiptsOwedUntil(sentAt: number): number {
  return sentAt + NOTIFICATION_RECEIPT_DELAY_MS + CONVEX_ACTION_LIMIT_MS + 60_000;
}

// ── Staff mail (N6) and the test send (N5) ────────────────────────────────────────────────────────

/**
 * **What a staff email was about** (`staffEmails.kind`): each sender's own kind. `seasonWatch` is the
 * watch's four emails (the email's own kind in `ref`), `imagery` the live imagery alert,
 * `supportDigest` the Support lane's email (at most one an hour, counts only, to every staff member),
 * the rest operator alerts by their trigger — `supportTicket` is now a safety ticket's, the one kind of
 * ticket still mailed at once; `inboundFailed` that an email to support could not be brought in, and
 * `inboundCapped` that the day's cap on emailed tickets was reached (B06-2, each at most once a New
 * York day, to every staff member, naming no sender); `supportImagesCapped` that a day's cap on
 * emailed images was filled or refused an image, so any more are listed and not kept (B06-6, the
 * same once a day, no sender), and `supportImagesFull` that the room for kept images is used up
 * (B06-6, once a day on a throttle of its own); `supportImagesNearCap` and `supportImagesNearFull`
 * that the same two are near (core's `IMAGE_NEAR_SHARE` of each), images still being kept (each
 * once a day on a throttle apart from the full ones', and never after that cap's full one);
 * `quotaCeiling` that OpenRouteService, Geoapify or Open-Meteo reached its day's ceiling (B07-2, once
 * a UTC day per service, its key in `ref`); `test` is *Send a test to me* (its pushes counted too).
 */
export const STAFF_EMAIL_KINDS = [
  'supportTicket',
  'supportDigest',
  'inboundFailed',
  'inboundCapped',
  'supportImagesCapped',
  'supportImagesFull',
  'supportImagesNearCap',
  'supportImagesNearFull',
  'safetyFlag',
  // Someone went through the ice (D503): every accident report, as it's posted, to every staff member.
  'accidentReport',
  'contradiction',
  'clerkLocks',
  'clerkFailed',
  'exportStuck',
  // A deleted account's analytics that PostHog wouldn't take (B07-4): deleted by hand.
  'analyticsEraseFailed',
  'imagery',
  'seasonWatch',
  // Sign-in codes past their hourly mark (B08, D444): a heads-up, never a block.
  'authCodes',
  'authSendFailing',
  // A shared service's day reached its ceiling (B07-2): once a UTC day per service, every staff member.
  'quotaCeiling',
  'test',
] as const;
export type StaffEmailKind = (typeof STAFF_EMAIL_KINDS)[number];

/**
 * How a staff email was addressed, as its sender records it on the `staffEmails` row (`sentTo`):
 * the one operator address (`operatorAlerts.send`, and a fan-out that found no staff member with an
 * address), every active moderator and admin, or admins only. A test send records none (it went to
 * whoever pressed it), and nor does a row written before senders recorded it: those read by the
 * kind's sender at the time.
 */
export const STAFF_EMAIL_SENT_TO = ['operator', 'staff', 'admins'] as const;
export type StaffEmailSentTo = (typeof STAFF_EMAIL_SENT_TO)[number];

/**
 * Where a season email's button goes (the season watch's own four emails, its `staffEmails.ref`): the
 * *opened* and *imagery* emails ask for *Start imagery*, which lives on Machinery › Imagery; *winter*
 * and *closed* — and a kind this doesn't know — are the watch's own news, on the Seasons page. The
 * email's button and the *To staff* tab's link read this one rule.
 */
export function seasonEmailLink(
  kind: string | null,
): '/admin/machinery/imagery' | '/admin/seasons' {
  return kind === 'opened' || kind === 'imagery' ? '/admin/machinery/imagery' : '/admin/seasons';
}

/** How long a staff email record is kept: the page's 30 days and five of slack. */
export const STAFF_EMAIL_KEEP_DAYS = 35;

/** *Send a test to me* is refused this soon after the last press, anyone's (N5). */
export const TEST_SEND_COOLDOWN_MS = 60_000;
