/**
 * **A cron family's record and reads** (B01-8g, D375, D376):
 *
 *  - the day rollup's `work` (`cronRunJobs.rollupDay`): each counted cron's worked ticks and its run
 *    rows' counts summed under its spec's keys — in its own field, so Health's bars never draw a
 *    cron that merely worked; capped past `ROLLUP_RUNS_PER_JOB`; and a week of it still fits the tick;
 *  - `machineryFamily.days` and `.today`: gated, bounded, and agreeing with core's `familyTotalsOf`.
 */

import {
  ANALYTICS_COUNTS,
  ANALYTICS_JOBS,
  CRON_TICK_CODES,
  type CronCountSpec,
  cronTickBucketStart,
  DAY_COUNTED_SPECS,
  FAMILY_TOTAL_DAYS,
  familyTotalsOf,
  NOTIFICATIONS_COUNTS,
  packTick,
  RETENTION_COUNTS,
  RETENTION_JOBS,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { CRON_JOBS, type CronJobEntry, cronJob } from './cronJobs';
import { dayWorkOf, ROLLUP_COUNTED, ROLLUP_HEADROOM, ROLLUP_RUNS_PER_JOB } from './cronRunJobs';
import { bucketMsOf } from './cronRuns';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { FAMILY_COUNTED, FAMILY_TODAY_RUNS, familyDayOf, todayWorkOf } from './machineryFamily';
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
  vi.restoreAllMocks();
});

function entryOf(name: string): CronJobEntry {
  const e = cronJob(name);
  if (e === null) throw new Error(`no cron ${name}`);
  return e;
}

async function seedPerson(t: T, subject: string, role: 'member' | 'moderator' | 'admin') {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject });
}

/** Tick rows holding `ticks` for `job`, bucketed as the recorder buckets them. */
async function seedTicks(t: T, job: string, ticks: { at: number; code: number }[]) {
  const bucketMs = bucketMsOf(entryOf(job));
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

/** Run rows for `job`, one at each instant, with `counts`. */
async function seedRuns(
  t: T,
  job: string,
  runs: { at: number; counts: Record<string, number>; outcome?: 'ok' | 'failed' }[],
) {
  await t.run(async (ctx) => {
    for (const r of runs) {
      await ctx.db.insert('cronRuns', {
        job,
        startedAt: r.at,
        finishedAt: r.at + 1000,
        outcome: r.outcome ?? 'ok',
        trigger: 'cron' as const,
        counts: r.counts,
        keepUntil: r.at + 30 * DAY,
      });
    }
  });
}

const WORKED = CRON_TICK_CODES.worked;
const OK = CRON_TICK_CODES.ok;
const FAILED = CRON_TICK_CODES.failed;
const EXPORTS = 'sweep expired exports' as const; // hourly; deleted, kept
const BOUNTIES = 'expire bounties' as const; // six-hourly; expired, passes

async function rolledDay(t: T, day: number): Promise<Doc<'cronDays'> | null> {
  return await t.run((ctx) =>
    ctx.db
      .query('cronDays')
      .withIndex('by_day', (q) => q.eq('day', day))
      .first(),
  );
}

// ─── The rollup's work (D376) ───────────────────────────────────────────────────────────────────

describe('the counted crons', () => {
  test('are every family page’s counted crons, flattened: Retention’s seventeen, Notifications’ two, Analytics’ five, and the four day-counted families’', () => {
    const notifications = ['retry parked notifications', 'prompt unreported skates'];
    expect([...ROLLUP_COUNTED.keys()].sort()).toEqual(
      [
        ...RETENTION_JOBS,
        ...notifications,
        ...ANALYTICS_JOBS,
        ...Object.keys(DAY_COUNTED_SPECS),
      ].sort(),
    );
    expect(FAMILY_COUNTED.retention).toBe(RETENTION_COUNTS);
    expect(FAMILY_COUNTED.analytics).toBe(ANALYTICS_COUNTS);
    for (const job of [...RETENTION_JOBS, ...notifications, ...ANALYTICS_JOBS]) {
      expect(cronJob(job)).not.toBeNull();
    }
    // Never the flush: a minute cron's day is past the rollup's runs a day; its totals are the day
    // counter's (B01-8g-2).
    expect(ROLLUP_COUNTED.has('flush notification queue')).toBe(false);
    for (const job of notifications) {
      expect(ROLLUP_COUNTED.get(job)).toBe(
        NOTIFICATIONS_COUNTS[job as 'retry parked notifications' | 'prompt unreported skates'],
      );
    }
  });

  test('the headroom grows by one range a counted cron, and its run rows or its one counter row', () => {
    const n = ROLLUP_COUNTED.size;
    const dayCounted = Object.keys(DAY_COUNTED_SPECS).length;
    // And one range and row: the day counting began on.
    expect(ROLLUP_HEADROOM.databaseQueries).toBe(401 + n);
    expect(ROLLUP_HEADROOM.documentsRead).toBe(
      3_001 + (n - dayCounted) * (ROLLUP_RUNS_PER_JOB + 1) + dayCounted,
    );
  });
});

describe('dayWorkOf (pure)', () => {
  const spec: CronCountSpec = RETENTION_COUNTS['sweep orphan photos'];
  const counts = fc.dictionary(
    fc.constantFrom(...spec.keys, 'bogus', 'other'),
    fc.oneof(fc.nat(10_000), fc.constant(Number.NaN), fc.constant(Number.POSITIVE_INFINITY)),
  );

  test('its sums are the day’s run rows’ counts under the spec’s keys, for any runs up to the cap', () => {
    fc.assert(
      fc.property(
        fc.nat(30),
        fc.array(fc.record({ counts: counts }, { requiredKeys: [] }), {
          maxLength: ROLLUP_RUNS_PER_JOB,
        }),
        (worked, runs) => {
          const out = dayWorkOf('sweep orphan photos', spec, worked, runs);
          if (worked === 0 && runs.length === 0) {
            expect(out).toBeNull();
            return;
          }
          expect(out?.runs).toBe(runs.length);
          expect(out?.worked).toBe(worked);
          expect(out?.capped).toBe(false);
          for (const key of [...spec.keys, 'bogus', 'other']) {
            const finite = runs
              .map((r) => r.counts?.[key])
              .filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
            const want =
              spec.keys.includes(key) && finite.length > 0
                ? finite.reduce((a, b) => a + b, 0)
                : undefined;
            expect(out?.counts[key]).toBe(want);
          }
        },
      ),
    );
  });

  test('past the cap it sums the first rows and says capped', () => {
    const runs = Array.from({ length: ROLLUP_RUNS_PER_JOB + 1 }, () => ({
      counts: { deleted: 1 },
    }));
    expect(dayWorkOf(EXPORTS, RETENTION_COUNTS[EXPORTS], 0, runs)).toEqual({
      job: EXPORTS,
      worked: 0,
      runs: ROLLUP_RUNS_PER_JOB,
      counts: { deleted: ROLLUP_RUNS_PER_JOB },
      capped: true,
    });
  });
});

describe('the rollup’s work in prune’s own tick', () => {
  test('a Retention cron that worked is in `work`, never in `jobs`, and Health draws no bar for it', async () => {
    const t = harness();
    const y = TODAY - DAY;
    // Yesterday: every hour ticked, three of them changed something and wrote a run row.
    await seedTicks(
      t,
      EXPORTS,
      Array.from({ length: 24 }, (_, h) => ({
        at: y + h * HOUR + 5 * MINUTE,
        code: h % 8 === 0 ? WORKED : OK,
      })),
    );
    await seedRuns(t, EXPORTS, [
      { at: y + 5 * MINUTE, counts: { deleted: 2, kept: 1, bogus: 99 } },
      { at: y + 8 * HOUR + 5 * MINUTE, counts: { deleted: 3 } },
      { at: y + 16 * HOUR + 5 * MINUTE, counts: { deleted: 1, kept: 4 } },
    ]);
    // A run of today's is not yesterday's. Three days back only another cron ticked: a recorded
    // day where no counted cron did anything.
    await seedRuns(t, EXPORTS, [{ at: TODAY + HOUR, counts: { deleted: 50 } }]);
    await seedTicks(t, 'prune cron records', [{ at: TODAY - 3 * DAY + HOUR, code: OK }]);
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });

    const row = await rolledDay(t, y);
    expect(row?.work).toEqual([
      { job: EXPORTS, worked: 3, runs: 3, counts: { deleted: 6, kept: 5 }, capped: false },
    ]);
    expect(row?.jobs.find((j) => j.job === EXPORTS)).toBeUndefined();
    // A day nothing counted worked on is recorded as none (not absent: absent is "not recorded").
    expect((await rolledDay(t, TODAY - 3 * DAY))?.work).toEqual([]);

    // Health's week: no bar for it on that day, nothing amber, nothing red.
    const admin = await seedPerson(t, 'admin', 'admin');
    const week = await admin.query(api.machineryHealth.week, { day: TODAY });
    const health = week.days.find((d) => d.day === y);
    expect(health?.jobs.find((j) => j.job === EXPORTS)).toBeUndefined();
    expect(health?.jobs.some((j) => ROLLUP_COUNTED.has(j.job))).toBe(false);
  });

  test('a counted cron with trouble keeps its trouble in `jobs` and its work in `work`', async () => {
    const t = harness();
    const y = TODAY - DAY;
    await seedTicks(t, BOUNTIES, [
      { at: y + 1 * HOUR, code: FAILED },
      { at: y + 7 * HOUR, code: WORKED },
      { at: y + 13 * HOUR, code: OK },
      { at: y + 19 * HOUR, code: OK },
    ]);
    await seedRuns(t, BOUNTIES, [
      { at: y + 1 * HOUR, counts: {}, outcome: 'failed' },
      { at: y + 7 * HOUR, counts: { expired: 7, passes: 2 } },
    ]);
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    const row = await rolledDay(t, y);
    expect(row?.jobs).toEqual([
      expect.objectContaining({ job: BOUNTIES, failed: 1, recovered: 1 }),
    ]);
    expect(row?.work).toEqual([
      { job: BOUNTIES, worked: 1, runs: 2, counts: { expired: 7, passes: 2 }, capped: false },
    ]);
  });

  test('more run rows than the cap: the first are summed and the day is a floor', async () => {
    const t = harness();
    const y = TODAY - DAY;
    await seedTicks(t, EXPORTS, [{ at: y + HOUR, code: WORKED }]);
    await seedRuns(
      t,
      EXPORTS,
      Array.from({ length: ROLLUP_RUNS_PER_JOB + 5 }, (_, i) => ({
        at: y + i * MINUTE,
        counts: { deleted: 1 },
      })),
    );
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    expect((await rolledDay(t, y))?.work).toEqual([
      {
        job: EXPORTS,
        worked: 1,
        runs: ROLLUP_RUNS_PER_JOB,
        counts: { deleted: ROLLUP_RUNS_PER_JOB },
        capped: true,
      },
    ]);
  });

  test('the week’s rollup fits one tick with every cron at its densest and every counted cron past its cap', async () => {
    const t = harness();
    for (const entry of CRON_JOBS) {
      const s = entry.schedule as { every?: { minutes?: number; hours?: number } };
      const every = (s.every?.minutes ?? 0) * MINUTE || (s.every?.hours ?? 0) * HOUR;
      const step = Math.max(
        entry.record === 'sparse' ? HOUR : 0,
        'every' in entry.schedule ? every : DAY,
        MINUTE,
      );
      const ticks: { at: number; code: number }[] = [];
      for (let at = TODAY - 8 * DAY; at < TODAY; at += step) ticks.push({ at, code: WORKED });
      await seedTicks(t, entry.name, ticks);
    }
    // Every counted cron with one past the cap of fat run rows on each of the seven days (a
    // day-counted cron its fat counter row: never capped, every run counted).
    const fat = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, 123_456_789]));
    for (const job of ROLLUP_COUNTED.keys()) {
      if (Object.hasOwn(DAY_COUNTED_SPECS, job)) {
        await t.run(async (ctx) => {
          for (let d = 7; d >= 1; d--) {
            await ctx.db.insert('cronDayCounts', {
              day: TODAY - d * DAY,
              job,
              runs: 1_440,
              worked: 1_440,
              counts: fat,
              updatedAt: T0,
              keepUntil: T0 + 30 * DAY,
            });
          }
        });
        continue;
      }
      const runs: { at: number; counts: Record<string, number> }[] = [];
      for (let d = 7; d >= 1; d--) {
        for (let i = 0; i <= ROLLUP_RUNS_PER_JOB; i++) {
          runs.push({ at: TODAY - d * DAY + i * 20 * MINUTE, counts: fat });
        }
      }
      await seedRuns(t, job, runs);
    }
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    const days = await t.run((ctx) => ctx.db.query('cronDays').collect());
    expect(days).toHaveLength(7);
    for (const d of days) {
      expect(d.work).toHaveLength(ROLLUP_COUNTED.size);
      for (const w of d.work ?? []) {
        expect(w.capped).toBe(!Object.hasOwn(DAY_COUNTED_SPECS, w.job));
      }
    }
  });
});

// ─── The reads ──────────────────────────────────────────────────────────────────────────────────

describe('days and today', () => {
  test('are machinery.read: a moderator and a member are refused', async () => {
    const t = harness();
    for (const role of ['moderator', 'member'] as const) {
      const who = await seedPerson(t, role, role);
      await expect(
        who.query(api.machineryFamily.days, { family: 'retention', day: TODAY }),
      ).rejects.toThrow();
      await expect(
        who.query(api.machineryFamily.today, { family: 'retention', day: TODAY }),
      ).rejects.toThrow();
    }
    const admin = await seedPerson(t, 'admin', 'admin');
    await expect(
      admin.query(api.machineryFamily.days, { family: 'retention', day: TODAY }),
    ).resolves.toEqual({ family: 'retention', days: [], rolledUpThrough: null });
    await expect(
      admin.query(api.machineryFamily.today, { family: 'retention', day: TODAY }),
    ).resolves.toEqual({ family: 'retention', today: { day: TODAY, work: [] } });
  });

  test('days: the 29 rolled-up days before the asked one, each filtered to the family', async () => {
    const t = harness();
    const work = (job: string) => ({ job, worked: 1, runs: 1, counts: { n: 1 }, capped: false });
    const trouble = (job: string) => ({
      job,
      failed: 1,
      killed: 0,
      recovered: 0,
      lateSpells: 0,
      lateMs: 0,
      stalledSpells: 0,
      stalledMs: 0,
    });
    await t.run(async (ctx) => {
      // 35 days back through today: the read wants 29 of them.
      for (let d = 35; d >= 0; d--) {
        await ctx.db.insert('cronDays', {
          day: TODAY - d * DAY,
          jobs: [trouble(EXPORTS), trouble('prune cron records')],
          local: { failed: 0, stalled: 0 },
          ...(d === 10 ? {} : { work: [work(EXPORTS), work('not a retention cron')] }),
          computedAt: T0,
          keepUntil: T0 + DAY,
        });
      }
    });
    const admin = await seedPerson(t, 'admin', 'admin');
    // A mid-day instant names its day.
    const out = await admin.query(api.machineryFamily.days, {
      family: 'retention',
      day: TODAY + 5 * HOUR,
    });
    expect(out.rolledUpThrough).toBe(TODAY);
    expect(out.days.map((d) => (TODAY - d.day) / DAY)).toEqual(
      Array.from({ length: FAMILY_TOTAL_DAYS - 1 }, (_, i) => FAMILY_TOTAL_DAYS - 1 - i),
    );
    for (const d of out.days) {
      expect(d.trouble).toEqual([
        { job: EXPORTS, failed: 1, killed: 0, recovered: 0, lateSpells: 0, stalledSpells: 0 },
      ]);
      expect(d.work).toEqual(d.day === TODAY - 10 * DAY ? [] : [work(EXPORTS)]);
    }
  });

  test('today: each counted cron’s run rows since midnight, summed; worked = runs that changed something', async () => {
    const t = harness();
    await seedRuns(t, BOUNTIES, [
      { at: TODAY - MINUTE, counts: { expired: 100 } }, // yesterday's
      { at: TODAY + HOUR, counts: { expired: 3, passes: 1 } },
      { at: TODAY + 7 * HOUR, counts: { expired: 0, passes: 0 }, outcome: 'failed' },
      { at: TODAY + DAY, counts: { expired: 100 } }, // tomorrow's
    ]);
    await seedRuns(
      t,
      EXPORTS,
      Array.from({ length: FAMILY_TODAY_RUNS + 2 }, (_, i) => ({
        at: TODAY + i * MINUTE,
        counts: { deleted: 1, kept: 2 },
      })),
    );
    await seedRuns(t, 'prune cron records', [{ at: TODAY + HOUR, counts: { cronTicks: 5 } }]);
    const admin = await seedPerson(t, 'admin', 'admin');
    const out = await admin.query(api.machineryFamily.today, { family: 'retention', day: TODAY });
    expect(out.today.day).toBe(TODAY);
    const by = new Map(out.today.work.map((w) => [w.job, w]));
    expect([...by.keys()].sort()).toEqual([BOUNTIES, EXPORTS].sort());
    expect(by.get(BOUNTIES)).toEqual({
      job: BOUNTIES,
      worked: 1,
      runs: 2,
      counts: { expired: 3, passes: 1 },
      capped: false,
    });
    expect(by.get(EXPORTS)).toEqual({
      job: EXPORTS,
      worked: FAMILY_TODAY_RUNS,
      runs: FAMILY_TODAY_RUNS,
      counts: { deleted: FAMILY_TODAY_RUNS, kept: 2 * FAMILY_TODAY_RUNS },
      capped: true,
    });
    // A family with no counted crons yet reads none.
    const weather = await admin.query(api.machineryFamily.today, { family: 'weather', day: TODAY });
    expect(weather.today.work).toEqual([]);
  });

  test('days and today agree with core’s familyTotalsOf over the same runs, rolled up for real', async () => {
    const t = harness();
    // A run of each of two crons every day of the last week, and two today.
    const rows: { job: string; at: number; counts: Record<string, number> }[] = [];
    for (let d = 7; d >= 0; d--) {
      rows.push({
        job: EXPORTS,
        at: TODAY - d * DAY + 2 * HOUR,
        counts: { deleted: d + 1, kept: 1 },
      });
      rows.push({ job: BOUNTIES, at: TODAY - d * DAY + 6 * HOUR, counts: { expired: 2 * d + 1 } });
    }
    rows.push({ job: EXPORTS, at: TODAY + 3 * HOUR, counts: { deleted: 10 } });
    for (const r of rows) {
      await seedRuns(t, r.job, [{ at: r.at, counts: r.counts }]);
      await seedTicks(t, r.job, [{ at: r.at, code: WORKED }]);
    }
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    const admin = await seedPerson(t, 'admin', 'admin');
    const days = await admin.query(api.machineryFamily.days, { family: 'retention', day: TODAY });
    const today = await admin.query(api.machineryFamily.today, { family: 'retention', day: TODAY });
    expect(days.days).toHaveLength(7);

    for (const job of [EXPORTS, BOUNTIES] as const) {
      const spec = RETENTION_COUNTS[job];
      const mine = rows.filter((r) => r.job === job);
      const want: Record<string, number> = {};
      for (const r of mine) {
        for (const k of spec.keys) {
          const n = r.counts[k];
          if (n !== undefined) want[k] = (want[k] ?? 0) + n;
        }
      }
      // Over the eight days the record holds: whole.
      const week = familyTotalsOf(job, days.days, today.today, TODAY, 8);
      expect(week).toEqual({ worked: mine.length, runs: mine.length, counts: want, floor: false });
      // Over the page's 30: the same sums, a floor (22 days were never rolled up).
      const month = familyTotalsOf(job, days.days, today.today, TODAY);
      expect(month).toEqual({ ...week, floor: true });
    }
  });

  /**
   * The cost table's bytes (the design's *The reads and the writes, and their cost*): `days` reads 29
   * `cronDays` rows whole (Convex reads a document whole), so its size is the rollup's; `today` reads
   * at most 49 run rows a counted cron. Measured by the documents' JSON size, typical and worst.
   */
  test('size: a month of days and a full today, typical and worst', async () => {
    const sizes: Record<string, { days: number; today: number }> = {};
    for (const shape of ['typical', 'worst'] as const) {
      const t = harness();
      const worst = shape === 'worst';
      const troubleOf = (job: string) => ({
        job,
        failed: 3,
        killed: 1,
        recovered: 2,
        lateSpells: 1,
        lateMs: 3_600_000,
        stalledSpells: 0,
        stalledMs: 0,
      });
      // Typical: three crons with trouble a day, each counted cron its own keys at a few digits, an
      // hourly cron's handful of runs today. Worst: every cron in trouble every day, every count
      // nine digits, every counted cron at its cap today.
      const trouble = (
        worst ? CRON_JOBS.map((e) => e.name) : CRON_JOBS.slice(0, 3).map((e) => e.name)
      ).map(troubleOf);
      const countsOf = (job: (typeof RETENTION_JOBS)[number]) =>
        Object.fromEntries(RETENTION_COUNTS[job].keys.map((k) => [k, worst ? 123_456_789 : 42]));
      await t.run(async (ctx) => {
        for (let d = FAMILY_TOTAL_DAYS - 1; d >= 1; d--) {
          await ctx.db.insert('cronDays', {
            day: TODAY - d * DAY,
            jobs: trouble,
            local: { failed: 0, stalled: 0 },
            work: RETENTION_JOBS.map((job) => ({
              job,
              worked: 24,
              runs: 24,
              counts: countsOf(job),
              capped: false,
            })),
            computedAt: T0,
            keepUntil: T0 + DAY,
          });
        }
      });
      for (const job of RETENTION_JOBS) {
        const n = worst ? FAMILY_TODAY_RUNS + 1 : 2;
        await seedRuns(
          t,
          job,
          Array.from({ length: n }, (_, i) => ({ at: TODAY + i * MINUTE, counts: countsOf(job) })),
        );
      }
      const admin = await seedPerson(t, 'admin', 'admin');
      await admin.query(api.machineryFamily.days, { family: 'retention', day: TODAY });
      await admin.query(api.machineryFamily.today, { family: 'retention', day: TODAY });
      sizes[shape] = await t.run(async (ctx) => {
        const size = (docs: unknown[]) =>
          docs.reduce<number>((n, d) => n + JSON.stringify(d).length, 0);
        let runRows = 0;
        for (const job of RETENTION_JOBS) {
          runRows += size(
            await ctx.db
              .query('cronRuns')
              .withIndex('by_job_started', (q) => q.eq('job', job))
              .take(FAMILY_TODAY_RUNS + 1),
          );
        }
        return { days: size(await ctx.db.query('cronDays').collect()), today: runRows };
      });
    }
    console.log(`machineryFamily bytes read a call: ${JSON.stringify(sizes)}`);
    expect(sizes.typical?.days).toBeLessThan(120 * 1024);
    expect(sizes.typical?.today).toBeLessThan(30 * 1024);
    expect(sizes.worst?.days).toBeLessThan(512 * 1024);
    // Eighteen retention crons since B07-2's person-limits prune (~15 KB each at the worst): still a
    // small slice of a query's 16 MiB read.
    expect(sizes.worst?.today).toBeLessThan(288 * 1024);
    expect(familyDayOf).toBeDefined();
    expect(todayWorkOf).toBeDefined();
  });
});

describe('a day rolled up before `work` existed (B01-8g-1a)', () => {
  test('says so, so the totals over it are a floor; a day with work recorded does not', () => {
    const jobs = new Set(['sweep expired exports']);
    const old = familyDayOf({ day: 0, jobs: [] }, jobs);
    expect(old).toEqual({ day: 0, work: [], trouble: [], recorded: false });
    const recorded = familyDayOf({ day: 0, jobs: [], work: [] }, jobs);
    expect(recorded).toEqual({ day: 0, work: [], trouble: [] });
  });
});
