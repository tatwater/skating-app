/**
 * **The Orphan bays lane's rows and items, and `bayParents`' view** (B01-7b, D321, D322), behind
 * `lib/corpusTaskViews.ts`' switch: an orphan bay's best holder by share (`bayHolders`, measured in
 * Convex by a job), *Nothing we carry* where none holds any of it, and `notRecorded` until measured.
 *
 * PLACEHOLDER (S5, B01-7b): the seams' stub. The shapes are the contract's; the builders throw until
 * S5 writes them — the writer files no Orphan bays task before then, so nothing reaches them.
 */

import type { Id } from '../../_generated/dataModel';
import type { LaneViewContext } from './shared';

/** A body that holds some of the bay, by its share of the bay's area. */
export type BayHolderView = {
  id: Id<'waterBodies'>;
  name: string;
  /** The share of the bay's area inside it, 0–1 (core's `coveredFraction`). */
  share: number;
  /** How far off it lies where it holds none of it; `null` where it overlaps. */
  offMeters: number | null;
};

/** An Orphan bays row's own facts (the frame adds the task, the body, `can` and the lock). */
export type BaysRowFacts = {
  lane: 'orphanBays';
  /** The best holder; `null` where nothing we carry holds any of it, or not measured yet. */
  heldMostBy: BayHolderView | null;
  /** `false`: not measured yet (`notRecorded`), being measured. */
  measured: boolean;
};

/** An Orphan bays item's own facts: the row's, every holder, and the bay's own acres. */
export type BaysItemFacts = BaysRowFacts & {
  /** At most three, best first; `null` until measured. */
  holders: BayHolderView[] | null;
  outlineAcres: number;
};

/** `corpusBays.bayParents`: every body that could hold the bay, each answered as the write would. */
export type BayParentsView = {
  candidates: {
    id: Id<'waterBodies'>;
    name: string;
    acres: number | null;
    touching: boolean;
    share: number;
    keepsAcres: number;
    dropsAcres: number;
    reportsMoving: { count: number; capped: boolean };
    smallerThanBay: boolean;
    isBay: boolean;
    suggested: boolean;
    /** Each verb's refusal for this parent, or `null`: the write's own rule. */
    makeBay: string | null;
    bayToLandmark: string | null;
    /**
     * The fold's target (D323): the bay this parent already holds over the clip, or of the bay's
     * name — the fold's target — and the fold's refusal for it; both `null` where it holds none.
     */
    existingBay: { id: Id<'waterBodySubAreas'>; name: string } | null;
    foldIntoBay: string | null;
  }[];
  /** More candidates than the view names (at most twelve, by prominence). */
  capped: boolean;
};

/** An Orphan bays row. PLACEHOLDER (S5, B01-7b): throws until S5 writes it. */
export async function baysRowOf(_view: LaneViewContext): Promise<BaysRowFacts> {
  throw new Error('PLACEHOLDER (S5, B01-7b): the Orphan bays row is not written yet');
}

/** An Orphan bays item. PLACEHOLDER (S5, B01-7b): throws until S5 writes it. */
export async function baysItemOf(_view: LaneViewContext): Promise<BaysItemFacts> {
  throw new Error('PLACEHOLDER (S5, B01-7b): the Orphan bays item is not written yet');
}
