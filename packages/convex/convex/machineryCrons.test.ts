/**
 * The crons' reads (D343, D347, B01-8b). What matters:
 *
 *  - **One verdict.** Every view's `liveness` is core's `cronLiveness` over the `inputs` it sends,
 *    at the caller's clamped `now`, so the web re-reading the inputs on its own clock agrees.
 *  - **Sparse is honest.** A `sparse` cron's view says so (`record`), its inputs carry the hour's
 *    floor, and its hour-old quiet tick is on time; its strip is what was recorded.
 *  - **Every read is admin's** and bounded (the harness counts ranges and documents read, and one
 *    `.paginate()` per execution).
 *
 * The recorder (`cronRuns.ts`) is another builder's: these tests write `cronHeartbeats`,
 * `cronTicks`, `cronRuns` and `runEvents` rows directly, as the design's write rules have the
 * dispatchers write them (ticks packed by core's `packTick`; an hourly bucket for a job ticking more
 * often than every 30 minutes, a daily one otherwise; at most 60 ticks a row).
 */
import {
  CRON_SPARSE_QUIET_FLOOR_MS,
  CRON_TICK_CODES,
  cronLiveness,
  cronTickBucketMs,
  cronTickBucketStart,
  MACHINERY_READ_AHEAD_MS,
  packTick,
} from '@skating/core';
import { getFunctionName } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import {
  CRON_JOBS,
  CRON_RECORDS_JOB,
  cronJob,
  cronPeriodMs,
  FREQUENT_CRON_RECORD,
  overdueBeforeChange,
  scheduleKeyOf,
  scheduleMoved,
  scheduleOfKey,
  scheduleSinceOf,
} from './cronJobs';
import { TICK_ROW_MAX, watchUnrecordedCrons } from './cronRuns';
import {
  cronWorkOf,
  ERASURE_SETTLE_CRON,
  HEALTH_WORK_CAP,
  HEALTH_WORK_OF,
  NO_WORK,
} from './lib/cronJobState';
import type { FailingJob } from './lib/enums';
import {
  CRON_JOB_NAMES,
  cronJobViews,
  cronLivenessInputOf,
  RUNS_PAGE_SIZE,
  STRIP_MAX_TICKS,
  STRIP_ROWS,
} from './machineryCrons';
import { EVENTS_PAGE_SIZE } from './machineryRuns';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Friday 27 November 2026, 14:00 UTC. */
const NOW = Date.UTC(2026, 10, 27, 14, 0);

const POLL = 'poll for new satellite imagery';
const PUMP = 'pump live satellite imagery';
const INDEX = 'rebuild the live imagery index';
const WATCH = 'watch for the imagery season to open';
const FLUSH = 'flush notification queue';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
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

let seq = 0;
async function seedUser(t: T, role: 'member' | 'moderator' | 'admin', name: string = role) {
  const subject = `crons-${role}-${seq++}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: name,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: NOW - 400 * DAY,
      profileImageUrl: `https://img/${subject}`,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

type Heartbeat = Omit<Doc<'cronHeartbeats'>, '_id' | '_creationTime' | 'job'>;
async function seedHeartbeat(t: T, job: string, hb: Heartbeat) {
  return await t.run((ctx) => ctx.db.insert('cronHeartbeats', { job, ...hb }));
}

type Run = Partial<Omit<Doc<'cronRuns'>, '_id' | '_creationTime'>>;
async function seedRun(t: T, job: string, over: Run = {}): Promise<Id<'cronRuns'>> {
  return await t.run((ctx) =>
    ctx.db.insert('cronRuns', {
      job,
      startedAt: NOW - HOUR,
      finishedAt: NOW - HOUR + 2_000,
      outcome: 'ok',
      trigger: 'cron',
      keepUntil: NOW + 30 * DAY,
      ...over,
    }),
  );
}

/** Ticks written as the recorder writes them: one row per bucket, packed, durations in step. */
async function seedTicks(t: T, job: string, ticks: { at: number; code: number; ms?: number }[]) {
  const entry = CRON_JOBS.find((j) => j.name === job);
  if (entry === undefined) throw new Error(`no cron ${job}`);
  const bucketMs = cronTickBucketMs(cronPeriodMs(entry.schedule));
  const rows = new Map<number, { ticks: number[]; ms: number[] }>();
  for (const tick of [...ticks].sort((a, b) => a.at - b.at)) {
    const start = cronTickBucketStart(tick.at, bucketMs);
    const row = rows.get(start) ?? { ticks: [], ms: [] };
    row.ticks.push(packTick((tick.at - start) / 1000, tick.code));
    row.ms.push(tick.ms ?? 40);
    if (row.ticks.length > TICK_ROW_MAX) throw new Error('a tick row holds at most TICK_ROW_MAX');
    rows.set(start, row);
  }
  await t.run(async (ctx) => {
    for (const [bucketStart, row] of rows) {
      await ctx.db.insert('cronTicks', {
        job,
        bucketStart,
        bucketMs,
        ...row,
        keepUntil: bucketStart + 35 * DAY,
      });
    }
  });
}

const page = (numItems: number, cursor: string | null = null) => ({ numItems, cursor });

describe('who reads', () => {
  test('a moderator and a member are refused each read; an admin is served', async () => {
    const t = harness();
    const runId = await seedRun(t, PUMP);
    const reads = (as: Awaited<ReturnType<typeof seedUser>>['as']) => [
      as.query(api.machineryCrons.jobs, { names: [PUMP] }),
      as.query(api.machineryCrons.strip, { job: PUMP, from: NOW - HOUR, to: NOW }),
      as.query(api.machineryCrons.runsPage, { job: PUMP, filter: 'all', paginationOpts: page(5) }),
      as.query(api.machineryCrons.runLog, { runId, paginationOpts: page(5) }),
    ];
    for (const role of ['moderator', 'member'] as const) {
      const { as } = await seedUser(t, role);
      for (const read of reads(as)) await expect(read).rejects.toThrow();
    }
    for (const read of reads(t)) await expect(read).rejects.toThrow();
    const { as } = await seedUser(t, 'admin');
    for (const read of reads(as)) await expect(read).resolves.toBeDefined();
  });
});

describe('jobs', () => {
  test('every registered cron reads never before its first tick, its entry’s facts beside it', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const views = await as.query(api.machineryCrons.jobs, { names: [...CRON_JOB_NAMES], now: NOW });
    // As many as the registry holds, whatever that is (a cron added is one more read).
    expect(views).toHaveLength(CRON_JOBS.length);
    expect(views.map((j) => j.job)).toEqual(CRON_JOBS.map((j) => j.name));
    for (const [i, view] of views.entries()) {
      const entry = CRON_JOBS[i] as (typeof CRON_JOBS)[number];
      expect(view.liveness).toEqual({ state: 'never' });
      expect(view.lastRun).toBeNull();
      expect(view.record).toBe(entry.record);
      expect(view.pipeline).toBe(entry.pipeline);
      // A sparse cron's inputs carry the hour's floor; one recorded every tick carries none.
      expect(view.inputs).toEqual(
        entry.record === 'sparse' ? { quietFloorMs: CRON_SPARSE_QUIET_FLOOR_MS } : {},
      );
    }
    // The four crons that tick every one to five minutes are the sparse ones (the founder's fork 1).
    expect(FREQUENT_CRON_RECORD).toBe('sparse');
    expect(views.filter((j) => j.record === 'sparse')).toHaveLength(4);
    expect(views[0]?.title).toBe('Flush notification queue');
  });

  test('in the order asked, each name once, a name not in the registry left out', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const views = await as.query(api.machineryCrons.jobs, {
      names: [INDEX, 'toString', POLL, INDEX, 'no such cron'],
    });
    expect(views.map((j) => j.job)).toEqual([INDEX, POLL]);
    expect(await as.query(api.machineryCrons.jobs, { names: [] })).toEqual([]);
  });

  test('each state, and every verdict is core’s rule over the inputs it sends', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const failedRun = await seedRun(t, POLL, {
      outcome: 'failed',
      error: 'catalog 503',
      detail: 'window 2026-11-20 → 2026-11-27',
    });
    // ok: the pump ticked a minute ago.
    await seedHeartbeat(t, PUMP, { lastTickAt: NOW - MINUTE, lastOutcome: 'ok', lastMs: 30 });
    // failed: the poll's last tick failed an hour ago, inside its six hours.
    await seedHeartbeat(t, POLL, {
      lastTickAt: NOW - HOUR,
      lastOutcome: 'failed',
      lastError: 'catalog 503',
      lastRunId: failedRun,
    });
    // late: the index quiet for 25 minutes (2E is 20).
    await seedHeartbeat(t, INDEX, { lastTickAt: NOW - 25 * MINUTE, lastOutcome: 'ok' });
    // running: the hazard refresh began 5 minutes ago; killed: the geometry began 40 minutes ago,
    // past the measured 30-minute action limit and its minute.
    await seedHeartbeat(t, 'refresh hazard weather', {
      lastTickAt: NOW - HOUR,
      lastOutcome: 'ok',
      runningSince: NOW - 5 * MINUTE,
    });
    await seedHeartbeat(t, 'compute body geometry facts', {
      lastTickAt: NOW - 45 * MINUTE,
      lastOutcome: 'ok',
      runningSince: NOW - 40 * MINUTE,
    });
    // stalled: the bounty expiry quiet for three days (10E is 60 hours).
    await seedHeartbeat(t, 'expire bounties', { lastTickAt: NOW - 3 * DAY, lastOutcome: 'worked' });
    // A daily cron: due 11:30 today, ticked yesterday — late past 12:30, its next time sent.
    await seedHeartbeat(t, WATCH, {
      lastTickAt: Date.UTC(2026, 10, 26, 11, 30, 2),
      lastOutcome: 'ok',
    });
    const names = [
      PUMP,
      POLL,
      INDEX,
      'refresh hazard weather',
      'compute body geometry facts',
      'expire bounties',
      WATCH,
      FLUSH,
    ];
    const views = await as.query(api.machineryCrons.jobs, { names, now: NOW });
    expect(views.map((j) => [j.job, j.liveness.state])).toEqual([
      [PUMP, 'ok'],
      [POLL, 'failed'],
      [INDEX, 'late'],
      ['refresh hazard weather', 'running'],
      ['compute body geometry facts', 'killed'],
      ['expire bounties', 'stalled'],
      [WATCH, 'late'],
      [FLUSH, 'never'],
    ]);
    for (const view of views) {
      expect(view.liveness).toEqual(cronLiveness(view.inputs, view.schedule, NOW));
    }
    const poll = views[1];
    expect(poll?.inputs).toEqual({ lastTickAt: NOW - HOUR, lastOutcome: 'failed' });
    expect(poll?.schedule).toEqual({ every: 6 * HOUR });
    expect(poll?.lastRun).toEqual({
      id: failedRun,
      startedAt: NOW - HOUR,
      outcome: 'failed',
      counts: null,
      // The run's headline, for the card (*6 new*).
      detail: 'window 2026-11-20 → 2026-11-27',
    });
    expect(views[6]?.liveness).toMatchObject({ nextAt: Date.UTC(2026, 10, 27, 11, 30) });
    expect(views[6]?.schedule).toEqual({ daily: { hourUTC: 11, minuteUTC: 30 } });
  });

  test('a sparse cron’s quiet tick an hour old is on time; two hours of silence is late', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedHeartbeat(t, FLUSH, { lastTickAt: NOW - HOUR - 30_000, lastOutcome: 'ok' });
    const [flush] = await as.query(api.machineryCrons.jobs, { names: [FLUSH], now: NOW });
    expect(flush?.record).toBe('sparse');
    expect(flush?.inputs.quietFloorMs).toBe(HOUR);
    expect(flush?.liveness).toMatchObject({ state: 'ok', expectedMs: HOUR });
    // The web, re-reading the same inputs on its clock two hours on, calls it late.
    expect(
      cronLiveness(flush?.inputs ?? {}, flush?.schedule ?? { every: MINUTE }, NOW + HOUR).state,
    ).toBe('late');
  });

  test('the caller’s clock moves a cron late, but only within a minute ahead of the server’s', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedHeartbeat(t, PUMP, { lastTickAt: NOW - 5 * MINUTE - 30_000, lastOutcome: 'ok' });
    const liveness = async (now?: number) =>
      (
        await as.query(
          api.machineryCrons.jobs,
          now === undefined ? { names: [PUMP] } : { names: [PUMP], now },
        )
      )[0]?.liveness;
    // Five and a half minutes, inside 2E (six): on time by the server's clock and by a bad one.
    expect((await liveness())?.state).toBe('ok');
    expect((await liveness(Number.NaN))?.state).toBe('ok');
    expect((await liveness(NOW - 30 * MINUTE))?.state).toBe('ok');
    // A client a minute on sees it late; one claiming a day on is held to that minute (core's
    // MACHINERY_READ_AHEAD_MS: the ten-minute read clock is only ever granted behind).
    expect((await liveness(NOW + MINUTE))?.state).toBe('late');
    // (The harness's clock moves a millisecond a call, so the quiet is read to the second.)
    const held = await liveness(NOW + DAY);
    expect(held?.state).toBe('late');
    expect(held && 'quietMs' in held ? Math.floor(held.quietMs / 1000) : null).toBe(
      330 + MACHINERY_READ_AHEAD_MS / 1000,
    );
  });
});

describe('strip', () => {
  test('a mutation job’s durations are null (its clock is frozen), never a real 0 ms', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const FLUSH = 'flush notification queue';
    expect(CRON_JOBS.find((j) => j.name === FLUSH)?.kind).toBe('mutation');
    await seedTicks(t, FLUSH, [
      { at: NOW - 30 * MINUTE, code: 0, ms: 0 },
      { at: NOW - 10 * MINUTE, code: CRON_TICK_CODES.failed, ms: 0 },
    ]);
    const strip = await as.query(api.machineryCrons.strip, {
      job: FLUSH,
      from: NOW - HOUR,
      to: NOW,
    });
    expect(strip.ticks.map((k) => k.ms)).toEqual([null, null]);
    await seedRun(t, FLUSH, {
      startedAt: NOW - MINUTE,
      finishedAt: NOW - MINUTE,
      outcome: 'failed',
    });
    const runs = await as.query(api.machineryCrons.runsPage, {
      job: FLUSH,
      filter: 'all',
      paginationOpts: page(25),
    });
    expect(runs.page.map((r) => r.durationMs)).toEqual([null]);
  });

  test('a row written out of order, at the recorder’s cap, reads oldest first', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // A pump hour holding TICK_ROW_MAX ticks (manual presses beside the cron's), stored newest first.
    const bucketStart = cronTickBucketStart(NOW - HOUR, HOUR);
    const ats = Array.from(
      { length: TICK_ROW_MAX },
      (_, i) => bucketStart + (TICK_ROW_MAX - i) * 10_000,
    );
    await t.run((ctx) =>
      ctx.db.insert('cronTicks', {
        job: PUMP,
        bucketStart,
        bucketMs: HOUR,
        ticks: ats.map((at) => packTick((at - bucketStart) / 1000, 0)),
        ms: ats.map(() => 7),
        keepUntil: NOW + 35 * DAY,
      }),
    );
    const strip = await as.query(api.machineryCrons.strip, {
      job: PUMP,
      from: bucketStart,
      to: bucketStart + HOUR,
    });
    expect(strip.ticks).toHaveLength(TICK_ROW_MAX);
    expect(strip.ticks.map((k) => k.at)).toEqual([...ats].sort((a, b) => a - b));
    expect(new Set(strip.ticks.map((k) => k.ms))).toEqual(new Set([7]));
  });

  test('the pump’s ticks over twelve hours, oldest first, unpacked, nothing outside the range', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const ticks = Array.from({ length: 13 * 20 }, (_, i) => ({
      at: NOW - 13 * HOUR + i * 3 * MINUTE + 4_000,
      code: i % 50 === 7 ? CRON_TICK_CODES.failed : i % 9 === 0 ? CRON_TICK_CODES.worked : 0,
      ms: 30 + i,
    }));
    await seedTicks(t, PUMP, ticks);
    // Another cron's rows are never read into this one's strip.
    await seedTicks(t, INDEX, [{ at: NOW - HOUR, code: 0 }]);
    const from = NOW - 12 * HOUR;
    const strip = await as.query(api.machineryCrons.strip, { job: PUMP, from, to: NOW });
    const expected = ticks.filter((k) => k.at >= from && k.at <= NOW);
    expect(strip.truncated).toBe(false);
    expect(strip.ticks).toEqual(expected.map((k) => ({ at: k.at, code: k.code, ms: k.ms })));
    expect(strip.ticks.some((k) => k.code === CRON_TICK_CODES.failed)).toBe(true);
  });

  test('a daily row that began before the range still gives up the ticks inside it', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // The poll ticks every six hours: a daily bucket. Today's 00:00 row holds 01:00, 07:00, 13:00.
    await seedTicks(t, POLL, [
      { at: Date.UTC(2026, 10, 27, 1), code: 1 },
      { at: Date.UTC(2026, 10, 27, 7), code: 0 },
      { at: Date.UTC(2026, 10, 27, 13), code: 2 },
    ]);
    const strip = await as.query(api.machineryCrons.strip, {
      job: POLL,
      from: Date.UTC(2026, 10, 27, 6),
      to: NOW,
    });
    expect(strip.ticks.map((k) => [k.at, k.code])).toEqual([
      [Date.UTC(2026, 10, 27, 7), 0],
      [Date.UTC(2026, 10, 27, 13), 2],
    ]);
  });

  test('a sparse cron’s strip is what was recorded: one quiet tick an hour, every failure', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedTicks(t, FLUSH, [
      { at: NOW - 3 * HOUR + 20_000, code: 0 },
      { at: NOW - 2 * HOUR + 20_000, code: 0 },
      { at: NOW - 2 * HOUR + 17 * MINUTE, code: CRON_TICK_CODES.failed },
      { at: NOW - HOUR + 20_000, code: 0 },
    ]);
    const strip = await as.query(api.machineryCrons.strip, {
      job: FLUSH,
      from: NOW - 4 * HOUR,
      to: NOW,
    });
    expect(strip.ticks.map((k) => k.code)).toEqual([0, 0, 2, 0]);
  });

  test('bounded: the newest rows and ticks kept, and it says it was cut', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // A row an hour for STRIP_ROWS + 5 hours, one tick each.
    const hours = STRIP_ROWS + 5;
    await seedTicks(
      t,
      PUMP,
      Array.from({ length: hours }, (_, i) => ({ at: NOW - (hours - i) * HOUR + MINUTE, code: 0 })),
    );
    const strip = await as.query(api.machineryCrons.strip, {
      job: PUMP,
      from: NOW - 400 * DAY,
      to: NOW,
    });
    expect(strip.truncated).toBe(true);
    expect(strip.ticks).toHaveLength(STRIP_ROWS);
    expect(strip.ticks.at(-1)?.at).toBe(NOW - HOUR + MINUTE);
    // A range read backwards, or not a number, is empty.
    expect(await as.query(api.machineryCrons.strip, { job: PUMP, from: NOW, to: NOW - 1 })).toEqual(
      {
        ticks: [],
        truncated: false,
      },
    );
    expect(
      await as.query(api.machineryCrons.strip, { job: PUMP, from: Number.NaN, to: NOW }),
    ).toEqual({ ticks: [], truncated: false });
  });

  test('rows cut from before the range are not a cut: every tick in it came back', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // An hour row each for STRIP_ROWS hours inside the range and ten before it: the read reaches a
    // day before `from` (a daily row may start there), so the oldest of those are what's left out.
    const hours = STRIP_ROWS + 10;
    await seedTicks(
      t,
      PUMP,
      Array.from({ length: hours }, (_, i) => ({ at: NOW - (i + 1) * HOUR + MINUTE, code: 0 })),
    );
    const strip = await as.query(api.machineryCrons.strip, {
      job: PUMP,
      from: NOW - STRIP_ROWS * HOUR,
      to: NOW,
    });
    expect(strip.ticks).toHaveLength(STRIP_ROWS);
    expect(strip.ticks[0]?.at).toBe(NOW - STRIP_ROWS * HOUR + MINUTE);
    expect(strip.truncated).toBe(false);
  });

  test('the tick bound filled exactly at a row’s end: an older tick says it was cut, none says not', async () => {
    const perRow = 50;
    const fullRows = STRIP_MAX_TICKS / perRow;
    expect(Number.isInteger(fullRows)).toBe(true);
    const seed = async (t: ReturnType<typeof harness>, rows: number) =>
      await t.run(async (ctx) => {
        for (let h = 0; h < rows; h++) {
          await ctx.db.insert('cronTicks', {
            job: FLUSH,
            bucketStart: cronTickBucketStart(NOW - (h + 1) * HOUR, HOUR),
            bucketMs: HOUR,
            ticks: Array.from({ length: perRow }, (_, i) =>
              packTick(i * 60, CRON_TICK_CODES.failed),
            ),
            ms: Array.from({ length: perRow }, () => 5),
            keepUntil: NOW + DAY,
          });
        }
      });
    const args = { job: FLUSH, from: NOW - 30 * DAY, to: NOW };

    // Exactly the bound, nothing older: every tick came back.
    const exact = harness();
    await seed(exact, fullRows);
    const all = await (await seedUser(exact, 'admin')).as.query(api.machineryCrons.strip, args);
    expect(all.ticks).toHaveLength(STRIP_MAX_TICKS);
    expect(all.truncated).toBe(false);

    // One row older than the bound: its failures were left out, and the strip says so.
    const over = harness();
    await seed(over, fullRows + 1);
    const cut = await (await seedUser(over, 'admin')).as.query(api.machineryCrons.strip, args);
    expect(cut.ticks).toHaveLength(STRIP_MAX_TICKS);
    expect(cut.truncated).toBe(true);
    expect(cut.ticks[0]?.at).toBe(cronTickBucketStart(NOW - fullRows * HOUR, HOUR));
  });

  test('past the tick bound, the newest ticks are kept', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // A one-minute cron failing every minute: 60 ticks an hour, past the bound in under 90 hours.
    const hours = Math.ceil(STRIP_MAX_TICKS / 60) + 2;
    await t.run(async (ctx) => {
      for (let h = 0; h < hours; h++) {
        const bucketStart = cronTickBucketStart(NOW - (h + 1) * HOUR, HOUR);
        await ctx.db.insert('cronTicks', {
          job: FLUSH,
          bucketStart,
          bucketMs: HOUR,
          ticks: Array.from({ length: 60 }, (_, i) => packTick(i * 60, CRON_TICK_CODES.failed)),
          ms: Array.from({ length: 60 }, () => 5),
          keepUntil: NOW + DAY,
        });
      }
    });
    const strip = await as.query(api.machineryCrons.strip, {
      job: FLUSH,
      from: NOW - 30 * DAY,
      to: NOW,
    });
    expect(strip.truncated).toBe(true);
    expect(strip.ticks).toHaveLength(STRIP_MAX_TICKS);
    expect(strip.ticks.at(-1)?.at).toBe(NOW - HOUR + 59 * MINUTE);
    const ats = strip.ticks.map((k) => k.at);
    expect([...ats].sort((a, b) => a - b)).toEqual(ats);
  });
});

describe('runsPage', () => {
  test('newest first, 25 a page at most, this cron’s only; Failed reads the failed', async () => {
    const t = harness();
    const { as, id: presser } = await seedUser(t, 'admin', 'Sam Presser');
    for (let i = 0; i < 30; i++) {
      await seedRun(t, PUMP, {
        startedAt: NOW - (30 - i) * MINUTE,
        finishedAt: NOW - (30 - i) * MINUTE + 1_000,
        outcome: i % 10 === 3 ? 'failed' : 'ok',
        counts: { landed: i },
      });
    }
    await seedRun(t, POLL, { outcome: 'failed' });
    const manual = await seedRun(t, PUMP, {
      startedAt: NOW - 10_000,
      finishedAt: NOW - 5_000,
      trigger: 'manual',
      byUserId: presser,
      season: 'winter-2026-27',
      detail: 'Started 2 cuts',
    });
    const first = await as.query(api.machineryCrons.runsPage, {
      job: PUMP,
      filter: 'all',
      paginationOpts: page(100),
    });
    expect(first.page).toHaveLength(RUNS_PAGE_SIZE);
    expect(first.isDone).toBe(false);
    expect(first.page[0]).toEqual({
      id: manual,
      job: PUMP,
      startedAt: NOW - 10_000,
      finishedAt: NOW - 5_000,
      outcome: 'ok',
      trigger: 'manual',
      by: { id: presser, name: 'Sam Presser', avatarUrl: expect.stringContaining('https://img/') },
      season: 'winter-2026-27',
      detail: 'Started 2 cuts',
      error: null,
      counts: null,
      durationMs: 5_000,
      // Not a chained run: no chain, no causes (B01-8c-2's widening).
      chain: null,
      causes: [],
      // Owing nothing (D387): both null, never a 0 that would read as all reported.
      owed: null,
      owedUntil: null,
    });
    expect(first.page[1]).toMatchObject({ by: null, trigger: 'cron', counts: { landed: 29 } });
    const second = await as.query(api.machineryCrons.runsPage, {
      job: PUMP,
      filter: 'all',
      paginationOpts: page(25, first.continueCursor),
    });
    expect(second.page).toHaveLength(6);
    expect(second.isDone).toBe(true);
    const failed = await as.query(api.machineryCrons.runsPage, {
      job: PUMP,
      filter: 'failed',
      paginationOpts: page(25),
    });
    expect(failed.page.map((r) => r.counts?.landed)).toEqual([23, 13, 3]);
    expect(failed.page.every((r) => r.outcome === 'failed' && r.job === PUMP)).toBe(true);
  });

  test('a run still owed carries what it waits on and until when (D387)', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // A flush tick whose delivery batch and receipt check haven't reported, due by 46 minutes on.
    const owedRun = await seedRun(t, FLUSH, {
      startedAt: NOW - 2 * MINUTE,
      finishedAt: NOW - 2 * MINUTE,
      counts: { written: 3 },
      owed: 2,
      owedUntil: NOW + 44 * MINUTE,
    });
    // One that has settled: owing nothing, its fields cleared.
    await seedRun(t, FLUSH, {
      startedAt: NOW - HOUR,
      finishedAt: NOW - HOUR,
      counts: { written: 1 },
    });
    const { page: rows } = await as.query(api.machineryCrons.runsPage, {
      job: FLUSH,
      filter: 'all',
      paginationOpts: page(5),
    });
    expect(rows.map((r) => [r.id, r.owed, r.owedUntil])).toEqual([
      [owedRun, 2, NOW + 44 * MINUTE],
      [expect.anything(), null, null],
    ]);
    // A chain-free mutation run still owed: no duration, and never closed as cut off.
    expect(rows[0]).toMatchObject({ outcome: 'ok', durationMs: null, chain: null });
  });

  test('a presser who left is named but shown without a face', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const gone = await seedUser(t, 'admin', 'Gone Person');
    await t.run((ctx) => ctx.db.patch(gone.id, { status: 'deleted' as const }));
    await seedRun(t, POLL, { trigger: 'manual', byUserId: gone.id });
    const { page: rows } = await as.query(api.machineryCrons.runsPage, {
      job: POLL,
      filter: 'all',
      paginationOpts: page(0),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.by).toEqual({ id: gone.id, name: 'Gone Person', avatarUrl: null });
    // A profile erased outright: no name, no face, the run still listed.
    const erased = await seedUser(t, 'admin', 'Erased');
    await seedRun(t, POLL, { trigger: 'manual', byUserId: erased.id, startedAt: NOW });
    // Before: a presser with no picture has no face.
    await t.run((ctx) => ctx.db.patch(erased.id, { profileImageUrl: undefined }));
    const before = await as.query(api.machineryCrons.runsPage, {
      job: POLL,
      filter: 'all',
      paginationOpts: page(5),
    });
    expect(before.page[0]?.by).toEqual({ id: erased.id, name: 'Erased', avatarUrl: null });
    await t.run((ctx) => ctx.db.delete(erased.id));
    const after = await as.query(api.machineryCrons.runsPage, {
      job: POLL,
      filter: 'all',
      paginationOpts: page(5),
    });
    expect(after.page[0]?.by).toEqual({ id: erased.id, name: '', avatarUrl: null });
  });
});

describe('runsPage: a chained run (B01-8c-2)', () => {
  const APPEND = 'append daily weather archive';
  test('an open chain has no duration and sends its chain; a closed one its whole length', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedRun(t, APPEND, {
      startedAt: NOW - DAY,
      finishedAt: NOW - DAY + 40 * MINUTE,
      chain: { open: 0, steps: 77, progressAt: NOW - DAY + 40 * MINUTE, lines: 12 },
      counts: { cellsStored: 3_043 },
    });
    await seedRun(t, APPEND, {
      startedAt: NOW - 10 * MINUTE,
      finishedAt: NOW - 10 * MINUTE,
      chain: { open: 1, steps: 9, progressAt: NOW - MINUTE, lines: 3, linesDropped: 4 },
      causes: [
        {
          cause: 'timeout',
          count: 3,
          sampleKey: '44.1:-72.2',
          sampleText: 'fetch https://api.open-meteo.com/v1/forecast?latitude=44&apikey=abc failed',
          sampleAt: NOW - 2 * MINUTE,
        },
      ],
    });
    const runs = await as.query(api.machineryCrons.runsPage, {
      job: APPEND,
      filter: 'all',
      paginationOpts: page(5),
    });
    expect(runs.page.map((r) => r.durationMs)).toEqual([null, 40 * MINUTE]);
    expect(runs.page[0]?.chain).toEqual({
      open: 1,
      steps: 9,
      progressAt: NOW - MINUTE,
      lines: 3,
      linesDropped: 4,
    });
    expect(runs.page[1]?.chain?.linesDropped).toBe(0);
    // The sample reaches the page without its query string (core's redactSample, again at the read).
    expect(runs.page[0]?.causes).toEqual([
      {
        cause: 'timeout',
        count: 3,
        sampleKey: '44.1:-72.2',
        sampleText: 'fetch https://api.open-meteo.com/v1/forecast failed',
        sampleAt: NOW - 2 * MINUTE,
      },
    ]);
    expect(JSON.stringify(runs.page)).not.toMatch(/apikey|latitude=/);
  });
});

describe('runLog', () => {
  test('a run’s lines, newest first, 200 a page; another run’s and an import’s never', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const runId = await seedRun(t, POLL);
    const other = await seedRun(t, POLL, { startedAt: NOW - 2 * HOUR });
    await t.run(async (ctx) => {
      for (let i = 0; i < 230; i++) {
        await ctx.db.insert('runEvents', {
          cronRunId: runId,
          seq: i,
          at: NOW - HOUR + i,
          loggedAt: NOW - HOUR + i,
          kind: i === 0 ? ('stage' as const) : ('line' as const),
          text: `line ${i}`,
          keepUntil: NOW + 30 * DAY,
        });
      }
      await ctx.db.insert('runEvents', {
        cronRunId: other,
        seq: 0,
        at: NOW,
        loggedAt: NOW,
        kind: 'line' as const,
        text: 'the other run',
        keepUntil: NOW + 30 * DAY,
      });
    });
    const first = await as.query(api.machineryCrons.runLog, { runId, paginationOpts: page(1000) });
    expect(first.page).toHaveLength(EVENTS_PAGE_SIZE);
    expect(first.page[0]).toEqual({
      seq: 229,
      loggedAt: NOW - HOUR + 229,
      kind: 'line',
      text: 'line 229',
      dropped: null,
    });
    const rest = await as.query(api.machineryCrons.runLog, {
      runId,
      paginationOpts: page(200, first.continueCursor),
    });
    expect(rest.page.map((e) => e.seq)).toEqual(Array.from({ length: 30 }, (_, i) => 29 - i));
    expect(rest.isDone).toBe(true);
    expect([...first.page, ...rest.page].some((e) => e.text === 'the other run')).toBe(false);
  });
});

describe('the rule’s inputs carry who started a run under way (Ma27 (b))', () => {
  const hb = (fields: Partial<Doc<'cronHeartbeats'>>) =>
    ({ job: 'x', ...fields }) as Doc<'cronHeartbeats'>;
  test('the trigger with its stamp, never without one; the rule doesn’t read it', () => {
    const entry = {
      record: 'every' as const,
      schedule: { every: { minutes: 3 } },
      runsOn: 'both' as const,
    };
    const pressed = hb({
      runningSince: 5,
      runningTrigger: 'manual',
      runningByUserId: 'p' as Doc<'cronHeartbeats'>['runningByUserId'],
    });
    expect(cronLivenessInputOf(entry, pressed)).toEqual({
      runningSince: 5,
      runningTrigger: 'manual',
    });
    // A run chained by another job is manual with no presser: nobody pressed Run now.
    expect(cronLivenessInputOf(entry, hb({ runningSince: 5, runningTrigger: 'manual' }))).toEqual({
      runningSince: 5,
    });
    expect(cronLivenessInputOf(entry, hb({ runningTrigger: 'cron' }))).toEqual({});
    expect(cronLivenessInputOf(entry, hb({ runningSince: 5 }))).toEqual({ runningSince: 5 });
    const schedule = { every: 3 * MINUTE };
    const at = 5 + 40 * MINUTE;
    expect(cronLiveness({ runningSince: 5, runningTrigger: 'cron' }, schedule, at)).toEqual(
      cronLiveness({ runningSince: 5 }, schedule, at),
    );
  });
});

describe('a cron whose schedule a deploy moved (Ma250)', () => {
  // Dev on 7 Dec: the recurrence check moved from every 24 hours to 03:00 UTC by a deploy on 6 Dec,
  // after the cron records' daily tick at 10:50, and its last tick ran on the old phase on 5 Dec.
  const JOB = 'recompute hazard recurrence at the rollover';
  const OLD_KEY = '{"every":{"hours":24}}';
  const LAST = Date.UTC(2026, 11, 5, 18, 0);
  const KEPT = Date.UTC(2026, 11, 6, 10, 50);
  const AT = Date.UTC(2026, 11, 7, 1, 41);
  const DUE = Date.UTC(2026, 11, 7, 3, 0);
  /** A daily job's grace: a twelfth of a day, at most an hour. */
  const GRACE = HOUR;

  type As = Awaited<ReturnType<typeof seedUser>>['as'];
  async function verdict(as: As, now: number) {
    vi.setSystemTime(now);
    const [view] = await as.query(api.machineryCrons.jobs, { names: [JOB], now });
    const summary = await as.query(api.machineryHealth.summary, { now });
    const health = summary.crons.find((c) => c.job === JOB);
    // Health and the cron cards read one verdict, and the web's clock re-reads it from the inputs.
    expect(health?.inputs).toEqual(view?.inputs);
    expect(view?.liveness).toEqual(cronLiveness(view?.inputs ?? {}, view?.schedule ?? DAILY, now));
    return view;
  }
  const DAILY = { daily: { hourUTC: 3, minuteUTC: 0 } };

  test('the registry has it at 03:00 UTC', () => {
    const entry = cronJob(JOB);
    expect(entry?.schedule).toEqual(DAILY);
    expect(scheduleKeyOf(entry ?? { schedule: DAILY })).not.toBe(OLD_KEY);
  });

  test('not late before its first due time under the new schedule, though its old tick is', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedHeartbeat(t, JOB, { lastTickAt: LAST, lastOutcome: 'ok', scheduleKey: OLD_KEY });
    await seedHeartbeat(t, CRON_RECORDS_JOB, {
      lastTickAt: KEPT,
      lastOkAt: KEPT,
      lastOutcome: 'ok',
    });
    const view = await verdict(as, AT);
    expect(view?.inputs.scheduleSince).toBe(KEPT);
    expect(view?.liveness).toMatchObject({ state: 'ok', lastTickAt: LAST, nextAt: DUE });
    expect(view?.liveness).toMatchObject({ quietMs: AT - LAST });
    // Through the grace on its first new due time, and late past it with no run.
    expect((await verdict(as, DUE + GRACE))?.liveness.state).toBe('ok');
    expect((await verdict(as, DUE + GRACE + 1))?.liveness.state).toBe('late');
  });

  test('once the change is seen, it is judged from the change', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedHeartbeat(t, JOB, {
      lastTickAt: LAST,
      lastOutcome: 'ok',
      scheduleKey: scheduleKeyOf({ schedule: DAILY }),
      scheduleChangedAt: KEPT + DAY,
    });
    const view = await verdict(as, KEPT + DAY + HOUR);
    expect(view?.inputs.scheduleSince).toBe(KEPT + DAY);
    expect(view?.liveness).toMatchObject({ state: 'ok', nextAt: DUE + DAY });
    expect((await verdict(as, DUE + DAY + GRACE + 1))?.liveness.state).toBe('late');
  });

  test('with nothing to say when the move landed, it is judged from its last tick (late)', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedHeartbeat(t, JOB, { lastTickAt: LAST, lastOutcome: 'ok', scheduleKey: OLD_KEY });
    const view = await verdict(as, AT);
    expect(view?.inputs.scheduleSince).toBe(LAST);
    expect(view?.liveness.state).toBe('late');
  });

  test('a cron already late under its old schedule stays late after the move', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // Every 24 hours reads late past 48 hours of quiet: by 5 Dec 18:00, before the records' tick.
    const stale = Date.UTC(2026, 11, 3, 17, 0);
    await seedHeartbeat(t, JOB, { lastTickAt: stale, lastOutcome: 'ok', scheduleKey: OLD_KEY });
    await seedHeartbeat(t, CRON_RECORDS_JOB, {
      lastTickAt: KEPT,
      lastOkAt: KEPT,
      lastOutcome: 'ok',
    });
    const view = await verdict(as, AT);
    expect(view?.inputs.scheduleSince).toBeUndefined();
    expect(view?.liveness.state).toBe('late');
  });

  test('an unchanged schedule reads as before: a missed run is late, and the records go unread', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const key = scheduleKeyOf({ schedule: DAILY });
    await seedHeartbeat(t, JOB, {
      lastTickAt: Date.UTC(2026, 11, 5, 3, 0),
      lastOutcome: 'ok',
      scheduleKey: key,
    });
    await seedHeartbeat(t, CRON_RECORDS_JOB, { lastTickAt: AT, lastOkAt: AT, lastOutcome: 'ok' });
    const view = await verdict(as, AT);
    expect(view?.inputs.scheduleSince).toBeUndefined();
    expect(view?.liveness).toMatchObject({ state: 'late', nextAt: Date.UTC(2026, 11, 6, 3, 0) });
  });

  test('a new cron never run is quiet until its first due time after recording began, then late', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedHeartbeat(t, JOB, {
      watchedSince: KEPT,
      scheduleKey: scheduleKeyOf({ schedule: DAILY }),
    });
    expect((await verdict(as, AT))?.liveness).toMatchObject({
      state: 'never',
      nextAt: DUE,
      overdue: null,
    });
    expect((await verdict(as, DUE + GRACE + 1))?.liveness).toMatchObject({ overdue: 'late' });
  });

  test('a never-run cron moved before its first due time is quiet until the new one', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedHeartbeat(t, JOB, { watchedSince: LAST - DAY, scheduleKey: OLD_KEY });
    await seedHeartbeat(t, CRON_RECORDS_JOB, {
      lastTickAt: KEPT,
      lastOkAt: KEPT,
      lastOutcome: 'ok',
    });
    expect((await verdict(as, AT))?.liveness).toMatchObject({ state: 'never', overdue: null });
  });

  test('scheduleSinceOf, by hand', () => {
    const entry = { schedule: { daily: { hourUTC: 3, minuteUTC: 0 } }, record: 'every' as const };
    const key = scheduleKeyOf(entry);
    expect(scheduleSinceOf(entry, null, KEPT)).toBeUndefined();
    // A row from before the keys: nothing tells.
    expect(scheduleSinceOf(entry, { lastTickAt: LAST }, KEPT)).toBeUndefined();
    expect(scheduleSinceOf(entry, { lastTickAt: LAST, scheduleKey: key }, KEPT)).toBeUndefined();
    expect(
      scheduleSinceOf(entry, { lastTickAt: LAST, scheduleKey: key, scheduleChangedAt: 7 }, KEPT),
    ).toBe(7);
    expect(scheduleSinceOf(entry, { lastTickAt: LAST, scheduleKey: OLD_KEY }, KEPT)).toBe(KEPT);
    // A records' tick older than the cron's own last tick is no bound: the tick is.
    expect(scheduleSinceOf(entry, { lastTickAt: KEPT, scheduleKey: OLD_KEY }, LAST)).toBe(KEPT);
    // An old key that no longer parses can't be judged: no forgiveness.
    expect(scheduleSinceOf(entry, { lastTickAt: LAST, scheduleKey: '{"hourly":1}' }, KEPT)).toBe(
      undefined,
    );
    expect(scheduleSinceOf(entry, { lastTickAt: LAST, scheduleKey: 'not json' }, KEPT)).toBe(
      undefined,
    );
  });

  test('scheduleOfKey reads every registry schedule back, and nothing the registry could not hold', () => {
    for (const entry of CRON_JOBS) {
      expect(scheduleOfKey(scheduleKeyOf(entry))).not.toBeNull();
      expect(scheduleMoved(entry, scheduleKeyOf(entry))).toBe(false);
    }
    expect(scheduleOfKey('{"every":{"weeks":1}}')).toBeNull();
    expect(scheduleOfKey('{"daily":{"hourUTC":"x","minuteUTC":0}}')).toBeNull();
    expect(scheduleOfKey('{"daily":{"hourUTC":24,"minuteUTC":0}}')).toBeNull();
    expect(scheduleOfKey('{"daily":{"hourUTC":3,"minuteUTC":1.5}}')).toBeNull();
    expect(scheduleOfKey('{"weekly":{"dayOfWeek":"funday","hourUTC":1,"minuteUTC":0}}')).toBeNull();
    expect(scheduleOfKey('{"weekly":{"dayOfWeek":"saturday","hourUTC":5,"minuteUTC":0}}')).toEqual({
      weekly: { dayOfWeek: 6, hourUTC: 5, minuteUTC: 0 },
    });
  });

  test('the records job is the registry’s own cron records tick', () => {
    expect(getFunctionName(cronJob(CRON_RECORDS_JOB)?.fn as never)).toBe(
      getFunctionName(internal.cronRunJobs.prune),
    );
  });

  test('a row from before the keys is never judged overdue before a move it never had', () => {
    const entry = { schedule: DAILY, record: 'every' as const };
    expect(overdueBeforeChange(entry, { lastTickAt: LAST - 30 * DAY }, AT)).toBe(false);
    expect(
      overdueBeforeChange(entry, { lastTickAt: LAST - 30 * DAY, scheduleKey: OLD_KEY }, AT),
    ).toBe(true);
  });

  test('a key in another field order or unit is the same schedule, never a move', () => {
    const daily = { schedule: DAILY, record: 'every' as const };
    const hourly = { schedule: { every: { hours: 1 } }, record: 'every' as const };
    expect(scheduleMoved(daily, '{"daily":{"minuteUTC":0,"hourUTC":3}}')).toBe(false);
    expect(scheduleMoved(hourly, '{"every":{"minutes":60}}')).toBe(false);
    expect(scheduleMoved(hourly, '{"every":{"minutes":61}}')).toBe(true);
    expect(scheduleMoved(daily, '{"daily":{"hourUTC":3,"minuteUTC":5}}')).toBe(true);
    expect(scheduleMoved(daily, 'not json')).toBe(true);
    expect(scheduleMoved(daily, undefined)).toBe(false);
    const reordered = { lastTickAt: LAST, scheduleKey: '{"daily":{"minuteUTC":0,"hourUTC":3}}' };
    expect(scheduleSinceOf(daily, reordered, KEPT)).toBeUndefined();
  });

  test('the records’ heartbeat is read once a query, however many crons moved', async () => {
    const t = harness();
    const STANDING = 'demote inactive bodies at the rollover';
    await seedHeartbeat(t, JOB, { lastTickAt: LAST, lastOutcome: 'ok', scheduleKey: OLD_KEY });
    await seedHeartbeat(t, STANDING, { lastTickAt: LAST, lastOutcome: 'ok', scheduleKey: OLD_KEY });
    await seedHeartbeat(t, CRON_RECORDS_JOB, {
      lastTickAt: KEPT,
      lastOkAt: KEPT,
      lastOutcome: 'ok',
    });
    const reads = await t.run(async (ctx) => {
      const tables: string[] = [];
      const db = new Proxy(ctx.db, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target);
          if (prop !== 'query') return typeof value === 'function' ? value.bind(target) : value;
          return (table: string) => {
            tables.push(table);
            return (value as (t: string) => unknown).call(target, table);
          };
        },
      });
      const views = await cronJobViews({ ...ctx, db } as unknown as QueryCtx, [JOB, STANDING], AT);
      expect(views.map((v) => v.inputs.scheduleSince)).toEqual([KEPT, KEPT]);
      return tables.filter((table) => table === 'cronHeartbeats').length;
    });
    // One for each cron, one for the records.
    expect(reads).toBe(3);
  });

  // The trade-off the founder accepted (D424, 7 Dec 2026): a move is judged from when it was seen,
  // as D407's rollup judges it, so these two read on time for a while. Pinned so a change is a choice.
  test('accepted: a moved cron that misses its first run reads on time again once the move is seen', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // Deployed 6 Dec 01:00 (unknown to the read); the cron never fires at 03:00.
    await seedHeartbeat(t, JOB, { lastTickAt: LAST, lastOutcome: 'ok', scheduleKey: OLD_KEY });
    await seedHeartbeat(t, CRON_RECORDS_JOB, {
      lastTickAt: KEPT - DAY,
      lastOkAt: KEPT - DAY,
      lastOutcome: 'ok',
    });
    expect((await verdict(as, Date.UTC(2026, 11, 6, 5, 0)))?.liveness.state).toBe('late');
    await t.run((ctx) => watchUnrecordedCrons(ctx, KEPT));
    const seen = await verdict(as, Date.UTC(2026, 11, 6, 11, 0));
    expect(seen?.inputs.scheduleSince).toBe(KEPT);
    expect(seen?.liveness).toMatchObject({ state: 'ok', nextAt: DUE });
    // Late again one period on: its next due time and the grace.
    expect((await verdict(as, DUE + GRACE + 1))?.liveness.state).toBe('late');
  });

  test('accepted: a cron that went late under its old schedule after the records’ tick is forgiven', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // Every 24 hours from 4 Dec 12:00 reads late from 6 Dec 12:00, after the records' 10:50 tick.
    await seedHeartbeat(t, JOB, {
      lastTickAt: Date.UTC(2026, 11, 4, 12, 0),
      lastOutcome: 'ok',
      scheduleKey: OLD_KEY,
    });
    await seedHeartbeat(t, CRON_RECORDS_JOB, {
      lastTickAt: KEPT,
      lastOkAt: KEPT,
      lastOutcome: 'ok',
    });
    const view = await verdict(as, Date.UTC(2026, 11, 7, 1, 0));
    expect(view?.inputs.scheduleSince).toBe(KEPT);
    expect(view?.liveness.state).toBe('ok');
  });
});

// ── What's stuck, and why ───────────────────────────────────────────────────────────────────────

describe('work: what a cron has failing or parked, and why', () => {
  const RETRY = 'retry parked recurring work';
  const fail = (t: T, job: FailingJob, key: string, over: Partial<Doc<'jobFailures'>> = {}) =>
    t.run((ctx) =>
      ctx.db.insert('jobFailures', {
        job,
        key,
        attempts: 1,
        errorClass: 'Error',
        firstFailedAt: NOW - HOUR,
        lastFailedAt: NOW - HOUR,
        ...over,
      }),
    );

  test('is an admin’s', async () => {
    const t = harness();
    const mod = await seedUser(t, 'moderator');
    await expect(mod.as.query(api.machineryCrons.work, { names: [RETRY] })).rejects.toThrow(
      'Requires admin role',
    );
  });

  test('groups what fails the same way, parked first, and never says whose', async () => {
    const t = harness();
    const admin = await seedUser(t, 'admin');
    await fail(t, 'driveTimeZones', 'someone', { errorClass: 'Http503', lastFailedAt: NOW - 5 });
    await fail(t, 'driveTimeZones', 'person-a', {
      errorClass: 'ArrayTooLong',
      attempts: 3,
      firstFailedAt: NOW - 3 * HOUR,
      parkedAt: NOW - HOUR,
    });
    await fail(t, 'driveTimeZones', 'person-b', {
      errorClass: 'ArrayTooLong',
      attempts: 5,
      firstFailedAt: NOW - 2 * HOUR,
      lastFailedAt: NOW - MINUTE,
      parkedAt: NOW - MINUTE,
    });
    // Another cron's: not this one's.
    await fail(t, 'prompts', 'person-c');
    const views = await admin.as.query(api.machineryCrons.work, {
      names: [RETRY, RETRY, FLUSH, 'not a cron'],
    });
    expect(views).toEqual([
      {
        job: RETRY,
        parked: 2,
        failing: 1,
        capped: false,
        groups: [
          {
            what: 'driveTimeZones',
            errorClass: 'ArrayTooLong',
            parked: true,
            count: 2,
            capped: false,
            attempts: 5,
            since: NOW - 3 * HOUR,
            lastAt: NOW - MINUTE,
          },
          {
            what: 'driveTimeZones',
            errorClass: 'Http503',
            parked: false,
            count: 1,
            capped: false,
            attempts: 1,
            since: NOW - HOUR,
            lastAt: NOW - 5,
          },
        ],
      },
      { job: FLUSH, parked: 0, failing: 0, capped: false, groups: [] },
    ]);
    expect(JSON.stringify(views)).not.toContain('person-');
  });

  test('counts exactly what Health counts, for every cron that owns work', async () => {
    const t = harness();
    const admin = await seedUser(t, 'admin');
    for (const job of Object.keys(HEALTH_WORK_OF) as FailingJob[]) {
      await fail(t, job, '!run');
      await fail(t, job, 'parked', { attempts: 3, parkedAt: NOW - HOUR });
    }
    const crons = [...new Set(Object.values(HEALTH_WORK_OF))];
    const health = await t.run(async (ctx) => [...(await cronWorkOf(ctx, crons))]);
    const views = await admin.as.query(api.machineryCrons.work, { names: crons });
    expect(views).toHaveLength(crons.length);
    for (const { job, groups } of views) {
      const sum = (parked: boolean) =>
        groups.filter((g) => g.parked === parked).reduce((n, g) => n + g.count, 0);
      const { parked, failing } = health.find(([cron]) => cron === job)?.[1] ?? NO_WORK;
      expect([job, sum(true), sum(false)]).toEqual([job, parked, failing]);
    }
  });

  test('the Clerk reconcile’s unfinished run is found behind a week of its repairs', async () => {
    const t = harness();
    const admin = await seedUser(t, 'admin');
    const clerk = HEALTH_WORK_OF.clerkMirror;
    for (let i = 0; i <= HEALTH_WORK_CAP; i++) {
      await fail(t, 'clerkMirror', `1.${i}`, { errorClass: 'LockRepaired' });
    }
    const work = () => admin.as.query(api.machineryCrons.work, { names: [clerk] });
    // Repairs are done work: nothing failing, and nothing more to count.
    expect(await work()).toEqual([
      { job: clerk, parked: 0, failing: 0, capped: false, groups: [] },
    ]);
    await fail(t, 'clerkMirror', '!run', { errorClass: 'Unfinished' });
    expect(await work()).toMatchObject([
      { capped: false, groups: [{ errorClass: 'Unfinished', parked: false, count: 1 }] },
    ]);
  });

  test('stops at Health’s cap, and says so', async () => {
    const t = harness();
    const admin = await seedUser(t, 'admin');
    for (let i = 0; i <= HEALTH_WORK_CAP; i++) await fail(t, 'driveTimeZones', `p${i}`);
    await fail(t, 'driveTimeZones', 'parked', { parkedAt: NOW - HOUR });
    const [view] = await admin.as.query(api.machineryCrons.work, { names: [RETRY] });
    // Only the kind that has more says its count is a floor.
    expect(view).toMatchObject({
      capped: true,
      groups: [
        { parked: true, count: 1, capped: false },
        { parked: false, count: HEALTH_WORK_CAP, capped: true },
      ],
    });
  });

  test('several jobs under the cap apiece are counted together, as Health counts them', async () => {
    const t = harness();
    const admin = await seedUser(t, 'admin');
    const each = HEALTH_WORK_CAP - 5;
    for (const job of ['driveTimeZones', 'featureMembers'] as const) {
      for (let i = 0; i < each; i++) await fail(t, job, `p${i}`, { parkedAt: NOW - HOUR });
    }
    const [view] = await admin.as.query(api.machineryCrons.work, { names: [RETRY] });
    expect(view).toMatchObject({
      parked: HEALTH_WORK_CAP,
      failing: 0,
      capped: true,
      groups: [
        { count: each, capped: false },
        { count: each, capped: false },
      ],
    });
  });

  test('work parked outside the failure record is counted, though nothing here says why', async () => {
    const t = harness();
    const admin = await seedUser(t, 'admin');
    await t.run((ctx) =>
      ctx.db.insert('photoSettlementQueue', {
        uploaderId: admin.id,
        queuedAt: NOW - HOUR,
        phase: 'take',
        attempts: 3,
        parkedAt: NOW - HOUR,
      }),
    );
    expect(await admin.as.query(api.machineryCrons.work, { names: [ERASURE_SETTLE_CRON] })).toEqual(
      [{ job: ERASURE_SETTLE_CRON, parked: 1, failing: 0, capped: false, groups: [] }],
    );
  });
});
