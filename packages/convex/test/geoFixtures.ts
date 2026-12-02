/**
 * **A body's geo index rows, for a test, before the writer is filled** (the neighbor index's seams).
 * The search and the walker are built beside the writer (`lib/geoCells.ts` `syncGeoCells`), whose seam
 * writes nothing; their tests need the rows the writer will write. This writes exactly those — a
 * listed body's cells at its size rung (core's `geoCellsFor`), each carrying its box; none for an
 * unlisted or gone body — and nothing when they are already there, so it is a no-op once the writer is
 * live. Goes when the territories are integrated.
 */

import { geoCellsFor } from '@skating/core';
import type { Id } from '../convex/_generated/dataModel';
import type { MutationCtx } from '../convex/_generated/server';
import { isListed } from '../convex/lib/listing';

const key = (c: { z: number; x: number; y: number }) => `${c.z}/${c.x}/${c.y}`;

/** Make one body's geo rows what the writer would make them. */
export async function fillGeoCells(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<void> {
  const body = await ctx.db.get(waterBodyId);
  const want = body !== null && isListed(body) ? geoCellsFor(body.bbox) : [];
  const have = await ctx.db
    .query('waterBodyGeoCells')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .collect();
  const same =
    have.length === want.length &&
    body !== null &&
    have.every(
      (r) =>
        want.some((c) => key(c) === key(r)) &&
        r.bbox.minLat === body.bbox.minLat &&
        r.bbox.minLng === body.bbox.minLng &&
        r.bbox.maxLat === body.bbox.maxLat &&
        r.bbox.maxLng === body.bbox.maxLng,
    );
  if (same || (body === null && have.length === 0)) return;
  for (const r of have) await ctx.db.delete(r._id);
  if (body === null) return;
  const bbox = {
    minLat: body.bbox.minLat,
    minLng: body.bbox.minLng,
    maxLat: body.bbox.maxLat,
    maxLng: body.bbox.maxLng,
  };
  for (const c of want) await ctx.db.insert('waterBodyGeoCells', { waterBodyId, ...c, bbox });
}

/** Every body's geo rows, as {@link fillGeoCells} makes one's. */
export async function fillAllGeoCells(ctx: MutationCtx): Promise<void> {
  for (const body of await ctx.db.query('waterBodies').collect()) await fillGeoCells(ctx, body._id);
}
