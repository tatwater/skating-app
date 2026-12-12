/**
 * **Marking a body's geometry facts stale** (B01-3b) — split from `lib/bodyGeo.ts` so the cell index,
 * which every body creation and outline write goes through, can call it without an import cycle.
 *
 * The marks, and where they come from (the phase doc's table has every writer):
 *
 * - `syncWaterBodyCells` — **the choke point for a new body**: every creation re-cells the body, and
 *   one with no facts row yet is marked here (asked only of a body with no cell rows yet, so a rewrite
 *   of a listed body reads no facts row). Nothing else is marked by a re-cell (B01-3c, the
 *   coordinator's ruling): a standing, listing or prominence change moves cells, not geometry, so a
 *   rollover never sends an unchanged body back;
 * - `importCanonical` — an outline whose stamp changed (`outlineStamp`) — the places come from the
 *   outline alone (D266), so the interior point no longer marks anything;
 * - a merge and a deletion (`mergeBodyInto`, the two campaign prunes) — the merged-away or deleted
 *   body, whose facts the store then drops, fanning out to every body holding its outline;
 * - `noteAdminAreasChanged` — the places layer: `adminAreas.importCanonical` when a boundary is new
 *   or changed, and the two boundary deletes;
 * - `bodyGeo.store` — the bodies whose relation to a recomputed body moved, and every body that holds
 *   a copy of an outline whose stamp changed (`bodyGeoLinks`);
 * - the drift repair (`bodyGeo.repairDrift`, `bodyGeoMissing.repairMissing`) — whatever the rest missed;
 * - **by place** (D364, `lib/geoMarks.ts`): a boundary change marks the bodies near it, and a body's
 *   shape change (its listing, box or outline — never its score, standing or zoom, which no neighbor
 *   search reads) the bodies whose search can read it — queued, and walked by `geoWalk.drainMarks`;
 * - `markHolders` — a body renamed or unlisted (`syncWaterBodyShape`), or its outline's stamp moved or
 *   it gone (`bodyGeo.store`): every body holding a copy of it.
 */

import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

/**
 * Mark bodies' geometry facts stale, so the next `bodyGeo` run recomputes them. A body already stale
 * has its mark moved to now: a computation that read its inputs before this mark sees the mark move
 * and leaves the body stale (`bodyGeo.store`), so a relation that moved mid-computation is never lost.
 */
export async function markGeoStale(
  ctx: MutationCtx,
  ids: Iterable<Id<'waterBodies'>>,
  now: number = Date.now(),
): Promise<void> {
  // Every row read together (B01-3p: a seeding page of them one after another ran past a second),
  // then each written as before, in order.
  const unique = [...new Set(ids)];
  const rows = await Promise.all(
    unique.map((waterBodyId) =>
      ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
        .first(),
    ),
  );
  for (const [k, waterBodyId] of unique.entries()) {
    const row = rows[k] ?? null;
    if (row === null) await ctx.db.insert('bodyGeoFacts', { waterBodyId, staleAt: now });
    else if (row.staleAt === undefined || row.staleAt < now) {
      await ctx.db.patch(row._id, { staleAt: now });
    }
  }
}

/**
 * The cell index's mark: a body with no facts row at all — a new body — is owed its first
 * computation. One indexed read; a body that has a row is left alone, whatever its cells did. Answers
 * the row as it was read (`null`: none, now marked).
 */
export async function markGeoStaleOnRecell(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'bodyGeoFacts'> | null> {
  const row = await ctx.db
    .query('bodyGeoFacts')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  if (row === null) await markGeoStale(ctx, [waterBodyId]);
  return row;
}

/**
 * Record that the places layer (`adminAreas`) changed: an insert, never a read, so parallel loads
 * never contend. **Since D364 it marks no listed body**: the bodies near a change are marked by place
 * (`lib/geoMarks.ts`). The mark stays the bar for what no cell index reaches — an unlisted body's row,
 * and a row computed before D364 (`marksV` absent), which the drift repair still holds to it — and
 * the key a run's shared namesake reads are held under (`bodyGeo.NamesakeReads`).
 */
export async function noteAdminAreasChanged(ctx: MutationCtx, now: number = Date.now()) {
  await ctx.db.insert('geoInputMarks', { input: 'adminAreas', at: now });
}

/** Holders {@link markHolders} marks inline; past this many, a chained job marks them all. */
export const FANOUT_INLINE = 25;

/**
 * **Mark every body that holds a copy of this one** (`bodyGeoLinks.by_neighbor`) — called when its
 * outline's stamp changed, it is gone (`bodyGeo.store`), or it was renamed or unlisted
 * (`syncWaterBodyShape`, D364: a holder stores its name, and an unlisted body is no one's candidate).
 * Up to {@link FANOUT_INLINE} inline; past that, a chained job pages them all (`bodyGeo.fanOut`), so a
 * lake held by hundreds of ponds never fans out unbounded in one mutation. Terminates: a holder's
 * recompute fans out only if *its own* stamp changed.
 */
export async function markHolders(
  ctx: MutationCtx,
  neighborId: Id<'waterBodies'>,
  now: number = Date.now(),
): Promise<void> {
  const holders = await ctx.db
    .query('bodyGeoLinks')
    .withIndex('by_neighbor', (q) => q.eq('neighborId', neighborId))
    .take(FANOUT_INLINE + 1);
  if (holders.length > FANOUT_INLINE) {
    await ctx.scheduler.runAfter(0, internal.bodyGeo.fanOut, { neighborId });
    return;
  }
  await markGeoStale(
    ctx,
    holders.map((l) => l.waterBodyId),
    now,
  );
}

/**
 * {@link markHolders}, scheduled: one small index read, and the fan-out job (`bodyGeo.fanOut`) only when
 * the body has a holder — for writers that unlist many bodies a transaction (the prunes), whose reads
 * would otherwise grow with every holder's facts row.
 */
export async function scheduleHolders(
  ctx: MutationCtx,
  neighborId: Id<'waterBodies'>,
): Promise<void> {
  const held = await ctx.db
    .query('bodyGeoLinks')
    .withIndex('by_neighbor', (q) => q.eq('neighborId', neighborId))
    .first();
  if (held !== null) await ctx.scheduler.runAfter(0, internal.bodyGeo.fanOut, { neighborId });
}
