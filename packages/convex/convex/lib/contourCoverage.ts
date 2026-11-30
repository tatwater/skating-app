import type { CoverageRef } from '@skating/core';
import type { Doc } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

/**
 * **A body's coverage pair** — its own catalog and its id there — or `null` for a body no tile can
 * be stamped for (a person-drawn body, or one without an external id).
 *
 * The one rule every reader of `bathymetryCoverage` uses (D370): the Body console's Bathy switch and
 * the Bodies library (`hasContoursFor`), the ranking's richness term (`richnessFor`) and the merge
 * and prune guards. Exact, never by id alone: the coverage run files each row under the catalog the
 * corpus holds the lake in, so a body's own pair is the whole answer.
 */
export function coverageRefOf(
  body: Pick<Doc<'waterBodies'>, 'source' | 'externalId'>,
): CoverageRef | null {
  if (body.source === 'user' || body.externalId === undefined) return null;
  return { source: body.source, externalId: body.externalId };
}

/** Whether contours were drawn for the body: a `bathymetryCoverage` row under its own pair. */
export async function hasContourCoverage(
  ctx: QueryCtx,
  body: Pick<Doc<'waterBodies'>, 'source' | 'externalId'>,
): Promise<boolean> {
  const ref = coverageRefOf(body);
  if (ref === null) return false;
  const row = await ctx.db
    .query('bathymetryCoverage')
    .withIndex('by_external_id', (q) => q.eq('source', ref.source).eq('externalId', ref.externalId))
    .first();
  return row !== null;
}
