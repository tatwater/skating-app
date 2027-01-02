/**
 * **Where somebody got on, once staff have hidden it.** A hide covers a place, not one launch
 * (`lib/putInSuppression`), so it covers the spot a report's author placed there too, and the launch they picked.
 * To everyone but the author and staff the report is then one with no spot given: no point of its own, no launch,
 * and no line about it. The row keeps them all, and the report is what it was once the hide is taken back.
 *
 * **And its line goes wherever it says it, while any place it names is hidden** ({@link lineHidden}): a report says
 * one line of all it found getting on, so the line is about each of them.
 */

import { type LatLng, snapToEdge } from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { MAX_ALERTS_PER_REPORT, MAX_PUT_IN_ROWS_SCANNED } from './accessLimits';
import { isSuppressed } from './putInSuppression';

/**
 * What's asked of a lake again and again in one query, read or worked out once: a page of reports is mostly of one
 * lake, whose row can be 300 KB and whose shore takes milliseconds to measure from.
 */
interface LakeRead {
  hidden?: Promise<readonly Doc<'putIns'>[]>;
  body?: Promise<Doc<'waterBodies'> | null>;
  /** The place on the shore nearest each spot asked of. */
  onShore: Map<string, LatLng>;
}

const readByQuery = new WeakMap<QueryCtx, Map<Id<'waterBodies'>, LakeRead>>();

function lakeRead(ctx: QueryCtx, waterBodyId: Id<'waterBodies'>): LakeRead {
  const lakes = readByQuery.get(ctx) ?? new Map<Id<'waterBodies'>, LakeRead>();
  readByQuery.set(ctx, lakes);
  const held = lakes.get(waterBodyId) ?? { onShore: new Map() };
  lakes.set(waterBodyId, held);
  return held;
}

function hiddenOnLake(ctx: QueryCtx, waterBodyId: Id<'waterBodies'>) {
  const lake = lakeRead(ctx, waterBodyId);
  lake.hidden ??= ctx.db
    .query('putIns')
    .withIndex('by_water_body_status', (q) =>
      q.eq('waterBodyId', waterBodyId).eq('status', 'hidden'),
    )
    .take(MAX_PUT_IN_ROWS_SCANNED);
  return lake.hidden;
}

/** A report's lake, read once a query however many of its reports are asked of. */
export function lakeOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'waterBodies'> | null> {
  const lake = lakeRead(ctx, waterBodyId);
  lake.body ??= ctx.db.get(waterBodyId);
  return lake.body;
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
  const { onShore } = lakeRead(ctx, report.waterBodyId);
  const spot = `${report.point.lat},${report.point.lng}`;
  let mark = onShore.get(spot);
  if (mark === undefined) {
    const body = loadedBody ?? (await lakeOf(ctx, report.waterBodyId));
    if (body === null) return false;
    mark = snapToEdge(report.point, body.polygon as Polygon | MultiPolygon);
    onShore.set(spot, mark);
  }
  return isSuppressed(mark, hidden);
}

/**
 * **Is what this report says of getting on its author's and staff's alone?** It is while staff have hidden any
 * place it names: its spot, the launch or lot it picked, or one it found something at. The one place that's
 * decided, for every read that sends the line: on the lake's page, the report, its row, or what a search finds.
 * What was found at a place still shown is told without it.
 */
export async function lineHidden(ctx: QueryCtx, report: Doc<'reports'>): Promise<boolean> {
  return (await spotHidden(ctx, report)) || (await namedPlaceHidden(ctx, report));
}

/** The rest of {@link lineHidden}: any place the report names but the spot itself. */
async function namedPlaceHidden(ctx: QueryCtx, report: Doc<'reports'>): Promise<boolean> {
  const found = await ctx.db
    .query('accessAlerts')
    .withIndex('by_report', (q) => q.eq('reportId', report._id).lt('status', 'retracted'))
    .take(MAX_ALERTS_PER_REPORT);
  const lots = new Set([report.parkingAreaId, ...found.map((alert) => alert.parkingAreaId)]);
  for (const id of lots) {
    if (id !== undefined && (await ctx.db.get(id))?.status === 'hidden') return true;
  }
  // The launch it picked is `spotHidden`'s, but for one on a lake merged into another since.
  const launches = new Set([report.putInId, ...found.map((alert) => alert.putInId)]);
  for (const id of launches) {
    const launch = id === undefined ? null : await ctx.db.get(id);
    if (launch === null) continue;
    if (launch.status === 'hidden') return true;
    if (isSuppressed(launch.coord, await hiddenOnLake(ctx, launch.waterBodyId))) return true;
  }
  return false;
}

/** The report as it is to everyone but its author and staff while staff have its spot, or a place it names, hidden. */
export async function lessHiddenSpot(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  loadedBody?: Doc<'waterBodies'> | null,
): Promise<Doc<'reports'>> {
  if (!(await spotHidden(ctx, report, loadedBody))) {
    if (report.gettingOnNote === undefined || !(await namedPlaceHidden(ctx, report))) return report;
    const { gettingOnNote: _said, ...unsaid } = report;
    return unsaid;
  }
  const { putInId: _launch, pointPlaced: _placed, gettingOnNote: _line, ...rest } = report;
  const body = loadedBody ?? (await lakeOf(ctx, report.waterBodyId));
  // Where a report with no spot given stands (`lib/reportWrite`).
  return body === null ? rest : { ...rest, point: body.centroid };
}
