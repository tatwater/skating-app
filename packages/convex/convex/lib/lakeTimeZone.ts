/**
 * **The zone a lake's clocks are on (A10-10, D478)**: what a photo's zone-less capture time is read
 * in to place it along the skater's track.
 *
 * Nothing in the corpus stores a body's zone; the weather archive does. Every `weatherDays` row the
 * ingest has written since the per-date fix carries Open-Meteo's IANA zone for its cell
 * (`schema.ts`, `weatherDays.timeZone`), and the cell is the body's own (`bodyWeatherCell`), so the
 * newest such row says the lake's zone — no timezone database, no boundary lookup. Bounded: at most
 * `LOOK_BACK` rows of the body's browse cell, then as many of its filter cell (the season sweep's
 * coarse tier). `null` when neither holds a row with a zone yet (a lake nobody has opened the
 * weather of): the sheet then places nothing by a zone-less time, and places it once the first
 * weather read for the lake writes rows and this query answers again.
 */

import { isIanaTimeZone } from '@skating/core';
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
    const zone = rows.find((r) => typeof r.timeZone === 'string' && isIanaTimeZone(r.timeZone));
    if (zone?.timeZone !== undefined) return zone.timeZone;
  }
  return null;
}
