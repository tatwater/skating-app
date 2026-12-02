/**
 * **A listed body's shape row** (D359) — what the geometry facts' neighbor search needs of a body,
 * without its outline: name, prominence, box, outline stamp, vertex count and kept ring.
 *
 * ## Why a table of its own
 *
 * Convex reads a document whole. `bodyGeo.candidates` ranks a tile's bodies from the cell rows and then
 * had to read each one — outline included — to learn its box and summarize it, keeping the first
 * thirteen whose boxes meet the tile. The largest lakes rank first and weigh 60–290 KB, and every
 * pond's recompute near them read them again: 123.66 GB on dev in November, 74% of every byte read.
 * These rows are the same answer at about a kilobyte each.
 *
 * ## One writer
 *
 * {@link syncWaterBodyShape} is the only code that writes the table. It runs where the cell rows are
 * synced (`syncWaterBodyCells`, which every write of a body's box, prominence, listing or outline
 * already calls, and the two deletes call with `listed: false` first) and after a rename, the one write
 * of a field here that moves no cell. A row exists exactly while its body is listed, as the cell rows
 * do. A listed body with no row (before `bodyGeo:backfillShapes` reaches it) is read whole by the
 * search instead, so the answer never depends on the backfill; the drift repair (`bodyGeo.repairDrift`)
 * mends a row that disagrees with its body, and `auditShapes` (the convex suite's `afterEach`) fails any
 * test that leaves one disagreeing.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { syncGeoCells } from './geoCells';
import { emptyMarks, enqueueGeoMarks, shapeMarks } from './geoMarks';
import { markGeoStale, markHolders, scheduleHolders } from './geoStale';
import { type MapRowSync, type MapSource, syncWaterBodyMapRow } from './mapRows';
import { outlineStamp, simplifiedRing, vertexCount } from './outline';

type Geom = Polygon | MultiPolygon;
type Box = { minLat: number; minLng: number; maxLat: number; maxLng: number };

/**
 * The fields of a body its shape row is cut from — and its map row (B01-3x, `lib/mapRows.ts`), which
 * this writer writes too, so every caller hands the body's map fields as well.
 */
export type ShapeSource = ShapeFields & MapSource;

/** The fields a shape row itself is cut from. */
export type ShapeFields = Pick<Doc<'waterBodies'>, 'name' | 'displayScore' | 'polygon' | 'bbox'>;

/** A shape row's content, less its ids. */
export interface BodyShape {
  name: string;
  prominence: number;
  bbox: Box;
  stamp: string;
  vertexCount: number;
  ring: number[][];
}

/** A body's shape, cut from the body. */
export function shapeOf(body: ShapeFields): BodyShape {
  const geom = body.polygon as unknown as Geom;
  return {
    name: body.name,
    prominence: body.displayScore ?? 0,
    bbox: {
      minLat: body.bbox.minLat,
      minLng: body.bbox.minLng,
      maxLat: body.bbox.maxLat,
      maxLng: body.bbox.maxLng,
    },
    stamp: outlineStamp(body),
    vertexCount: vertexCount(geom),
    ring: simplifiedRing(geom),
  };
}

/** A shape row's content as stored. */
export function shapeOfRow(row: Doc<'waterBodyShapes'>): BodyShape {
  return {
    name: row.name,
    prominence: row.prominence,
    bbox: row.bbox,
    stamp: row.stamp,
    vertexCount: row.vertexCount,
    ring: row.ring,
  };
}

/** Whether two shapes say the same thing, field by field (a stored object's keys come back reordered). */
export function sameShape(a: BodyShape, b: BodyShape): boolean {
  return (
    a.name === b.name &&
    a.prominence === b.prominence &&
    a.bbox.minLat === b.bbox.minLat &&
    a.bbox.minLng === b.bbox.minLng &&
    a.bbox.maxLat === b.bbox.maxLat &&
    a.bbox.maxLng === b.bbox.maxLng &&
    a.stamp === b.stamp &&
    a.vertexCount === b.vertexCount &&
    a.ring.length === b.ring.length &&
    a.ring.every((p, i) => {
      const q = b.ring[i] as number[];
      return p.length === q.length && p.every((x, k) => x === q[k]);
    })
  );
}

/** A body's shape row, or `null` with none. */
export async function shapeRowOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<Doc<'waterBodyShapes'> | null> {
  return ctx.db
    .query('waterBodyShapes')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
}

/** What {@link syncWaterBodyShape} did. */
export type ShapeSync = 'inserted' | 'patched' | 'deleted' | 'same';

/**
 * **The one writer** of `waterBodyShapes`: make a body's row say `body` — inserted, patched or left as
 * it is — or, for `null` (the body unlisted or about to be deleted), remove it. Writes nothing when the
 * row already agrees. `body` is the body as this transaction leaves it: callers hand what they just
 * wrote rather than read the outline back. Two rows for one body (never written so) are folded to one.
 */
export async function syncWaterBodyShape(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  body: ShapeSource | null,
): Promise<ShapeSync> {
  return (await syncWaterBodyShapeDiff(ctx, waterBodyId, body)).did;
}

/**
 * {@link syncWaterBodyShape}, answering also what the row said before (`null` with none) — what the cell
 * index needs to tell which bodies a change can reach (`lib/geoMarks.ts` `candidateMarks`).
 *
 * **A rename or an unlisting marks the body's holders** (D364): a body holding it as a neighbor stores
 * its name, and an unlisted body is no search's candidate, so each holder's answer is behind
 * (`markHolders`, `bodyGeoLinks`). Judged against the row as it stood: a body with no row yet (before
 * the backfill) is renamed through `waterBodies.renameShape`, which marks them itself.
 *
 * **The neighbor search's own index moves here too** (`lib/geoCells.ts` `syncGeoCells`: the body's geo
 * rows made to say its box, or removed), and what changed of the shape row is queued for the mark
 * walker (`lib/geoMarks.ts` `shapeMarks`) — this is the one place every change of a body's box, outline,
 * listing or name passes, so the index and the marks can't miss one.
 */
export async function syncWaterBodyShapeDiff(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  body: ShapeSource | null,
): Promise<{ did: ShapeSync; before: BodyShape | null; map: MapRowSync }> {
  // The map row and outlines move with the shape row (B01-3x): the same listing, from the same body.
  const map = await syncWaterBodyMapRow(ctx, waterBodyId, body);
  // And the neighbor search's own index (`lib/geoCells.ts`): the same listing, the same box.
  await syncGeoCells(ctx, waterBodyId, body === null ? null : body.bbox);
  const rows = await ctx.db
    .query('waterBodyShapes')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(2);
  const [row, extra] = rows;
  const before = row === undefined ? null : shapeOfRow(row);
  const want = body === null ? null : shapeOf(body);
  const did = await writeShape(ctx, waterBodyId, row, extra, want);
  // **The bodies whose neighbor search can read this one** (`lib/geoMarks.ts` `shapeMarks`): what
  // changed of its shape row, queued for the walker. Nothing changed, nothing queued.
  const marks = shapeMarks(waterBodyId, before, want);
  if (marks.self) await markGeoStale(ctx, [waterBodyId]);
  await enqueueGeoMarks(ctx, { ...emptyMarks(), all: marks.all });
  return { did, before, map };
}

/** The shape row made to say `want` (`null`: removed), and what that took. */
async function writeShape(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  row: Doc<'waterBodyShapes'> | undefined,
  extra: Doc<'waterBodyShapes'> | undefined,
  want: BodyShape | null,
): Promise<ShapeSync> {
  if (extra !== undefined) await ctx.db.delete(extra._id);
  if (want === null) {
    if (row === undefined) return 'same';
    await ctx.db.delete(row._id);
    // Scheduled, not inline: a prune unlists hundreds of bodies a page (one small read each here).
    await scheduleHolders(ctx, waterBodyId);
    return 'deleted';
  }
  if (row === undefined) {
    await ctx.db.insert('waterBodyShapes', { waterBodyId, ...want });
    return 'inserted';
  }
  if (sameShape(shapeOfRow(row), want)) return extra === undefined ? 'same' : 'patched';
  await ctx.db.patch(row._id, want);
  if (row.name !== want.name) await markHolders(ctx, waterBodyId);
  return 'patched';
}

/**
 * What {@link syncWaterBodyShape} would do, writing nothing — the backfill's dry run. The same two rows
 * read and the same answers, a second row folded away included.
 */
export async function wouldSyncWaterBodyShape(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  body: ShapeSource | null,
): Promise<ShapeSync> {
  const [row, extra] = await ctx.db
    .query('waterBodyShapes')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(2);
  if (body === null) return row === undefined ? 'same' : 'deleted';
  if (row === undefined) return 'inserted';
  return extra === undefined && sameShape(shapeOfRow(row), shapeOf(body)) ? 'same' : 'patched';
}
