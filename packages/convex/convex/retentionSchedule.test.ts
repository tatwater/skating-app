/**
 * **Retention's fixed times and the truth fix** (B01-8g-1): the five daily sweeps run at core's
 * `RETENTION_DAILY_TIMES` (D404), each its own minute among every fixed-time cron; and the two photo
 * jobs whose own walk retries their parked rows read *retrying* on Health, never *parked* (D356
 * amended), while the rotation's parked rows stay red.
 */

import { HEALTH_FAMILY_OF, RETENTION_DAILY_TIMES, RETENTION_JOBS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import { CRON_JOBS } from './cronJobs';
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

describe('the five daily sweeps (D404)', () => {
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
    const minuteOf = (s: (typeof CRON_JOBS)[number]['schedule']) =>
      'daily' in s
        ? s.daily.hourUTC * 60 + s.daily.minuteUTC
        : 'weekly' in s
          ? s.weekly.hourUTC * 60 + s.weekly.minuteUTC
          : null;
    const ours = new Set(Object.keys(RETENTION_DAILY_TIMES));
    const taken = new Map<number, string[]>();
    for (const e of CRON_JOBS) {
      const m = minuteOf(e.schedule);
      if (m !== null) taken.set(m, [...(taken.get(m) ?? []), e.name]);
    }
    for (const [job, at] of Object.entries(RETENTION_DAILY_TIMES)) {
      const at_ = at.hourUTC * 60 + at.minuteUTC;
      expect(taken.get(at_), job).toEqual([job]);
    }
    expect(ours.size).toBe(5);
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

async function seedFailure(t: T, job: FailingJob, key: string, parked: boolean) {
  await t.run((ctx) =>
    ctx.db.insert('jobFailures', {
      job,
      key,
      attempts: parked ? 3 : 1,
      errorClass: 'Error',
      firstFailedAt: T0 - HOUR,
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
    await seedFailure(t, job, 'a', true);
    await seedFailure(t, job, 'b', false);
    expect(await t.run((ctx) => healthWorkOf(ctx, job))).toEqual({
      failing: 2,
      parked: 0,
      capped: false,
    });
    const summary = (await admin.query(api.machineryHealth.summary, { now: T0 })) as {
      crons: { job: string; facts: { failing: number; parked: number }; verdict: unknown }[];
    };
    expect(summary.crons.find((c) => c.job === cron)).toMatchObject({
      facts: { failing: 2, parked: 0 },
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
    });
    const summary = (await admin.query(api.machineryHealth.summary, { now: T0 })) as {
      crons: { job: string; facts: { failing: number; parked: number } }[];
    };
    expect(summary.crons.find((c) => c.job === 'sweep photo files')?.facts).toMatchObject({
      failing: 0,
      parked: 1,
    });
  });
});

describe('the keep durations the retention ruler draws', () => {
  test('a picker session lives an hour; a cache row is kept a day past its hour', () => {
    expect(PICKER_SESSION_LIFETIME_MS).toBe(HOUR);
    expect(WEATHER_CACHE_RETENTION_MS).toBe(24 * HOUR);
  });
});
