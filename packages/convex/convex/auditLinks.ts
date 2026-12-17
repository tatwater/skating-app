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
 * `auditLinks:backfillContent` — the rows on hazards, patterns, Reports, Posts, comments, photos and
 * access alerts (Bo44), which `writeAudit` linked to no body before. One target kind at a time, each
 * through its own `by_target` range, chaining itself kind by kind; idempotent, and its totals logged
 * at the end. Until it finishes, a body's History holds those rows only from the deploy on.
 *
 * `auditLinks:backfillActors` — every link written before links carried their row's actor and
 * target kind (History's *Who* and *What* filters, B01), oldest first, chaining itself. Idempotent:
 * a link that has both is skipped. Until it finishes, *Who* finds only the rows linked since, and
 * *What* reads an older removal's row to place it.
 */

import { POST_MAX_REPORTS } from '@skating/core';
import { type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation } from './_generated/server';
import type { ModerationTargetType } from './lib/audit';
import { bodiesOfTarget, LOT_LINK_CAP, linkAuditRow, recordedBodyOf } from './lib/bodyLibrary';
import { literals } from './lib/validators';

/** Audit rows one page links at most. */
const PAGE = 100;
/** Read budget a page keeps back; below it the page stops and is re-run smaller from its cursor. */
const BYTES_RESERVE = 4 * 1024 * 1024;
const MiB = 1024 * 1024;
/**
 * Bytes one page of audit rows reads at most (`maximumBytesRead`): an audit row's reason and
 * metadata are uncapped, so a page of a hundred is bounded by its weight as well as its count.
 */
const PAGE_BYTES = 2 * MiB;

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
      .paginate({ cursor: cursor ?? null, numItems: size, maximumBytesRead: PAGE_BYTES });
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
        const { bodies } = await bodiesOfTarget(
          ctx,
          row.targetType,
          row.targetId,
          LOT_LINK_CAP,
          row.metadata,
        );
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

// ── The content rows (Bo44) ───────────────────────────────────────────────────────────────

/** The target kinds `backfillContent` links, in the order it walks them. */
export const CONTENT_KINDS = [
  'hazard',
  'hazardRecurrence',
  'report',
  'post',
  'comment',
  'photo',
  'accessAlert',
] as const satisfies readonly ModerationTargetType[];
type ContentKind = (typeof CONTENT_KINDS)[number];

/**
 * The most one row's resolution can read (`bodiesOfTarget`), at a document's worst each: the target;
 * a comment's or photo's Report (or a photo's put-in); a Post's members, read past the resolver's own
 * 4 MiB reserve. A row that recorded its body reads nothing.
 */
const RESOLVE_WORST: Record<ContentKind, number> = {
  hazard: MiB,
  hazardRecurrence: MiB,
  report: MiB,
  accessAlert: MiB,
  comment: 2 * MiB,
  photo: 2 * MiB,
  post: (1 + POST_MAX_REPORTS) * MiB + 4 * MiB,
};
/** Kept back past a row's worst for its links' own reads (`linkAuditRow`'s one small range). */
const LINK_RESERVE = MiB / 2;

const contentTotalsV = v.object({
  rows: v.number(),
  linked: v.number(),
  alreadyLinked: v.number(),
  noBody: v.number(),
});
type ContentTotals = Infer<typeof contentTotalsV>;
const NO_CONTENT_TOTALS: ContentTotals = { rows: 0, linked: 0, alreadyLinked: 0, noBody: 0 };

/**
 * **One page of one content kind's audit rows** (Bo44): each linked to the bodies it concerns, as
 * `writeAudit` links them now — the body the row recorded (`recordedBodyOf`) or its target's as it
 * stands. One `.paginate()` over the kind's `by_target` range, bounded at {@link PAGE} rows and
 * {@link PAGE_BYTES}; each row resolved only while the transaction can afford that kind's worst
 * ({@link RESOLVE_WORST}). A page that can't afford its next row links what it has and is re-run at
 * half the size from the same cursor (linking is idempotent: a row linked already is counted as
 * such, never doubled); a page of one always fits. A row whose target is gone and recorded no body
 * (or a hazard's photo, which has no back-link) is counted in `noBody`, never guessed.
 *
 * Chains itself page by page and kind by kind while `chain` holds, carrying its totals, and logs
 * them when the last kind ends. `pageSize` is a test seam (clamped).
 */
export const backfillContent = internalMutation({
  args: {
    kind: v.optional(literals(CONTENT_KINDS)),
    cursor: v.optional(v.string()),
    pageSize: v.optional(v.number()),
    chain: v.optional(v.boolean()),
    totals: v.optional(contentTotalsV),
  },
  handler: async (ctx, { kind = CONTENT_KINDS[0], cursor, pageSize, chain = true, totals }) => {
    const size =
      pageSize !== undefined && Number.isFinite(pageSize)
        ? Math.min(PAGE, Math.max(1, Math.floor(pageSize)))
        : PAGE;
    const run: ContentTotals = { ...(totals ?? NO_CONTENT_TOTALS) };
    const page = await ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', kind))
      .paginate({ cursor: cursor ?? null, numItems: size, maximumBytesRead: PAGE_BYTES });
    let stopped = false;
    for (const row of page.page) {
      const needs = recordedBodyOf(ctx, row.metadata) === null ? RESOLVE_WORST[kind] : 0;
      const m = await ctx.meta.getTransactionMetrics();
      if (m.bytesRead.remaining < needs + LINK_RESERVE && size > 1) {
        stopped = true;
        break;
      }
      run.rows++;
      const { bodies } = await bodiesOfTarget(
        ctx,
        row.targetType,
        row.targetId,
        LOT_LINK_CAP,
        row.metadata,
      );
      if (bodies.length === 0) {
        run.noBody++;
        continue;
      }
      const written = await linkAuditRow(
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
      if (written === 0) run.alreadyLinked++;
      else run.linked += written;
    }
    if (stopped) {
      // What this page linked stays linked; the re-run reads those rows again and counts them, so
      // the totals carried on are the ones this page started with (a row it linked is counted by
      // the re-run as linked already).
      const rerunAt = Math.floor(size / 2);
      await ctx.scheduler.runAfter(0, internal.auditLinks.backfillContent, {
        kind,
        ...(cursor !== undefined ? { cursor } : {}),
        pageSize: rerunAt,
        chain,
        ...(totals !== undefined ? { totals } : {}),
      });
      return {
        kind,
        ...(totals ?? NO_CONTENT_TOTALS),
        isDone: false,
        continueCursor: cursor ?? null,
        rerunAt,
      };
    }
    const next = CONTENT_KINDS[CONTENT_KINDS.indexOf(kind) + 1];
    if (chain && !page.isDone) {
      await ctx.scheduler.runAfter(0, internal.auditLinks.backfillContent, {
        kind,
        cursor: page.continueCursor,
        chain,
        totals: run,
      });
    } else if (chain && next !== undefined) {
      await ctx.scheduler.runAfter(0, internal.auditLinks.backfillContent, {
        kind: next,
        chain,
        totals: run,
      });
    } else if (chain) {
      console.log(
        `auditLinks.backfillContent: done — ${run.rows} rows, ${run.linked} links written, ` +
          `${run.alreadyLinked} rows linked already, ${run.noBody} with no body to link`,
      );
    }
    return {
      kind,
      ...run,
      isDone: page.isDone && next === undefined,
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
