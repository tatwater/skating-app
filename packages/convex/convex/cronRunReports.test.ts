/**
 * **Reports owed to a run, and the one fold that adds them** (D407): a reporter writes only its own
 * row and wakes its lane; one fold per lane adds a page of reports to their runs by the rules the
 * reporters used to apply themselves, deletes them, and goes idle only when none is left.
 */

import {
  ANALYTICS_ROLLUP_JOB,
  CRON_KILLED_AFTER_MS,
  NOTIFICATIONS_FLUSH_JOB,
  NOTIFICATIONS_RETRY_JOB,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { PRUNED_TABLES } from './cronRunJobs';
import {
  FOLD_PAGE,
  foldReports,
  REPORT_KEEP_DAYS,
  REPORT_LINES_MAX,
  type RunReport,
  reportToRun,
} from './cronRunReports';
import * as cronRuns from './cronRuns';
import { addToTickRun, RUN_ADDED_LINES_MAX, settleOwedRuns } from './cronRuns';
import {
  FOLD_DELAY_MS,
  FOLD_LINGER_STEPS,
  FOLD_STUCK_MS,
  foldLaneNamed,
  foldLaneOf,
  LATE_LINK_LINE,
  LATE_REPORT_LINE,
  wakeFold,
} from './lib/foldLanes';
import { dayTotalsOf } from './lib/notificationDays';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const DAY = 86_400_000;
/** Saturday 5 December 2026, 12:00 UTC. */
const T0 = Date.UTC(2026, 11, 5, 12);
const ROLLUP = ANALYTICS_ROLLUP_JOB;
const FLUSH = NOTIFICATIONS_FLUSH_JOB;
const RETRY = NOTIFICATIONS_RETRY_JOB;
const DELIVERY_LANE = 'notification delivery';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function seedRun(
  t: T,
  job: string,
  startedAt: number,
  extra: Partial<Doc<'cronRuns'>> = {},
): Promise<Id<'cronRuns'>> {
  return await t.run(async (ctx) => {
    const id = await ctx.db.insert('cronRuns', {
      job,
      startedAt,
      finishedAt: startedAt + 40,
      outcome: 'ok',
      trigger: 'cron',
      counts: { links: 3 },
      keepUntil: startedAt + 30 * DAY,
      ...extra,
    });
    await ctx.db.insert('runEvents', {
      cronRunId: id,
      seq: 0,
      at: startedAt,
      loggedAt: startedAt,
      kind: 'line',
      text: 'the tick’s own line',
      keepUntil: startedAt + 30 * DAY,
    });
    return id;
  });
}

const report = (job: string, tickAt: number, over: Partial<RunReport> = {}): RunReport => ({
  job,
  tickAt,
  counts: { linksDone: 1, metrics: 2 },
  lines: [{ kind: 'line', text: `part of ${tickAt}`, loggedAt: T0 }],
  owed: -1,
  ...over,
});

const runOf = (t: T, id: Id<'cronRuns'>) => t.run((ctx) => ctx.db.get(id));
const linesOf = (t: T, id: Id<'cronRuns'>) =>
  t.run(async (ctx) =>
    (
      await ctx.db
        .query('runEvents')
        .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', id))
        .collect()
    ).map((e) => ({ seq: e.seq, kind: e.kind, text: e.text })),
  );
const reportsOf = (t: T) => t.run((ctx) => ctx.db.query('cronRunReports').collect());
const laneOf = (t: T, lane: string) =>
  t.run((ctx) =>
    ctx.db
      .query('cronFoldLanes')
      .withIndex('by_lane', (q) => q.eq('lane', lane))
      .first(),
  );
const folds = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query('_scheduled_functions').collect())
      .filter((f) => f.name === 'cronRunReports:fold' && f.state.kind === 'pending')
      .map((f) => ({
        id: f._id,
        at: f.scheduledTime,
        args: f.args[0] as { lane: string; token: number; empty: number },
      })),
  );
const foldOnce = (t: T, args: { lane: string; token: number; empty: number }) =>
  t.mutation(internal.cronRunReports.fold, args);
const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const fold = (t: T, lane: string) =>
  t.run(async (ctx) => {
    const config = foldLaneNamed(lane);
    if (config === null) throw new Error(`no lane ${lane}`);
    const reports = await ctx.db
      .query('cronRunReports')
      .withIndex('by_lane', (q) => q.eq('lane', lane))
      .collect();
    return await foldReports(ctx, config, reports, Date.now());
  });

describe('the lanes', () => {
  test('the rollup has its own lane; the flush and the retry share delivery’s; nothing else folds', () => {
    expect(foldLaneOf(ROLLUP)).toMatchObject({ lane: ROLLUP, lateLine: LATE_LINK_LINE });
    expect(foldLaneOf(ROLLUP)?.deliveryDay).toBe(false);
    expect(foldLaneOf(FLUSH)).toMatchObject({ lane: DELIVERY_LANE, lateLine: LATE_REPORT_LINE });
    expect(foldLaneOf(RETRY)).toBe(foldLaneOf(FLUSH));
    expect(foldLaneOf(FLUSH)?.deliveryDay).toBe(true);
    expect(foldLaneOf('prune cron records')).toBeNull();
    expect(foldLaneNamed('nope')).toBeNull();
  });
});

describe('a reporter writes only its own row', () => {
  test('the run, its lines and the day are untouched until the fold; the report waits', async () => {
    const t = harness();
    const id = await seedRun(t, FLUSH, T0 - 5_000, { owed: 2, owedUntil: T0 + DAY });
    const before = await runOf(t, id);
    await t.run((ctx) => reportToRun(ctx, report(FLUSH, T0 - 5_000, { counts: { pushOk: 3 } })));
    expect(await runOf(t, id)).toEqual(before);
    expect(await linesOf(t, id)).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query('notificationDays').collect())).toEqual([]);
    const [waiting] = await reportsOf(t);
    expect(waiting).toMatchObject({
      lane: DELIVERY_LANE,
      job: FLUSH,
      tickAt: T0 - 5_000,
      counts: { pushOk: 3 },
      owed: -1,
    });
    // convex-test's clock moves a millisecond a transaction.
    expect((waiting?.keepUntil ?? 0) - (waiting?.at ?? 0)).toBe(REPORT_KEEP_DAYS * DAY);
    expect(waiting?.at).toBeLessThanOrEqual(T0 + 5);
  });

  test('a burst’s reporters find the lane pending and never write it', async () => {
    const t = harness();
    await seedRun(t, ROLLUP, T0, { owed: 5 });
    await t.run((ctx) => reportToRun(ctx, report(ROLLUP, T0)));
    const woken = await laneOf(t, ROLLUP);
    expect(woken).toMatchObject({ pending: true, wokenAt: T0 });
    expect(await folds(t)).toHaveLength(1);
    vi.setSystemTime(T0 + 200);
    for (let i = 0; i < 4; i++) await t.run((ctx) => reportToRun(ctx, report(ROLLUP, T0)));
    // The lane row is the same document, unmodified; still one fold on its way.
    expect(await laneOf(t, ROLLUP)).toEqual(woken);
    expect(await folds(t)).toHaveLength(1);
    expect(await reportsOf(t)).toHaveLength(5);
  });

  test('its counts and lines are made writable: field-like keys, finite numbers, at most the line cap', async () => {
    const t = harness();
    const lines = Array.from({ length: REPORT_LINES_MAX + 5 }, (_, i) => ({
      kind: 'line' as const,
      text: `line ${i}`,
      loggedAt: T0,
    }));
    await t.run((ctx) =>
      reportToRun(ctx, {
        job: ROLLUP,
        tickAt: T0,
        counts: { good: 1, 'bad key': 2, nan: Number.NaN },
        lines,
        owed: -1.7,
        owedUntil: Number.POSITIVE_INFINITY,
        failure: 'x'.repeat(900),
      }),
    );
    const [r] = await reportsOf(t);
    expect(r?.counts).toEqual({ good: 1 });
    expect(r?.lines).toHaveLength(REPORT_LINES_MAX);
    expect(r?.owed).toBe(-1);
    expect(r?.owedUntil).toBeUndefined();
    expect(r?.failure).toHaveLength(500);
  });

  test('a job with no lane writes nothing and says so', async () => {
    const t = harness();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await t.run((ctx) => reportToRun(ctx, report('prune cron records', T0)))).toBe(false);
    expect(await reportsOf(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('cronFoldLanes').collect())).toEqual([]);
    expect(errors).toHaveBeenCalled();
  });
});

describe('the wake', () => {
  test('an idle lane is marked pending and given one fold, a second on', async () => {
    const t = harness();
    expect(await t.run((ctx) => wakeFold(ctx, ROLLUP))).toBe(true);
    const [f] = await folds(t);
    expect(f?.args).toEqual({ lane: ROLLUP, token: T0, empty: 0 });
    expect(f?.at).toBe(T0 + FOLD_DELAY_MS);
    expect(await t.run((ctx) => wakeFold(ctx, ROLLUP))).toBe(false);
    expect(await folds(t)).toHaveLength(1);
  });

  test('a lane pending longer than the stuck wait is woken again; the old chain stops at its next fold', async () => {
    const t = harness();
    await seedRun(t, ROLLUP, T0, { owed: 1 });
    await t.run((ctx) => wakeFold(ctx, ROLLUP));
    const [old] = await folds(t);
    vi.setSystemTime(T0 + FOLD_STUCK_MS);
    await t.run((ctx) => reportToRun(ctx, report(ROLLUP, T0)));
    const lane = await laneOf(t, ROLLUP);
    expect(lane?.wokenAt).toBe(T0 + FOLD_STUCK_MS);
    // The old token folds nothing and schedules nothing.
    await foldOnce(t, old?.args as never);
    expect(await reportsOf(t)).toHaveLength(1);
    const live = (await folds(t)).filter((f) => f.args.token === lane?.wokenAt);
    expect(live).toHaveLength(1);
    await foldOnce(t, live[0]?.args as never);
    expect(await reportsOf(t)).toEqual([]);
  });

  test('two wakes in one millisecond never share a token', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      await ctx.db.insert('cronFoldLanes', { lane: ROLLUP, pending: false, wokenAt: T0 });
    });
    await t.run((ctx) => wakeFold(ctx, ROLLUP));
    expect((await laneOf(t, ROLLUP))?.wokenAt).toBe(T0 + 1);
  });

  test('a run the recorder writes owing work wakes its lane; one owing nothing, or of a job with no lane, does not', async () => {
    const t = harness();
    await t.mutation(internal.cronRuns.tickMutation, { job: 'prune cron records' });
    expect(await t.run((ctx) => ctx.db.query('cronFoldLanes').collect())).toEqual([]);
    await t.mutation(internal.cronRuns.tickMutation, { job: ROLLUP });
    expect(await laneOf(t, ROLLUP)).toMatchObject({ pending: true });
    expect((await folds(t)).map((f) => f.args.lane)).toEqual([ROLLUP]);
  });
});

describe('the fold adds reports as the reporters did', () => {
  test('counts summed, owed counted down and cleared at zero, lines after the run’s own, reports deleted', async () => {
    const t = harness();
    const id = await seedRun(t, ROLLUP, T0, { owed: 2, owedUntil: T0 + DAY });
    await t.run(async (ctx) => {
      await reportToRun(ctx, report(ROLLUP, T0, { counts: { linksDone: 1, metrics: 4 } }));
      await reportToRun(ctx, report(ROLLUP, T0, { counts: { linksFailed: 1, metrics: 0 } }));
    });
    expect(await fold(t, ROLLUP)).toEqual({ folded: 2, runs: 1, dropped: 0, late: 0 });
    const run = await runOf(t, id);
    expect(run?.counts).toEqual({ links: 3, linksDone: 1, linksFailed: 1, metrics: 4 });
    expect(run?.owed).toBeUndefined();
    expect(run?.owedUntil).toBeUndefined();
    expect(run?.outcome).toBe('ok');
    expect(run?.finishedAt).toBe(T0 + 40);
    expect((await linesOf(t, id)).map((l) => l.seq)).toEqual([0, 1, 2]);
    expect(await reportsOf(t)).toEqual([]);
    // Folding again finds nothing: a report is counted once.
    expect(await fold(t, ROLLUP)).toEqual({ folded: 0, runs: 0, dropped: 0, late: 0 });
    expect((await runOf(t, id))?.counts?.metrics).toBe(4);
  });

  test('a report that owes more raises owed and keeps the later clock', async () => {
    const t = harness();
    const id = await seedRun(t, FLUSH, T0, { owed: 1, owedUntil: T0 + 1_000 });
    await t.run((ctx) =>
      reportToRun(ctx, report(FLUSH, T0, { counts: { pushOk: 1 }, owed: 0, owedUntil: T0 + DAY })),
    );
    await fold(t, DELIVERY_LANE);
    expect(await runOf(t, id)).toMatchObject({ owed: 1, owedUntil: T0 + DAY });
  });

  test('a report owing more with no clock waits the killed-after time', async () => {
    const t = harness();
    const id = await seedRun(t, FLUSH, T0);
    await t.run((ctx) => reportToRun(ctx, report(FLUSH, T0, { owed: 2 })));
    await fold(t, DELIVERY_LANE);
    const run = await runOf(t, id);
    expect(run?.owed).toBe(2);
    expect((run?.owedUntil ?? 0) - T0 - CRON_KILLED_AFTER_MS).toBeLessThanOrEqual(5);
    expect(run?.owedUntil).toBeGreaterThanOrEqual(T0 + CRON_KILLED_AFTER_MS);
  });

  test('a failure marks the run failed with its words', async () => {
    const t = harness();
    const id = await seedRun(t, ROLLUP, T0, { owed: 1 });
    await t.run((ctx) =>
      reportToRun(ctx, report(ROLLUP, T0, { failure: 'dayGate failed: Error' })),
    );
    await fold(t, ROLLUP);
    expect(await runOf(t, id)).toMatchObject({ outcome: 'failed', error: 'dayGate failed: Error' });
  });

  test('a late report takes its unreported back, with the lane’s closing line, never counted twice', async () => {
    const t = harness();
    const id = await seedRun(t, ROLLUP, T0, { counts: { links: 3, linksDone: 2, unreported: 1 } });
    await t.run((ctx) => reportToRun(ctx, report(ROLLUP, T0)));
    expect(await fold(t, ROLLUP)).toEqual({ folded: 1, runs: 1, dropped: 0, late: 1 });
    const run = await runOf(t, id);
    expect(run?.counts).toMatchObject({ linksDone: 3, unreported: 0 });
    expect(run?.owed).toBeUndefined();
    expect((await linesOf(t, id)).at(-1)?.text).toBe(LATE_LINK_LINE);
  });

  test('a report for a run never written is dropped, deleted, and opens nothing', async () => {
    const t = harness();
    await t.run((ctx) => reportToRun(ctx, report(ROLLUP, T0)));
    expect(await fold(t, ROLLUP)).toEqual({ folded: 0, runs: 0, dropped: 1, late: 0 });
    expect(await reportsOf(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('cronRuns').collect())).toEqual([]);
  });

  test('reports for several runs reach exactly their own (the previous minute’s run is another)', async () => {
    const t = harness();
    const a = await seedRun(t, FLUSH, T0 - 60_000, { counts: {} });
    const b = await seedRun(t, FLUSH, T0, { counts: {} });
    const c = await seedRun(t, RETRY, T0, { counts: {} });
    await t.run(async (ctx) => {
      await reportToRun(ctx, report(FLUSH, T0, { counts: { pushOk: 2 } }));
      await reportToRun(ctx, report(FLUSH, T0 - 60_000, { counts: { pushOk: 5 } }));
      await reportToRun(ctx, report(RETRY, T0, { counts: { pushOk: 7 } }));
    });
    expect(await fold(t, DELIVERY_LANE)).toMatchObject({ folded: 3, runs: 3 });
    expect((await runOf(t, a))?.counts).toEqual({ pushOk: 5 });
    expect((await runOf(t, b))?.counts).toEqual({ pushOk: 2 });
    expect((await runOf(t, c))?.counts).toEqual({ pushOk: 7 });
  });

  test('delivery’s lane adds to the delivery day row only what a run took; the rollup’s adds to none', async () => {
    const t = harness();
    await seedRun(t, FLUSH, T0, { counts: {} });
    await seedRun(t, ROLLUP, T0, { counts: {} });
    await t.run(async (ctx) => {
      await reportToRun(ctx, report(FLUSH, T0, { counts: { pushMessages: 3, pushOk: 2 } }));
      // No run at this tick: dropped, and not on the day.
      await reportToRun(ctx, report(FLUSH, T0 + 5, { counts: { pushMessages: 9 } }));
      await reportToRun(ctx, report(ROLLUP, T0, { counts: { metrics: 4 } }));
    });
    await fold(t, DELIVERY_LANE);
    await fold(t, ROLLUP);
    const days = await t.run((ctx) => ctx.db.query('notificationDays').collect());
    expect(days.map((d) => d.writer)).toEqual(['delivery']);
    expect(dayTotalsOf(days)).toEqual([
      { day: Math.floor(T0 / DAY) * DAY, counts: { pushMessages: 3, pushOk: 2 } },
    ]);
  });

  test('lines past the run’s room are dropped; the closing room is kept', async () => {
    const t = harness();
    const id = await seedRun(t, ROLLUP, T0, { counts: { unreported: 1 } });
    const many = Array.from({ length: REPORT_LINES_MAX }, (_, i) => ({
      kind: 'line' as const,
      text: `l${i}`,
      loggedAt: T0,
    }));
    await t.run(async (ctx) => {
      for (let i = 0; i < 8; i++) await reportToRun(ctx, report(ROLLUP, T0, { lines: many }));
    });
    await fold(t, ROLLUP);
    const lines = await linesOf(t, id);
    // As the reports adding themselves would have kept: the run's room (200 + 100, less its own
    // line), its last four kept for the closing words, of which one is used.
    expect(lines).toHaveLength(1 + (200 + RUN_ADDED_LINES_MAX - 1 - 4) + 1);
    expect(lines.at(-1)?.text).toBe(LATE_LINK_LINE);
  });

  test('property: folded in any pages, a run ends as the reports adding themselves in turn left it', async () => {
    const reportArb = fc.record({
      counts: fc.dictionary(
        fc.constantFrom('pushOk', 'pushErrors', 'emailed', 'receiptsOk'),
        fc.integer({ min: 0, max: 9 }),
      ),
      owed: fc.constantFrom(-1, -1, 0, 1),
      owedUntil: fc.option(fc.integer({ min: 0, max: DAY }), { nil: undefined }),
    });
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 2 }),
        fc.array(reportArb, { minLength: 1, maxLength: 12 }),
        fc.array(fc.integer({ min: 1, max: 5 }), { minLength: 12, maxLength: 12 }),
        async (owed0, unreported0, reports, pages) => {
          const t = harness();
          const start = {
            counts: { written: 1, ...(unreported0 > 0 ? { unreported: unreported0 } : {}) },
            ...(owed0 > 0 ? { owed: owed0, owedUntil: T0 + 500 } : {}),
          };
          const folded = await seedRun(t, FLUSH, T0, start);
          const twin = await seedRun(t, RETRY, T0, start);
          let at = 0;
          let page = 0;
          while (at < reports.length) {
            const n = pages[page++ % pages.length] as number;
            const slice = reports.slice(at, at + n);
            at += n;
            await t.run(async (ctx) => {
              for (const r of slice) {
                await reportToRun(ctx, {
                  job: FLUSH,
                  tickAt: T0,
                  counts: r.counts,
                  lines: [],
                  owed: r.owed,
                  ...(r.owedUntil !== undefined ? { owedUntil: T0 + r.owedUntil } : {}),
                });
              }
            });
            await fold(t, DELIVERY_LANE);
          }
          // The twin: each report adding itself, as `notificationDelivery.recordToRun` did.
          await t.run(async (ctx) => {
            for (const r of reports) {
              const run = await ctx.db.get(twin);
              const late = (run?.owed ?? 0) === 0 && (run?.counts?.unreported ?? 0) > 0;
              await addToTickRun(
                ctx,
                RETRY,
                T0,
                late ? { ...r.counts, unreported: (r.counts.unreported ?? 0) - 1 } : r.counts,
                {
                  exact: true,
                  followUp: true,
                  owed: late ? r.owed + 1 : r.owed,
                  ...(r.owedUntil !== undefined ? { owedUntil: T0 + r.owedUntil } : {}),
                },
              );
            }
          });
          const a = await runOf(t, folded);
          const b = await runOf(t, twin);
          expect(a?.counts).toEqual(b?.counts);
          expect(a?.owed).toEqual(b?.owed);
          expect(a?.owedUntil).toEqual(b?.owedUntil);
          // owed + unreported never below zero.
          expect((a?.owed ?? 0) + (a?.counts?.unreported ?? 0)).toBeGreaterThanOrEqual(0);
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe('the chain', () => {
  test('a fold that found reports looks again a second on; empty folds a second apart, then the lane goes idle', async () => {
    const t = harness();
    const id = await seedRun(t, ROLLUP, T0, { owed: 1 });
    await t.run((ctx) => reportToRun(ctx, report(ROLLUP, T0)));
    let [f] = await folds(t);
    await t.run((ctx) => ctx.scheduler.cancel(f?.id as Id<'_scheduled_functions'>));
    vi.setSystemTime(T0 + FOLD_DELAY_MS);
    await foldOnce(t, f?.args as never);
    expect((await runOf(t, id))?.counts?.linksDone).toBe(1);
    for (let empty = 0; empty <= FOLD_LINGER_STEPS; empty++) {
      [f] = await folds(t);
      expect(f?.args.empty).toBe(empty);
      expect(f?.at).toBe(Date.now() + FOLD_DELAY_MS);
      expect((await laneOf(t, ROLLUP))?.pending).toBe(true);
      await t.run((ctx) => ctx.scheduler.cancel(f?.id as Id<'_scheduled_functions'>));
      vi.setSystemTime(f?.at as number);
      await foldOnce(t, f?.args as never);
    }
    expect(await folds(t)).toEqual([]);
    expect(await laneOf(t, ROLLUP)).toMatchObject({ pending: false, idleAt: Date.now() });
    // A report after the lane went idle wakes it again.
    await t.run((ctx) => reportToRun(ctx, report(ROLLUP, T0)));
    expect(await laneOf(t, ROLLUP)).toMatchObject({ pending: true });
    expect(await folds(t)).toHaveLength(1);
  });

  test('a full page folds again at once', async () => {
    const t = harness();
    await seedRun(t, ROLLUP, T0, { owed: FOLD_PAGE + 3 });
    await t.run(async (ctx) => {
      for (let i = 0; i < FOLD_PAGE + 3; i++) await reportToRun(ctx, report(ROLLUP, T0));
    });
    const [f] = await folds(t);
    await t.run((ctx) => ctx.scheduler.cancel(f?.id as Id<'_scheduled_functions'>));
    await foldOnce(t, f?.args as never);
    expect(await reportsOf(t)).toHaveLength(3);
    const [next] = await folds(t);
    expect((next?.at ?? 0) - Date.now()).toBeLessThanOrEqual(5);
    expect(next?.args.empty).toBe(0);
  });

  test('a fold for a lane that isn’t pending, or isn’t a lane, does nothing', async () => {
    const t = harness();
    await foldOnce(t, { lane: ROLLUP, token: T0, empty: 0 });
    await t.run(async (ctx) => {
      await ctx.db.insert('cronFoldLanes', { lane: 'gone', pending: true, wokenAt: T0 });
    });
    await foldOnce(t, { lane: 'gone', token: T0, empty: 0 });
    expect(await laneOf(t, 'gone')).toMatchObject({ pending: false });
    expect(await folds(t)).toEqual([]);
  });

  test('a burst of 28 records, drained: every report in, sums exact, owed cleared, the lane idle', async () => {
    const t = harness();
    const id = await seedRun(t, ROLLUP, T0, { counts: { links: 28 }, owed: 28 });
    for (let i = 0; i < 28; i++) {
      await t.mutation(internal.analyticsRollup.recordLink, {
        tickAt: T0,
        link: 'pulse',
        covers: '2026-12-05',
        startedAt: T0,
        outcome: {
          ok: true,
          tally: { metrics: 2, scans: 1, capsHit: 0, fullest: null, partial: [] },
        },
      });
    }
    await drain(t);
    const run = await runOf(t, id);
    expect(run?.counts).toEqual({ links: 28, linksDone: 28, metrics: 56, scans: 28, capsHit: 0 });
    expect(run?.owed).toBeUndefined();
    expect((await linesOf(t, id)).map((l) => l.seq)).toEqual([...Array(29).keys()]);
    expect(await reportsOf(t)).toEqual([]);
    expect(await laneOf(t, ROLLUP)).toMatchObject({ pending: false });
  });
});

describe('nothing holds a lane up', () => {
  test('one run’s fold that throws drops its reports, logged; the others in the page still land', async () => {
    const t = harness();
    const bad = await seedRun(t, ROLLUP, T0, { owed: 1 });
    const good = await seedRun(t, ROLLUP, T0 + 1, { owed: 1 });
    await t.run(async (ctx) => {
      await reportToRun(ctx, report(ROLLUP, T0));
      await reportToRun(ctx, report(ROLLUP, T0 + 1));
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(cronRuns, 'appendRunLines').mockRejectedValueOnce(new Error('lines broke'));
    const [f] = await folds(t);
    await foldOnce(t, f?.args as never);
    expect(errors).toHaveBeenCalled();
    // The failed run's addition rolled back whole; its report is gone, never to be counted twice.
    expect((await runOf(t, bad))?.counts).toEqual({ links: 3 });
    expect((await runOf(t, bad))?.owed).toBe(1);
    expect((await runOf(t, good))?.counts).toMatchObject({ linksDone: 1 });
    expect(await reportsOf(t)).toEqual([]);
  });

  test('the tick’s settle wakes a lane whose fold died with reports waiting; an idle empty lane is left alone', async () => {
    const t = harness();
    await seedRun(t, ROLLUP, T0, { owed: 1 });
    await t.run((ctx) => reportToRun(ctx, report(ROLLUP, T0)));
    // The chain died: its fold never runs, the lane stays pending.
    const [dead] = await folds(t);
    await t.run((ctx) => ctx.scheduler.cancel(dead?.id as Id<'_scheduled_functions'>));
    vi.setSystemTime(T0 + FOLD_STUCK_MS - 1);
    await t.run((ctx) => settleOwedRuns(ctx, ROLLUP, Date.now()));
    expect(await folds(t)).toEqual([]);
    vi.setSystemTime(T0 + FOLD_STUCK_MS);
    await t.run((ctx) => settleOwedRuns(ctx, ROLLUP, Date.now()));
    const [revived] = await folds(t);
    expect(revived?.args.token).toBe(T0 + FOLD_STUCK_MS);
    await foldOnce(t, revived?.args as never);
    expect(await reportsOf(t)).toEqual([]);
    // Nothing waiting on the delivery lane: the settle writes no lane row for it.
    await t.run((ctx) => settleOwedRuns(ctx, FLUSH, Date.now()));
    expect(await laneOf(t, DELIVERY_LANE)).toBeNull();
  });
});

describe('bounds', () => {
  test('a full page of the widest reports over as many runs stays under half of each transaction limit', async () => {
    const t = harness();
    const wide = Array.from({ length: REPORT_LINES_MAX }, (_, i) => ({
      kind: 'warn' as const,
      text: `${i} ${'x'.repeat(490)}`,
      loggedAt: T0,
    }));
    const counts = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`k${i}`, i]));
    for (let i = 0; i < FOLD_PAGE; i++) {
      await seedRun(t, FLUSH, T0 + i, { owed: 2 });
      await t.run((ctx) =>
        reportToRun(ctx, report(FLUSH, T0 + i, { counts, lines: wide, owed: 0 })),
      );
    }
    const used = await t.run(async (ctx) => {
      const reports = await ctx.db
        .query('cronRunReports')
        .withIndex('by_lane', (q) => q.eq('lane', DELIVERY_LANE))
        .take(FOLD_PAGE);
      const config = foldLaneNamed(DELIVERY_LANE);
      if (config === null) throw new Error('no lane');
      await foldReports(ctx, config, reports, Date.now());
      return await ctx.meta.getTransactionMetrics();
    });
    expect(used.databaseQueries.used).toBeLessThan(4_096 / 2);
    expect(used.documentsRead.used).toBeLessThan(32_000 / 2);
    expect(used.documentsWritten.used).toBeLessThan(16_000 / 2);
    expect(used.bytesRead.used).toBeLessThan(8 * 1024 * 1024);
    expect(used.bytesWritten.used).toBeLessThan(8 * 1024 * 1024);
  });

  test('reports no fold reached are swept by prune cron records, last', () => {
    expect(PRUNED_TABLES.at(-1)).toBe('cronRunReports');
  });
});
