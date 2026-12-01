/**
 * **What a task's lever was first drawn on** (Co38, Co40) — the value the body showed (its name or
 * class), the task's evidence (`item.evidence`: what its settle would record, D306) and the pick the
 * inspector opened on by itself. The Names and Classes inspectors hold it from the moment a task is
 * drawn (or reopened) until the person picks, and draw no lever while the task has moved under it, so
 * ⏎ never lands a decision on what they didn't see: a rename or reclass (`'value'`), new catalog
 * evidence, or a load that moved the default lever (a mention load making another spelling
 * *Suggested*: `'refreshed'`). A pick the person made holds through a moved default, never through
 * moved evidence. Pure.
 */

export type DrawnOn<V> = {
  /** The body's name or class as shown. */
  value: V;
  /** The task's evidence as the item served it (`null` for a lane that settles none). */
  evidence: string | null;
  /** The pick the inspector opened on by itself (`defaultPick`), or `null`. */
  opensOn: V | null;
};

/** How the task moved under its lever, or `null`. `picked`: the person chose a pick since. */
export function movedUnder<V>(
  drawn: DrawnOn<V>,
  now: DrawnOn<V>,
  picked: boolean,
): 'value' | 'refreshed' | null {
  if (drawn.value !== now.value) return 'value';
  if (drawn.evidence !== now.evidence) return 'refreshed';
  if (!picked && drawn.opensOn !== now.opensOn) return 'refreshed';
  return null;
}

/** The note a refreshed task draws in place of its lever (relaxed, human; never inline refusal). */
export const REFRESHED_PICK_AGAIN = 'This task has new information. Pick again.';
