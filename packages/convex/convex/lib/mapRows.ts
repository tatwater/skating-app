/**
 * **A listed body's map row and outlines** (B01-3x, D390, D391) — what the skater map reads of a body,
 * apart from the body.
 *
 * ## Why tables of their own
 *
 * Convex reads a document whole, and a body is mostly enrichment the map never draws (summary, wind
 * rose, fetch profile, claims). The retired viewport read (`listInViewport`) read up to a thousand of them a pan, and
 * re-ran for every open map whenever one was patched — and `lib/bodySummary.ts` patches a body on
 * every report, hazard, confirmation and withdrawal. A map row is the half kilobyte the map draws; an
 * outline row is the outline, at two levels of detail. Neither is touched by a summary.
 *
 * ## One writer
 *
 * {@link syncWaterBodyMapRow} is the only code that writes either table. It runs from the shape writer
 * (`lib/bodyShapes.ts`'s `syncWaterBodyShapeDiff`), which every write of a body's cells, listing,
 * prominence, outline, box or name already reaches, and directly from each write of a field only the
 * map reads (`type`, `states`, `maxDepthM`, `representativePoint`, `publicAccess` through
 * `transitionStanding`'s cell sync). A row exists exactly while its body is listed. Every write of a
 * body is inventoried by the type checker (`packages/guards` `mapRowWriters.test.ts`), `auditMapRows`
 * (the convex suite's `afterEach`) fails any test that leaves a row disagreeing with its body, and the
 * drift repair mends one that does (it already reads the body to mend its shape row).
 *
 * ## What it costs a write
 *
 * One small index read (the row) when nothing the map draws changed, and no write. A changed field:
 * the row patched. A moved outline (a new stamp): the coarse outline computed (core's `coarseOutline`,
 * ≤ 25 ms for the real corpus's largest) and both outline rows replaced — which reads the old ones, up
 * to the old outline's size: an outline moves rarely (an import's redraw, a moderator's edit).
 */

import {
  COARSE_OUTLINE_TOLERANCE_M,
  coarseOutline,
  type MapRowFields,
  mapRowFieldsOf,
  type OutlineLod,
  outlinePositions,
  sameMapRow,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { isListed } from './listing';
import { outlineStamp } from './outline';

type Geom = Polygon | MultiPolygon;

/** The fields of a body its map row and outlines are cut from. */
export type MapSource = Pick<
  Doc<'waterBodies'>,
  | 'name'
  | 'type'
  | 'polygon'
  | 'bbox'
  | 'centroid'
  | 'interiorPoint'
  | 'representativePoint'
  | 'surfaceAreaSqM'
  | 'maxDepthM'
  | 'states'
  | 'reviewStatus'
  | 'dedupStatus'
  | 'removedAt'
  | 'removalReason'
  | 'publicAccess'
  | 'dormant'
>;

/**
 * A body's outline as the map stores it: its polygon or multipolygon, or — for a body whose stored
 * geometry is not areal (a point or line the schema allows) — an empty multipolygon, so the map row
 * still stands and nothing is drawn.
 */
export function outlineGeomOf(body: Pick<MapSource, 'polygon'>): Geom {
  const geom = body.polygon as unknown as Geom;
  return geom.type === 'Polygon' || geom.type === 'MultiPolygon'
    ? geom
    : { type: 'MultiPolygon', coordinates: [] };
}

/** A body's map row content, cut from the body: the outline's stamp and counts computed here. */
export function mapRowOf(body: MapSource): MapRowFields {
  const geom = outlineGeomOf(body);
  return mapRowFieldsOf(body, {
    stamp: outlineStamp(body),
    coarseVertices: outlinePositions(coarseOf(geom)),
    fullVertices: outlinePositions(geom),
  });
}

/** The coarse outline of a body's outline. */
export function coarseOf(geom: Geom): Geom {
  return coarseOutline(geom, COARSE_OUTLINE_TOLERANCE_M);
}

/** A stored map row's content, less its ids. */
export function mapRowOfRow(row: Doc<'waterBodyMapRows'>): MapRowFields {
  const { _id, _creationTime, waterBodyId, ...fields } = row;
  return fields;
}

/** A body's map row, or `null` with none. */
export async function mapRowFor(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'waterBodyMapRows'> | null> {
  return ctx.db
    .query('waterBodyMapRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
}

/** A body's outline row at one level of detail, or `null` with none. */
export async function outlineRowFor(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  lod: OutlineLod,
): Promise<Doc<'waterBodyOutlines'> | null> {
  return ctx.db
    .query('waterBodyOutlines')
    .withIndex('by_body_lod', (q) => q.eq('waterBodyId', waterBodyId).eq('lod', lod))
    .first();
}

/** What {@link syncWaterBodyMapRow} did to the row; `outlines` when it rewrote the outline rows. */
export type MapRowSync = { did: 'inserted' | 'patched' | 'deleted' | 'same'; outlines: boolean };

/**
 * The content `body` would give a row, reusing the stored row's outline counts when the stamp hasn't
 * moved — so an unchanged outline is never simplified again.
 */
function wantFor(body: MapSource, row: Doc<'waterBodyMapRows'> | undefined): MapRowFields {
  const stamp = outlineStamp(body);
  if (row !== undefined && row.stamp === stamp) {
    return mapRowFieldsOf(body, {
      stamp,
      coarseVertices: row.coarseVertices,
      fullVertices: row.fullVertices,
    });
  }
  return mapRowOf(body);
}

/**
 * **The one writer** of `waterBodyMapRows` and `waterBodyOutlines`: make a body's map row say `body` —
 * inserted, patched or left as it is — and its two outline rows hold its outline whenever the row is
 * new or its stamp moved; or, for `null` (the body unlisted or about to be deleted), remove all three.
 * Writes nothing when everything already agrees. An unchanged stamp reads no outline row, on purpose:
 * every body write passes here, and two more index reads each would be paid by every import page. An
 * outline row lost under a current stamp is the suite audit's to catch (`auditShapes`), and costs a
 * read until then, never a wrong drawing: the reads cut a missing outline from the body. `body` is the body as this transaction leaves
 * it: callers hand what they just wrote rather than read the outline back. Two rows for one body
 * (never written so) are folded to one.
 */
export async function syncWaterBodyMapRow(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  body: MapSource | null,
): Promise<MapRowSync> {
  const [row, extra] = await ctx.db
    .query('waterBodyMapRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(2);
  if (extra !== undefined) await ctx.db.delete(extra._id);
  if (body === null) {
    const outlines = await dropOutlines(ctx, waterBodyId);
    if (row === undefined) return { did: extra === undefined ? 'same' : 'deleted', outlines };
    await ctx.db.delete(row._id);
    return { did: 'deleted', outlines };
  }
  const want = wantFor(body, row);
  const outlines =
    row === undefined || row.stamp !== want.stamp
      ? await writeOutlines(ctx, waterBodyId, body, want.stamp)
      : false;
  if (row === undefined) {
    await ctx.db.insert('waterBodyMapRows', { waterBodyId, ...want });
    return { did: 'inserted', outlines };
  }
  if (sameMapRow(mapRowOfRow(row), want)) {
    return { did: extra === undefined ? 'same' : 'patched', outlines };
  }
  await ctx.db.replace(row._id, { waterBodyId, ...want });
  return { did: 'patched', outlines };
}

/**
 * {@link syncWaterBodyMapRow} for a write of a field only the map reads (a class, a pinned town's
 * states, a depth, a representative point): `body` as this transaction leaves it, kept while listed.
 */
export function syncMapRowOfBody(
  ctx: MutationCtx,
  body: MapSource & { _id: Id<'waterBodies'> },
): Promise<MapRowSync> {
  return syncWaterBodyMapRow(ctx, body._id, isListed(body) ? body : null);
}

/** Both outline rows made to hold `body`'s outline under `stamp`; `true` when anything was written. */
async function writeOutlines(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  body: MapSource,
  stamp: string,
): Promise<boolean> {
  const geom = outlineGeomOf(body);
  const want: Record<OutlineLod, Geom | null> = { coarse: null, full: geom };
  let wrote = false;
  for (const lod of ['coarse', 'full'] as const) {
    const rows = await ctx.db
      .query('waterBodyOutlines')
      .withIndex('by_body_lod', (q) => q.eq('waterBodyId', waterBodyId).eq('lod', lod))
      .take(2);
    const [row, extra] = rows;
    if (extra !== undefined) {
      await ctx.db.delete(extra._id);
      wrote = true;
    }
    if (row !== undefined && row.stamp === stamp) continue;
    want[lod] ??= coarseOf(geom);
    const doc = { waterBodyId, lod, stamp, polygon: want[lod] as Geom };
    if (row === undefined) await ctx.db.insert('waterBodyOutlines', doc);
    else await ctx.db.replace(row._id, doc);
    wrote = true;
  }
  return wrote;
}

/** Both outline rows removed; `true` when there were any. */
async function dropOutlines(ctx: MutationCtx, waterBodyId: Id<'waterBodies'>): Promise<boolean> {
  let dropped = false;
  for (const lod of ['coarse', 'full'] as const) {
    for (const row of await ctx.db
      .query('waterBodyOutlines')
      .withIndex('by_body_lod', (q) => q.eq('waterBodyId', waterBodyId).eq('lod', lod))
      .take(2)) {
      await ctx.db.delete(row._id);
      dropped = true;
    }
  }
  return dropped;
}

/**
 * What {@link syncWaterBodyMapRow} would do, writing nothing — the backfill's dry run. Reads the map row
 * and, when the stamp moved or no row exists, nothing more (it would write both outlines then).
 */
export async function wouldSyncWaterBodyMapRow(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  body: MapSource | null,
): Promise<MapRowSync> {
  const [row, extra] = await ctx.db
    .query('waterBodyMapRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(2);
  if (body === null) {
    const outline = await ctx.db
      .query('waterBodyOutlines')
      .withIndex('by_body_lod', (q) => q.eq('waterBodyId', waterBodyId))
      .first();
    return {
      did: row === undefined && extra === undefined ? 'same' : 'deleted',
      outlines: outline !== null,
    };
  }
  if (row === undefined) return { did: 'inserted', outlines: true };
  const stamp = outlineStamp(body);
  const outlines = row.stamp !== stamp;
  const want = wantFor(body, row);
  return {
    did: extra === undefined && sameMapRow(mapRowOfRow(row), want) ? 'same' : 'patched',
    outlines,
  };
}
