/**
 * **The neighbor search's own index: its operations** — the gate that switches the search and the
 * mark walker onto `waterBodyGeoCells` (`lib/geoCells.ts`), and the backfill and the audit that come
 * before it.
 *
 * ## On dev, in order
 *
 * 1. Deploy: the writer is live in the shape writer; nothing reads the rows yet.
 * 2. `geoIndex:backfillGeoCells` dry with `checkBoxes`, then for real, then again (writes nothing).
 * 3. The audit's three passes (`bodies`, `geo`, `shapes`) read zero disagreements, and `checkBoxes`
 *    read `boxShort` and `outlineBehind` 0; then the census measures the capped share.
 * 4. `geoIndex:setGeoIndexReady '{}'` — the search and the walker read the geo index from here on,
 *    and the drift repair treats every facts row computed before as behind.
 * 5. `bodyGeo:seedAll '{"over": "shapes"}'` (every listed body, a library row or not), then
 *    `bodyGeo:computeAll`.
 */

import { type BBox, geoCellsFor, polygonBBox } from '@skating/core';
import { type ObjectType, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import { GEO_ROWS_TAKE, sameBox, syncGeoCells, wouldSyncGeoCells } from './lib/geoCells';
import { isListed } from './lib/listing';
import { outlineRowFor } from './lib/mapRows';

/**
 * **Switch the search onto the geo index** (or back, with `ready: false`). Writes the gate's one row.
 * Run by hand, after the backfill and the audit; idempotent.
 *
 * **Its precondition, which it does not check** (a full read of the index is no mutation's): the
 * audit's three passes read 0 disagreements ({@link auditGeoCells} — a listed body missing from the
 * index would be a neighbor no search finds), and the backfill's `checkBoxes` pass read `boxShort` and `outlineBehind` 0
 * (the prune is sound only for an outline inside its stored box). Opened on an index that fails
 * either, the search stores answers that look complete and aren't.
 *
 *   pnpm convex run geoIndex:setGeoIndexReady '{}'
 */
export const setGeoIndexReady = internalMutation({
  args: { ready: v.optional(v.boolean()) },
  handler: async (ctx, { ready = true }): Promise<{ readyAt: number | null }> => {
    const rows = await ctx.db.query('bodyGeoIndexState').take(2);
    const [row, extra] = rows;
    if (extra !== undefined) await ctx.db.delete(extra._id);
    const readyAt = ready ? (row?.readyAt ?? Date.now()) : undefined;
    if (row === undefined) await ctx.db.insert('bodyGeoIndexState', { readyAt });
    else if (row.readyAt !== readyAt) await ctx.db.patch(row._id, { readyAt });
    return { readyAt: readyAt ?? null };
  },
});

// ── The backfill ────────────────────────────────────────────────────────────────────────────

/**
 * Shape rows one backfill page takes at most. A shape row is about 1.1 KB and each body writes at most
 * four small geo rows, so a page is a few hundred KB each way — the 1 s limit, not the bytes, is what
 * a bigger page would meet.
 */
export const GEO_CELLS_PAGE = 200;
/** Bytes one page's shape rows read at most (the page stops at the row that crosses it). */
export const GEO_CELLS_PAGE_BYTES = 4 * 1024 * 1024;
/**
 * Shape rows one page takes with `checkBoxes`: each reads its body's full outline too — 1.4 KB on
 * average on dev, but a giant's runs to about a megabyte — so a page of twelve giants stays inside a
 * mutation's 16 MiB read.
 */
export const CHECK_BOXES_PAGE = 12;
/** Sample ids a run keeps, of each kind it reports. */
export const SAMPLE_IDS = 20;

const geoTally = v.object({
  /** Shape rows read: one a listed body. */
  examined: v.number(),
  /** Bodies whose rows already agreed. */
  same: v.number(),
  /** Rows inserted, deleted and re-boxed (or, dry, that would be). */
  inserted: v.number(),
  deleted: v.number(),
  patched: v.number(),
  /** With `checkBoxes`: bodies whose full outline was read, and those that poke out of their box. */
  boxChecked: v.number(),
  boxShort: v.number(),
  /** With `checkBoxes`: listed bodies with no full outline row to check. */
  noOutline: v.number(),
  /**
   * With `checkBoxes`: bodies whose full outline row was cut under another stamp than the shape row's
   * (their ids join `boxShortIds`); like `boxShort`, it must read 0 before the switch.
   */
  outlineBehind: v.number(),
  /** Up to {@link SAMPLE_IDS} of the `boxShort` and `outlineBehind` bodies' ids. */
  boxShortIds: v.array(v.id('waterBodies')),
  /** Bytes this run read and wrote, summed over its pages (the backend's own count). */
  bytesRead: v.number(),
  bytesWritten: v.number(),
  /** The most one page read, and wrote. */
  maxPageRead: v.number(),
  maxPageWritten: v.number(),
});
type GeoTally = ObjectType<{ t: typeof geoTally }>['t'];

const emptyTally = (): GeoTally => ({
  examined: 0,
  same: 0,
  inserted: 0,
  deleted: 0,
  patched: 0,
  boxChecked: 0,
  boxShort: 0,
  noOutline: 0,
  outlineBehind: 0,
  boxShortIds: [],
  bytesRead: 0,
  bytesWritten: 0,
  maxPageRead: 0,
  maxPageWritten: 0,
});

/** Whether `inner` lies inside `outer` (edges included). */
function boxHolds(outer: BBox, inner: BBox): boolean {
  return (
    inner.minLat >= outer.minLat &&
    inner.minLng >= outer.minLng &&
    inner.maxLat <= outer.maxLat &&
    inner.maxLng <= outer.maxLng
  );
}

/**
 * **Every listed body's geo rows, written once** — the twin of `bodyGeo:backfillShapes` and
 * `bodyGeo:backfillMapRows`: a page of `waterBodyShapes` at a time (one row a listed body since D359's
 * backfill), each body's geo rows made to say its shape row's box through the one writer, chaining
 * itself to the end. Idempotent (rows that agree are left alone, so a re-run writes nothing) and
 * resumable (`cursor`); `dryRun` counts what it would write and writes nothing. Its tally — with the
 * bytes each page read and wrote, from the backend's own metrics — rides the chain, and the last page
 * logs the run's total. About 30 MB read for dev's 25k bodies, about 8 MB written.
 *
 * **A stopped chain is loud and resumable.** Every page logs, before it reads anything, the argument
 * that resumes the run there (its cursor, its flags and the tally so far); a page that throws logs
 * `stopped at` with the same argument and rethrows (its writes roll back). A page the backend refuses
 * outright still leaves its own resume line as the run's last. Each call returns its tally and
 * `continueCursor`. To resume: `pnpm convex run geoIndex:backfillGeoCells <the logged argument>` (it comes quoted).
 *
 * **`checkBoxes`** also reads each body's full outline (`waterBodyOutlines`) and counts the bodies whose
 * outline pokes out of their stored box (`boxShort`, with up to twenty ids). The search's prune is
 * sound only if every outline lies inside its box, and `importCanonical` stores the ETL's box
 * unchecked: this must read 0 on dev before the switch. It roughly doubles the run's reads (the full
 * outlines: about 35 MB on dev) and pages at {@link CHECK_BOXES_PAGE}.
 *
 *   pnpm convex run geoIndex:backfillGeoCells '{"dryRun": true, "checkBoxes": true}'
 *   pnpm convex run geoIndex:backfillGeoCells '{}'
 */
export const backfillGeoCells = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    dryRun: v.optional(v.boolean()),
    checkBoxes: v.optional(v.boolean()),
    /** A smaller page (at most the run's own) — for a test to reach the chain cheaply. */
    pageSize: v.optional(v.number()),
    tally: v.optional(geoTally),
  },
  handler: async (ctx, { cursor, dryRun = false, checkBoxes = false, pageSize, tally }) => {
    const most = checkBoxes ? CHECK_BOXES_PAGE : GEO_CELLS_PAGE;
    const size =
      pageSize !== undefined && Number.isFinite(pageSize)
        ? Math.min(most, Math.max(1, Math.floor(pageSize)))
        : most;
    // This page's own arguments, the tally as it stood before it: what resumes the run here. Logged
    // before any work, so a page the backend refuses (past a limit, which no catch sees) still leaves
    // its resume point as the run's last line.
    const resume = resumeArgs({ cursor, dryRun, checkBoxes, pageSize, tally });
    console.log(`backfillGeoCells: page from ${cursor ?? 'the start'}; resume with ${resume}`);
    const sum: GeoTally = tally ?? emptyTally();
    let page: Awaited<ReturnType<typeof backfillPage>>;
    try {
      page = await backfillPage(ctx, { cursor, size, dryRun, checkBoxes, sum });
    } catch (err) {
      // Nothing this page wrote lands (the mutation rolls back): resuming from its cursor is exact.
      console.error(
        `backfillGeoCells: stopped at ${cursor ?? 'the start'} (${err instanceof Error ? err.message : String(err)}); resume with ${resume}`,
      );
      throw err;
    }
    const m = await ctx.meta.getTransactionMetrics();
    sum.bytesRead += m.bytesRead.used;
    sum.bytesWritten += m.bytesWritten.used;
    sum.maxPageRead = Math.max(sum.maxPageRead, m.bytesRead.used);
    sum.maxPageWritten = Math.max(sum.maxPageWritten, m.bytesWritten.used);
    if (page.isDone) {
      // Named in a fixed order: a tally that rode the scheduler comes back with its keys reordered.
      const said = (
        [
          'examined',
          'same',
          'inserted',
          'deleted',
          'patched',
          ...(checkBoxes
            ? (['boxChecked', 'boxShort', 'noOutline', 'outlineBehind'] as const)
            : []),
          'bytesRead',
          'bytesWritten',
          'maxPageRead',
          'maxPageWritten',
        ] as const
      )
        .map((k) => `${k} ${sum[k]}`)
        .join(', ');
      const ids =
        checkBoxes && sum.boxShortIds.length > 0 ? `; short: ${sum.boxShortIds.join(' ')}` : '';
      console.log(`backfillGeoCells${dryRun ? ' (dry run)' : ''}: ${said}${ids}`);
    } else {
      await ctx.scheduler.runAfter(0, internal.geoIndex.backfillGeoCells, {
        cursor: page.continueCursor,
        dryRun,
        checkBoxes,
        ...(pageSize !== undefined ? { pageSize: size } : {}),
        tally: sum,
      });
    }
    return { ...sum, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/** The `convex run` argument that resumes a backfill at a page: its cursor, flags and tally so far. */
function resumeArgs(a: {
  cursor: string | undefined;
  dryRun: boolean;
  checkBoxes: boolean;
  pageSize: number | undefined;
  tally: GeoTally | undefined;
}): string {
  return `'${JSON.stringify({
    ...(a.cursor !== undefined ? { cursor: a.cursor } : {}),
    ...(a.dryRun ? { dryRun: true } : {}),
    ...(a.checkBoxes ? { checkBoxes: true } : {}),
    ...(a.pageSize !== undefined ? { pageSize: a.pageSize } : {}),
    ...(a.tally !== undefined ? { tally: a.tally } : {}),
  })}'`;
}

/** One backfill page: its shape rows' geo rows synced (or counted), the tally summed in place. */
async function backfillPage(
  ctx: MutationCtx,
  a: {
    cursor: string | undefined;
    size: number;
    dryRun: boolean;
    checkBoxes: boolean;
    sum: GeoTally;
  },
) {
  const { sum } = a;
  const page = await ctx.db.query('waterBodyShapes').paginate({
    cursor: a.cursor ?? null,
    numItems: a.size,
    maximumBytesRead: GEO_CELLS_PAGE_BYTES,
  });
  for (const row of page.page) {
    sum.examined++;
    const did = a.dryRun
      ? await wouldSyncGeoCells(ctx, row.waterBodyId, row.bbox)
      : await syncGeoCells(ctx, row.waterBodyId, row.bbox);
    sum.inserted += did.inserted;
    sum.deleted += did.deleted;
    sum.patched += did.patched;
    if (did.inserted + did.deleted + did.patched === 0) sum.same++;
    if (a.checkBoxes) {
      const outline = await outlineRowFor(ctx, row.waterBodyId, 'full');
      if (outline === null) sum.noOutline++;
      else if (outline.stamp !== row.stamp) {
        // Cut from another outline than the shape row's: it can't say whether this one fits its box.
        sum.outlineBehind++;
        if (sum.boxShortIds.length < SAMPLE_IDS) sum.boxShortIds.push(row.waterBodyId);
      } else {
        sum.boxChecked++;
        if (!boxHolds(row.bbox, polygonBBox(outline.polygon))) {
          sum.boxShort++;
          if (sum.boxShortIds.length < SAMPLE_IDS) sum.boxShortIds.push(row.waterBodyId);
        }
      }
    }
  }
  return page;
}

// ── The audit ───────────────────────────────────────────────────────────────────────────────

/**
 * Geo rows one `geo` audit page takes: each reads its body whole (cached within the page) and its shape
 * row, so the page is bounded by the bodies' bytes, a few KB each on average.
 */
export const AUDIT_GEO_PAGE = 100;
/** Shape rows one `shapes` audit page takes: each reads its body's geo rows, a few small rows. */
export const AUDIT_SHAPES_PAGE = 200;
/** Bodies one `bodies` audit page takes: each read whole, and its shape row. */
export const AUDIT_BODIES_PAGE = 100;
/**
 * Bytes one `bodies` page's bodies read at most (the page stops at the body that crosses it): a giant
 * runs to about a megabyte, and a query reads 16 MiB.
 */
export const AUDIT_BODIES_PAGE_BYTES = 8 * 1024 * 1024;

/** Every kind of disagreement the audit counts. */
export const GEO_AUDIT_KINDS = [
  /** `geo`: a row whose body is gone. */
  'bodyGone',
  /** `geo`: a row whose body is unlisted (removed, rejected, merged). */
  'bodyUnlisted',
  /** `geo`: a row for a listed body with no shape row to compare its box against. */
  'noShapeRow',
  /** `geo`: a row filed in a cell its body's box doesn't name at its rung. */
  'wrongCell',
  /** `geo`: a row whose box is not its body's shape row's box. */
  'boxBehind',
  /** `shapes`: a cell the body's box names with no row. */
  'missingCell',
  /** `shapes`: a row for a cell the box doesn't name, or a second row for one cell. */
  'extraRow',
  /**
   * `bodies`: a listed body with no shape row — invisible to the backfill and to the `shapes` pass
   * (both page the shape rows), so the index holds no row for it and no search finds it.
   */
  'listedNoShape',
  /** `bodies`: a listed body whose shape row's box is not its own (the index is filed by the shape's). */
  'shapeBoxBehind',
] as const;
export type GeoAuditKind = (typeof GEO_AUDIT_KINDS)[number];

const zeroCounts = (): Record<GeoAuditKind, number> =>
  Object.fromEntries(GEO_AUDIT_KINDS.map((k) => [k, 0])) as Record<GeoAuditKind, number>;

const cellKey = (c: { z: number; x: number; y: number }) => `${c.z}/${c.x}/${c.y}`;

/** The audit's passes (see {@link auditGeoCells}). */
export type GeoAuditPass = 'geo' | 'shapes' | 'bodies';

/** What one audit page found. The caller sums the counts and chains on `continueCursor`. */
export interface GeoAuditPage {
  pass: GeoAuditPass;
  examined: number;
  counts: Record<GeoAuditKind, number>;
  /** Up to {@link SAMPLE_IDS} bodies with a disagreement: ids only, never names. */
  samples: { kind: GeoAuditKind; waterBodyId: Id<'waterBodies'> }[];
  continueCursor: string;
  isDone: boolean;
}

/**
 * **Whether the geo index says what the bodies say** — read-only, one page a call (one `.paginate()`),
 * the caller chaining on `continueCursor` and summing. Two passes, which together are the whole rule:
 *
 * - `geo` pages `waterBodyGeoCells`: each row's body exists and is listed, its cell is one
 *   `geoCellsFor(body box)` names, and its box is the body's shape row's;
 * - `shapes` pages `waterBodyShapes` (one a listed body): each body's rows are exactly its box's cells,
 *   one each, none missing;
 * - `bodies` pages `waterBodies`: each listed body has a shape row, and its box is the body's. The
 *   other two passes and the backfill all page the shape rows, so a listed body without one is
 *   invisible to them — and to the index. This pass is what proves there is none.
 *
 * Counts of disagreements by kind and up to twenty sample ids, never names. Run on dev after the
 * backfill; every count of every pass must read 0 before the switch. The `geo` and `bodies` passes
 * each read every listed body whole (the bodies' bytes, about 70 MB on dev); the `shapes` pass the
 * shape rows and the geo rows (about 40 MB).
 *
 *   pnpm convex run geoIndex:auditGeoCells '{"pass": "bodies"}'
 *   pnpm convex run geoIndex:auditGeoCells '{"pass": "geo"}'
 *   pnpm convex run geoIndex:auditGeoCells '{"pass": "shapes", "cursor": "…"}'
 */
export const auditGeoCells = internalQuery({
  args: {
    pass: v.union(v.literal('geo'), v.literal('shapes'), v.literal('bodies')),
    cursor: v.optional(v.string()),
    /** A smaller page — for a test to reach the chain cheaply. */
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, { pass, cursor, pageSize }): Promise<GeoAuditPage> => {
    const most =
      pass === 'geo' ? AUDIT_GEO_PAGE : pass === 'shapes' ? AUDIT_SHAPES_PAGE : AUDIT_BODIES_PAGE;
    const size =
      pageSize !== undefined && Number.isFinite(pageSize)
        ? Math.min(most, Math.max(1, Math.floor(pageSize)))
        : most;
    const counts = zeroCounts();
    const samples: GeoAuditPage['samples'] = [];
    const found = (kind: GeoAuditKind, waterBodyId: Id<'waterBodies'>) => {
      counts[kind]++;
      if (samples.length < SAMPLE_IDS) samples.push({ kind, waterBodyId });
    };
    const page =
      pass === 'geo'
        ? await auditGeoPage(ctx, cursor, size, found)
        : pass === 'shapes'
          ? await auditShapesPage(ctx, cursor, size, found)
          : await auditBodiesPage(ctx, cursor, size, found);
    return { pass, counts, samples, ...page };
  },
});

type Found = (kind: GeoAuditKind, waterBodyId: Id<'waterBodies'>) => void;

async function auditGeoPage(ctx: QueryCtx, cursor: string | undefined, size: number, found: Found) {
  const page = await ctx.db
    .query('waterBodyGeoCells')
    .paginate({ cursor: cursor ?? null, numItems: size });
  // A body's rows sit together (written in one transaction): read it, and its shape row, once.
  const bodies = new Map<string, Doc<'waterBodies'> | null>();
  const shapes = new Map<string, Doc<'waterBodyShapes'> | null>();
  for (const row of page.page) {
    const id = row.waterBodyId;
    if (!bodies.has(id)) bodies.set(id, await ctx.db.get(id));
    const body = bodies.get(id) ?? null;
    if (body === null) {
      found('bodyGone', id);
      continue;
    }
    if (!isListed(body)) {
      found('bodyUnlisted', id);
      continue;
    }
    if (!geoCellsFor(body.bbox).some((c) => cellKey(c) === cellKey(row))) found('wrongCell', id);
    if (!shapes.has(id)) {
      shapes.set(
        id,
        await ctx.db
          .query('waterBodyShapes')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .first(),
      );
    }
    const shape = shapes.get(id) ?? null;
    if (shape === null) found('noShapeRow', id);
    else if (!sameBox(row.bbox, shape.bbox)) found('boxBehind', id);
  }
  return {
    examined: page.page.length,
    continueCursor: page.continueCursor,
    isDone: page.isDone,
  };
}

async function auditShapesPage(
  ctx: QueryCtx,
  cursor: string | undefined,
  size: number,
  found: Found,
) {
  const page = await ctx.db
    .query('waterBodyShapes')
    .paginate({ cursor: cursor ?? null, numItems: size });
  for (const shape of page.page) {
    const id = shape.waterBodyId;
    const rows = await ctx.db
      .query('waterBodyGeoCells')
      .withIndex('by_body', (q) => q.eq('waterBodyId', id))
      .take(GEO_ROWS_TAKE);
    const want = new Set(geoCellsFor(shape.bbox).map(cellKey));
    const have = new Set<string>();
    let extra = false;
    for (const r of rows) {
      const k = cellKey(r);
      if (!want.has(k) || have.has(k)) extra = true;
      have.add(k);
    }
    if (extra) found('extraRow', id);
    if ([...want].some((k) => !have.has(k))) found('missingCell', id);
  }
  return {
    examined: page.page.length,
    continueCursor: page.continueCursor,
    isDone: page.isDone,
  };
}

async function auditBodiesPage(
  ctx: QueryCtx,
  cursor: string | undefined,
  size: number,
  found: Found,
) {
  const page = await ctx.db.query('waterBodies').paginate({
    cursor: cursor ?? null,
    numItems: size,
    maximumBytesRead: AUDIT_BODIES_PAGE_BYTES,
  });
  for (const body of page.page) {
    if (!isListed(body)) continue;
    const shape = await ctx.db
      .query('waterBodyShapes')
      .withIndex('by_body', (q) => q.eq('waterBodyId', body._id))
      .first();
    if (shape === null) found('listedNoShape', body._id);
    else if (!sameBox(shape.bbox, body.bbox)) found('shapeBoxBehind', body._id);
  }
  return {
    examined: page.page.length,
    continueCursor: page.continueCursor,
    isDone: page.isDone,
  };
}
