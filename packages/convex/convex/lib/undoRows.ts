/**
 * **Was a decision undone, and does that still hold?** An undo is a row of its own, and can be undone in turn.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

/**
 * Rows tagged as one undo read to find its lead (a Post's undo writes its members first, at most
 * `POST_MAX_REPORTS`).
 */
const LEAD_ROW_READ = 32;

/**
 * An undo's lead row: the first row it wrote on the undone row's own target (a flag decision's own
 * undo: the lead flag's `reopen_flag` row; inside another undo, that undo's row).
 */
export async function leadRowOf(
  ctx: QueryCtx,
  actionId: Id<'moderationActions'>,
): Promise<Doc<'moderationActions'> | undefined> {
  const undone = await ctx.db.get(actionId);
  const tagged = await ctx.db
    .query('moderationActions')
    .withIndex('by_undoes', (q) => q.eq('undoesActionId', actionId))
    .take(LEAD_ROW_READ);
  return tagged.find((r) => r.targetType === undone?.targetType && r.targetId === undone?.targetId);
}

/**
 * Whether an action is undone as things are now: an undo that was itself undone has put it back, and so on
 * down the chain.
 */
export async function isUndone(ctx: QueryCtx, actionId: Id<'moderationActions'>): Promise<boolean> {
  let undone = false;
  for (let at = actionId; ; undone = !undone) {
    const first = await ctx.db
      .query('moderationActions')
      .withIndex('by_undoes', (q) => q.eq('undoesActionId', at))
      .first();
    if (first === null) return undone;
    const row = await ctx.db.get(at);
    const own = first.targetType === row?.targetType && first.targetId === row?.targetId;
    // A Post's undo writes its members' rows before its own.
    at = (own ? first : ((await leadRowOf(ctx, at)) ?? first))._id;
  }
}
