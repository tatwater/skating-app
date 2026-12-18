/**
 * **Health's record** (B01-8e-1, D356, D358): what the recorder and the backbone's own tick now keep
 * for Health to read —
 *
 *  - `failStreak`, written in the heartbeat patch the recorder already makes, for an `every` cron, a
 *    `sparse` one, and the imagery pump's held-back ticks (fork 10: the switch, and each rule's edge);
 *  - the day rollup inside *prune cron records*' own tick (`cronDays`), and a rollup that fails
 *    leaving the prune to go on;
 *  - the runs list's *Failed* filter over `failed` and `killed` (Ma29), paged with no run twice and
 *    none skipped;
 *  - a registry walk's continuation batch that throws closing its branch (found on dev, 2026-11-28).
 */

import { CRON_TICK_CODES, cronTickBucketStart, packTick } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { CRON_RECORDS_JOB, type CronJobEntry, cronJob } from './cronJobs';
import {
  dayJobOf,
  PRUNED_TABLES,
  RECOVERS_ONLY_BY_WORK,
  ROLLUP_DAYS_MAX,
  ROLLUP_KEEP_DAYS,
  rollup,
  spellThresholds,
  startBeforeDayOf,
} from './cronRunJobs';
import {
  bucketMsOf,
  FAIL_STREAK_RESET,
  FAIL_STREAK_RULES,
  heldBackOf,
  nextFailStreak,
  recorder,
  scheduleFields,
  scheduleKeyOf,
  type Tick,
  watchUnrecordedCrons,
} from './cronRuns';
import { IMAGERY_CRON_JOBS } from './imageryLive';
import {
  FAILED_PINNED_MAX,
  failedCursorText,
  parseFailedCursor,
  RUNS_PAGE_SIZE,
} from './machineryCrons';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A Thursday afternoon, mid-hour. */
const T0 = Date.UTC(2026, 11, 3, 14, 20);
const TODAY = Math.floor(T0 / DAY) * DAY;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function entryOf(name: string): CronJobEntry {
  const e = cronJob(name);
  if (e === null) throw new Error(`no cron ${name}`);
  return e;
}

const tick = (startedAt: number, extra: Partial<Tick> = {}): Tick => ({
  startedAt,
  finishedAt: startedAt,
  trigger: 'cron',
  report: null,
  ...extra,
});
const failed = (at: number) => tick(at, { error: 'boom' });
const killed = (at: number) => tick(at, { killed: true });
const quiet = (at: number) => tick(at);
const worked = (at: number) => tick(at, { report: { worked: true } });
const heldBack = (at: number) => tick(at, { heldBack: true });

async function record(t: T, name: string, ticks: Tick[]) {
  for (const k of ticks) await t.run((ctx) => recorder.recordTick(ctx, entryOf(name), k));
}

async function heartbeat(t: T, job: string) {
  return await t.run((ctx) =>
    ctx.db
      .query('cronHeartbeats')
      .withIndex('by_job', (q) => q.eq('job', job))
      .first(),
  );
}

// ─── Failures in a row ───────────────────────────────────────────────────────────────────────────

describe('failStreak', () => {
  test('an `every` cron: fail, fail, fail, then a good tick resets it', async () => {
    const t = harness();
    const job = 'expire bounties';
    expect(entryOf(job).record).toBe('every');
    const streaks: number[] = [];
    for (const k of [
      failed(T0),
      failed(T0 + MINUTE),
      killed(T0 + 2 * MINUTE),
      quiet(T0 + 3 * MINUTE),
    ]) {
      await record(t, job, [k]);
      streaks.push((await heartbeat(t, job))?.failStreak ?? -1);
    }
    expect(streaks).toEqual([1, 2, 3, 0]);
    // One write a tick: the streak rides the heartbeat's own patch (a single heartbeat row).
    expect(await t.run((ctx) => ctx.db.query('cronHeartbeats').collect())).toHaveLength(1);
  });

  test('a `sparse` cron: every failure is recorded, and the first quiet tick after them resets it', async () => {
    const t = harness();
    const job = 'flush notification queue';
    expect(entryOf(job).record).toBe('sparse');
    await record(t, job, [quiet(T0)]);
    // A quiet tick in the same hour after a quiet one is skipped: nothing written.
    await record(t, job, [quiet(T0 + MINUTE)]);
    expect((await heartbeat(t, job))?.lastTickAt).toBe(T0);
    const streaks: number[] = [];
    for (const k of [failed(T0 + 2 * MINUTE), failed(T0 + 3 * MINUTE), failed(T0 + 4 * MINUTE)]) {
      await record(t, job, [k]);
      streaks.push((await heartbeat(t, job))?.failStreak ?? -1);
    }
    expect(streaks).toEqual([1, 2, 3]);
    await record(t, job, [quiet(T0 + 5 * MINUTE)]);
    expect(await heartbeat(t, job)).toMatchObject({ failStreak: 0, lastTickAt: T0 + 5 * MINUTE });
  });

  test('a row from before the widen reads 1 or 0 from its last outcome, and counts on from there', async () => {
    const t = harness();
    const job = 'expire bounties';
    await t.run((ctx) =>
      ctx.db.insert('cronHeartbeats', { job, lastTickAt: T0 - HOUR, lastOutcome: 'failed' }),
    );
    await record(t, job, [failed(T0)]);
    expect((await heartbeat(t, job))?.failStreak).toBe(2);
  });

  test('the pump inside its backoff holds the streak (fork 10, option c), through the real dispatcher', async () => {
    const t = harness();
    const job = 'pump live satellite imagery';
    // The pump has work (a stopped Machine to clear) and is backing off after a failure.
    await t.run((ctx) =>
      ctx.db.insert('imageryPump', {
        key: 'pump',
        runningUntil: 0,
        backoffUntil: T0 + 30 * MINUTE,
        stoppedMachines: 1,
      }),
    );
    await t.run((ctx) =>
      ctx.db.insert('cronHeartbeats', {
        job,
        lastTickAt: T0 - 3 * MINUTE,
        lastOutcome: 'failed',
        lastFailedAt: T0 - 3 * MINUTE,
        failStreak: 2,
      }),
    );
    await t.action(internal.cronRuns.tickAction, { job });
    expect(await heartbeat(t, job)).toMatchObject({
      lastOutcome: 'ok',
      lastTickAt: T0,
      failStreak: 2,
    });
    // Out of its backoff with nothing to do: a good tick, and the streak resets.
    await t.run(async (ctx) => {
      const row = await ctx.db.query('imageryPump').first();
      if (row) await ctx.db.patch(row._id, { backoffUntil: undefined, stoppedMachines: 0 });
    });
    vi.setSystemTime(T0 + 3 * MINUTE);
    await t.action(internal.cronRuns.tickAction, { job });
    expect((await heartbeat(t, job))?.failStreak).toBe(0);
  });

  test('heldBackOf reads the flag or the pump’s own word, nothing else', () => {
    expect(heldBackOf({ heldBack: true })).toBe(true);
    expect(heldBackOf({ skipped: 'backing off' })).toBe(true);
    expect(heldBackOf({ skipped: 'running' })).toBe(false);
    expect(heldBackOf({ skipped: 'nothing to do' })).toBe(false);
    expect(heldBackOf({ heldBack: 'yes' })).toBe(false);
    expect(heldBackOf(null)).toBe(false);
    expect(heldBackOf('backing off')).toBe(false);
  });

  test('a held-back flag on a failed tick still counts the failure', async () => {
    expect(nextFailStreak(2, tick(T0, { error: 'x', heldBack: true }))).toBe(3);
  });

  test('fork 10: the switch is one constant, and each rule’s edge is pinned', () => {
    expect(FAIL_STREAK_RULES).toEqual(['anyGoodTick', 'runsOnly', 'unlessHeldBack']);
    expect(FAIL_STREAK_RESET).toBe('unlessHeldBack');
    const cases: [Tick, Record<(typeof FAIL_STREAK_RULES)[number], number>][] = [
      [failed(T0), { anyGoodTick: 3, runsOnly: 3, unlessHeldBack: 3 }],
      [killed(T0), { anyGoodTick: 3, runsOnly: 3, unlessHeldBack: 3 }],
      [quiet(T0), { anyGoodTick: 0, runsOnly: 2, unlessHeldBack: 0 }],
      [worked(T0), { anyGoodTick: 0, runsOnly: 0, unlessHeldBack: 0 }],
      [heldBack(T0), { anyGoodTick: 0, runsOnly: 2, unlessHeldBack: 2 }],
      [
        tick(T0, { report: { worked: true, outcome: 'refused' } }),
        { anyGoodTick: 0, runsOnly: 0, unlessHeldBack: 0 },
      ],
      // A press is always a run, even one that found nothing.
      [tick(T0, { trigger: 'manual' }), { anyGoodTick: 0, runsOnly: 0, unlessHeldBack: 0 }],
    ];
    for (const [k, want] of cases) {
      for (const rule of FAIL_STREAK_RULES) {
        expect([rule, nextFailStreak(2, k, rule)]).toEqual([rule, want[rule]]);
      }
    }
  });
});

// ─── The day rollup ──────────────────────────────────────────────────────────────────────────────

/** A tick row holding `ats` (each with `code`) for `job`, bucketed as the recorder buckets it. */
async function seedTicks(t: T, job: string, ticks: { at: number; code: number }[]) {
  const entry = entryOf(job);
  const bucketMs = bucketMsOf(entry);
  const rows = new Map<number, { at: number; code: number }[]>();
  for (const k of ticks) {
    const start = cronTickBucketStart(k.at, bucketMs);
    rows.set(start, [...(rows.get(start) ?? []), k]);
  }
  await t.run(async (ctx) => {
    for (const [bucketStart, inRow] of rows) {
      await ctx.db.insert('cronTicks', {
        job,
        bucketStart,
        bucketMs,
        ticks: inRow.map((k) => packTick(Math.floor((k.at - bucketStart) / 1000), k.code)),
        ms: inRow.map(() => 0),
        keepUntil: bucketStart + bucketMs + 35 * DAY,
      });
    }
  });
}

const OK = CRON_TICK_CODES.ok;
const FAILED = CRON_TICK_CODES.failed;
const KILLED = CRON_TICK_CODES.killed;
const every = (minutes: number) => ({ every: minutes * MINUTE });

describe('dayJobOf (one cron’s day)', () => {
  const D = TODAY - DAY;

  test('counts failures and kills, and the failures a good tick followed that day', () => {
    const ticks = [
      { at: D + HOUR, code: FAILED },
      { at: D + 2 * HOUR, code: KILLED },
      { at: D + 3 * HOUR, code: OK },
      { at: D + 4 * HOUR, code: FAILED },
    ];
    expect(dayJobOf('j', every(60), 0, D, D - 30 * MINUTE, ticks)).toMatchObject({
      failed: 2,
      killed: 1,
      recovered: 2,
      lateSpells: 0,
      // Silent from 04:00 to the day's end: stalled past 14:00.
      stalledSpells: 1,
      stalledMs: 10 * HOUR,
    });
  });

  test('with the tail unjudged (a job no longer run here), every gap between ticks still counts and only the quiet after the last goes', () => {
    // Hourly: a five-hour gap (late) before the switch at 08:00, then nothing.
    const ticks = [
      { at: D + HOUR, code: OK },
      { at: D + 6 * HOUR, code: FAILED },
      { at: D + 8 * HOUR, code: OK },
    ];
    expect(dayJobOf('j', every(60), 0, D, D - 30 * MINUTE, ticks, true, null, false)).toEqual({
      job: 'j',
      failed: 1,
      killed: 0,
      recovered: 1,
      lateSpells: 1,
      lateMs: 3 * HOUR,
      stalledSpells: 0,
      stalledMs: 0,
    });
    // Judged, the afternoon's silence is a stall besides.
    expect(dayJobOf('j', every(60), 0, D, D - 30 * MINUTE, ticks)).toMatchObject({
      lateSpells: 1,
      stalledSpells: 1,
      stalledMs: 6 * HOUR,
    });
    // Nothing but the tail: nothing to count.
    expect(
      dayJobOf('j', every(60), 0, D, null, [{ at: D + HOUR, code: OK }], true, null, false),
    ).toBeNull();
  });

  test('a job that holds back after a failure is recovered only by a tick that did work', () => {
    // The pump fails, then backs off writing quiet ok ticks the rest of the day: no recovery.
    const backoff = [
      { at: D + HOUR, code: FAILED },
      ...Array.from({ length: 10 }, (_, i) => ({ at: D + HOUR + (i + 1) * 3 * MINUTE, code: OK })),
    ];
    const pump = IMAGERY_CRON_JOBS.pump;
    expect(RECOVERS_ONLY_BY_WORK.has(pump)).toBe(true);
    expect(dayJobOf(pump, every(3), 0, D, D - MINUTE, backoff, false)).toMatchObject({
      failed: 1,
      recovered: 0,
    });
    // A tick that did work after it recovers it; any other job's quiet tick recovers it too.
    const worked = [...backoff, { at: D + 2 * HOUR, code: CRON_TICK_CODES.worked }];
    expect(dayJobOf(pump, every(3), 0, D, D - MINUTE, worked, false)?.recovered).toBe(1);
    expect(dayJobOf('j', every(3), 0, D, D - MINUTE, backoff)?.recovered).toBe(1);
  });

  test('a quiet gap past 2E is a late spell, past 10E a stalled one, each by its length inside the day', () => {
    // Hourly: late past 2 h of quiet, stalled past 10 h.
    const late = dayJobOf('j', every(60), 0, D, null, [
      { at: D, code: OK },
      { at: D + 3 * HOUR, code: OK },
    ]);
    // The gap D → D+3h is late from D+2h: an hour; then D+3h → the day's end (21 h) stalls at
    // D+13h: 11 h stalled.
    expect(late).toMatchObject({
      lateSpells: 1,
      lateMs: HOUR,
      stalledSpells: 1,
      stalledMs: 11 * HOUR,
    });
    // A tick exactly at the late threshold is no spell.
    const edge = dayJobOf('j', every(60), 0, D, D, [
      { at: D + 2 * HOUR, code: OK },
      ...Array.from({ length: 22 }, (_, i) => ({ at: D + (3 + i) * HOUR, code: OK })),
    ]);
    expect(edge).toBeNull();
    // A sparse job's E is floored at an hour: an hour of silence is no spell for a 1-minute cron.
    expect(
      dayJobOf(
        'j',
        every(1),
        HOUR,
        D,
        D - 30 * MINUTE,
        Array.from({ length: 24 }, (_, i) => ({ at: D + i * HOUR + 30 * MINUTE, code: OK })),
      ),
    ).toBeNull();
  });

  test('a spell over midnight counts on each day by its part on that day; nothing before a first tick', () => {
    // Every 6 h: late past 12 h, stalled past 60 h. Last tick 16 h before the day: late from 4 h
    // before it, so the whole day is late (never stalled: 16 + 24 < 60).
    expect(dayJobOf('j', every(360), 0, D, D - 16 * HOUR, [])).toMatchObject({
      lateSpells: 1,
      lateMs: DAY,
      stalledSpells: 0,
    });
    // No tick before the day and none in it: nothing to count.
    expect(dayJobOf('j', every(360), 0, D, null, [])).toBeNull();
    // First tick ever mid-day: no spell before it.
    expect(dayJobOf('j', every(360), 0, D, null, [{ at: D + 20 * HOUR, code: OK }])).toBeNull();
  });

  test('a fixed-time job is late past its time and a twelfth of its period (at most an hour)', () => {
    const daily = { daily: { hourUTC: 10, minuteUTC: 50 } };
    const { lateAt, stallAt } = spellThresholds(daily, 0, D - DAY + 10 * HOUR + 50 * MINUTE);
    expect(lateAt).toBe(D + 10 * HOUR + 50 * MINUTE + HOUR);
    expect(stallAt).toBe(D - DAY + 10 * HOUR + 50 * MINUTE + 10 * DAY);
    // Yesterday's run, today's missing: late from 11:50 to the day's end.
    expect(dayJobOf('j', daily, 0, D, D - DAY + 10 * HOUR + 50 * MINUTE, [])).toMatchObject({
      lateSpells: 1,
      lateMs: DAY - (11 * HOUR + 50 * MINUTE),
    });
  });
});

describe('the rollup in prune’s own tick', () => {
  /** A week of the hourly geometry sweep's ticks, with trouble on two days. */
  async function seedWeek(t: T) {
    // Four times a day at its fixed times, 02:20, 08:20, 14:20 and 20:20 UTC (D379, B01-8g-1a).
    const job = 'expire bounties';
    const ticks: { at: number; code: number }[] = [];
    for (let d = 8; d >= 1; d--) {
      for (let h = 2; h < 24; h += 6) {
        // Two days back: a failure at 08:20 that 14:20 recovered; three days back, the day's last two
        // ticks missing (a late spell into the next day).
        if (d === 3 && h >= 14) continue;
        ticks.push({
          at: TODAY - d * DAY + h * HOUR + 20 * MINUTE,
          code: d === 2 && h === 8 ? FAILED : OK,
        });
      }
    }
    await seedTicks(t, job, ticks);
    return job;
  }

  test('rolls up the seven days before today, then nothing more the same day', async () => {
    const t = harness();
    const job = await seedWeek(t);
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    const days = await t.run((ctx) => ctx.db.query('cronDays').withIndex('by_day').collect());
    expect(days.map((d) => (TODAY - d.day) / DAY)).toEqual([7, 6, 5, 4, 3, 2, 1]);
    const at = (back: number) => days.find((d) => d.day === TODAY - back * DAY);
    expect(at(2)?.jobs).toEqual([
      expect.objectContaining({ job, failed: 1, recovered: 1, killed: 0 }),
    ]);
    expect(at(3)?.jobs).toEqual([expect.objectContaining({ job, lateSpells: 1 })]);
    expect(at(5)?.jobs).toEqual([]);
    expect(at(1)?.keepUntil).toBe(TODAY + ROLLUP_KEEP_DAYS * DAY);
    // Recorded on prune's own run.
    const run = await t.run((ctx) =>
      ctx.db
        .query('cronRuns')
        .withIndex('by_job_started', (q) => q.eq('job', 'prune cron records'))
        .first(),
    );
    expect(run?.counts).toMatchObject({ rollupDays: 7, rollupFailed: 0 });
    // A second tick the same day rolls up nothing.
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    expect(await t.run((ctx) => ctx.db.query('cronDays').collect())).toHaveLength(7);
    // The next day's tick rolls up only the day before it.
    vi.setSystemTime(T0 + DAY);
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    expect(await t.run((ctx) => ctx.db.query('cronDays').collect())).toHaveLength(8);
  });

  test('a cron never ticked is measured from when recording began, as the live rule does (Ma157)', async () => {
    const t = harness();
    await seedWeek(t);
    const sweep = 'sweep water-body coverage'; // Saturdays at 05:00 UTC
    // Stamped Wed 25 Nov; its first due time since is Sat 28 Nov 05:00, late from 06:00.
    await t.run((ctx) =>
      ctx.db.insert('cronHeartbeats', { job: sweep, watchedSince: TODAY - 8 * DAY + 10 * HOUR }),
    );
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    const days = await t.run((ctx) => ctx.db.query('cronDays').withIndex('by_day').collect());
    const sweepOn = (day: number) =>
      days.find((d) => d.day === day)?.jobs.find((j) => j.job === sweep);
    const sat = Date.UTC(2026, 10, 28);
    expect(sweepOn(sat - DAY)).toBeUndefined();
    expect(sweepOn(sat)).toMatchObject({ lateSpells: 1, lateMs: 18 * HOUR, stalledSpells: 0 });
    expect(sweepOn(sat + DAY)).toMatchObject({ lateSpells: 1, lateMs: DAY });
  });

  test('a production-only cron on a deployment that doesn’t write shared data is never counted on a day it didn’t tick (B07 §2.3)', async () => {
    const t = harness();
    await seedWeek(t);
    const sweep = 'sweep water-body coverage'; // production-only; Saturdays at 05:00 UTC
    await t.run((ctx) =>
      ctx.db.insert('cronHeartbeats', { job: sweep, watchedSince: TODAY - 8 * DAY + 10 * HOUR }),
    );
    // Dev after the cutover: the job ticks nowhere here, so no day of it reads late.
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    vi.unstubAllEnvs();
    const days = await t.run((ctx) => ctx.db.query('cronDays').withIndex('by_day').collect());
    expect(days.length).toBeGreaterThan(0);
    expect(days.flatMap((d) => d.jobs).filter((j) => j.job === sweep)).toEqual([]);
  });

  test('a production-only cron’s last day here keeps its failures and its spells before the switch, never its silence after it (B07 §2.3)', async () => {
    const pump = IMAGERY_CRON_JOBS.pump;
    const day = TODAY - 2 * DAY;
    const ticks: { at: number; code: number }[] = [];
    // It ran until noon — a failure at 06:00, and three silent hours from 02:00 to 05:00, both
    // before the switch — then the deployment stopped writing.
    for (let at = day; at < day + 12 * HOUR; at += 5 * MINUTE) {
      if (at > day + 2 * HOUR && at < day + 5 * HOUR) continue;
      ticks.push({ at, code: at === day + 6 * HOUR ? FAILED : OK });
    }
    const rolled = async (tier: string) => {
      const t = harness();
      await seedWeek(t);
      await seedTicks(t, pump, ticks);
      vi.stubEnv('DEPLOYMENT_TIER', tier);
      await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
      vi.unstubAllEnvs();
      const days = await t.run((ctx) => ctx.db.query('cronDays').withIndex('by_day').collect());
      return (back: number) =>
        days.find((d) => d.day === TODAY - back * DAY)?.jobs.find((j) => j.job === pump);
    };
    const spells = (j: { lateSpells: number; stalledSpells: number } | undefined) =>
      (j?.lateSpells ?? 0) + (j?.stalledSpells ?? 0);
    const quiet = (j: { lateMs: number; stalledMs: number } | undefined) =>
      (j?.lateMs ?? 0) + (j?.stalledMs ?? 0);
    // Where it still runs: the morning's gap and the afternoon's silence, two spells.
    const here = await rolled('production');
    expect(here(2)).toMatchObject({ failed: 1 });
    expect(spells(here(2))).toBe(2);
    // Where it no longer runs: the failure and the morning's gap kept — the spell before the
    // switch is a real one — and only the silence after the last tick dropped.
    const there = await rolled('dev');
    expect(there(2)).toMatchObject({ failed: 1 });
    expect(spells(there(2))).toBe(1);
    expect(quiet(there(2))).toBeGreaterThan(0);
    expect(quiet(there(2))).toBeLessThan(3 * HOUR);
    expect(quiet(there(2))).toBeLessThan(quiet(here(2)));
    expect(there(1)).toBeUndefined();
    expect(there(3)).toBeUndefined();
  });

  test('a day with no tick row before it starts from the clock the live rule reads (Ma157)', async () => {
    const t = harness();
    const entry = {
      name: 'sweep water-body coverage',
      retention: { tickDays: 35, runDays: 30, lineDays: 30 },
    };
    const day = TODAY - DAY;
    const start = () => t.run((ctx) => startBeforeDayOf(ctx, entry, day));
    expect(await start()).toBeNull();
    // Stamped inside the ticks kept: the stamp.
    const hb = await t.run((ctx) =>
      ctx.db.insert('cronHeartbeats', { job: entry.name, watchedSince: day - 10 * DAY }),
    );
    expect(await start()).toBe(day - 10 * DAY);
    // Never ticked, stamped long before the ticks kept: still the stamp (no tick can hide before it).
    await t.run((ctx) => ctx.db.patch(hb, { watchedSince: day - 100 * DAY }));
    expect(await start()).toBe(day - 100 * DAY);
    // Last ran 40 days ago (its rows expired): the last tick, as the live rule reads it — never the
    // older stamp, which would read stalled where Health reads late.
    await t.run((ctx) =>
      ctx.db.patch(hb, { watchedSince: day - 100 * DAY, lastTickAt: day - 40 * DAY }),
    );
    expect(await start()).toBe(day - 40 * DAY);
    // Ticked since the day, its rows before it gone, the stamp past what the ticks kept: nothing.
    await t.run((ctx) => ctx.db.patch(hb, { lastTickAt: day + HOUR }));
    expect(await start()).toBeNull();
    // A stamp after the day says nothing of it.
    await t.run((ctx) => ctx.db.patch(hb, { watchedSince: day + HOUR }));
    expect(await start()).toBeNull();
  });

  test('a first tick that comes late keeps its wait on its day, the heartbeat ticked since (Ma157)', async () => {
    const t = harness();
    await seedWeek(t);
    const sweep = 'sweep water-body coverage';
    const sat = Date.UTC(2026, 10, 28);
    // Stamped Wed 25 Nov; due Sat 05:00, late from 06:00; its first tick only at 09:00.
    await t.run((ctx) =>
      ctx.db.insert('cronHeartbeats', {
        job: sweep,
        watchedSince: TODAY - 8 * DAY + 10 * HOUR,
        lastTickAt: sat + 9 * HOUR,
        lastOutcome: 'ok',
      }),
    );
    await seedTicks(t, sweep, [{ at: sat + 9 * HOUR, code: OK }]);
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    const days = await t.run((ctx) => ctx.db.query('cronDays').withIndex('by_day').collect());
    const sweepOn = (day: number) =>
      days.find((d) => d.day === day)?.jobs.find((j) => j.job === sweep);
    expect(sweepOn(sat)).toMatchObject({ lateSpells: 1, lateMs: 3 * HOUR });
    expect(sweepOn(sat - DAY)).toBeUndefined();
    expect(sweepOn(sat + DAY)).toBeUndefined();
  });

  test('the laptop’s runs of a day: failed or marked failed, and still running but stalled by its end', async () => {
    const t = harness();
    await seedWeek(t);
    const yesterday = TODAY - DAY;
    await t.run(async (ctx) => {
      const profileId = await ctx.db.insert('profiles', {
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
      });
      const actionId = await ctx.db.insert('moderationActions', {
        actorId: profileId,
        action: 'mark_run_failed',
        targetType: 'importRun',
        targetId: 'x',
        reason: 'seeded',
        createdAt: T0,
      });
      const run = (over: Partial<Doc<'importRuns'>>) =>
        ctx.db.insert('importRuns', {
          kind: 'canonical_water',
          label: 'run',
          deployment: 'dev',
          isProd: false,
          status: 'succeeded',
          startedAt: yesterday + 2 * HOUR,
          counts: [],
          stages: [],
          failures: [],
          failuresTotal: 0,
          ...over,
        });
      await run({ status: 'failed' });
      await run({
        markedFailed: { at: T0, byUserId: profileId, reason: 'seeded', actionId },
      });
      // Quiet since 03:00 by the day's end: stalled.
      await run({ status: 'running', progressAt: yesterday + 3 * HOUR });
      // Reporting a minute before the day's end: on time, not counted.
      await run({ status: 'running', progressAt: TODAY - MINUTE, startedAt: TODAY - 2 * MINUTE });
      await run({}); // succeeded
      // A summer aerial select a Ctrl-C left open at 04:00, then its re-run at 04:01 that
      // succeeded: abandoned (D370), never counted stalled. An old tiles left open with no later
      // tiles success still holds its build, and is.
      const aerial = { listedIn: 'aerial' as const, campaignId: 'naip-20261130' };
      const SELECT = 'Summer aerial: the frame rule over the NAIP catalog';
      await run({
        ...aerial,
        kind: 'aerial_select',
        label: SELECT,
        status: 'running',
        startedAt: yesterday + 4 * HOUR,
        progressAt: yesterday + 4 * HOUR,
      });
      await run({
        ...aerial,
        kind: 'aerial_select',
        label: SELECT,
        startedAt: yesterday + 4 * HOUR + MINUTE,
        finishedAt: yesterday + 4 * HOUR + 2 * MINUTE,
      });
      await run({
        ...aerial,
        kind: 'aerial_tiles',
        label: 'tiles naip-20261130',
        status: 'running',
        startedAt: yesterday + 5 * HOUR,
        progressAt: yesterday + 5 * HOUR,
      });
      // Another build's assemble left open at 06:00, its re-run started 23:00 and succeeded only
      // after midnight: at the day's end it hadn't let the old row go, so the day keeps the stall.
      const night = { listedIn: 'aerial' as const, campaignId: 'naip-20261129' };
      await run({
        ...night,
        kind: 'aerial_assemble',
        label: 'assemble naip-20261129',
        status: 'running',
        startedAt: yesterday + 6 * HOUR,
        progressAt: yesterday + 6 * HOUR,
      });
      await run({
        ...night,
        kind: 'aerial_assemble',
        label: 'assemble naip-20261129',
        startedAt: yesterday + 23 * HOUR,
        progressAt: TODAY + HOUR,
        finishedAt: TODAY + HOUR,
      });
    });
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    const day = await t.run((ctx) =>
      ctx.db
        .query('cronDays')
        .withIndex('by_day', (q) => q.eq('day', yesterday))
        .first(),
    );
    expect(day?.local).toEqual({ failed: 2, stalled: 3 });
  });

  test('the pump backing off all day after a failure is no recovery in its day row', async () => {
    const t = harness();
    const pump = IMAGERY_CRON_JOBS.pump;
    const y = TODAY - DAY;
    await seedTicks(t, pump, [
      { at: y + HOUR, code: FAILED },
      ...Array.from({ length: 20 }, (_, i) => ({ at: y + HOUR + (i + 1) * 3 * MINUTE, code: OK })),
    ]);
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    const row = await t.run((ctx) =>
      ctx.db
        .query('cronDays')
        .withIndex('by_day', (q) => q.eq('day', y))
        .first(),
    );
    expect(row?.jobs.find((j) => j.job === pump)).toMatchObject({ failed: 1, recovered: 0 });
  });

  test('never older than seven days, and nothing for days no cron recorded', async () => {
    const t = harness();
    expect(ROLLUP_DAYS_MAX).toBe(7);
    // Nothing recorded anywhere: no row.
    await t.mutation(internal.cronRunJobs.prune, {});
    expect(await t.run((ctx) => ctx.db.query('cronDays').collect())).toEqual([]);
    // Rows from forty days ago: the rollup starts seven days back all the same.
    await t.run((ctx) =>
      ctx.db.insert('cronDays', {
        day: TODAY - 40 * DAY,
        jobs: [],
        local: { failed: 0, stalled: 0 },
        computedAt: 0,
        keepUntil: TODAY + DAY,
      }),
    );
    await seedTicks(t, 'expire bounties', [{ at: TODAY - 9 * DAY, code: OK }]);
    await t.mutation(internal.cronRunJobs.prune, {});
    const days = await t.run((ctx) => ctx.db.query('cronDays').withIndex('by_day').collect());
    expect(days.map((d) => (TODAY - d.day) / DAY)).toEqual([40, 7, 6, 5, 4, 3, 2, 1]);
  });

  test('a continuation never rolls up', async () => {
    const t = harness();
    await seedWeek(t);
    await t.mutation(internal.cronRunJobs.prune, { table: 'cronRuns' });
    expect(await t.run((ctx) => ctx.db.query('cronDays').collect())).toEqual([]);
  });

  test('a rollup that throws is counted, and the prune still sweeps every table', async () => {
    const t = harness();
    await seedWeek(t);
    await t.run((ctx) =>
      ctx.db.insert('cronDays', {
        day: TODAY - 50 * DAY,
        jobs: [],
        local: { failed: 0, stalled: 0 },
        computedAt: 0,
        keepUntil: T0 - 1,
      }),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(rollup, 'days').mockRejectedValue(new Error('the rollup broke'));
    const first = await t.mutation(internal.cronRunJobs.prune, {});
    expect(first.cronReport).toMatchObject({
      worked: true,
      counts: { rollupDays: 0, rollupFailed: 1 },
      detail: 'The day rollup failed: the rollup broke',
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    // The sweep reached `cronDays` (Notifications' two tables follow it since B01-8g-2) and deleted
    // the row past its keep.
    expect(PRUNED_TABLES.indexOf('cronDays')).toBeGreaterThan(PRUNED_TABLES.indexOf('runEvents'));
    expect(await t.run((ctx) => ctx.db.query('cronDays').collect())).toEqual([]);
  });

  test('a rollup out of headroom stops short and says so', async () => {
    const t = harness();
    await seedWeek(t);
    // The transaction's metrics say almost nothing is left.
    const real = await t.run(async (ctx) => await ctx.meta.getTransactionMetrics());
    const tight = Object.fromEntries(
      Object.entries(real).map(([k, m]) => [k, { ...m, remaining: 1 }]),
    ) as typeof real;
    const out = await t.run(async (ctx) => {
      vi.spyOn(ctx.meta, 'getTransactionMetrics').mockResolvedValue(tight);
      return await rollup.days(ctx, T0);
    });
    expect(out).toEqual({ days: 0, short: true });
  });

  test('the week’s rollup fits one transaction with every cron ticking at its densest', async () => {
    const t = harness();
    // Every registry cron with a full day of ticks on each of the seven days (sparse ones hourly).
    const { CRON_JOBS } = await import('./cronJobs');
    for (const entry of CRON_JOBS) {
      const period = 'every' in entry.schedule ? null : DAY;
      const step = Math.max(
        entry.record === 'sparse' ? HOUR : 0,
        period ?? cronPeriod(entry),
        MINUTE,
      );
      const ticks: { at: number; code: number }[] = [];
      for (let at = TODAY - 8 * DAY; at < TODAY; at += step) ticks.push({ at, code: OK });
      await seedTicks(t, entry.name, ticks);
    }
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    expect(await t.run((ctx) => ctx.db.query('cronDays').collect())).toHaveLength(7);
  });
});

describe('a change of schedule is never a late spell (D407)', () => {
  // Dev, 4 Dec: the prunes moved from every 24 h to 06:50 UTC by a deploy after 06:50 on 3 Dec. Their
  // last tick under the old schedule was on 2 Dec; the first under the new one, on time, on 4 Dec.
  const daily = { daily: { hourUTC: 6, minuteUTC: 50 } };
  const DEC4 = TODAY + DAY;
  const DEC3 = TODAY;
  const OLD_TICK = DEC3 - DAY + 10 * HOUR;
  const FIRST_NEW = DEC4 + 6 * HOUR + 50 * MINUTE + 2_000;

  test('the gap across the change counts on neither day; judged without it, it reads late', () => {
    const ticks = [{ at: FIRST_NEW, code: OK }];
    // The miscount, as it was: one late spell on 4 Dec (and the whole of 3 Dec's evening).
    expect(dayJobOf('j', daily, 0, DEC4, OLD_TICK, ticks)?.lateSpells).toBe(1);
    expect(dayJobOf('j', daily, 0, DEC3, OLD_TICK, [])?.lateSpells).toBe(1);
    // Seen at the first new tick, or at the cron records' daily tick before it: nothing on either day.
    for (const seen of [FIRST_NEW, DEC4 + 6 * HOUR]) {
      expect(dayJobOf('j', daily, 0, DEC4, OLD_TICK, ticks, true, seen)).toBeNull();
      expect(dayJobOf('j', daily, 0, DEC3, OLD_TICK, [], true, seen)).toBeNull();
    }
  });

  test('a cron that never ticks after the change reads late, then stalled, from the change on', () => {
    // The watch saw the change at 10:50 on 4 Dec and the new function never ran: 4 Dec is quiet
    // (its first due time after the change is 06:50 on 5 Dec), 5 Dec is late from 06:50 plus grace.
    const seen = DEC4 + 10 * HOUR + 50 * MINUTE;
    expect(dayJobOf('j', daily, 0, DEC4, OLD_TICK, [], true, seen)).toBeNull();
    expect(dayJobOf('j', daily, 0, DEC4 + DAY, OLD_TICK, [], true, seen)?.lateSpells).toBe(1);
    // Ten days of a daily schedule from the change: stalled, on every day after.
    expect(dayJobOf('j', daily, 0, DEC4 + 11 * DAY, OLD_TICK, [], true, seen)?.stalledSpells).toBe(
      1,
    );
  });

  test('a gap after the change is judged as ever, and so is one wholly before it', () => {
    // 5 Dec with no tick: late from 06:50 + grace, the change long behind it.
    expect(dayJobOf('j', daily, 0, DEC4 + DAY, FIRST_NEW, [], true, FIRST_NEW)?.lateSpells).toBe(1);
    // A gap that ended at a tick before the change.
    const every6 = { every: 6 * HOUR };
    expect(
      dayJobOf(
        'j',
        every6,
        0,
        DEC3,
        DEC3 - 16 * HOUR,
        [
          { at: DEC3 + 6 * HOUR, code: OK },
          { at: DEC3 + 12 * HOUR, code: OK },
          { at: DEC3 + 18 * HOUR, code: OK },
        ],
        true,
        DEC3 + 13 * HOUR,
      )?.lateSpells,
    ).toBe(1);
  });

  test('the heartbeat keeps the schedule; a new one is a change, a row from before the widen is not', () => {
    const entry = { schedule: { daily: { hourUTC: 6, minuteUTC: 50 } } } as CronJobEntry;
    const key = scheduleKeyOf(entry);
    expect(scheduleFields(entry, null, T0)).toEqual({ scheduleKey: key });
    expect(scheduleFields(entry, {}, T0)).toEqual({ scheduleKey: key });
    expect(scheduleFields(entry, { scheduleKey: key }, T0)).toEqual({ scheduleKey: key });
    expect(scheduleFields(entry, { scheduleKey: '{"every":{"hours":24}}' }, T0)).toEqual({
      scheduleKey: key,
      scheduleChangedAt: T0,
    });
  });

  test('a cron already overdue under its old schedule before the move gets no stamp, and loses an older one (Ma250)', () => {
    const entry = { schedule: { daily: { hourUTC: 6, minuteUTC: 50 } } } as CronJobEntry;
    const key = scheduleKeyOf(entry);
    const old = '{"every":{"hours":24}}';
    // Every 24 hours reads late past 48 hours of quiet: overdue by the records' last good tick.
    const stale = {
      lastTickAt: T0 - 3 * DAY - HOUR,
      scheduleKey: old,
      scheduleChangedAt: T0 - 4 * DAY,
    };
    expect(scheduleFields(entry, stale, T0, T0 - DAY)).toEqual({
      scheduleKey: key,
      scheduleChangedAt: undefined,
    });
    expect('scheduleChangedAt' in scheduleFields(entry, stale, T0, T0 - DAY)).toBe(true);
    // Not yet overdue by that bound: stamped, as before.
    expect(scheduleFields(entry, { ...stale, lastTickAt: T0 - 2 * DAY }, T0, T0 - DAY)).toEqual({
      scheduleKey: key,
      scheduleChangedAt: T0,
    });
    // An old key that no longer parses can't be judged: no stamp.
    expect(scheduleFields(entry, { lastTickAt: T0 - HOUR, scheduleKey: 'x' }, T0)).toEqual({
      scheduleKey: key,
      scheduleChangedAt: undefined,
    });
  });

  test('a key in another field order is the same schedule: no stamp, no rewrite (Ma250)', async () => {
    const t = harness();
    const job = 'prune bounty gate events';
    const entry = entryOf(job);
    const schedule = entry.schedule as { daily: { hourUTC: number; minuteUTC: number } };
    const reordered = JSON.stringify({
      daily: { minuteUTC: schedule.daily.minuteUTC, hourUTC: schedule.daily.hourUTC },
    });
    expect(reordered).not.toBe(scheduleKeyOf(entry));
    expect(scheduleFields(entry, { lastTickAt: T0 - HOUR, scheduleKey: reordered }, T0)).toEqual({
      scheduleKey: scheduleKeyOf(entry),
    });
    const id = await t.run((ctx) =>
      ctx.db.insert('cronHeartbeats', { job, lastTickAt: T0 - HOUR, scheduleKey: reordered }),
    );
    await t.run((ctx) => watchUnrecordedCrons(ctx, T0));
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ scheduleKey: reordered });
    expect((await t.run((ctx) => ctx.db.get(id)))?.scheduleChangedAt).toBeUndefined();
  });

  test('the records’ daily tick bounds a move by its own last good tick (Ma250)', async () => {
    const t = harness();
    const job = 'prune bounty gate events';
    const old = '{"every":{"hours":24}}';
    const ids = await t.run(async (ctx) => ({
      stale: await ctx.db.insert('cronHeartbeats', {
        job,
        lastTickAt: T0 - 3 * DAY - HOUR,
        scheduleKey: old,
      }),
      fresh: await ctx.db.insert('cronHeartbeats', {
        job: 'prune client signal events',
        lastTickAt: T0 - 2 * DAY,
        scheduleKey: old,
      }),
      records: await ctx.db.insert('cronHeartbeats', {
        job: CRON_RECORDS_JOB,
        lastTickAt: T0 - DAY,
        lastOkAt: T0 - DAY,
        lastOutcome: 'ok',
      }),
    }));
    await t.run((ctx) => watchUnrecordedCrons(ctx, T0));
    const stale = await t.run((ctx) => ctx.db.get(ids.stale));
    const fresh = await t.run((ctx) => ctx.db.get(ids.fresh));
    expect(stale?.scheduleKey).toBe(scheduleKeyOf(entryOf(job)));
    expect(stale?.scheduleChangedAt).toBeUndefined();
    expect(fresh?.scheduleChangedAt).toBe(T0);
  });

  test('the recorder bounds a move by the records’ last good tick too (Ma250)', async () => {
    const t = harness();
    const job = 'prune bounty gate events';
    const id = await t.run(async (ctx) => {
      await ctx.db.insert('cronHeartbeats', {
        job: CRON_RECORDS_JOB,
        lastTickAt: T0 - DAY,
        lastOkAt: T0 - DAY,
        lastOutcome: 'ok',
      });
      return await ctx.db.insert('cronHeartbeats', {
        job,
        lastTickAt: T0 - 3 * DAY - HOUR,
        scheduleKey: '{"every":{"hours":24}}',
        scheduleChangedAt: T0 - 4 * DAY,
      });
    });
    await t.run((ctx) => recorder.recordTick(ctx, entryOf(job), worked(T0)));
    const hb = await t.run((ctx) => ctx.db.get(id));
    expect(hb?.scheduleKey).toBe(scheduleKeyOf(entryOf(job)));
    expect(hb?.scheduleChangedAt).toBeUndefined();
  });

  test('the recorder and the cron records’ daily tick stamp a change; the rollup reads it', async () => {
    const t = harness();
    const job = 'prune bounty gate events';
    const entry = entryOf(job);
    // Recorded under another schedule, then rescheduled: the daily watch sees it first.
    await t.run(async (ctx) => {
      await ctx.db.insert('cronHeartbeats', {
        job,
        lastTickAt: OLD_TICK - DAY,
        scheduleKey: '{"every":{"hours":24}}',
      });
    });
    await t.run((ctx) => watchUnrecordedCrons(ctx, T0));
    const hb = await t.run((ctx) =>
      ctx.db
        .query('cronHeartbeats')
        .withIndex('by_job', (q) => q.eq('job', job))
        .first(),
    );
    expect(hb).toMatchObject({ scheduleKey: scheduleKeyOf(entry), scheduleChangedAt: T0 });
    // The next tick under the same schedule leaves the stamp alone.
    vi.setSystemTime(T0 + HOUR);
    await t.mutation(internal.cronRuns.tickMutation, { job });
    const after = await t.run((ctx) => ctx.db.get(hb?._id as Id<'cronHeartbeats'>));
    expect(after?.scheduleChangedAt).toBe(T0);
    // A recorder that finds an older key stamps its tick.
    await t.run((ctx) =>
      ctx.db.patch(hb?._id as Id<'cronHeartbeats'>, { scheduleKey: '{"every":{"hours":1}}' }),
    );
    vi.setSystemTime(T0 + 2 * HOUR);
    await t.mutation(internal.cronRuns.tickMutation, { job });
    const again = await t.run((ctx) => ctx.db.get(hb?._id as Id<'cronHeartbeats'>));
    expect(again?.scheduleChangedAt).toBe(T0 + 2 * HOUR);
  });

  test('recorder to rollup: a first new tick with milliseconds stamps the change, and its day reads no spell', async () => {
    const t = harness();
    const job = 'prune bounty gate events';
    const day = TODAY - DAY;
    const first = day + 6 * HOUR + 50 * MINUTE + 2_123;
    await seedTicks(t, job, [{ at: day - 2 * DAY + 10 * HOUR, code: OK }]);
    await t.run((ctx) =>
      ctx.db.insert('cronHeartbeats', {
        job,
        lastTickAt: day - 2 * DAY + 10 * HOUR,
        scheduleKey: '{"every":{"hours":24}}',
      }),
    );
    // The first tick under the new schedule, as the recorder writes it (the row keeps whole seconds).
    await t.run((ctx) => recorder.recordTick(ctx, entryOf(job), worked(first)));
    await t.run((ctx) => rollup.days(ctx, T0));
    const row = await t.run((ctx) =>
      ctx.db
        .query('cronDays')
        .withIndex('by_day', (q) => q.eq('day', day))
        .first(),
    );
    expect(row?.jobs.find((j) => j.job === job)).toBeUndefined();
  });

  test('an older tick recorded late never stamps a change: it may have run under the old schedule', async () => {
    const t = harness();
    const job = 'prune bounty gate events';
    const id = await t.run((ctx) =>
      ctx.db.insert('cronHeartbeats', {
        job,
        lastTickAt: T0 + HOUR,
        scheduleKey: '{"every":{"hours":24}}',
      }),
    );
    await t.run((ctx) => recorder.recordTick(ctx, entryOf(job), worked(T0)));
    const hb = await t.run((ctx) => ctx.db.get(id));
    expect(hb?.scheduleChangedAt).toBeUndefined();
    expect(hb?.scheduleKey).toBe('{"every":{"hours":24}}');
  });

  test('the day rollup skips the gap across a stamped change, as dev’s prunes needed', async () => {
    const t = harness();
    const job = 'prune bounty gate events';
    const day = TODAY - DAY;
    // The last old tick two days before `day`; the first new one on time on `day`, which stamped it.
    const first = day + 6 * HOUR + 50 * MINUTE + 2_000;
    await seedTicks(t, job, [
      { at: day - 2 * DAY + 10 * HOUR, code: OK },
      { at: first, code: OK },
    ]);
    await t.run(async (ctx) => {
      await ctx.db.insert('cronHeartbeats', {
        job,
        lastTickAt: first,
        scheduleKey: scheduleKeyOf(entryOf(job)),
        scheduleChangedAt: first,
      });
    });
    await t.run((ctx) => rollup.days(ctx, T0));
    const row = await t.run((ctx) =>
      ctx.db
        .query('cronDays')
        .withIndex('by_day', (q) => q.eq('day', day))
        .first(),
    );
    expect(row?.jobs.find((j) => j.job === job)).toBeUndefined();
    // Without the stamp the same ticks read late on that day.
    const t2 = harness();
    await seedTicks(t2, job, [
      { at: day - 2 * DAY + 10 * HOUR, code: OK },
      { at: first, code: OK },
    ]);
    await t2.run((ctx) => rollup.days(ctx, T0));
    const row2 = await t2.run((ctx) =>
      ctx.db
        .query('cronDays')
        .withIndex('by_day', (q) => q.eq('day', day))
        .first(),
    );
    expect(row2?.jobs.find((j) => j.job === job)?.lateSpells).toBe(1);
  });
});

function cronPeriod(entry: CronJobEntry): number {
  const s = entry.schedule as { every?: { minutes?: number; hours?: number } };
  return ((s.every?.minutes ?? 0) * MINUTE || (s.every?.hours ?? 0) * HOUR) as number;
}

// ─── Ma29: *Failed* lists failed and killed ─────────────────────────────────────────────────────

describe('runsPage’s Failed filter (Ma29)', () => {
  const JOB = 'expire bounties';

  async function seedAdmin(t: T) {
    await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: 'admin',
        displayName: 'admin',
        username: 'admin',
        driveTimePrefMinutes: 60,
        profileVisibility: 'public',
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
        status: 'active',
        createdAt: T0,
      }),
    );
    return t.withIdentity({ subject: 'admin' });
  }

  /** 70 runs: failed, killed and ok mixed, with ties on `startedAt` across outcomes. */
  async function seedMixed(t: T): Promise<Id<'cronRuns'>[]> {
    const want: Id<'cronRuns'>[] = [];
    await t.run(async (ctx) => {
      for (let i = 0; i < 70; i++) {
        const outcome = (['failed', 'killed', 'ok', 'failed', 'killed'] as const)[i % 5] ?? 'ok';
        // Every third pair shares a start.
        const startedAt = T0 - Math.floor(i / 2) * MINUTE;
        const id = await ctx.db.insert('cronRuns', {
          job: JOB,
          startedAt,
          finishedAt: startedAt,
          outcome,
          trigger: 'cron',
          keepUntil: T0 + DAY,
        });
        if (outcome !== 'ok') want.push(id);
      }
      // Another job's failure never shows.
      await ctx.db.insert('cronRuns', {
        job: 'prune cron records',
        startedAt: T0,
        finishedAt: T0,
        outcome: 'failed',
        trigger: 'cron',
        keepUntil: T0 + DAY,
      });
    });
    return want;
  }

  test('pages through failed and killed, newest first, none twice and none skipped', async () => {
    const t = harness();
    const as = await seedAdmin(t);
    const want = await seedMixed(t);
    const runs = await t.run((ctx) => ctx.db.query('cronRuns').collect());
    const byId = new Map(runs.map((r) => [r._id, r] as const));
    const order = [...want].sort((a, b) => {
      const x = byId.get(a) as Doc<'cronRuns'>;
      const y = byId.get(b) as Doc<'cronRuns'>;
      return y.startedAt - x.startedAt || y._creationTime - x._creationTime;
    });
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    for (;;) {
      const page: Awaited<ReturnType<typeof as.query<typeof api.machineryCrons.runsPage>>> =
        await as.query(api.machineryCrons.runsPage, {
          job: JOB,
          filter: 'failed',
          paginationOpts: { numItems: RUNS_PAGE_SIZE, cursor },
        });
      pages++;
      expect(page.page.length).toBeLessThanOrEqual(RUNS_PAGE_SIZE);
      for (const r of page.page) {
        expect(['failed', 'killed']).toContain(r.outcome);
        seen.push(r.id);
      }
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    expect(seen).toEqual(order);
    expect(new Set(seen).size).toBe(seen.length);
    expect(pages).toBe(Math.ceil(want.length / RUNS_PAGE_SIZE));
  });

  test('a run that lands meanwhile is never listed twice, and a pinned page holds its range', async () => {
    const t = harness();
    const as = await seedAdmin(t);
    await seedMixed(t);
    const first = await as.query(api.machineryCrons.runsPage, {
      job: JOB,
      filter: 'failed',
      paginationOpts: { numItems: RUNS_PAGE_SIZE, cursor: null },
    });
    // A new failure at the top.
    await t.run((ctx) =>
      ctx.db.insert('cronRuns', {
        job: JOB,
        startedAt: T0 + MINUTE,
        finishedAt: T0 + MINUTE,
        outcome: 'killed',
        trigger: 'cron',
        keepUntil: T0 + DAY,
      }),
    );
    // The first page pinned to where it ended: the new run and the same 25, nothing past its end.
    const pinned = await as.query(api.machineryCrons.runsPage, {
      job: JOB,
      filter: 'failed',
      paginationOpts: { numItems: RUNS_PAGE_SIZE, cursor: null, endCursor: first.continueCursor },
    });
    expect(pinned.page).toHaveLength(RUNS_PAGE_SIZE + 1);
    expect(pinned.page.slice(1).map((r) => r.id)).toEqual(first.page.map((r) => r.id));
    expect(pinned.continueCursor).toBe(first.continueCursor);
    expect(pinned.isDone).toBe(false);
    // The page after it starts exactly past it.
    const second = await as.query(api.machineryCrons.runsPage, {
      job: JOB,
      filter: 'failed',
      paginationOpts: { numItems: RUNS_PAGE_SIZE, cursor: first.continueCursor },
    });
    const ids = new Set(first.page.map((r) => r.id));
    expect(second.page.some((r) => ids.has(r.id))).toBe(false);
    expect(FAILED_PINNED_MAX).toBeGreaterThan(RUNS_PAGE_SIZE);
  });

  test('the cursor reads back only what it wrote', () => {
    const c = { startedAt: T0, creationTime: 1234.5 };
    expect(parseFailedCursor(failedCursorText(c))).toEqual(c);
    expect(parseFailedCursor(null)).toBeNull();
    expect(parseFailedCursor('not a cursor')).toBeNull();
    expect(parseFailedCursor('f:1:x')).toBeNull();
  });

  test('*All* is unchanged: every outcome, one `.paginate()`', async () => {
    const t = harness();
    const as = await seedAdmin(t);
    await seedMixed(t);
    const all = await as.query(api.machineryCrons.runsPage, {
      job: JOB,
      filter: 'all',
      paginationOpts: { numItems: RUNS_PAGE_SIZE, cursor: null },
    });
    expect(new Set(all.page.map((r) => r.outcome))).toEqual(new Set(['failed', 'killed', 'ok']));
  });
});

// ─── A registry walk's batch that throws ─────────────────────────────────────────────────────────

describe('a registry walk’s continuation batch that throws closes its branch', () => {
  test('the run closes failed once the head closes, never left open', async () => {
    const t = harness();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const job = 'reconcile weather cell registry';
    const opened = await t.mutation(internal.cronRuns.openRun, {
      job,
      startedAt: T0,
      trigger: 'manual',
      detail: 'After a corpus load',
    });
    const runId = 'runId' in opened ? opened.runId : undefined;
    if (runId === undefined) throw new Error('busy');
    // The head opened a branch for a batch; that batch scheduled a continuation (opened one more,
    // closed its own): one branch for the continuation, one for the head.
    await t.mutation(internal.cronRuns.chainStep, { runId, opened: 1 });
    await t.mutation(internal.cronRuns.chainStep, { runId, closed: 1, opened: 1 });
    // The continuation throws before its step (an unreadable cursor).
    await expect(
      t.action(internal.weatherArchive.backfillWeatherCells, {
        cursor: 'not a cursor',
        tier: 'filter',
        runId: 'walk',
        startedAt: T0,
        cronRun: { runId, step: 2, so: {} },
      }),
    ).rejects.toThrow();
    const after = await t.run((ctx) => ctx.db.get(runId));
    expect(after?.chain?.open).toBe(1);
    expect(after?.error).toBeDefined();
    // The head closes its own branch: the run closes, failed.
    await t.mutation(internal.cronRuns.chainStep, { runId, closed: 1, head: true });
    expect(await t.run((ctx) => ctx.db.get(runId))).toMatchObject({
      outcome: 'failed',
      chain: expect.objectContaining({ open: 0 }),
    });
  });
});
