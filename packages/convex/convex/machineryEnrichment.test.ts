/**
 * Machinery's *Afterwards on Convex* (B01-8d-1, D353): the gate, the three lines in each of their
 * states, and the read's bound.
 *
 * The cells line is held to **what the code asked for**, not to a restatement of the rule: every
 * case drives the run through its real close (`importRuns.finish`) or mark
 * (`machineryWrites.markRunFailed`) and compares `requestedAt` with the `requestedAt` the walk was
 * actually scheduled with (`_scheduled_functions`), or with no schedule at all.
 */

import {
  CATALOG_COVERAGE_COMMAND,
  type CorpusPassState,
  type CorpusResumePass,
  catalogCoverageCommand,
  REGION_STATS_COMMAND,
  RUN_QUIET_MS,
  regionStatsCommand,
  WEATHER_TIERS,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, expectTypeOf, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { DRY_RUN_NOTE } from './importRuns';
import { CATALOG_COVERAGE_METRIC, cellsViewOf } from './machineryEnrichment';
import type { PassRowView } from './machineryRuns';
import schema from './schema';
import { type CellSyncState, reconcileSatisfiedBy } from './weatherArchive';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 11, 1, 13, 0);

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

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

/** Move the clock without firing a timer (the scheduled walk stays scheduled). */
const at = (ms: number) => vi.setSystemTime(ms);

async function seedPerson(t: T, subject: string, role: 'member' | 'moderator' | 'admin') {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject });
}

/** The commands this suite's deployment (production, `test.setup.ts`) offers. */
const PROD_REGION_STATS = regionStatsCommand('production');
const PROD_CATALOG = catalogCoverageCommand('production');

async function setup() {
  const t = harness();
  const admin = await seedPerson(t, 'admin', 'admin');
  const read = (runId?: Id<'importRuns'>) =>
    admin.query(api.machineryEnrichment.afterwards, {
      ...(runId === undefined ? {} : { runId }),
      now: Date.now(),
    });
  return { t, admin, read };
}

/** Open a load through the real `start`, as a loader's logger does. */
const open = (t: T, kind: Doc<'importRuns'>['kind'] = 'canonical_water', notes?: string[]) =>
  t.mutation(internal.importRuns.start, {
    kind,
    label: `${kind} load`,
    deployment: 'dev:test',
    isProd: false,
    ...(notes === undefined ? {} : { notes }),
  });

/** The newest walk the code actually scheduled: its `requestedAt`, or null. */
const scheduledAsk = (t: T) =>
  t.run(async (ctx) => {
    const asks = (await ctx.db.system.query('_scheduled_functions').collect())
      .filter((f) => f.name === 'weatherArchive:maybeSyncWeatherCells')
      .map((f) => (f.args[0] as { requestedAt?: number }).requestedAt)
      .filter((x): x is number => typeof x === 'number');
    return asks.length === 0 ? null : Math.max(...asks);
  });

/** A walk over both tiers, begun at `start` and (unless `inFlight`) completed at `end`. */
async function walk(t: T, start: number, end: number | null) {
  const runId = `walk-${start}`;
  for (const tier of WEATHER_TIERS) {
    await t.mutation(internal.weatherArchive.beginCellSync, { tier, runId, startedAt: start });
    if (end !== null) {
      await t.mutation(internal.weatherArchive.finishCellSync, { tier, runId, completedAt: end });
    }
  }
}

describe('afterwards — the gate and the contract', () => {
  test('is an admin read', async () => {
    const t = harness();
    const mod = await seedPerson(t, 'mod', 'moderator');
    await expect(mod.query(api.machineryEnrichment.afterwards, {})).rejects.toThrow(
      'Requires admin role',
    );
    await expect(t.query(api.machineryEnrichment.afterwards, {})).rejects.toThrow(
      'Not authenticated',
    );
  });

  test('never run: nothing asked, nothing walked, no region stats, nothing measured', async () => {
    const { read } = await setup();
    expect(await read()).toEqual({
      cells: { state: 'notInvalidating', completedAt: null, requestedAt: null, why: null },
      regionStats: { lastRun: null, command: PROD_REGION_STATS },
      catalog: { measuredOn: null, command: PROD_CATALOG },
    });
  });

  test('each command reaches this deployment: --prod only on production’s console (D474)', async () => {
    // The suite's deployment states production (`test.setup.ts`).
    const { read } = await setup();
    const prod = await read();
    expect(prod.regionStats.command).toBe(
      'pnpm --filter @skating/run-log call --prod regionStats:recompute',
    );
    expect(prod.catalog.command).toBe('pnpm --filter @skating/etl measure-3dhp --prod');
    // Dev's: the same, without it; region stats through run-log's pinned call, never `convex run`.
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    try {
      const dev = await read();
      expect(dev.regionStats.command).toBe(REGION_STATS_COMMAND);
      expect(dev.catalog.command).toBe(CATALOG_COVERAGE_COMMAND);
      expect(REGION_STATS_COMMAND).toBe(
        'pnpm --filter @skating/run-log call regionStats:recompute',
      );
      expect(CATALOG_COVERAGE_COMMAND).not.toContain('--prod');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test('a deployment that states no tier it can trust offers neither command (D474)', async () => {
    const { read } = await setup();
    // Unset, not a tier, or contradicted by its own host: a pasted command could reach the other.
    for (const [tier, url] of [
      ['', undefined],
      ['staging', undefined],
      ['production', 'https://agile-bee-397.convex.cloud'],
    ] as const) {
      vi.stubEnv('DEPLOYMENT_TIER', tier);
      if (url !== undefined) vi.stubEnv('CONVEX_CLOUD_URL', url);
      try {
        const view = await read();
        expect(view.regionStats.command).toBeNull();
        expect(view.catalog.command).toBeNull();
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });

  test('a run id that names no row reads as no run', async () => {
    const { t, read } = await setup();
    const runId = await open(t);
    await t.run((ctx) => ctx.db.delete(runId));
    expect((await read(runId)).cells.state).toBe('notInvalidating');
  });
});

describe('afterwards — the weather cells, held to what the code asked', () => {
  test('a load that closed succeeded asks at its close: waiting, then synced once a walk that began after it completes', async () => {
    const { t, read } = await setup();
    const runId = await open(t);
    at(T0 + 5 * MINUTE);
    await t.mutation(internal.importRuns.finish, { runId, status: 'succeeded' });
    const asked = await scheduledAsk(t);
    expect(asked).toBe(T0 + 5 * MINUTE);

    at(T0 + 6 * MINUTE);
    expect((await read(runId)).cells).toEqual({
      state: 'waiting',
      completedAt: null,
      requestedAt: asked,
      why: null,
    });

    // The debounced walk begins ten minutes on; in flight, it hasn't answered yet.
    at(T0 + 15 * MINUTE);
    await walk(t, T0 + 15 * MINUTE, null);
    expect((await read(runId)).cells.state).toBe('waiting');

    await walk(t, T0 + 15 * MINUTE, T0 + 18 * MINUTE);
    at(T0 + 20 * MINUTE);
    expect((await read(runId)).cells).toEqual({
      state: 'synced',
      completedAt: T0 + 18 * MINUTE,
      requestedAt: asked,
      why: null,
    });
  });

  test('a walk from before the load, or one that began before it closed, does not answer it', async () => {
    const { t, read } = await setup();
    await walk(t, T0 - 60 * MINUTE, T0 - 50 * MINUTE);
    const runId = await open(t);
    at(T0 + 5 * MINUTE);
    await t.mutation(internal.importRuns.finish, { runId, status: 'succeeded' });
    // Completed before the ask.
    expect((await read(runId)).cells).toMatchObject({
      state: 'waiting',
      completedAt: T0 - 50 * MINUTE,
    });
    // Began a minute before the ask and completed after it: it may have paged past the writes.
    await walk(t, T0 + 4 * MINUTE, T0 + 8 * MINUTE);
    at(T0 + 9 * MINUTE);
    expect((await read(runId)).cells).toMatchObject({
      state: 'waiting',
      completedAt: T0 + 8 * MINUTE,
    });
    // A walk that began at the ask's instant answers it (the rule's `startedAt ≥ requestedAt`).
    await walk(t, T0 + 5 * MINUTE, T0 + 9 * MINUTE);
    expect((await read(runId)).cells.state).toBe('synced');
  });

  test('a load that closed failed asks nothing', async () => {
    const { t, read } = await setup();
    const runId = await open(t);
    await t.mutation(internal.importRuns.finish, {
      runId,
      status: 'failed',
      counts: [{ name: 'batchesApplied', value: 4 }],
      error: 'boom',
    });
    expect(await scheduledAsk(t)).toBeNull();
    expect((await read(runId)).cells).toEqual({
      state: 'notAsked',
      completedAt: null,
      requestedAt: null,
      why: 'failed',
    });
  });

  test('a dry run asks nothing: it wrote nothing', async () => {
    const { t, read } = await setup();
    const runId = await open(t, 'canonical_water', [DRY_RUN_NOTE]);
    await t.mutation(internal.importRuns.finish, {
      runId,
      status: 'succeeded',
      applied: false,
      notes: [DRY_RUN_NOTE],
    });
    expect(await scheduledAsk(t)).toBeNull();
    expect((await read(runId)).cells).toMatchObject({ state: 'notAsked', why: 'wroteNothing' });
  });

  test('a load still running has asked nothing yet', async () => {
    const { t, read } = await setup();
    const runId = await open(t);
    expect(await scheduledAsk(t)).toBeNull();
    expect((await read(runId)).cells).toEqual({
      state: 'notAsked',
      completedAt: null,
      requestedAt: null,
      why: null,
    });
  });

  test('a kind that never invalidates the cells reads so, whatever its close', async () => {
    const { t, read } = await setup();
    const runId = await open(t, 'lake_depth');
    await t.mutation(internal.importRuns.finish, { runId, status: 'succeeded' });
    expect(await scheduledAsk(t)).toBeNull();
    expect((await read(runId)).cells.state).toBe('notInvalidating');
  });

  test('a load marked failed after it applied a batch asks at the mark: waiting, then synced', async () => {
    const { t, admin, read } = await setup();
    const runId = await open(t);
    await t.mutation(internal.importRuns.progress, {
      runId,
      counts: [{ name: 'batchesApplied', value: 3 }],
    });
    at(T0 + 40 * MINUTE);
    await admin.mutation(api.machineryWrites.markRunFailed, { runId, reason: 'laptop slept' });
    const asked = await scheduledAsk(t);
    expect(asked).toBe(T0 + 40 * MINUTE);
    expect((await read(runId)).cells).toMatchObject({ state: 'waiting', requestedAt: asked });
    await walk(t, T0 + 50 * MINUTE, T0 + 52 * MINUTE);
    at(T0 + 55 * MINUTE);
    expect((await read(runId)).cells).toMatchObject({ state: 'synced', requestedAt: asked });
  });

  test('a load marked failed before it applied a batch asks nothing: it wrote nothing', async () => {
    const { t, admin, read } = await setup();
    const runId = await open(t);
    await t.mutation(internal.importRuns.progress, {
      runId,
      counts: [{ name: 'batchesApplied', value: 0 }],
    });
    await admin.mutation(api.machineryWrites.markRunFailed, { runId, reason: 'stuck' });
    expect(await scheduledAsk(t)).toBeNull();
    expect((await read(runId)).cells).toMatchObject({ state: 'notAsked', why: 'wroteNothing' });
  });

  test('a marked load whose loader then closed it succeeded asks again, and the walk must answer the later ask', async () => {
    const { t, admin, read } = await setup();
    const runId = await open(t);
    at(T0 + 40 * MINUTE);
    await admin.mutation(api.machineryWrites.markRunFailed, { runId, reason: 'quiet' });
    // A walk answers the mark's ask…
    await walk(t, T0 + 50 * MINUTE, T0 + 52 * MINUTE);
    // …then the loader, alive after all, closes it succeeded: its writes after the walk need another.
    at(T0 + 60 * MINUTE);
    await t.mutation(internal.importRuns.finish, { runId, status: 'succeeded' });
    const asked = await scheduledAsk(t);
    expect(asked).toBe(T0 + 60 * MINUTE);
    expect((await read(runId)).cells).toMatchObject({ state: 'waiting', requestedAt: asked });
    await walk(t, T0 + 70 * MINUTE, T0 + 72 * MINUTE);
    expect((await read(runId)).cells).toMatchObject({ state: 'synced', requestedAt: asked });
  });

  test('a marked load whose loader then closed it failed keeps only the mark’s ask', async () => {
    const { t, admin, read } = await setup();
    const runId = await open(t);
    at(T0 + 40 * MINUTE);
    await admin.mutation(api.machineryWrites.markRunFailed, { runId, reason: 'quiet' });
    at(T0 + 60 * MINUTE);
    await t.mutation(internal.importRuns.finish, { runId, status: 'failed', error: 'boom' });
    expect(await scheduledAsk(t)).toBe(T0 + 40 * MINUTE);
    expect((await read(runId)).cells).toMatchObject({
      state: 'waiting',
      requestedAt: T0 + 40 * MINUTE,
    });
  });

  test('with no run, the walk’s own last completion', async () => {
    const { t, read } = await setup();
    await walk(t, T0 - 10 * MINUTE, T0 - 5 * MINUTE);
    expect((await read()).cells).toEqual({
      state: 'notInvalidating',
      completedAt: T0 - 5 * MINUTE,
      requestedAt: null,
      why: null,
    });
  });

  test('synced is the debounce rule held to completed walks, at every order (property)', () => {
    const time = fc.option(fc.integer({ min: 0, max: 1_000 }), { nil: null });
    const tierState = (tier: CellSyncState['tier']) =>
      fc.record({ startedAt: time, completedAt: time }).map(
        (s): CellSyncState => ({
          tier,
          startedAt: s.startedAt,
          completedAt: s.startedAt === null ? null : s.completedAt,
        }),
      );
    fc.assert(
      fc.property(
        tierState('browse'),
        tierState('filter'),
        fc.integer({ min: 0, max: 1_000 }),
        fc.integer({ min: 0, max: 5_000_000 }),
        (browse, filter, requestedAt, now) => {
          const states = [browse, filter];
          const view = cellsViewOf({ ask: 'asked', requestedAt }, states, now);
          const completed = states.every((s) => s.completedAt !== null);
          expect(view.state).toBe(
            completed && reconcileSatisfiedBy(states, requestedAt, now) ? 'synced' : 'waiting',
          );
          // Synced never claims a walk that began before the ask.
          if (view.state === 'synced') {
            for (const s of states) expect(s.startedAt).toBeGreaterThanOrEqual(requestedAt);
          }
          expect(view.requestedAt).toBe(requestedAt);
        },
      ),
    );
  });
});

describe('afterwards — region stats', () => {
  const E = RUN_QUIET_MS.region_stats as number;

  test('a recompute running, late, stalled — by core’s rule, with its inputs for the page’s clock', async () => {
    const { t, read } = await setup();
    const runId = await open(t, 'region_stats');
    at(T0 + 2 * E);
    let view = (await read()).regionStats.lastRun;
    expect(view).toMatchObject({
      runId,
      status: 'running',
      liveness: { state: 'running', quietMs: 2 * E, expectedMs: E },
      livenessInputs: {
        self: { kind: 'region_stats', status: 'running', progressAt: T0 },
        passes: [],
      },
      startedAt: T0,
      finishedAt: null,
      statesWritten: null,
    });
    at(T0 + 2 * E + 1);
    expect((await read()).regionStats.lastRun?.liveness.state).toBe('late');
    // Killed mid-walk: no beat comes, so it goes stalled and can be marked failed.
    at(T0 + 10 * E + 1);
    view = (await read()).regionStats.lastRun;
    expect(view?.liveness.state).toBe('stalled');
    // A beat brings it back.
    await t.mutation(internal.importRuns.progress, { runId, counts: [] });
    expect((await read()).regionStats.lastRun?.liveness.state).toBe('running');
  });

  test('a finished recompute: its time and the states it wrote; no inputs, its verdict is final', async () => {
    const { t, read } = await setup();
    const runId = await open(t, 'region_stats');
    at(T0 + MINUTE);
    await t.mutation(internal.importRuns.finish, {
      runId,
      status: 'succeeded',
      counts: [
        { name: 'bodiesRead', value: 900 },
        { name: 'statesWritten', value: 6 },
      ],
    });
    expect((await read()).regionStats.lastRun).toEqual({
      runId,
      status: 'succeeded',
      liveness: { state: 'finished' },
      livenessInputs: null,
      startedAt: T0,
      finishedAt: T0 + MINUTE,
      statesWritten: 6,
    });
  });

  test('a failed recompute, and one marked failed, read failed and finished', async () => {
    const { t, admin, read } = await setup();
    const failed = await open(t, 'region_stats');
    await t.mutation(internal.importRuns.finish, { runId: failed, status: 'failed', error: 'x' });
    expect((await read()).regionStats.lastRun).toMatchObject({
      runId: failed,
      status: 'failed',
      liveness: { state: 'finished' },
      statesWritten: null,
    });
    at(T0 + MINUTE);
    const marked = await open(t, 'region_stats');
    at(T0 + 30 * MINUTE);
    await admin.mutation(api.machineryWrites.markRunFailed, { runId: marked, reason: 'killed' });
    expect((await read()).regionStats.lastRun).toMatchObject({
      runId: marked,
      status: 'failed',
      liveness: { state: 'finished' },
      livenessInputs: null,
    });
  });

  test('reads the newest recompute by start, past older ones and other kinds', async () => {
    const { t, read } = await setup();
    for (let i = 0; i < 5; i++) {
      at(T0 + i * MINUTE);
      const id = await open(t, 'region_stats');
      await t.mutation(internal.importRuns.finish, { runId: id, status: 'succeeded' });
    }
    at(T0 + 10 * MINUTE);
    const newest = await open(t, 'region_stats');
    at(T0 + 11 * MINUTE);
    await open(t, 'elevation');
    expect((await read()).regionStats.lastRun?.runId).toBe(newest);
  });

  test('a real recompute over bodies reads finished with the states it wrote', async () => {
    vi.useRealTimers();
    const { t, read } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 40; i++) {
        await ctx.db.insert('waterBodies', {
          name: `body${i}`,
          searchText: `body${i}`,
          type: 'lakePond',
          source: 'osm',
          externalId: `way/${i}`,
          osmId: `way/${i}`,
          states: ['VT'],
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [-73, 44],
                [-72.9, 44],
                [-72.9, 44.1],
                [-73, 44],
              ],
            ],
          },
          bbox: { minLat: 44, minLng: -73, maxLat: 44.1, maxLng: -72.9 },
          centroid: { lat: 44.05, lng: -72.95 },
          dedupStatus: 'clean',
          createdAt: Date.now(),
          elevationM: 100 + i,
        });
      }
    });
    await t.action(internal.regionStats.recompute, { batchSize: 10 });
    expect((await read()).regionStats.lastRun).toMatchObject({
      status: 'succeeded',
      liveness: { state: 'finished' },
      statesWritten: 1,
    });
  });
});

describe('afterwards — catalog coverage', () => {
  test('the newest snapshot’s own date, and the command; nothing invented when none is recorded', async () => {
    const { t, read } = await setup();
    expect((await read()).catalog).toEqual({ measuredOn: null, command: PROD_CATALOG });
    await t.run(async (ctx) => {
      await ctx.db.insert('metricSnapshots', {
        metric: CATALOG_COVERAGE_METRIC,
        date: '2026-08-03',
        scalar: 0,
        updatedAt: T0 - 90 * 24 * 60 * MINUTE,
      });
      await ctx.db.insert('metricSnapshots', {
        metric: CATALOG_COVERAGE_METRIC,
        date: '2026-11-01',
        scalar: 0.004,
        updatedAt: T0 - 27 * 24 * 60 * MINUTE,
      });
      // An earlier day corrected afterwards (`measure-3dhp --date=`): written last, still older.
      await ctx.db.insert('metricSnapshots', {
        metric: CATALOG_COVERAGE_METRIC,
        date: '2026-09-15',
        scalar: 0.002,
        updatedAt: T0 - 1 * 24 * 60 * MINUTE,
      });
      // Another metric's newer row is not catalog coverage.
      await ctx.db.insert('metricSnapshots', {
        metric: 'zz_other_metric',
        date: '2026-11-30',
        scalar: 1,
        updatedAt: T0,
      });
    });
    expect((await read()).catalog).toEqual({
      measuredOn: '2026-11-01',
      command: PROD_CATALOG,
    });
  });
});

describe('afterwards — its bound', () => {
  test('about five point reads, however much history sits behind them', async () => {
    const { t } = await setup();
    // Deep history behind every read: older recomputes, snapshots, loads.
    for (let i = 0; i < 30; i++) {
      at(T0 + i * MINUTE);
      const id = await open(t, i % 2 === 0 ? 'region_stats' : 'canonical_water');
      await t.mutation(internal.importRuns.finish, { runId: id, status: 'succeeded' });
    }
    await t.run(async (ctx) => {
      for (let i = 0; i < 30; i++) {
        await ctx.db.insert('metricSnapshots', {
          metric: CATALOG_COVERAGE_METRIC,
          date: `2026-01-${String(i + 1).padStart(2, '0')}`,
          scalar: i,
          updatedAt: T0 + i,
        });
      }
    });
    await walk(t, T0 + 40 * MINUTE, T0 + 41 * MINUTE);
    const runId = await open(t);
    await t.mutation(internal.importRuns.finish, { runId, status: 'succeeded' });

    const cost = (args: { runId?: Id<'importRuns'> }) =>
      t.withIdentity({ subject: 'admin' }).run(async (ctx) => {
        const before = await ctx.meta.getTransactionMetrics();
        await (
          ctx as unknown as { runQuery: (f: unknown, a: unknown) => Promise<unknown> }
        ).runQuery(api.machineryEnrichment.afterwards, { ...args, now: Date.now() });
        const after = await ctx.meta.getTransactionMetrics();
        return {
          documentsRead: after.documentsRead.used - before.documentsRead.used,
          ranges: after.databaseQueries.used - before.databaseQueries.used,
        };
      });
    // The caller's profile (the gate), the run, two tiers, the newest recompute, the newest snapshot.
    expect(await cost({ runId })).toEqual({ documentsRead: 6, ranges: 6 });
    expect(await cost({})).toEqual({ documentsRead: 5, ranges: 5 });
  });
});

describe('the seams', () => {
  test("the campaign page's pass states are core's, so its passes feed the resume commands", () => {
    expectTypeOf<PassRowView['state']>().toEqualTypeOf<CorpusPassState>();
    expectTypeOf<PassRowView>().toMatchTypeOf<CorpusResumePass>();
  });
});

describe('head and steps — the seams (B01-8d-2)', () => {
  test('are admin reads', async () => {
    const t = harness();
    const mod = await seedPerson(t, 'mod', 'moderator');
    await expect(mod.query(api.machineryEnrichment.head, {})).rejects.toThrow(
      'Requires admin role',
    );
    await expect(t.query(api.machineryEnrichment.head, {})).rejects.toThrow('Not authenticated');
    const runId = await open(t, 'elevation');
    await expect(mod.query(api.machineryEnrichment.steps, { runId })).rejects.toThrow(
      'Requires admin role',
    );
  });

  // PLACEHOLDER: the stubs' contract shapes; S8 replaces these with the real reads' tests.
  test('answer the contract shapes: no counts yet, no steps', async () => {
    const { t, admin } = await setup();
    expect(await admin.query(api.machineryEnrichment.head, { now: Date.now() })).toEqual({
      listed: null,
      counted: null,
      elevation: null,
      wind: null,
      depth: null,
      contours: null,
      waiting: null,
      depthBySource: null,
      driftRunsHere: true,
    });
    const runId = await open(t, 'elevation');
    expect(await admin.query(api.machineryEnrichment.steps, { runId })).toEqual({
      pipeline: null,
      rows: [],
    });
  });
});
