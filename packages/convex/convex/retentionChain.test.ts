/**
 * **The six continuing prunes** (B01-8g-1, D380; the founder's ruling R5): each cron's tick runs one
 * page and, while a page comes back full, `retentionChain.pass` runs the next as its own nested
 * transaction, adding to the tick's run — at most {@link CHAIN_PASSES_MAX} passes a tick, given up on
 * a page that moves nothing or throws. Driven through the real dispatcher (`cronRuns.tickMutation`)
 * and the real registry, under the harness's limits.
 */

import { currentSeason, RETENTION_CHAINED, RETENTION_COUNTS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import * as accessAlerts from './accessAlerts';
import * as bounties from './bounties';
import * as googlePhotos from './googlePhotos';
import {
  CAPPED_DETAIL,
  CHAIN_PAGE_FNS,
  CHAIN_PASSES_MAX,
  cutOffReason,
  settleCutOffPass,
  stuckPage,
  stuckReason,
  threwReason,
} from './retentionChain';
import schema from './schema';
import * as storageHygiene from './storageHygiene';
import * as strava from './strava';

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
  supportEmailReceived: false,
};

async function seedUser(t: T, subject = 'u'): Promise<Id<'profiles'>> {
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
      status: 'active' as const,
      createdAt: T0,
    }),
  );
}

async function seedBody(t: T): Promise<Id<'waterBodies'>> {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId: 'osm/chain-1',
        osmId: 'osm/chain-1',
        name: 'Shelburne Pond',
        type: 'lakePond' as const,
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
      },
    ],
  });
  const body = await t.run((ctx) => ctx.db.query('waterBodies').first());
  if (body === null) throw new Error('no body');
  return body._id;
}

/** `n` expired OAuth nonces (the 200-row chain), in batches inside the harness's write limits. */
async function seedOAuthStates(t: T, n: number, expiresAt = T0 - 1) {
  const userId = await seedUser(t, 'oauth');
  for (let from = 0; from < n; from += 4_000) {
    await t.run(async (ctx) => {
      for (let i = from; i < Math.min(n, from + 4_000); i++) {
        await ctx.db.insert('oauthStates', {
          state: `s${i}`,
          userId,
          provider: 'strava' as const,
          expiresAt: expiresAt - i,
          createdAt: expiresAt - i - 60_000,
        });
      }
    });
  }
}

const tick = (t: T, job: string) => t.mutation(internal.cronRuns.tickMutation, { job });
const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers, 200);
const runsOf = (t: T, job: string) =>
  t.run(async (ctx) => (await ctx.db.query('cronRuns').collect()).filter((r) => r.job === job));
const count = (t: T, table: 'oauthStates' | 'photoPickerSessions') =>
  t.run(async (ctx) => (await ctx.db.query(table).collect()).length);

describe('the contract', () => {
  test('every chained cron has a registered page, and the pages are the six', () => {
    expect(Object.keys(CHAIN_PAGE_FNS).sort()).toEqual([...RETENTION_CHAINED].sort());
    for (const job of RETENTION_CHAINED) {
      expect(RETENTION_COUNTS[job].keys).toContain('passes');
    }
  });

  test('a thrown page’s reason is its first line, never a stack or a file path', () => {
    const err = new Error(
      'Uncaught Error: the page broke\n    at prune oauth states (../../convex/strava.ts:626:11)',
    );
    expect(threwReason(3, err)).toBe(
      'Page 4 failed and was rolled back, so the chain stopped: the page broke',
    );
  });

  test('a cut-off or capped run says so in plain words (a dead weather chain’s), never *tick*', () => {
    expect(cutOffReason(3)).toBe('No word after page 3; closed when the next run began');
    expect(CAPPED_DETAIL).toBe('Capped at 41 pages; the rest wait for the next run');
  });
  test('a stuck page is a full one that moved nothing', () => {
    expect(stuckPage({ full: true, changed: 0 })).toBe(true);
    expect(stuckPage({ full: true, changed: 1 })).toBe(false);
    expect(stuckPage({ full: false, changed: 0 })).toBe(false);
  });
});

describe('a backlog drains in one tick', () => {
  test('three full pages and a short one: one run, every row gone, the counts summed', async () => {
    const t = harness();
    await seedOAuthStates(t, 3 * 200 + 50);
    await tick(t, 'prune oauth states');
    await drain(t);
    expect(await count(t, 'oauthStates')).toBe(0);
    const runs = await runsOf(t, 'prune oauth states');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      outcome: 'ok',
      counts: { deleted: 650, passes: 3 },
    });
  });

  test('a page that came back exactly full continues once more and finds nothing', async () => {
    const t = harness();
    await seedOAuthStates(t, 200);
    await tick(t, 'prune oauth states');
    await drain(t);
    const runs = await runsOf(t, 'prune oauth states');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ outcome: 'ok', counts: { deleted: 200, passes: 1 } });
  });

  test('a live nonce is never reached, however long the chain', async () => {
    const t = harness();
    await seedOAuthStates(t, 450);
    const userId = await seedUser(t, 'live');
    await t.run((ctx) =>
      ctx.db.insert('oauthStates', {
        state: 'live',
        userId,
        provider: 'strava' as const,
        expiresAt: T0 + HOUR,
        createdAt: T0,
      }),
    );
    await tick(t, 'prune oauth states');
    await drain(t);
    const left = await t.run((ctx) => ctx.db.query('oauthStates').collect());
    expect(left.map((r) => r.state)).toEqual(['live']);
  });

  test('a tick that found nothing is quiet: no run, no pass', async () => {
    const t = harness();
    await tick(t, 'prune oauth states');
    await drain(t);
    expect(await runsOf(t, 'prune oauth states')).toHaveLength(0);
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled.filter((s) => s.name.includes('retentionChain'))).toHaveLength(0);
  });
});

describe('the pass cap', () => {
  test(`past ${CHAIN_PASSES_MAX} passes the chain stops, the run says the rest wait, and the next tick goes on`, async () => {
    const t = harness();
    const pages = CHAIN_PASSES_MAX + 2;
    await seedOAuthStates(t, pages * 200 + 100);
    await tick(t, 'prune oauth states');
    await drain(t);
    // The tick's page and 40 passes.
    expect(await count(t, 'oauthStates')).toBe(pages * 200 + 100 - (CHAIN_PASSES_MAX + 1) * 200);
    const [first] = await runsOf(t, 'prune oauth states');
    expect(first).toMatchObject({
      outcome: 'ok',
      detail: CAPPED_DETAIL,
      counts: { deleted: (CHAIN_PASSES_MAX + 1) * 200, passes: CHAIN_PASSES_MAX },
    });

    vi.setSystemTime(T0 + 6 * HOUR);
    await tick(t, 'prune oauth states');
    await drain(t);
    expect(await count(t, 'oauthStates')).toBe(0);
    const runs = await runsOf(t, 'prune oauth states');
    expect(runs).toHaveLength(2);
    const second = runs.find((r) => r._id !== first?._id);
    expect(second).toMatchObject({ outcome: 'ok', counts: { deleted: 300, passes: 1 } });
    expect(second?.detail).toBeUndefined();
  }, 120_000);
});

describe('the give-up rule', () => {
  test('a pass that came back full and moved nothing ends the chain and fails the run with its reason', async () => {
    const t = harness();
    await seedOAuthStates(t, 5 * 200);
    const real = strava.chainPages['prune oauth states'];
    const page = vi
      .spyOn(strava.chainPages, 'prune oauth states')
      .mockImplementationOnce(real)
      .mockImplementationOnce(async () => ({ changed: 0, full: true, counts: { deleted: 0 } }))
      .mockImplementation(real);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await tick(t, 'prune oauth states');
    await drain(t);
    // The tick's page and the stuck pass; no third.
    expect(page).toHaveBeenCalledTimes(2);
    expect(await count(t, 'oauthStates')).toBe(4 * 200);
    const runs = await runsOf(t, 'prune oauth states');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      outcome: 'failed',
      error: stuckReason(1),
      counts: { deleted: 200, passes: 1 },
    });
    expect(errors).toHaveBeenCalled();
  });

  test('a pass that throws rolls back its own page alone, ends the chain and fails the run', async () => {
    const t = harness();
    await seedOAuthStates(t, 5 * 200);
    const real = strava.chainPages['prune oauth states'];
    vi.spyOn(strava.chainPages, 'prune oauth states')
      .mockImplementationOnce(real)
      .mockImplementationOnce(real)
      .mockImplementationOnce(async (ctx, now) => {
        await real(ctx, now);
        throw new Error('the page broke');
      })
      .mockImplementation(real);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await tick(t, 'prune oauth states');
    await drain(t);
    // The tick's page and pass 1 committed; pass 2's deletes rolled back.
    expect(await count(t, 'oauthStates')).toBe(3 * 200);
    const runs = await runsOf(t, 'prune oauth states');
    expect(runs).toHaveLength(1);
    expect(runs[0]?.outcome).toBe('failed');
    expect(runs[0]?.error).toMatch(/^Page 3 failed and was rolled back.*the page broke/);
    expect(runs[0]?.counts).toEqual({ deleted: 400, passes: 2 });

    // The next tick is the retry: a run of its own, clean.
    vi.setSystemTime(T0 + 6 * HOUR);
    await tick(t, 'prune oauth states');
    await drain(t);
    expect(await count(t, 'oauthStates')).toBe(0);
    const after = await runsOf(t, 'prune oauth states');
    expect(after.filter((r) => r.outcome === 'ok')).toHaveLength(1);
  });

  test('a stuck first page fails the tick itself, with its reason, and schedules nothing', async () => {
    const t = harness();
    await seedOAuthStates(t, 300);
    vi.spyOn(strava.chainPages, 'prune oauth states').mockImplementation(async () => ({
      changed: 0,
      full: true,
      counts: { deleted: 0 },
    }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await tick(t, 'prune oauth states');
    await drain(t);
    const runs = await runsOf(t, 'prune oauth states');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ outcome: 'failed', detail: stuckReason(0) });
    expect(await count(t, 'oauthStates')).toBe(300);
  });

  test('a pass whose tick wrote no run runs its pages to the end in the run it opens (B01-8g-1a)', async () => {
    const t = harness();
    await seedOAuthStates(t, 250);
    await t.mutation(internal.retentionChain.pass, {
      job: 'prune oauth states',
      tickAt: T0,
      pass: 1,
    });
    await drain(t);
    expect(await count(t, 'oauthStates')).toBe(0);
    const runs = await runsOf(t, 'prune oauth states');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      startedAt: T0,
      outcome: 'ok',
      trigger: 'cron',
      counts: { deleted: 250, passes: 2 },
    });
    expect(runs[0]?.pendingPass).toBeUndefined();
  });

  test('a pass with nothing to do after a quiet tick writes nothing', async () => {
    const t = harness();
    await t.mutation(internal.retentionChain.pass, {
      job: 'prune oauth states',
      tickAt: T0,
      pass: 1,
    });
    expect(await runsOf(t, 'prune oauth states')).toHaveLength(0);
  });
});

// ── A pass that dies outside its catch (B01-8g-1a) ──────────────────────────────────────────────

const scheduledOf = (t: T, id: Id<'_scheduled_functions'> | undefined) =>
  t.run(async (ctx) => (id === undefined ? null : await ctx.db.system.get(id)));

describe('a pass that dies before it can report', () => {
  test('the run keeps the pass it owes a report, and the chain clears it as it ends', async () => {
    const t = harness();
    await seedOAuthStates(t, 2 * 200 + 50);
    await tick(t, 'prune oauth states');
    const [owed] = await runsOf(t, 'prune oauth states');
    const first = await scheduledOf(t, owed?.pendingPass);
    expect(first).toMatchObject({ name: 'retentionChain:pass', state: { kind: 'pending' } });
    await drain(t);
    const [done] = await runsOf(t, 'prune oauth states');
    expect(done).toMatchObject({ outcome: 'ok', counts: { deleted: 450, passes: 2 } });
    expect(done?.pendingPass).toBeUndefined();
    // A tick that needs no pass owes none.
    vi.setSystemTime(T0 + 6 * HOUR);
    await seedOAuthStates(t, 3, T0 + 6 * HOUR - 1);
    await tick(t, 'prune oauth states');
    const latest = (await runsOf(t, 'prune oauth states')).at(-1);
    expect(latest).toMatchObject({ counts: { deleted: 3 } });
    expect(latest?.pendingPass).toBeUndefined();
  });

  test('a pass that throws outside its catch: the next tick closes its run cut off, then picks up the rest', async () => {
    const t = harness();
    await seedOAuthStates(t, 4 * 200);
    const real = strava.chainPages['prune oauth states'];
    vi.spyOn(strava.chainPages, 'prune oauth states')
      .mockImplementationOnce(real)
      .mockImplementationOnce(async () => ({ changed: 0, full: true, counts: { deleted: 0 } }))
      .mockImplementation(real);
    // The stuck pass's own log line is outside its catch: made to throw, it kills the pass.
    const errors = vi.spyOn(console, 'error').mockImplementationOnce(() => {
      throw new Error('killed');
    });
    await tick(t, 'prune oauth states');
    await drain(t);
    const [cut] = await runsOf(t, 'prune oauth states');
    // Cut off: the run still reads ok, owing pass 1, whose scheduled function failed.
    expect(cut).toMatchObject({ outcome: 'ok', counts: { deleted: 200 } });
    expect((await scheduledOf(t, cut?.pendingPass))?.state.kind).toBe('failed');

    errors.mockImplementation(() => {});
    vi.setSystemTime(T0 + 6 * HOUR);
    await tick(t, 'prune oauth states');
    await drain(t);
    const [marked, next] = await runsOf(t, 'prune oauth states');
    // Closed as a dead chain's run is (D373): cut off, the last page that reported named.
    expect(marked).toMatchObject({
      outcome: 'killed',
      error: cutOffReason(1),
      finishedAt: cut?.finishedAt,
    });
    expect(marked?.pendingPass).toBeUndefined();
    // 600 left: its page and two full passes, and a third that found the range empty.
    expect(next).toMatchObject({ outcome: 'ok', counts: { deleted: 600, passes: 3 } });
    expect(await count(t, 'oauthStates')).toBe(0);
    expect(errors).toHaveBeenCalled();
  });

  test('a canceled pass is cut off too; a pending one is left alone; a ran one owes nothing', async () => {
    const t = harness();
    await seedOAuthStates(t, 2 * 200);
    await tick(t, 'prune oauth states');
    const [run] = await runsOf(t, 'prune oauth states');
    const id = run?.pendingPass as Id<'_scheduled_functions'>;
    // Still pending at the next check: untouched.
    expect(await t.run((ctx) => settleCutOffPass(ctx, 'prune oauth states'))).toBe(false);
    expect((await runsOf(t, 'prune oauth states'))[0]?.pendingPass).toBe(id);
    // A mark left on a pass that ran is cleared, the run untouched.
    await drain(t);
    await t.run((ctx) => ctx.db.patch(run?._id as Id<'cronRuns'>, { pendingPass: id }));
    expect(await t.run((ctx) => settleCutOffPass(ctx, 'prune oauth states'))).toBe(false);
    const ran = (await runsOf(t, 'prune oauth states'))[0];
    expect(ran).toMatchObject({ outcome: 'ok' });
    expect(ran?.pendingPass).toBeUndefined();
    // Canceled: cut off.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const canceled = await t.run(async (ctx) => {
      const sid = await ctx.scheduler.runAfter(60_000, internal.retentionChain.pass, {
        job: 'prune oauth states',
        tickAt: T0,
        pass: 9,
      });
      await ctx.scheduler.cancel(sid);
      return sid;
    });
    await t.run((ctx) => ctx.db.patch(run?._id as Id<'cronRuns'>, { pendingPass: canceled }));
    expect(await t.run((ctx) => settleCutOffPass(ctx, 'prune oauth states'))).toBe(true);
    expect((await runsOf(t, 'prune oauth states'))[0]).toMatchObject({
      outcome: 'killed',
      error: cutOffReason(9),
    });
    // A run that owes a pass under a newer one (a tick whose page threw rolled its settle back and
    // wrote a failed run on top) is still found and closed.
    const hidden = await t.run(async (ctx) => {
      const sid = await ctx.scheduler.runAfter(60_000, internal.retentionChain.pass, {
        job: 'prune oauth states',
        tickAt: T0,
        pass: 2,
      });
      await ctx.scheduler.cancel(sid);
      await ctx.db.patch(run?._id as Id<'cronRuns'>, { outcome: 'ok', pendingPass: sid });
      await ctx.db.insert('cronRuns', {
        job: 'prune oauth states',
        startedAt: T0 + 6 * HOUR,
        finishedAt: T0 + 6 * HOUR,
        outcome: 'failed' as const,
        trigger: 'cron' as const,
        error: 'the tick’s own page threw',
        keepUntil: T0 + 30 * DAY,
      });
      return sid;
    });
    expect(hidden).toBeDefined();
    expect(await t.run((ctx) => settleCutOffPass(ctx, 'prune oauth states'))).toBe(true);
    expect(await t.run((ctx) => ctx.db.get(run?._id as Id<'cronRuns'>))).toMatchObject({
      outcome: 'killed',
      error: cutOffReason(2),
    });
    // No run at all, or newest runs that owe nothing: nothing to settle.
    expect(await t.run((ctx) => settleCutOffPass(ctx, 'expire bounties'))).toBe(false);
    expect(await t.run((ctx) => settleCutOffPass(ctx, 'prune oauth states'))).toBe(false);
  });
});

describe('each of the six continues to the end', () => {
  test('the picker sessions (200 a page)', async () => {
    const t = harness();
    const userId = await seedUser(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 450; i++) {
        await ctx.db.insert('photoPickerSessions', {
          userId,
          state: `s${i}`,
          sessionId: 'sess',
          accessToken: 'tok',
          pickerUri: 'https://photos.google.com/picker/sess',
          pollIntervalMs: 5000,
          expiresAt: T0 - 1 - i,
          createdAt: T0 - HOUR,
        });
      }
    });
    await tick(t, 'prune photo picker sessions');
    await drain(t);
    expect(await count(t, 'photoPickerSessions')).toBe(0);
    expect((await runsOf(t, 'prune photo picker sessions'))[0]).toMatchObject({
      counts: { deleted: 450, passes: 2 },
    });
  });

  test('the weather and forecast caches (500 a page), a live row of each kept', async () => {
    const t = harness();
    const summary = {
      hours: 0,
      peakTempC: null,
      minTempC: null,
      hoursNearFreezing: 0,
      hoursAboveFreezing: 0,
      nightsBelowFreezing: null,
      hoursOfSun: 0,
      totalPrecipMm: 0,
      rainMm: 0,
      snowfallCm: 0,
      maxSnowDepthM: null,
      maxWindKph: null,
      maxWindGustKph: null,
      windRunKm: 0,
      freezingDegreeHours: 0,
      thawDegreeHours: 0,
      insolationWhM2: 0,
      longestFreezeRunHours: 0,
      freezeThawCycles: 0,
    };
    await t.run(async (ctx) => {
      for (let i = 0; i < 1_100; i++) {
        const end = i === 0 ? T0 : T0 - 2 * DAY - i * 1000;
        await ctx.db.insert('weatherCache', {
          samplePointKey: `p${i}`,
          windowStartMs: end - 100 * HOUR,
          windowEndBucketMs: end,
          summary,
          fetchedAt: end,
        });
        await ctx.db.insert('weatherForecastCache', {
          samplePointKey: `p${i}`,
          forecastBucketMs: end,
          hours: [],
          fetchedAt: end,
        });
      }
    });
    await tick(t, 'prune weather cache');
    await tick(t, 'prune forecast cache');
    await drain(t);
    const left = await t.run(async (ctx) => ({
      weather: await ctx.db.query('weatherCache').collect(),
      forecast: await ctx.db.query('weatherForecastCache').collect(),
    }));
    expect(left.weather.map((r) => r.samplePointKey)).toEqual(['p0']);
    expect(left.forecast.map((r) => r.samplePointKey)).toEqual(['p0']);
    expect((await runsOf(t, 'prune weather cache'))[0]).toMatchObject({
      counts: { deleted: 1_099, passes: 2 },
    });
    expect((await runsOf(t, 'prune forecast cache'))[0]).toMatchObject({
      counts: { deleted: 1_099, passes: 2 },
    });
  });

  test('bounties (500 a page): every open bounty past due expires; one not yet due, and closed ones, are never reached', async () => {
    const t = harness();
    const requesterId = await seedUser(t);
    const waterBodyId = await seedBody(t);
    const base = {
      requesterId,
      waterBodyId,
      windowHours: 24,
      rewardPoints: 5,
      fulfillingReportIds: [],
      createdAt: T0 - 40 * DAY,
    };
    const { notDue, fulfilled } = await t.run(async (ctx) => {
      for (let i = 0; i < 1_050; i++) {
        await ctx.db.insert('bounties', { ...base, status: 'open', expiresAt: T0 - 1 - i });
      }
      return {
        notDue: await ctx.db.insert('bounties', { ...base, status: 'open', expiresAt: T0 + DAY }),
        fulfilled: await ctx.db.insert('bounties', {
          ...base,
          status: 'fulfilled',
          expiresAt: T0 - DAY,
        }),
      };
    });
    await tick(t, 'expire bounties');
    await drain(t);
    const rows = await t.run((ctx) => ctx.db.query('bounties').collect());
    expect(rows.filter((b) => b.status === 'expired')).toHaveLength(1_050);
    expect(rows.find((b) => b._id === notDue)?.status).toBe('open');
    expect(rows.find((b) => b._id === fulfilled)?.status).toBe('fulfilled');
    expect((await runsOf(t, 'expire bounties'))[0]).toMatchObject({
      outcome: 'ok',
      counts: { expired: 1_050, passes: 2 },
    });
  });

  test('access alerts (200 a page): every lapsed alert expires, counted by season; an official pin, even with no expiry, is never reached', async () => {
    const t = harness();
    const userId = await seedUser(t);
    const waterBodyId = await seedBody(t);
    const base = {
      targetType: 'put_in' as const,
      waterBodyId,
      reason: 'road_closed' as const,
      kind: 'blocker' as const,
      createdByUserId: userId,
      createdAt: T0 - DAY,
      confirmCount: 0,
      denyCount: 0,
    };
    const season = currentSeason(T0);
    const { pins, live } = await t.run(async (ctx) => {
      for (let i = 0; i < 430; i++) {
        await ctx.db.insert('accessAlerts', {
          ...base,
          season: i < 30 ? season - 1 : season,
          status: 'active',
          expiresAt: T0 - 1 - i,
        });
      }
      return {
        pins: [
          await ctx.db.insert('accessAlerts', { ...base, season, status: 'official' }),
          await ctx.db.insert('accessAlerts', {
            ...base,
            season: season - 1,
            status: 'official',
            expiresAt: T0 - DAY,
          }),
        ],
        live: await ctx.db.insert('accessAlerts', {
          ...base,
          season,
          status: 'active',
          expiresAt: T0 + DAY,
        }),
      };
    });
    await tick(t, 'expire access alerts');
    await drain(t);
    const rows = await t.run((ctx) => ctx.db.query('accessAlerts').collect());
    expect(rows.filter((a) => a.status === 'expired')).toHaveLength(430);
    for (const pin of pins) expect(rows.find((a) => a._id === pin)?.status).toBe('official');
    expect(rows.find((a) => a._id === live)?.status).toBe('active');
    expect((await runsOf(t, 'expire access alerts'))[0]).toMatchObject({
      outcome: 'ok',
      counts: { expired: 430, seasonExpired: 30, passes: 2 },
    });
  });
});

describe('the pages a test can reach', () => {
  test('each module keeps its page behind one object, so a page can be made to stick or throw', () => {
    expect(Object.keys(storageHygiene.chainPages).sort()).toEqual([
      'prune forecast cache',
      'prune weather cache',
    ]);
    expect(Object.keys(strava.chainPages)).toEqual(['prune oauth states']);
    expect(Object.keys(googlePhotos.chainPages)).toEqual(['prune photo picker sessions']);
    expect(Object.keys(bounties.chainPages)).toEqual(['expire bounties']);
    expect(Object.keys(accessAlerts.chainPages)).toEqual(['expire access alerts']);
  });
});
