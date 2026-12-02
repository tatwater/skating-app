/**
 * **What Retention's crons report, and how their continuations add to their tick's run** (B01-8g-1,
 * D401; Ma20 for the Retention walks): each tick returns `cronReport` by core's `cronReportOf` (quiet
 * unless a *changed* count is above zero, a tick whose items only failed quiet too); each later page —
 * the notifications purge's, the orphan lap's, the departed fan-out's, the photo jobs' — adds its
 * counts to the run its tick wrote through `cronRuns.addToTickRun`, and a tick with no run makes its
 * continuations write nothing.
 */

import { RETENTION_COUNTS, type RetentionJob, seasonOf, seasonStartMs } from '@skating/core';
import type { FunctionReference } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { addToTickRun, RUN_COUNTS_MAX, RUN_ERROR_MAX, TICK_RUN_WINDOW_MS } from './cronRuns';
import { PHOTO_ORPHAN_GRACE_MS } from './lib/photoOrphans';
import * as recurringWork from './lib/recurringWork';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Tuesday 1 December 2026, 13:00 UTC. */
const T0 = Date.UTC(2026, 11, 1, 13, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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
};

async function seedUser(
  t: T,
  subject: string,
  status: 'active' | 'deleted' = 'active',
): Promise<Id<'profiles'>> {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status,
      createdAt: T0 - 400 * DAY,
      ...(status === 'deleted' ? { deletedAt: T0 - DAY } : {}),
    }),
  );
}

async function seedPhoto(
  t: T,
  uploaderId: Id<'profiles'>,
  createdAt: number,
  extra: Record<string, unknown> = {},
): Promise<Id<'photos'>> {
  return t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([`photo-${createdAt}-${Math.random()}`]));
    const thumbStorageId = await ctx.storage.store(new Blob([`thumb-${createdAt}`]));
    return ctx.db.insert('photos', {
      moderationStatus: 'visible' as const,
      storageId,
      thumbStorageId,
      uploaderId,
      placeOnMap: false,
      createdAt,
      ...extra,
    });
  });
}

/** A run row as the dispatcher writes one for a tick that worked. */
async function seedRun(t: T, job: string, startedAt: number, counts?: Record<string, number>) {
  return t.run((ctx) =>
    ctx.db.insert('cronRuns', {
      job,
      startedAt,
      finishedAt: startedAt + 5,
      outcome: 'ok' as const,
      trigger: 'cron' as const,
      ...(counts !== undefined ? { counts } : {}),
      keepUntil: startedAt + 30 * DAY,
    }),
  );
}

const tick = (t: T, job: string) => t.mutation(internal.cronRuns.tickMutation, { job });
const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers, 200);
const runsOf = (t: T, job: string) =>
  t.run(async (ctx) => (await ctx.db.query('cronRuns').collect()).filter((r) => r.job === job));

// ── addToTickRun ────────────────────────────────────────────────────────────────────────────────

describe('addToTickRun', () => {
  test('sums the counts into the newest run started at or before the tick, passes included', async () => {
    const t = harness();
    const older = await seedRun(t, 'prune oauth states', T0 - 6 * HOUR, { deleted: 9 });
    const run = await seedRun(t, 'prune oauth states', T0 - 10, { deleted: 200 });
    const later = await seedRun(t, 'prune oauth states', T0 + 10, { deleted: 1 });
    vi.setSystemTime(T0 + 2_000);
    const added = await t.run((ctx) =>
      addToTickRun(ctx, 'prune oauth states', T0, { deleted: 200, passes: 1 }),
    );
    expect(added).toBe(true);
    const rows = await t.run(async (ctx) => ({
      older: await ctx.db.get(older),
      run: await ctx.db.get(run),
      later: await ctx.db.get(later),
    }));
    expect(rows.run).toMatchObject({
      counts: { deleted: 400, passes: 1 },
      outcome: 'ok',
      finishedAt: T0 + 2_000,
    });
    expect(rows.older?.counts).toEqual({ deleted: 9 });
    expect(rows.later?.counts).toEqual({ deleted: 1 });
  });

  test('no run of its tick (a quiet tick, or yesterday’s run only): false, nothing written', async () => {
    const t = harness();
    const yesterday = await seedRun(t, 'purge removed photos', T0 - DAY, { purged: 3 });
    const before = await t.run((ctx) => ctx.db.get(yesterday));
    expect(await t.run((ctx) => addToTickRun(ctx, 'purge removed photos', T0, { purged: 1 }))).toBe(
      false,
    );
    expect(await t.run((ctx) => ctx.db.get(yesterday))).toEqual(before);
    // Just outside the window is another tick's run.
    await seedRun(t, 'purge removed photos', T0 - TICK_RUN_WINDOW_MS - 1);
    expect(await t.run((ctx) => addToTickRun(ctx, 'purge removed photos', T0, { purged: 1 }))).toBe(
      false,
    );
    expect(await t.run((ctx) => addToTickRun(ctx, 'other job', T0, { purged: 1 }))).toBe(false);
  });

  test('a failure marks the run failed with its reason, trimmed; a detail replaces the headline', async () => {
    const t = harness();
    const run = await seedRun(t, 'expire bounties', T0, { expired: 500 });
    await t.run((ctx) =>
      addToTickRun(ctx, 'expire bounties', T0, { passes: 1 }, 'x'.repeat(RUN_ERROR_MAX + 50)),
    );
    const row = await t.run((ctx) => ctx.db.get(run));
    expect(row).toMatchObject({ outcome: 'failed', counts: { expired: 500, passes: 1 } });
    expect(row?.error).toHaveLength(RUN_ERROR_MAX);
    await t.run((ctx) =>
      addToTickRun(ctx, 'expire bounties', T0, { expired: 1 }, undefined, 'the rest wait'),
    );
    expect(await t.run((ctx) => ctx.db.get(run))).toMatchObject({
      outcome: 'failed',
      detail: 'the rest wait',
      counts: { expired: 501, passes: 1 },
    });
  });

  test('counts are kept as the recorder keeps them: named like a field, finite, at most 64 keys', async () => {
    const t = harness();
    const full = Object.fromEntries(Array.from({ length: RUN_COUNTS_MAX }, (_, i) => [`k${i}`, 1]));
    const run = await seedRun(t, 'sweep photo files', T0, full);
    await t.run((ctx) =>
      addToTickRun(ctx, 'sweep photo files', T0, {
        k0: 2,
        passes: 1,
        'bad key': 5,
        nan: Number.NaN,
      }),
    );
    const counts = (await t.run((ctx) => ctx.db.get(run)))?.counts ?? {};
    expect(Object.keys(counts)).toHaveLength(RUN_COUNTS_MAX);
    expect(counts.k0).toBe(3);
    expect(counts.passes).toBeUndefined();
    expect(counts['bad key']).toBeUndefined();
  });
});

// ── Each cron's report ──────────────────────────────────────────────────────────────────────────

describe('every Retention cron but finalize reports by its spec', () => {
  type Tick = FunctionReference<'mutation', 'internal', Record<string, never>>;
  const quiet: [RetentionJob, Tick][] = [
    ['sweep expired exports', internal.storageHygiene.sweepExpiredExports as Tick],
    ['prune weather cache', internal.storageHygiene.pruneWeatherCache as Tick],
    ['prune forecast cache', internal.storageHygiene.pruneForecastCache as Tick],
    [
      'purge last season notifications',
      internal.storageHygiene.purgeLastSeasonNotifications as Tick,
    ],
    ['sweep orphan photos', internal.storageHygiene.sweepOrphanPhotos as Tick],
    ['expire departed skaters photos', internal.storageHygiene.sweepDepartedPhotos as Tick],
  ];
  test.each(quiet)(
    '%s: a tick that found nothing reports quiet, its counts by its spec',
    async (job, fn) => {
      const t = harness();
      const out = (await t.mutation(fn, {})) as {
        cronReport: { worked: boolean; counts: Record<string, number> };
      };
      expect(out.cronReport.worked).toBe(false);
      expect(Object.keys(out.cronReport.counts).length).toBeGreaterThan(0);
      for (const key of Object.keys(out.cronReport.counts)) {
        expect(RETENTION_COUNTS[job].keys).toContain(key);
      }
    },
  );

  test('the other six: picker sessions, OAuth, bounties, access alerts, removed photos, photo files', async () => {
    const t = harness();
    const outs = {
      'prune photo picker sessions': await t.mutation(internal.googlePhotos.pruneSessions, {}),
      'prune oauth states': await t.mutation(internal.strava.pruneOAuthStates, {}),
      'expire bounties': await t.mutation(internal.bounties.expireBounties, {}),
      'expire access alerts': await t.mutation(internal.accessAlerts.expireLapsedAlerts, {}),
      'purge removed photos': await t.mutation(internal.photoPurge.purgeDuePhotos, {}),
      'sweep photo files': await t.mutation(internal.photoPurge.sweepPhotoFiles, {}),
    };
    for (const [job, out] of Object.entries(outs)) {
      const report = (out as { cronReport?: { worked: boolean; counts: Record<string, number> } })
        .cronReport;
      expect(report?.worked, job).toBe(false);
      expect(Object.keys(report?.counts ?? {}).length, job).toBeGreaterThan(0);
      for (const key of Object.keys(report?.counts ?? {})) {
        expect(RETENTION_COUNTS[job as RetentionJob].keys).toContain(key);
      }
    }
    // The fields their callers read are kept.
    expect(outs['prune oauth states']).toMatchObject({ pruned: 0 });
    expect(outs['prune photo picker sessions']).toMatchObject({ pruned: 0 });
    expect(outs['expire bounties']).toMatchObject({ expired: 0 });
    expect(outs['expire access alerts']).toMatchObject({ expired: 0, seasonExpired: 0 });
    expect(outs['purge removed photos']).toMatchObject({ examined: 0, more: false });
    expect(outs['sweep photo files']).toMatchObject({ reconciled: 0, deleted: 0, more: false });
  });

  test('a tick that changed something is a run with its counts; a bundle kept is `kept`', async () => {
    const t = harness();
    const userId = await seedUser(t, 'exporter');
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['bundle']));
      await ctx.db.insert('dataExports', {
        userId,
        status: 'ready' as const,
        storageId,
        requestedAt: T0 - 2 * DAY,
        expiresAt: T0 - HOUR,
      });
    });
    await tick(t, 'sweep expired exports');
    expect((await runsOf(t, 'sweep expired exports'))[0]).toMatchObject({
      outcome: 'ok',
      counts: { deleted: 1, kept: 0 },
    });
  });

  test('a tick whose items only failed is quiet: no run (its failures are its failing work)', async () => {
    const t = harness();
    const uploader = await seedUser(t, 'uploader');
    await seedPhoto(t, uploader, T0 - 60 * DAY, {
      moderationStatus: 'removed',
      moderatedAt: T0 - 31 * DAY,
      purgeAt: T0 - 1,
    });
    vi.spyOn(recurringWork, 'runIsolated').mockResolvedValue({ ok: false, errorClass: 'Error' });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await tick(t, 'purge removed photos');
    expect(await runsOf(t, 'purge removed photos')).toHaveLength(0);
    const failures = await t.run((ctx) => ctx.db.query('jobFailures').collect());
    expect(failures.map((f) => f.job)).toEqual(['photoPurge']);
  });
});

// ── Continuations ───────────────────────────────────────────────────────────────────────────────

describe('a tick and its continuations are one run', () => {
  test('the notifications purge: a tick and three continuations leave one run, the counts summed and passes 3', async () => {
    const t = harness();
    const userId = await seedUser(t, 'u');
    const seasonStart = seasonStartMs(seasonOf(T0));
    await t.run(async (ctx) => {
      for (let i = 0; i < 1_600; i++) {
        await ctx.db.insert('notifications', {
          userId,
          type: 'report_rated',
          payload: {},
          createdAt: seasonStart - 1 - i,
        });
      }
    });
    await tick(t, 'purge last season notifications');
    await drain(t);
    expect(await t.run(async (ctx) => (await ctx.db.query('notifications').collect()).length)).toBe(
      0,
    );
    const runs = await runsOf(t, 'purge last season notifications');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ outcome: 'ok', counts: { deleted: 1_600, passes: 3 } });
  });

  test('a continuation whose tick wrote no run writes nothing and reports nothing', async () => {
    const t = harness();
    const out = await t.mutation(internal.storageHygiene.purgeLastSeasonNotifications, {
      tickAt: T0,
    });
    expect(out).not.toHaveProperty('cronReport');
    expect(await t.run((ctx) => ctx.db.query('cronRuns').collect())).toHaveLength(0);
  });

  test('the departed fan-out: every account’s pages add to the tick’s run, across two sweep pages', async () => {
    const t = harness();
    const lastSeason = seasonStartMs(seasonOf(T0)) - HOUR;
    // 26 tombstones: a full sweep page (25) and one more, so the sweep continues once.
    const departed: Id<'profiles'>[] = [];
    for (let i = 0; i < 26; i++) departed.push(await seedUser(t, `gone${i}`, 'deleted'));
    for (const [i, userId] of departed.entries()) {
      await seedPhoto(t, userId, lastSeason);
      // Every fourth account also has a photo from this season, kept.
      if (i % 4 === 0) await seedPhoto(t, userId, T0 - DAY);
    }
    await tick(t, 'expire departed skaters photos');
    await drain(t);
    const runs = await runsOf(t, 'expire departed skaters photos');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      outcome: 'ok',
      counts: { accounts: 26, deleted: 26, kept: 7, escalated: 0, passes: 1 },
    });
  });

  test('the orphan lap: each pass adds what it examined and owed', async () => {
    const t = harness();
    const userId = await seedUser(t, 'uploader');
    for (let i = 0; i < 3; i++) {
      await seedPhoto(t, userId, T0 - PHOTO_ORPHAN_GRACE_MS - (i + 1) * HOUR);
    }
    // The tick's run, as the dispatcher would have written it for the tick's own changes.
    const run = await seedRun(t, 'sweep orphan photos', T0, { examined: 1, owed: 1 });
    const out = await t.mutation(internal.storageHygiene.sweepOrphanPhotos, { limit: 1 });
    expect(out).toMatchObject({ examined: 1, owed: 1, cronReport: { worked: true } });
    await drain(t);
    // Two passes examined one each; a third found the lap done.
    expect((await t.run((ctx) => ctx.db.get(run)))?.counts).toMatchObject({
      examined: 3,
      owed: 3,
      passes: 3,
    });
    expect(await t.run((ctx) => ctx.db.query('photos').collect())).toHaveLength(0);
  });

  test('the removed photos purge: each continuation adds its purges', async () => {
    const t = harness();
    const uploader = await seedUser(t, 'uploader');
    for (let i = 0; i < 3; i++) {
      await seedPhoto(t, uploader, T0 - 60 * DAY, {
        moderationStatus: 'removed',
        moderatedAt: T0 - 31 * DAY,
        purgeAt: T0 - 1 - i,
      });
    }
    const run = await seedRun(t, 'purge removed photos', T0, { examined: 1, purged: 1 });
    const out = await t.mutation(internal.photoPurge.purgeDuePhotos, { limit: 1 });
    expect(out).toMatchObject({ purged: 1, more: true, cronReport: { worked: true } });
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    // The tick's clock rides the continuation (the job's own, a moment after its run's start).
    const carried = scheduled.map((s) => s.args[0] as { limit?: number; tickAt?: number });
    expect(carried).toHaveLength(1);
    expect(carried[0]?.limit).toBe(1);
    expect(carried[0]?.tickAt).toBeGreaterThanOrEqual(T0);
    expect(carried[0]?.tickAt).toBeLessThan(T0 + TICK_RUN_WINDOW_MS);
    await drain(t);
    expect((await t.run((ctx) => ctx.db.get(run)))?.counts).toMatchObject({
      examined: 3,
      purged: 3,
      passes: 2,
    });
  });

  test('the photo files sweep: a continuation adds to its tick’s run', async () => {
    const t = harness();
    const run = await seedRun(t, 'sweep photo files', T0, { reconciled: 20 });
    const out = await t.mutation(internal.photoPurge.sweepPhotoFiles, { tickAt: T0 });
    expect(out).not.toHaveProperty('cronReport');
    expect((await t.run((ctx) => ctx.db.get(run)))?.counts).toEqual({
      reconciled: 20,
      deleted: 0,
      passes: 1,
    });
  });
});
