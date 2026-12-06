/**
 * Fold every waiting run report now (D407), for a test that drives a reporter directly and reads its
 * run straight after: the lane's own fold runs a second later on the scheduler, which a test with
 * fake timers would otherwise have to drain. The fold's rules are `cronRunReports.foldReports`; the
 * chain that calls it (the wake, the token, the linger) is tested in `cronRunReports.test.ts`.
 */
import type { TestConvex } from 'convex-test';
import { type FoldResult, foldReports } from '../convex/cronRunReports';
import { FOLD_LANES } from '../convex/lib/foldLanes';
import type schema from '../convex/schema';

export async function foldNow(t: TestConvex<typeof schema>): Promise<FoldResult[]> {
  return await t.run(async (ctx) => {
    const out: FoldResult[] = [];
    for (const lane of FOLD_LANES) {
      const reports = await ctx.db
        .query('cronRunReports')
        .withIndex('by_lane', (q) => q.eq('lane', lane.lane))
        .collect();
      if (reports.length > 0) out.push(await foldReports(ctx, lane, reports, Date.now()));
    }
    return out;
  });
}
