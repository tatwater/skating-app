/**
 * Which of a lake's hazards and permanent features one bay's list has (D760).
 */

import { touchesBay } from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { drawnShapeOf } from './crossingTies';

type Drawn = Pick<
  Doc<'hazards'>,
  'geometryKind' | 'geometry' | 'radiusMeters' | 'bufferMeters' | 'bbox' | 'subAreaId'
> & { clippedFootprint?: Doc<'hazards'>['clippedFootprint'] };

/**
 * Is this in the bay? **Any of it in the bay's water is enough** ({@link touchesBay}): a ridge across the
 * mouth is a danger to somebody in the bay and to somebody out past it. The bay stamped on a row
 * (`subAreaId`) is the one its middle is in, which is the name for where it is and no more than that, so
 * it's asked first here only because it's an answer already had.
 *
 * Reads the bay's row and nothing else. A bay that's gone, or isn't on this lake, narrows nothing: its page
 * is the lake's then, and a list of none would say that none is known (D3).
 */
export async function inBay(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  subAreaId: Id<'waterBodySubAreas'> | undefined,
): Promise<(row: Drawn) => boolean> {
  const bay = subAreaId === undefined ? null : await ctx.db.get(subAreaId);
  if (bay === null || bay.removedAt !== undefined || bay.waterBodyId !== waterBodyId) {
    return () => true;
  }
  const shore = { polygon: bay.polygon as Polygon | MultiPolygon, bbox: bay.bbox };
  return (row) =>
    row.subAreaId === bay._id ||
    touchesBay(
      {
        shape: drawnShapeOf(row),
        bbox: row.bbox,
        ...(row.clippedFootprint !== undefined
          ? { clippedFootprint: row.clippedFootprint as Polygon | MultiPolygon }
          : {}),
      },
      shore,
    );
}
