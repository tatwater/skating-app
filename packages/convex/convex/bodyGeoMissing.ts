/**
 * **The weekly walk for bodies with no geometry facts row** (B01-3c; its report B01-8i, Machinery ›
 * Geometry) — apart from `bodyGeo.ts` because the cron registry (`cronJobs.ts`) imports that module
 * for `computeDueHandler`, and this walk adds its later pages to the tick's run through `cronRuns`,
 * which imports the registry: kept here, no module joins an import cycle (`packages/guards`'
 * `importCycles.test.ts`).
 */

import { type CronReportLine, cronReportOf, GEOMETRY_COUNTS } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation } from './_generated/server';
import { driftLine, errorClassOf, failureClearer, MISSING_PAGE } from './bodyGeo';
import { addOrCarry, carriedAfterTick, carriedArg } from './cronRuns';
import { markGeoStale } from './lib/bodyGeo';
import { writeMissingWalk } from './lib/geometryWalks';
import { recordFailure as recordJobFailure } from './lib/recurringWork';
import { continuesHere } from './lib/sharedJobs';

/**
 * **Bodies with no facts row at all** — a creation path the cell index's mark didn't see. One page of
 * the body-wide library rows, each probed for its facts row and marked when it has none, chaining to
 * the end; the weekly cron starts it.
 *
 * **Its report** (B01-8i, Machinery › Geometry): the tick's page reports `checked`, `missing` and
 * `failed` (a run when one was missing or failed); each later page carries the tick's clock (`tickAt`)
 * and adds its counts and one `passes` to the tick's run (`cronRuns.addOrCarry`: a run opened only
 * when a page changed something — *First pass · N more followed*). While no page has opened the run,
 * the quiet pages' counts ride along (`carried`), so the page that opens it opens it with every
 * page's checks, and the run and its day hold the whole walk. Every page also moves the walk's
 * row (`geometryWalks`, `lib/geometryWalks.ts`), so the page knows the last walk even when it found
 * nothing. A page with a cursor and no `tickAt` (one scheduled before this shipped) does neither.
 */
export const repairMissing = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    tickAt: v.optional(v.number()),
    /** The quiet pages' counts, while no page has opened the tick's run. */
    carried: carriedArg,
  },
  handler: async (ctx, { cursor, tickAt: tickArg, carried }) => {
    // A page schedules the next past the dispatcher (B07 §2.3): each asks, and stops quietly. A walk
    // the switch cut mid-way is marked stopped with what it checked — never done, so the page doesn't
    // read a part walk as a finished one, and never under way forever on a deployment that will not
    // walk again.
    if (!continuesHere('find bodies missing geometry')) {
      if (cursor !== undefined && tickArg !== undefined) {
        const stopping = { checked: 0, missing: 0, failed: 0, isDone: false, stopped: true };
        await writeMissingWalk(ctx, { tickAt: tickArg, first: false, ...stopping }, Date.now());
      }
      return { marked: 0, failed: 0, isDone: true };
    }
    const page = await ctx.db
      .query('bodyLibraryRows')
      .withIndex('by_scope_name', (q) => q.eq('scope', '*'))
      .paginate({ cursor: cursor ?? null, numItems: MISSING_PAGE });
    const missing: Id<'waterBodies'>[] = [];
    let failed = 0;
    const now = Date.now();
    const first = cursor === undefined;
    const tickAt = first ? now : tickArg;
    const lines: CronReportLine[] = [];
    // The probes failing on an earlier walk: one that goes through now clears its failure (the
    // weekly walk is the retry, so it is also what says the retry worked).
    const cleared = await failureClearer(ctx, 'geoMissing');
    for (const r of page.page) {
      // One row that throws is recorded and passed; the page and the walk go on (B01-3c).
      try {
        const row = await ctx.db
          .query('bodyGeoFacts')
          .withIndex('by_body', (q) => q.eq('waterBodyId', r.waterBodyId))
          .first();
        if (row === null) {
          missing.push(r.waterBodyId);
          driftLine(lines, 'line', `${r.name} · no facts row · marked`);
        }
        await cleared(r.waterBodyId);
      } catch (err) {
        const errorClass = errorClassOf(err);
        await recordJobFailure(ctx, 'geoMissing', r.waterBodyId, errorClass, now, {
          park: false,
        });
        failed++;
        driftLine(lines, 'fail', `A probe failed · ${errorClass} · next week’s walk tries again`);
      }
    }
    await markGeoStale(ctx, missing, now);
    const job = 'find bodies missing geometry';
    const counts = { checked: page.page.length, missing: missing.length, failed };
    // The tick's page reports through the dispatcher; a quiet one leaves its counts to ride on. A
    // later page adds to the tick's run, or carries the sum while no page has opened it.
    const carry =
      tickAt === undefined
        ? undefined
        : first
          ? carriedAfterTick(job, counts)
          : await addOrCarry(ctx, job, tickAt, counts, carried, {
              ...(lines.length > 0 && { lines }),
            });
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.bodyGeoMissing.repairMissing, {
        cursor: page.continueCursor,
        ...(tickAt !== undefined && { tickAt }),
        ...(carry !== undefined && { carried: carry }),
      });
    }
    const result = { marked: missing.length, failed, isDone: page.isDone };
    if (tickAt === undefined) return result;
    await writeMissingWalk(ctx, { tickAt, first, ...counts, isDone: page.isDone }, now);
    if (first) {
      return {
        ...result,
        cronReport: cronReportOf(GEOMETRY_COUNTS[job], counts, { lines }),
      };
    }
    return result;
  },
});
