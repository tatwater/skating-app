/**
 * **The frame of an Orphan bays verb that names its own target** (B01-7b): rules 1–3 of
 * `lib/corpusRules`, apart from the lane's rung. Its own file because it reads `lib/corpusRules`'
 * maps, and `lib/corpusRules/bays.ts` — which `lib/corpusRules` imports — may not import them back
 * (`importCycles.test.ts`).
 */

import type { Doc } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { NOT_THIS_LANE, verbCapabilities } from '../corpusRules';
import { goneBecause, TASK_LEFT, taskLockRefusal } from '../corpusTasks';
import { capabilityRefusal } from '../inboxRules';

/**
 * Rules 1–3 of `lib/corpusRules` for an Orphan bays verb that names its own target (a parent, or the
 * bay folded into): another lane's task first, then each capability the verb needs (the first
 * missing named), the lock, and the bay gone — in the rule's own order and words, without the rung,
 * which answers for the *suggested* parent and not the one the write names. The write and
 * `bayParents` ask this, then the whole rule for the target.
 */
export async function bayVerbFrameRefusal(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  bay: Doc<'waterBodies'> | null,
  verb: 'makeBay' | 'bayToLandmark' | 'foldIntoBay',
): Promise<string | null> {
  if (task.lane !== 'orphanBays') return NOT_THIS_LANE.orphanBays;
  for (const capability of verbCapabilities(verb)) {
    const refused = capabilityRefusal(viewer, capability);
    if (refused !== null) return refused;
  }
  const locked = await taskLockRefusal(ctx, task);
  if (locked !== null) return locked;
  const gone = goneBecause(bay);
  return gone === null ? null : TASK_LEFT[gone];
}
