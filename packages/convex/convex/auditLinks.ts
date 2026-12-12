/**
 * **Linking the audit log to its bodies** (B01-3b): the backfill that writes `auditBodyLinks` for the
 * audit rows written before `writeAudit` linked them. New rows are linked at the write.
 *
 * ## After deploy
 *
 * `auditLinks:backfill` — the whole log, oldest first, chaining itself page by page. Resumable (pass
 * the cursor it logs) and idempotent (a row already linked is skipped). Until it finishes, a body's
 * History holds only the rows linked so far.
 *
 * `auditLinks:backfillActors` — every link written before links carried their row's actor and
 * target kind (History's *Who* and *What* filters, B01), oldest first, chaining itself. Idempotent:
 * a link that has both is skipped. Until it finishes, *Who* finds only the rows linked since, and
 * *What* reads an older removal's row to place it.
 */

import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation } from './_generated/server';
import { bodiesOfTarget, LOT_LINK_CAP, linkAuditRow } from './lib/bodyLibrary';

/** Audit rows one page links at most. */
const PAGE = 100;
/** Read budget a page keeps back; below it the page stops and is re-run smaller from its cursor. */
const BYTES_RESERVE = 4 * 1024 * 1024;

/**
 * One page of the audit log, oldest first: each row linked to every body it concerns (the resolver
 * the library refresh uses). A row whose target can't be resolved is skipped and counted, never
 * blocking the page; a page that runs low on read budget stops before its writes and is re-run at
 * half the size from the same cursor (linking is idempotent, so no row is skipped or doubled).
 */
export const backfill = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    pageSize: v.optional(v.number()),
    chain: v.optional(v.boolean()),
  },
  handler: async (ctx, { cursor, pageSize, chain = true }) => {
    const size =
      pageSize !== undefined && Number.isFinite(pageSize)
        ? Math.min(PAGE, Math.max(1, Math.floor(pageSize)))
        : PAGE;
    const page = await ctx.db
      .query('moderationActions')
      .withIndex('by_created_at')
      .paginate({ cursor: cursor ?? null, numItems: size });
    const resolved: {
      row: (typeof page.page)[number];
      bodies: Awaited<ReturnType<typeof bodiesOfTarget>>['bodies'];
    }[] = [];
    let unresolved = 0;
    for (const row of page.page) {
      const m = await ctx.meta.getTransactionMetrics();
      if (m.bytesRead.remaining < BYTES_RESERVE && size > 1) {
        await ctx.scheduler.runAfter(0, internal.auditLinks.backfill, {
          ...(cursor !== undefined ? { cursor } : {}),
          pageSize: Math.floor(size / 2),
          chain,
        });
        return { linked: 0, unresolved: 0, isDone: false, rerunAt: Math.floor(size / 2) };
      }
      try {
        const { bodies } = await bodiesOfTarget(ctx, row.targetType, row.targetId, LOT_LINK_CAP);
        resolved.push({ row, bodies });
      } catch (err) {
        unresolved++;
        console.warn(
          `auditLinks.backfill: a ${row.targetType} row could not be resolved (${err instanceof Error ? err.name : 'unknown'})`,
        );
      }
    }
    let linked = 0;
    for (const { row, bodies } of resolved) {
      linked += await linkAuditRow(
        ctx,
        {
          actionId: row._id,
          action: row.action,
          targetType: row.targetType,
          targetId: row.targetId,
          createdAt: row.createdAt,
          actorId: row.actorId,
        },
        bodies,
      );
    }
    if (!page.isDone && chain) {
      await ctx.scheduler.runAfter(0, internal.auditLinks.backfill, {
        cursor: page.continueCursor,
        chain,
      });
    }
    return {
      linked,
      unresolved,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
      rerunAt: null,
    };
  },
});

/** Links one actors page reads at most. */
const ACTORS_PAGE = 200;

/**
 * One page of `auditBodyLinks`, oldest first: each link without its row's actor or target kind gets
 * both, from the audit row it links (the machine for a row no person wrote). A link whose row is
 * gone keeps neither and is counted. One `.paginate()` a page; the next page is scheduled while
 * `chain` holds. An audit row weighs up to a document, so each is read once a page, and a page that
 * runs low on read budget stops and is re-run at half the size from the same cursor, as `backfill`
 * is — filling is idempotent, so the links it already filled are skipped, none doubled.
 */
export const backfillActors = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    pageSize: v.optional(v.number()),
    chain: v.optional(v.boolean()),
  },
  handler: async (ctx, { cursor, pageSize, chain = true }) => {
    const size =
      pageSize !== undefined && Number.isFinite(pageSize)
        ? Math.min(ACTORS_PAGE, Math.max(1, Math.floor(pageSize)))
        : ACTORS_PAGE;
    const page = await ctx.db
      .query('auditBodyLinks')
      .paginate({ cursor: cursor ?? null, numItems: size });
    let filled = 0;
    let orphaned = 0;
    const rows = new Map<Id<'moderationActions'>, Doc<'moderationActions'> | null>();
    for (const link of page.page) {
      if (link.actor !== undefined && link.targetType !== undefined) continue;
      if (!rows.has(link.actionId)) {
        const m = await ctx.meta.getTransactionMetrics();
        if (m.bytesRead.remaining < BYTES_RESERVE && size > 1) {
          const rerunAt = Math.floor(size / 2);
          await ctx.scheduler.runAfter(0, internal.auditLinks.backfillActors, {
            ...(cursor !== undefined ? { cursor } : {}),
            pageSize: rerunAt,
            chain,
          });
          return { filled, orphaned, isDone: false, continueCursor: cursor ?? null, rerunAt };
        }
        rows.set(link.actionId, await ctx.db.get(link.actionId));
      }
      const row = rows.get(link.actionId) ?? null;
      if (row === null) {
        orphaned++;
        continue;
      }
      await ctx.db.patch(link._id, {
        actor: row.actorId ?? 'machine',
        targetType: row.targetType,
      });
      filled++;
    }
    if (!page.isDone && chain) {
      await ctx.scheduler.runAfter(0, internal.auditLinks.backfillActors, {
        cursor: page.continueCursor,
        ...(pageSize !== undefined ? { pageSize } : {}),
        chain,
      });
    }
    return {
      filled,
      orphaned,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
      rerunAt: null,
    };
  },
});
