/**
 * **What the five Privacy crons report** (B01-8i, board 6.11): each tick's counts under core's
 * `PRIVACY_COUNTS`, written as a run by the dispatcher when it changed something; each continuation's
 * counts added to its tick's run (`passes` + 1); and a start that follows another job's run (the
 * erasure's end starting the settlement, the daily retry starting both walks) recorded as a run of its
 * own at its clock — never a run for a pass that changed nothing.
 */

import { PRIVACY_COUNTS, PRIVACY_JOBS, type PrivacyJob } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { CONSENT_SWEEP_PAGE, PURGE_STOPPED, READING_TTL_MS } from './consent';
import { CRON_JOBS } from './cronJobs';
import { ERASED_KEY, ERASED_KINDS, eraseCountsOf, passPlaceOf } from './erasure';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest({ schema, modules, transactionLimits: true });
type T = ReturnType<typeof harness>;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Midday UTC, off every cron's minute. */
const T0 = Date.UTC(2027, 0, 14, 12, 7);

const ERASE: PrivacyJob = 'erase withdrawn content';
const SETTLE: PrivacyJob = 'settle photos erasure let go of';
const RETRY: PrivacyJob = 'retry parked erasure work';
const READINGS: PrivacyJob = 'prune terms readings';
const PURGE: PrivacyJob = 'purge due consent records';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function seedProfile(t: T, subject: string): Promise<Id<'profiles'>> {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: T0 - 400 * DAY,
    }),
  );
}

async function seedBody(t: T): Promise<Id<'waterBodies'>> {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Lake Morey',
      searchText: 'Lake Morey',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [1, 0],
            [0, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean' as const,
      createdAt: T0 - 400 * DAY,
    }),
  );
}

/** `n` flags their filer took back, each on the erasure's clock at `eraseAt`. */
async function seedWithdrawnFlags(
  t: T,
  n: number,
  eraseAt: number,
  extra: Partial<Doc<'contentFlags'>> = {},
): Promise<Id<'contentFlags'>[]> {
  const filer = await seedProfile(t, `filer-${eraseAt}-${n}-${Math.random()}`);
  const body = await seedBody(t);
  return t.run(async (ctx) => {
    const ids: Id<'contentFlags'>[] = [];
    for (let i = 0; i < n; i++) {
      ids.push(
        await ctx.db.insert('contentFlags', {
          flaggerId: filer,
          targetType: 'waterbody',
          targetId: body,
          reason: 'no_public_access',
          status: 'retracted',
          origin: 'user',
          retractedAt: eraseAt - 30 * DAY,
          eraseAt,
          createdAt: eraseAt - 31 * DAY,
          ...extra,
        }),
      );
    }
    return ids;
  });
}

const runsOf = (t: T, job: string) =>
  t.run((ctx) =>
    ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', job))
      .collect(),
  );

/** At the test's clock (the harness moves it a millisecond a call). */
const near = (at: number | undefined) => at !== undefined && at >= T0 && at < T0 + 1_000;

const tick = (t: T, job: PrivacyJob) => t.mutation(internal.cronRuns.tickMutation, { job });

/** Every scheduled pass run to its end (the erasure's end starts the settlement). */
const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe('the specs', () => {
  test('every Privacy job is a registered mutation cron that records every tick', () => {
    for (const job of PRIVACY_JOBS) {
      const entry = CRON_JOBS.find((e) => e.name === job);
      expect(entry?.kind).toBe('mutation');
      expect(entry?.record).toBe('every');
    }
  });

  test('each kind has its own count, every one in the spec; the total is their sum', () => {
    const keys = PRIVACY_COUNTS[ERASE].keys as readonly string[];
    for (const kind of ERASED_KINDS) expect(keys).toContain(ERASED_KEY[kind]);
    expect(eraseCountsOf({ comment: 2, report: 1, contentFlag: 4 }, 1, 2, 1)).toEqual({
      erased: 7,
      erasedComment: 2,
      erasedReport: 1,
      erasedFlag: 4,
      held: 1,
      failed: 2,
      parked: 1,
    });
    expect(eraseCountsOf({}, 0, 0, 0)).toEqual({ erased: 0, held: 0, failed: 0, parked: 0 });
  });

  test('a pass’s place: the tick reports, a continuation adds, a follower records itself', () => {
    expect(passPlaceOf({}, 5)).toEqual({
      tickAt: 5,
      dispatched: true,
      continues: false,
      exact: false,
    });
    expect(passPlaceOf({ tickAt: 3 }, 5)).toEqual({
      tickAt: 3,
      dispatched: false,
      continues: true,
      exact: false,
    });
    expect(passPlaceOf({ follows: true }, 5)).toEqual({
      tickAt: 5,
      dispatched: false,
      continues: false,
      exact: true,
    });
    // A follower's continuation: its own run's clock, exactly.
    expect(passPlaceOf({ tickAt: 3, follows: true }, 5)).toEqual({
      tickAt: 3,
      dispatched: false,
      continues: true,
      exact: true,
    });
  });
});

describe('erase withdrawn content', () => {
  test('a tick that erased writes a run with the total and each kind; a quiet one writes none', async () => {
    const t = harness();
    await tick(t, ERASE);
    expect(await runsOf(t, ERASE)).toHaveLength(0);
    await seedWithdrawnFlags(t, 3, T0 - HOUR);
    await tick(t, ERASE);
    const [run] = await runsOf(t, ERASE);
    expect(run?.counts).toMatchObject({ erased: 3, erasedFlag: 3, held: 0, failed: 0, parked: 0 });
    expect(run?.counts?.passes).toBeUndefined();
    expect(run?.trigger).toBe('cron');
    // Its end started the settlement as a follower: owed nothing, so no settlement run.
    await drain(t);
    expect(await runsOf(t, SETTLE)).toHaveLength(0);
  });

  test('a continuation adds its counts to its tick’s run, one pass each', async () => {
    const t = harness();
    await seedWithdrawnFlags(t, 1, T0 - HOUR);
    await tick(t, ERASE);
    const [first] = await runsOf(t, ERASE);
    await seedWithdrawnFlags(t, 2, T0 - HOUR);
    // As the tick's own continuation would be scheduled: its clock, its cutoff; one a pass.
    await t.mutation(internal.erasure.eraseDue, {
      tickAt: first?.startedAt as number,
      cutoff: T0,
      pageSize: 1,
    });
    await drain(t);
    const runs = await runsOf(t, ERASE);
    expect(runs).toHaveLength(1);
    // Two continuations erased one each; a third found the range empty and ended the run.
    expect(runs[0]?.counts).toMatchObject({ erased: 3, erasedFlag: 3, passes: 3 });
  });

  test('a start that follows another job records a run of its own, only when it changed something', async () => {
    const t = harness();
    await t.mutation(internal.erasure.eraseDue, { follows: true });
    expect(await runsOf(t, ERASE)).toHaveLength(0);
    await seedWithdrawnFlags(t, 2, T0 - HOUR);
    await t.mutation(internal.erasure.eraseDue, { follows: true });
    const [run] = await runsOf(t, ERASE);
    expect(near(run?.startedAt)).toBe(true);
    expect(run?.counts).toMatchObject({ erased: 2, erasedFlag: 2 });
    expect(run?.counts?.passes).toBeUndefined();
  });

  test('a failure is counted; the third in a row parks the item and says so', async () => {
    const t = harness();
    const [flag] = await seedWithdrawnFlags(t, 1, T0 - HOUR, {
      eraseAttempts: 2,
      eraseErrorClass: 'Error',
    });
    const erasure = await import('./lib/eraseClock');
    // The item's own transaction throws: its hold re-read fails.
    vi.spyOn(erasure, 'refreshClockOf').mockRejectedValue(new Error('boom'));
    await tick(t, ERASE);
    const [run] = await runsOf(t, ERASE);
    expect(run?.counts).toMatchObject({ erased: 0, failed: 1, parked: 1 });
    const row = await t.run((ctx) => ctx.db.get(flag as Id<'contentFlags'>));
    expect(near(row?.eraseParkedAt)).toBe(true);
  });
});

/** An uploader owed a settlement of `photos` photos (`held` of them taken down by a decision). */
async function seedOwed(t: T, photos: number, held = 0) {
  const uploaderId = await seedProfile(t, `uploader-${photos}-${held}`);
  await t.run(async (ctx) => {
    const ids: Id<'photos'>[] = [];
    for (let i = 0; i < photos; i++) {
      ids.push(
        await ctx.db.insert('photos', {
          moderationStatus: i < held ? ('removed' as const) : ('visible' as const),
          storageId: await ctx.storage.store(new Blob([`full ${i}`])),
          thumbStorageId: await ctx.storage.store(new Blob([`thumb ${i}`])),
          uploaderId,
          placeOnMap: false,
          createdAt: T0 - 40 * DAY,
        }),
      );
    }
    await ctx.db.insert('photoSettlements', { uploaderId, photoIds: ids, owedAt: T0 - HOUR });
    await ctx.db.insert('photoSettlementQueue', {
      uploaderId,
      queuedAt: T0 - HOUR,
      phase: 'take',
    });
  });
  return uploaderId;
}

describe('settle photos erasure let go of', () => {
  test('a settlement’s steps, its deleted photos and the ones a decision keeps', async () => {
    const t = harness();
    await seedOwed(t, 3, 1);
    await tick(t, SETTLE);
    await drain(t);
    const [run] = await runsOf(t, SETTLE);
    // take → reports → hazards (the deletes) → clear → take (owed nothing: the place goes).
    expect(run?.counts).toMatchObject({ steps: 5, deleted: 2, kept: 1, failed: 0, parked: 0 });
    expect(await t.run((ctx) => ctx.db.query('photoSettlementQueue').collect())).toEqual([]);
  });

  test('the erasure’s end starts it as a follower, recorded as its own run', async () => {
    const t = harness();
    await seedOwed(t, 1);
    await t.mutation(internal.erasure.settleOwed, { follows: true });
    const [run] = await runsOf(t, SETTLE);
    expect(near(run?.startedAt)).toBe(true);
    expect(run?.counts).toMatchObject({ steps: 5, deleted: 1 });
  });

  test('a follower seconds after the cron’s own tick is its own run, never folded into the tick’s', async () => {
    const t = harness();
    await seedOwed(t, 1);
    await tick(t, SETTLE);
    await drain(t);
    const [own] = await runsOf(t, SETTLE);
    expect(own).toBeDefined();
    // The erasure's end, five seconds on, starts the settlement as a follower with more owed.
    vi.setSystemTime(T0 + 5_000);
    await seedOwed(t, 2);
    await t.mutation(internal.erasure.settleOwed, { follows: true, pageSize: 1 });
    await drain(t);
    const runs = await runsOf(t, SETTLE);
    expect(runs).toHaveLength(2);
    const follower = runs.find((r) => r._id !== own?._id);
    expect(follower?.startedAt).toBeGreaterThanOrEqual(T0 + 5_000);
    expect(follower?.startedAt).toBeLessThan(T0 + 6_000);
    expect(follower?.counts?.deleted).toBeGreaterThan(0);
    // The tick's own run kept only what the tick did.
    const ownAfter = runs.find((r) => r._id === own?._id);
    expect(ownAfter?.counts).toEqual(own?.counts);
  });

  test('owed nothing: no run', async () => {
    const t = harness();
    await tick(t, SETTLE);
    expect(await runsOf(t, SETTLE)).toHaveLength(0);
  });
});

describe('retry parked erasure work', () => {
  test('a parked item tried and freed; the walks it sets going are followers', async () => {
    const t = harness();
    await seedWithdrawnFlags(t, 1, T0 - 2 * DAY, {
      eraseAt: undefined,
      eraseAttempts: 3,
      eraseErrorClass: 'OverBudget',
      eraseParkedAt: T0 - DAY,
    });
    await tick(t, RETRY);
    const [run] = await runsOf(t, RETRY);
    expect(run?.counts).toEqual({ tried: 1, freed: 1 });
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const followers = scheduled.filter((s) => s.name.startsWith('erasure:'));
    expect(followers.map((s) => [s.name, s.args[0]]).sort()).toEqual([
      ['erasure:eraseDue', { follows: true }],
      ['erasure:settleOwed', { follows: true }],
    ]);
  });

  test('nothing parked: no run', async () => {
    const t = harness();
    await tick(t, RETRY);
    expect(await runsOf(t, RETRY)).toHaveLength(0);
  });
});

describe('the consent record', () => {
  const reading = (openedAt: number) => ({
    clerkUserId: `user_${openedAt}_${Math.random()}`,
    termsVersion: 'v1',
    openedAt,
    surface: 'web' as const,
  });

  test('the readings prune: a run of what it deleted, its continuations added as passes', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      for (let i = 0; i < CONSENT_SWEEP_PAGE + 3; i++) {
        await ctx.db.insert('termsReadings', reading(T0 - READING_TTL_MS - DAY - i));
      }
      // A reading still inside its 30 days stays.
      await ctx.db.insert('termsReadings', reading(T0 - DAY));
    });
    await tick(t, READINGS);
    await drain(t);
    const [run] = await runsOf(t, READINGS);
    expect(run?.counts).toEqual({ deleted: CONSENT_SWEEP_PAGE + 3, passes: 1 });
    expect(await t.run((ctx) => ctx.db.query('termsReadings').collect())).toHaveLength(1);
  });

  function record(purgeAt: number, severed = true) {
    return {
      kind: 'terms' as const,
      identity: { fullName: 'X', dateOfBirth: Date.UTC(1990, 0, 1) },
      version: 'v1',
      contentHash: 'h',
      context: 'first_run' as const,
      recordedAt: purgeAt - 2200 * DAY,
      surface: { value: 'web' as const, source: 'client_reported' as const },
      ipStatus: 'unavailable' as const,
      purgeAt,
      ...(severed ? { severedAt: purgeAt - 2191 * DAY } : {}),
    };
  }

  test('the purge: what it deleted and skipped', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      await ctx.db.insert('consentRecords', record(T0 - DAY));
      await ctx.db.insert('consentRecords', record(T0 - DAY, false));
    });
    await tick(t, PURGE);
    const [run] = await runsOf(t, PURGE);
    expect(run?.counts).toEqual({ deleted: 1, skipped: 1 });
    expect(run?.outcome).toBe('ok');
  });

  test('a whole page that doesn’t check out stops it for a person: a failed run that says so', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      for (let i = 0; i < CONSENT_SWEEP_PAGE; i++) {
        await ctx.db.insert('consentRecords', record(T0 - DAY - i, false));
      }
    });
    await tick(t, PURGE);
    const [run] = await runsOf(t, PURGE);
    expect(run?.outcome).toBe('failed');
    expect(run?.counts).toEqual({ deleted: 0, skipped: CONSENT_SWEEP_PAGE });
    expect(run?.detail ?? run?.error ?? '').toContain(PURGE_STOPPED);
  });

  test('nothing due: no run', async () => {
    const t = harness();
    await tick(t, PURGE);
    await tick(t, READINGS);
    expect(await runsOf(t, PURGE)).toHaveLength(0);
    expect(await runsOf(t, READINGS)).toHaveLength(0);
  });
});
