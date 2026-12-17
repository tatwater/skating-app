import type { Id } from '@skating/convex/dataModel';
import {
  type CronSchedule,
  FAMILY_TOTAL_DAYS,
  type FamilyDayWork,
  type PrivacyJob,
} from '@skating/core';

import { cronRun, NOW, ZONE } from '../crons/cronFixtures';
import type { CronLogLineView, CronRunView } from '../crons/cronViews';
import type { FamilyDaysRead, FamilyTodayRead } from '../family/familyModel';
import { healthCron, settled, summaryOf } from '../health/healthFixtures';
import type { HealthCronView, HealthSummaryView } from '../machineryTypes';
import type { PrivacyHeadRead, PrivacyParkedRead, PrivacySettlementsRead } from './privacyModel';

/**
 * **Machinery › Privacy's fixtures** (stories and tests only) on the cron pieces' pinned clock (Wed
 * 14 Oct 2026, 14:12:30 in New York). Every number is made up (board 6.11's are invented too, and
 * dev's queues are empty); an item is a kind and an id, an uploader an id — no person is named.
 */

export { NOW, ZONE };

const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** The fixtures' UTC day. */
export const DAY_MS = Math.floor(NOW / DAY) * DAY;

/** The registry's schedules: the erasure and the settlement hourly, the rest each morning (UTC). */
export const SCHEDULES: Readonly<Record<PrivacyJob, CronSchedule>> = {
  'erase withdrawn content': { every: HOUR },
  'settle photos erasure let go of': { every: HOUR },
  'retry parked erasure work': { daily: { hourUTC: 9, minuteUTC: 40 } },
  'prune terms readings': { daily: { hourUTC: 10, minuteUTC: 30 } },
  'purge due consent records': { daily: { hourUTC: 10, minuteUTC: 40 } },
};

/** The ticks the board draws: the hourly two at 13:58, the morning ones at 05:40, 06:30, 06:40. */
export const TICK: Readonly<Record<PrivacyJob, number>> = {
  'erase withdrawn content': NOW - 14 * MIN - 30 * SEC,
  'settle photos erasure let go of': NOW - 14 * MIN - 30 * SEC + 140,
  'retry parked erasure work': Date.UTC(2026, 9, 14, 9, 40),
  'prune terms readings': Date.UTC(2026, 9, 14, 10, 30),
  'purge due consent records': Date.UTC(2026, 9, 14, 10, 40),
};

/** A Privacy cron on time, its last tick a run (the purge has never had anything to do). */
export function okCron(job: PrivacyJob, over: Partial<HealthCronView> = {}): HealthCronView {
  const tick = TICK[job];
  const quiet = job === 'purge due consent records';
  return settled(
    healthCron(job, {
      schedule: SCHEDULES[job],
      inputs: { lastTickAt: tick, lastOutcome: 'ok' },
      lastOkAt: tick,
      lastRun: quiet ? null : { startedAt: tick, outcome: 'ok' },
      ...over,
    }),
    NOW,
  );
}

export const JOBS = Object.keys(SCHEDULES) as PrivacyJob[];

/** Every Privacy cron on time, nothing parked (board 6.11's default). */
export const PRIVACY_CRONS: readonly HealthCronView[] = JOBS.map((j) => okCron(j));
export const PRIVACY_SUMMARY: HealthSummaryView = summaryOf(PRIVACY_CRONS);

/** A summary with one cron changed. */
export function summaryWith(job: PrivacyJob, cron: HealthCronView): HealthSummaryView {
  return summaryOf(PRIVACY_CRONS.map((c) => (c.job === job ? cron : c)));
}

/** Two items parked on the erasure and one settlement parked (board 6.11's *Parked* and *Settle*). */
export const PARKED_SUMMARY: HealthSummaryView = summaryOf(
  PRIVACY_CRONS.map((c) =>
    c.job === 'erase withdrawn content'
      ? settled({ ...c, facts: { ...c.facts, parked: 2 } }, NOW)
      : c.job === 'settle photos erasure let go of'
        ? settled({ ...c, facts: { ...c.facts, parked: 1 } }, NOW)
        : c,
  ),
);

/** The erasure failed three times in a row (red), its last error kept. */
export const FAILED_SUMMARY = summaryWith(
  'erase withdrawn content',
  okCron('erase withdrawn content', {
    inputs: { lastTickAt: TICK['erase withdrawn content'], lastOutcome: 'failed' },
    lastOkAt: TICK['erase withdrawn content'] - 3 * HOUR,
    lastRun: null,
    lastError: 'A pass erased nothing and made no progress',
    facts: {
      failStreak: 3,
      lastFailedAt: TICK['erase withdrawn content'],
      parked: 0,
      failing: 0,
    },
  }),
);

/** The erasure late: no tick since 11:58. */
export const LATE_SUMMARY = summaryWith(
  'erase withdrawn content',
  okCron('erase withdrawn content', {
    inputs: { lastTickAt: TICK['erase withdrawn content'] - 2 * HOUR, lastOutcome: 'ok' },
    lastOkAt: TICK['erase withdrawn content'] - 2 * HOUR,
    lastRun: { startedAt: TICK['erase withdrawn content'] - 2 * HOUR, outcome: 'ok' },
  }),
);

/** Not recorded yet: no tick on any Privacy cron. */
export const UNRECORDED_SUMMARY = summaryOf(
  JOBS.map((j) =>
    settled(
      healthCron(j, { schedule: SCHEDULES[j], inputs: { watchedSince: NOW - 2 * MIN } }),
      NOW,
    ),
  ),
);

// ── The day reads ──────────────────────────────────────────────────────────────────────────────

/** A day's work: a few comments and Reports erased, a photo or two settled, readings pruned. */
function workOf(i: number): FamilyDayWork[] {
  const comments = [1, 0, 2, 1, 0, 1, 2][i % 7] ?? 0;
  const reports = [0, 0, 1, 0, 0, 1, 1][i % 7] ?? 0;
  const hazards = i % 9 === 4 ? 1 : 0;
  const erased = comments + reports + hazards;
  const deleted = [1, 0, 1, 0, 0, 1, 0][i % 7] ?? 0;
  const kept = i % 5 === 0 ? 1 : 0;
  const readings = [3, 1, 2, 4, 0, 2, 2][i % 7] ?? 0;
  const work: FamilyDayWork[] = [
    {
      job: 'erase withdrawn content',
      worked: erased > 0 ? 1 : 0,
      runs: erased > 0 ? 1 : 0,
      counts: {
        erased,
        held: 0,
        failed: 0,
        parked: 0,
        erasedComment: comments,
        erasedReport: reports,
        erasedHazard: hazards,
      },
      capped: false,
    },
    {
      job: 'settle photos erasure let go of',
      worked: deleted + kept > 0 ? 1 : 0,
      runs: deleted + kept > 0 ? 1 : 0,
      counts: { steps: deleted + kept > 0 ? 4 : 0, deleted, kept, failed: 0, parked: 0 },
      capped: false,
    },
    {
      job: 'prune terms readings',
      worked: readings > 0 ? 1 : 0,
      runs: readings > 0 ? 1 : 0,
      counts: { deleted: readings },
      capped: false,
    },
  ];
  return work;
}

export function privacyDays(missing: readonly number[] = []): FamilyDaysRead {
  const days: FamilyDaysRead['days'] = [];
  for (let i = FAMILY_TOTAL_DAYS - 1; i >= 1; i--) {
    if (missing.includes(i)) continue;
    days.push({ day: DAY_MS - i * DAY, work: workOf(i), trouble: [] });
  }
  return { family: 'privacy', days, rolledUpThrough: DAY_MS - DAY } as FamilyDaysRead;
}

export const PRIVACY_DAYS = privacyDays();
/** A rollup that missed a day: every 30-day total is a floor (*at least N*). */
export const FLOOR_DAYS = privacyDays([5]);
export const PRIVACY_TODAY: FamilyTodayRead = {
  family: 'privacy',
  today: { day: DAY_MS, work: workOf(0) },
};

// ── The page's own reads ───────────────────────────────────────────────────────────────────────

const local = (month: number, day: number, hour: number, minute: number) =>
  // New York is UTC−4 through October and UTC−5 from November.
  Date.UTC(2026, month - 1, day, hour + (month >= 11 ? 5 : 4), minute);

const none = { n: 0, capped: false };
const n = (x: number) => ({ n: x, capped: false });

export const HEAD: PrivacyHeadRead = {
  answeredAt: NOW,
  kinds: [
    { kind: 'report', waiting: n(2), due: none, held: n(1), nextDueAt: local(10, 20, 9, 12) },
    { kind: 'post', waiting: none, due: none, held: none, nextDueAt: null },
    { kind: 'comment', waiting: n(5), due: none, held: none, nextDueAt: local(10, 21, 16, 2) },
    { kind: 'hazard', waiting: n(1), due: none, held: n(1), nextDueAt: local(11, 6, 8, 30) },
    { kind: 'contentFlag', waiting: none, due: none, held: none, nextDueAt: null },
    { kind: 'waterBodyRequest', waiting: none, due: none, held: none, nextDueAt: null },
    { kind: 'accessAlert', waiting: n(1), due: none, held: none, nextDueAt: local(11, 7, 12, 0) },
  ],
  waiting: n(9),
  due: none,
  held: n(2),
  firstDueAt: local(10, 20, 9, 12),
  consent: {
    due: none,
    firstPurgeAt: Date.UTC(2032, 2, 3, 15, 0),
    readingsDue: n(3),
  },
};

/** The capped head: more waiting than the read counts. */
export const CAPPED_HEAD: PrivacyHeadRead = {
  ...HEAD,
  kinds: HEAD.kinds.map((k) =>
    k.kind === 'comment' ? { ...k, waiting: { n: 100, capped: true } } : k,
  ),
  waiting: { n: 104, capped: true },
};

/**
 * Just after the deploy that brought *Held back*: what was held before it is still being filled in,
 * so the server counts none of it yet.
 */
export const NOT_COUNTED_HEAD: PrivacyHeadRead = {
  ...HEAD,
  kinds: HEAD.kinds.map((k) => ({ ...k, held: null })),
  held: null,
};

/** A fresh deployment: nothing withdrawn, no account finalized. */
export const EMPTY_HEAD: PrivacyHeadRead = {
  answeredAt: NOW,
  kinds: HEAD.kinds.map((k) => ({ ...k, waiting: none, due: none, held: none, nextDueAt: null })),
  waiting: none,
  due: none,
  held: none,
  firstDueAt: null,
  consent: { due: none, firstPurgeAt: null, readingsDue: none },
};

const uid = (s: string) => s as Id<'profiles'>;
/** Three uploaders' ids (ids, never names: *k2m9…d4c*). */
export const UPLOADERS = {
  moving: uid('k2m9ra71hx0d4c'),
  taking: uid('k8qdw3p5ne2z1t'),
  parked: uid('k57xv8c0tm49mp'),
} as const;

export const NO_SETTLEMENTS: PrivacySettlementsRead = {
  answeredAt: NOW,
  owed: [],
  moving: none,
  parked: none,
};

export const SETTLEMENTS: PrivacySettlementsRead = {
  answeredAt: NOW,
  owed: [
    {
      uploaderId: UPLOADERS.moving,
      phase: 'reports',
      photos: 2,
      attempts: 0,
      maxAttempts: 3,
      since: TICK['settle photos erasure let go of'],
      parkedAt: null,
    },
    {
      uploaderId: UPLOADERS.taking,
      phase: 'take',
      photos: null,
      attempts: 1,
      maxAttempts: 3,
      since: TICK['settle photos erasure let go of'] - HOUR,
      parkedAt: null,
    },
    {
      uploaderId: UPLOADERS.parked,
      phase: 'hazards',
      photos: 4,
      attempts: 3,
      maxAttempts: 3,
      since: local(10, 12, 16, 58),
      parkedAt: local(10, 13, 18, 58),
    },
  ],
  moving: n(2),
  parked: n(1),
};

export const NOTHING_PARKED: PrivacyParkedRead = {
  settlements: [],
  items: [],
  settlementsCapped: false,
  itemsCapped: false,
  capped: false,
};

/** The daily retry tried the comment and the settlement this morning and freed neither. */
const RETRIED = TICK['retry parked erasure work'];

export const PARKED: PrivacyParkedRead = {
  settlements: [
    {
      uploaderId: UPLOADERS.parked,
      attempts: 3,
      errorClass: 'OverBudget',
      lastTriedAt: RETRIED,
      dailyRetriedAt: RETRIED,
    },
  ],
  items: [
    {
      kind: 'comment',
      id: 'kd81xq2w7vb5r3q',
      attempts: 3,
      errorClass: 'OverBudget',
      lastTriedAt: RETRIED,
      dailyRetriedAt: RETRIED,
    },
    {
      kind: 'report',
      id: 'k57xa3n6yp0c9mp',
      attempts: 3,
      errorClass: 'TypeError',
      lastTriedAt: local(10, 14, 8, 58),
      dailyRetriedAt: null,
    },
  ],
  settlementsCapped: false,
  itemsCapped: false,
  capped: false,
};

/** Only the never-retried Report parked: its *Parked* stat says since when. */
export const FRESH_PARKED: PrivacyParkedRead = {
  settlements: [],
  items: PARKED.items.filter((i) => i.dailyRetriedAt === null),
  settlementsCapped: false,
  itemsCapped: false,
  capped: false,
};

// ── Runs ───────────────────────────────────────────────────────────────────────────────────────

function run(job: PrivacyJob, startedAt: number, over: Partial<CronRunView> = {}): CronRunView {
  return cronRun(job, startedAt, {
    id: `${job.replaceAll(' ', '-')}-${startedAt}` as Id<'cronRuns'>,
    durationMs: 120,
    ...over,
  });
}

const erasedRun = (startedAt: number, erased: number, held = 0) =>
  run('erase withdrawn content', startedAt, {
    counts: { erased, held, failed: 0, parked: 0, erasedComment: erased },
  });

/** Each cron's runs, newest first, as board 6.11 draws them. */
export function privacyRunsFor(job: PrivacyJob, parkedWorld = false): CronRunView[] {
  const tick = TICK[job];
  switch (job) {
    case 'erase withdrawn content':
      return parkedWorld
        ? [
            erasedRun(tick, 1),
            run(job, tick - 5 * HOUR, {
              counts: { erased: 0, held: 0, failed: 1, parked: 1 },
            }),
            run(job, tick - 6 * HOUR, { counts: { erased: 0, held: 0, failed: 1, parked: 0 } }),
            erasedRun(tick - DAY - 2 * HOUR, 2),
          ]
        : [
            erasedRun(tick, 3),
            erasedRun(tick - DAY + 2 * HOUR, 2),
            erasedRun(tick - 3 * DAY - 4 * HOUR, 1),
            erasedRun(tick - 4 * DAY - 2 * HOUR, 3, 1),
            run(job, tick - 5 * DAY, {
              counts: { erased: 1_200, held: 0, failed: 0, parked: 0, passes: 3 },
            }),
          ];
    case 'settle photos erasure let go of':
      return [
        run(job, tick, { counts: { steps: 4, deleted: 1, kept: 1, failed: 0, parked: 0 } }),
        run(job, tick - DAY + 10 * HOUR, {
          counts: { steps: 2, deleted: 0, failed: 0, parked: 0 },
        }),
        ...(parkedWorld
          ? [
              run(job, local(10, 13, 18, 58), {
                counts: { steps: 1, deleted: 0, failed: 1, parked: 1 },
              }),
            ]
          : []),
      ];
    case 'retry parked erasure work':
      return [
        run(job, NOW - 30 * SEC, {
          trigger: 'manual',
          counts: { tried: 2, freed: 1 },
        }),
        run(job, tick, { counts: { tried: 2, freed: 0 } }),
        run(job, tick - DAY, { counts: { tried: 1, freed: 0 } }),
      ];
    case 'prune terms readings':
      return [0, 1, 2, 3].map((d) =>
        run(job, tick - d * DAY, { counts: { deleted: [2, 2, 0, 4][d] ?? 1 } }),
      );
    default:
      return [];
  }
}

const line = (seq: number, loggedAt: number, kind: string, text: string): CronLogLineView => ({
  seq,
  loggedAt,
  kind,
  text,
  dropped: null,
});

/** A run's log lines, oldest first, in the server's words (kinds and short ids only). */
export function privacyLogOf(r: CronRunView): CronLogLineView[] {
  const t = r.startedAt;
  switch (r.job) {
    case 'erase withdrawn content':
      return [
        line(1, t + 4, 'stage', 'erase · due before 14 Sep 13:58'),
        line(2, t + 31, 'line', 'comment kd81…r3q erased · its replies kept'),
        line(3, t + 121, 'stage', 'erased · settlement started'),
      ];
    case 'settle photos erasure let go of':
      return [
        line(1, t + 22, 'line', 'k8qd…z1t take · 1 photo owed'),
        line(2, t + 93, 'line', 'k4c1…r7n clear · 1 deleted · 1 kept, still on a Report'),
      ];
    default:
      return [line(1, t + 40, 'stage', 'done')];
  }
}
