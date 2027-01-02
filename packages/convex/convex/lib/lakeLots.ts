/** The lots that serve a lake, as `accessPoints.ts` answers them and `putInNames.ts` names them. */

import type { LatLng, PostedAccess } from '@skating/core';
import type { Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { MAX_ACCESS_ROWS_PER_BODY } from './accessLimits';

/** A parking area as a client consumes it, with the walk from it already resolved. */
export interface ParkingMarker {
  id: Id<'parkingAreas'>;
  coord: LatLng;
  name?: string;
  source: 'osm' | 'official';
  amenities: readonly string[];
  capacity?: number;
  fee?: boolean;
  /**
   * What the sign on *this lot* says (A06e) — hours posted on the gate, not on the lake.
   *
   * Carried on the marker rather than fetched separately because the lot document is already in hand
   * here: a rule costs zero extra reads on the read path, which is most of why it is a field on three
   * tables rather than a join table.
   */
  postedAccess?: PostedAccess;
  /** `false` where a launch there is hidden, or left off this answer: never offer the shore beside it. */
  shoreOffered?: false;
}

/** Every visible parking area serving a body — the directions target and the drawer's access line. */
export async function loadParkingForBody(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<ParkingMarker[]> {
  // **Asserted associations are selected first, not merely sorted first** (PR #43 review, round 2).
  //
  // This used to take one capped page and then sort operator-set lots to the front — which ranks
  // nothing, because the truncation already happened. On the four bodies that exceed the cap
  // (Champlain 160 lots, Winnipesaukee 97) a moderator's own lot could be cut before the sort saw
  // it, which is the `accessForBody` lesson repeating one table over: a cap is a read bound, so the
  // rows that must survive it have to be *chosen*, never sorted into place afterwards.
  //
  // `inferred: false` is the human's mark — only `setOfficialParking` writes it, and a promotion runs
  // one way — so this is the same "an assertion outranks a guess" rule the join table exists for.
  const asserted = await ctx.db
    .query('parkingAreaBodies')
    .withIndex('by_water_body_inferred', (q) =>
      q.eq('waterBodyId', waterBodyId).eq('inferred', false),
    )
    .take(MAX_ACCESS_ROWS_PER_BODY);
  const guessed = await ctx.db
    .query('parkingAreaBodies')
    .withIndex('by_water_body_inferred', (q) =>
      q.eq('waterBodyId', waterBodyId).eq('inferred', true),
    )
    .take(Math.max(0, MAX_ACCESS_ROWS_PER_BODY - asserted.length));
  const links = [...asserted, ...guessed];
  const lots: ParkingMarker[] = [];
  for (const link of links) {
    const lot = await ctx.db.get(link.parkingAreaId);
    if (lot?.status !== 'visible') continue;
    lots.push({
      id: lot._id,
      coord: lot.coord,
      name: lot.name,
      source: lot.source,
      amenities: lot.amenities,
      capacity: lot.capacity,
      fee: lot.fee,
      postedAccess: lot.postedAccess,
    });
  }
  // Operator-set lots first — the same priority ordering `putIns.listForBody` gives official markers,
  // and for the same reason: a human vouched for this one.
  return lots.sort((a, b) => (a.source === b.source ? 0 : a.source === 'official' ? -1 : 1));
}
