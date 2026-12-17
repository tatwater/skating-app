/**
 * **Linking the audit log to its bodies** (B01-3b): the backfill that writes `auditBodyLinks` for the
 * audit rows written before `writeAudit` linked them. New rows are linked at the write.
 *
 * ## After deploy
 *
 * `auditLinks:backfill` — the whole log, oldest first, chaining itself page by page. Resumable (pass
 * the cursor it logs) and idempotent (a row already linked is skipped). Until it finishes, a body's
 * History holds only the rows linked so far. It passes over the content kinds (hazards, patterns,
 * Reports, Posts, comments, photos, access alerts) and counts them in `content`: those are
 * `backfillContent`'s, which reads a Post's members against its budget and never links one short
 * unsaid.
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

import { type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation } from './_generated/server';
import type { ModerationTargetType } from './lib/audit';
import {
  bodiesOfTarget,
  isContentTarget,
  LOT_LINK_CAP,
  linkAuditRow,
  MEMBER_READ_RESERVE,
  recordedBodyOf,
} from './lib/bodyLibrary';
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
 * half the size from the same cursor (linking is idempotent, so no row is skipped or doubled). A row
 * on a content kind is passed over and counted (`content`): `backfillContent` links those.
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
    let content = 0;
    for (const row of page.page) {
      // `backfillContent`'s: passed over here, counted.
      if (isContentTarget(row.targetType)) {
        content++;
        continue;
      }
      const m = await ctx.meta.getTransactionMetrics();
      if (m.bytesRead.remaining < BYTES_RESERVE && size > 1) {
        await ctx.scheduler.runAfter(0, internal.auditLinks.backfill, {
          ...(cursor !== undefined ? { cursor } : {}),
          pageSize: Math.floor(size / 2),
          chain,
        });
        return {
          linked: 0,
          unresolved: 0,
          content: 0,
          isDone: false,
          rerunAt: Math.floor(size / 2),
        };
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
      content,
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
 * What one row's resolution needs left to start (`bodiesOfTarget`), at a document's worst each: the
 * target; a comment's or photo's Report (or a photo's put-in). A Post is priced at itself and one
 * member past the resolver's own reserve ({@link MEMBER_READ_RESERVE}), not at all ten members: its
 * members are read in waves only while the transaction affords them, so a Post never reads past the
 * limit — one whose members it couldn't all read comes back `partial`, which stops the page there
 * (and a page of one links it short, logged). Priced at its whole worst, no Post fit a page that had
 * read anything, and every page of Posts halved down to one. A row that recorded its body reads
 * nothing.
 */
const RESOLVE_WORST: Record<ContentKind, number> = {
  hazard: MiB,
  hazardRecurrence: MiB,
  report: MiB,
  accessAlert: MiB,
  comment: 2 * MiB,
  photo: 2 * MiB,
  post: 2 * MiB + MEMBER_READ_RESERVE,
};
/** Kept back past a row's worst for its links' own reads (`linkAuditRow`'s one small range). */
const LINK_RESERVE = MiB / 2;

const contentTotalsV = v.object({
  rows: v.number(),
  linked: v.number(),
  alreadyLinked: v.number(),
  noBody: v.number(),
  /** Rows linked short: a Post whose members a page of one couldn't all read (logged, never seen). */
  partial: v.optional(v.number()),
});
type ContentTotals = Infer<typeof contentTotalsV>;
const NO_CONTENT_TOTALS: ContentTotals = { rows: 0, linked: 0, alreadyLinked: 0, noBody: 0 };

/**
 * **One page of one content kind's audit rows** (Bo44): each linked to the bodies it concerns, as
 * `writeAudit` links them now — the body the row recorded (`recordedBodyOf`) or its target's as it
 * stands. One `.paginate()` over the kind's `by_target` range, bounded at {@link PAGE} rows and
 * {@link PAGE_BYTES}; each row resolved only while the transaction can afford that kind's worst
 * ({@link RESOLVE_WORST}). A row it can't afford, or a Post whose members it couldn't all read, stops
 * the page: what it linked stays linked, and the page is re-run at half the size from the same cursor,
 * passing over (`skip`) the rows it already counted — so no row is counted twice, and none is passed
 * by. A page of one always runs whole. Linking writes only the links a row lacks: a row linked short
 * before (a writer's spent transaction) gets the rest, counted in `linked`; one already whole is
 * `alreadyLinked`. A row whose target is gone and recorded no body (or a hazard's photo, which has no
 * back-link) is counted in `noBody`, never guessed.
 *
 * Chains itself page by page and kind by kind while `chain` holds, carrying its totals, and logs
 * them when the last kind ends. `pageSize` and `stopAfter` (rows resolved before this execution acts
 * as if its budget ran out; not carried on) are test seams.
 */
export const backfillContent = internalMutation({
  args: {
    kind: v.optional(literals(CONTENT_KINDS)),
    cursor: v.optional(v.string()),
    pageSize: v.optional(v.number()),
    chain: v.optional(v.boolean()),
    totals: v.optional(contentTotalsV),
    skip: v.optional(v.number()),
    stopAfter: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { kind = CONTENT_KINDS[0], cursor, pageSize, chain = true, totals, skip = 0, stopAfter },
  ) => {
    const size =
      pageSize !== undefined && Number.isFinite(pageSize)
        ? Math.min(PAGE, Math.max(1, Math.floor(pageSize)))
        : PAGE;
    const run: ContentTotals = { ...(totals ?? NO_CONTENT_TOTALS) };
    const page = await ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', kind))
      .paginate({ cursor: cursor ?? null, numItems: size, maximumBytesRead: PAGE_BYTES });
    // Where this execution stopped short in the page (its first row not counted), or `null`.
    let stoppedAt: number | null = null;
    let resolved = 0;
    for (const [i, row] of page.page.entries()) {
      if (i < skip) continue;
      const needs = recordedBodyOf(ctx, row.metadata) === null ? RESOLVE_WORST[kind] : 0;
      const m = await ctx.meta.getTransactionMetrics();
      const spent =
        m.bytesRead.remaining < needs + LINK_RESERVE ||
        (stopAfter !== undefined && resolved >= stopAfter);
      if (spent && size > 1) {
        stoppedAt = i;
        break;
      }
      const { bodies, partial } = await bodiesOfTarget(
        ctx,
        row.targetType,
        row.targetId,
        LOT_LINK_CAP,
        row.metadata,
      );
      resolved++;
      if (partial === true && size > 1) {
        stoppedAt = i;
        break;
      }
      run.rows++;
      if (partial === true) {
        run.partial = (run.partial ?? 0) + 1;
        console.warn(
          `auditLinks.backfillContent: audit row ${row._id} on a post linked short (read budget)`,
        );
      }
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
    if (stoppedAt !== null) {
      // The rows before `stoppedAt` are linked and counted in `run`: the re-run reads the same rows
      // from the same cursor and passes over that many, so each is counted once.
      const rerunAt = Math.floor(size / 2);
      await ctx.scheduler.runAfter(0, internal.auditLinks.backfillContent, {
        kind,
        ...(cursor !== undefined ? { cursor } : {}),
        pageSize: rerunAt,
        chain,
        totals: run,
        skip: stoppedAt,
      });
      return { kind, ...run, isDone: false, continueCursor: cursor ?? null, rerunAt };
    }
    // A re-run's page smaller than what it passes over: the rest are passed over on the next page.
    const skipOn = Math.max(0, skip - page.page.length);
    const next = CONTENT_KINDS[CONTENT_KINDS.indexOf(kind) + 1];
    if (chain && !page.isDone) {
      await ctx.scheduler.runAfter(0, internal.auditLinks.backfillContent, {
        kind,
        cursor: page.continueCursor,
        chain,
        totals: run,
        ...(skipOn > 0 ? { skip: skipOn } : {}),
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
          `${run.alreadyLinked} rows linked already, ${run.noBody} with no body to link, ` +
          `${run.partial ?? 0} linked short`,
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
