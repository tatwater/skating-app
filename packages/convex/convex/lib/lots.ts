import type { Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

/** Whether a parking lot is linked to a lake: one lot can serve several. */
export async function lotServesBody(
  ctx: QueryCtx,
  parkingAreaId: Id<'parkingAreas'>,
  waterBodyId: Id<'waterBodies'>,
): Promise<boolean> {
  const link = await ctx.db
    .query('parkingAreaBodies')
    .withIndex('by_parking_area_water_body', (q) =>
      q.eq('parkingAreaId', parkingAreaId).eq('waterBodyId', waterBodyId),
    )
    .unique();
  return link !== null;
}

/**
 * The lot a Report says its author parked at, when it's one its lake still lists. Any other is left
 * off rather than refused: an import takes lots away while a Report waits to be sent, the sheet has no
 * chip left to change, and what it says of the ice is worth more than where the car was.
 */
export async function lotOfBody(
  ctx: QueryCtx,
  parkingAreaId: string,
  waterBodyId: Id<'waterBodies'>,
): Promise<Id<'parkingAreas'> | undefined> {
  const id = ctx.db.normalizeId('parkingAreas', parkingAreaId);
  if (id === null || (await ctx.db.get(id))?.status !== 'visible') return undefined;
  return (await lotServesBody(ctx, id, waterBodyId)) ? id : undefined;
}
