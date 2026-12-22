/**
 * **A run that follows its messages through delivery** (B01-8g-2, N4 (b)): the recorder's seams for
 * the notification flush and the retry — the dispatcher hands a `passesTick` job its run's start
 * (`tickAt`), a report may say what the tick still owes (`owed`, `owedUntil`), a follow-up
 * (`addToTickRun`'s `exact` + `followUp`) adds its counts and lines to exactly that run without moving
 * its clock or opening one, `owed` counts down and clears, and `settleOwedRuns` stops waiting on what
 * never reports — counted `unreported`, one line, the outcome untouched. Plus the two one-writer
 * helpers the seams landed (`lib/notificationDays`, `lib/staffEmails`).
 */

import {
  ANALYTICS_ROLLUP_JOB,
  CRON_KILLED_AFTER_MS,
  CRON_REPORT_MAX_LINES,
  NOTIFICATION_DAY_KEEP_DAYS,
  rollupUnreportedLine,
  STAFF_EMAIL_KEEP_DAYS,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { CRON_JOBS, cronJob } from './cronJobs';
import { PRUNED_TABLES } from './cronRunJobs';
import {
  addToTickRun,
  OWED_MAX,
  OWED_SETTLE_MAX,
  owedMarks,
  RUN_ADDED_LINES_MAX,
  RUN_CLOSING_LINES,
  readReport,
  recorder,
  settleOwedRuns,
  type Tick,
  unreportedLine,
} from './cronRuns';
import { addToNotificationDay, dayTotalsOf, notificationDayOf } from './lib/notificationDays';
import { recordStaffEmail, STAFF_EMAIL_REF_MAX } from './lib/staffEmails';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Wednesday 2 December 2026, 20:00 UTC. */
const T0 = Date.UTC(2026, 11, 2, 20, 0);
const FLUSH = 'flush notification queue';
const RETRY = 'retry parked notifications';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A run of `job` started at `startedAt`, as the recorder would have written it. */
async function seedRun(
  t: T,
  job: string,
  startedAt: number,
  extra: Partial<Doc<'cronRuns'>> = {},
): Promise<Id<'cronRuns'>> {
  return await t.run((ctx) =>
    ctx.db.insert('cronRuns', {
      job,
      startedAt,
      finishedAt: startedAt + 40,
      outcome: 'ok',
      trigger: 'cron',
      counts: { written: 4 },
      keepUntil: startedAt + 30 * DAY,
      ...extra,
    }),
  );
}

const runOf = (t: T, id: Id<'cronRuns'>) => t.run((ctx) => ctx.db.get(id));
const linesOf = (t: T, id: Id<'cronRuns'>) =>
  t.run((ctx) =>
    ctx.db
      .query('runEvents')
      .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', id))
      .collect(),
  );

describe('the dispatcher hands a passesTick job its run’s start', () => {
  test('the flush, the retry, the invitation sweep and Analytics’ four take it; no other job is flagged', () => {
    const flagged = CRON_JOBS.filter((j) => j.kind === 'mutation' && j.passesTick === true).map(
      (j) => j.name,
    );
    // Analytics' (B01-8h-1): the rollup's links and the prunes' passes add to the tick's own run,
    // and the coverage sweep's last page opens it.
    expect(flagged.sort()).toEqual(
      [
        FLUSH,
        RETRY,
        ANALYTICS_ROLLUP_JOB,
        'sweep water-body coverage',
        'prune bounty gate events',
        'prune client signal events',
        // B09-2: the expiry it hands out adds its deletions to the tick's run.
        'invite watch skates',
      ].sort(),
    );
  });

  test('the flush’s validator takes `tickAt`: a tick with it is recorded, never failed', async () => {
    const t = harness();
    await t.mutation(internal.cronRuns.tickMutation, { job: FLUSH });
    await t.mutation(internal.cronRuns.tickMutation, { job: RETRY });
    const beats = await t.run((ctx) => ctx.db.query('cronHeartbeats').collect());
    expect(beats.map((b) => [b.job, b.lastOutcome]).sort()).toEqual(
      [
        [FLUSH, 'ok'],
        [RETRY, 'ok'],
      ].sort(),
    );
  });
});

describe('a report says what the tick still owes', () => {
  test('a whole positive count is kept with its clock; anything else is dropped', () => {
    const r = (owed: unknown, owedUntil?: unknown) =>
      readReport({ cronReport: { worked: true, owed, owedUntil } }, T0);
    expect(r(2, T0 + MINUTE)).toMatchObject({ owed: 2, owedUntil: T0 + MINUTE });
    expect(r(2)?.owedUntil).toBeUndefined();
    for (const bad of [0, -1, 1.5, Number.NaN, '2']) expect(r(bad)?.owed).toBeUndefined();
    expect(r(OWED_MAX * 10)?.owed).toBe(OWED_MAX);
  });

  test('the recorder writes it on the run; with no clock, the killed-after wait', async () => {
    const t = harness();
    const entry = cronJob(FLUSH);
    if (entry === null) throw new Error('no flush');
    const tick = (owedUntil?: number): Tick => ({
      startedAt: T0,
      finishedAt: T0 + 40,
      trigger: 'cron',
      report: {
        worked: true,
        counts: { written: 3 },
        owed: 2,
        ...(owedUntil !== undefined ? { owedUntil } : {}),
      },
    });
    await t.run((ctx) => recorder.recordTick(ctx, entry, tick(T0 + 5 * MINUTE)));
    await t.run((ctx) => recorder.recordTick(ctx, entry, { ...tick(), startedAt: T0 + MINUTE }));
    const runs = await t.run((ctx) => ctx.db.query('cronRuns').collect());
    expect(runs.map((r) => [r.owed, r.owedUntil])).toEqual([
      [2, T0 + 5 * MINUTE],
      [2, T0 + 40 + CRON_KILLED_AFTER_MS],
    ]);
  });
});

describe('a follow-up adds to exactly its run', () => {
  test('`exact` finds the run started at `tickAt`, never the previous minute’s in the window', async () => {
    const t = harness();
    const before = await seedRun(t, FLUSH, T0 - 30_000);
    const windowed = await t.run((ctx) =>
      addToTickRun(ctx, FLUSH, T0, { pushOk: 1 }, { followUp: true }),
    );
    expect(windowed).toBe(true);
    expect((await runOf(t, before))?.counts).toEqual({ written: 4, pushOk: 1 });
    const exact = await t.run((ctx) =>
      addToTickRun(ctx, FLUSH, T0, { pushOk: 1 }, { followUp: true, exact: true }),
    );
    expect(exact).toBe(false);
    expect((await runOf(t, before))?.counts).toEqual({ written: 4, pushOk: 1 });
  });

  test('its counts and lines join the run; the run’s clock stays the tick’s', async () => {
    const t = harness();
    const id = await seedRun(t, FLUSH, T0);
    await t.run((ctx) =>
      ctx.db.insert('runEvents', {
        cronRunId: id,
        seq: 0,
        at: T0,
        loggedAt: T0,
        kind: 'line',
        text: 'flush due=4',
        keepUntil: T0 + DAY,
      }),
    );
    vi.setSystemTime(T0 + 15 * MINUTE);
    const added = await t.run((ctx) =>
      addToTickRun(
        ctx,
        FLUSH,
        T0,
        { receiptsChecked: 5, receiptsOk: 4, deadTokens: 1 },
        {
          exact: true,
          followUp: true,
          lines: [{ kind: 'line', text: 'receipts 5 checked ok=4', loggedAt: T0 + 15 * MINUTE }],
        },
      ),
    );
    expect(added).toBe(true);
    const run = await runOf(t, id);
    expect(run?.counts).toEqual({ written: 4, receiptsChecked: 5, receiptsOk: 4, deadTokens: 1 });
    expect(run?.finishedAt).toBe(T0 + 40);
    expect((await linesOf(t, id)).map((l) => [l.seq, l.text])).toEqual([
      [0, 'flush due=4'],
      [1, 'receipts 5 checked ok=4'],
    ]);
  });

  test('a follow-up never opens a run for a tick that wrote none', async () => {
    const t = harness();
    const wrote = await t.run((ctx) =>
      addToTickRun(ctx, FLUSH, T0, { written: 2 }, { exact: true, followUp: true }),
    );
    expect(wrote).toBe(false);
    expect(await t.run((ctx) => ctx.db.query('cronRuns').collect())).toEqual([]);
  });

  test('a continuation that wrote opens the quiet tick’s run by the flush’s own rule', async () => {
    const t = harness();
    const failedOnly = await t.run((ctx) =>
      addToTickRun(ctx, FLUSH, T0, { failed: 2, parked: 1 }, { exact: true }),
    );
    expect(failedOnly).toBe(false);
    const wrote = await t.run((ctx) =>
      addToTickRun(
        ctx,
        FLUSH,
        T0,
        { written: 2, passes: 1 },
        { exact: true, owed: 1, owedUntil: T0 + 31 * MINUTE },
      ),
    );
    expect(wrote).toBe(true);
    const [run] = await t.run((ctx) => ctx.db.query('cronRuns').collect());
    expect(run).toMatchObject({
      startedAt: T0,
      counts: { written: 2, passes: 1 },
      owed: 1,
      owedUntil: T0 + 31 * MINUTE,
    });
  });

  test('lines past the run’s room are dropped, the counts still added; the closing room is kept', async () => {
    const t = harness();
    const id = await seedRun(t, FLUSH, T0, { owed: 1, owedUntil: T0 - 1 });
    const cap = CRON_REPORT_MAX_LINES + RUN_ADDED_LINES_MAX;
    const last = cap - RUN_CLOSING_LINES - 2;
    await t.run((ctx) =>
      ctx.db.insert('runEvents', {
        cronRunId: id,
        seq: last,
        at: T0,
        loggedAt: T0,
        kind: 'line',
        text: 'late',
        keepUntil: T0 + DAY,
      }),
    );
    const lines = Array.from({ length: 5 }, (_, i) => ({
      kind: 'line' as const,
      text: `l${i}`,
      loggedAt: T0,
    }));
    await t.run((ctx) =>
      addToTickRun(ctx, FLUSH, T0, { emailed: 1 }, { exact: true, followUp: true, lines }),
    );
    expect((await linesOf(t, id)).map((l) => l.seq)).toEqual([last, last + 1]);
    expect((await runOf(t, id))?.counts?.emailed).toBe(1);
    // Ordinary lines are spent; the words that close the run's owed work still land.
    await t.run((ctx) => addToTickRun(ctx, FLUSH, T0, {}, { exact: true, followUp: true, lines }));
    expect(await linesOf(t, id)).toHaveLength(2);
    await t.run((ctx) => settleOwedRuns(ctx, FLUSH, T0));
    const after = await linesOf(t, id);
    expect(after.map((l) => [l.seq, l.kind, l.text]).at(-1)).toEqual([
      last + 2,
      'warn',
      unreportedLine(1),
    ]);
    // A late report's line lands in the room too, and never past the cap.
    const closingLines = Array.from({ length: 9 }, (_, i) => ({
      kind: 'line' as const,
      text: `c${i}`,
      loggedAt: T0,
    }));
    await t.run((ctx) =>
      addToTickRun(ctx, FLUSH, T0, {}, { exact: true, followUp: true, lines, closingLines }),
    );
    const seqs = (await linesOf(t, id)).map((l) => l.seq);
    expect(seqs.at(-1)).toBe(cap - 1);
    expect(seqs).toHaveLength(2 + RUN_CLOSING_LINES);
  });
});

describe('owed work counts down and clears', () => {
  test('+2, then each batch reports: −1 with receipts owed (+1), −1, −1 → cleared', async () => {
    const t = harness();
    const id = await seedRun(t, FLUSH, T0, { owed: 2, owedUntil: T0 + 31 * MINUTE });
    const add = (owed: number, owedUntil?: number) =>
      t.run((ctx) =>
        addToTickRun(
          ctx,
          FLUSH,
          T0,
          {},
          { exact: true, followUp: true, owed, ...(owedUntil ? { owedUntil } : {}) },
        ),
      );
    await add(0, T0 + 46 * MINUTE); // batch 1 reported and owes its receipts
    expect(await runOf(t, id)).toMatchObject({ owed: 2, owedUntil: T0 + 46 * MINUTE });
    await add(-1); // batch 2 reported, no pushes
    expect(await runOf(t, id)).toMatchObject({ owed: 1, owedUntil: T0 + 46 * MINUTE });
    await add(-1); // the receipts
    const run = await runOf(t, id);
    expect(run?.owed).toBeUndefined();
    expect(run?.owedUntil).toBeUndefined();
    await add(-1); // a straggler: nothing below zero
    expect((await runOf(t, id))?.owed).toBeUndefined();
  });

  test('property: owed never goes below zero, clears exactly at zero, and its clock only grows', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            owed: fc.integer({ min: -3, max: 3 }),
            until: fc.option(fc.integer({ min: 1, max: 1e9 }), { nil: undefined }),
          }),
          { maxLength: 30 },
        ),
        (steps) => {
          let run: { owed?: number; owedUntil?: number } = {};
          for (const step of steps) {
            const before = run.owedUntil;
            run = { ...run, ...owedMarks(run, step.owed, step.until, T0) };
            if (run.owed !== undefined) {
              expect(run.owed).toBeGreaterThan(0);
              expect(run.owed).toBeLessThanOrEqual(OWED_MAX);
              expect(run.owedUntil).toBeDefined();
              if (before !== undefined) expect(run.owedUntil).toBeGreaterThanOrEqual(before);
            } else {
              expect(run.owedUntil).toBeUndefined();
            }
          }
        },
      ),
    );
  });
});

describe('settleOwedRuns stops waiting on what never reported', () => {
  test('past its clock: `unreported`, one line, owed cleared, the outcome untouched', async () => {
    const t = harness();
    const due = await seedRun(t, FLUSH, T0 - 50 * MINUTE, {
      owed: 2,
      owedUntil: T0 - MINUTE,
    });
    const waiting = await seedRun(t, FLUSH, T0 - 10 * MINUTE, {
      owed: 1,
      owedUntil: T0 + 30 * MINUTE,
    });
    const other = await seedRun(t, RETRY, T0 - 50 * MINUTE, { owed: 1, owedUntil: T0 - MINUTE });
    const plain = await seedRun(t, FLUSH, T0 - 55 * MINUTE);
    // What it settled comes back (each run's start and its `unreported`), so no caller reads again.
    expect(await t.run((ctx) => settleOwedRuns(ctx, FLUSH, T0))).toEqual([
      { startedAt: T0 - 50 * MINUTE, unreported: 2 },
    ]);
    const settled = await runOf(t, due);
    expect(settled).toMatchObject({ outcome: 'ok', counts: { written: 4, unreported: 2 } });
    expect(settled?.owed).toBeUndefined();
    expect(settled?.owedUntil).toBeUndefined();
    expect((await linesOf(t, due)).map((l) => [l.kind, l.text])).toEqual([
      ['warn', unreportedLine(2)],
    ]);
    expect((await runOf(t, waiting))?.owed).toBe(1);
    expect((await runOf(t, other))?.owed).toBe(1);
    expect((await runOf(t, plain))?.counts).toEqual({ written: 4 });
  });

  test('at most OWED_SETTLE_MAX a call', async () => {
    const t = harness();
    for (let i = 0; i < OWED_SETTLE_MAX + 2; i++) {
      await seedRun(t, FLUSH, T0 - (60 + i) * MINUTE, { owed: 1, owedUntil: T0 - MINUTE });
    }
    expect(await t.run((ctx) => settleOwedRuns(ctx, FLUSH, T0))).toHaveLength(OWED_SETTLE_MAX);
    expect(await t.run((ctx) => settleOwedRuns(ctx, FLUSH, T0))).toHaveLength(2);
    expect(await t.run((ctx) => settleOwedRuns(ctx, FLUSH, T0))).toEqual([]);
  });

  test('a job words its own owed work (the metrics rollup’s links, B01-8h-1)', async () => {
    const t = harness();
    const due = await seedRun(t, ANALYTICS_ROLLUP_JOB, T0 - 2 * 3_600_000, {
      counts: { links: 14, linksDone: 13 },
      owed: 1,
      owedUntil: T0 - MINUTE,
    });
    expect(
      await t.run((ctx) => settleOwedRuns(ctx, ANALYTICS_ROLLUP_JOB, T0, rollupUnreportedLine)),
    ).toEqual([{ startedAt: T0 - 2 * 3_600_000, unreported: 1 }]);
    expect((await runOf(t, due))?.counts).toEqual({ links: 14, linksDone: 13, unreported: 1 });
    expect((await linesOf(t, due)).map((l) => [l.kind, l.text])).toEqual([
      ['warn', rollupUnreportedLine(1)],
    ]);
  });

  test('the words', () => {
    expect(unreportedLine(1)).toBe(
      'Stopped waiting on 1 delivery batch or receipt check that never reported back',
    );
    expect(unreportedLine(3)).toMatch(/^Stopped waiting on 3 delivery batches/);
  });
});

describe('the day counter and the staff mail record', () => {
  test('a day sums what reaches it, under the day keys, on the tick’s UTC day', async () => {
    const t = harness();
    const late = T0 + 3 * 3_600_000 + 59 * MINUTE; // 23:59 the same UTC day
    await t.run((ctx) =>
      addToNotificationDay(ctx, 'flush', T0, { written: 3, reads: 41, passes: 1 }),
    );
    await t.run((ctx) =>
      addToNotificationDay(ctx, 'flush', late, { written: 1, pushOk: 2, written_report_rated: 1 }),
    );
    expect(await t.run((ctx) => addToNotificationDay(ctx, 'flush', T0, { reads: 9 }))).toBe(false);
    const rows = await t.run((ctx) => ctx.db.query('notificationDays').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      day: notificationDayOf(T0),
      writer: 'flush',
      counts: { written: 4, pushOk: 2, written_report_rated: 1 },
      keepUntil: notificationDayOf(T0) + NOTIFICATION_DAY_KEEP_DAYS * DAY,
    });
  });

  test('each writer adds to its own row of the day; the day is their sum', async () => {
    const t = harness();
    await t.run((ctx) => addToNotificationDay(ctx, 'flush', T0, { written: 3, batches: 1 }));
    await t.run((ctx) => addToNotificationDay(ctx, 'delivery', T0, { pushOk: 2, written: 0 }));
    await t.run((ctx) => addToNotificationDay(ctx, 'delivery', T0 + MINUTE, { pushOk: 1 }));
    await t.run((ctx) => addToNotificationDay(ctx, 'pass', T0, { written: 2, batches: 1 }));
    await t.run((ctx) => addToNotificationDay(ctx, 'prompt', T0 - DAY, { prompted: 4 }));
    const rows = await t.run((ctx) => ctx.db.query('notificationDays').collect());
    // One row per day and writer: a tick never patches the row delivery's records patch.
    expect(rows.map((r) => [r.day, r.writer]).sort()).toEqual(
      [
        [notificationDayOf(T0), 'delivery'],
        [notificationDayOf(T0), 'flush'],
        [notificationDayOf(T0), 'pass'],
        [notificationDayOf(T0 - DAY), 'prompt'],
      ].sort(),
    );
    const byDay = new Map(dayTotalsOf(rows).map((d) => [d.day, d.counts]));
    expect(byDay.get(notificationDayOf(T0))).toEqual({ written: 5, batches: 2, pushOk: 3 });
    expect(byDay.get(notificationDayOf(T0 - DAY))).toEqual({ prompted: 4 });
  });

  test('a staff email is counts and a trimmed reference, nothing else', async () => {
    const t = harness();
    const id = await t.run((ctx) =>
      recordStaffEmail(ctx, {
        kind: 'safetyFlag',
        sentAt: T0,
        recipients: 1.7,
        accepted: -2,
        ref: ` flag:${'x'.repeat(200)} `,
      }),
    );
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row).toMatchObject({
      kind: 'safetyFlag',
      recipients: 1,
      accepted: 0,
      keepUntil: T0 + STAFF_EMAIL_KEEP_DAYS * DAY,
    });
    expect(row?.ref).toHaveLength(STAFF_EMAIL_REF_MAX);
    expect(row?.pending).toBeUndefined();
  });

  test('all three are swept by prune cron records', async () => {
    expect(PRUNED_TABLES).toEqual(
      expect.arrayContaining(['notificationDays', 'staffEmails', 'metricRollupLinks']),
    );
    const t = harness();
    await t.run(async (ctx) => {
      await ctx.db.insert('notificationDays', {
        day: T0 - 40 * DAY,
        writer: 'flush',
        counts: {},
        updatedAt: T0 - 40 * DAY,
        keepUntil: T0 - DAY,
      });
      await ctx.db.insert('staffEmails', {
        kind: 'imagery',
        sentAt: T0 - 40 * DAY,
        recipients: 2,
        accepted: 2,
        keepUntil: T0 - DAY,
      });
      // The metrics rollup's link records (B01-8h-1) are swept the same way, after both.
      await ctx.db.insert('metricRollupLinks', {
        tickAt: T0 - 31 * DAY,
        link: 'dayActivity',
        covers: '2026-11-01',
        outcome: 'ok',
        metrics: 3,
        scans: 3,
        capsHit: 0,
        partial: [],
        startedAt: T0 - 31 * DAY,
        finishedAt: T0 - 31 * DAY,
        keepUntil: T0 - DAY,
      });
    });
    await t.mutation(internal.cronRunJobs.prune, { table: 'notificationDays' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.query('notificationDays').collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('staffEmails').collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('metricRollupLinks').collect())).toEqual([]);
  });
});
