/**
 * **The cron day counter** (B01-8i, `lib/cronDayCounts`): the four last families' crons (Privacy,
 * Lists, People, Geometry) keep a row a UTC day each, written by the recorder as a run row is written
 * and by a continuation's addition to its tick's run, and read by the rollup and `machineryFamily.today`
 * in place of run rows.
 *
 *  - the pure helpers: a day's key, which crons count, the counts kept, what "changed" means;
 *  - the one writer: nothing for a cron outside the families or an empty addition, insert then add;
 *  - the property: for any ticks and additions, a day's row equals its run rows — counts summed under
 *    the cron's spec, runs counted, worked = runs whose counts changed something;
 *  - the rollup copies a day's row into `cronDays.work` and marks the day counted for every family —
 *    the four only once counting covered the day whole (not the day it began on, nor one before);
 *    a day rolled up before the marker is history only for the three families counted then.
 */

import {
  changedSomething,
  DAY_COUNTED_FAMILIES,
  DAY_COUNTED_SPECS,
  GEOMETRY_JOBS,
  LISTS_JOBS,
  PEOPLE_JOBS,
  PRIVACY_JOBS,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import { type CronJobEntry, cronJob } from './cronJobs';
import { COUNTED_FAMILIES, PRUNED_TABLES, ROLLUP_COUNTED } from './cronRunJobs';
import { addToTickRun, recorder, type Tick } from './cronRuns';
import {
  addToCronDay,
  CRON_DAY_COUNT_KEEP_DAYS,
  cronDayCountingSince,
  cronDayOf,
  cronDayWorkOf,
  dayCountsOf,
  dayWhollyCounted,
  isDayCounted,
  runChanged,
} from './lib/cronDayCounts';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { COUNTED_BEFORE_MARKER, FAMILY_COUNTED, familyDayOf } from './machineryFamily';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Thursday 3 December 2026, mid-afternoon. */
const T0 = Date.UTC(2026, 11, 3, 14, 20);
const TODAY = Math.floor(T0 / DAY) * DAY;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

/** An hourly Privacy cron, recorded every tick: its spec's first key is a changing one. */
const ERASE = 'erase withdrawn content' as const;
const SPEC = DAY_COUNTED_SPECS[ERASE];
if (SPEC === undefined) throw new Error('erase withdrawn content is not day-counted');
const QUIET_KEY = SPEC.keys.find((k) => !SPEC.changed.includes(k));

function entryOf(name: string): CronJobEntry {
  const e = cronJob(name);
  if (e === null) throw new Error(`no cron ${name}`);
  return e;
}

async function counterRows(t: T, job: string) {
  return await t.run((ctx) =>
    ctx.db
      .query('cronDayCounts')
      .withIndex('by_job_day', (q) => q.eq('job', job))
      .collect(),
  );
}

async function seedAdmin(t: T) {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'admin',
      displayName: 'admin',
      username: 'admin',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'admin' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject: 'admin' });
}

// ─── The pure helpers ───────────────────────────────────────────────────────────────────────────

describe('which crons count, and what', () => {
  test('every cron of the four families, each in the registry and in the rollup’s counted map', () => {
    const jobs = [...PRIVACY_JOBS, ...LISTS_JOBS, ...PEOPLE_JOBS, ...GEOMETRY_JOBS];
    expect(Object.keys(DAY_COUNTED_SPECS).sort()).toEqual([...jobs].sort());
    expect([...DAY_COUNTED_FAMILIES].sort()).toEqual(['geometry', 'lists', 'people', 'privacy']);
    for (const job of jobs) {
      expect(isDayCounted(job)).toBe(true);
      expect(cronJob(job)).not.toBeNull();
      expect(ROLLUP_COUNTED.get(job)).toBe(DAY_COUNTED_SPECS[job]);
    }
    for (const family of DAY_COUNTED_FAMILIES) {
      expect(Object.keys(FAMILY_COUNTED[family] ?? {}).every(isDayCounted)).toBe(true);
    }
    // The earlier families keep their run-row sums.
    expect(isDayCounted('sweep expired exports')).toBe(false);
    expect(isDayCounted('flush notification queue')).toBe(false);
    expect(isDayCounted('toString')).toBe(false);
  });

  test('a day is its UTC midnight', () => {
    expect(cronDayOf(T0)).toBe(TODAY);
    expect(cronDayOf(TODAY)).toBe(TODAY);
    expect(cronDayOf(TODAY - 1)).toBe(TODAY - DAY);
  });

  test('the counts kept are the spec’s keys, finite and nonzero; nothing for another cron', () => {
    const [a, b] = SPEC.keys;
    expect(
      dayCountsOf(ERASE, {
        [a as string]: 3,
        [b as string]: 0,
        bogus: 9,
        ...(QUIET_KEY !== undefined ? { [QUIET_KEY]: Number.NaN } : {}),
      }),
    ).toEqual({ [a as string]: 3 });
    expect(dayCountsOf(ERASE, undefined)).toEqual({});
    expect(dayCountsOf('sweep expired exports', { deleted: 3 })).toEqual({});
  });

  test('changed is the spec’s changed keys above zero; never for another cron', () => {
    const [changed] = SPEC.changed;
    expect(runChanged(ERASE, { [changed as string]: 1 })).toBe(true);
    expect(runChanged(ERASE, { [changed as string]: 0 })).toBe(false);
    expect(runChanged(ERASE, undefined)).toBe(false);
    if (QUIET_KEY !== undefined) expect(runChanged(ERASE, { [QUIET_KEY]: 5 })).toBe(false);
    expect(runChanged('sweep expired exports', { deleted: 3 })).toBe(false);
  });

  test('a row reads as a day’s work, never capped', () => {
    expect(cronDayWorkOf({ job: ERASE, runs: 4, worked: 2, counts: { erased: 1 } })).toEqual({
      job: ERASE,
      runs: 4,
      worked: 2,
      counts: { erased: 1 },
      capped: false,
    });
  });

  test('the counter is pruned, and the rollup marks every counted family', () => {
    expect(PRUNED_TABLES).toContain('cronDayCounts');
    expect([...COUNTED_FAMILIES].sort()).toEqual(Object.keys(FAMILY_COUNTED).sort());
    expect([...COUNTED_BEFORE_MARKER].sort()).toEqual(['analytics', 'notifications', 'retention']);
  });
});

// ─── The one writer ─────────────────────────────────────────────────────────────────────────────

describe('addToCronDay', () => {
  test('writes nothing for a cron outside the families, nor for an empty addition', async () => {
    const t = harness();
    const [changed] = SPEC.changed;
    expect(
      await t.run((ctx) =>
        addToCronDay(ctx, 'sweep expired exports', T0, {
          counts: { deleted: 1 },
          run: true,
          worked: true,
        }),
      ),
    ).toBe(false);
    expect(
      await t.run((ctx) =>
        addToCronDay(ctx, ERASE, T0, {
          counts: { [changed as string]: 0 },
          run: false,
          worked: false,
        }),
      ),
    ).toBe(false);
    expect(await t.run((ctx) => ctx.db.query('cronDayCounts').collect())).toEqual([]);
  });

  test('inserts the tick’s day, then adds to it; kept as long as the rollup’s rows', async () => {
    const t = harness();
    const [changed] = SPEC.changed;
    const key = changed as string;
    await t.run((ctx) =>
      addToCronDay(ctx, ERASE, T0, { counts: { [key]: 2 }, run: true, worked: true }),
    );
    // A quiet run, then an addition that only adds counts.
    await t.run((ctx) =>
      addToCronDay(ctx, ERASE, T0 + MINUTE, { counts: {}, run: true, worked: false }),
    );
    await t.run((ctx) =>
      addToCronDay(ctx, ERASE, T0, { counts: { [key]: 3 }, run: false, worked: false }),
    );
    // Yesterday's tick lands on yesterday, whenever it is added.
    await t.run((ctx) =>
      addToCronDay(ctx, ERASE, TODAY - MINUTE, { counts: { [key]: 1 }, run: false, worked: true }),
    );
    const rows = await counterRows(t, ERASE);
    expect(rows.map((r) => [r.day, r.runs, r.worked, r.counts, r.keepUntil])).toEqual([
      [TODAY - DAY, 0, 1, { [key]: 1 }, TODAY - DAY + CRON_DAY_COUNT_KEEP_DAYS * DAY],
      [TODAY, 2, 1, { [key]: 5 }, TODAY + CRON_DAY_COUNT_KEEP_DAYS * DAY],
    ]);
  });
});

// ─── The property: a day's row is its run rows ──────────────────────────────────────────────────

describe('the recorder and a continuation keep the day equal to its runs', () => {
  const keys = [...SPEC.keys, 'bogus'];
  const counts = fc.dictionary(fc.constantFrom(...keys), fc.nat(50), { maxKeys: 4 });
  const tickArb = fc.record({
    slot: fc.nat(3 * 24 - 1), // an hour of the three days before today
    outcome: fc.constantFrom('worked', 'quiet', 'failed', 'manual'),
    counts,
    additions: fc.array(counts, { maxLength: 2 }),
    // A continuation that lands before its tick is recorded (an action's next step outrunning the
    // dispatcher's finish), at the tick's exact start.
    early: fc.option(counts, { nil: undefined }),
  });

  test('for any ticks and additions, each day’s row holds its run rows’ sums, runs and worked', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(tickArb, { selector: (k) => k.slot, maxLength: 8 }),
        async (ticks) => {
          const t = harness();
          const entry = entryOf(ERASE);
          const start = TODAY - 3 * DAY;
          for (const k of [...ticks].sort((a, b) => a.slot - b.slot)) {
            const at = start + k.slot * HOUR + 5 * MINUTE;
            const tick: Tick = {
              startedAt: at,
              finishedAt: at + 1000,
              trigger: k.outcome === 'manual' ? 'manual' : 'cron',
              ...(k.outcome === 'failed' ? { error: 'boom' } : {}),
              report:
                k.outcome === 'quiet' || k.outcome === 'manual'
                  ? { worked: false, counts: k.counts }
                  : { worked: changedSomething(SPEC, k.counts), counts: k.counts },
            };
            const early = k.early;
            if (early !== undefined) {
              await t.run((ctx) => addToTickRun(ctx, ERASE, at, early, { exact: true }));
            }
            await t.run((ctx) => recorder.recordTick(ctx, entry, tick));
            for (const add of k.additions) {
              await t.run((ctx) => addToTickRun(ctx, ERASE, at, add));
            }
          }
          const runs = await t.run((ctx) =>
            ctx.db
              .query('cronRuns')
              .withIndex('by_job_started', (q) => q.eq('job', ERASE))
              .collect(),
          );
          const want = new Map<
            number,
            { runs: number; worked: number; counts: Record<string, number> }
          >();
          for (const run of runs) {
            const day = cronDayOf(run.startedAt);
            const d = want.get(day) ?? { runs: 0, worked: 0, counts: {} };
            d.runs += 1;
            if (changedSomething(SPEC, run.counts ?? {})) d.worked += 1;
            for (const key of SPEC.keys) {
              const n = run.counts?.[key] ?? 0;
              if (n !== 0) d.counts[key] = (d.counts[key] ?? 0) + n;
            }
            want.set(day, d);
          }
          const rows = await counterRows(t, ERASE);
          const got = new Map(
            rows.map((r) => [r.day, { runs: r.runs, worked: r.worked, counts: r.counts }]),
          );
          // A day with no run row has no counter row (a quiet tick's additions that changed nothing
          // write nothing); every other day's row is its runs.
          expect(got).toEqual(want);
          // One run a tick, however its continuation and its record landed.
          expect(new Set(runs.map((r) => r.startedAt)).size).toBe(runs.length);
        },
      ),
      { numRuns: 25 },
    );
  });
});

describe('a continuation that lands before its tick is recorded', () => {
  test('opens the tick’s run, and the record merges into it: one run, one in the day', async () => {
    const t = harness();
    const entry = entryOf(ERASE);
    const key = SPEC.changed[0] as string;
    const at = TODAY + HOUR;
    await t.run((ctx) => addToTickRun(ctx, ERASE, at, { [key]: 2 }, { exact: true }));
    await t.run((ctx) =>
      recorder.recordTick(ctx, entry, {
        startedAt: at,
        finishedAt: at + 4000,
        trigger: 'cron',
        report: {
          worked: true,
          counts: { [key]: 3 },
          lines: [{ loggedAt: at + 1000, kind: 'line', text: 'the tick’s own line' }],
        },
      }),
    );
    const runs = await t.run((ctx) =>
      ctx.db
        .query('cronRuns')
        .withIndex('by_job_started', (q) => q.eq('job', ERASE))
        .collect(),
    );
    expect(runs).toHaveLength(1);
    const [run] = runs;
    expect(run?.counts).toEqual({ [key]: 5 });
    expect(run?.finishedAt).toBeGreaterThanOrEqual(at + 4000);
    expect(await counterRows(t, ERASE)).toMatchObject([
      { day: TODAY, runs: 1, worked: 1, counts: { [key]: 5 } },
    ]);
    const hb = await t.run((ctx) =>
      ctx.db
        .query('cronHeartbeats')
        .withIndex('by_job', (q) => q.eq('job', ERASE))
        .first(),
    );
    expect(hb?.lastRunId).toBe(run?._id);
    const lines = await t.run((ctx) =>
      ctx.db
        .query('runEvents')
        .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', run?._id as never))
        .collect(),
    );
    expect(lines.map((l) => l.text)).toEqual(['the tick’s own line']);
  });

  test('a failure either way stands', async () => {
    const t = harness();
    const entry = entryOf(ERASE);
    const at = TODAY + 2 * HOUR;
    await t.run((ctx) => addToTickRun(ctx, ERASE, at, {}, { exact: true, failure: 'boom' }));
    await t.run((ctx) =>
      recorder.recordTick(ctx, entry, {
        startedAt: at,
        finishedAt: at + 1000,
        trigger: 'cron',
        report: { worked: true, counts: { [SPEC.changed[0] as string]: 1 } },
      }),
    );
    const runs = await t.run((ctx) =>
      ctx.db
        .query('cronRuns')
        .withIndex('by_job_started', (q) => q.eq('job', ERASE))
        .collect(),
    );
    expect(runs).toHaveLength(1);
    expect(runs[0]?.outcome).toBe('failed');
  });
});

// ─── The rollup and the reads ───────────────────────────────────────────────────────────────────

describe('the rollup reads the counter', () => {
  test('a day-counted cron’s work is its counter row, and the day is marked counted', async () => {
    const t = harness();
    const y = TODAY - DAY;
    const [changed] = SPEC.changed;
    const key = changed as string;
    // Counting began the day before: yesterday is wholly counted.
    await t.run((ctx) =>
      addToCronDay(ctx, ERASE, y - DAY + HOUR, { counts: {}, run: true, worked: false }),
    );
    // Yesterday: three hourly runs of the erasure, by the recorder.
    for (const h of [1, 2, 3]) {
      await t.run((ctx) =>
        recorder.recordTick(ctx, entryOf(ERASE), {
          startedAt: y + h * HOUR,
          finishedAt: y + h * HOUR + 1000,
          trigger: 'cron',
          report: { worked: h !== 2, counts: h !== 2 ? { [key]: h } : {} },
        }),
      );
    }
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    const row = await t.run((ctx) =>
      ctx.db
        .query('cronDays')
        .withIndex('by_day', (q) => q.eq('day', y))
        .first(),
    );
    expect(row?.counted).toEqual([...COUNTED_FAMILIES]);
    expect(row?.work?.find((w) => w.job === ERASE)).toEqual({
      job: ERASE,
      worked: 2,
      runs: 2,
      counts: { [key]: 4 },
      capped: false,
    });

    // Machinery's Privacy reads the same, rolled up and live.
    await t.run((ctx) =>
      recorder.recordTick(ctx, entryOf(ERASE), {
        startedAt: TODAY + HOUR,
        finishedAt: TODAY + HOUR + 1000,
        trigger: 'cron',
        report: { worked: true, counts: { [key]: 7 } },
      }),
    );
    const admin = await seedAdmin(t);
    const days = await admin.query(api.machineryFamily.days, { family: 'privacy', day: TODAY });
    expect(days.days.find((d) => d.day === y)?.work).toEqual([
      { job: ERASE, worked: 2, runs: 2, counts: { [key]: 4 }, capped: false },
    ]);
    expect(days.days.find((d) => d.day === y)?.recorded).toBeUndefined();
    const today = await admin.query(api.machineryFamily.today, { family: 'privacy', day: TODAY });
    expect(today.today.work).toEqual([
      { job: ERASE, worked: 1, runs: 1, counts: { [key]: 7 }, capped: false },
    ]);
  });

  test('a worked tick with no counter row (the counter came later) is a day of worked ticks, no runs', async () => {
    const t = harness();
    const y = TODAY - DAY;
    const entry = entryOf(ERASE);
    // Record a worked tick then remove its counter row, as a run written before the counter.
    await t.run((ctx) =>
      recorder.recordTick(ctx, entry, {
        startedAt: y + HOUR,
        finishedAt: y + HOUR + 1000,
        trigger: 'cron',
        report: { worked: true, counts: { [SPEC.changed[0] as string]: 1 } },
      }),
    );
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('cronDayCounts').collect()) await ctx.db.delete(r._id);
    });
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    const row = await t.run((ctx) =>
      ctx.db
        .query('cronDays')
        .withIndex('by_day', (q) => q.eq('day', y))
        .first(),
    );
    expect(row?.work?.find((w) => w.job === ERASE)).toEqual({
      job: ERASE,
      worked: 1,
      runs: 0,
      counts: {},
      capped: false,
    });
  });
});

describe('the day counting began on, and the days before it', () => {
  const [changed] = SPEC.changed;
  const key = changed as string;
  const run = (t: T, at: number, n: number) =>
    t.run((ctx) =>
      recorder.recordTick(ctx, entryOf(ERASE), {
        startedAt: at,
        finishedAt: at + 1000,
        trigger: 'cron',
        report: { worked: true, counts: { [key]: n } },
      }),
    );
  const cronDay = (t: T, day: number) =>
    t.run((ctx) =>
      ctx.db
        .query('cronDays')
        .withIndex('by_day', (q) => q.eq('day', day))
        .first(),
    );
  const FOUR = new Set<string>(DAY_COUNTED_FAMILIES);

  test('when counting began: the earliest counter row’s day, or none before any', async () => {
    const t = harness();
    expect(await t.run((ctx) => cronDayCountingSince(ctx))).toBeNull();
    await run(t, TODAY + HOUR, 1);
    await run(t, TODAY - 2 * DAY + 15 * HOUR, 1);
    expect(await t.run((ctx) => cronDayCountingSince(ctx))).toBe(TODAY - 2 * DAY);
    expect(dayWhollyCounted(null, TODAY)).toBe(false);
    expect(dayWhollyCounted(TODAY - DAY, TODAY - DAY)).toBe(false);
    expect(dayWhollyCounted(TODAY - DAY, TODAY)).toBe(true);
  });

  test('a deploy mid-day: that day is missing history for the four, rolled up and live; the next is whole', async () => {
    const t = harness();
    const y = TODAY - DAY;
    // Counting began yesterday at 15:00 (the deploy); its runs before then were never counted.
    await run(t, y + 15 * HOUR, 2);
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    const row = await cronDay(t, y);
    expect(row?.counted?.filter((f) => FOUR.has(f))).toEqual([]);
    expect(row?.counted).toEqual(COUNTED_FAMILIES.filter((f) => !FOUR.has(f)));
    // Its work is kept (a floor), but the family reads the day as not recorded.
    expect(row?.work?.find((w) => w.job === ERASE)?.counts).toEqual({ [key]: 2 });
    const admin = await seedAdmin(t);
    const days = await admin.query(api.machineryFamily.days, { family: 'privacy', day: TODAY });
    expect(days.days.find((d) => d.day === y)?.recorded).toBe(false);
    // Retention, counted all along, is unaffected.
    const retention = await admin.query(api.machineryFamily.days, {
      family: 'retention',
      day: TODAY,
    });
    expect(retention.days.find((d) => d.day === y)?.recorded).toBeUndefined();
    // Today is wholly after the day counting began: live and whole.
    await run(t, TODAY + HOUR, 1);
    const today = await admin.query(api.machineryFamily.today, { family: 'privacy', day: TODAY });
    expect(today.today.recorded).toBeUndefined();
  });

  test('the deploy day, live: a floor until it is over', async () => {
    const t = harness();
    await run(t, TODAY + HOUR, 3);
    const admin = await seedAdmin(t);
    const today = await admin.query(api.machineryFamily.today, { family: 'privacy', day: TODAY });
    expect(today.today.recorded).toBe(false);
    expect(today.today.work[0]?.counts).toEqual({ [key]: 3 });
    // A family with no runs yet anywhere: nothing has been counted, so nothing is whole.
    const lists = await admin.query(api.machineryFamily.today, { family: 'lists', day: TODAY });
    expect(lists.today.recorded).toBe(false);
    // Retention's live day is unaffected.
    const retention = await admin.query(api.machineryFamily.today, {
      family: 'retention',
      day: TODAY,
    });
    expect(retention.today.recorded).toBeUndefined();
  });

  test('a catch-up: a day before counting began is missing history, never a recorded zero', async () => {
    const t = harness();
    const y = TODAY - DAY;
    // Two days ago a cron ticked (so the rollup has a record); counting began only today.
    await t.run((ctx) =>
      recorder.recordTick(ctx, entryOf('prune cron records'), {
        startedAt: y - DAY + HOUR,
        finishedAt: y - DAY + HOUR + 1000,
        trigger: 'cron',
        report: { worked: false },
      }),
    );
    await run(t, TODAY + HOUR, 1);
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    for (const day of [y - DAY, y]) {
      const row = await cronDay(t, day);
      expect(row).not.toBeNull();
      expect(row?.counted?.some((f) => FOUR.has(f))).toBe(false);
    }
    const admin = await seedAdmin(t);
    const days = await admin.query(api.machineryFamily.days, { family: 'privacy', day: TODAY });
    for (const d of days.days) expect(d.recorded).toBe(false);
  });

  test('a row a build marked whole before it knew when counting began still reads as missing', async () => {
    const t = harness();
    const y = TODAY - DAY;
    // The build before this fix rolled up the deploy day with every family marked.
    await run(t, y + 15 * HOUR, 2);
    await t.run((ctx) =>
      ctx.db.insert('cronDays', {
        day: y,
        jobs: [],
        local: { failed: 0, stalled: 0 },
        work: [{ job: ERASE, worked: 1, runs: 1, counts: { [key]: 2 }, capped: false }],
        counted: [...COUNTED_FAMILIES],
        computedAt: TODAY + 5 * MINUTE,
        keepUntil: TODAY + 30 * DAY,
      }),
    );
    const admin = await seedAdmin(t);
    const days = await admin.query(api.machineryFamily.days, { family: 'privacy', day: TODAY });
    expect(days.days.find((d) => d.day === y)?.recorded).toBe(false);
    const pure = familyDayOf(
      { day: y, jobs: [], work: [], counted: ['privacy'] },
      new Set([ERASE]),
      'privacy',
      y,
    );
    expect(pure.recorded).toBe(false);
  });
});

describe('a day rolled up before the four families counted', () => {
  const jobs = new Set([ERASE]);
  const work = [{ job: ERASE, worked: 1, runs: 1, counts: {}, capped: false }];

  test('is missing history for them, and history for the three counted then', () => {
    const old = { day: 0, jobs: [], work };
    expect(familyDayOf(old, jobs, 'privacy').recorded).toBe(false);
    expect(familyDayOf(old, new Set(), 'retention').recorded).toBeUndefined();
    expect(familyDayOf(old, new Set(), 'analytics').recorded).toBeUndefined();
    // With the marker, the families it names.
    // With the marker, the families it names — once counting began before the day.
    const marked = { ...old, counted: ['privacy'] };
    expect(familyDayOf(marked, jobs, 'privacy', -DAY)).toEqual({ day: 0, work, trouble: [] });
    expect(familyDayOf(marked, jobs, 'privacy', 0).recorded).toBe(false);
    expect(familyDayOf(marked, jobs, 'privacy', null).recorded).toBe(false);
    expect(familyDayOf(marked, jobs, 'lists', -DAY).recorded).toBe(false);
    // A day with no work at all is missing for every family, marker or not.
    expect(
      familyDayOf({ day: 0, jobs: [], counted: ['privacy'] }, jobs, 'privacy', -DAY).recorded,
    ).toBe(false);
  });
});
