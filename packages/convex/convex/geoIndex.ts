/**
 * **The neighbor search's own index: its operations** — the backfill and the audit that filled
 * `waterBodyGeoCells` (`lib/geoCells.ts`), and the narrow's backfill and audit (Ma213), which clear
 * what the search over the map's cells left behind.
 *
 * ## How the index came to be read (on dev, done)
 *
 * The writer went live in the shape writer; `backfillGeoCells` filled the rows; `auditGeoCells`' three
 * passes read zero disagreements; a gate row (`bodyGeoIndexState`) switched the search and the mark
 * walker over, and the drift repair recomputed every facts row computed before. The narrow deleted the
 * old search, the gate and its readers: every reader now reads the geo index.
 *
 * ## The narrow (Ma213), on dev, in order
 *
 * 1. Deploy the code that no longer reads or writes the old fields (the schema still allows them).
 * 2. `geoIndex:narrowBackfill` dry, then for real: it unsets `prominence` on every shape row, folds
 *    each mark queue row's `capped` boxes into `all` (moving a walk over the map's cells onto the geo
 *    index), and deletes the gate's row.
 * 3. `geoIndex:auditNarrow` reads 0 of each.
 * 4. Deploy the narrowed schema (a push is refused while any row holds a removed field).
 */

import { type BBox, geoCellsFor, polygonBBox } from '@skating/core';
import { type ObjectType, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import { narrowedQueueRow } from './geoWalk';
import { GEO_ROWS_TAKE, sameBox, syncGeoCells, wouldSyncGeoCells } from './lib/geoCells';
import { isListed } from './lib/listing';
import { outlineRowFor } from './lib/mapRows';

// ── The narrow (Ma213) ──────────────────────────────────────────────────────────────────────

/**
 * Shape rows one narrow page takes at most. A shape row is about 1.2 KB, and unsetting a field
 * rewrites it whole, so a full page reads and writes about 600 KB — far inside a mutation's 16 MiB
 * each way and its 16,000 writes; {@link NARROW_PAGE_BYTES} bounds a page of large rows.
 */
export const NARROW_SHAPES_PAGE = 500;
/** Mark queue rows one narrow page takes at most (a row can carry thousands of boxes). */
export const NARROW_QUEUE_PAGE = 50;
/** The largest `pageSize` a run accepts, of either kind. */
export const NARROW_PAGE_MAX = 2_000;
/** Bytes one narrow page reads at most (the page stops at the row that crosses it). */
export const NARROW_PAGE_BYTES = 4 * 1024 * 1024;
/** The gate's rows one page deletes (there was only ever one). */
const NARROW_GATE_ROWS = 100;

/** The narrow's phases, in the order a run walks them. */
export type NarrowPhase = 'shapes' | 'queue' | 'gate';
const NARROW_PHASES: readonly NarrowPhase[] = ['shapes', 'queue', 'gate'];
const narrowPhaseV = v.union(v.literal('shapes'), v.literal('queue'), v.literal('gate'));

const narrowTally = v.object({
  /** Shape rows read, and those that held `prominence` (and, unless dry, no longer do). */
  shapesRead: v.number(),
  shapesUnset: v.number(),
  /** Mark queue rows read, and those narrowed (`capped` folded into `all`, a walk moved off cells). */
  queueRead: v.number(),
  queueNarrowed: v.number(),
  /** The gate's rows deleted (or, dry, that would be). */
  gateDeleted: v.number(),
  pages: v.number(),
  /** Bytes this run read and wrote, summed over its pages (the backend's own count). */
  bytesRead: v.number(),
  bytesWritten: v.number(),
  /** The most one page read, and wrote. */
  maxPageRead: v.number(),
  maxPageWritten: v.number(),
});
type NarrowTally = ObjectType<{ t: typeof narrowTally }>['t'];

const emptyNarrowTally = (): NarrowTally => ({
  shapesRead: 0,
  shapesUnset: 0,
  queueRead: 0,
  queueNarrowed: 0,
  gateDeleted: 0,
  pages: 0,
  bytesRead: 0,
  bytesWritten: 0,
  maxPageRead: 0,
  maxPageWritten: 0,
});

/** A page's size: the phase's own unless `pageSize` asks for another, within 1 and the hard max. */
export function narrowPageSize(phase: NarrowPhase, pageSize: number | undefined): number {
  const own = phase === 'shapes' ? NARROW_SHAPES_PAGE : phase === 'queue' ? NARROW_QUEUE_PAGE : 1;
  if (pageSize === undefined || !Number.isFinite(pageSize)) return own;
  return Math.min(NARROW_PAGE_MAX, Math.max(1, Math.floor(pageSize)));
}

/**
 * **The narrow's backfill** (Ma213): clears what the old neighbor search left in the data, so the
 * narrowed schema can deploy. Three phases, one page a transaction, each chaining itself to the next
 * and to its end:
 *
 * - `shapes` pages `waterBodyShapes` and unsets `prominence` on each row holding it (no reader reads
 *   it any more: no search ranks by it);
 * - `queue` pages `bodyGeoMarkQueue`, every stage, and narrows each row still holding `capped` or
 *   walking the map's cells (`geoWalk.narrowedQueueRow`: its capped boxes join `all`, which marks
 *   more, never less);
 * - `gate` deletes the gate's row (`bodyGeoIndexState`): nothing reads it.
 *
 * Idempotent (a narrowed row is left alone, so a re-run writes nothing) and resumable: every page
 * logs, before it reads anything, the argument that resumes the run there (its phase, cursor, flags
 * and the tally so far); a page that throws logs `stopped at` with the same argument and rethrows (its
 * writes roll back). `dryRun` counts and writes nothing. `pageSize` sets a page's rows (at most
 * {@link NARROW_PAGE_MAX}); a page also stops at {@link NARROW_PAGE_BYTES}. About 30 MB read and 30 MB
 * written on dev's ~25,000 shape rows; the queue and the gate are a few rows. The last page logs the
 * run's total.
 *
 *   pnpm convex run geoIndex:narrowBackfill '{"dryRun": true}'
 *   pnpm convex run geoIndex:narrowBackfill '{}'
 */
export const narrowBackfill = internalMutation({
  args: {
    phase: v.optional(narrowPhaseV),
    cursor: v.optional(v.string()),
    dryRun: v.optional(v.boolean()),
    pageSize: v.optional(v.number()),
    tally: v.optional(narrowTally),
  },
  handler: async (ctx, { phase = 'shapes', cursor, dryRun = false, pageSize, tally }) => {
    const resume = `'${JSON.stringify({
      ...(phase !== 'shapes' ? { phase } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
      ...(dryRun ? { dryRun: true } : {}),
      ...(pageSize !== undefined ? { pageSize } : {}),
      ...(tally !== undefined ? { tally } : {}),
    })}'`;
    const at = `${phase} from ${cursor ?? 'the start'}`;
    // Logged before any work, so a page the backend refuses (past a limit, which no catch sees) still
    // leaves its resume point as the run's last line.
    console.log(`narrowBackfill: page ${at}; resume with ${resume}`);
    const sum: NarrowTally = tally ?? emptyNarrowTally();
    const size = narrowPageSize(phase, pageSize);
    let page: { isDone: boolean; continueCursor: string };
    try {
      page = await narrowPage(ctx, { phase, cursor, size, dryRun, sum });
    } catch (err) {
      // Nothing this page wrote lands (the mutation rolls back): resuming from its cursor is exact.
      console.error(
        `narrowBackfill: stopped at ${at} (${err instanceof Error ? err.message : String(err)}); resume with ${resume}`,
      );
      throw err;
    }
    const m = await ctx.meta.getTransactionMetrics();
    sum.pages++;
    sum.bytesRead += m.bytesRead.used;
    sum.bytesWritten += m.bytesWritten.used;
    sum.maxPageRead = Math.max(sum.maxPageRead, m.bytesRead.used);
    sum.maxPageWritten = Math.max(sum.maxPageWritten, m.bytesWritten.used);
    const nextPhase = NARROW_PHASES[NARROW_PHASES.indexOf(phase) + 1];
    const next = page.isDone
      ? nextPhase === undefined
        ? null
        : { phase: nextPhase }
      : { phase, cursor: page.continueCursor };
    if (next === null) {
      // Named in a fixed order: a tally that rode the scheduler comes back with its keys reordered.
      const said = (Object.keys(emptyNarrowTally()) as (keyof NarrowTally)[])
        .map((k) => `${k} ${sum[k]}`)
        .join(', ');
      console.log(`narrowBackfill${dryRun ? ' (dry run)' : ''}: ${said}`);
    } else {
      await ctx.scheduler.runAfter(0, internal.geoIndex.narrowBackfill, {
        ...next,
        dryRun,
        ...(pageSize !== undefined ? { pageSize } : {}),
        tally: sum,
      });
    }
    return { ...sum, phase, isDone: next === null, next };
  },
});

/** One narrow page: its rows narrowed (or counted), the tally summed in place. */
async function narrowPage(
  ctx: MutationCtx,
  a: {
    phase: NarrowPhase;
    cursor: string | undefined;
    size: number;
    dryRun: boolean;
    sum: NarrowTally;
  },
): Promise<{ isDone: boolean; continueCursor: string }> {
  const { sum } = a;
  const paged = { cursor: a.cursor ?? null, numItems: a.size, maximumBytesRead: NARROW_PAGE_BYTES };
  if (a.phase === 'shapes') {
    const page = await ctx.db.query('waterBodyShapes').paginate(paged);
    for (const row of page.page) {
      sum.shapesRead++;
      if (row.prominence === undefined) continue;
      sum.shapesUnset++;
      if (!a.dryRun) await ctx.db.patch(row._id, { prominence: undefined });
    }
    return page;
  }
  if (a.phase === 'queue') {
    const page = await ctx.db.query('bodyGeoMarkQueue').paginate(paged);
    for (const row of page.page) {
      sum.queueRead++;
      const narrowed = narrowedQueueRow(row);
      if (narrowed === null) continue;
      sum.queueNarrowed++;
      if (!a.dryRun) await ctx.db.patch(row._id, narrowed);
    }
    return page;
  }
  const rows = await ctx.db.query('bodyGeoIndexState').take(NARROW_GATE_ROWS + 1);
  const these = rows.slice(0, NARROW_GATE_ROWS);
  sum.gateDeleted += these.length;
  if (!a.dryRun) for (const row of these) await ctx.db.delete(row._id);
  // A dry run deletes nothing, so it reads the same rows again: it stops after one page.
  const isDone = a.dryRun || rows.length <= NARROW_GATE_ROWS;
  return { isDone, continueCursor: '' };
}

/** What one audit page found, by kind. */
export interface NarrowAuditPage {
  examined: number;
  /** Shape rows holding `prominence`. */
  prominence: number;
  /** Mark queue rows holding `capped` (even an empty list), and walks over the map's cells. */
  capped: number;
  cells: number;
  /** The gate's rows. */
  gate: number;
  continueCursor: string;
  isDone: boolean;
}

/** Rows one narrow audit page takes (a page also stops at {@link NARROW_PAGE_BYTES}). */
export const NARROW_AUDIT_PAGE = 2_000;

/**
 * **One page of the narrow's audit** — read-only, one `.paginate()`: the shape rows, the mark queue,
 * or the gate. {@link auditNarrow} pages it to the end and sums.
 */
export const auditNarrowPage = internalQuery({
  args: {
    phase: narrowPhaseV,
    cursor: v.optional(v.string()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, { phase, cursor, pageSize }): Promise<NarrowAuditPage> => {
    const out = { examined: 0, prominence: 0, capped: 0, cells: 0, gate: 0 };
    const paged = {
      cursor: cursor ?? null,
      numItems:
        pageSize === undefined || !Number.isFinite(pageSize)
          ? NARROW_AUDIT_PAGE
          : Math.min(NARROW_AUDIT_PAGE, Math.max(1, Math.floor(pageSize))),
      maximumBytesRead: NARROW_PAGE_BYTES,
    };
    if (phase === 'shapes') {
      const page = await ctx.db.query('waterBodyShapes').paginate(paged);
      out.examined = page.page.length;
      out.prominence = page.page.filter((r) => r.prominence !== undefined).length;
      return { ...out, isDone: page.isDone, continueCursor: page.continueCursor };
    }
    if (phase === 'queue') {
      const page = await ctx.db.query('bodyGeoMarkQueue').paginate(paged);
      out.examined = page.page.length;
      out.capped = page.page.filter((r) => r.capped !== undefined).length;
      out.cells = page.page.filter((r) => r.stage !== 'queued' && r.source !== 'geo').length;
      return { ...out, isDone: page.isDone, continueCursor: page.continueCursor };
    }
    const page = await ctx.db.query('bodyGeoIndexState').paginate(paged);
    out.examined = page.page.length;
    out.gate = page.page.length;
    return { ...out, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/**
 * **Whether anything still holds what the narrow removes** — read-only: every shape row, every mark
 * queue row and the gate, a page a query ({@link auditNarrowPage}), summed. Each count must read 0
 * before the narrowed schema deploys. About 30 MB read on dev (the shape rows).
 *
 *   pnpm convex run geoIndex:auditNarrow '{}'
 */
export const auditNarrow = internalAction({
  args: { pageSize: v.optional(v.number()) },
  handler: async (
    ctx,
    { pageSize },
  ): Promise<{
    shapesRead: number;
    prominence: number;
    queueRead: number;
    capped: number;
    cells: number;
    gate: number;
    pages: number;
  }> => {
    const out = {
      shapesRead: 0,
      prominence: 0,
      queueRead: 0,
      capped: 0,
      cells: 0,
      gate: 0,
      pages: 0,
    };
    for (const phase of NARROW_PHASES) {
      let cursor: string | undefined;
      for (;;) {
        const page: NarrowAuditPage = await ctx.runQuery(internal.geoIndex.auditNarrowPage, {
          phase,
          ...(cursor !== undefined ? { cursor } : {}),
          ...(pageSize !== undefined ? { pageSize } : {}),
        });
        out.pages++;
        if (phase === 'shapes') out.shapesRead += page.examined;
        if (phase === 'queue') out.queueRead += page.examined;
        out.prominence += page.prominence;
        out.capped += page.capped;
        out.cells += page.cells;
        out.gate += page.gate;
        if (page.isDone) break;
        cursor = page.continueCursor;
      }
    }
    console.log(
      `auditNarrow: prominence ${out.prominence} of ${out.shapesRead} shape rows, capped ${out.capped} and cells ${out.cells} of ${out.queueRead} queue rows, gate ${out.gate} (${out.pages} pages)`,
    );
    return out;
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
