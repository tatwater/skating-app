/**
 * **The neighbor search's own index: its operations** — the gate that switches the search and the
 * mark walker onto `waterBodyGeoCells` (`lib/geoCells.ts`), and (from the writer's territory) the
 * backfill and the audit that come before it.
 *
 * ## On dev, in order
 *
 * 1. Deploy: the writer is live in the shape writer; nothing reads the rows yet.
 * 2. `geoIndex:backfillGeoCells` dry, then for real, then again (writes nothing).
 * 3. The audit reads zero disagreements; the census measures the capped share.
 * 4. `geoIndex:setGeoIndexReady '{}'` — the search and the walker read the geo index from here on,
 *    and the drift repair treats every facts row computed before as behind.
 * 5. `bodyGeo:seedAll`, then `bodyGeo:computeAll`.
 */

import { v } from 'convex/values';
import { internalMutation } from './_generated/server';

/**
 * **Switch the search onto the geo index** (or back, with `ready: false`). Writes the gate's one row.
 * Run by hand, after the backfill and the audit; idempotent.
 *
 *   pnpm convex run geoIndex:setGeoIndexReady '{}'
 */
export const setGeoIndexReady = internalMutation({
  args: { ready: v.optional(v.boolean()) },
  handler: async (ctx, { ready = true }): Promise<{ readyAt: number | null }> => {
    const rows = await ctx.db.query('bodyGeoIndexState').take(2);
    const [row, extra] = rows;
    if (extra !== undefined) await ctx.db.delete(extra._id);
    const readyAt = ready ? (row?.readyAt ?? Date.now()) : undefined;
    if (row === undefined) await ctx.db.insert('bodyGeoIndexState', { readyAt });
    else if (row.readyAt !== readyAt) await ctx.db.patch(row._id, { readyAt });
    return { readyAt: readyAt ?? null };
  },
});
