import type { api } from '@skating/convex/api';
import {
  NOTIFICATION_TYPES,
  NOTIFICATIONS_DELIVERY_BATCH,
  NOTIFICATIONS_FLUSH_READ_BUDGET,
  type NotificationDayKey,
  type NotificationsJob,
  type NotificationType,
  notificationTypeCountKey,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { cronSubLine, whenSlot } from '../crons/CronCard';
import { dayWords, tookWords } from '../crons/cronFormat';
import type { CronTone } from '../crons/cronModel';
import type { CronRunView } from '../crons/cronViews';
import { countsLine } from '../crons/cronWords';
import type { FamilyStatView } from '../family/familyModel';
import { readingOf, workOfCron } from '../health/healthModel';
import type { HealthCronView } from '../machineryTypes';
import { clock } from '../runs/runFormat';
import * as N from './notificationsWords';

/**
 * **Machinery › Notifications' reads, as the server types them** (B01-8g-2, D386–D391). The page is
 * the family scaffold's frame, head, detail slots, runs pane and `FamilyAction`'s `custom` press, with
 * its own list: the flush's runs as a tick list on *To skaters* (`machineryCrons.runsPage` / `runLog`),
 * the staff email records on *To staff*. Its own reads (`machineryNotifications.ts`, all
 * `machinery.read`):
 *
 * - `queue({ now })` — *In the queue now* (unparked rows to 100, split due · settling · for a digest's
 *   8 pm; `capped` past the cap) and the parked counts (notifications and skate prompts, each to 20);
 *   paced at ten minutes.
 * - `days({ day })` / `today({ day })` — the day counter (D388): one `notificationDays` row per UTC day
 *   **and writer**, which the server sums per day (`dayTotalsOf`) before answering, so the page sees
 *   one row a day — `days` the 29 UTC days before `day`, oldest first, a day with nothing counted
 *   absent; `today` that day's sum, or `row: null` before anything was counted. Today is paced at ten
 *   minutes; the days are day-keyed (re-run about once a day). **The page's day is the UTC day**
 *   (the server's `pageDayOf`, a founder default): the head says so.
 * - `staffMail({ day })` — the *To staff* list (D390): the records of the 30 UTC days ending with
 *   `day`, up to its next midnight, newest first, at most 100 (`more` past that); rare rows, not paced.
 * - `sendTest()` — *Send a test to me* (D389, `machinery.notifications`): the receipt, or a refusal
 *   thrown as one sentence (your own press under a minute ago; nowhere to send it), a toast.
 *
 * A day's and a run's counts are keyed by core's `NOTIFICATION_DAY_KEYS` / `NOTIFICATION_DELIVERY_KEYS`
 * (`emailSkipped`: due an email with no address or unsubscribe link, never sent; `unreported`: a
 * delivery batch or receipt check that never reported back, settled by `cronRuns.settleOwedRuns` — the
 * run stays `ok` and the page reads it as an amber count, never red). A run still waiting on its
 * delivery or receipts carries `owed` / `owedUntil` and never reads as cut off.
 *
 * Counts and kinds only (N2): no name, message, read time or device anywhere on the page. A read
 * failure is a toast (D268). The model below this line is W-A's to write; these types are the seam.
 */

export type NotificationsQueueRead = FunctionReturnType<typeof api.machineryNotifications.queue>;
export type NotificationsDaysRead = FunctionReturnType<typeof api.machineryNotifications.days>;
export type NotificationsTodayRead = FunctionReturnType<typeof api.machineryNotifications.today>;
/** One day's counts, every writer's row already summed by the server. */
export type NotificationDayRow = NotificationsDaysRead['days'][number];
/** A day's counts by key; a key nothing added to is absent (read it as 0). */
export type NotificationDayCounts = Partial<Record<NotificationDayKey, number>>;
export type StaffMailRead = FunctionReturnType<typeof api.machineryNotifications.staffMail>;
/** One staff email record, as the *To staff* tab draws it. */
export type StaffEmailRow = StaffMailRead['mail'][number];
/** *Send a test to me*'s receipt. */
export type SendTestReceipt = FunctionReturnType<typeof api.machineryNotifications.sendTest>;

// ── The model (W-A) ─────────────────────────────────────────────────────────────────────────────
//
// Pure: no clock of its own and no read. The route hands it the reads' answers (`undefined` while
// unanswered or failed: then nothing of that read is drawn as current) and the viewer's `now`.

const DAY = 86_400_000;
const MIN = 60_000;

/** Due rows this much older than their time mean the every-minute flush is behind (amber). */
export const FLUSH_BEHIND_MS = 2 * MIN;

/**
 * **A Notifications run as the page reads it**: the runs read's row, with what it still owes
 * (`owed` / `owedUntil`, D387; `null` when nothing is). A tick still waiting reads as its counts so
 * far, and never as cut off.
 */
export type NotificationRunView = CronRunView;

type Counts = Readonly<Record<string, number>>;
const c = (counts: Counts | null | undefined, key: string): number => {
  const v = counts?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};
const fig = (x: number) => x.toLocaleString('en-US');

/** A count's words (every key core reports, and each kind's two), never its code name. */
export function countWord(key: string): string | undefined {
  const own = N.COUNT_WORDS[key];
  if (own !== undefined) return own;
  const m = /^(written|dropped)_(.+)$/.exec(key);
  if (m === null) return undefined;
  const type = m[2] as NotificationType;
  const words = N.TYPE_WORDS[type];
  if (words === undefined) return undefined;
  return `${words.title} ${m[1] === 'written' ? 'written' : 'dropped'}`;
}

/** The count words lower-cased, as the runs drawer's outcomes say them. */
export function countLabels(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(N.COUNT_WORDS)) out[k] = v.toLowerCase();
  for (const type of NOTIFICATION_TYPES) {
    for (const outcome of ['written', 'dropped'] as const) {
      const key = notificationTypeCountKey(outcome, type);
      out[key] = (countWord(key) ?? key).toLowerCase();
    }
  }
  return out;
}

// ── A tick's kinds ──────────────────────────────────────────────────────────────────────────────

/** One kind in a tick: how many written and dropped. */
export type TickKind = { type: NotificationType; title: string; written: number; dropped: number };

/**
 * **A tick's kinds**, most first (ties in core's order): each notification type with something
 * written or dropped (N2: kinds, never a person or a message).
 */
export function kindsOf(counts: Counts | null | undefined): TickKind[] {
  const out: TickKind[] = [];
  for (const type of NOTIFICATION_TYPES) {
    const written = c(counts, notificationTypeCountKey('written', type));
    const dropped = c(counts, notificationTypeCountKey('dropped', type));
    if (written + dropped > 0)
      out.push({ type, title: N.TYPE_WORDS[type].title, written, dropped });
  }
  // Stable: equal totals keep core's order.
  return out.sort((a, b) => b.written + b.dropped - (a.written + a.dropped));
}

/** A tick's title: its kinds in words (*Digest, helpful, comment*), or what it did instead. */
export function tickTitleOf(counts: Counts | null | undefined): string {
  const kinds = kindsOf(counts);
  const written = c(counts, 'written');
  if (kinds.length === 0) {
    if (c(counts, 'expired') > 0 && written === 0) return N.TITLE_EXPIRED;
    return N.TITLE_NOTHING;
  }
  const [first, ...rest] = kinds.map((k) => k.title);
  const title = [first, ...rest.map((t) => t.toLowerCase())].join(', ');
  return written === 0 && c(counts, 'dropped') > 0 ? N.titleDropped(title) : title;
}

export type TickTag = 'push' | 'email' | 'dropped';

/** A tick's channel tags: push when tickets went out, email when mail did, dropped when it only dropped. */
export function tagsOf(counts: Counts | null | undefined): TickTag[] {
  const tags: TickTag[] = [];
  if (c(counts, 'pushMessages') > 0) tags.push('push');
  if (c(counts, 'emailed') > 0) tags.push('email');
  if (
    tags.length === 0 &&
    c(counts, 'written') === 0 &&
    c(counts, 'dropped') + c(counts, 'expired') > 0
  )
    tags.push('dropped');
  return tags;
}

/**
 * **A tick's sub-line**, counts in kind words: one kind's own noun (*3 digests*), else *4 written*;
 * then what dropped or expired, the phones retired. The never-reported-back count is apart
 * ({@link tickAmberOf}): it is amber, never folded into the plain line.
 */
export function tickSubOf(counts: Counts | null | undefined): string {
  const kinds = kindsOf(counts);
  const parts: string[] = [];
  const written = c(counts, 'written');
  const only = kinds.length === 1 ? kinds[0] : undefined;
  if (written > 0) {
    parts.push(
      only !== undefined && only.written === written
        ? `${fig(written)} ${written === 1 ? N.TYPE_WORDS[only.type].one : N.TYPE_WORDS[only.type].many}`
        : N.written(written),
    );
  }
  if (c(counts, 'dropped') > 0) parts.push(N.dropped(c(counts, 'dropped')));
  if (c(counts, 'expired') > 0) parts.push(N.expired(c(counts, 'expired')));
  if (c(counts, 'deadTokens') > 0) parts.push(N.phonesRetired(c(counts, 'deadTokens')));
  return parts.join(' · ');
}

/** The amber part of a tick: what never reported back (D387: amber on an OK run, never red). */
export function tickAmberOf(counts: Counts | null | undefined): string | null {
  const u = c(counts, 'unreported');
  return u > 0 ? N.neverReportedBack(u) : null;
}

/** What a run still owes, from the read where it carries it; 0 otherwise. */
const owedOf = (run: Pick<NotificationRunView, 'owed'>) =>
  typeof run.owed === 'number' && run.owed > 0 ? run.owed : 0;

/** Nothing delivery reports has reached the run yet: it waits on delivery, not on receipts. */
const nothingDelivered = (counts: Counts | null | undefined) =>
  c(counts, 'pushMessages') +
    c(counts, 'emailed') +
    c(counts, 'emailFailed') +
    c(counts, 'emailSkipped') ===
  0;

// ── The tick list ───────────────────────────────────────────────────────────────────────────────

export type TickRowView = {
  id: string;
  title: string;
  tags: TickTag[];
  sub: string;
  /** *1 never reported back*, amber; `null` with none. */
  amber: string | null;
  /** The tick's time in the viewer's clock. */
  time: string;
  /** Still waiting on delivery or its receipts (never cut off). */
  waiting: boolean;
  /** Only dropped or expired: drawn quieter. */
  quiet: boolean;
  /** The tick failed, or was cut off: its words in red on the row (the detail says which). */
  trouble: string | null;
};

export type TickDayView = { id: string; label: string; rows: TickRowView[] };

/** One tick as its row draws it. */
export function tickRowOf(run: NotificationRunView, timeZone?: string): TickRowView {
  const tags = tagsOf(run.counts);
  return {
    id: run.id,
    title: tickTitleOf(run.counts),
    tags,
    sub: tickSubOf(run.counts),
    amber: tickAmberOf(run.counts),
    time: clock(run.startedAt, timeZone),
    waiting: owedOf(run) > 0,
    quiet: tags.length === 1 && tags[0] === 'dropped',
    trouble:
      run.outcome === 'failed' ? N.BADGE_FAILED : run.outcome === 'killed' ? N.BADGE_CUT_OFF : null,
  };
}

/** The viewer's calendar day of an instant, as a key. */
const localDay = (at: number, timeZone?: string) =>
  new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  }).format(at);

/**
 * **The tick list in days** (the viewer's clock): newest first, each day under its divider (*Today*,
 * *Tue 13 Oct*). Runs arrive newest first from the read; the order is kept.
 */
export function tickDaysOf(
  runs: readonly NotificationRunView[],
  now: number,
  timeZone?: string,
): TickDayView[] {
  const days: TickDayView[] = [];
  for (const run of runs) {
    const id = localDay(run.startedAt, timeZone);
    let day = days.at(-1);
    if (day === undefined || day.id !== id) {
      const label = dayWords(run.startedAt, now, timeZone);
      day = {
        id,
        label: label === 'Today' ? label : dayLabelOf(run.startedAt, timeZone),
        rows: [],
      };
      days.push(day);
    }
    day.rows.push(tickRowOf(run, timeZone));
  }
  return days;
}

/** A divider's day: *Tue 13 Oct*. */
function dayLabelOf(at: number, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone,
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('weekday')} ${get('day')} ${get('month')}`;
}

/** The tick shown: the URL's when the list has it, else the newest. */
export function selectedTickOf(
  runs: readonly Pick<NotificationRunView, 'id'>[],
  selected: string | undefined,
): string | null {
  if (selected !== undefined && runs.some((r) => r.id === selected)) return selected;
  return runs[0]?.id ?? null;
}

// ── A tick's detail ─────────────────────────────────────────────────────────────────────────────

export type TickBadge = { text: string; tone: 'default' | 'warn' | 'bad' | 'dim' };

/**
 * **A tick's badge**: what it did (*Written*, *Dropped*, *Expired*), then *Waiting on receipts* while
 * it owes, *N never reported back* once it stopped waiting — amber, never red (D387: the run's
 * outcome stays OK) — else the phones it retired. Only a failed or cut-off tick is red.
 */
export function tickBadgeOf(run: NotificationRunView): TickBadge {
  if (run.outcome === 'failed') return { text: N.BADGE_FAILED, tone: 'bad' };
  if (run.outcome === 'killed') return { text: N.BADGE_CUT_OFF, tone: 'bad' };
  const k = run.counts;
  const base =
    c(k, 'written') > 0
      ? N.BADGE_WRITTEN
      : c(k, 'dropped') > 0
        ? N.BADGE_DROPPED
        : c(k, 'expired') > 0
          ? N.BADGE_EXPIRED
          : N.BADGE_QUIET;
  const parts = [base];
  const unreported = c(k, 'unreported');
  if (owedOf(run) > 0) {
    parts.push(nothingDelivered(k) ? N.WAITING_ON_DELIVERY : N.WAITING_ON_RECEIPTS);
  }
  if (unreported > 0) parts.push(N.neverReportedBack(unreported));
  else if (owedOf(run) === 0 && c(k, 'deadTokens') > 0)
    parts.push(N.phonesRetired(c(k, 'deadTokens')));
  return {
    text: parts.join(' · '),
    tone: unreported > 0 ? 'warn' : base === N.BADGE_WRITTEN ? 'default' : 'dim',
  };
}

/** The tick's stat tiles: *Written*, *Flush* (its passes), *Reads* (the flush's), *Delivery batches*. */
export function tickStatsOf(run: NotificationRunView): FamilyStatView[] {
  const k = run.counts;
  const rows = c(k, 'rows') || c(k, 'tried');
  const passes = 1 + c(k, 'passes');
  const stats: FamilyStatView[] = [
    {
      key: 'written',
      label: N.STAT_WRITTEN,
      value: fig(c(k, 'written')),
      ...(rows > 0 && { sub: N.fromRows(rows) }),
    },
    {
      key: 'flush',
      label: N.STAT_FLUSH,
      value: fig(passes),
      unit: N.passUnit(passes),
      sub:
        run.durationMs !== null
          ? tookWords(run.durationMs)
          : passes > 1
            ? N.morePasses(passes - 1)
            : N.ONE_PASS,
    },
  ];
  if (k !== null && 'reads' in k) {
    stats.push({
      key: 'reads',
      label: N.STAT_READS,
      value: fig(c(k, 'reads')),
      // The budget is each pass's: a run of several passes says its total across them.
      unit: passes > 1 ? N.readsAcross(passes) : N.readsOf(NOTIFICATIONS_FLUSH_READ_BUDGET),
      sub: passes > 1 ? N.perPassBudget(NOTIFICATIONS_FLUSH_READ_BUDGET) : N.READ_BUDGET,
    });
  }
  stats.push({
    key: 'batches',
    label: N.STAT_BATCHES,
    value: fig(c(k, 'batches')),
    sub: N.batchSize(NOTIFICATIONS_DELIVERY_BATCH),
  });
  return stats;
}

/** One plate of *This tick, end to end*. */
export type FlowPlate = {
  key: string;
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  /** `lit` the inbox write; `off` what fell away; `warn` what never reported back. */
  tone: 'default' | 'lit' | 'off' | 'warn';
  /** A list plate (*Due*): its lines, the last the total. */
  lines?: readonly { label: string; value: string; total?: boolean }[];
};
export type FlowColumn = { key: string; label: string; plates: FlowPlate[] };

/**
 * **This tick, end to end** (N4 (b)), from the run's own counts: Due → Re-check (still true ·
 * dropped · expired) → Inboxes (written) → Sent on (Expo's tickets · Resend) → After 15 min (the
 * receipts · phones retired · what never reported back). Kinds and counts only (N2).
 */
export function tickFlowOf(run: NotificationRunView, timeZone?: string): FlowColumn[] {
  const k = run.counts;
  // The flush's `rows` are the rows it settled (a row that failed isn't among them); the retry's
  // `tried` counts every row it tried, the failed ones too.
  const settled = c(k, 'rows') > 0 || !(k !== null && 'tried' in k);
  const rows = settled ? c(k, 'rows') : c(k, 'tried');
  const written = c(k, 'written');
  const drop = c(k, 'dropped');
  const exp = c(k, 'expired');
  const fail = c(k, 'failed');
  const park = c(k, 'parked');
  const stillTrue = Math.max(0, rows - drop - exp - (settled ? 0 : fail));
  const owed = owedOf(run);
  const until = typeof run.owedUntil === 'number' ? clock(run.owedUntil, timeZone) : null;

  const due: FlowColumn = {
    key: 'due',
    label: N.FLOW_DUE(clock(run.startedAt, timeZone)),
    plates: [
      {
        key: 'due',
        label: N.QUEUE_ROWS,
        value: fig(rows),
        tone: 'default',
        lines: [
          ...kindsOf(k).map((kind) => ({
            label: kind.title,
            value: fig(kind.written + kind.dropped),
          })),
          { label: N.QUEUE_ROWS, value: fig(rows), total: true },
        ],
      },
    ],
  };

  const recheck: FlowPlate[] = [
    {
      key: 'true',
      label: N.STILL_TRUE,
      value: fig(stillTrue),
      unit: N.rowsUnit(stillTrue),
      sub: N.STILL_TRUE_SUB,
      tone: 'default',
    },
    { key: 'dropped', label: N.PLATE_DROPPED, value: fig(drop), sub: N.DROPPED_SUB, tone: 'off' },
  ];
  if (exp > 0) {
    recheck.push({
      key: 'expired',
      label: N.PLATE_EXPIRED,
      value: fig(exp),
      sub: N.EXPIRED_SUB,
      tone: 'off',
    });
  }
  if (fail > 0) {
    recheck.push({
      key: 'failed',
      label: N.PLATE_FAILED,
      value: fig(fail),
      sub: N.failedSub(park),
      tone: 'warn',
    });
  }

  const inbox: FlowPlate = {
    key: 'written',
    label: N.PLATE_WRITTEN,
    value: fig(written),
    unit: N.rowsUnit(written),
    tone: 'lit',
    ...(stillTrue > written && written > 0 && { sub: N.foldedSub(stillTrue, written) }),
  };

  const pushSent = c(k, 'pushMessages');
  const pushSub = [
    pushSent === 0 ? N.NOTHING_SENT : N.ofSent(pushSent),
    c(k, 'pushErrors') > 0 ? N.pushErrors(c(k, 'pushErrors')) : null,
  ].filter((p): p is string => p !== null);
  const mailSub = [
    c(k, 'emailFailed') > 0 ? N.failed(c(k, 'emailFailed')) : null,
    c(k, 'emailSkipped') > 0 ? N.skippedSub(c(k, 'emailSkipped')) : null,
    c(k, 'emailed') + c(k, 'emailFailed') + c(k, 'emailSkipped') === 0 ? N.NOTHING_SENT : null,
  ].filter((p): p is string => p !== null);
  const waitingDelivery = owed > 0 && nothingDelivered(k);
  const sent: FlowPlate[] = [
    {
      key: 'push',
      label: N.PLATE_PUSH,
      value: fig(c(k, 'pushOk')),
      unit: N.TICKETS_OK,
      tone: 'default',
      ...(waitingDelivery && until !== null
        ? { sub: N.deliveryDueBy(until) }
        : pushSub.length > 0 && { sub: pushSub.join(' · ') }),
    },
    {
      key: 'email',
      label: N.PLATE_EMAIL,
      value: fig(c(k, 'emailed')),
      unit: N.SENT,
      tone: 'default',
      ...(waitingDelivery && until !== null
        ? { sub: N.deliveryDueBy(until) }
        : mailSub.length > 0 && { sub: mailSub.join(' · ') }),
    },
  ];

  const checked = c(k, 'receiptsChecked');
  const dead = c(k, 'deadTokens');
  const unreported = c(k, 'unreported');
  const after: FlowPlate[] = [
    {
      key: 'receipts',
      label: N.PLATE_RECEIPTS,
      value: fig(c(k, 'receiptsOk')),
      unit: N.OK,
      tone: 'default',
      ...(owed > 0 && until !== null
        ? { sub: N.receiptsDueBy(until) }
        : pushSent === 0 && checked === 0
          ? { sub: N.NO_RECEIPTS }
          : {
              sub: [
                N.ofChecked(checked),
                ...(c(k, 'receiptErrors') > 0 ? [N.receiptErrors(c(k, 'receiptErrors'))] : []),
              ].join(' · '),
            }),
    },
    {
      key: 'retired',
      label: N.PLATE_RETIRED,
      value: fig(dead),
      unit: N.phoneUnit(dead),
      sub: N.RETIRED_SUB,
      tone: 'off',
    },
  ];
  if (unreported > 0) {
    after.push({
      key: 'unreported',
      label: N.PLATE_UNREPORTED,
      value: fig(unreported),
      sub: N.UNREPORTED_SUB,
      tone: 'warn',
    });
  }

  return [
    due,
    { key: 'recheck', label: N.FLOW_RECHECK, plates: recheck },
    { key: 'inboxes', label: N.FLOW_INBOXES, plates: [inbox] },
    { key: 'sent', label: N.FLOW_SENT, plates: sent },
    { key: 'after', label: N.FLOW_AFTER, plates: after },
  ];
}

/** The tick's head: its title, its day and time, its badge. */
export function tickHeadOf(run: NotificationRunView, now: number, timeZone?: string) {
  return {
    title: tickTitleOf(run.counts),
    when: `${dayWords(run.startedAt, now, timeZone) === 'Today' ? 'Today' : dayLabelOf(run.startedAt, timeZone)} · ${clock(run.startedAt, timeZone)}`,
    badge: tickBadgeOf(run),
  };
}

/** A run's outcome words in the drawer: its counts in this page's words (*4 written · 1 dropped*). */
export function runHeadlineOf(run: Pick<CronRunView, 'outcome' | 'counts'>): string | null {
  if (run.outcome === 'failed' || run.outcome === 'killed') return null;
  const k = run.counts;
  if (k === null) return null;
  const parts = [tickSubOf(k), tickAmberOf(k)].filter((p): p is string => p !== null && p !== '');
  if (c(k, 'prompted') > 0) parts.unshift(N.prompted(c(k, 'prompted')));
  if (parts.length > 0) return parts.join(' · ');
  return countsLine(Object.fromEntries(Object.entries(k).filter(([key]) => key !== 'passes')));
}

/** The drawer's count columns per cron. */
export const RUN_COLUMNS: Readonly<
  Record<NotificationsJob, readonly { key: string; label: string }[]>
> = {
  'flush notification queue': [
    { key: 'written', label: N.COUNT_WORDS.written ?? 'Written' },
    { key: 'dropped', label: N.COUNT_WORDS.dropped ?? 'Dropped' },
    { key: 'expired', label: N.COUNT_WORDS.expired ?? 'Expired' },
  ],
  'retry parked notifications': [
    { key: 'tried', label: N.COUNT_WORDS.tried ?? 'Tried' },
    { key: 'written', label: N.COUNT_WORDS.written ?? 'Written' },
    { key: 'expired', label: N.COUNT_WORDS.expired ?? 'Expired' },
  ],
  'prompt unreported skates': [
    { key: 'prompted', label: N.COUNT_WORDS.prompted ?? 'Prompted' },
    { key: 'superseded', label: N.COUNT_WORDS.superseded ?? 'Superseded' },
    { key: 'settled', label: N.COUNT_WORDS.settled ?? 'Settled' },
  ],
};

// ── The head ────────────────────────────────────────────────────────────────────────────────────

/** A part of a tile's sub-line, amber when it says something is behind. */
export type SubPart = { text: string; tone?: 'warn' };

export type HeadTileView = {
  key: 'queue' | 'inboxes' | 'push' | 'email' | 'parked';
  label: string;
  value: string;
  unit?: string;
  tone?: 'default' | 'warn' | 'dim';
  sub: SubPart[];
  /** The last 30 days' line, where the tile shows one; `null` while a day read isn't in. */
  month?: string | null;
  /** The parked tile points at Health's daily retry of the prompts. */
  healthLink?: boolean;
};

/** A day's sums, from the day counter; nothing counted reads as zeros (never a failure). */
const dayCounts = (today: NotificationsTodayRead | undefined): NotificationDayCounts | undefined =>
  today === undefined ? undefined : ((today.row?.counts ?? {}) as NotificationDayCounts);

/**
 * **The last 30 days of a key**: the 29 days before today and today. A day with nothing counted is
 * absent from the read, so a window that reaches back before the counter's oldest row is a floor
 * (*at least N*): those days may never have been counted. `null` while either read isn't in.
 */
export function monthOf(
  key: NotificationDayKey,
  days: NotificationsDaysRead | undefined,
  today: NotificationsTodayRead | undefined,
): { total: number; floor: boolean } | null {
  if (days === undefined || today === undefined) return null;
  let total = c(today.row?.counts, key);
  for (const d of days.days) total += c(d.counts, key);
  const windowStart = today.day - 29 * DAY;
  const oldest = days.days[0]?.day;
  return { total, floor: oldest === undefined || oldest > windowStart };
}

const monthWords = (
  key: NotificationDayKey,
  days: NotificationsDaysRead | undefined,
  today: NotificationsTodayRead | undefined,
) => {
  const m = monthOf(key, days, today);
  return m === null ? null : N.month(m.total, m.floor);
};

/** A capped count's figure: *100+* past the cap. */
const cappedFig = (x: { n: number; capped: boolean }) => (x.capped ? N.capped(x.n) : fig(x.n));

/**
 * **The head's five tiles** (N3 (a)): from the queue read and the day counter only — nothing about
 * how people behave. A read not in draws its tile's figure as a dash, never a zero; *today* with
 * nothing counted yet is zeros.
 */
export function headTilesOf(inputs: {
  queue: NotificationsQueueRead | undefined;
  today: NotificationsTodayRead | undefined;
  days: NotificationsDaysRead | undefined;
}): HeadTileView[] {
  const { queue, today, days } = inputs;
  const k = dayCounts(today);
  const none = (key: HeadTileView['key'], label: string, unit?: string): HeadTileView => ({
    key,
    label,
    value: N.UNKNOWN,
    tone: 'dim',
    ...(unit !== undefined && { unit }),
    sub: [],
  });

  let queueTile: HeadTileView;
  if (queue === undefined) queueTile = none('queue', N.TILE_QUEUE, N.ROWS);
  else {
    const behind =
      queue.due > 0 && queue.nextAt !== null && queue.answeredAt - queue.nextAt > FLUSH_BEHIND_MS;
    const sub: SubPart[] = [];
    if (queue.due > 0)
      sub.push(
        behind ? { text: N.dueBehind(queue.due), tone: 'warn' } : { text: N.due(queue.due) },
      );
    if (queue.settling > 0) sub.push({ text: N.settling(queue.settling) });
    if (queue.forDigest > 0) sub.push({ text: N.forDigest(queue.forDigest) });
    if (sub.length === 0) sub.push({ text: N.NOTHING_WAITING });
    queueTile = {
      key: 'queue',
      label: N.TILE_QUEUE,
      value: cappedFig(queue.waiting),
      unit: queue.waiting.n === 1 && !queue.waiting.capped ? 'row' : N.ROWS,
      ...(behind && { tone: 'warn' as const }),
      sub,
    };
  }

  const inboxes: HeadTileView =
    k === undefined
      ? none('inboxes', N.TILE_INBOXES, N.ROWS)
      : {
          key: 'inboxes',
          label: N.TILE_INBOXES,
          value: fig(c(k, 'written')),
          unit: N.rowsUnit(c(k, 'written')),
          sub:
            c(k, 'dropped') + c(k, 'expired') + c(k, 'written') === 0
              ? [{ text: N.NOTHING_YET_TODAY }]
              : [
                  { text: N.droppedAtRecheck(c(k, 'dropped')) },
                  { text: N.expired(c(k, 'expired')) },
                ],
          month: monthWords('written', days, today),
        };

  const push: HeadTileView =
    k === undefined
      ? none('push', N.TILE_PUSH)
      : {
          key: 'push',
          label: N.TILE_PUSH,
          value: fig(c(k, 'pushOk')),
          unit: N.ticketsOk(c(k, 'pushMessages')),
          sub: [
            ...(c(k, 'pushErrors') > 0 ? [{ text: N.pushErrors(c(k, 'pushErrors')) }] : []),
            { text: N.phonesRetired(c(k, 'deadTokens')) },
            ...(c(k, 'unreported') > 0
              ? [{ text: N.neverReportedBack(c(k, 'unreported')), tone: 'warn' as const }]
              : []),
          ],
          month: monthWords('pushOk', days, today),
        };

  const email: HeadTileView =
    k === undefined
      ? none('email', N.TILE_EMAIL, N.SENT)
      : {
          key: 'email',
          label: N.TILE_EMAIL,
          value: fig(c(k, 'emailed')),
          unit: N.SENT,
          sub: [
            { text: N.failed(c(k, 'emailFailed')) },
            ...(c(k, 'emailSkipped') > 0 ? [{ text: N.skipped(c(k, 'emailSkipped')) }] : []),
          ],
          month: monthWords('emailed', days, today),
        };

  const parked: HeadTileView =
    queue === undefined
      ? none('parked', N.TILE_PARKED, N.ROWS)
      : {
          key: 'parked',
          label: N.TILE_PARKED,
          value: cappedFig(queue.parked),
          unit: queue.parked.n === 1 && !queue.parked.capped ? 'row' : N.ROWS,
          ...(queue.parked.n > 0 && { tone: 'warn' as const }),
          sub: [{ text: N.skatePrompts(cappedFig(queue.promptsParked)) }],
          healthLink: true,
        };

  return [queueTile, inboxes, push, email, parked];
}

// ── The cron strip ──────────────────────────────────────────────────────────────────────────────

export type CronCardView = {
  job: NotificationsJob;
  label: string;
  tab: string;
  state: string;
  tone: CronTone;
  sub: string;
  when: { text: string; hidden: string | null };
};

/**
 * **A cron's card** from the console's one Health summary (its verdict re-read on the viewer's
 * clock): its name, its schedule and why it reads as it does, the page's own note on an OK card — the
 * flush's quiet ticks kept hourly and its last tick's counts, the retry's parked rows, the prompt
 * sweep's prompts today — and its last run's time (or its state's word).
 */
export function cronCardOf(
  job: NotificationsJob,
  cron: HealthCronView,
  note: string | null,
  now: number,
  timeZone?: string,
): CronCardView {
  const reading = readingOf(cron, now);
  return {
    job,
    label: N.CRON_LABEL[job],
    tab: N.CRON_TAB[job],
    state: reading.state,
    tone: reading.tone,
    sub: cronSubLine(cron, reading, note, now, timeZone, workOfCron(cron)),
    when: whenSlot(reading, now, timeZone),
  };
}

/** Each card's own note (see {@link cronCardOf}). */
export function cronNoteOf(
  job: NotificationsJob,
  inputs: {
    newest: NotificationRunView | undefined;
    queue: NotificationsQueueRead | undefined;
    today: NotificationsTodayRead | undefined;
  },
): string | null {
  switch (job) {
    case 'flush notification queue': {
      const last = inputs.newest === undefined ? '' : tickSubOf(inputs.newest.counts);
      return last === '' ? N.QUIET_HOURLY : `${N.QUIET_HOURLY} · ${last}`;
    }
    case 'retry parked notifications':
      return inputs.queue === undefined ? null : N.parkedNow(cappedFig(inputs.queue.parked));
    default: {
      const k = dayCounts(inputs.today);
      return k === undefined ? null : N.promptedToday(c(k, 'prompted'));
    }
  }
}
