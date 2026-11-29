/**
 * **A fold's undo, inside the unmerge** (B01-7b, D321, GR8). *Make a bay of …* and *Demote to
 * landmark* create the child first (its own `create_sub_area` / `create_landmark` row), then merge the
 * orphan into the parent with the fold recorded on the merge row (`metadata.fold`). The toast's
 * *Undo* is the merge row's, so the inverse is the unmerge as built; its first transaction asks this
 * first, before it restores the bodies:
 *
 * - **The child stands as created** — still there, not removed, and no row on it since its own
 *   `create_sub_area` / `create_landmark` (a rename, a redraw, a move, a removal, a restore each write
 *   one): it is removed through its creation's own inverse — `BODY_UNDO_HANDLERS`' handler for that
 *   row, so a bay's removal brings back the landmarks its creation retired (D202), as the bay's own
 *   undo does. The rows it writes carry the unmerge's undo context, as every row the unmerge writes.
 * - **Edited or removed since**: left where it is, and returned for the unmerge's row to count
 *   (`unmerge.ts`' `leave`, its own rule for a row changed since). A child removed since leaves nothing
 *   to remove; it is counted all the same, so the receipt says the unmerge didn't take it.
 * - **A fold into a bay the lake already had** (D323, `existingBay`) created nothing: nothing to do.
 *
 * Then the unmerge runs as built: the orphan back on the map with its reports, and the task reopened
 * by the engine's one reopen (GR7, `withReopening`).
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import type { ModerationTargetType } from './audit';
import { BODY_UNDO_HANDLERS } from './undoHandlersBody';
import type { UndoWriters } from './undoTypes';

/**
 * What a fold records on its merge row (`metadata.fold`): what the orphan became, the child's id
 * (a `waterBodySubAreas` id for a bay, a `bodyLandmarks` id for a landmark) and the task it decided.
 * `existingBay` is a fold into a bay the lake already holds (D323): no child is created, and
 * `childId` names the bay folded into.
 */
export type FoldRecord = {
  as: 'bay' | 'landmark' | 'existingBay';
  childId: string;
  taskId: Id<'corpusTasks'>;
};

/** A child the unmerge left where it is, as its row counts it (`unmerge.ts`' `LeftKind`). */
export type FoldLeft = { kind: 'waterBodySubAreas' | 'bodyLandmarks'; id: string };

/** The fold a merge row records, or `null` for a merge that folded nothing. */
export function foldOf(mergeRow: Doc<'moderationActions'>): FoldRecord | null {
  const fold = (mergeRow.metadata as { fold?: FoldRecord } | undefined)?.fold;
  return fold !== undefined && typeof fold.childId === 'string' ? fold : null;
}

/** Where each kind of child lives, and the creation row that made it. */
const CHILD = {
  bay: { table: 'waterBodySubAreas', target: 'waterBodySubArea', created: 'create_sub_area' },
  landmark: { table: 'bodyLandmarks', target: 'bodyLandmark', created: 'create_landmark' },
} as const satisfies Record<
  'bay' | 'landmark',
  {
    table: FoldLeft['kind'];
    target: ModerationTargetType;
    created: 'create_sub_area' | 'create_landmark';
  }
>;

/**
 * No writer is reached from a child's creation undo (it removes a bay or a landmark): the engine's
 * person writers are refused here rather than faked, so a handler that ever needs one says so.
 */
const NO_WRITERS = new Proxy({} as UndoWriters, {
  get: (_target, name) => {
    throw new Error(
      `foldUndo: the child's undo asked for ${String(name)}, which a fold never needs`,
    );
  },
});

/**
 * Undo the fold `mergeRow` records, if it records one: the child removed through its creation's own
 * inverse when it stands as created, else left and returned for the unmerge's row to count. `null`:
 * nothing left (no fold, a fold into an existing bay, or the child removed here).
 */
export async function undoFold(
  ctx: MutationCtx,
  mergeRow: Doc<'moderationActions'>,
  opts: { actorId: Id<'profiles'>; unmergeId: Id<'moderationActions'> },
): Promise<FoldLeft | null> {
  const fold = foldOf(mergeRow);
  if (fold === null || fold.as === 'existingBay') return null;
  const child = CHILD[fold.as];
  const left: FoldLeft = { kind: child.table, id: fold.childId };
  const id = ctx.db.normalizeId(child.table, fold.childId);
  const row = id === null ? null : await ctx.db.get(id);
  if (row === null || row.removedAt !== undefined) return left;
  // Its newest row: the creation's own, or the write that changed it since.
  const newest = await ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) => q.eq('targetType', child.target).eq('targetId', fold.childId))
    .order('desc')
    .first();
  if (newest === null || newest.action !== child.created) return left;
  const actor = await ctx.db.get(opts.actorId);
  const handler = BODY_UNDO_HANDLERS[child.created];
  if (actor === null || handler === undefined) return left;
  await handler.run({
    ctx,
    actor,
    row: newest,
    reason: `Taken back with the merge it was made for`,
    writers: NO_WRITERS,
  });
  return null;
}
