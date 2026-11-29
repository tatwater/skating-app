/**
 * **The Cost Ledger's month rollup** (B01-8f, the founder's ruling 4, D360): each ledger meter's
 * current and previous UTC month, from its `externalApiCalls` day rows into one `ledgerMonths` row
 * (core's `rollupMeterMonth`), so the ledger's reads never touch the day rows. A job the six-hourly
 * *roll up operator metrics* tick fans out beside its own (`analyticsRollup.ts`' `scheduleRollupJobs`),
 * so it is its own transaction: a rollup that throws never stops the metrics rollup, and no cron is
 * added. A row is patched only when its days changed, so an unchanged month re-runs no read.
 *
 * **Bounds** (D358): per meter, one `by_provider_day` range over two months (≤ 62 rows, ~0.15 KB
 * each), one `by_month_meter` point read per month; ≤ 10 writes a tick. About 50 KB read a tick.
 *
 * **Seams (B01-8f-1, X9).** Signatures final; bodies PLACEHOLDER (write nothing) until the server
 * builder lands them.
 */

import { v } from 'convex/values';
import { internalMutation } from './_generated/server';

/** What one rollup tick did. */
export interface LedgerRollupResult {
  /** The months rolled (the previous and the current, oldest first). */
  months: string[];
  /** `ledgerMonths` rows inserted or patched (unchanged ones are left alone). */
  written: number;
}

/** The tick's job. PLACEHOLDER: writes nothing yet. */
export const rollupMonths = internalMutation({
  args: {},
  handler: async (): Promise<LedgerRollupResult> => ({ months: [], written: 0 }),
});

/**
 * Roll up every month from `from` (`YYYY-MM`) through the current one, one month a transaction,
 * self-chaining — for the first deploy (the meters' history since A06h) and after a backfill.
 * PLACEHOLDER: writes nothing yet.
 *
 * `pnpm --filter @skating/convex exec convex run ledgerRollup:backfillMonths '{"from":"2026-07"}'`
 */
export const backfillMonths = internalMutation({
  args: { from: v.string() },
  handler: async (): Promise<LedgerRollupResult> => ({ months: [], written: 0 }),
});
