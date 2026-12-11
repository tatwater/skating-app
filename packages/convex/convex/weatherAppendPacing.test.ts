/**
 * **The filter append's pacing and its deadline** (Ma40, Ma47, Ma35, Ma3): a cold cell asked only
 * while the run's cold budget lasts and the rest the next day, reaching back as far; the next batch
 * paced by this one's weight; a batch that runs its budget ending where it got to; each request
 * with a deadline and one retry; and a provider gone quiet ending the run, recorded.
 */

import { appendPauseMs, COLD_START_WEIGHTED_PER_RUN } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { UNANSWERED_HARD_STOP, UNANSWERED_TO_STOP } from './lib/openMeteo';
import schema from './schema';
import {
  APPEND_BATCH_BUDGET_MS,
  APPEND_PAST_DAYS,
  ARCHIVE_FETCH_TIMEOUT_MS,
  CELL_BATCH_SIZE,
  SEASON_OPEN_PAST_DAYS,
} from './weatherArchive';

const knob = vi.hoisted(() => ({
  /** When set, the run's cold budget in weighted calls — so a test needs a few cells, not 1,250. */
  coldBudget: null as number | null,
}));

vi.mock('@skating/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@skating/core')>();
  return {
    ...core,
    coldFits: (spent: number, weight: number, budget?: number) =>
      core.coldFits(spent, weight, knob.coldBudget ?? budget),
  };
});

const modules = import.meta.glob('./**/*.*s');
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** 07:00 UTC on 20 January 2026: the filter append's hour. */
const T0 = Date.UTC(2026, 0, 20, 7);
const dayOf = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS;
const APPEND = 'append daily weather archive';

beforeEach(() => {
  knob.coldBudget = null;
  vi.useFakeTimers({ now: T0 });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const cellKey = (i: number) => `c${String(i).padStart(3, '0')}`;
const latOf = (i: number) => 40 + i / 1000;
const indexOf = (url: string) =>
  Math.round((Number(new URL(url).searchParams.get('latitude')) - 40) * 1000);
const pastDaysOf = (url: string) => Number(new URL(url).searchParams.get('past_days'));

async function seedCells(t: T, n: number) {
  await t.run(async (ctx) => {
    for (let i = 0; i < n; i++) {
      await ctx.db.insert('weatherCells', {
        cellKey: cellKey(i),
        tier: 'filter',
        lat: latOf(i),
        lng: -72,
        bodyCount: 1,
        runId: 'seed',
        updatedAt: 0,
      });
    }
  });
}

/** Yesterday, complete, for cell `i`: a warm cell. */
async function seedWarm(t: T, i: number) {
  const day = dayOf(Date.now()) - DAY_MS;
  await t.run((ctx) =>
    ctx.db.insert('weatherDays', {
      cellKey: cellKey(i),
      tier: 'filter',
      dayMs: day,
      localDate: new Date(day).toISOString().slice(0, 10),
      source: 'forecast',
      fetchedAt: day + 2 * DAY_MS,
      utcOffsetSeconds: 0,
      hours: 24,
    }),
  );
}

/** Open-Meteo's answer: `past_days` past dates and today, 24 hours each (UTC), as of now. */
function answer(url: string): Response {
  const past = pastDaysOf(url);
  const today = dayOf(Date.now());
  const time: number[] = [];
  for (let d = past; d >= 0; d--) {
    for (let h = 0; h < 24; h++) time.push((today - d * DAY_MS + h * HOUR_MS) / 1000);
  }
  const fill = (x: number) => new Array(time.length).fill(x);
  return new Response(
    JSON.stringify({
      timezone: 'UTC',
      utc_offset_seconds: 0,
      hourly: {
        time,
        temperature_2m: fill(-5),
        precipitation: fill(0),
        rain: fill(0),
        snowfall: fill(0),
        snow_depth: fill(0),
        wind_speed_10m: fill(3),
        wind_gusts_10m: fill(5),
        wind_direction_10m: fill(300),
        cloud_cover: fill(50),
        sunshine_duration: fill(0),
        shortwave_radiation: fill(0),
        weather_code: fill(0),
      },
    }),
    { status: 200 },
  );
}

const timeoutError = () =>
  Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });

type Script = (url: string, n: number) => Response | Error;

/** Stub `fetch`: `script` answers each request (its cell's `n`th ask), or the real answer. */
function stand(script: Script = (url) => answer(url)) {
  const calls: { url: string; signal: AbortSignal | undefined }[] = [];
  const asks = new Map<number, number>();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, signal: init?.signal ?? undefined });
      const i = indexOf(url);
      const n = (asks.get(i) ?? 0) + 1;
      asks.set(i, n);
      const out = script(url, n);
      if (out instanceof Error) throw out;
      return out;
    }),
  );
  return calls;
}

const daysOf = (t: T, i: number) =>
  t.run(async (ctx) =>
    (
      await ctx.db
        .query('weatherDays')
        .withIndex('by_cell_day', (q) => q.eq('cellKey', cellKey(i)))
        .collect()
    ).filter((d) => d.missing !== true),
  );
const pending = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query('_scheduled_functions').collect()).filter(
      (j) => j.name.includes('refreshTierDays') && j.state.kind === 'pending',
    ),
  );

describe('the cold budget (Ma40)', () => {
  test('cold cells past the budget are not asked today; tomorrow they reach back as far as the first', async () => {
    const t = harness();
    await seedCells(t, 3);
    const day1 = dayOf(Date.now());
    // Last season's digest on a cell that will wait: it must not outlive the wait.
    await t.run((ctx) =>
      ctx.db.insert('weatherCellDigests', {
        cellKey: cellKey(1),
        lat: 44,
        lng: -72,
        asOfDayMs: day1 - 250 * DAY_MS,
        daysKnown: 30,
        chains: [],
        nightsBelow32F: 20,
        nightsBelow20F: 10,
        nightsBelow10F: 5,
        nightsBelow0F: 1,
        updatedAt: day1 - 250 * DAY_MS,
      }),
    );
    const calls = stand();
    // Room for one cold request (2.4) in what is left of the budget.
    await t.action(internal.weatherArchive.refreshTierDays, {
      tier: 'filter',
      pastDays: APPEND_PAST_DAYS,
      cold: { spent: COLD_START_WEIGHTED_PER_RUN - 2.4 },
    });
    expect(calls.map((c) => [indexOf(c.url), pastDaysOf(c.url)])).toEqual([
      [0, SEASON_OPEN_PAST_DAYS],
    ]);
    const first = await daysOf(t, 0);
    expect(Math.min(...first.map((d) => d.dayMs))).toBe(day1 - SEASON_OPEN_PAST_DAYS * DAY_MS);
    // Nothing written for the cells left: they are still cold tomorrow.
    expect(await daysOf(t, 1)).toHaveLength(0);
    expect(await daysOf(t, 2)).toHaveLength(0);
    expect(await pending(t)).toHaveLength(0);
    // Its digest rebuilt all the same: from no complete day, cleared.
    const digest = await t.run((ctx) =>
      ctx.db
        .query('weatherCellDigests')
        .withIndex('by_key', (q) => q.eq('cellKey', cellKey(1)))
        .first(),
    );
    expect(digest).toBeNull();

    // The next day's run: the warm cell's routine three days; each cold cell back to the oldest day
    // the tier holds — fifteen days now, so it holds what the first cell does.
    vi.setSystemTime(T0 + DAY_MS);
    calls.length = 0;
    await t.action(internal.weatherArchive.refreshTierDays, {
      tier: 'filter',
      pastDays: APPEND_PAST_DAYS,
      cold: { spent: 0 },
    });
    expect(calls.map((c) => [indexOf(c.url), pastDaysOf(c.url)])).toEqual([
      [0, APPEND_PAST_DAYS],
      [1, SEASON_OPEN_PAST_DAYS + 1],
      [2, SEASON_OPEN_PAST_DAYS + 1],
    ]);
    for (const i of [1, 2]) {
      const days = await daysOf(t, i);
      expect(Math.min(...days.map((d) => d.dayMs))).toBe(day1 - SEASON_OPEN_PAST_DAYS * DAY_MS);
    }
  });

  test('a cold cell’s retry is charged to the budget, and asked only while the budget holds it (Ma40)', async () => {
    const t = harness();
    await seedCells(t, 3);
    // Cell 0's first ask answers 503, its retry answers.
    const calls = stand((url, n) =>
      indexOf(url) === 0 && n === 1 ? new Response('down', { status: 503 }) : answer(url),
    );
    // Room for two cold requests: cell 0 and its retry spend it, so cells 1 and 2 wait.
    await t.action(internal.weatherArchive.refreshTierDays, {
      tier: 'filter',
      pastDays: APPEND_PAST_DAYS,
      cold: { spent: COLD_START_WEIGHTED_PER_RUN - 4.8 },
    });
    expect(calls.map((c) => indexOf(c.url))).toEqual([0, 0]);
    expect(await daysOf(t, 1)).toHaveLength(0);
  });

  test('with room for one cold request, a failed one is not asked again (Ma40)', async () => {
    const t = harness();
    await seedCells(t, 1);
    const calls = stand(() => new Response('down', { status: 503 }));
    await t.action(internal.weatherArchive.refreshTierDays, {
      tier: 'filter',
      pastDays: APPEND_PAST_DAYS,
      cold: { spent: COLD_START_WEIGHTED_PER_RUN - 2.4 },
    });
    expect(calls).toHaveLength(1);
  });

  test('an operator’s call (no cold rule) asks every cell what it was told', async () => {
    const t = harness();
    await seedCells(t, 2);
    const calls = stand();
    await t.action(internal.weatherArchive.refreshTierDays, { tier: 'filter', pastDays: 5 });
    expect(calls.map((c) => pastDaysOf(c.url))).toEqual([5, 5]);
  });

  test('through the dispatcher: the run counts the cells asked cold and those left, and says so', async () => {
    const t = harness();
    const gate = await t.query(internal.weatherArchive.isSweepSeasonOpen, { nowMs: Date.now() });
    await t.run((ctx) =>
      ctx.db.insert('imageryIngestSeasons', {
        season: gate.season,
        opensOn: '2025-12-01',
        openedBy: ['sentinel pond'],
        winterFrom: '2025-11-01',
        sitesSampled: 25,
        detectedAt: Date.now(),
      }),
    );
    await seedCells(t, 4);
    await seedWarm(t, 3);
    knob.coldBudget = 2 * 2.4;
    const calls = stand();
    await t.action(internal.cronRuns.tickAction, { job: APPEND, trigger: 'cron' });
    await t.finishAllScheduledFunctions(vi.runAllTimers, 100);

    expect(calls.map((c) => [indexOf(c.url), pastDaysOf(c.url)])).toEqual([
      [0, SEASON_OPEN_PAST_DAYS],
      [1, SEASON_OPEN_PAST_DAYS],
      [3, APPEND_PAST_DAYS],
    ]);
    const run = (await t.run((ctx) =>
      ctx.db
        .query('cronRuns')
        .withIndex('by_job_started', (q) => q.eq('job', APPEND))
        .first(),
    )) as Doc<'cronRuns'>;
    expect(run.counts).toMatchObject({
      cells: 3,
      cellsStored: 3,
      coldCells: 2,
      coldDeferred: 1,
      calls: 3,
      weighted: 2 * 24 + 12,
    });
    const lines = await t.run(async (ctx) =>
      (
        await ctx.db
          .query('runEvents')
          .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', run._id))
          .collect()
      ).map((l) => l.text),
    );
    expect(lines).toContain(
      "2 cells new to the archive, each asked 14 days back; 1 cell past today's budget for new cells wait for tomorrow's run, which reaches back as far",
    );
    expect(lines.at(-1)).toBe('Done in 1 step · 3 of 3 cells stored, 0 failed');
    for (const l of lines) expect(l).not.toMatch(/safe|skateable|good to go|frozen/i);
  });
});

describe('the pace (Ma47)', () => {
  test('the next batch waits out this one’s weight at the hourly rate', async () => {
    const t = harness();
    await seedCells(t, CELL_BATCH_SIZE + 1);
    for (let i = 0; i <= CELL_BATCH_SIZE; i++) await seedWarm(t, i);
    stand();
    const startedAt = Date.now();
    await t.action(internal.weatherArchive.refreshTierDays, {
      tier: 'filter',
      pastDays: APPEND_PAST_DAYS,
      cold: { spent: 0 },
    });
    const [next] = await pending(t);
    // 40 routine requests at 1.2: 48 weighted, 57.6 s at 3,000 an hour.
    const pause = appendPauseMs(startedAt, CELL_BATCH_SIZE * 1.2, startedAt);
    expect(pause).toBe(57_600);
    expect(next?.scheduledTime).toBe(startedAt + pause);
    expect(next?.args[0]).toMatchObject({
      afterKey: cellKey(CELL_BATCH_SIZE - 1),
      cold: { spent: 0 },
    });
  });
});

describe('the deadline and the retry (Ma35, Ma3)', () => {
  test('each request carries a deadline; a timeout or a 5xx is asked once more, a 4xx is not', async () => {
    const t = harness();
    await seedCells(t, 3);
    for (let i = 0; i < 3; i++) await seedWarm(t, i);
    const calls = stand((url, n) => {
      const i = indexOf(url);
      if (i === 0 && n === 1) return timeoutError();
      if (i === 1) return new Response('no', { status: 404 });
      if (i === 2 && n === 1) return new Response('down', { status: 503 });
      return answer(url);
    });
    await t.action(internal.weatherArchive.refreshTierDays, {
      tier: 'filter',
      pastDays: APPEND_PAST_DAYS,
    });
    expect(calls.map((c) => indexOf(c.url))).toEqual([0, 0, 1, 2, 2]);
    for (const c of calls) expect(c.signal).toBeInstanceOf(AbortSignal);
    expect((await daysOf(t, 0)).length).toBeGreaterThan(1);
    expect((await daysOf(t, 2)).length).toBeGreaterThan(1);
    expect(ARCHIVE_FETCH_TIMEOUT_MS).toBeLessThan(60_000);
  });

  test('three cells in a row unanswered stop the run, recorded under their cause', async () => {
    const t = harness();
    const gate = await t.query(internal.weatherArchive.isSweepSeasonOpen, { nowMs: Date.now() });
    await t.run((ctx) =>
      ctx.db.insert('imageryIngestSeasons', {
        season: gate.season,
        opensOn: '2025-12-01',
        openedBy: ['sentinel pond'],
        winterFrom: '2025-11-01',
        sitesSampled: 25,
        detectedAt: Date.now(),
      }),
    );
    await seedCells(t, 6);
    for (let i = 0; i < 6; i++) await seedWarm(t, i);
    // A hung provider: each ask runs out its whole deadline.
    const calls = stand(() => {
      vi.setSystemTime(Date.now() + ARCHIVE_FETCH_TIMEOUT_MS);
      return timeoutError();
    });
    await t.action(internal.cronRuns.tickAction, { job: APPEND, trigger: 'cron' });
    await t.finishAllScheduledFunctions(vi.runAllTimers, 100);
    // Two asks each for the first three cells; the rest are never sent.
    expect(calls.map((c) => indexOf(c.url))).toEqual([0, 0, 1, 1, 2, 2]);
    expect(await pending(t)).toHaveLength(0);
    const run = (await t.run((ctx) =>
      ctx.db
        .query('cronRuns')
        .withIndex('by_job_started', (q) => q.eq('job', APPEND))
        .first(),
    )) as Doc<'cronRuns'>;
    expect(run.counts).toMatchObject({ cellsFailed: 3, calls: 6 });
    expect(Object.fromEntries((run.causes ?? []).map((c) => [c.cause, c.count]))).toMatchObject({
      timeout: 3,
    });
    const lines = await t.run(async (ctx) =>
      (
        await ctx.db
          .query('runEvents')
          .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', run._id))
          .collect()
      ).map((l) => l.text),
    );
    expect(lines.some((l) => l.startsWith('Stopped asking Open-Meteo'))).toBe(true);
  });

  test('a blip of a second fails its few cells, and the run goes on', async () => {
    const t = harness();
    await seedCells(t, 6);
    for (let i = 0; i < 6; i++) await seedWarm(t, i);
    // Three cells' connections dropped at once, twice each; then the provider is back.
    const calls = stand((url) =>
      indexOf(url) < UNANSWERED_TO_STOP ? new TypeError('fetch failed') : answer(url),
    );
    await t.action(internal.weatherArchive.refreshTierDays, {
      tier: 'filter',
      pastDays: APPEND_PAST_DAYS,
    });
    expect(calls.map((c) => indexOf(c.url))).toEqual([0, 0, 1, 1, 2, 2, 3, 4, 5]);
    for (let i = 3; i < 6; i++) expect((await daysOf(t, i)).length).toBeGreaterThan(1);
  });

  test('a provider answering 5xx at once is asked no more after twenty cells in a row', async () => {
    const t = harness();
    await seedCells(t, UNANSWERED_HARD_STOP + 5);
    for (let i = 0; i < UNANSWERED_HARD_STOP + 5; i++) await seedWarm(t, i);
    const calls = stand(() => new Response('down', { status: 503 }));
    await t.action(internal.weatherArchive.refreshTierDays, {
      tier: 'filter',
      pastDays: APPEND_PAST_DAYS,
    });
    // Each asked twice (the 5xx's retry), then the run stops: nothing scheduled after it.
    expect(calls).toHaveLength(2 * UNANSWERED_HARD_STOP);
    expect(await pending(t)).toHaveLength(0);
  });

  test('a batch that runs its budget ends where it got to, and the next goes on from there', async () => {
    const t = harness();
    await seedCells(t, 5);
    for (let i = 0; i < 5; i++) await seedWarm(t, i);
    // Each answer takes two minutes.
    const calls = stand((url) => {
      vi.setSystemTime(Date.now() + 2 * 60_000);
      return answer(url);
    });
    await t.action(internal.weatherArchive.refreshTierDays, {
      tier: 'filter',
      pastDays: APPEND_PAST_DAYS,
      cold: { spent: 0 },
    });
    const reached = Math.ceil(APPEND_BATCH_BUDGET_MS / (2 * 60_000));
    expect(calls).toHaveLength(reached);
    const [next] = await pending(t);
    expect(next?.args[0]).toMatchObject({ afterKey: cellKey(reached - 1) });
  });
});
