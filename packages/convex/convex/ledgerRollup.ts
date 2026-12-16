/**
 * **The Cost Ledger's month rollup** (B01-8f, the founder's ruling 4, D360): each ledger meter's
 * current and previous UTC month, from its `externalApiCalls` day rows into one `ledgerMonths` row
 * (core's `rollupMeterMonth`), so the ledger's reads never touch the day rows. A job the six-hourly
 * *roll up operator metrics* tick fans out beside its own (`analyticsRollup.ts`' `scheduleRollupJobs`),
 * so it is its own transaction: a rollup that throws never stops the metrics rollup, and no cron is
 * added. A row is patched only when its days changed, so an unchanged month re-runs no read.
 *
 * - **Days**: every day row the meter holds for the month — today's, still counting, included — so a
 *   page is at most one tick (six hours) behind the meters. The month just ended is rolled up by the
 *   first tick after midnight (it is the previous month then).
 * - **Idempotent**: the same day rows give the same month (core's rule), and an unchanged month writes
 *   nothing. A month with no day rows writes no row; a row is never deleted.
 * - **Bounds** (D358): per meter, one `by_provider_day` range over the two months (one row a
 *   provider-day, so ≤ 62; read to {@link LEDGER_ROLLUP_DAY_ROWS}), and one `by_month_meter` range for
 *   the two months' existing rows (≤ 10); ≤ 10 writes a tick, only the months that changed. About
 *   50 KB read a tick.
 */

import {
  addLedgerMonths,
  isLedgerMonth,
  LEDGER_METER_KEYS,
  type LedgerMeterKey,
  type LedgerMeterMonth,
  type LedgerMonth,
  ledgerMonthOf,
  ledgerMonthStartMs,
  rollupMeterMonth,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { LEDGER_EARLIEST_MONTH } from './lib/ledgerWrites';

/** What one rollup tick did. */
export interface LedgerRollupResult {
  /** The months rolled (the previous and the current, oldest first). */
  months: string[];
  /** `ledgerMonths` rows inserted or patched (unchanged ones are left alone). */
  written: number;
}

/**
 * The day rows one meter's range reads at most. A provider-day is one row (the meters upsert), so
 * two months are ≤ 62; the slack is a margin, never expected to bind.
 */
export const LEDGER_ROLLUP_DAY_ROWS = 100;

export const LEDGER_BACKFILL_MONTH_INVALID = 'Name the first month to roll up as YYYY-MM.';
export const LEDGER_BACKFILL_MONTH_AHEAD = 'That month hasn’t started yet.';
export const LEDGER_BACKFILL_MONTH_TOO_OLD = 'That month is too far back for the ledger.';

/** Does the stored row already say what the rollup computed? */
function sameMonth(row: Doc<'ledgerMonths'>, m: LedgerMeterMonth): boolean {
  return (
    row.total === m.total &&
    row.peak === m.peak &&
    (row.peakDay ?? null) === m.peakDay &&
    row.days.length === m.days.length &&
    row.days.every((d, i) => d.day === m.days[i]?.day && d.quantity === m.days[i]?.quantity) &&
    row.providerCount === m.providerCount?.count &&
    row.providerCountAt === m.providerCount?.at
  );
}

/**
 * Roll each meter's `months` (consecutive, oldest first) up from its day rows: one day-row range per
 * meter over all of them, one range for the rows already there. Returns how many rows it wrote.
 */
async function rollUp(
  ctx: MutationCtx,
  months: readonly LedgerMonth[],
  now: number,
): Promise<number> {
  const first = months[0] as LedgerMonth;
  const last = months[months.length - 1] as LedgerMonth;
  const fromMs = ledgerMonthStartMs(first);
  const toMs = ledgerMonthStartMs(addLedgerMonths(last, 1));
  const existing = await ctx.db
    .query('ledgerMonths')
    .withIndex('by_month_meter', (q) => q.gte('month', first).lte('month', last))
    .take(months.length * LEDGER_METER_KEYS.length);
  const stored = new Map(existing.map((r) => [`${r.month}\u0001${r.meter}`, r]));
  const dayRows = await Promise.all(
    LEDGER_METER_KEYS.map((meter: LedgerMeterKey) =>
      ctx.db
        .query('externalApiCalls')
        .withIndex('by_provider_day', (q) =>
          q.eq('provider', meter).gte('dayMs', fromMs).lt('dayMs', toMs),
        )
        .take(LEDGER_ROLLUP_DAY_ROWS),
    ),
  );
  let written = 0;
  for (const [i, meter] of LEDGER_METER_KEYS.entries()) {
    const rows = dayRows[i] ?? [];
    for (const month of months) {
      const m = rollupMeterMonth(meter, month, rows);
      const row = stored.get(`${month}\u0001${meter}`);
      if (row !== undefined) {
        // A month never loses its days (the meters don't prune); an empty answer leaves it alone.
        if (m.days.length === 0 || sameMonth(row, m)) continue;
        await ctx.db.patch(row._id, {
          days: m.days,
          total: m.total,
          peak: m.peak,
          peakDay: m.peakDay ?? undefined,
          providerCount: m.providerCount?.count,
          providerCountAt: m.providerCount?.at,
          computedAt: now,
        });
        written++;
      } else if (m.days.length > 0) {
        await ctx.db.insert('ledgerMonths', {
          month,
          meter,
          days: m.days,
          total: m.total,
          peak: m.peak,
          ...(m.peakDay !== null ? { peakDay: m.peakDay } : {}),
          ...(m.providerCount !== undefined
            ? { providerCount: m.providerCount.count, providerCountAt: m.providerCount.at }
            : {}),
          computedAt: now,
        });
        written++;
      }
    }
  }
  return written;
}

/** The tick's job: the previous and the current UTC month of every meter. */
export const rollupMonths = internalMutation({
  args: {},
  handler: async (ctx): Promise<LedgerRollupResult> => {
    const now = Date.now();
    const current = ledgerMonthOf(now);
    const months = [addLedgerMonths(current, -1), current];
    return { months, written: await rollUp(ctx, months, now) };
  },
});

/**
 * Roll up every month from `from` (`YYYY-MM`) through the current one, one month a transaction,
 * self-chaining — for the first deploy (the meters' history since A06h) and after a backfill. Each
 * execution reads one month (five day-row ranges of ≤ 31 rows, one range of ≤ 5 rows) and paginates
 * nothing; re-running it is harmless (an unchanged month writes nothing).
 *
 * `pnpm --filter @skating/convex exec convex run ledgerRollup:backfillMonths '{"from":"2026-07"}'`
 */
export const backfillMonths = internalMutation({
  args: { from: v.string() },
  handler: async (ctx, { from }): Promise<LedgerRollupResult> => {
    const now = Date.now();
    if (!isLedgerMonth(from)) throw new ConvexError(LEDGER_BACKFILL_MONTH_INVALID);
    if (from < LEDGER_EARLIEST_MONTH) throw new ConvexError(LEDGER_BACKFILL_MONTH_TOO_OLD);
    const current = ledgerMonthOf(now);
    if (from > current) throw new ConvexError(LEDGER_BACKFILL_MONTH_AHEAD);
    const written = await rollUp(ctx, [from], now);
    if (from < current) {
      await ctx.scheduler.runAfter(0, internal.ledgerRollup.backfillMonths, {
        from: addLedgerMonths(from, 1),
      });
    }
    return { months: [from], written };
  },
});
