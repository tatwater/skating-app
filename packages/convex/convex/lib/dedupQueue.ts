/**
 * **The dedup queue's one bound that outlived it** (B01-7b). The `/admin/water` queue read flagged
 * rows and folded them into cards (`listDedupCandidates`, `getDedupGroup`, `dismissDuplicates`, the
 * Overview's `console.corpusCounts` count); they retired with the page (GR11), and the Duplicates
 * lane decides a duplicate as a pair (`lib/corpusTaskKinds/pairs.ts`, D320). What stays is the size
 * a group of mutually flagged bodies is held to.
 */

/** The most bodies one duplicate group may hold: past it is a matcher bug, not a merge. */
export const DEDUP_GROUP_CAP = 6;
