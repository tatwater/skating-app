/**
 * **The pair kind: a body's live pairs, as the writer files them** (B01-7b, D320, GR1–GR2). A pair is
 * two bodies that may be one: keyed `dup:<lesser id>:<greater id>`, filed under the lesser
 * (`waterBodyId`) with the greater as `pairedWaterBodyId`. It is live while both bodies are live,
 * either lists the other in `duplicateCandidateIds`, and neither is a skater's drawing still in
 * review (that pair is the Inbox's, D289). A group of three is its pairs.
 *
 * PLACEHOLDER (S4, B01-7b): the seams' stub. `pairKeyOf` is final (the key's shape is the contract);
 * `pairsOfBody` throws until S4 writes it. It imports no function module (`importCycles.test.ts`).
 */

import type { CorpusTaskFacet } from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';

/** One live pair of a body, as the writer files its task. */
export type PairPlan = {
  /** `dup:<lesser id>:<greater id>`. */
  key: string;
  /** The lesser id: the task's `waterBodyId`. */
  lo: Id<'waterBodies'>;
  /** The greater id: the task's `pairedWaterBodyId`. */
  hi: Id<'waterBodies'>;
  facet: CorpusTaskFacet<'duplicates'>;
  rankKey: number;
};

/** A pair's key: the two ids in order, so either body names the same task. */
export function pairKeyOf(a: Id<'waterBodies'>, b: Id<'waterBodies'>): string {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return `dup:${lo}:${hi}`;
}

/**
 * The body's live pairs, as the writer files them: `{ key, lo, hi, facet, rankKey }`. Reads each
 * partner once. PLACEHOLDER (S4, B01-7b): throws until S4 writes it.
 */
export async function pairsOfBody(_ctx: QueryCtx, _body: Doc<'waterBodies'>): Promise<PairPlan[]> {
  throw new Error('PLACEHOLDER (S4, B01-7b): pairsOfBody is not written yet');
}
