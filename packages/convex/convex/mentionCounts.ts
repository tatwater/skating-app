/**
 * **The email mention counts' load** (B01-7c, GR27, GR29, D325): the loader
 * (`pnpm --filter @skating/etl load-mentions <mentions.jsonl> [--apply]`, dry by default) sends only
 * the aggregate rows — counts by spelling, parent, state and winter, never a message's text, sender,
 * id or a date finer than the winter (L5a) — to `importBatch` in batches, then `pruneLoad` deletes
 * the rows a load didn't write, a page an execution (one `.paginate()`). Both internal; both dry
 * unless told otherwise. The run row is kind `mention_counts`, scope `derived` — a derived run by
 * hand, never a campaign pass; the founder runs it (D340's rule for real triggers).
 *
 * A count is never `reviewEvidence`: no load re-asks a settled name (D306). Nothing here says or
 * implies anything about the ice (D3).
 *
 * PLACEHOLDER (S7, B01-7c): the seams' stub — the contract's arguments, refused until S7 writes them.
 */

import { ConvexError, v } from 'convex/values';
import { internalMutation } from './_generated/server';

/** What a stub write answers until its builder writes it. */
const NOT_BUILT = 'The mention counts’ load isn’t built yet.';

/** One aggregate row, as the loader sends it (core's `MentionRow`): the stored row less its load. */
export const mentionRow = v.object({
  spellingKey: v.string(),
  spelling: v.string(),
  parentKey: v.string(),
  state: v.string(),
  winter: v.number(),
  messages: v.number(),
});

/**
 * Upsert a batch of a load's rows (`by_key`), stamping each with `loadId`. Dry by default: answers
 * what it would write. PLACEHOLDER (S7, B01-7c): refused.
 */
export const importBatch = internalMutation({
  args: { loadId: v.string(), rows: v.array(mentionRow), dryRun: v.optional(v.boolean()) },
  handler: async (): Promise<{ written: number; unchanged: number }> => {
    throw new ConvexError(NOT_BUILT);
  },
});

/**
 * Delete a page of the rows no row of `loadId` replaced (`by_load`), one `.paginate()` an execution.
 * Dry by default. PLACEHOLDER (S7, B01-7c): refused.
 */
export const pruneLoad = internalMutation({
  args: {
    loadId: v.string(),
    cursor: v.optional(v.union(v.string(), v.null())),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (): Promise<{ deleted: number; isDone: boolean; cursor?: string }> => {
    throw new ConvexError(NOT_BUILT);
  },
});
