/**
 * **A failing mark walk on Health** — read through the real reads (`machineryHealth.summary`, and
 * `recurringJobs.health` for the error class): a walk failing at its smallest page reads *retrying*
 * (amber) under *retry parked body geometry*, the daily retry that owns it; parked at the third, *red*;
 * through again, nothing. Classes only, never a message.
 */

import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import { MIN_PAGE_SCALE } from './geoWalk';
import * as recurringWork from './lib/recurringWork';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

/** Tuesday 1 December 2026, 13:00 UTC: far from every fixed time. */
const T0 = Date.UTC(2026, 11, 1, 13, 0);
const CRON = 'retry parked body geometry';
let clock = T0;
const tick = (ms: number) => {
  clock += ms;
  vi.setSystemTime(clock);
};

beforeEach(() => {
  vi.useFakeTimers();
  clock = T0;
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function seedAdmin(t: T) {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'admin',
      displayName: 'admin',
      username: 'admin',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: {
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
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'admin' as const,
      status: 'active' as const,
      createdAt: T0,
    }),
  );
  return t.withIdentity({ subject: 'admin' });
}

/** What Health and Machinery say of the walk's cron now. */
async function read(admin: ReturnType<T['withIdentity']>) {
  const summary = await admin.query(api.machineryHealth.summary, { now: clock });
  const cron = summary.crons.find((c) => c.job === CRON);
  const { jobs } = await admin.query(api.recurringJobs.health, {});
  const job = jobs.find(
    (j) => j.job === CRON && Object.keys(j.errorClasses).includes('RangeError'),
  );
  return { cron, job };
}

describe('a failing mark walk on Health', () => {
  test('retrying reads amber, parked reads red, each with its error class; through, nothing', async () => {
    const t = harness();
    const admin = await seedAdmin(t);
    const failing = { on: true };
    const real = recurringWork.asItem;
    vi.spyOn(recurringWork, 'asItem').mockImplementation(async (key, work) =>
      failing.on
        ? real(key, async () => {
            throw new RangeError('a message Health must never show');
          })
        : real(key, work),
    );
    // A walk at its smallest page, held by run `c` (its earlier pages halved it there).
    await t.run((ctx) =>
      ctx.db.insert('bodyGeoMarkQueue', {
        stage: 'active',
        at: clock,
        all: [{ minLng: -72.1, maxLng: -71.9, minLat: 43.9, maxLat: 44.1 }],
        namesakes: [],
        pins: [],
        pinCounties: [],
        seenAt: clock,
        step: { phase: 'boxes', index: 0 },
        chain: 'c',
        chainUntil: clock + 60_000,
        source: 'geo',
        pageScale: MIN_PAGE_SCALE,
      }),
    );
    const before = await read(admin);
    expect(before.cron?.facts).toMatchObject({ failing: 0, parked: 0 });
    expect(before.job).toBeUndefined();

    tick(31_000);
    expect((await t.action(internal.geoWalk.drainMarks, { chain: 'c' })).state).toBe('failed');
    const retrying = await read(admin);
    expect(retrying.cron?.facts).toMatchObject({ failing: 1, parked: 0 });
    expect(retrying.cron?.verdict.tone).toBe('amber');
    expect(retrying.job).toMatchObject({ failing: 1, parked: 0, errorClasses: { RangeError: 1 } });

    for (const state of ['failed', 'parked']) {
      tick(31_000);
      expect((await t.action(internal.geoWalk.drainMarks, { chain: 'c' })).state).toBe(state);
    }
    const parked = await read(admin);
    expect(parked.cron?.facts).toMatchObject({ failing: 0, parked: 1 });
    expect(parked.cron?.verdict.tone).toBe('red');
    expect(parked.job).toMatchObject({ failing: 0, parked: 1, errorClasses: { RangeError: 1 } });
    // Only the class crosses.
    expect(JSON.stringify(parked)).not.toContain('Health must never show');

    // The daily retry, with the page fixed: walked to its end, and Health is clear again.
    failing.on = false;
    tick(86_400_000);
    expect(await t.mutation(internal.geoWalk.retryParkedWalks, {})).toEqual({ unparked: 1 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const clear = await read(admin);
    expect(clear.cron?.facts).toMatchObject({ failing: 0, parked: 0 });
    expect(clear.job).toBeUndefined();
  });
});
