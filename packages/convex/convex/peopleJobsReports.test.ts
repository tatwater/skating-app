/**
 * **What the People crons report** (B01-8i): each tick's `cronReport` under core's `PEOPLE_COUNTS`,
 * through the dispatcher — a run row only for a tick that changed something, its counts the whole
 * run's (a continuation's added, or carried while the run is unwritten), and the day counter the same
 * as the runs. The drift repair counts what each drifted row was behind on, and keeps its failures as
 * `peopleDrift` rows until the row next refreshes.
 */
import { PEOPLE_COUNTS, PEOPLE_DRIFT_KEYS } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import * as audit from './lib/audit';
import { dayCountsOf } from './lib/cronDayCounts';
import { refreshPersonRow } from './lib/peopleRows';
import { driftKeysOf } from './peopleJobs';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const MIN = 60_000;
const DAY = 86_400_000;
const T0 = Date.UTC(2027, 0, 14, 12);
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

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

async function seed(t: T, subject: string, over: Partial<Doc<'profiles'>> = {}) {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
      ...over,
    });
    await refreshPersonRow(ctx, id);
    return id;
  });
}

const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers, 10_000);
const tick = (t: T, job: string) => t.mutation(internal.cronRuns.tickMutation, { job });
const runsOf = (t: T, job: string) =>
  t.run((ctx) =>
    ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', job))
      .collect(),
  );
const dayOf = (t: T, job: string) =>
  t.run((ctx) =>
    ctx.db
      .query('cronDayCounts')
      .withIndex('by_job_day', (q) => q.eq('job', job))
      .collect(),
  );
const ageRows = (t: T) =>
  t.run(async (ctx) => {
    for (const row of await ctx.db.query('peopleRows').collect()) {
      await ctx.db.patch(row._id, { refreshedAt: Date.now() - 2 * DAY });
    }
  });

/** The day counter holds exactly the sums of the job's runs (its spec's keys, zeros dropped). */
async function dayMatchesRuns(t: T, job: string) {
  const runs = await runsOf(t, job);
  const summed: Record<string, number> = {};
  for (const run of runs) {
    for (const [k, n] of Object.entries(run.counts ?? {}))
      summed[k] = (summed[k] ?? 0) + (n as number);
  }
  const [day] = await dayOf(t, job);
  expect(day?.runs ?? 0).toBe(runs.length);
  expect(day?.counts ?? {}).toEqual(dayCountsOf(job, summed));
}

describe('the lapsed-suspension sweep', () => {
  test('a quiet tick writes no run; a tick that reset someone does, and the day counter matches', async () => {
    const t = convexTest(schema, modules);
    const job = 'reset lapsed suspensions';
    await tick(t, job);
    expect(await runsOf(t, job)).toHaveLength(0);
    await seed(t, 'lapsed', { status: 'suspended', suspendedUntil: T0 - MIN });
    await seed(t, 'leaving', {
      status: 'suspended',
      suspendedUntil: T0 - MIN,
      deletionRequestedAt: T0 - DAY,
    });
    vi.advanceTimersByTime(15 * MIN);
    await tick(t, job);
    const [run] = await runsOf(t, job);
    expect(run?.counts).toEqual({ reset: 1, failed: 0, parked: 0, skipped: 0 });
    await dayMatchesRuns(t, job);
  });

  test('a continuation’s resets join the tick’s run, which counts the whole sweep', async () => {
    const t = convexTest({ schema, modules, transactionLimits: true });
    const job = 'reset lapsed suspensions';
    const poison = await seed(t, 'poison', { status: 'suspended', suspendedUntil: T0 - 3 * MIN });
    await seed(t, 'r1', { status: 'suspended', suspendedUntil: T0 - 2 * MIN });
    await seed(t, 'r2', { status: 'suspended', suspendedUntil: T0 - MIN });
    const real = audit.writePersonAudit;
    vi.spyOn(audit, 'writePersonAudit').mockImplementation(async (ctx, entry) => {
      if (entry.targetId === poison) throw new Error('poison');
      return real(ctx, entry);
    });
    await tick(t, job);
    // The poisoned reset charged the pass its whole allowance: the rest went to a continuation.
    expect((await runsOf(t, job))[0]?.counts).toMatchObject({ failed: 1, reset: 0 });
    await drain(t);
    const runs = await runsOf(t, job);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.counts).toMatchObject({ reset: 2, failed: 1, parked: 0 });
    // Each continuation is a pass the run's words count (*First pass · N more followed*).
    expect(runs[0]?.counts?.passes).toBeGreaterThan(0);
    await dayMatchesRuns(t, job);
  });
});

describe('the daily retry', () => {
  test('reports what it tried and what it reset', async () => {
    const t = convexTest(schema, modules);
    const job = 'retry parked suspension resets';
    await seed(t, 'parked', {
      status: 'suspended',
      suspendedUntil: T0 - DAY,
      lapseAttempts: 3,
      lapseErrorClass: 'Error',
      lapseParkedAt: T0 - DAY,
    });
    await tick(t, job);
    const [run] = await runsOf(t, job);
    expect(run?.counts).toEqual({ tried: 1, reset: 1, failed: 0, skipped: 0 });
    await dayMatchesRuns(t, job);
  });

  test('a run that only passed someone by writes no run', async () => {
    const t = convexTest(schema, modules);
    const job = 'retry parked suspension resets';
    await seed(t, 'leaving', {
      status: 'suspended',
      suspendedUntil: T0 - DAY,
      deletionRequestedAt: T0 - DAY,
      lapseAttempts: 3,
      lapseErrorClass: 'Error',
      lapseParkedAt: T0 - DAY,
    });
    await tick(t, job);
    expect(await runsOf(t, job)).toHaveLength(0);
  });
});

describe('the rows drift repair', () => {
  test('counts the rows it checked, the ones that drifted, and what each was behind on', async () => {
    const t = convexTest(schema, modules);
    const job = 'repair people rows drift';
    const p = await seed(t, 'p');
    const q = await seed(t, 'q');
    await seed(t, 'r');
    await t.run(async (ctx) => {
      // Writes that skipped their refresh: a ban, and a new name and photo.
      await ctx.db.patch(p, { status: 'banned' });
      await ctx.db.patch(q, { displayName: 'Q Renamed', profileImageUrl: 'https://x/q.png' });
    });
    await ageRows(t);
    await tick(t, job);
    const [run] = await runsOf(t, job);
    expect(run?.counts).toEqual({
      checked: 3,
      drifted: 2,
      failed: 0,
      statusDrift: 1,
      profileDrift: 1,
    });
    await dayMatchesRuns(t, job);
  });

  test('a quiet check writes no run', async () => {
    const t = convexTest(schema, modules);
    const job = 'repair people rows drift';
    await seed(t, 'p');
    await ageRows(t);
    await tick(t, job);
    expect(await runsOf(t, job)).toHaveLength(0);
  });

  test('a refresh that throws is a peopleDrift row until the row refreshes again', async () => {
    const t = convexTest(schema, modules);
    const p = await seed(t, 'p');
    await ageRows(t);
    const lib = await import('./lib/peopleRows');
    vi.spyOn(lib, 'refreshPersonRow').mockRejectedValueOnce(new TypeError('poison'));
    expect(await t.mutation(internal.peopleJobs.repairDrift, {})).toMatchObject({
      checked: 1,
      failed: 1,
    });
    const failures = () =>
      t.run((ctx) =>
        ctx.db
          .query('jobFailures')
          .withIndex('by_job_key', (q) => q.eq('job', 'peopleDrift'))
          .collect(),
      );
    expect((await failures()).map((r) => [r.key, r.errorClass, r.parkedAt])).toEqual([
      [p, 'Error', undefined],
    ]);
    // A day on, the row comes round again and refreshes: the row is cleared.
    vi.advanceTimersByTime(DAY + MIN);
    expect(await t.mutation(internal.peopleJobs.repairDrift, {})).toMatchObject({
      checked: 1,
      failed: 0,
    });
    expect(await failures()).toEqual([]);
  });
});

describe('what a drifted row was behind on, pure', () => {
  const row = {
    userId: 'u' as Id<'profiles'>,
    displayName: 'A',
    username: 'a',
    status: 'active',
    statusSince: 1,
    role: 'member',
    staffRank: 2,
    restricted: false,
    restrictions: [] as string[],
    reputationPoints: 0,
    refreshedAt: 1,
  };

  test('names each group that moved, and nothing for the refresh stamp alone', () => {
    expect(driftKeysOf(row, { ...row, status: 'banned' })).toEqual(['statusDrift']);
    expect(driftKeysOf(row, { ...row, role: 'admin', staffRank: 0 })).toEqual(['roleDrift']);
    expect(driftKeysOf(row, { ...row, restrictions: ['post'] })).toEqual(['restrictionsDrift']);
    expect(driftKeysOf(row, { ...row, profileImageUrl: 'https://x' })).toEqual(['profileDrift']);
    expect(driftKeysOf(row, { ...row, reputationPoints: 5 })).toEqual(['otherDrift']);
    expect(driftKeysOf(row, null)).toEqual(['statusDrift']);
    // A refresh that said it changed something but differs only in its stamp: never uncounted.
    expect(driftKeysOf(row, { ...row, refreshedAt: 9 })).toEqual(['otherDrift']);
  });

  test('a drifted row always counts under at least one key, each at most once, all the spec’s', () => {
    const keys = new Set<string>(PEOPLE_COUNTS['repair people rows drift'].keys);
    const field = fc.constantFrom(
      'status',
      'role',
      'restrictions',
      'displayName',
      'reputationPoints',
      'deletedAt',
      'tenureAt',
      'refreshedAt',
    );
    fc.assert(
      fc.property(fc.uniqueArray(field, { maxLength: 6 }), fc.boolean(), (moved, gone) => {
        const after: Record<string, unknown> = { ...row };
        for (const f of moved) after[f] = `moved-${f}`;
        const out = driftKeysOf(row, gone ? null : after);
        expect(out.length).toBeGreaterThan(0);
        expect(new Set(out).size).toBe(out.length);
        for (const k of out) {
          expect(keys.has(k)).toBe(true);
          expect((PEOPLE_DRIFT_KEYS as readonly string[]).includes(k)).toBe(true);
        }
      }),
    );
  });
});
