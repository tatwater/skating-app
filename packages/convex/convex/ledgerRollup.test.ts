/**
 * The Cost Ledger's month rollup (B01-8f, ruling 4, D360): both months from the meters' day rows,
 * patched only when changed, idempotent, its own transaction inside the metrics tick's fan-out (a
 * rollup that throws leaves the metrics jobs done), the backfill's chain, and the reads pricing from
 * the rollup's rows alone — never a day row.
 *
 * Everything runs core's real money math; the one hook, `rec.throwRollup`, makes core's
 * `rollupMeterMonth` throw so the fan-out's isolation can be proven.
 */

import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import {
  LEDGER_BACKFILL_MONTH_AHEAD,
  LEDGER_BACKFILL_MONTH_INVALID,
  LEDGER_BACKFILL_MONTH_TOO_OLD,
} from './ledgerRollup';
import schema from './schema';

const rec = vi.hoisted(() => ({ throwRollup: false }));

vi.mock('@skating/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@skating/core')>();
  return {
    ...core,
    rollupMeterMonth: (...args: Parameters<typeof core.rollupMeterMonth>) => {
      if (rec.throwRollup) throw new Error('rollup refused');
      return core.rollupMeterMonth(...args);
    },
  };
});

const modules = import.meta.glob('./**/*.*s');
type T = ReturnType<typeof convexTest>;

const DAY = 86_400_000;
/** Noon UTC, 15 November 2026. */
const NOW = Date.UTC(2026, 10, 15, 12);

beforeEach(() => {
  rec.throwRollup = false;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** One meter's day row, as the meters write it. */
async function day(
  t: T,
  provider: string,
  dayMs: number,
  row: { calls?: number; weightedCalls?: number; quantity?: number },
) {
  await t.run((ctx) =>
    ctx.db.insert('externalApiCalls', {
      provider,
      dayMs,
      calls: row.calls ?? 0,
      weightedCalls: row.weightedCalls ?? 0,
      updatedAt: dayMs,
      ...(row.quantity !== undefined ? { quantity: row.quantity } : {}),
    }),
  );
}

const monthRows = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('ledgerMonths').take(500)).sort((a, b) =>
      a.month === b.month ? (a.meter < b.meter ? -1 : 1) : a.month < b.month ? -1 : 1,
    ),
  );

describe('rollupMonths', () => {
  test('rolls every meter’s previous and current month from its day rows', async () => {
    const t = convexTest(schema, modules);
    await day(t, 'open-meteo', Date.UTC(2026, 9, 3), { calls: 4, weightedCalls: 3.26 });
    await day(t, 'open-meteo', Date.UTC(2026, 10, 2), { calls: 1, weightedCalls: 0.7 });
    await day(t, 'ors', Date.UTC(2026, 10, 2), { calls: 12, weightedCalls: 12 });
    await day(t, 'resend', Date.UTC(2026, 10, 9), { calls: 3, weightedCalls: 3 });
    await day(t, 'fly', Date.UTC(2026, 10, 9), { quantity: 90_000 });
    await day(t, 'fly', Date.UTC(2026, 10, 15), { quantity: 30_000 }); // today, still counting
    await day(t, 'r2', Date.UTC(2026, 10, 1), { quantity: 5_000 });
    await day(t, 'r2', Date.UTC(2026, 10, 12), { quantity: 4_000 });
    // Outside the two months, and a provider that isn't a ledger meter: never read.
    await day(t, 'fly', Date.UTC(2026, 8, 30), { quantity: 1 });
    await day(t, 'nws', Date.UTC(2026, 10, 2), { calls: 9 });
    const out = await t.mutation(internal.ledgerRollup.rollupMonths, {});
    expect(out).toEqual({ months: ['2026-10', '2026-11'], written: 6 });
    const rows = await monthRows(t);
    expect(rows.map((r) => [r.month, r.meter, r.days, r.total, r.peak, r.peakDay])).toEqual([
      ['2026-10', 'open-meteo', [{ day: 3, quantity: 33 }], 33, 33, 3],
      [
        '2026-11',
        'fly',
        [
          { day: 9, quantity: 90_000 },
          { day: 15, quantity: 30_000 },
        ],
        120_000,
        90_000,
        9,
      ],
      ['2026-11', 'open-meteo', [{ day: 2, quantity: 7 }], 7, 7, 2],
      ['2026-11', 'ors', [{ day: 2, quantity: 12 }], 12, 12, 2],
      [
        '2026-11',
        'r2',
        [
          { day: 1, quantity: 5_000 },
          { day: 12, quantity: 4_000 },
        ],
        4_000,
        5_000,
        1,
      ],
      ['2026-11', 'resend', [{ day: 9, quantity: 3 }], 3, 3, 9],
    ]);
    // The tick's own clock (the harness steps it a millisecond a function).
    expect(rows.every((r) => r.computedAt >= NOW && r.computedAt < NOW + 1_000)).toBe(true);
  });

  test('idempotent: a second tick over the same day rows writes nothing', async () => {
    const t = convexTest(schema, modules);
    await day(t, 'ors', Date.UTC(2026, 10, 2), { calls: 12 });
    await t.mutation(internal.ledgerRollup.rollupMonths, {});
    const first = await monthRows(t);
    vi.setSystemTime(NOW + 6 * 3_600_000);
    expect(await t.mutation(internal.ledgerRollup.rollupMonths, {})).toEqual({
      months: ['2026-10', '2026-11'],
      written: 0,
    });
    expect(await monthRows(t)).toEqual(first);
  });

  test('patches only the month that changed', async () => {
    const t = convexTest(schema, modules);
    await day(t, 'ors', Date.UTC(2026, 9, 2), { calls: 1 });
    await day(t, 'ors', Date.UTC(2026, 10, 2), { calls: 12 });
    await day(t, 'resend', Date.UTC(2026, 10, 2), { calls: 2 });
    await t.mutation(internal.ledgerRollup.rollupMonths, {});
    const firstAt = (await monthRows(t)).map((r) => r.computedAt);
    const later = NOW + 6 * 3_600_000;
    vi.setSystemTime(later);
    // Today's ORS row counts on; a new day for Resend; October untouched.
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('externalApiCalls')
        .withIndex('by_provider_day', (q) =>
          q.eq('provider', 'ors').eq('dayMs', Date.UTC(2026, 10, 2)),
        )
        .first();
      if (row) await ctx.db.patch(row._id, { calls: 13 });
    });
    await day(t, 'resend', Date.UTC(2026, 10, 3), { calls: 1 });
    expect((await t.mutation(internal.ledgerRollup.rollupMonths, {})).written).toBe(2);
    const rows = await monthRows(t);
    expect(rows.map((r) => [r.month, r.meter, r.total])).toEqual([
      ['2026-10', 'ors', 1],
      ['2026-11', 'ors', 13],
      ['2026-11', 'resend', 3],
    ]);
    expect(rows[0]?.computedAt).toBe(firstAt[0]);
    expect(rows.slice(1).every((r) => r.computedAt >= later)).toBe(true);
  });

  test('the month just ended is rolled as the previous month by the first tick after midnight', async () => {
    const t = convexTest(schema, modules);
    await day(t, 'fly', Date.UTC(2026, 10, 30), { quantity: 600 });
    await t.mutation(internal.ledgerRollup.rollupMonths, {});
    // The last hours of the 30th land after the tick before midnight.
    await t.run(async (ctx) => {
      const row = await ctx.db.query('externalApiCalls').first();
      if (row) await ctx.db.patch(row._id, { quantity: 900 });
    });
    vi.setSystemTime(Date.UTC(2026, 11, 1, 0, 30));
    const out = await t.mutation(internal.ledgerRollup.rollupMonths, {});
    expect(out).toEqual({ months: ['2026-11', '2026-12'], written: 1 });
    expect((await monthRows(t)).map((r) => [r.month, r.total])).toEqual([['2026-11', 900]]);
  });

  test('a month with no day rows writes no row, and a stored month is never emptied', async () => {
    const t = convexTest(schema, modules);
    expect((await t.mutation(internal.ledgerRollup.rollupMonths, {})).written).toBe(0);
    expect(await monthRows(t)).toEqual([]);
    await day(t, 'ors', Date.UTC(2026, 10, 2), { calls: 12 });
    await t.mutation(internal.ledgerRollup.rollupMonths, {});
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('externalApiCalls').take(10)) await ctx.db.delete(r._id);
    });
    expect((await t.mutation(internal.ledgerRollup.rollupMonths, {})).written).toBe(0);
    expect((await monthRows(t)).map((r) => r.total)).toEqual([12]);
  });

  test('at its bound — every meter with 61 day rows over two months — inside the limits', async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      for (const provider of ['open-meteo', 'ors', 'resend', 'fly', 'r2']) {
        for (let d = 0; d < 61; d++) {
          const dayMs = Date.UTC(2026, 9, 1) + d * DAY;
          await ctx.db.insert('externalApiCalls', {
            provider,
            dayMs,
            calls: 10,
            weightedCalls: 9.5,
            quantity: 1_000,
            updatedAt: dayMs,
          });
        }
      }
    });
    vi.setSystemTime(Date.UTC(2026, 10, 30, 23));
    expect((await t.mutation(internal.ledgerRollup.rollupMonths, {})).written).toBe(10);
    const rows = await monthRows(t);
    expect(rows.map((r) => r.days.length)).toEqual(Array(5).fill(31).concat(Array(5).fill(30)));
  });

  test('its own transaction in the metrics tick: a rollup that throws leaves the metrics jobs done', async () => {
    const t = convexTest(schema, modules);
    await day(t, 'ors', Date.UTC(2026, 10, 2), { calls: 12 });
    rec.throwRollup = true;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await t.mutation(internal.analyticsRollup.runRollup, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    errors.mockRestore();
    expect(await monthRows(t)).toEqual([]);
    const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').take(100));
    const byName = (name: string) => jobs.filter((j) => j.name.includes(name));
    expect(byName('ledgerRollup:rollupMonths').map((j) => j.state.kind)).toEqual(['failed']);
    // The day's parts for yesterday and today, each its own transaction (D405).
    const metrics = byName('analyticsRollup:rollupLinkWork').filter((j) =>
      (j.args[0] as { link: string }).link.startsWith('day'),
    );
    expect(metrics.length).toBe(10);
    expect(metrics.every((j) => j.state.kind === 'success')).toBe(true);
    // Once it stops throwing, the next tick rolls the month.
    rec.throwRollup = false;
    await t.mutation(internal.ledgerRollup.rollupMonths, {});
    expect((await monthRows(t)).map((r) => r.total)).toEqual([12]);
  });
});

describe('backfillMonths', () => {
  test('rolls each month in its own transaction from the one named through this one', async () => {
    const t = convexTest(schema, modules);
    for (const [m, calls] of [
      [7, 1],
      [8, 2],
      [9, 3],
      [10, 4],
    ] as const) {
      await day(t, 'ors', Date.UTC(2026, m, 5), { calls });
    }
    const first = await t.mutation(internal.ledgerRollup.backfillMonths, { from: '2026-09' });
    expect(first).toEqual({ months: ['2026-09'], written: 1 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await monthRows(t)).map((r) => [r.month, r.total])).toEqual([
      ['2026-09', 2],
      ['2026-10', 3],
      ['2026-11', 4],
    ]);
    const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').take(100));
    expect(jobs.map((j) => j.args[0])).toEqual([{ from: '2026-10' }, { from: '2026-11' }]);
    // A re-run changes nothing; August was never asked for.
    await t.mutation(internal.ledgerRollup.backfillMonths, { from: '2026-09' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await monthRows(t)).map((r) => r.month)).toEqual(['2026-09', '2026-10', '2026-11']);
  });

  test.each([
    ['not a month', '2026-9', LEDGER_BACKFILL_MONTH_INVALID],
    ['after this month', '2026-12', LEDGER_BACKFILL_MONTH_AHEAD],
    ['before the ledger', '1999-12', LEDGER_BACKFILL_MONTH_TOO_OLD],
  ])('refused: %s', async (_name, from, sentence) => {
    const t = convexTest(schema, modules);
    await expect(t.mutation(internal.ledgerRollup.backfillMonths, { from })).rejects.toThrow(
      sentence,
    );
  });
});

describe('the reads price from the rollup alone', () => {
  test('the meters write day rows and the rollup month rows; neither stores a dollar', async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.ledgerMeters.recordResendSend, { nowMs: NOW });
    await t.mutation(internal.ledgerMeters.recordResendSend, { nowMs: NOW });
    await t.mutation(internal.ledgerMeters.recordR2Storage, { bytes: 7_000, nowMs: NOW });
    await t.mutation(internal.ledgerRollup.rollupMonths, {});
    const { dayRows, months } = await t.run(async (ctx) => ({
      dayRows: await ctx.db.query('externalApiCalls').take(100),
      months: await ctx.db.query('ledgerMonths').take(100),
    }));
    expect(dayRows.map((r) => [r.provider, r.calls, r.quantity])).toEqual([
      ['resend', 2, undefined],
      ['r2', 1, 7_000],
    ]);
    expect(months.map((r) => [r.meter, r.total]).sort()).toEqual([
      ['r2', 7_000],
      ['resend', 2],
    ]);
    // Dollars are priced at read (D360): no stored field names one.
    const keys = [...dayRows, ...months].flatMap((r) => Object.keys(r));
    expect(keys.filter((k) => /cent|micro|dollar|price|cost|usd/i.test(k))).toEqual([]);
  });

  test('Resend’s own count rides into the month, newest first, and changes the row only when it moves', async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.ledgerMeters.recordResendSend, {
      nowMs: NOW - DAY,
      providerCount: 10,
    });
    await t.mutation(internal.ledgerMeters.recordResendSend, { nowMs: NOW, providerCount: 12 });
    await t.mutation(internal.ledgerRollup.rollupMonths, {});
    const month = () =>
      t.run(async (ctx) =>
        (await ctx.db.query('ledgerMonths').collect()).find((r) => r.meter === 'resend'),
      );
    expect(await month()).toMatchObject({ total: 2, providerCount: 12, providerCountAt: NOW });
    await t.mutation(internal.ledgerMeters.recordResendSend, { nowMs: NOW + 1, providerCount: 13 });
    await t.mutation(internal.ledgerRollup.rollupMonths, {});
    expect(await month()).toMatchObject({ total: 3, providerCount: 13, providerCountAt: NOW + 1 });
  });

  test('a season reads the same after the day rows are gone', async () => {
    const t = convexTest(schema, modules);
    const subject = 'holder';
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
        role: 'admin' as const,
        status: 'active' as const,
        createdAt: NOW,
        canEditLedger: true,
      }),
    );
    const holder = t.withIdentity({ subject });
    await day(t, 'fly', Date.UTC(2026, 10, 3), { quantity: 6_000_000 }); // 100 machine-minutes
    await t.run(async (ctx) => {
      const setBy = (await ctx.db.query('profiles').first())?._id;
      if (setBy === undefined) throw new Error('no profile');
      await ctx.db.insert('ledgerRates', {
        meter: 'fly',
        kind: 'price',
        effectiveDay: Date.UTC(2026, 6, 1),
        priceMicros: 10_000,
        stops: false,
        setBy,
        setAt: NOW,
      });
    });
    await t.mutation(internal.ledgerRollup.rollupMonths, {});
    const before = await holder.query(api.ledger.season, {});
    expect(before.cells).toEqual([
      expect.objectContaining({ month: '2026-11', estimateCents: 100 }),
    ]);
    expect(before.computedAt).toBeGreaterThanOrEqual(NOW);
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('externalApiCalls').take(10)) await ctx.db.delete(r._id);
    });
    expect(await holder.query(api.ledger.season, {})).toEqual(before);
  });
});
