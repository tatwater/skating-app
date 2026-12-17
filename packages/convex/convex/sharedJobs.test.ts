/**
 * **The production-only crons** (B07 §2.3, D465). Every registry entry carries `runsOn`; a
 * `production` job runs only where the deployment writes shared data — production, or dev while
 * `DEV_WRITES_SHARED_DATA` is `until-cutover` on dev's own host. Pinned here: the split job by job,
 * the continuation list held equal to the registry, the dispatcher on each kind of deployment, the
 * presses' refusals, the continuations' stops, and Machinery's reading of a skipped job.
 *
 * The suite's harness states `DEPLOYMENT_TIER=production` (`test.setup.ts`); each case here stubs
 * the deployment it means and `afterEach` puts it back.
 */

import { cronLiveness } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { CRON_JOBS, CRON_RUNS_ON, cronJob, cronJobRunsHere, cronRunsHere } from './cronJobs';
import { IMAGERY_CRON_JOBS, retryFailedImpl, tryAgainNowImpl } from './imageryLive';
import { DEV_HOST, PROD_HOST, resetTierLog } from './lib/deployment';
import {
  chainStopsHere,
  continuesHere,
  NOT_RUN_HERE,
  PRODUCTION_ONLY_JOBS,
  refuseUnlessHere,
  STOPPED_HERE_LINE,
} from './lib/sharedJobs';
import { cronLivenessInputOf } from './machineryCrons';
import { runNowImpl as healthRunNow, NOTHING_PARKED } from './machineryHealth';
import { pollNowImpl, startImageryImpl } from './machineryImagery';
import { runNowImpl as weatherRunNow } from './machineryWeather';
import schema from './schema';
import { rolloverStartArgs } from './standing';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const T0 = Date.UTC(2026, 11, 17, 15, 0);
const DAY = 86_400_000;

/** The 16 the registry marks `production`, in registry order. */
const PRODUCTION = [
  'sweep water-body coverage',
  'reconcile weather cell registry',
  'append daily weather archive',
  'append daily bay weather archive',
  'repair weather archive gaps',
  'demote inactive bodies at the rollover',
  'watch for the imagery season to open',
  'poll for new satellite imagery',
  'pump live satellite imagery',
  'rebuild the live imagery index',
  'repair bodies library drift',
  'repair corpus tasks drift',
  'compute body geometry facts',
  'retry parked body geometry',
  'repair body geometry drift',
  'find bodies missing geometry',
];

/** Each kind of deployment the rule meets, and whether it writes shared data. */
const DEPLOYMENTS: { label: string; env: Record<string, string>; writes: boolean }[] = [
  { label: 'production', env: { DEPLOYMENT_TIER: 'production' }, writes: true },
  {
    label: 'production on its own host',
    env: { DEPLOYMENT_TIER: 'production', CONVEX_CLOUD_URL: `https://${PROD_HOST}` },
    writes: true,
  },
  {
    label: 'dev until the cutover, on its own host',
    env: {
      DEPLOYMENT_TIER: 'dev',
      DEV_WRITES_SHARED_DATA: 'until-cutover',
      CONVEX_CLOUD_URL: `https://${DEV_HOST}`,
    },
    writes: true,
  },
  {
    label: 'dev after the cutover',
    env: { DEPLOYMENT_TIER: 'dev', CONVEX_CLOUD_URL: `https://${DEV_HOST}` },
    writes: false,
  },
  {
    label: 'dev with the variable mistyped',
    env: {
      DEPLOYMENT_TIER: 'dev',
      DEV_WRITES_SHARED_DATA: 'until cutover',
      CONVEX_CLOUD_URL: `https://${DEV_HOST}`,
    },
    writes: false,
  },
  {
    label: 'a rehearsal that copied dev’s variables',
    env: {
      DEPLOYMENT_TIER: 'dev',
      DEV_WRITES_SHARED_DATA: 'until-cutover',
      CONVEX_CLOUD_URL: 'https://rehearsal-otter-123.convex.cloud',
    },
    writes: false,
  },
  { label: 'no tier', env: { DEPLOYMENT_TIER: '' }, writes: false },
  { label: 'an unknown tier', env: { DEPLOYMENT_TIER: 'staging' }, writes: false },
  {
    label: 'production on dev’s host',
    env: { DEPLOYMENT_TIER: 'production', CONVEX_CLOUD_URL: `https://${DEV_HOST}` },
    writes: false,
  },
];

/** Dev after the cutover: the deployment every refusal and stop below is read on. */
const NOT_WRITING = { DEPLOYMENT_TIER: 'dev', CONVEX_CLOUD_URL: `https://${DEV_HOST}` };

function stub(env: Record<string, string>) {
  vi.stubEnv('DEV_WRITES_SHARED_DATA', '');
  vi.stubEnv('CONVEX_CLOUD_URL', '');
  for (const [k, value] of Object.entries(env)) vi.stubEnv(k, value);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  resetTierLog();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the marks', () => {
  test('every entry carries one, from the list', () => {
    for (const entry of CRON_JOBS) expect(CRON_RUNS_ON, entry.name).toContain(entry.runsOn);
  });

  test('16 production-only, 41 on both, job by job', () => {
    const production = CRON_JOBS.filter((j) => j.runsOn === 'production').map((j) => j.name);
    expect(production).toEqual(PRODUCTION);
    expect(CRON_JOBS.filter((j) => j.runsOn === 'both')).toHaveLength(41);
  });

  test('the continuations’ list is the registry’s production marks', () => {
    expect([...PRODUCTION_ONLY_JOBS].sort()).toEqual([...PRODUCTION].sort());
  });
});

describe.each(DEPLOYMENTS)('on $label', ({ env, writes }) => {
  test('a production job runs only where the deployment writes shared data; both always', () => {
    stub(env);
    for (const entry of CRON_JOBS) {
      const want = entry.runsOn === 'both' || writes;
      expect(cronRunsHere(entry), entry.name).toBe(want);
      expect(cronJobRunsHere(entry.name), entry.name).toBe(want);
    }
  });

  test('the dispatcher: a skipped tick records nothing; a job that runs here records', async () => {
    stub(env);
    const t = harness();
    await t.action(internal.cronRuns.tickAction, { job: IMAGERY_CRON_JOBS.pump });
    await t.mutation(internal.cronRuns.tickMutation, { job: 'repair bodies library drift' });
    await t.mutation(internal.cronRuns.tickMutation, { job: 'expire bounties' });
    const beats = await t.run((ctx) => ctx.db.query('cronHeartbeats').collect());
    const ticked = beats.filter((b) => b.lastTickAt !== undefined).map((b) => b.job);
    expect(ticked.sort()).toEqual(
      (writes
        ? ['expire bounties', IMAGERY_CRON_JOBS.pump, 'repair bodies library drift']
        : ['expire bounties']
      ).sort(),
    );
  });

  test('continuations and presses agree with the dispatcher', () => {
    stub(env);
    for (const job of PRODUCTION_ONLY_JOBS) {
      expect(continuesHere(job), job).toBe(writes);
      if (writes) expect(() => refuseUnlessHere(job)).not.toThrow();
      else expect(() => refuseUnlessHere(job)).toThrow(NOT_RUN_HERE);
    }
    // A name not on the list is never gated, whatever the deployment.
    expect(() => refuseUnlessHere('expire bounties')).not.toThrow();
  });
});

describe('the dispatcher’s log', () => {
  test('one line a job per isolate, naming the job, never a value', async () => {
    stub(NOT_WRITING);
    const log = vi.mocked(console.log);
    log.mockClear();
    const t = harness();
    for (let i = 0; i < 3; i++) {
      await t.mutation(internal.cronRuns.tickMutation, { job: 'repair corpus tasks drift' });
    }
    const lines = log.mock.calls
      .map((c) => String(c[0]))
      .filter((l) => l.includes('repair corpus tasks drift'));
    expect(lines.length).toBeLessThanOrEqual(1);
    for (const line of log.mock.calls.flat().map(String)) {
      expect(line).not.toContain(DEV_HOST);
      expect(line).not.toContain('until-cutover');
    }
  });
});

describe('Machinery reads a skipped job as not run here', () => {
  const pump = () => {
    const entry = cronJob(IMAGERY_CRON_JOBS.pump);
    if (entry === null) throw new Error('no pump');
    return entry;
  };
  /** A heartbeat days stale and failing: what would read late and failed if it were judged. */
  const staleFailed = {
    job: IMAGERY_CRON_JOBS.pump,
    lastTickAt: T0 - 5 * DAY,
    lastOutcome: 'failed',
    failStreak: 9,
  } as unknown as Doc<'cronHeartbeats'>;

  test('the liveness input is only the mark, whatever the heartbeat says', () => {
    stub(NOT_WRITING);
    expect(cronLivenessInputOf(pump(), staleFailed)).toEqual({ notRunHere: true });
  });

  test('where the deployment writes shared data, the heartbeat is read as before', () => {
    stub({ DEPLOYMENT_TIER: 'production' });
    const input = cronLivenessInputOf(pump(), staleFailed);
    expect(input.notRunHere).toBeUndefined();
    expect(input.lastTickAt).toBe(T0 - 5 * DAY);
  });

  test('a job on both is never not run here', () => {
    stub(NOT_WRITING);
    const entry = cronJob('expire bounties');
    if (entry === null) throw new Error('no entry');
    expect(cronLivenessInputOf(entry, null).notRunHere).toBeUndefined();
  });

  test('Health’s summary: the production-only rows read not run here, none late, failed or stalled', async () => {
    stub(NOT_WRITING);
    const t = harness();
    const admin = await seedAdmin(t);
    // Every production-only job last ticked long ago and failed: as dev's rows will stand.
    await t.run(async (ctx) => {
      for (const job of PRODUCTION) {
        await ctx.db.insert('cronHeartbeats', {
          job,
          watchedSince: T0 - 30 * DAY,
          lastTickAt: T0 - 20 * DAY,
          lastOutcome: 'failed',
          failStreak: 4,
          lastFailedAt: T0 - 20 * DAY,
        });
      }
    });
    const view = await admin.query(api.machineryHealth.summary, { now: T0 });
    for (const row of view.crons) {
      const production = PRODUCTION.includes(row.job);
      const state = cronLiveness(row.inputs, row.schedule, T0).state;
      if (production) {
        expect(state, row.job).toBe('notRunHere');
        expect(row.verdict.word, row.job).toBe('notRunHere');
      } else {
        expect(state, row.job).not.toBe('notRunHere');
      }
    }
  });
});

/**
 * A context whose writes are written down as they are asked for. A refusal rolls its transaction
 * back, so an empty table after one proves nothing about order; this list survives the rollback,
 * so an empty one proves the press threw before its first insert, patch, delete or schedule.
 */
function watched<C extends { db: object; scheduler: object }>(ctx: C, writes: string[]): C {
  const watch = <O extends object>(target: O, area: string, verbs: readonly string[]): O =>
    new Proxy(target, {
      get(obj, prop) {
        const value: unknown = Reflect.get(obj, prop, obj);
        if (typeof value !== 'function') return value;
        if (!verbs.includes(String(prop))) return value.bind(obj);
        return (...args: unknown[]) => {
          writes.push(`${area}.${String(prop)}`);
          return value.apply(obj, args);
        };
      },
    });
  return {
    ...ctx,
    db: watch(ctx.db, 'db', ['insert', 'patch', 'replace', 'delete']),
    scheduler: watch(ctx.scheduler, 'scheduler', ['runAfter', 'runAt', 'cancel']),
  };
}

describe('a deployment with no tier needs a hand', () => {
  test('Health’s summary counts it once, beside its crons', async () => {
    stub({ DEPLOYMENT_TIER: '' });
    const t = harness();
    const admin = await seedAdmin(t);
    const view = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(view.sharedData).toBe('noTier');
    const reds = view.crons.filter((c) => c.verdict.tone === 'red').length;
    expect(view.counts.needsHand).toBe(reds + 1);
    // Where a tier is set, nothing is added.
    stub(NOT_WRITING);
    const set = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(set.counts.needsHand).toBe(set.crons.filter((c) => c.verdict.tone === 'red').length);
  });
});

/** A body as the corpus holds one, the least it needs. */
const GONE_BODY = {
  name: 'Test Lake',
  searchText: 'Test Lake',
  type: 'lakePond' as const,
  source: 'osm' as const,
  externalId: 'way/1',
  polygon: {
    type: 'Polygon' as const,
    coordinates: [
      [
        [-72.01, 43.99],
        [-71.99, 43.99],
        [-71.99, 44.01],
        [-72.01, 44.01],
        [-72.01, 43.99],
      ],
    ],
  },
  bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
  centroid: { lat: 44, lng: -72 },
  dedupStatus: 'clean' as const,
  createdAt: T0,
};

describe('the rollover’s bodies are retried only where the rollover runs', () => {
  /** One body the July walk couldn't decide, failing — the daily retry's to try again. */
  const seedFailing = (t: T) =>
    t.run(async (ctx) => {
      // A body since removed: a retry clears its row, so a row still standing was never tried.
      const gone = await ctx.db.insert('waterBodies', GONE_BODY);
      await ctx.db.delete(gone);
      await ctx.db.insert('jobFailures', {
        job: 'standingRollover',
        key: gone,
        scope: '2027',
        attempts: 1,
        errorClass: 'Error',
        firstFailedAt: T0 - DAY,
        lastFailedAt: T0 - DAY,
      });
    });
  const failing = (t: T) =>
    t.run((ctx) =>
      ctx.db
        .query('jobFailures')
        .withIndex('by_job_key', (q) => q.eq('job', 'standingRollover'))
        .collect(),
    );

  test('the daily retry passes the lane over, its rows left as they stood', async () => {
    stub(NOT_WRITING);
    const t = harness();
    await seedFailing(t);
    expect(await t.mutation(internal.recurringJobs.retryParkedDaily, {})).toEqual({
      freed: 0,
      failed: 0,
      more: false,
    });
    expect(await failing(t)).toHaveLength(1);
  });

  test('where the deployment writes shared data, the same row is tried', async () => {
    const t = harness();
    await seedFailing(t);
    expect(await t.mutation(internal.recurringJobs.retryParkedDaily, {})).toEqual({
      freed: 1,
      failed: 0,
      more: false,
    });
    expect(await failing(t)).toEqual([]);
  });

  test('Run now on the daily retry: those rows make no press worth it, and a run passes them over', async () => {
    const actor = {} as Doc<'profiles'>;
    stub(NOT_WRITING);
    const t = harness();
    await seedFailing(t);
    await expect(
      t.run((ctx) => healthRunNow(ctx, actor, 'retry parked recurring work')),
    ).rejects.toThrow(NOTHING_PARKED);
    // The press's own run, through the dispatcher, as a manual tick: the row stands.
    await t.mutation(internal.cronRuns.tickMutation, {
      job: 'retry parked recurring work',
      trigger: 'manual',
    });
    expect(await failing(t)).toHaveLength(1);
    // Where it runs, the same row is worth a press.
    vi.unstubAllEnvs();
    stub({ DEPLOYMENT_TIER: 'production' });
    await expect(
      t.run((ctx) => healthRunNow(ctx, actor, 'retry parked recurring work')),
    ).resolves.toMatchObject({ actionId: expect.anything() });
  });
});

describe('the presses are refused before any write', () => {
  const actor = {} as Doc<'profiles'>;
  type Ctx = Parameters<Parameters<T['run']>[0]>[0];

  test.each([
    ['Health’s Run now', (ctx: Ctx) => healthRunNow(ctx, actor, 'retry parked body geometry')],
    ['Weather’s Run now', (ctx: Ctx) => weatherRunNow(ctx, actor, 'append daily weather archive')],
    ['Start imagery', (ctx: Ctx) => startImageryImpl(ctx, actor, { season: '2026' })],
    ['Poll now', (ctx: Ctx) => pollNowImpl(ctx, actor)],
    ['Retry failed', (ctx: Ctx) => retryFailedImpl(ctx, actor)],
    ['Try again now', (ctx: Ctx) => tryAgainNowImpl(ctx, actor)],
  ])('%s', async (_label, press) => {
    stub(NOT_WRITING);
    const t = harness();
    const writes: string[] = [];
    await expect(t.run((ctx) => press(watched(ctx, writes)))).rejects.toThrow(NOT_RUN_HERE);
    expect(writes).toEqual([]);
  });

  test('the watch sees a press’s writes where it is allowed (the control)', async () => {
    const t = harness();
    const writes: string[] = [];
    await t.run((ctx) => healthRunNow(watched(ctx, writes), actor, 'roll up operator metrics'));
    expect(writes).toContain('db.insert');
    expect(writes).toContain('scheduler.runAfter');
  });

  test('the standing pass’s dry run is refused, and leaves no run', async () => {
    stub(NOT_WRITING);
    const t = harness();
    const admin = await seedAdmin(t);
    await expect(admin.mutation(api.machineryRollovers.dryRunStanding, {})).rejects.toThrow(
      NOT_RUN_HERE,
    );
    expect(await t.run((ctx) => ctx.db.query('importRuns').collect())).toEqual([]);
  });

  test('Health’s tooltip says the same, before anything is read', async () => {
    stub(NOT_WRITING);
    const t = harness();
    const { runNowRefusal } = await import('./machineryHealth');
    expect(await t.run((ctx) => runNowRefusal(ctx, 'retry parked body geometry', T0))).toEqual({
      refusal: NOT_RUN_HERE,
    });
  });
});

describe('the continuations stop, doing nothing', () => {
  test('the corpus sweep’s next page', async () => {
    stub(NOT_WRITING);
    const t = harness();
    await expect(
      t.mutation(internal.analyticsRollup.sweepCorpus, { page: 3 }),
    ).resolves.toMatchObject({ done: true, page: 3, stopped: 'not run here' });
  });

  test('the missing-geometry walk’s next page', async () => {
    stub(NOT_WRITING);
    const t = harness();
    await expect(
      t.mutation(internal.bodyGeoMissing.repairMissing, { cursor: 'x' }),
    ).resolves.toEqual({ marked: 0, failed: 0, isDone: true });
  });

  test('a missing-geometry walk the switch cut mid-way is stopped: never done, never under way forever', async () => {
    const t = harness();
    await t.run((ctx) =>
      ctx.db.insert('geometryWalks', {
        kind: 'missing',
        walkStartedAt: T0,
        pages: 2,
        checked: 400,
        missing: 1,
        failed: 0,
        done: false,
        updatedAt: T0,
      }),
    );
    stub(NOT_WRITING);
    await t.mutation(internal.bodyGeoMissing.repairMissing, { cursor: 'x', tickAt: T0 });
    const walk = await t.run((ctx) => ctx.db.query('geometryWalks').first());
    // Two pages were read; the stop reads none, so two it stays.
    expect(walk).toMatchObject({ done: false, stopped: true, pages: 2, checked: 400, missing: 1 });
    // A part walk is never the last that found any.
    expect(walk?.lastFoundAt).toBeUndefined();
    // The next walk's first page, where it runs again, clears the mark.
    vi.unstubAllEnvs();
    await t.mutation(internal.bodyGeoMissing.repairMissing, {});
    const next = await t.run((ctx) => ctx.db.query('geometryWalks').first());
    expect(next?.stopped).toBeUndefined();
    expect(next?.pages).toBe(1);
  });

  test('the geometry computation and its parked retry', async () => {
    stub(NOT_WRITING);
    const t = harness();
    for (const parked of [false, true]) {
      await expect(
        t.action(internal.bodyGeo.computeDue, { parked, chain: true }),
      ).resolves.toMatchObject({ computed: 0, done: true, cronReport: { worked: false } });
    }
  });

  test('the season watch’s own retry', async () => {
    stub(NOT_WRITING);
    const t = harness();
    await expect(t.action(internal.imageryIngest.maybeCheckSeasonOpen, {})).resolves.toMatchObject({
      skipped: 'not run here',
    });
  });

  test('the registry walk a corpus load asks for', async () => {
    stub(NOT_WRITING);
    const t = harness();
    await expect(
      t.action(internal.weatherArchive.maybeSyncWeatherCells, { requestedAt: T0 }),
    ).resolves.toMatchObject({ skipped: 'not run here', tiers: [] });
    expect(await t.run((ctx) => ctx.db.query('cronRuns').collect())).toEqual([]);
  });

  test.each([
    [
      'append daily weather archive',
      (t: T, cronRun: { runId: never; step: number }) =>
        t.action(internal.weatherArchive.refreshTierDays, {
          tier: 'filter',
          afterKey: 'k',
          cronRun,
        }),
    ],
    [
      'append daily bay weather archive',
      (t: T, cronRun: { runId: never; step: number }) =>
        t.action(internal.weatherArchive.refreshBayDays, { cursor: 'c', cronRun }),
    ],
    [
      'repair weather archive gaps',
      (t: T, cronRun: { runId: never; step: number }) =>
        t.action(internal.weatherArchive.sweepWeatherDayGaps, {
          tier: 'filter',
          afterKey: 'k',
          cronRun,
        }),
    ],
    [
      // The gap repair's follow-on refetches: queued before the switch, stopped after it.
      'repair weather archive gaps',
      (t: T, cronRun: { runId: never; step: number }) =>
        t.action(internal.weatherArchive.refetchPartialDays, {
          tier: 'filter',
          cells: [{ cellKey: 'c', lat: 45, lng: -93, days: [T0 - 2 * 86_400_000] }],
          cronRun,
        }),
    ],
  ])('a chained batch of %s closes its branch in plain words', async (job, batch) => {
    stub(NOT_WRITING);
    const t = harness();
    const opened = await t.mutation(internal.cronRuns.openRun, {
      job,
      startedAt: T0,
      trigger: 'cron',
    });
    if (!('runId' in opened) || opened.runId === undefined) throw new Error('busy');
    const runId = opened.runId;
    await t.mutation(internal.cronRuns.chainStep, { runId, opened: 1 });
    await t.mutation(internal.cronRuns.chainStep, { runId, closed: 1, head: true });
    await expect(batch(t, { runId: runId as never, step: 2 })).resolves.toMatchObject({
      done: true,
    });
    const run = await t.run((ctx) => ctx.db.get(runId));
    expect(run?.chain?.open).toBe(0);
    expect(run?.outcome).toBe('ok');
    const lines = await t.run((ctx) =>
      ctx.db
        .query('runEvents')
        .filter((q) => q.eq(q.field('cronRunId'), runId))
        .collect(),
    );
    expect(lines.map((l) => l.text)).toContain(STOPPED_HERE_LINE);
    // Nothing fetched: no meter row.
    expect(await t.run((ctx) => ctx.db.query('externalApiCalls').collect())).toEqual([]);
  });

  test('a branch with no run to report to just stops', async () => {
    stub(NOT_WRITING);
    const ctx = { runMutation: vi.fn() };
    expect(await chainStopsHere(ctx as never, 'append daily weather archive', undefined)).toBe(
      true,
    );
    expect(ctx.runMutation).not.toHaveBeenCalled();
  });

  test('where the deployment writes shared data, a batch goes on', async () => {
    stub({ DEPLOYMENT_TIER: 'production' });
    const ctx = { runMutation: vi.fn() };
    expect(await chainStopsHere(ctx as never, 'append daily weather archive', undefined)).toBe(
      false,
    );
  });

  test('the standing walk closes its run failed, never succeeded, so the July check retries', async () => {
    const t = harness();
    const runId = await t.mutation(internal.importRuns.start, rolloverStartArgs(2027, true));
    stub(NOT_WRITING);
    const out = await t.action(internal.standing.runStandingRollover, {
      season: 2027,
      apply: true,
      cont: {
        runId,
        scanned: 0,
        demoted: 0,
        retained: 0,
        failed: 0,
        pages: 0,
        retainedBy: {},
      },
    });
    expect(out).toMatchObject({ stopped: true });
    const run = await t.run((ctx) => ctx.db.get(runId));
    expect(run).toMatchObject({ status: 'failed', error: STOPPED_HERE_LINE });
  });

  test('a standing walk already closed is left as it was closed', async () => {
    const t = harness();
    const runId = await t.mutation(internal.importRuns.start, rolloverStartArgs(2027, true));
    await t.mutation(internal.importRuns.finish, {
      runId,
      status: 'failed',
      error: 'closed as dead',
      applied: true,
    });
    const before = await t.run((ctx) => ctx.db.get(runId));
    stub(NOT_WRITING);
    await expect(
      t.action(internal.standing.runStandingRollover, {
        season: 2027,
        apply: true,
        cont: {
          runId,
          scanned: 0,
          demoted: 0,
          retained: 0,
          failed: 0,
          pages: 0,
          retainedBy: {},
        },
      }),
    ).resolves.toMatchObject({ stopped: true });
    expect(await t.run((ctx) => ctx.db.get(runId))).toEqual(before);
  });
});

async function seedAdmin(t: T) {
  const subject = 'admin';
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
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
      role: 'admin',
      status: 'active' as const,
      canRunExpensive: true,
      createdAt: T0 - 100 * DAY,
    }),
  );
  return t.withIdentity({ subject });
}
