import { polygonIoU } from '@skating/core';
import type { convexTest } from 'convex-test';
import type { Doc, Id } from './_generated/dataModel';
import { drawnFootprintOf, mergeHazards } from './lib/hazardMerge';

/**
 * Two pins folded into one, as the app once did by itself when two overlapped by half: the earlier
 * sighting took in the later, with the overlap and the pin that set it off on its audit row. Nothing
 * folds that way any more, and the rows that were are still on the map, so what reads them is tested on
 * one of these. Answers the pin that stayed.
 */
export async function foldTogether(
  t: ReturnType<typeof convexTest>,
  first: Id<'hazards'>,
  second: Id<'hazards'>,
): Promise<Id<'hazards'>> {
  return t.run(async (ctx) => {
    const a = (await ctx.db.get(first)) as Doc<'hazards'>;
    const b = (await ctx.db.get(second)) as Doc<'hazards'>;
    const [survivor, loser] = b.firstReportedAt < a.firstReportedAt ? [b, a] : [a, b];
    const [footA, footB] = [drawnFootprintOf(a), drawnFootprintOf(b)];
    await mergeHazards(ctx, survivor, loser, {
      reason: 'Footprints overlap above the automatic-merge bar (D80).',
      overlap: footA && footB ? polygonIoU(footA, footB) : null,
      triggerId: second,
    });
    return survivor._id;
  });
}
