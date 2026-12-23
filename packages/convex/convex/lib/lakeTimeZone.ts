/**
 * **The zone a lake's clocks are on (A10-10, D478)**: what a photo's zone-less capture time is read
 * in to place it along the skater's track.
 *
 * Nothing in the corpus stores a body's zone; the weather archive does. Every `weatherDays` row the
 * ingest has written since the per-date fix carries Open-Meteo's IANA zone for its cell
 * (`schema.ts`, `weatherDays.timeZone`), and the cell is the body's own (`bodyWeatherCell`), so the
 * newest such row says the lake's zone — no timezone database, no boundary lookup. Bounded: at most
 * `LOOK_BACK` rows of the body's browse cell, then as many of its filter cell (the season sweep's
 * coarse tier). Only a region's zone counts (`isRegionTimeZone`): Open-Meteo's `timezone=auto`
 * answers one for any point on land, and a bare `GMT` or `UTC` from it is its lookup missing, never
 * a lake's real zone. `null` when neither cell holds such a row yet (a lake nobody has opened the
 * weather of): the sheet then places nothing by a zone-less time, and places it once the first
 * weather read for the lake writes rows and `waterBodies.timeZone` answers again.
 */

import { GROUP_SHARE_TIME_ZONE, isRegionTimeZone } from '@skating/core';
import type { Doc } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { bodyWeatherCell } from './sampling';

/** Rows read per cell, newest first: an older row may predate the zone field. */
const LOOK_BACK = 7;

export async function lakeTimeZone(
  ctx: Pick<QueryCtx, 'db'>,
  body: Doc<'waterBodies'>,
): Promise<string | null> {
  for (const tier of ['browse', 'filter'] as const) {
    const cellKey = bodyWeatherCell(body, tier).key;
    const rows = await ctx.db
      .query('weatherDays')
      .withIndex('by_cell_day', (q) => q.eq('cellKey', cellKey))
      .order('desc')
      .take(LOOK_BACK);
    const zone = rows.find((r) => typeof r.timeZone === 'string' && isRegionTimeZone(r.timeZone));
    if (zone?.timeZone !== undefined) return zone.timeZone;
  }
  return null;
}

/**
 * The clock to tell a lake's accident by (D503): its own, or the group email's until its zone is known, so
 * a western lake's late evening isn't told as the day after.
 */
export async function lakeClock(
  ctx: Pick<QueryCtx, 'db'>,
  body: Doc<'waterBodies'> | null,
): Promise<string> {
  return (body && (await lakeTimeZone(ctx, body))) ?? GROUP_SHARE_TIME_ZONE;
}
