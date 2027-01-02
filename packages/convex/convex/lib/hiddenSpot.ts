/**
 * **Where somebody got on, once staff have hidden it.** A hide covers a place, not one launch
 * (`lib/putInSuppression`), so it covers the spot a report's author placed there too, and the launch they picked.
 * To everyone but the author and staff the report is then one with no spot given: no point of its own, no launch,
 * and no line about it. The row keeps them all, and the report is what it was once the hide is taken back.
 */

import { snapToEdge } from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { MAX_PUT_IN_ROWS_SCANNED } from './accessLimits';
import { isSuppressed } from './putInSuppression';

type Hidden = Promise<readonly Doc<'putIns'>[]>;

/** Each lake's hidden places, read once a query: a page of reports is mostly of one lake. */
const readByQuery = new WeakMap<QueryCtx, Map<Id<'waterBodies'>, Hidden>>();

function hiddenOnLake(ctx: QueryCtx, waterBodyId: Id<'waterBodies'>): Hidden {
  const lakes = readByQuery.get(ctx) ?? new Map<Id<'waterBodies'>, Hidden>();
  readByQuery.set(ctx, lakes);
  const held =
    lakes.get(waterBodyId) ??
    ctx.db
      .query('putIns')
      .withIndex('by_water_body_status', (q) =>
        q.eq('waterBodyId', waterBodyId).eq('status', 'hidden'),
      )
      .take(MAX_PUT_IN_ROWS_SCANNED);
  lakes.set(waterBodyId, held);
  return held;
}

/** Have staff hidden where this report's author got on? */
export async function spotHidden(
  ctx: QueryCtx,
  report: Pick<Doc<'reports'>, 'waterBodyId' | 'point' | 'pointPlaced' | 'putInId'>,
  /** The report's body when the caller already holds it. */
  loadedBody?: Doc<'waterBodies'> | null,
): Promise<boolean> {
  const placed = report.pointPlaced === true;
  if (!placed && report.putInId === undefined) return false;
  const hidden = await hiddenOnLake(ctx, report.waterBodyId);
  if (hidden.length === 0) return false;
  if (placed && isSuppressed(report.point, hidden)) return true;
  const launch = report.putInId === undefined ? null : await ctx.db.get(report.putInId);
  if (launch !== null && isSuppressed(launch.coord, hidden)) return true;
  if (!placed) return false;
  // The map's mark for it is on the shore nearest it, and that's what was hidden.
  const body = loadedBody ?? (await ctx.db.get(report.waterBodyId));
  return (
    body !== null &&
    isSuppressed(snapToEdge(report.point, body.polygon as Polygon | MultiPolygon), hidden)
  );
}

/** The report as it is to everyone but its author and staff while staff have its spot hidden. */
export async function lessHiddenSpot(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  loadedBody?: Doc<'waterBodies'> | null,
): Promise<Doc<'reports'>> {
  if (!(await spotHidden(ctx, report, loadedBody))) return report;
  const { putInId: _launch, pointPlaced: _placed, gettingOnNote: _line, ...rest } = report;
  const body = loadedBody ?? (await ctx.db.get(report.waterBodyId));
  // Where a report with no spot given stands (`lib/reportWrite`).
  return body === null ? rest : { ...rest, point: body.centroid };
}
