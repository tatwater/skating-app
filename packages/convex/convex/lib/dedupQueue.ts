/**
 * **The dedup queue's one bound that outlived it** (B01-7b). The `/admin/water` queue read flagged
 * rows and folded them into cards (`listDedupCandidates`, `getDedupGroup`, `dismissDuplicates`, the
 * Overview's `console.corpusCounts` count); they retired with the page (GR11), and the Duplicates
 * lane decides a duplicate as a pair (`lib/corpusTaskKinds/pairs.ts`, D320). What stays is the size
 * a group of mutually flagged bodies is held to.
 */

/** The most bodies one duplicate group may hold: past it is a matcher bug, not a merge. */
export const DEDUP_GROUP_CAP = 6;

/**
 * **Flags put back in the order they stood** (B01-7b): an undo that restores a body's duplicate
 * candidates or their evidence keeps each entry where its snapshot had it, entries flagged since
 * after them in their own order — so an undo is the inverse of its decision to the entry, order
 * included, and a body's evidence reads unchanged (the pre-PR review: a moved entry is a re-key).
 */
export function inSnapshotOrder<T>(
  items: readonly T[],
  snapshot: readonly string[],
  keyOf: (item: T) => string,
): T[] {
  const at = new Map(snapshot.map((key, i) => [key, i]));
  return [...items].sort(
    (x, y) =>
      (at.get(keyOf(x)) ?? Number.MAX_SAFE_INTEGER) - (at.get(keyOf(y)) ?? Number.MAX_SAFE_INTEGER),
  );
}
