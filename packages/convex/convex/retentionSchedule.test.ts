/**
 * **Retention's fixed times and the truth fix** (B01-8g-1): the nine daily sweeps run at core's
 * `RETENTION_DAILY_TIMES` (D379), each its own minute among every fixed-time cron, as are the five
 * six-hourly prunes' four times a day (`RETENTION_SIX_HOURLY_TIMES`); and the two photo
 * jobs whose own walk retries their parked rows read *retrying* on Health, never *parked* (D356
 * amended), while the rotation's parked rows stay red.
 */

import {
  HEALTH_FAMILY_OF,
  RETENTION_DAILY_TIMES,
  RETENTION_JOBS,
  RETENTION_SIX_HOURLY_TIMES,
  sixHourlyTimes,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import { CRON_JOBS, cronJob, cronPeriodMs, sixHourlyCron } from './cronJobs';
import crons from './crons';
import { PICKER_SESSION_LIFETIME_MS } from './googlePhotos';
import { HEALTH_WORK_OF, healthWorkOf, RETRIED_BY_ITS_WALK } from './lib/cronJobState';
import type { FailingJob } from './lib/enums';
import schema from './schema';
import { WEATHER_CACHE_RETENTION_MS } from './storageHygiene';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Tuesday 1 December 2026, 13:00 UTC: far from every fixed time. */
const T0 = Date.UTC(2026, 11, 1, 13, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the nine daily sweeps (D379; the support email ledger’s purge since B06-2, the support images’ sweep since B06-6, the group archive’s July clear since B08-3a, the support conversations’ since B06)', () => {
  test('the registry holds each at its fixed UTC time, and no other Retention cron is daily', () => {
    for (const [job, at] of Object.entries(RETENTION_DAILY_TIMES)) {
      const entry = CRON_JOBS.find((e) => e.name === job);
      expect(entry?.schedule, job).toEqual({ daily: at });
    }
    const daily = CRON_JOBS.filter(
      (e) => (RETENTION_JOBS as readonly string[]).includes(e.name) && 'daily' in e.schedule,
    ).map((e) => e.name);
    expect(daily.sort()).toEqual(Object.keys(RETENTION_DAILY_TIMES).sort());
  });

  test('every Retention cron is in the registry and in the Retention family', () => {
    for (const job of RETENTION_JOBS) {
      expect(
        CRON_JOBS.some((e) => e.name === job),
        job,
      ).toBe(true);
      expect(HEALTH_FAMILY_OF[job], job).toBe('retention');
    }
  });

  test('none shares its minute with any other fixed-time cron', () => {
    const taken = takenMinutes();
    for (const [job, at] of Object.entries(RETENTION_DAILY_TIMES)) {
      const at_ = at.hourUTC * 60 + at.minuteUTC;
      expect(taken.get(at_), job).toEqual([job]);
    }
    expect(Object.keys(RETENTION_DAILY_TIMES)).toHaveLength(9);
  });
});

/** Every fixed-time cron's minutes of the day (a six-hourly cron's four), and who holds each. */
function takenMinutes(): Map<number, string[]> {
  const minutesOf = (s: (typeof CRON_JOBS)[number]['schedule']): number[] =>
    'daily' in s
      ? [s.daily.hourUTC * 60 + s.daily.minuteUTC]
      : 'weekly' in s
        ? [s.weekly.hourUTC * 60 + s.weekly.minuteUTC]
        : 'sixHourly' in s
          ? sixHourlyTimes(s.sixHourly).map(([h, m]) => h * 60 + m)
          : [];
  const taken = new Map<number, string[]>();
  for (const e of CRON_JOBS) {
    for (const m of minutesOf(e.schedule)) taken.set(m, [...(taken.get(m) ?? []), e.name]);
  }
  return taken;
}

describe('the five six-hourly prunes (D379, amended at B01-8g-1a)', () => {
  test('the registry holds each at its four fixed UTC times, and no other cron is six-hourly', () => {
    for (const [job, at] of Object.entries(RETENTION_SIX_HOURLY_TIMES)) {
      expect(cronJob(job)?.schedule, job).toEqual({ sixHourly: at });
    }
    const six = CRON_JOBS.filter((e) => 'sixHourly' in e.schedule).map((e) => e.name);
    expect(six.sort()).toEqual(Object.keys(RETENTION_SIX_HOURLY_TIMES).sort());
  });

  test('each is registered as a cron expression at its minute, on its four hours', () => {
    expect(sixHourlyCron(RETENTION_SIX_HOURLY_TIMES['prune oauth states'])).toBe(
      '5 2,8,14,20 * * *',
    );
    expect(sixHourlyCron({ hourUTC: 9, minuteUTC: 0 })).toBe('0 3,9,15,21 * * *');
    const registered = (crons as unknown as { crons: Record<string, { schedule: unknown }> }).crons;
    for (const [job, at] of Object.entries(RETENTION_SIX_HOURLY_TIMES)) {
      expect(registered[job]?.schedule, job).toEqual({ type: 'cron', cron: sixHourlyCron(at) });
    }
  });

  test('none of their twenty minutes is any other fixed-time cron’s', () => {
    const taken = takenMinutes();
    for (const [job, at] of Object.entries(RETENTION_SIX_HOURLY_TIMES)) {
      for (const [h, m] of sixHourlyTimes(at)) expect(taken.get(h * 60 + m), job).toEqual([job]);
    }
  });

  test('they tick six hours apart, so Health reads them by a six-hour period', () => {
    for (const job of Object.keys(RETENTION_SIX_HOURLY_TIMES)) {
      const entry = cronJob(job);
      expect(entry && cronPeriodMs(entry.schedule), job).toBe(6 * HOUR);
    }
  });
});

describe('two crons share 09:50 UTC (registered at B01-8g-1a, not fixed here)', () => {
  test('the clash is the known pair, and no other minute is shared by crons that run every day', () => {
    // The weekly crons share 05:00 on different days, which is no clash.
    const weekly = new Set(CRON_JOBS.filter((e) => 'weekly' in e.schedule).map((e) => e.name));
    const shared = [...takenMinutes()]
      .map(([m, jobs]) => [m, jobs.filter((j) => !weekly.has(j)).sort()] as const)
      .filter(([, jobs]) => jobs.length > 1);
    expect(shared).toEqual([
      [9 * 60 + 50, ['retry parked recurring work', 'retry parked suspension resets']],
    ]);
  });
});

// ── The truth fix (D356 amended) ─────────────────────────────────────────────────────────────────

const NOTIF_PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: false,
  greatReportNearby: false,
  moderatorDecision: false,
  supportEmailReceived: false,
};

async function seedAdmin(t: T) {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'admin',
      displayName: 'admin',
      username: 'admin',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'admin' as const,
      status: 'active' as const,
      createdAt: T0,
    }),
  );
  return t.withIdentity({ subject: 'admin' });
}

async function seedFailure(
  t: T,
  job: FailingJob,
  key: string,
  parked: boolean,
  firstFailedAt = T0 - HOUR,
) {
  await t.run((ctx) =>
    ctx.db.insert('jobFailures', {
      job,
      key,
      attempts: parked ? 3 : 1,
      errorClass: 'Error',
      firstFailedAt,
      lastFailedAt: T0 - HOUR,
      ...(parked ? { parkedAt: T0 - HOUR } : {}),
    }),
  );
}

/** A heartbeat that ticked cleanly this morning at its fixed time. */
async function seedHeartbeat(t: T, job: string, at: number) {
  await t.run((ctx) =>
    ctx.db.insert('cronHeartbeats', {
      job,
      lastTickAt: at,
      lastOutcome: 'ok' as const,
      lastOkAt: at,
      failStreak: 0,
    }),
  );
}

const MORNING = (h: number, m: number) => Date.UTC(2026, 11, 1, h, m);

describe('the photo walks’ parked rows are still retrying (D356 amended)', () => {
  test('the set is the Inbox repair and the two photo walks, never the rotation', () => {
    expect(RETRIED_BY_ITS_WALK).toEqual(new Set(['inboxRepair', 'photoPurge', 'orphanPhotos']));
    expect(RETRIED_BY_ITS_WALK.has('photoRotation')).toBe(false);
    expect(HEALTH_WORK_OF.photoPurge).toBe('purge removed photos');
    expect(HEALTH_WORK_OF.orphanPhotos).toBe('sweep orphan photos');
  });

  test.each([
    ['photoPurge', 'purge removed photos'],
    ['orphanPhotos', 'sweep orphan photos'],
  ] as const)('%s: a parked row reads failing (retrying, amber), not parked', async (job, cron) => {
    const t = harness();
    const admin = await seedAdmin(t);
    const at = RETENTION_DAILY_TIMES[cron];
    await seedHeartbeat(t, cron, MORNING(at.hourUTC, at.minuteUTC));
    // The parked row failed first: it is the oldest piece still retrying (B01-8g-1a).
    await seedFailure(t, job, 'a', true, T0 - 3 * DAY);
    await seedFailure(t, job, 'b', false);
    expect(await t.run((ctx) => healthWorkOf(ctx, job))).toEqual({
      failing: 2,
      parked: 0,
      capped: false,
      failingSince: T0 - 3 * DAY,
    });
    const summary = (await admin.query(api.machineryHealth.summary, { now: T0 })) as {
      crons: { job: string; facts: { failing: number; parked: number }; verdict: unknown }[];
    };
    expect(summary.crons.find((c) => c.job === cron)).toMatchObject({
      facts: { failing: 2, parked: 0 },
      failingSince: T0 - 3 * DAY,
      verdict: { word: 'retrying', tone: 'amber' },
    });
  });

  test('the rotation’s parked rows stay parked under sweep photo files', async () => {
    const t = harness();
    const admin = await seedAdmin(t);
    const at = RETENTION_DAILY_TIMES['sweep photo files'];
    await seedHeartbeat(t, 'sweep photo files', MORNING(at.hourUTC, at.minuteUTC));
    await seedFailure(t, 'photoRotation', 'r', true);
    expect(await t.run((ctx) => healthWorkOf(ctx, 'photoRotation'))).toEqual({
      failing: 0,
      parked: 1,
      capped: false,
      failingSince: null,
    });
    const summary = (await admin.query(api.machineryHealth.summary, { now: T0 })) as {
      crons: { job: string; facts: { failing: number; parked: number }; failingSince: unknown }[];
    };
    const files = summary.crons.find((c) => c.job === 'sweep photo files');
    expect(files?.facts).toMatchObject({ failing: 0, parked: 1 });
    // A parked piece waiting on a person is not retrying: no *since*.
    expect(files?.failingSince).toBeNull();
  });

  test('failingSince is the oldest failing piece across a cron’s jobs; a job’s parked rows count only when its walk retries them', async () => {
    const t = harness();
    const admin = await seedAdmin(t);
    // The rotation (parked, waiting on a person) is older, but it isn't retrying.
    await seedFailure(t, 'photoRotation', 'r', true, T0 - 9 * DAY);
    await seedFailure(t, 'photoRotation', 's', false, T0 - 2 * DAY);
    const summary = (await admin.query(api.machineryHealth.summary, { now: T0 })) as {
      crons: { job: string; failingSince: number | null }[];
    };
    expect(summary.crons.find((c) => c.job === 'sweep photo files')?.failingSince).toBe(
      T0 - 2 * DAY,
    );
    // Every cron with nothing failing reads null.
    expect(
      summary.crons
        .filter((c) => c.job !== 'sweep photo files')
        .every((c) => c.failingSince === null),
    ).toBe(true);
  });
});

describe('the keep durations the retention ruler draws', () => {
  test('a picker session lives an hour; a cache row is kept a day past its hour', () => {
    expect(PICKER_SESSION_LIFETIME_MS).toBe(HOUR);
    expect(WEATHER_CACHE_RETENTION_MS).toBe(24 * HOUR);
  });
});
