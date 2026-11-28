/**
 * **The Corpus tasks' vocabulary** (B01-7): the lanes, kinds, statuses, decisions and facets a stored
 * task row (`corpusTasks`) can carry. The schema and both sides import it, so a lane can't be one
 * thing on the server and another on the page.
 *
 * B01-7a built two lanes, Name conflicts and Class conflicts; B01-7b adds Duplicates and Orphan bays
 * (D320–D322). **Contested as water is left out on purpose, not reserved** (D307, and 7b's ruling
 * that its builder widens core itself as its own first commit): every map keyed by `CorpusTaskLane`
 * is exhaustive, so a reserved id would be a dead entry each had to fill with a placeholder. That
 * commit adds `contested` and its facets, `'class-dissent': 'contested'`, the `dormant` and
 * `removed` decisions, and the type checker then names every map that needs its entry (a widening;
 * the schema follows by import).
 */

import type { ReviewReason } from './confidence';

/** The task lanes built so far. 7b–7d widen the union with theirs (a widening; the schema follows). */
export const CORPUS_TASK_LANES = [
  'duplicates',
  'nameConflicts',
  'classConflicts',
  'orphanBays',
] as const;
export type CorpusTaskLane = (typeof CORPUS_TASK_LANES)[number];

/**
 * What one task is: `reason`, one intake reason on one body (7a); `pair`, two bodies that may be one
 * (B01-7b, D320) — keyed by both, filed under the lesser id with the greater as its paired body.
 */
export const CORPUS_TASK_KINDS = ['reason', 'pair'] as const;
export type CorpusTaskKind = (typeof CORPUS_TASK_KINDS)[number];

/** `decided`: a person decided it. `left`: the question went away (no person, no tab). */
export const CORPUS_TASK_STATUSES = ['open', 'decided', 'left'] as const;
export type CorpusTaskStatus = (typeof CORPUS_TASK_STATUSES)[number];

/**
 * What a person decided. B01-7b adds a pair's two ends (`merged`: one body kept, the other merged
 * into it; `dismissed`: *Not duplicates*) and an orphan bay's folds (`made_bay`, `made_landmark`,
 * D321), and `folded`: an orphan bay folded into a bay its lake already holds (D323). The Contested
 * lane adds `dormant` and `removed` (D307).
 */
export const CORPUS_TASK_DECISIONS = [
  'kept',
  'renamed',
  'reclassed',
  'merged',
  'dismissed',
  'made_bay',
  'made_landmark',
  'folded',
] as const;
export type CorpusTaskDecision = (typeof CORPUS_TASK_DECISIONS)[number];

/**
 * Why a task left with no decision: a campaign stopped asserting the reason, the body was merged
 * away, removed, or deleted outright by a duplicate resolution.
 */
export const CORPUS_TASK_LEFT_REASONS = ['notAsserted', 'merged', 'removed', 'deleted'] as const;
export type CorpusTaskLeftReason = (typeof CORPUS_TASK_LEFT_REASONS)[number];

/**
 * The lane each filed intake reason sits in. One lane per reason; a lane may hold more than one
 * reason (Duplicates holds both duplicate reasons: an overlap a pair task asks about, and a catalog's
 * own twin, *Catalog twice*). `class-dissent` is the Contested lane's, when it lands (D307).
 */
export const CORPUS_REASON_LANE = {
  'name-conflict': 'nameConflicts',
  'class-conflict': 'classConflicts',
  'duplicate-candidate': 'duplicates',
  'same-source-duplicate': 'duplicates',
  'bay-without-parent': 'orphanBays',
} as const satisfies Partial<Record<ReviewReason, CorpusTaskLane>>;

/** The facet of a task whose facts aren't stored yet. */
export const CORPUS_NOT_RECORDED = 'notRecorded';

/**
 * Each lane's facets, in the board's tab order after *All*. `notRecorded` holds a task whose facts
 * aren't stored yet (no class claims; an orphan bay whose holders aren't measured yet): it reads
 * under *All* only, never as a tab.
 */
export const CORPUS_TASK_FACETS = {
  duplicates: ['nearCertain', 'suspected', 'catalogTwice'],
  nameConflicts: ['different', 'oneLetter', 'qualifier'],
  classConflicts: ['wetlandOrLake', 'otherPairs', CORPUS_NOT_RECORDED],
  orphanBays: ['partlyInside', 'outsideEverything', CORPUS_NOT_RECORDED],
} as const satisfies Record<CorpusTaskLane, readonly string[]>;
export type CorpusTaskFacet<L extends CorpusTaskLane = CorpusTaskLane> =
  (typeof CORPUS_TASK_FACETS)[L][number];

/** A list page's rows, unless the caller asks for fewer. */
export const CORPUS_PAGE_SIZE = 50;
