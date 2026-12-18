/**
 * **Machinery › Weather's reads and writes** (B01-8c-2): the gates, the vocabulary's rows, the page
 * (the seven crons with their open runs, the gate, the registry, the alerts, the failing work, the
 * outlook), the meter's two reads, *Run now* and *Repair gaps now* with every refusal, the Weather
 * lane, and what each read costs — under the harness's transaction limits.
 */

import {
  archiveSeasonAt,
  CHAIN_QUIET_MS,
  COLD_START_WEIGHTED_PER_RUN,
  CRON_KILLED_AFTER_MS,
  cronLiveness,
  cronOpenRunAt,
  EXPENSIVE_RUN_REFUSAL,
  HEALTH_WORDS,
  type HealthWord,
  healthState,
  meterRunRefusal,
} from '@skating/core';
import type { FunctionReference } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { cronJob, WEATHER_PAGE_JOBS, WEATHER_RUNNABLE } from './cronJobs';
import { OPEN_RUN_SCAN } from './cronRuns';
import { MODERATION_ACTIONS, MODERATION_TARGET_TYPES } from './lib/enums';
import { UNDO_POLICY } from './lib/undoPolicy';
import {
  ALERTS_READ_MAX,
  ARCHIVE_SEASON_SHUT,
  archiveRequestWeight,
  FAILING_PER_JOB,
  REPAIR_GAPS_JOB,
  RUN_NOW_BUSY,
  RUN_NOW_DUE_SOON,
  WALK_RUNS_ITSELF,
  WATCH_RUNS_ITSELF,
  WEATHER_CHAINED,
  WEATHER_FAILING_JOBS,
  WEATHER_METERED,
  WEATHER_SEASON_GATED,
} from './machineryWeather';
import schema from './schema';
import { OPEN_METEO_PROVIDER } from './weather';

const modules = import.meta.glob('./**/*.*s');

/** A row's word by core's one state rule at `now`, as the web reads it (no work counted). */
const wordOf = (
  row: {
    inputs: Parameters<typeof cronLiveness>[0];
    schedule: Parameters<typeof cronLiveness>[1];
    lastRun: { startedAt: number; outcome: string } | null;
    openRun: Parameters<typeof cronOpenRunAt>[0];
    facts: { failStreak: number; lastFailedAt: number | null };
  },
  now: number,
): HealthWord =>
  healthState(
    {
      liveness: cronLiveness(row.inputs, row.schedule, now),
      lastRun: row.lastRun,
      open: cronOpenRunAt(row.openRun, now),
      facts: { ...row.facts, parked: 0, failing: 0 },
    },
    now,
  ).word;
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-10T05:00:00Z');
const TODAY = Math.floor(NOW / DAY) * DAY;
const SEASON = archiveSeasonAt(NOW);

const APPEND = 'append daily weather archive';
const BAYS = 'append daily bay weather archive';
const REPAIR = 'repair weather archive gaps';
const WALK = 'reconcile weather cell registry';
const WATCH = 'watch for the imagery season to open';
const NWS = 'refresh nws alerts';
const HAZARD = 'refresh hazard weather';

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

/** A person; an admin holds expensive runs (D426) unless `expensive` says not. */
async function seedPerson(
  t: T,
  subject: string,
  role: 'member' | 'moderator' | 'admin',
  expensive = role === 'admin',
) {
  const id = await t.run((ctx) =>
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
      ...(expensive ? { canRunExpensive: true } : {}),
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

type Run = Partial<Omit<Doc<'cronRuns'>, '_id' | '_creationTime'>>;
async function seedRun(t: T, job: string, over: Run = {}): Promise<Id<'cronRuns'>> {
  return await t.run((ctx) =>
    ctx.db.insert('cronRuns', {
      job,
      startedAt: NOW - DAY,
      finishedAt: NOW - DAY + 30 * MINUTE,
      outcome: 'ok',
      trigger: 'cron',
      keepUntil: NOW + 30 * DAY,
      ...over,
    }),
  );
}

type Heartbeat = Partial<Omit<Doc<'cronHeartbeats'>, '_id' | '_creationTime' | 'job'>>;
async function seedHeartbeat(t: T, job: string, hb: Heartbeat) {
  await t.run(async (ctx) => {
    const was = await ctx.db
      .query('cronHeartbeats')
      .withIndex('by_job', (q) => q.eq('job', job))
      .first();
    if (was === null) await ctx.db.insert('cronHeartbeats', { job, ...hb });
    else await ctx.db.patch(was._id, hb);
  });
}

/** An open chain of `job`, its last step `quietMs` ago, its head's tick recorded as the last run. */
async function seedOpenChain(t: T, job: string, quietMs: number, over: Run = {}) {
  const startedAt = NOW - quietMs - 20 * MINUTE;
  const id = await seedRun(t, job, {
    startedAt,
    finishedAt: startedAt,
    trigger: 'manual',
    chain: { open: 1, steps: 9, progressAt: NOW - quietMs, lines: 3 },
    counts: { cellsStored: 360, weighted: 4_320 },
    ...over,
  });
  await seedHeartbeat(t, job, { lastTickAt: startedAt, lastOutcome: 'worked', lastRunId: id });
  return id;
}

async function openSeason(t: T) {
  await t.run((ctx) =>
    ctx.db.insert('imageryIngestSeasons', {
      season: SEASON,
      opensOn: '2026-11-20',
      openedBy: ['sentinel'],
      winterFrom: null,
      sitesSampled: 28,
      detectedAt: NOW - 20 * DAY,
    }),
  );
}

async function seedRegistry(t: T, tier: 'filter' | 'browse', cellCount: number) {
  await t.run((ctx) =>
    ctx.db.insert('weatherCellSyncs', {
      tier,
      runId: `walk-${tier}`,
      startedAt: NOW - 3 * DAY,
      completedAt: NOW - 3 * DAY + 20 * MINUTE,
      cellCount,
    }),
  );
}

async function seedYesterday(t: T, tier: 'filter' | 'browse') {
  await t.run((ctx) =>
    ctx.db.insert('weatherDays', {
      cellKey: `${tier}:44.1:-72.2`,
      tier,
      dayMs: TODAY - DAY,
      localDate: '2026-12-09',
      source: 'forecast' as const,
      hours: 24,
      fetchedAt: NOW - 20 * 3_600_000,
    }),
  );
}

async function seedMeter(t: T, dayMs: number, weightedCalls: number, calls = 100) {
  await t.run((ctx) =>
    ctx.db.insert('externalApiCalls', {
      provider: OPEN_METEO_PROVIDER,
      dayMs,
      calls,
      weightedCalls,
      updatedAt: dayMs + 3_600_000,
    }),
  );
}

const cronOf = <V extends { job: string }>(views: V[], job: string): V => {
  const found = views.find((c) => c.job === job);
  if (found === undefined) throw new Error(`no ${job}`);
  return found;
};

/** A query's documents read and index ranges, in a transaction of its own. */
async function measured(
  as: ReturnType<T['withIdentity']>,
  fn: FunctionReference<'query'>,
  args: Record<string, unknown>,
): Promise<{ documentsRead: number; databaseQueries: number }> {
  return await as.run(async (ctx) => {
    const before = await ctx.meta.getTransactionMetrics();
    await (ctx as unknown as { runQuery: (f: unknown, a: unknown) => Promise<unknown> }).runQuery(
      fn,
      args,
    );
    const after = await ctx.meta.getTransactionMetrics();
    return {
      documentsRead: before.documentsRead.remaining - after.documentsRead.remaining,
      databaseQueries: before.databaseQueries.remaining - after.databaseQueries.remaining,
    };
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

// ── The gates ──────────────────────────────────────────────────────────────────────────────────

describe('the gates', () => {
  test.each([
    ['runNow', { job: 'refresh nws alerts' }],
    ['repairGapsNow', {}],
  ] as const)('%s is admin-only (machinery.weather)', async (name, args) => {
    const t = harness();
    const { as: mod } = await seedPerson(t, 'mod', 'moderator');
    const fn = api.machineryWeather[name] as unknown as FunctionReference<'mutation'>;
    await expect(mod.mutation(fn, args as never)).rejects.toThrow('Requires admin role');
    await expect(t.mutation(fn, args as never)).rejects.toThrow('Not authenticated');
    // Nothing was audited or scheduled for a refused caller.
    expect(await t.run((ctx) => ctx.db.query('moderationActions').collect())).toEqual([]);
  });

  test.each([
    ['page', { now: NOW }],
    ['meterToday', { now: NOW }],
    ['meterHistory', { now: NOW }],
  ] as const)('%s needs machinery.read (admin: a moderator holds neither)', async (name, args) => {
    const t = harness();
    const { as: mod } = await seedPerson(t, 'mod', 'moderator');
    const { as: admin } = await seedPerson(t, 'admin', 'admin');
    const fn = api.machineryWeather[name] as unknown as FunctionReference<'query'>;
    await expect(mod.query(fn, args as never)).rejects.toThrow('Requires admin role');
    await expect(t.query(fn, args as never)).rejects.toThrow('Not authenticated');
    await expect(admin.query(fn, args as never)).resolves.toBeDefined();
  });

  test('runNow takes only the runnable crons: the walk and the watch are refused by its validator', async () => {
    const t = harness();
    const { as: admin } = await seedPerson(t, 'admin', 'admin');
    for (const job of WEATHER_PAGE_JOBS.filter(
      (j) => !(WEATHER_RUNNABLE as readonly string[]).includes(j),
    )) {
      await expect(admin.mutation(api.machineryWeather.runNow, { job } as never)).rejects.toThrow(
        /Validator|validator|union/,
      );
    }
  });
});

describe('the vocabulary', () => {
  test('run_cron on cronJob is a verb and a target, with no undo and its reason', () => {
    expect(MODERATION_ACTIONS).toContain('run_cron');
    expect(MODERATION_TARGET_TYPES).toContain('cronJob');
    const rule = UNDO_POLICY.run_cron;
    expect(rule.capability).toBe('machinery.weather');
    expect(rule.takesAway()).toBe(false);
    expect(rule.undo.kind).toBe('none');
    expect(rule.undo.kind === 'none' && rule.undo.why.length > 0).toBe(true);
  });

  test('the lists name registry crons: chained, gated and metered are runnable or page jobs', () => {
    for (const job of WEATHER_SEASON_GATED) expect(WEATHER_RUNNABLE).toContain(job);
    for (const job of WEATHER_METERED) expect(WEATHER_RUNNABLE).toContain(job);
    for (const job of WEATHER_CHAINED) expect(WEATHER_PAGE_JOBS).toContain(job);
    expect(WEATHER_SEASON_GATED).toContain(REPAIR_GAPS_JOB);
    expect(WEATHER_METERED).not.toContain(REPAIR_GAPS_JOB);
    for (const job of WEATHER_PAGE_JOBS) expect(cronJob(job)?.kind).toBe('action');
  });

  test('every refusal is a pipeline fact in plain words (D3: nothing about the ice)', () => {
    for (const said of [
      ARCHIVE_SEASON_SHUT,
      RUN_NOW_BUSY,
      RUN_NOW_DUE_SOON,
      WALK_RUNS_ITSELF,
      WATCH_RUNS_ITSELF,
    ]) {
      expect(said).not.toMatch(/safe|skate|frozen|\bice\b|good to go|D\d|§/i);
      expect(said).toMatch(/\.$/);
    }
  });
});

// ── The page ───────────────────────────────────────────────────────────────────────────────────

describe('page', () => {
  test('nothing recorded yet, out of season: seven crons in registry order, each one’s reason', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    const view = await as.query(api.machineryWeather.page, { now: NOW });
    expect(view.crons.map((c) => c.job)).toEqual([...WEATHER_PAGE_JOBS]);
    expect(view.gate).toEqual({ open: false, season: SEASON, opensOn: null, closesOn: null });
    const refusal = Object.fromEntries(view.crons.map((c) => [c.job, c.runNowRefusal]));
    expect(refusal).toEqual({
      [HAZARD]: null,
      [WALK]: WALK_RUNS_ITSELF,
      [APPEND]: ARCHIVE_SEASON_SHUT,
      [BAYS]: ARCHIVE_SEASON_SHUT,
      [REPAIR]: ARCHIVE_SEASON_SHUT,
      [WATCH]: WATCH_RUNS_ITSELF,
      [NWS]: null,
    });
    for (const c of view.crons) {
      expect(c.liveness).toEqual({ state: 'never' });
      expect(c.lastRun).toBeNull();
      expect(c.openRun).toBeNull();
      expect(c.chainLiveness).toBeNull();
    }
    // Only the Open-Meteo spenders a press could run are costed; NWS spends nothing judged.
    expect(cronOf(view.crons, HAZARD).expectedWeighted).toBe(0);
    expect(cronOf(view.crons, NWS).expectedWeighted).toBeNull();
    expect(view.registry).toEqual({
      filter: { cells: null, completedAt: null },
      browse: { cells: null, completedAt: null },
    });
    expect(view.alerts).toEqual({
      active: 0,
      states: [],
      newestFetchedAt: null,
      checkedAt: null,
      statesAnswered: null,
      statesAsked: 5,
    });
    expect(view.failing).toEqual([]);
    expect(view.dueToday).toBeNull();
  });

  test('an open chain: its run whole (no duration), its liveness, and busy while it is live', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    const id = await seedOpenChain(t, APPEND, 2 * MINUTE);
    const view = await as.query(api.machineryWeather.page, { now: NOW });
    const row = cronOf(view.crons, APPEND);
    expect(row.openRun?.id).toBe(id);
    // The heartbeat's last run is the open run (the head's tick merged into it): one view, twice.
    expect(row.lastRun).toEqual(row.openRun);
    expect(row.openRun?.durationMs).toBeNull();
    expect(row.openRun?.chain).toMatchObject({ open: 1, steps: 9, linesDropped: 0 });
    expect(row.chainLiveness).toBe('running');
    expect(row.runNowRefusal).toBe(RUN_NOW_BUSY);
    expect(row.expectedWeighted).toBeNull();
    // The heartbeat alone reads ok here; the rule with the open run reads running.
    expect(cronLiveness(row.inputs, row.schedule, NOW).state).toBe('ok');
    expect(wordOf(row, NOW)).toBe('running');
  });

  test.each([
    ['quiet', CHAIN_QUIET_MS + MINUTE, RUN_NOW_BUSY, 'late'],
    // A dead chain is a run cut off, retried on its own (Ma93): amber, never the red of a stall.
    ['stopped', CRON_KILLED_AFTER_MS + MINUTE, null, 'retrying'],
  ] as const)(
    'a %s chain: busy only until it has stopped, and the card says so',
    async (liveness, quietMs, refusal, card) => {
      const t = harness();
      const { as } = await seedPerson(t, 'admin', 'admin');
      await openSeason(t);
      await seedYesterday(t, 'filter');
      await seedOpenChain(t, APPEND, quietMs);
      const row = cronOf((await as.query(api.machineryWeather.page, { now: NOW })).crons, APPEND);
      expect(row.chainLiveness).toBe(liveness);
      // A stopped chain stays the open run until the daily sweep or the next run closes it killed.
      expect(row.openRun).not.toBeNull();
      expect(row.runNowRefusal).toBe(refusal);
      expect(wordOf(row, NOW)).toBe(card);
    },
  );

  test('busy rows can’t hide a live chain: the scan reads past them as openRun does', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    const id = await seedOpenChain(t, APPEND, MINUTE);
    for (let i = 0; i < 5; i++) {
      await seedRun(t, APPEND, {
        startedAt: NOW - 30_000 + i,
        finishedAt: NOW - 30_000 + i,
        trigger: 'manual',
        detail: 'A run of this job is already going',
      });
    }
    const row = cronOf((await as.query(api.machineryWeather.page, { now: NOW })).crons, APPEND);
    expect(row.openRun?.id).toBe(id);
    expect(row.runNowRefusal).toBe(RUN_NOW_BUSY);
    // …but only within openRun's own scan: a chain past 24 newer rows is past its sight too.
    for (let i = 0; i < OPEN_RUN_SCAN; i++) {
      await seedRun(t, APPEND, { startedAt: NOW - 20_000 + i, finishedAt: NOW - 20_000 + i });
    }
    const after = cronOf((await as.query(api.machineryWeather.page, { now: NOW })).crons, APPEND);
    expect(after.openRun).toBeNull();
  });

  test('an announcing cron’s tick under way is busy', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await seedHeartbeat(t, HAZARD, { runningSince: NOW - 2 * MINUTE, runningTrigger: 'cron' });
    const row = cronOf((await as.query(api.machineryWeather.page, { now: NOW })).crons, HAZARD);
    expect(row.runNowRefusal).toBe(RUN_NOW_BUSY);
    await seedHeartbeat(t, HAZARD, { runningSince: NOW - CRON_KILLED_AFTER_MS - MINUTE });
    const later = cronOf((await as.query(api.machineryWeather.page, { now: NOW })).crons, HAZARD);
    expect(later.runNowRefusal).toBeNull();
  });

  test('a walk a corpus load started moves no heartbeat, yet is the walk’s last run once it closes', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    // Sunday's walk, ticked: the heartbeat's run.
    const weekly = await seedRun(t, WALK, {
      startedAt: NOW - 3 * DAY,
      finishedAt: NOW - 3 * DAY + 20 * MINUTE,
      chain: { open: 0, steps: 2, progressAt: NOW - 3 * DAY + 20 * MINUTE, lines: 4 },
      counts: { pruned: 4 },
    });
    await seedHeartbeat(t, WALK, {
      lastTickAt: NOW - 3 * DAY,
      lastOutcome: 'worked',
      lastRunId: weekly,
    });
    // A load's walk since, with no tick: closed, and failed.
    const afterLoad = await seedRun(t, WALK, {
      startedAt: NOW - DAY,
      finishedAt: NOW - DAY + 25 * MINUTE,
      outcome: 'failed',
      trigger: 'manual',
      detail: 'After a corpus load',
      error: '3 registry writes failed',
      chain: { open: 0, steps: 2, progressAt: NOW - DAY + 25 * MINUTE, lines: 4 },
      counts: { writesFailed: 3 },
    });
    const view = await as.query(api.machineryWeather.page, { now: NOW });
    const row = cronOf(view.crons, WALK);
    expect(row.openRun).toBeNull();
    expect(row.lastRun?.id).toBe(afterLoad);
    expect(row.lastRun?.by).toBeNull();
    // Its outcome is the row's: the failed walk isn't hidden behind Sunday's.
    expect(row.lastRun?.outcome).toBe('failed');
    // The lane reads the same last run.
    const lane = await as.query(api.machineryRuns.lanes, { now: NOW });
    expect(cronOf(lane.weather.crons, WALK).lastRun?.id).toBe(afterLoad);
  });

  test('a press’s expected cost: the registry at one request’s weight, and the cold budget while a cold start may run', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    await seedRegistry(t, 'filter', 3_043);
    const cold = cronOf((await as.query(api.machineryWeather.page, { now: NOW })).crons, APPEND);
    // No row for yesterday: a cold start. A cold cell asks fourteen days plus today (weight 2.4),
    // but only while the run's cold budget lasts (Ma40): every cell's routine 1.2, plus what the
    // budget can add over it — half of it, since a cold request weighs two routine ones.
    expect(archiveRequestWeight(14)).toBeCloseTo(2.4);
    expect(cold.expectedWeighted).toBeCloseTo(3_043 * 1.2 + COLD_START_WEIGHTED_PER_RUN / 2);
    await seedYesterday(t, 'filter');
    const warm = cronOf((await as.query(api.machineryWeather.page, { now: NOW })).crons, APPEND);
    expect(archiveRequestWeight(3)).toBeCloseTo(1.2);
    expect(warm.expectedWeighted).toBeCloseTo(3_043 * 1.2);
    // Warm, but the last run left new cells for the next: the cold start isn't over.
    await seedRun(t, APPEND, { counts: { cells: 1_250, weighted: 30_000, coldDeferred: 1_793 } });
    const midway = cronOf((await as.query(api.machineryWeather.page, { now: NOW })).crons, APPEND);
    expect(midway.expectedWeighted).toBeCloseTo(3_043 * 1.2 + COLD_START_WEIGHTED_PER_RUN / 2);
    // A later run that left none, over fewer cells than the registry holds now: the walk added
    // cells since, and a new cell is asked cold.
    await seedRun(t, APPEND, {
      startedAt: NOW - DAY / 2,
      finishedAt: NOW - DAY / 2 + 30 * MINUTE,
      counts: { cells: 2_243, weighted: 26_916 },
    });
    const grown = cronOf((await as.query(api.machineryWeather.page, { now: NOW })).crons, APPEND);
    expect(grown.expectedWeighted).toBeCloseTo(3_043 * 1.2 + COLD_START_WEIGHTED_PER_RUN / 2);
    // Every registered cell seen by it: warm again.
    await seedRun(t, APPEND, {
      startedAt: NOW - DAY / 4,
      finishedAt: NOW - DAY / 4 + 30 * MINUTE,
      counts: { cells: 3_043, weighted: 36_516 },
    });
    const seen = cronOf((await as.query(api.machineryWeather.page, { now: NOW })).crons, APPEND);
    expect(seen.expectedWeighted).toBeCloseTo(3_043 * 1.2);
    // The bays: their last run's count of bays; hazard weather: its last run's weighted calls.
    await seedYesterday(t, 'browse');
    await seedRun(t, BAYS, { counts: { cells: 128, weighted: 1_536 } });
    const hz = await seedRun(t, HAZARD, { counts: { refreshed: 4, weighted: 48 } });
    await seedHeartbeat(t, HAZARD, { lastTickAt: NOW - 10 * MINUTE, lastRunId: hz });
    const view = await as.query(api.machineryWeather.page, { now: NOW });
    expect(cronOf(view.crons, BAYS).expectedWeighted).toBeCloseTo(128 * 1.2);
    expect(cronOf(view.crons, HAZARD).expectedWeighted).toBeCloseTo(4.8);
    // The repair is costed at 0: its own budget holds it under the repair line, so its press is
    // refused only once the meter is past that line (B07-2).
    expect(cronOf(view.crons, REPAIR).expectedWeighted).toBe(0);
  });

  test('the registry, the alerts and the failing work', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await seedRegistry(t, 'filter', 3_043);
    await t.run(async (ctx) => {
      const alert = (
        state: string,
        alertId: string,
        endsMs: number | undefined,
        fetchedAt: number,
      ) =>
        ctx.db.insert('weatherAlerts', {
          state,
          alertId,
          event: 'Winter Storm Warning',
          severity: 'Severe',
          zones: [],
          states: [state],
          fetchedAt,
          ...(endsMs !== undefined ? { endsMs } : {}),
        });
      await alert('VT', 'a1', NOW + 3_600_000, NOW - 4 * MINUTE);
      await alert('NH', 'a1', NOW + 3_600_000, NOW - 2 * MINUTE); // the same alert in two states
      await alert('ME', 'a2', undefined, NOW - 9 * MINUTE);
      await alert('NY', 'a3', NOW - MINUTE, NOW - 3 * MINUTE); // ended
      await ctx.db.insert('jobFailures', {
        job: 'weatherGaps',
        key: 'https://x.test/cell?token=s3cret',
        attempts: 2,
        errorClass: 'Error: GET https://api.open-meteo.com/v1/forecast?apikey=abc',
        firstFailedAt: NOW - DAY,
        lastFailedAt: NOW - 5 * MINUTE,
        parkedAt: NOW - 5 * MINUTE,
      });
      await ctx.db.insert('jobFailures', {
        job: 'nwsAlerts',
        key: 'ME',
        attempts: 1,
        errorClass: 'HTTP 503',
        firstFailedAt: NOW - MINUTE,
        lastFailedAt: NOW - MINUTE,
      });
      // Not a weather job: never listed.
      await ctx.db.insert('jobFailures', {
        job: 'seasonWatch',
        key: 'Clouds',
        attempts: 1,
        errorClass: 'TypeError',
        firstFailedAt: NOW,
        lastFailedAt: NOW,
      });
    });
    const view = await as.query(api.machineryWeather.page, { now: NOW });
    expect(view.registry.filter).toEqual({
      cells: 3_043,
      completedAt: NOW - 3 * DAY + 20 * MINUTE,
    });
    expect(view.registry.browse).toEqual({ cells: null, completedAt: null });
    // No NWS tick recorded: the newest row's fetch stands in, and how many answered can't be told.
    expect(view.alerts).toEqual({
      active: 2,
      states: ['ME', 'NH', 'NY', 'VT'],
      newestFetchedAt: NOW - 2 * MINUTE,
      checkedAt: NOW - 2 * MINUTE,
      statesAnswered: null,
      statesAsked: 5,
    });
    // Its tries spent (`parkedAt`), a key is parked: Weather reads *parked*, not only *retrying*.
    expect(view.failing.map((f) => [f.job, f.key, f.parked])).toEqual([
      ['nwsAlerts', 'ME', false],
      ['weatherGaps', 'https://x.test/cell', true],
    ]);
    // Each cron's work as the lane's `health` and Health count it: the parked apart from the failing,
    // and the season watch's own (never listed above) too, so a row reads as the lane does.
    expect(cronOf(view.crons, REPAIR).work).toEqual({
      failing: 0,
      parked: 1,
      capped: false,
      failingSince: null,
    });
    expect(cronOf(view.crons, NWS).work).toEqual({
      failing: 1,
      parked: 0,
      capped: false,
      failingSince: NOW - MINUTE,
    });
    expect(cronOf(view.crons, WATCH).work).toEqual({
      failing: 1,
      parked: 0,
      capped: false,
      failingSince: NOW,
    });
    expect(cronOf(view.crons, HAZARD).work).toEqual({
      failing: 0,
      parked: 0,
      capped: false,
      failingSince: null,
    });
    // Mutation-checked: dropping `redactSample` from `failingViewOf` lets both through.
    const said = JSON.stringify(view.failing);
    expect(said).not.toMatch(/s3cret|apikey|token=|\?/);
    expect(view.failing[1]?.errorClass).toBe('Error: GET https://api.open-meteo.com/v1/forecast');
  });

  test('the outlook: the fixed-time crons still due today, from what each last cost', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    await seedRun(t, APPEND, {
      chain: { open: 0, steps: 77, progressAt: NOW - DAY + HOUR(1), lines: 9 },
      counts: { weighted: 36_516 },
    });
    await seedRun(t, BAYS, {
      chain: { open: 0, steps: 4, progressAt: NOW - DAY, lines: 3 },
      counts: { weighted: 1_536 },
    });
    // The repair has never counted weighted calls; hazard weather is an interval cron (no phase).
    await seedRun(t, REPAIR, { chain: { open: 0, steps: 2, progressAt: NOW - DAY, lines: 3 } });
    const hz = await seedRun(t, HAZARD, { counts: { weighted: 48 } });
    await seedHeartbeat(t, HAZARD, { lastTickAt: NOW - MINUTE, lastRunId: hz });
    const at5 = await as.query(api.machineryWeather.page, { now: NOW });
    expect(at5.dueToday?.jobs).toEqual([APPEND, BAYS]);
    expect(at5.dueToday?.weighted).toBeCloseTo(3_651.6 + 153.6);
    // At 07:10 UTC the filter append's time has passed; only the bays' is ahead.
    vi.setSystemTime(NOW + 2 * HOUR(1) + 10 * MINUTE);
    const at710 = await as.query(api.machineryWeather.page, {
      now: NOW + 2 * HOUR(1) + 10 * MINUTE,
    });
    expect(at710.dueToday?.jobs).toEqual([BAYS]);
    // Out of season the archive crons spend nothing: no outlook.
    vi.setSystemTime(NOW);
    await t.run(async (ctx) => {
      const row = await ctx.db.query('imageryIngestSeasons').first();
      if (row) await ctx.db.patch(row._id, { closesOn: '2026-12-01' });
    });
    expect((await as.query(api.machineryWeather.page, { now: NOW })).dueToday).toBeNull();
  });

  test('at its worst it fits the transaction limits: seven runs with every cause, 500 alerts, 80 failing keys', async () => {
    const t = harness();
    const { as, id: presser } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    await seedRegistry(t, 'filter', 3_043);
    await seedRegistry(t, 'browse', 9_000);
    const causes = (
      [
        'timeout',
        'rateLimit',
        'serverError',
        'refused',
        'unreachable',
        'badAnswer',
        'emptyAnswer',
        'writeFailed',
        'other',
      ] as const
    ).map((cause) => ({
      cause,
      count: 40,
      sampleKey: `cell-${cause}-${'k'.repeat(100)}`,
      sampleText: 'x'.repeat(300),
      sampleAt: NOW - MINUTE,
    }));
    const counts = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`count${i}`, i]));
    for (const job of WEATHER_PAGE_JOBS) {
      for (let i = 0; i < OPEN_RUN_SCAN; i++) {
        // Every row a busy-skip but the oldest: the scan reads all 24.
        await seedRun(t, job, {
          startedAt: NOW - HOUR(1) + i,
          finishedAt: NOW - HOUR(1) + i,
          trigger: 'manual',
          byUserId: presser,
          detail: 'd'.repeat(1_000),
          error: 'e'.repeat(500),
          counts,
          causes,
          ...(i === 0
            ? { chain: { open: 1, steps: 70, progressAt: NOW - MINUTE, lines: 300 } }
            : {}),
        });
      }
      const newest = await t.run((ctx) =>
        ctx.db
          .query('cronRuns')
          .withIndex('by_job_started', (q) => q.eq('job', job))
          .order('desc')
          .first(),
      );
      await seedHeartbeat(t, job, {
        lastTickAt: NOW - MINUTE,
        lastOutcome: 'worked',
        ...(newest ? { lastRunId: newest._id } : {}),
      });
    }
    await t.run(async (ctx) => {
      for (let i = 0; i < ALERTS_READ_MAX + 20; i++) {
        await ctx.db.insert('weatherAlerts', {
          state: ['VT', 'NH', 'ME', 'NY', 'MA'][i % 5] as string,
          alertId: `alert-${i}`,
          event: 'Winter Weather Advisory',
          headline: 'h'.repeat(400),
          severity: 'Moderate',
          areaDesc: 'a'.repeat(400),
          zones: Array.from({ length: 20 }, (_, z) => `VTZ0${z}`),
          states: ['VT'],
          fetchedAt: NOW - i,
        });
      }
      for (const job of WEATHER_FAILING_JOBS) {
        for (let i = 0; i < FAILING_PER_JOB + 5; i++) {
          await ctx.db.insert('jobFailures', {
            job,
            key: `${job}-${i}`,
            attempts: 3,
            errorClass: 'TypeError',
            firstFailedAt: NOW - DAY,
            lastFailedAt: NOW - i * MINUTE,
          });
        }
      }
    });
    const view = await as.query(api.machineryWeather.page, { now: NOW });
    expect(view.failing).toHaveLength(WEATHER_FAILING_JOBS.length * FAILING_PER_JOB);
    for (const job of WEATHER_CHAINED) {
      const row = cronOf(view.crons, job);
      expect(row.openRun?.chain?.steps).toBe(70);
      expect(row.lastRun?.causes).toHaveLength(9);
    }
    const cost = await measured(as, api.machineryWeather.page as never, { now: NOW });
    // Seven heartbeats, seven last runs, four chained scans of 3 then 24, the season, two registry
    // rows, two cold-start probes, 500 alerts, 80 failing keys, the pressers' profiles, and the
    // crons' work counted as the lane counts it (five failing jobs, ≤ 21 parked and ≤ 21 failing each).
    expect(cost.documentsRead).toBeLessThan(1_000);
    expect(cost.documentsRead).toBeGreaterThan(ALERTS_READ_MAX);
  });
});

describe('the NWS alerts, from the cron’s own record', () => {
  const alertsAt = async (as: Awaited<ReturnType<typeof seedPerson>>['as']) =>
    (await as.query(api.machineryWeather.page, { now: NOW })).alerts;

  test('every state answered with no alerts: checked, zero active, five of five (no row stored)', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await seedHeartbeat(t, NWS, { lastTickAt: NOW - 3 * MINUTE, lastOutcome: 'ok' });
    expect(await alertsAt(as)).toMatchObject({
      active: 0,
      states: [],
      newestFetchedAt: null,
      checkedAt: NOW - 3 * MINUTE,
      statesAnswered: 5,
      statesAsked: 5,
    });
  });

  test('a tick with a state that didn’t answer: its run counts the states refreshed', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    const id = await seedRun(t, NWS, {
      startedAt: NOW - 4 * MINUTE,
      finishedAt: NOW - 4 * MINUTE + 5_000,
      counts: { states: 4, statesFailed: 1, active: 0 },
    });
    await seedHeartbeat(t, NWS, {
      lastTickAt: NOW - 4 * MINUTE,
      lastOutcome: 'worked',
      lastRunId: id,
    });
    expect(await alertsAt(as)).toMatchObject({ checkedAt: NOW - 4 * MINUTE, statesAnswered: 4 });
    // A full outage: none refreshed, still checked (the tick ran through).
    await t.run((ctx) => ctx.db.patch(id, { counts: { states: 0, statesFailed: 5 } }));
    expect(await alertsAt(as)).toMatchObject({ statesAnswered: 0, statesAsked: 5 });
    // …which reads failed now (B01-8d-1): it asked every state all the same.
    await t.run((ctx) => ctx.db.patch(id, { outcome: 'failed' }));
    await seedHeartbeat(t, NWS, { lastOutcome: 'failed' });
    expect(await alertsAt(as)).toMatchObject({
      checkedAt: NOW - 4 * MINUTE,
      statesAnswered: 0,
      statesAsked: 5,
    });
  });

  test('a tick that threw: when the states were asked falls back to the newest row, answered unknown', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await seedHeartbeat(t, NWS, { lastTickAt: NOW - MINUTE, lastOutcome: 'failed' });
    expect(await alertsAt(as)).toMatchObject({ checkedAt: null, statesAnswered: null });
  });
});

// ── The meter ──────────────────────────────────────────────────────────────────────────────────

describe('the meter', () => {
  test('today is one document; a day with no row reads 0 and 0', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    expect(await as.query(api.machineryWeather.meterToday, { now: NOW })).toEqual({
      utcDayMs: TODAY,
      calls: 0,
      weighted: 0,
    });
    for (let d = 0; d <= 40; d++) await seedMeter(t, TODAY - d * DAY, 1_000 + d, 10 + d);
    expect(await as.query(api.machineryWeather.meterToday, { now: NOW })).toEqual({
      utcDayMs: TODAY,
      calls: 10,
      weighted: 1_000,
    });
    // The caller's profile (the gate) and today's row, nothing else. Mutation-checked: a range in
    // place of `eq(dayMs)` reads the other 40 days too.
    expect(
      (await measured(as, api.machineryWeather.meterToday as never, { now: NOW })).documentsRead,
    ).toBe(2);
  });

  test('history: the 30 days before today, oldest first, with yesterday and the week’s peak', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    expect(await as.query(api.machineryWeather.meterHistory, { now: NOW })).toEqual({
      yesterday: null,
      peak7: null,
      days: [],
    });
    await seedMeter(t, TODAY, 9_999); // today: never in the history
    await seedMeter(t, TODAY - DAY, 4_410);
    await seedMeter(t, TODAY - 3 * DAY, 4_520);
    await seedMeter(t, TODAY - 8 * DAY, 8_000); // past the week: not its peak
    await seedMeter(t, TODAY - 30 * DAY, 100);
    await seedMeter(t, TODAY - 31 * DAY, 50_000); // past the 30 days
    const h = await as.query(api.machineryWeather.meterHistory, { now: NOW });
    expect(h).toEqual({
      yesterday: 4_410,
      peak7: 4_520,
      days: [
        { utcDayMs: TODAY - 30 * DAY, weighted: 100 },
        { utcDayMs: TODAY - 8 * DAY, weighted: 8_000 },
        { utcDayMs: TODAY - 3 * DAY, weighted: 4_520 },
        { utcDayMs: TODAY - DAY, weighted: 4_410 },
      ],
    });
    // The page sends the UTC day itself (it holds all day); any instant of that day reads the same.
    expect(await as.query(api.machineryWeather.meterHistory, { now: TODAY })).toEqual(h);
    // A gap in the week: no yesterday, the peak from what is there.
    const t2 = harness();
    const { as: as2 } = await seedPerson(t2, 'admin', 'admin');
    await seedMeter(t2, TODAY - 2 * DAY, 300);
    expect(await as2.query(api.machineryWeather.meterHistory, { now: NOW })).toMatchObject({
      yesterday: null,
      peak7: 300,
    });
  });
});

// ── The writes ─────────────────────────────────────────────────────────────────────────────────

/** The dispatcher calls scheduled so far: their job, trigger and presser. */
async function scheduledTicks(t: T) {
  const rows = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
  return rows
    .filter((r) => r.name.includes('tickAction'))
    .map((r) => r.args[0] as { job: string; trigger: string; byUserId?: string });
}

describe('runNow', () => {
  test('a press: one audit row with the job and the presser, the dispatcher with trigger manual', async () => {
    const t = harness();
    const { as, id } = await seedPerson(t, 'admin', 'admin');
    const { actionId } = await as.mutation(api.machineryWeather.runNow, { job: NWS });
    const row = await t.run((ctx) => ctx.db.get(actionId));
    expect(row).toMatchObject({
      actorId: id,
      action: 'run_cron',
      targetType: 'cronJob',
      targetId: NWS,
      reason: 'Ran Refresh nws alerts now',
      metadata: { job: NWS, trigger: 'manual', meterWeighted: 0 },
    });
    expect(await scheduledTicks(t)).toEqual([{ job: NWS, trigger: 'manual', byUserId: id }]);
  });

  test('in season, the filter append runs; a second press mid-run is refused busy', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    await seedRegistry(t, 'filter', 3_043);
    await seedYesterday(t, 'filter');
    await seedMeter(t, TODAY, 1_000);
    const { actionId } = await as.mutation(api.machineryWeather.runNow, { job: APPEND });
    expect((await t.run((ctx) => ctx.db.get(actionId)))?.metadata).toMatchObject({
      meterWeighted: 1_000,
      expectedWeighted: expect.closeTo(3_651.6, 1),
    });
    // The dispatcher opened the chain (as `openRun` would): a press now is refused, nothing written.
    await seedOpenChain(t, APPEND, MINUTE);
    await expect(as.mutation(api.machineryWeather.runNow, { job: APPEND })).rejects.toThrow(
      RUN_NOW_BUSY,
    );
    expect(await t.run((ctx) => ctx.db.query('moderationActions').collect())).toHaveLength(1);
    expect(await scheduledTicks(t)).toHaveLength(1);
  });

  test('the season shut refuses the archive crons, never the others', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    for (const job of WEATHER_SEASON_GATED.filter((j) => j !== REPAIR_GAPS_JOB)) {
      await expect(as.mutation(api.machineryWeather.runNow, { job })).rejects.toThrow(
        ARCHIVE_SEASON_SHUT,
      );
    }
    await expect(as.mutation(api.machineryWeather.repairGapsNow, {})).rejects.toThrow(
      ARCHIVE_SEASON_SHUT,
    );
    await expect(as.mutation(api.machineryWeather.runNow, { job: HAZARD })).resolves.toHaveProperty(
      'actionId',
    );
  });

  test('a press that would pass the 6,000 repair line is refused in words, with the numbers and why (B07-2)', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    await seedRegistry(t, 'filter', 3_043);
    await seedYesterday(t, 'filter');
    // Under D158's 7,000 with room to spare (2,500 + 3,652 = 6,152), but past the line runs by hand
    // stop at: the last 1,000 is people's own weather.
    await seedMeter(t, TODAY, 2_500);
    const said =
      'Open-Meteo has counted 2,500 weighted calls today, and this run would add about 3,652. Runs by hand stop at 6,000 of the 7,000 a day we try to stay under, so the last 1,000 is left for people looking up weather.';
    await expect(as.mutation(api.machineryWeather.runNow, { job: APPEND })).rejects.toThrow(said);
    // The page draws the same sentence from its two reads (the tooltip's rule).
    const page = await as.query(api.machineryWeather.page, { now: NOW });
    const today = await as.query(api.machineryWeather.meterToday, { now: NOW });
    const row = cronOf(page.crons, APPEND);
    expect(row.runNowRefusal ?? meterRunRefusal(today.weighted, row.expectedWeighted)).toBe(said);
    // Hazard weather's few calls still pass; NWS spends none, so even a spent day lets it run.
    await expect(as.mutation(api.machineryWeather.runNow, { job: HAZARD })).resolves.toBeDefined();
    await t.run(async (ctx) => {
      const m = await ctx.db.query('externalApiCalls').first();
      if (m) await ctx.db.patch(m._id, { weightedCalls: 6_400 });
    });
    await expect(as.mutation(api.machineryWeather.runNow, { job: HAZARD })).rejects.toThrow(
      'Open-Meteo has already counted 6,400 weighted calls today. Runs by hand stop at 6,000',
    );
    await expect(as.mutation(api.machineryWeather.runNow, { job: NWS })).resolves.toBeDefined();
  });

  test('repairGapsNow refuses an admin without expensive runs; runNow never asks for it (D426)', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'plain', 'admin', false);
    await openSeason(t);
    await expect(as.mutation(api.machineryWeather.repairGapsNow, {})).rejects.toThrow(
      EXPENSIVE_RUN_REFUSAL,
    );
    expect(await t.run((ctx) => ctx.db.query('moderationActions').collect())).toEqual([]);
    expect(await scheduledTicks(t)).toEqual([]);
    // *Run now* on the repair itself is the same press, refused the same way.
    await expect(
      as.mutation(api.machineryWeather.runNow, { job: REPAIR_GAPS_JOB }),
    ).rejects.toThrow(EXPENSIVE_RUN_REFUSAL);
    expect(await scheduledTicks(t)).toEqual([]);
    // *Run now* on any other cron stays under the meter's guard alone.
    await expect(as.mutation(api.machineryWeather.runNow, { job: NWS })).resolves.toBeDefined();
  });

  test('repairGapsNow: held to the repair line at a cost of 0, its own budget the rest; busy refuses too', async () => {
    const t = harness();
    const { as, id } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    // Past the line: the repair would spend nothing on partial days, and its holes would take
    // people's room, so the press is refused in the same words as any other (B07-2).
    await seedMeter(t, TODAY, 6_250);
    const past =
      'Open-Meteo has already counted 6,250 weighted calls today. Runs by hand stop at 6,000 of the 7,000 a day we try to stay under, so the last 1,000 is left for people looking up weather.';
    await expect(as.mutation(api.machineryWeather.repairGapsNow, {})).rejects.toThrow(past);
    await expect(
      as.mutation(api.machineryWeather.runNow, { job: REPAIR_GAPS_JOB }),
    ).rejects.toThrow(past);
    const page = await as.query(api.machineryWeather.page, { now: NOW });
    const today = await as.query(api.machineryWeather.meterToday, { now: NOW });
    expect(meterRunRefusal(today.weighted, cronOf(page.crons, REPAIR).expectedWeighted)).toBe(past);
    expect(await scheduledTicks(t)).toEqual([]);
    // At the line exactly it runs: its own budget then spends nothing past it.
    await t.run(async (ctx) => {
      const m = await ctx.db.query('externalApiCalls').first();
      if (m) await ctx.db.patch(m._id, { weightedCalls: 6_000 });
    });
    const { actionId } = await as.mutation(api.machineryWeather.repairGapsNow, {});
    expect(await t.run((ctx) => ctx.db.get(actionId))).toMatchObject({
      action: 'run_cron',
      targetType: 'cronJob',
      targetId: REPAIR,
      actorId: id,
    });
    expect(await scheduledTicks(t)).toEqual([{ job: REPAIR, trigger: 'manual', byUserId: id }]);
    await seedOpenChain(t, REPAIR, MINUTE);
    await expect(as.mutation(api.machineryWeather.repairGapsNow, {})).rejects.toThrow(RUN_NOW_BUSY);
  });

  test('the page’s refusal and the press agree at the same now, cron by cron', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    await seedOpenChain(t, BAYS, MINUTE);
    await seedOpenChain(t, REPAIR, CRON_KILLED_AFTER_MS + MINUTE);
    await seedHeartbeat(t, HAZARD, { runningSince: NOW - MINUTE });
    const page = await as.query(api.machineryWeather.page, { now: NOW });
    for (const job of WEATHER_RUNNABLE) {
      const said = cronOf(page.crons, job).runNowRefusal;
      const pressed = as.mutation(api.machineryWeather.runNow, { job });
      if (said === null) await expect(pressed).resolves.toHaveProperty('actionId');
      else await expect(pressed).rejects.toThrow(said);
    }
  });
});

describe('runNow near a fixed time (Ma51)', () => {
  // The filter append runs at 07:00 UTC, the bays' at 07:15, the gap repair at 10:00.
  const at = (h: number, m: number) => TODAY + h * 3_600_000 + m * MINUTE;
  const press = (
    as: Awaited<ReturnType<typeof seedPerson>>['as'],
    job: (typeof WEATHER_RUNNABLE)[number],
  ) => as.mutation(api.machineryWeather.runNow, { job });
  const ready = async (t: ReturnType<typeof harness>) => {
    await openSeason(t);
    await seedRegistry(t, 'filter', 3_043);
    await seedYesterday(t, 'filter');
  };

  test.each([
    [31, null],
    [30, RUN_NOW_DUE_SOON],
    [29, RUN_NOW_DUE_SOON],
  ] as const)('%i minutes before 07:00 the append’s press is %s', async (before, said) => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await ready(t);
    vi.setSystemTime(at(7, 0) - before * MINUTE);
    if (said === null) await expect(press(as, APPEND)).resolves.toHaveProperty('actionId');
    else await expect(press(as, APPEND)).rejects.toThrow(said);
    // A refused press writes nothing and schedules nothing.
    expect(await scheduledTicks(t)).toHaveLength(said === null ? 1 : 0);
  });

  test('just after the time, the next is tomorrow’s: the press runs', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await ready(t);
    vi.setSystemTime(at(7, 0) + 30_000);
    await expect(press(as, APPEND)).resolves.toHaveProperty('actionId');
  });

  test('an interval job is never refused for the time; each job reads its own fixed time', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await ready(t);
    // 06:40: the filter append is 20 minutes off, the bays' 35. (The harness's clock only moves
    // forward, so the presses go in time order.)
    vi.setSystemTime(at(6, 40));
    await expect(press(as, APPEND)).rejects.toThrow(RUN_NOW_DUE_SOON);
    await expect(press(as, BAYS)).resolves.toBeDefined();
    vi.setSystemTime(at(6, 59));
    await expect(press(as, HAZARD)).resolves.toBeDefined();
    await expect(press(as, NWS)).resolves.toBeDefined();
  });

  test('Repair gaps now follows the repair’s own fixed time', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    vi.setSystemTime(at(9, 29));
    await expect(as.mutation(api.machineryWeather.repairGapsNow, {})).resolves.toHaveProperty(
      'actionId',
    );
    vi.setSystemTime(at(9, 30));
    await expect(as.mutation(api.machineryWeather.repairGapsNow, {})).rejects.toThrow(
      RUN_NOW_DUE_SOON,
    );
  });

  test('the page says it at its read’s clock; the press is judged at the server’s, exactly', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await ready(t);
    // Read at 06:40 (the ten-minute clock's floor) the page refuses the append, not the bays.
    vi.setSystemTime(at(6, 45));
    const page = await as.query(api.machineryWeather.page, { now: at(6, 40) });
    expect(cronOf(page.crons, APPEND).runNowRefusal).toBe(RUN_NOW_DUE_SOON);
    expect(cronOf(page.crons, APPEND).expectedWeighted).toBeNull();
    expect(cronOf(page.crons, BAYS).runNowRefusal).toBeNull();
    expect(cronOf(page.crons, HAZARD).runNowRefusal).toBeNull();
    // The floor lags: at 06:49 the page last read 06:40 and draws the bays pressable, but the
    // bays' 07:15 is 26 minutes off, so the press is refused (a toast).
    vi.setSystemTime(at(6, 49));
    expect(
      cronOf((await as.query(api.machineryWeather.page, { now: at(6, 40) })).crons, BAYS)
        .runNowRefusal,
    ).toBeNull();
    await expect(press(as, BAYS)).rejects.toThrow(RUN_NOW_DUE_SOON);
  });
});

// ── The lane, and one rule everywhere ──────────────────────────────────────────────────────────

describe('the Weather lane', () => {
  test('the lane, each row and core’s rule agree at the same now', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    const ok = await seedRun(t, NWS, { counts: { active: 2 } });
    await seedHeartbeat(t, NWS, { lastTickAt: NOW - MINUTE, lastOutcome: 'worked', lastRunId: ok });
    await seedOpenChain(t, APPEND, 2 * MINUTE);
    for (const dt of [0, CHAIN_QUIET_MS, CRON_KILLED_AFTER_MS, 3 * HOUR(1)]) {
      const now = NOW + dt;
      vi.setSystemTime(now);
      const lane = (await as.query(api.machineryRuns.lanes, { now })).weather;
      const page = await as.query(api.machineryWeather.page, { now });
      // Each row's word, and the lane's own crons re-read on the web's clock to the same words.
      const words = page.crons.map((c) => wordOf(c, now));
      expect(lane.crons.map((c) => wordOf(c, now))).toEqual(words);
      // The lane's verdict is the worst of them (no work owned here).
      const worst = [...words].sort((x, y) => HEALTH_WORDS.indexOf(x) - HEALTH_WORDS.indexOf(y))[0];
      expect(lane.health?.word).toBe(worst);
      // The append's chain: running, then quiet (late), then stopped — a run cut off, retrying
      // (amber), as it stays (Ma93).
      const appendWord = words[WEATHER_PAGE_JOBS.indexOf(APPEND)];
      expect(appendWord).toBe(dt === 0 ? 'running' : dt === CHAIN_QUIET_MS ? 'late' : 'retrying');
      const append = cronOf(page.crons, APPEND);
      // Health's summary reads the append's open chain at the same now as the lane does.
      const summary = await as.query(api.machineryHealth.summary, { now });
      const healthAppend = summary.crons.find((c) => c.job === APPEND);
      expect(cronOpenRunAt(healthAppend?.openRun ?? null, now)).toEqual(
        cronOpenRunAt(append.openRun, now),
      );
      expect(healthAppend?.verdict.word).toBe(appendWord);
    }
  });

  test('a dead chain reads cut off and retrying everywhere, before and after the sweep closes it (Ma93)', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    const id = await seedOpenChain(t, APPEND, CRON_KILLED_AFTER_MS + MINUTE);
    const words = async () => {
      const lane = (await as.query(api.machineryRuns.lanes, { now: NOW })).weather;
      const page = await as.query(api.machineryWeather.page, { now: NOW });
      const summary = await as.query(api.machineryHealth.summary, { now: NOW });
      return {
        page: wordOf(cronOf(page.crons, APPEND), NOW),
        lane: wordOf(cronOf(lane.crons, APPEND), NOW),
        health: summary.crons.find((c) => c.job === APPEND)?.verdict.word,
        counts: summary.counts,
      };
    };
    const before = await words();
    expect(before).toMatchObject({ page: 'retrying', lane: 'retrying', health: 'retrying' });
    expect(before.counts.needsHand).toBe(0);
    // The daily sweep (scheduled by prune's own tick) closes it killed; every surface reads the same.
    await t.mutation(internal.cronRuns.sweepStoppedChains, {});
    const run = await t.run((ctx) => ctx.db.get(id));
    expect(run?.outcome).toBe('killed');
    expect(run?.chain?.open).toBe(0);
    expect(await words()).toEqual(before);
  });

  test('three dead chains in a row read cut off, red, everywhere', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    for (const daysAgo of [3, 2]) {
      await seedRun(t, APPEND, {
        startedAt: NOW - daysAgo * DAY,
        finishedAt: NOW - daysAgo * DAY + HOUR(1),
        outcome: 'killed',
        chain: { open: 0, steps: 4, progressAt: NOW - daysAgo * DAY + HOUR(1), lines: 2 },
      });
    }
    await seedOpenChain(t, APPEND, CRON_KILLED_AFTER_MS + MINUTE);
    const page = await as.query(api.machineryWeather.page, { now: NOW });
    const lane = (await as.query(api.machineryRuns.lanes, { now: NOW })).weather;
    const summary = await as.query(api.machineryHealth.summary, { now: NOW });
    expect(wordOf(cronOf(page.crons, APPEND), NOW)).toBe('cutOff');
    expect(wordOf(cronOf(lane.crons, APPEND), NOW)).toBe('cutOff');
    expect(summary.crons.find((c) => c.job === APPEND)?.verdict).toEqual({
      word: 'cutOff',
      tone: 'red',
    });
    expect(summary.counts.needsHand).toBeGreaterThanOrEqual(1);
  });

  test('out of season, a quiet lane reads the season shut; a failure still says so', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    const ok = await seedRun(t, NWS);
    await seedHeartbeat(t, NWS, { lastTickAt: NOW - MINUTE, lastOutcome: 'ok', lastRunId: ok });
    // The web draws a quiet lane with the gate shut as the season shut; the rule's own word is ok.
    expect((await as.query(api.machineryRuns.lanes, { now: NOW })).weather).toMatchObject({
      seasonOpen: false,
      health: { word: 'ok', tone: 'ok' },
    });
    const bad = await seedRun(t, HAZARD, { outcome: 'failed', error: 'HTTP 503' });
    await seedHeartbeat(t, HAZARD, {
      lastTickAt: NOW - MINUTE,
      lastOutcome: 'failed',
      lastRunId: bad,
    });
    // A first failure retries on its own, in any season (D356).
    expect((await as.query(api.machineryRuns.lanes, { now: NOW })).weather.health?.word).toBe(
      'retrying',
    );
  });

  test('the lane is small: under 60 documents with every cron recorded', async () => {
    const t = harness();
    const { as } = await seedPerson(t, 'admin', 'admin');
    await openSeason(t);
    for (const job of WEATHER_PAGE_JOBS) {
      for (let i = 0; i < 3; i++) {
        await seedRun(t, job, {
          startedAt: NOW - DAY + i,
          chain: { open: 0, steps: 3, progressAt: NOW - DAY + i, lines: 3 },
        });
      }
      const id = await seedRun(t, job, { startedAt: NOW - MINUTE });
      await seedHeartbeat(t, job, { lastTickAt: NOW - MINUTE, lastRunId: id });
    }
    const cost = await measured(as, api.machineryRuns.lanes as never, { now: NOW });
    expect(cost.documentsRead).toBeLessThan(60);
  });
});

function HOUR(n: number) {
  return n * 3_600_000;
}
