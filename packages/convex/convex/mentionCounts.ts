/**
 * **The email mention counts' load** (B01-7c, GR27, GR29, D325): the loader
 * (`pnpm --filter @skating/etl load-mentions <mentions.jsonl> [--apply]`, dry by default) sends only
 * the aggregate rows — counts by spelling, parent, state and winter, never a message's text, sender,
 * id or a date finer than the winter (L5a) — to `importBatch` in batches, each load's rows beside the
 * published load's; `publishLoad` makes it the one the reads count once every row landed; then
 * `pruneLoad` deletes the other loads' rows, a page an execution (one `.paginate()`). Both internal; both dry
 * unless told otherwise (`dryRun: false`). The run row is kind `mention_counts`, scope `derived` — a
 * derived run by hand, never a campaign pass; the founder runs it (D340's rule for real triggers).
 *
 * **A load is named by its content** (`loadId`, the loader's hash of its rows): loading the same
 * inventory twice writes nothing the second time, and its prune finds nothing to delete.
 *
 * A count is never `reviewEvidence`: no load re-asks a settled name (D306). Nothing here says or
 * implies anything about the ice (D3).
 */

import {
  MAX_MENTION_LOAD_ROWS,
  type MentionRow,
  mentionRowKey,
  mentionRowRefusal,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internalMutation } from './_generated/server';

/**
 * One aggregate row, as the loader sends it (core's `MentionRow`): the stored row less its load —
 * exactly core's `MENTION_ROW_FIELDS`, so the deployment refuses any other field.
 */
export const mentionRow = v.object({
  spellingKey: v.string(),
  spelling: v.string(),
  parentKey: v.string(),
  state: v.string(),
  winter: v.number(),
  messages: v.number(),
});

/** The longest load id: the loader's `mentions-` and a short hash. */
export const MAX_LOAD_ID_LENGTH = 64;

/**
 * The most rows one `importBatch` takes — under the real backend's refusal, which is its 4,096 reads a
 * transaction: a row's `by_key` lookup is one, an insert costs about a fifth more, and a re-stamp
 * (a patch) a whole second read, so a batch of new rows was refused past ~3,495 and a batch of
 * re-stamps past ~2,040 (B01-7c's proof on a local backend). The cap refuses before either; the
 * loader sends 500, four times under the worse.
 */
export const MAX_IMPORT_ROWS = 2_000;

/**
 * Rows a prune pass reads at most (one `.paginate()`), each read and, past the load, deleted. The real
 * backend took a page of 4,060 deletes and refused 4,090: this is half of it.
 */
export const PRUNE_PAGE = 2_000;

function checkLoadId(loadId: string): void {
  if (loadId.trim() === '' || loadId.length > MAX_LOAD_ID_LENGTH || loadId !== loadId.trim()) {
    throw new ConvexError('A load needs a short id.');
  }
}

/**
 * **Upsert a batch of a load's rows** (`by_key`), stamping each with `loadId`. Dry by default: answers
 * what it would write. `written` counts the rows inserted or changed (a count, a spelling, or the
 * load that holds them); `unchanged` the rows already stored exactly so. Refuses — the whole batch,
 * before any write — a row that isn't counts only (core's `mentionRowRefusal`), and a key named twice.
 */
export const importBatch = internalMutation({
  args: { loadId: v.string(), rows: v.array(mentionRow), dryRun: v.optional(v.boolean()) },
  handler: async (
    ctx,
    { loadId, rows, dryRun },
  ): Promise<{ written: number; unchanged: number }> => {
    checkLoadId(loadId);
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new ConvexError(`A batch takes at most ${MAX_IMPORT_ROWS} rows.`);
    }
    const seen = new Set<string>();
    rows.forEach((row: MentionRow, i) => {
      const refused = mentionRowRefusal(row);
      if (refused !== null) throw new ConvexError(`Row ${i + 1}: ${refused}`);
      const key = mentionRowKey(row);
      if (seen.has(key)) throw new ConvexError(`Row ${i + 1}: the batch names this row twice.`);
      seen.add(key);
    });
    const write = dryRun === false;
    let written = 0;
    let unchanged = 0;
    for (const row of rows) {
      // The load's own row for the key: a load writes beside the published one, never over it.
      const stored = await ctx.db
        .query('mentionCounts')
        .withIndex('by_key', (q) =>
          q
            .eq('spellingKey', row.spellingKey)
            .eq('parentKey', row.parentKey)
            .eq('state', row.state)
            .eq('loadId', loadId)
            .eq('winter', row.winter),
        )
        .first();
      if (stored === null) {
        written++;
        if (write) await ctx.db.insert('mentionCounts', { ...row, loadId });
        continue;
      }
      if (stored.spelling === row.spelling && stored.messages === row.messages) {
        unchanged++;
        continue;
      }
      written++;
      if (write) {
        await ctx.db.patch(stored._id, { spelling: row.spelling, messages: row.messages });
      }
    }
    return { written, unchanged };
  },
});

/** Where a prune stands: below the load's id in `by_load`, then above it. */
type PrunePhase = 'below' | 'above';

/** The prune's cursor as the caller holds it: its phase, then Convex's own cursor. */
function readCursor(cursor: string | null | undefined): { phase: PrunePhase; at: string | null } {
  if (cursor === null || cursor === undefined || cursor === '') return { phase: 'below', at: null };
  const sep = cursor.indexOf(':');
  const phase = cursor.slice(0, sep);
  if (sep < 0 || (phase !== 'below' && phase !== 'above')) {
    throw new ConvexError('That isn’t a prune cursor.');
  }
  const at = cursor.slice(sep + 1);
  return { phase, at: at === '' ? null : at };
}

/** The most rows a load may say it holds: what {@link publishLoad} reads back, in one go (core's). */
export const MAX_PUBLISHED_ROWS = MAX_MENTION_LOAD_ROWS;

/**
 * **Publish a load whose every batch landed** — dry by default. Reads the load's rows back
 * (`by_load`) and refuses unless exactly `rows` are stored, so a load stopped partway is never what
 * the reads count; then records it (`mentionLoads`) with the winters it covers. Publishing the load
 * already on show again writes nothing.
 */
export const publishLoad = internalMutation({
  args: {
    loadId: v.string(),
    rows: v.number(),
    firstWinter: v.number(),
    lastWinter: v.number(),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    { loadId, rows, firstWinter, lastWinter, dryRun },
  ): Promise<{ published: boolean }> => {
    checkLoadId(loadId);
    if (!Number.isInteger(rows) || rows < 1 || rows > MAX_PUBLISHED_ROWS) {
      throw new ConvexError(`A load holds between 1 and ${MAX_PUBLISHED_ROWS} rows.`);
    }
    const stored = await ctx.db
      .query('mentionCounts')
      .withIndex('by_load', (q) => q.eq('loadId', loadId))
      .take(rows + 1);
    if (stored.length !== rows) {
      throw new ConvexError(
        `This load holds ${stored.length > rows ? 'more' : stored.length} of its ${rows} rows, so it isn’t published.`,
      );
    }
    const current = await ctx.db
      .query('mentionLoads')
      .withIndex('by_published')
      .order('desc')
      .first();
    if (current?.loadId === loadId) return { published: false };
    if (dryRun === false) {
      await ctx.db.insert('mentionLoads', {
        loadId,
        rows,
        firstWinter,
        lastWinter,
        publishedAt: Date.now(),
      });
    }
    return { published: true };
  },
});

/**
 * **Delete a page of the rows no row of `loadId` replaced** — every row stamped with another load,
 * read through `by_load` in two `eq`-free ranges either side of the id (below, then above), one
 * `.paginate()` an execution. Dry by default: counts what it would delete. Refused outright, written,
 * unless `loadId` is the published load (the rows on show are never pruned from under the reads).
 */
export const pruneLoad = internalMutation({
  args: {
    loadId: v.string(),
    cursor: v.optional(v.union(v.string(), v.null())),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    { loadId, cursor, dryRun },
  ): Promise<{ deleted: number; isDone: boolean; cursor?: string }> => {
    checkLoadId(loadId);
    const write = dryRun === false;
    const published = await ctx.db
      .query('mentionLoads')
      .withIndex('by_published')
      .order('desc')
      .first();
    if (published?.loadId !== loadId && write) {
      throw new ConvexError('This load isn’t the one published, so nothing is pruned.');
    }
    const { phase, at } = readCursor(cursor);
    const page = await ctx.db
      .query('mentionCounts')
      .withIndex('by_load', (q) =>
        phase === 'below' ? q.lt('loadId', loadId) : q.gt('loadId', loadId),
      )
      .paginate({ cursor: at, numItems: PRUNE_PAGE });
    let deleted = 0;
    for (const row of page.page) {
      deleted++;
      if (write) await ctx.db.delete(row._id);
    }
    if (!page.isDone) return { deleted, isDone: false, cursor: `${phase}:${page.continueCursor}` };
    if (phase === 'below') return { deleted, isDone: false, cursor: 'above:' };
    return { deleted, isDone: true };
  },
});
