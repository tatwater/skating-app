/**
 * **The Duplicates lane's rows and items** (B01-7b, D320), behind `lib/corpusTaskViews.ts`' switch: a
 * pair (A, the task's body; B, its paired body), a solo `duplicate-candidate` (no live partner: *Looks
 * right* only), or a *Catalog twice* (`same-source-duplicate`: what the merge folded in). A row reads
 * the partner's library row, never its body — a partner can be a large lake (GR5); only the item
 * reads both bodies.
 *
 * PLACEHOLDER (S4, B01-7b): the seams' stub. The shapes are the contract's (`PairSide` and the two
 * facts types); the builders throw until S4 writes them — the writer files no Duplicates task before
 * then, so nothing reaches them.
 */

import type { ClaimSource, DedupReason, PairField, WaterBodyClass } from '@skating/core';
import type { Id } from '../../_generated/dataModel';
import type { AttachedView, LaneViewContext } from './shared';

/** One side of a pair, as a row draws it: the body's (A) or its partner's library row (B). */
export type PairSide = {
  id: Id<'waterBodies'>;
  name: string;
  place: string;
  cls: WaterBodyClass;
  acres: number | null;
  source: ClaimSource | 'user';
  externalId: string;
  /** The library row's report count. */
  reports: { count: number; capped: boolean };
};

/** A Duplicates row's own facts (the frame adds the task, the body, `can` and the lock). */
export type DuplicatesRowFacts = {
  lane: 'duplicates';
  shape: 'pair' | 'solo' | 'sameSource';
  a: PairSide;
  /** `null`: a solo or a *Catalog twice* task. */
  b: PairSide | null;
  /** The overlap (IoU, 0–1) as the flag measured it (`dedupEvidence`); `null` where none did. */
  overlap: number | null;
  /** Core's `pairDifferences`, in board order. */
  differs: PairField[];
};

/** A Duplicates item's own facts: the row's, and what its inspector adds. */
export type DuplicatesItemFacts = DuplicatesRowFacts & {
  /** *Why they are one body*: the stored reason and core's `pairWhy` words. */
  why: { reason: DedupReason | null; words: string };
  /** *Side by side*: each compared field, both sides' words, and whether they differ. */
  sideBySide: { field: PairField; a: string; b: string; differs: boolean }[];
  /** *Kept either way*, from the merge's own rule (`mergedModeratorLists`). */
  keptEitherWay: string[];
  /** *Catalog twice*: what the merge folded in; `null` before the campaign that records it. */
  absorbed: { source: ClaimSource; externalId: string; acres: number | null }[] | null;
  /** What is attached to B (A's is the item's own `attached`); `null` without a partner. */
  attachedB: AttachedView | null;
};

/** A Duplicates row. PLACEHOLDER (S4, B01-7b): throws until S4 writes it. */
export async function duplicatesRowOf(_view: LaneViewContext): Promise<DuplicatesRowFacts> {
  throw new Error('PLACEHOLDER (S4, B01-7b): the Duplicates row is not written yet');
}

/** A Duplicates item. PLACEHOLDER (S4, B01-7b): throws until S4 writes it. */
export async function duplicatesItemOf(_view: LaneViewContext): Promise<DuplicatesItemFacts> {
  throw new Error('PLACEHOLDER (S4, B01-7b): the Duplicates item is not written yet');
}
