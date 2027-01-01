import type { Id } from '@skating/convex/dataModel';
import {
  type CronSchedule,
  FAMILY_TOTAL_DAYS,
  type FamilyDayWork,
  PEOPLE_JOBS,
  type PeopleJob,
} from '@skating/core';

import { at, cronRun, NOW, ZONE } from '../crons/cronFixtures';
import type { CronRunView } from '../crons/cronViews';
import type { FamilyDaysRead, FamilyTodayRead } from '../family/familyModel';
import { healthCron, settled, summaryOf } from '../health/healthFixtures';
import type { HealthCronView, HealthSummaryView } from '../machineryTypes';
import {
  CLERK_JOB,
  DRIFT_JOB,
  METHODS_JOB,
  type PeopleFactsRead,
  type PeopleParkedRead,
  type PeopleResetsRead,
  RESET_JOB,
  RETRY_JOB,
} from './peopleModel';

/**
 * **Machinery › People's fixtures** (stories and tests only) on the cron pieces' pinned clock (Wed 14
 * Oct 2026, 14:12:30 in New York): the five crons as the summary carries them, their 30 days, and the
 * page's three reads for each board — default, parked, the Clerk check after a repair, the Clerk check
 * retrying, the rows drift — and the States strips. People and counts are invented, as the mock's.
 */

export { NOW, ZONE };

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const DAY_MS = Math.floor(NOW / DAY) * DAY;

/** The registry's schedules. */
export const PEOPLE_SCHEDULES: Readonly<Record<PeopleJob, CronSchedule>> = {
  [RESET_JOB]: { every: 15 * MIN },
  [RETRY_JOB]: { daily: { hourUTC: 9, minuteUTC: 50 } },
  [DRIFT_JOB]: { every: 10 * MIN },
  [CLERK_JOB]: { daily: { hourUTC: 10, minuteUTC: 20 } },
  [METHODS_JOB]: { daily: { hourUTC: 10, minuteUTC: 25 } },
};

/** Each cron's last tick: the sweep at 14:00, the retry at 05:50, the drift at 14:10, Clerk at 06:20 and 06:25. */
const TICK: Readonly<Record<PeopleJob, number>> = {
  [RESET_JOB]: at(14, 0),
  [RETRY_JOB]: at(5, 50),
  [DRIFT_JOB]: at(14, 10),
  [CLERK_JOB]: at(6, 20),
  [METHODS_JOB]: at(6, 25),
};

/** The sweep's last run (Tue 13 09:15), the drift's (Tue 13 11:20); the others kept none lately. */
export const RESET_RUN = at(9, 15, 0, 1);
export const DRIFT_RUN = at(11, 20, 0, 1);
export const CLERK_RUN = at(6, 20);

/** A People cron on time: its last tick quiet, its last run where it kept one. */
export function peopleCron(job: PeopleJob, over: Partial<HealthCronView> = {}): HealthCronView {
  const tick = TICK[job];
  const lastRun =
    job === RESET_JOB
      ? { startedAt: RESET_RUN, outcome: 'ok' }
      : job === DRIFT_JOB
        ? { startedAt: DRIFT_RUN, outcome: 'ok' }
        : null;
  return settled(
    healthCron(job, {
      schedule: PEOPLE_SCHEDULES[job],
      inputs: { lastTickAt: tick, lastOutcome: 'ok' },
      lastOkAt: tick,
      lastRun,
      ...over,
    }),
    NOW,
  );
}

const crons = (over: Partial<Record<PeopleJob, Partial<HealthCronView>>> = {}) =>
  PEOPLE_JOBS.map((job) => peopleCron(job, over[job] ?? {}));

/** 6.13 default: everything quiet. */
export const PEOPLE_SUMMARY: HealthSummaryView = summaryOf(crons());

/** One reset parked: the sweep reads red, *Parked*. */
export const PARKED_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    [RESET_JOB]: {
      facts: { failStreak: 0, lastFailedAt: at(14, 15, 0, 2), parked: 1, failing: 0 },
    },
  }),
);

/** The Clerk check repaired one unlock this morning. */
export const CLERK_SUMMARY: HealthSummaryView = summaryOf(
  crons({ [CLERK_JOB]: { lastRun: { startedAt: CLERK_RUN, outcome: 'ok' } } }),
);

/** This morning's Clerk check turned down for too many requests: its unfinished row, amber. */
export const RETRYING_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    [CLERK_JOB]: {
      facts: { failStreak: 0, lastFailedAt: at(6, 20, 30), parked: 0, failing: 1 },
      failingSince: at(6, 20),
    } as Partial<HealthCronView>,
  }),
);

/** The Clerk check stopped at the end of its ladder: its run failed, its unfinished row kept. */
export const STOPPED_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    [CLERK_JOB]: {
      lastRun: { startedAt: CLERK_RUN, outcome: 'failed' },
      facts: { failStreak: 0, lastFailedAt: at(6, 56), parked: 0, failing: 1 },
      failingSince: at(6, 20),
    } as Partial<HealthCronView>,
  }),
);

/** The Clerk check stopped at its read limit: unfinished work, amber. */
export const LIMIT_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    [CLERK_JOB]: {
      facts: { failStreak: 0, lastFailedAt: at(6, 24), parked: 0, failing: 1 },
      failingSince: at(6, 24),
    } as Partial<HealthCronView>,
  }),
);

/** The drift repair fixed one a few minutes ago. */
export const DRIFT_SUMMARY: HealthSummaryView = summaryOf(
  crons({ [DRIFT_JOB]: { lastRun: { startedAt: DRIFT_RUN, outcome: 'ok' } } }),
);

/** States: the sweep before its first recorded tick. */
export const NOT_RECORDED_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    [RESET_JOB]: { inputs: { watchedSince: NOW - 20 * MIN }, lastOkAt: null, lastRun: null },
  }),
);

/** States: the sweep threw three times running. */
export const FAILED_SUMMARY: HealthSummaryView = summaryOf(
  crons({
    [RESET_JOB]: {
      inputs: { lastTickAt: at(14, 0), lastOutcome: 'failed' },
      lastOkAt: at(13, 15),
      lastError: 'Too many reads in a single function execution',
      facts: { failStreak: 3, lastFailedAt: at(14, 0), parked: 0, failing: 0 },
    },
  }),
);

// ── The days ───────────────────────────────────────────────────────────────────────────────────

/** A day's work: three resets and five drifted rows over the month, a Clerk repair today (`clerk`). */
function workOf(dayIndex: number, clerkToday = false): FamilyDayWork[] {
  const out: FamilyDayWork[] = [];
  if (dayIndex === 1 || dayIndex === 12 || dayIndex === 17) {
    out.push({
      job: RESET_JOB,
      worked: 1,
      runs: 1,
      counts: { reset: 1, failed: 0, parked: 0, skipped: dayIndex === 17 ? 1 : 0 },
      capped: false,
    });
  }
  if (dayIndex === 2) {
    out.push({
      job: RESET_JOB,
      worked: 3,
      runs: 3,
      counts: { reset: 0, failed: 3, parked: 1, skipped: 0 },
      capped: false,
    });
  }
  const drift: Readonly<Record<number, Record<string, number>>> = {
    1: { statusDrift: 1 },
    4: { otherDrift: 1 },
    6: { statusDrift: 1 },
    11: { otherDrift: 1, profileDrift: 1 },
  };
  const d = drift[dayIndex];
  if (d !== undefined) {
    const n = dayIndex === 11 ? 2 : 1;
    out.push({
      job: DRIFT_JOB,
      worked: 1,
      runs: 1,
      counts: { checked: 10, drifted: n, failed: 0, ...d },
      capped: false,
    });
  }
  if (clerkToday && dayIndex === 0) {
    out.push({
      job: CLERK_JOB,
      worked: 1,
      runs: 1,
      counts: { steps: 2, repaired: 1, unlockAsked: 1, clerkReads: 2 },
      capped: false,
    });
  }
  if (dayIndex === 13) {
    out.push({
      job: CLERK_JOB,
      worked: 1,
      runs: 1,
      counts: { steps: 2, repaired: 1, lockAsked: 1, clerkReads: 2 },
      capped: false,
    });
  }
  return out;
}

/** The 29 days before today, rolled up and counted (the day counter's). */
export const PEOPLE_DAYS: FamilyDaysRead = {
  family: 'people',
  days: Array.from({ length: FAMILY_TOTAL_DAYS - 1 }, (_, k) => {
    const i = FAMILY_TOTAL_DAYS - 1 - k;
    return { day: DAY_MS - i * DAY, work: workOf(i), trouble: [] };
  }),
  rolledUpThrough: DAY_MS - DAY,
};
export const PEOPLE_TODAY: FamilyTodayRead = {
  family: 'people',
  today: { day: DAY_MS, work: workOf(0) },
};
/** Today with the Clerk check's one repair. */
export const CLERK_TODAY: FamilyTodayRead = {
  family: 'people',
  today: { day: DAY_MS, work: workOf(0, true) },
};
/** Days before the family was counted (`recorded: false`): its totals a floor. */
export const UNRECORDED_DAYS: FamilyDaysRead = {
  ...PEOPLE_DAYS,
  days: PEOPLE_DAYS.days.map((d) =>
    d.day < DAY_MS - 7 * DAY ? { ...d, work: [], recorded: false } : d,
  ),
};

// ── The page's own reads ───────────────────────────────────────────────────────────────────────

const none = { n: 0, capped: false };
const pid = (s: string) => s as Id<'profiles'>;
/** Rob Tremblay's suspension ends Fri 16 Oct 09:00. */
export const NEXT_ENDS = at(9, 0, 0, -2);

/** Quiet: two suspended, nothing behind, the Clerk check in step (its last kept run long gone). */
export const FACTS: PeopleFactsRead = {
  answeredAt: NOW,
  suspended: { n: 2, capped: false },
  nextEndsAt: NEXT_ENDS,
  lapsed: none,
  stale: none,
  driftFailing: none,
  clerk: { unfinished: null, lastRun: null },
};

/** Clerk's tally this morning: one unlock repaired, in two steps, two requests. */
export const CLERK_TALLY_RUN: NonNullable<PeopleFactsRead['clerk']['lastRun']> = {
  startedAt: CLERK_RUN,
  finishedAt: CLERK_RUN + 14_000,
  outcome: 'ok',
  counts: {
    steps: 2,
    repaired: 1,
    convexChecked: 3,
    lockAsked: 0,
    notInClerk: 0,
    seedSkipped: 2,
    clerkChecked: 3,
    unlockAsked: 1,
    noProfile: 0,
    beingDeleted: 0,
    overCap: 0,
    clerkReads: 2,
  },
  detail: null,
};

export const FACTS_PARKED: PeopleFactsRead = {
  ...FACTS,
  suspended: { n: 3, capped: false },
  lapsed: { n: 1, capped: false },
};
export const FACTS_CLERK: PeopleFactsRead = {
  ...FACTS,
  clerk: { unfinished: null, lastRun: CLERK_TALLY_RUN },
};
/** Turned down at 06:20, the 30 s retry turned down too, waiting on the 5-minute one. */
export const FACTS_RETRYING: PeopleFactsRead = {
  ...FACTS,
  clerk: {
    unfinished: {
      cause: 'TooManyRequests',
      scope: 'retrying',
      tries: 2,
      since: at(6, 20),
      at: at(6, 20, 30),
      retryAt: at(6, 25, 30),
    },
    lastRun: { ...CLERK_TALLY_RUN, startedAt: at(6, 20, 0, 13), finishedAt: at(6, 20, 14, 13) },
  },
};
/** The ladder ran out: stopped at 06:56, the operator emailed. */
export const FACTS_STOPPED: PeopleFactsRead = {
  ...FACTS,
  clerk: {
    unfinished: {
      cause: 'TooManyRequests',
      scope: 'stopped',
      tries: 4,
      since: at(6, 20),
      at: at(6, 56),
      retryAt: null,
    },
    lastRun: {
      ...CLERK_TALLY_RUN,
      outcome: 'failed',
      counts: { steps: 1, repaired: 0, clerkReads: 1 },
    },
  },
};
/** Stopped at its read limit: tomorrow's run takes the rest. */
export const FACTS_LIMIT: PeopleFactsRead = {
  ...FACTS,
  clerk: {
    unfinished: {
      cause: 'Capped',
      scope: 'limit',
      tries: 1,
      since: at(6, 24),
      at: at(6, 24),
      retryAt: null,
    },
    lastRun: null,
  },
};
/** The drift repair's backlog: none older than a day, one refresh failing. */
export const FACTS_DRIFT: PeopleFactsRead = { ...FACTS, driftFailing: { n: 1, capped: false } };
/** Past every cap. */
export const FACTS_CAPPED: PeopleFactsRead = {
  ...FACTS,
  suspended: { n: 50, capped: true },
  stale: { n: 100, capped: true },
};

/** Jamie Moreau's suspension ran its course on Tue 13. */
export const RESETS: PeopleResetsRead = {
  answeredAt: NOW,
  seesPeople: true,
  count: { n: 1, capped: false },
  scanCapped: false,
  people: [
    {
      key: 'audit_jamie',
      userId: pid('k4ymjamie0c2d'),
      name: 'Jamie Moreau',
      handle: 'jm_ice',
      imageUrl: null,
      suspendedUntil: at(9, 0, 0, 1),
      resetAt: RESET_RUN,
    },
  ],
};
/** The same for a viewer who may not see people: no name, no link. */
export const RESETS_NO_PEOPLE: PeopleResetsRead = {
  ...RESETS,
  seesPeople: false,
  people: RESETS.people.map((p) => ({ ...p, userId: null, name: null, handle: null })),
};
export const RESETS_NONE: PeopleResetsRead = {
  ...RESETS,
  count: none,
  people: [],
};

/** Luc Pelletier's reset parked on Mon 12; the daily retry failed again this morning. */
export const PARKED_ONE: PeopleParkedRead = {
  answeredAt: NOW,
  seesPeople: true,
  count: { n: 1, capped: false },
  maxTries: 3,
  people: [
    {
      // The mirror row's own id, as the server keys the list (never the profile's).
      key: 'jf7xmirror0r2q',
      userId: pid('k3tbluc000n8w'),
      name: 'Luc Pelletier',
      handle: 'lucp',
      imageUrl: null,
      suspendedUntil: at(13, 45, 0, 2),
      tries: 3,
      errorClass: 'TypeError',
      firstFailedAt: at(13, 45, 0, 2),
      parkedAt: at(14, 15, 0, 2),
      retriedAt: at(5, 50),
    },
  ],
};
export const PARKED_NONE: PeopleParkedRead = {
  answeredAt: NOW,
  seesPeople: true,
  count: none,
  maxTries: 3,
  people: [],
};

// ── The runs ───────────────────────────────────────────────────────────────────────────────────

const run = (job: PeopleJob, startedAt: number, over: Partial<CronRunView> = {}): CronRunView =>
  cronRun(job, startedAt, {
    id: `${job.replaceAll(' ', '-')}-${startedAt}` as Id<'cronRuns'>,
    // A mutation's duration is never measured (the read sends none); the Clerk check, an action's, is.
    durationMs: null,
    ...over,
  });

/** Each cron's runs, newest first, as the board draws them. */
export function peopleRunsFor(job: string): CronRunView[] {
  switch (job) {
    case RESET_JOB:
      return [
        run(job, RESET_RUN, { counts: { reset: 1, failed: 0, parked: 0, skipped: 0 } }),
        run(job, at(18, 0, 0, 12), { counts: { reset: 1, failed: 0, parked: 0, skipped: 0 } }),
        run(job, at(12, 15, 0, 17), { counts: { reset: 1, failed: 0, parked: 0, skipped: 1 } }),
      ];
    case DRIFT_JOB:
      return [
        run(job, DRIFT_RUN, { counts: { checked: 10, drifted: 1, failed: 0, statusDrift: 1 } }),
        run(job, at(16, 40, 0, 4), {
          counts: { checked: 10, drifted: 1, failed: 0, otherDrift: 1 },
        }),
        run(job, at(9, 30, 0, 6), {
          counts: { checked: 10, drifted: 1, failed: 0, statusDrift: 1 },
        }),
      ];
    case CLERK_JOB:
      return [
        run(job, CLERK_RUN, {
          durationMs: 14_000,
          counts: { steps: 2, repaired: 1, clerkReads: 2, unlockAsked: 1 },
        }),
      ];
    default:
      return [];
  }
}

/** While this morning's Clerk check retries: its last kept run is Thu 1 Oct's. */
export function retryingRunsFor(job: string): CronRunView[] {
  if (job !== CLERK_JOB) return peopleRunsFor(job);
  return [
    run(job, at(6, 20, 0, 13), {
      durationMs: 14_000,
      counts: { steps: 2, repaired: 1, clerkReads: 2, lockAsked: 1 },
    }),
  ];
}
