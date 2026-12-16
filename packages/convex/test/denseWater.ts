/**
 * **Dense water, for the lookups that must never throw** (Ma214, the review's finding): what
 * `geoNearDenseBox.test.ts` and `geoNearDenseTrack.test.ts` share — the clock, Convex's limits as the
 * harness enforces them, what a transaction has spent, and a big world written by the writers alone.
 * The two were one file; they are two so CI's shards can run them side by side (each takes minutes
 * on the runner).
 */

import type { TestConvex } from 'convex-test';
import { afterEach, beforeEach, vi } from 'vitest';
import type { Id } from '../convex/_generated/dataModel';
import type { QueryCtx } from '../convex/_generated/server';
import type schema from '../convex/schema';
import { type WorldBody, writeWorld } from './geoWorld';

export const NOW = Date.UTC(2027, 0, 15, 12);
export const ORIGIN = { lat: 44.5, lng: -73.2 };
/** Ranges the harness charges a function before its handler runs (`vitest.config.ts`). */
export const START_RANGES = 96;
/** Convex's per-transaction limits, which the harness enforces. */
export const MAX_RANGES = 4_096;
export const MAX_DOCUMENTS = 32_000;

/** The clock pinned at {@link NOW}, and the suite's after-test shape audit off, for every test. */
export function pinDenseWaterClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    // The worlds are written by the writers alone; the suite's after-test shape audit reads every
    // body in one transaction, which thousands of bodies pass the limit of.
    (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true;
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

/** What a transaction has spent of Convex's limits so far: ranges and documents. */
export async function spent(ctx: QueryCtx) {
  const m = await ctx.meta.getTransactionMetrics();
  return { ranges: m.databaseQueries.used, documents: m.documentsRead.used };
}

/**
 * Write a big world, then cancel the geo walks its listings scheduled: the lookups read the index
 * the writers wrote, and the walks would mark thousands of bodies for minutes with nothing to prove.
 */
export async function writeBigWorld(
  t: TestConvex<typeof schema>,
  bodies: readonly WorldBody[],
): Promise<Id<'waterBodies'>[]> {
  const ids = await writeWorld((fn) => t.run(fn), bodies, NOW, 100);
  await t.run(async (ctx) => {
    for (const job of await ctx.db.system.query('_scheduled_functions').collect()) {
      if (job.state.kind === 'pending') await ctx.scheduler.cancel(job._id);
    }
  });
  return ids;
}
