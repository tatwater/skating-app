import type { Id } from '@skating/convex/dataModel';
import {
  NOTIFICATIONS_FLUSH_JOB,
  NOTIFICATIONS_INVITE_JOB,
  NOTIFICATIONS_PROMPT_JOB,
  NOTIFICATIONS_RETRY_JOB,
  type NotificationsJob,
} from '@skating/core';
import { at, cronRun, NOW, ZONE } from '../crons/cronFixtures';
import type { CronLogLineView } from '../crons/cronViews';
import { healthCron, settled, summaryOf } from '../health/healthFixtures';
import type { HealthCronView, HealthSummaryView } from '../machineryTypes';
import type {
  NotificationRunView,
  NotificationsDaysRead,
  NotificationsQueueRead,
  NotificationsTodayRead,
} from './notificationsModel';

/**
 * **Machinery › Notifications' fixtures** (stories and tests only) on the cron pieces' pinned clock
 * (Wed 14 Oct 2026, 14:12:30 in New York): the four crons on time, a queue with a digest waiting for
 * 8 pm, a day counter for the last 30 days, and the flush's ticks — last night's digest followed
 * through its receipts, a tick still waiting on them, one whose receipt check never reported back,
 * one that only dropped. Counts and kinds only (N2): nothing here names a person.
 */

export { NOW, ZONE };

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** The fixtures' UTC day. */
export const DAY_MS = Math.floor(NOW / DAY) * DAY;

const FLUSH_TICK = at(14, 12);
const RETRY_TICK = at(13, 41);
const PROMPT_TICK = at(13, 41);
const INVITE_TICK = at(14, 10);

function cron(job: NotificationsJob, over: Partial<HealthCronView>): HealthCronView {
  return settled(healthCron(job, over), NOW);
}

/** The family's four, on time. */
export const NOTIFICATIONS_CRONS: readonly HealthCronView[] = [
  cron(NOTIFICATIONS_FLUSH_JOB, {
    schedule: { every: MIN },
    record: 'sparse',
    inputs: { lastTickAt: FLUSH_TICK, lastOutcome: 'ok' },
    lastOkAt: FLUSH_TICK,
    lastRun: { startedAt: at(14, 5), outcome: 'ok' },
  }),
  cron(NOTIFICATIONS_RETRY_JOB, {
    schedule: { every: HOUR },
    inputs: { lastTickAt: RETRY_TICK, lastOutcome: 'ok' },
    lastOkAt: RETRY_TICK,
    lastRun: null,
  }),
  cron(NOTIFICATIONS_PROMPT_JOB, {
    schedule: { every: HOUR },
    inputs: { lastTickAt: PROMPT_TICK, lastOutcome: 'ok' },
    lastOkAt: PROMPT_TICK,
    lastRun: { startedAt: at(12, 41), outcome: 'ok' },
  }),
  cron(NOTIFICATIONS_INVITE_JOB, {
    schedule: { every: 5 * MIN },
    record: 'sparse',
    inputs: { lastTickAt: INVITE_TICK, lastOutcome: 'ok' },
    lastOkAt: INVITE_TICK,
    lastRun: { startedAt: at(13, 50), outcome: 'ok' },
  }),
];

export const NOTIFICATIONS_SUMMARY: HealthSummaryView = summaryOf(NOTIFICATIONS_CRONS);

/** The flush holding two parked rows: red on Health, *Retry parked now* pressable. */
export const PARKED_SUMMARY: HealthSummaryView = summaryOf([
  cron(NOTIFICATIONS_FLUSH_JOB, {
    schedule: { every: MIN },
    record: 'sparse',
    inputs: { lastTickAt: FLUSH_TICK, lastOutcome: 'ok' },
    lastOkAt: FLUSH_TICK,
    lastRun: { startedAt: at(14, 5), outcome: 'ok' },
    facts: { failStreak: 0, lastFailedAt: null, parked: 2, failing: 0 },
  }),
  ...NOTIFICATIONS_CRONS.slice(1),
]);

/** *In the queue now*: one settling, three digests waiting for 8 pm. */
export const QUEUE: NotificationsQueueRead = {
  answeredAt: NOW,
  waiting: { n: 4, capped: false },
  due: 0,
  settling: 1,
  forDigest: 3,
  nextAt: NOW + 40_000,
  parked: { n: 0, capped: false },
  promptsParked: { n: 0, capped: false },
};

/** A flush behind: rows due for five minutes, a capped queue, parked rows and prompts. */
export const QUEUE_BEHIND: NotificationsQueueRead = {
  answeredAt: NOW,
  waiting: { n: 100, capped: true },
  due: 96,
  settling: 1,
  forDigest: 3,
  nextAt: NOW - 5 * MIN,
  parked: { n: 2, capped: false },
  promptsParked: { n: 1, capped: false },
};

/** Today so far (UTC), every writer's row summed. */
export const TODAY: NotificationsTodayRead = {
  day: DAY_MS,
  row: {
    day: DAY_MS,
    counts: {
      written: 5,
      dropped: 1,
      expired: 0,
      batches: 4,
      prompted: 2,
      pushMessages: 7,
      pushOk: 7,
      deadTokens: 1,
      emailed: 1,
      emailFailed: 0,
      receiptsChecked: 6,
      receiptsOk: 5,
      unreported: 1,
      written_report_rated: 1,
      written_favorite_report: 3,
      written_content_flag_resolved: 1,
      dropped_report_commented: 1,
    },
  },
};

/** Nothing counted yet today: zeros, never a failure. */
export const TODAY_EMPTY: NotificationsTodayRead = { day: DAY_MS, row: null };

/** The 29 days before today, a steady few a day (`missing` days absent: nothing counted). */
export function notificationDays(missing: readonly number[] = []): NotificationsDaysRead {
  const days: NotificationsDaysRead['days'] = [];
  for (let i = 29; i >= 1; i--) {
    if (missing.includes(i)) continue;
    const w = 6 + ((i * 7) % 5);
    days.push({
      day: DAY_MS - i * DAY,
      counts: { written: w, dropped: i % 3, pushOk: w + 2, pushMessages: w + 2, emailed: 2 },
    });
  }
  return { days };
}
export const DAYS = notificationDays();
/** A counter only a week old: the 30-day totals are floors. */
export const DAYS_NEW = notificationDays(Array.from({ length: 22 }, (_, i) => 29 - i));

const id = (s: string) => s as Id<'cronRuns'>;

/** A flush tick that ran at `startedAt` with `counts`. */
export function flushRun(
  startedAt: number,
  counts: Record<string, number>,
  over: Partial<NotificationRunView> = {},
): NotificationRunView {
  return cronRun(NOTIFICATIONS_FLUSH_JOB, startedAt, {
    id: id(`flush-${startedAt}`),
    counts,
    durationMs: null,
    ...over,
  });
}

/** Last night's digest tick, followed through Expo, Resend and the receipts 15 minutes on. */
export const DIGEST_TICK = flushRun(at(20, 0, 0, 1), {
  rows: 7,
  written: 4,
  dropped: 1,
  batches: 1,
  reads: 41,
  written_nearby_report_digest: 3,
  written_report_rated: 1,
  dropped_report_commented: 1,
  pushMessages: 5,
  pushOk: 5,
  emailed: 2,
  emailSkipped: 1,
  receiptsChecked: 5,
  receiptsOk: 4,
  deadTokens: 1,
});

/** A tick still waiting on its receipts (owed, never cut off). */
export const WAITING_TICK = flushRun(
  at(14, 5),
  {
    rows: 1,
    written: 1,
    batches: 1,
    reads: 9,
    written_report_rated: 1,
    pushMessages: 2,
    pushOk: 2,
  },
  { owed: 1, owedUntil: at(14, 5) + 46 * MIN },
);

/** A tick whose receipt check never reported back: amber on an OK run. */
export const UNREPORTED_TICK = flushRun(at(12, 31), {
  rows: 3,
  written: 3,
  batches: 1,
  reads: 22,
  written_favorite_report: 3,
  pushMessages: 4,
  pushOk: 4,
  unreported: 1,
});

/** A tick that only dropped: the comment was gone inside its minute. */
export const DROPPED_TICK = flushRun(at(11, 2), {
  rows: 1,
  dropped: 1,
  reads: 6,
  dropped_report_commented: 1,
});

/** The flush's ticks, newest first. */
export const TICKS: readonly NotificationRunView[] = [
  WAITING_TICK,
  UNREPORTED_TICK,
  DROPPED_TICK,
  flushRun(at(9, 47), {
    rows: 1,
    written: 1,
    batches: 1,
    reads: 8,
    written_content_flag_resolved: 1,
    pushMessages: 1,
    pushOk: 1,
    emailed: 1,
    receiptsChecked: 1,
    receiptsOk: 1,
  }),
  DIGEST_TICK,
  flushRun(at(16, 20, 0, 1), {
    rows: 1,
    written: 1,
    batches: 1,
    reads: 7,
    written_hazard_confirmation: 1,
    pushMessages: 1,
    pushOk: 1,
    receiptsChecked: 1,
    receiptsOk: 1,
  }),
  flushRun(at(20, 0, 0, 2), {
    rows: 3,
    written: 2,
    batches: 1,
    reads: 30,
    written_nearby_report_digest: 2,
    pushMessages: 2,
    pushOk: 2,
    emailed: 2,
    receiptsChecked: 2,
    receiptsOk: 2,
  }),
];

/** Each cron's runs for the drawer. */
export function runsOf(job: NotificationsJob): NotificationRunView[] {
  if (job === NOTIFICATIONS_FLUSH_JOB) return [...TICKS];
  if (job === NOTIFICATIONS_PROMPT_JOB) {
    return [
      cronRun(job, at(12, 41), {
        id: id(`prompt-${at(12, 41)}`),
        counts: { scanned: 4, prompted: 2 },
        durationMs: null,
      }),
    ];
  }
  return [];
}

const line = (seq: number, loggedAt: number, kind: string, text: string): CronLogLineView => ({
  seq,
  loggedAt,
  kind,
  text,
  dropped: null,
});

/** A tick's log, oldest first: kinds and counts only (N2). */
export function tickLogOf(run: NotificationRunView): CronLogLineView[] {
  const t = run.startedAt;
  const k = run.counts ?? {};
  const lines = [
    line(1, t, 'stage', `flush · ${k.rows ?? 0} due · ${k.reads ?? 0} reads of 3,000`),
    line(2, t + 20, 'line', `inbox · wrote ${k.written ?? 0} · dropped ${k.dropped ?? 0}`),
  ];
  if ((k.pushMessages ?? 0) > 0) {
    lines.push(line(3, t + 400, 'line', `push · ${k.pushMessages} sent · tickets ok ${k.pushOk}`));
  }
  if ((k.receiptsChecked ?? 0) > 0) {
    lines.push(
      line(4, t + 15 * MIN, 'line', `receipts · ${k.receiptsChecked} checked · ok ${k.receiptsOk}`),
    );
  }
  if ((k.unreported ?? 0) > 0) {
    lines.push(
      line(5, t + 46 * MIN, 'warn', 'Stopped waiting on 1 receipt check that never reported back'),
    );
  }
  return lines;
}
