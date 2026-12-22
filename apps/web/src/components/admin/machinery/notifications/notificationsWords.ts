/**
 * **Every word Machinery › Notifications draws itself** (B01-8g-2, D386–D391): the head, its tiles,
 * the cron strip, the tick list, a tick's detail and the reads' toasts. The *To staff* tab's words are
 * W-B's (`staff/`). Relaxed and plain, US spelling; no decision numbers, no phase tokens, no dollars.
 *
 * **Counts and kinds only** (N2): a notification is named by its kind (*Digest*, *Helpful*), never by
 * who got it, what it said or when it was read. Nothing here is about the ice (D3): these words say
 * whether the app's messages went out, never whether anywhere is safe.
 */

import type { NotificationType } from '@skating/core';
import { plural } from '@/lib/ages';

const n = (x: number) => x.toLocaleString('en-US');

// ── The head ────────────────────────────────────────────────────────────────────────────────────

export const TITLE = 'Notifications';
export const KICKER = 'The inbox, Expo push and Resend email · on Convex';

export const TILE_QUEUE = 'In the queue now';
/**
 * The three day-counter tiles: the counter keeps UTC days, so *today* on them is the UTC day and
 * each says so (the head names the viewer's zone for every time).
 */
export const TILE_INBOXES = 'To inboxes · today, UTC';
export const TILE_PUSH = 'Push · today, UTC';
export const TILE_EMAIL = 'Email · today, UTC';
export const TILE_PARKED = 'Parked';

export const ROWS = 'rows';
export const rowsUnit = (x: number) => (x === 1 ? 'row' : 'rows');
export const SENT = 'sent';
export const ticketsOk = (sent: number) => `of ${n(sent)} tickets ok`;
/** A figure a capped read stopped counting at: *100+*. */
export const capped = (x: number) => `${n(x)}+`;
/** A figure a read hasn't given. */
export const UNKNOWN = '—';

export const settling = (x: number) => `${n(x)} settling`;
export const forDigest = (x: number) => `${n(x)} wait for 8 pm`;
export const due = (x: number) => `${n(x)} due`;
/** The flush is behind: due rows older than a couple of its minutes. */
export const dueBehind = (x: number) => `${n(x)} due · the flush is behind`;
export const NOTHING_WAITING = 'Nothing waiting';
export const droppedAtRecheck = (x: number) => `${n(x)} dropped at the re-check`;
export const expired = (x: number) => `${n(x)} expired`;
export const phonesRetired = (x: number) => `${plural(x, 'phone', 'phones')} retired`;
export const pushErrors = (x: number) => `${plural(x, 'error', 'errors')}`;
export const failed = (x: number) => `${n(x)} failed`;
export const skipped = (x: number) => `${n(x)} skipped`;
export const NOTHING_YET_TODAY = 'Nothing yet today';
export const skatePrompts = (x: string) => `${x} skate ${x === '1' ? 'prompt' : 'prompts'}`;
/** The parked prompts are retried by Health's own *Retry parked recurring work*, once a day. */
export const PROMPTS_RETRIED_ON = 'Prompts retry once a day on';
export const HEALTH_LINK = 'Health';
/** The last 30 days' total on a tile: a floor when a day of the window may not have been counted. */
export const month = (total: number, floor: boolean) =>
  floor ? `Last 30 days · at least ${n(total)}` : `Last 30 days · ${n(total)}`;

// ── The cron strip ──────────────────────────────────────────────────────────────────────────────

/** Each cron's name on its card and its drawer tab. */
export const CRON_LABEL = {
  'flush notification queue': 'Flush the queue',
  'retry parked notifications': 'Retry parked notifications',
  'prompt unreported skates': 'Prompt unreported skates',
  'invite watch skates': 'Invite watch skates',
} as const;
export const CRON_TAB = {
  'flush notification queue': 'Flush',
  'retry parked notifications': 'Retry',
  'prompt unreported skates': 'Prompt',
  'invite watch skates': 'Invite',
} as const;
/** The sparse flush: its quiet ticks are kept once an hour, so its time can be an hour old. */
export const QUIET_HOURLY = 'quiet ticks recorded hourly';
export const parkedNow = (x: string) => `${x} parked`;
export const prompted = (x: number) => `${n(x)} prompted`;
/** The prompt sweep's count from the day counter: its UTC day, said so. */
export const promptedToday = (x: number) => `${n(x)} prompted today, UTC`;
export const STRIP_LABEL = 'The crons';
export const DRAWER_PIPELINE = 'Notifications';
/** The retry's press (Health's *Run now*, in this page's words). */
export const RETRY_NOW = 'Retry parked now';
/** Why the flush and the prompt sweep can't be pressed (the bar's *Runs on schedule only · …*). */
export const SCHEDULE_ONLY_REASON = {
  'flush notification queue': 'It already runs every minute, so there’s nothing to hurry.',
  'prompt unreported skates':
    'A press would send real pushes to skaters, and it runs every hour anyway.',
  'invite watch skates':
    'A press would send real pushes to skaters, and it runs every five minutes anyway.',
} as const;
export const CRON_BAR = 'This cron';

// ── The list ────────────────────────────────────────────────────────────────────────────────────

export const TAB_SKATERS = 'To skaters';
export const TAB_STAFF = 'To staff';
export const TAB_GROUPS = 'Groups';
export const TABS_LABEL = 'Who it went to';
export const LIST_LABEL = 'The flush’s ticks';
export const DETAIL_LABEL = 'The tick';
export const BACK_TO_LIST = 'Back to the ticks';
export const NO_TICKS = 'No ticks in the last 30 days';
/** The URL names a tick older than the pages read so far: never another tick in its place. */
export const TICK_NOT_LOADED =
  'That tick isn’t loaded yet. Older ticks load as you scroll the list.';
export const NO_TICKS_HINT =
  'A tick is kept when it writes to an inbox, drops a row or lets one expire. Until then, each minute is quiet.';
export const OLDER_ON_SCROLL = 'Older ticks load as you scroll';
export const LOADING_OLDER = 'Loading older ticks';
export const ALL_LOADED = 'That’s every tick kept';

/** A row's channel tags. */
export const TAG = { push: 'Push', email: 'Email', dropped: 'Dropped' } as const;

/** What a notification type is called on this page: its kind, never its words to a person. */
export const TYPE_WORDS: Readonly<
  Record<NotificationType, { title: string; one: string; many: string }>
> = {
  activity_detected: { title: 'Skate prompt', one: 'skate prompt', many: 'skate prompts' },
  bounty_request: { title: 'Bounty ask', one: 'bounty ask', many: 'bounty asks' },
  hazard_confirmation: { title: 'Hazard update', one: 'hazard update', many: 'hazard updates' },
  bounty_answered: { title: 'Bounty answered', one: 'bounty answered', many: 'bounties answered' },
  report_rated: { title: 'Helpful', one: 'helpful', many: 'helpfuls' },
  report_commented: { title: 'Comment', one: 'comment', many: 'comments' },
  content_flag_resolved: { title: 'Flag ruled on', one: 'flag ruling', many: 'flag rulings' },
  favorite_report: {
    title: 'New report on a favorite',
    one: 'favorite report',
    many: 'favorite reports',
  },
  nearby_report_digest: { title: 'Digest', one: 'digest', many: 'digests' },
  great_report_nearby: {
    title: 'Great report nearby',
    one: 'great report nearby',
    many: 'great reports nearby',
  },
  moderator_decision: {
    title: 'Moderator decision',
    one: 'moderator decision',
    many: 'moderator decisions',
  },
  // Written by email in, not by a tick: listed because every type is (B06, D432).
  support_email_received: {
    title: 'Support email arrived',
    one: 'support email notice',
    many: 'support email notices',
  },
  accident_report: {
    title: 'Accident report',
    one: 'accident report',
    many: 'accident reports',
  },
  thin_ice_report: {
    title: 'Thin ice report',
    one: 'thin ice report',
    many: 'thin ice reports',
  },
};

/** A tick that wrote nothing: what it did instead. */
export const titleDropped = (title: string) => `${title}, dropped`;
export const TITLE_EXPIRED = 'Expired';
export const TITLE_NOTHING = 'Nothing written';
export const written = (x: number) => `${n(x)} written`;
export const dropped = (x: number) => `${n(x)} dropped`;
export const pushes = (x: number) => plural(x, 'push', 'pushes');
export const emails = (x: number) => plural(x, 'email', 'emails');
export const neverReportedBack = (x: number) => `${n(x)} never reported back`;
export const WAITING_ON_RECEIPTS = 'Waiting on receipts';
export const WAITING_ON_DELIVERY = 'Waiting on delivery';

// ── A tick's detail ─────────────────────────────────────────────────────────────────────────────

export const BADGE_WRITTEN = 'Written';
export const BADGE_DROPPED = 'Dropped';
export const BADGE_EXPIRED = 'Expired';
export const BADGE_QUIET = 'Nothing written';
export const BADGE_FAILED = 'Failed';
export const BADGE_CUT_OFF = 'Cut off';

export const STAT_WRITTEN = 'Written';
export const fromRows = (x: number) => `From ${plural(x, 'queue row', 'queue rows')}`;
export const STAT_FLUSH = 'Flush';
export const passUnit = (x: number) => (x === 1 ? 'pass' : 'passes');
export const morePasses = (x: number) => `First pass · ${n(x)} more followed`;
export const ONE_PASS = 'All in one pass';
export const STAT_READS = 'Reads';
export const readsOf = (budget: number) => `of ${n(budget)}`;
export const READ_BUDGET = 'The flush’s read budget';
/** A run of several passes: its reads summed across them, each held to the budget alone. */
export const readsAcross = (passes: number) => `across ${n(passes)} passes`;
export const perPassBudget = (budget: number) => `Each pass stops by ${n(budget)}`;
export const STAT_BATCHES = 'Delivery batches';
export const batchSize = (rows: number) => `Up to ${n(rows)} rows each`;

export const SECTION_FLOW = 'This tick, end to end';
export const SECTION_TYPES = 'What this tick sent';
export const TYPES_NOTE = 'By kind, as the flush counted them';
export const SECTION_LOG = 'This tick’s log';

export const FLOW_DUE = (time: string) => `Due at ${time}`;
export const FLOW_RECHECK = 'Re-check';
export const FLOW_INBOXES = 'Inboxes';
export const FLOW_SENT = 'Sent on';
export const FLOW_AFTER = 'After 15 min';

export const QUEUE_ROWS = 'Queue rows';
export const STILL_TRUE = 'Still true';
export const STILL_TRUE_SUB = 'Each person can still get it, and their toggle is still on';
export const PLATE_DROPPED = 'Dropped';
export const DROPPED_SUB = 'What it was about is gone, or a toggle went off';
export const PLATE_EXPIRED = 'Expired';
export const EXPIRED_SUB = 'More than 12 hours past when it was due';
export const PLATE_FAILED = 'Failed';
export const failedSub = (parked: number) =>
  parked > 0
    ? `${n(parked)} parked · the hourly retry picks them up`
    : 'They’ll be tried again next minute';
export const PLATE_WRITTEN = 'Written';
export const foldedSub = (rows: number, into: number) =>
  `${plural(rows, 'row', 'rows')} became ${n(into)}: a person’s digests fold into one`;
export const PLATE_PUSH = 'Push · Expo';
export const TICKETS_OK = 'tickets ok';
export const ofSent = (sent: number) => `Of ${n(sent)} sent`;
export const PLATE_EMAIL = 'Email · Resend';
export const skippedSub = (x: number) => `${n(x)} skipped: no address or unsubscribe link on file`;
export const NOTHING_SENT = 'Nothing to send';
export const PLATE_RECEIPTS = 'Receipts';
export const receiptsDueBy = (time: string) => `Receipts due by ${time}`;
export const deliveryDueBy = (time: string) => `Delivery due by ${time}`;
export const OK = 'ok';
export const ofChecked = (checked: number) => `Of ${n(checked)} checked`;
export const receiptErrors = (x: number) => `${plural(x, 'error', 'errors')}`;
export const NO_RECEIPTS = 'No pushes to check';
export const PLATE_RETIRED = 'Retired';
export const RETIRED_SUB = 'Until the app opens on it again';
export const phoneUnit = (x: number) => (x === 1 ? 'phone' : 'phones');
export const PLATE_UNREPORTED = 'Never reported back';
export const UNREPORTED_SUB =
  'Stopped waiting on a delivery batch or receipt check. The tick itself went fine.';

export const COL_TYPE = 'Kind';
export const COL_WRITTEN = 'Written';
export const COL_DROPPED = 'Dropped';
export const NO_TYPES = 'This tick didn’t count any kinds';

// ── Count words (the runs drawer's columns and outcomes) ────────────────────────────────────────

/**
 * **Every count the three crons and the day counter report**, in words: each key of core's
 * `NOTIFICATIONS_COUNTS` and `NOTIFICATION_DAY_KEYS` (the per-kind keys from {@link TYPE_WORDS}).
 * A test holds this to core's lists, so a new key never shows up as its code name.
 */
export const COUNT_WORDS: Readonly<Record<string, string>> = {
  rows: 'Queue rows',
  written: 'Written',
  dropped: 'Dropped',
  expired: 'Expired',
  failed: 'Failed',
  parked: 'Parked',
  batches: 'Delivery batches',
  reads: 'Reads',
  passes: 'Passes',
  tried: 'Tried',
  forgotten: 'Forgotten',
  scanned: 'Skates looked at',
  prompted: 'Prompted',
  superseded: 'Superseded',
  settled: 'Settled',
  reminded: 'Reminded',
  pushMessages: 'Pushes sent',
  pushOk: 'Push tickets ok',
  pushErrors: 'Push errors',
  deadTokens: 'Phones retired',
  emailed: 'Emails sent',
  emailFailed: 'Emails failed',
  emailSkipped: 'Emails skipped',
  receiptsChecked: 'Receipts checked',
  receiptsOk: 'Receipts ok',
  receiptErrors: 'Receipt errors',
  unreported: 'Never reported back',
};

// ── The status bar ──────────────────────────────────────────────────────────────────────────────

export const DIGEST_HOUR = 'Digests go out at 8 pm in each person’s own time zone';

// ── The reads' toasts (D268: never inline) ──────────────────────────────────────────────────────

export const QUEUE_FAILED = 'The queue didn’t load.';
export const TODAY_FAILED = 'Today’s counts didn’t load.';
export const DAYS_FAILED = 'The last 30 days didn’t load.';
