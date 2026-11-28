/**
 * **A fold's undo, inside the unmerge** (B01-7b, D321, GR8). *Make a bay of …* and *Demote to
 * landmark* create the child first (its own `create_sub_area` / `create_landmark` row), then merge the
 * orphan into the parent with the fold recorded on the merge row (`metadata.fold`). The toast's
 * *Undo* is the merge row's, so the inverse is the unmerge as built; its first transaction asks this
 * first: the child is removed through its own inverse when it stands as created, and left — counted
 * on the unmerge's row, the unmerge's own rule — when it was edited or removed since.
 *
 * PLACEHOLDER (S5, B01-7b): the seams' stub, returning at once. `FoldRecord` is final (the merge row
 * carries it); `undoFold` is S5's to write.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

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

/**
 * Undo the fold `mergeRow` records, if it records one: the child removed when it stands as created,
 * else left and returned for the unmerge's row to count. `null`: nothing left (no fold, the child
 * removed, or nothing to remove). PLACEHOLDER (S5, B01-7b): returns `null` at once.
 */
export async function undoFold(
  _ctx: MutationCtx,
  _mergeRow: Doc<'moderationActions'>,
  _opts: { actorId: Id<'profiles'>; unmergeId: Id<'moderationActions'> },
): Promise<FoldLeft | null> {
  return null;
}
