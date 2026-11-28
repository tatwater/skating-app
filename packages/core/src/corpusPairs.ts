/**
 * **Two bodies that may be one: why they were flagged, and what differs between them** (B01-7b,
 * D320) — the Duplicates lane's words and comparisons, shared by the server's rows and items and
 * the page.
 *
 * PLACEHOLDER (S4, B01-7b): the seams' stubs. `DEDUP_REASONS` is final (the schema stores it);
 * `PAIR_FIELDS` is a first list from board 4.1 (*Name*, *Source*, *External id*, *Place*, *Acres*, and
 * the rows' *States*, *Class*, *Outline*), which S4 settles with `pairDifferences`; the two functions
 * throw until S4 writes them. Nothing here says or implies anything about the ice (D3): a pair is a
 * question about the record, never about conditions.
 */

import type { BBox } from './geometry';

/**
 * What flagged a pair, stored per partner beside `duplicateCandidateIds` (`dedupEvidence`, GR4):
 * a skater's drawing over a body we carry (D36's match-on-create), two records sharing a catalog id
 * (`importCanonical`), the A07a reconciliation, or the merge's own overlap sweep (with its IoU).
 */
export const DEDUP_REASONS = [
  'create-overlap',
  'catalog-id',
  'reconciliation',
  'import-overlap',
] as const;
export type DedupReason = (typeof DEDUP_REASONS)[number];

/**
 * The fields a pair is compared on, in board order (*Side by side*, and the row's *What differs*).
 * PLACEHOLDER (S4, B01-7b): a first list; S4 settles it with `pairDifferences`.
 */
export const PAIR_FIELDS = [
  'name',
  'source',
  'externalId',
  'place',
  'states',
  'cls',
  'acres',
  'outline',
] as const;
export type PairField = (typeof PAIR_FIELDS)[number];

/**
 * One side of a pair as the comparison reads it: the stored facts, never the outline itself
 * (`bbox` and the area stand for it). PLACEHOLDER (S4, B01-7b): S4 may widen it.
 */
export type PairFacts = {
  name: string;
  type: string;
  source: string;
  externalId?: string;
  /** The row's place ("Littleton, NH"); `''` with none on file. */
  place?: string;
  states?: readonly string[];
  surfaceAreaSqM?: number;
  bbox?: BBox;
};

/** What a pair's flag recorded (`dedupEvidence`), as the words read it; `null` where nothing did. */
export type PairEvidence = { reason: DedupReason | null; iou: number | null };

/**
 * The fields on which `a` and `b` differ, in {@link PAIR_FIELDS} order.
 * PLACEHOLDER (S4, B01-7b): throws until S4 writes it.
 */
export function pairDifferences(_a: PairFacts, _b: PairFacts): PairField[] {
  throw new Error('PLACEHOLDER (S4, B01-7b): pairDifferences is not written yet');
}

/**
 * *Why they are one body*: the stored reason, the overlap and the names, in words (invented, for the
 * copy pass). PLACEHOLDER (S4, B01-7b): throws until S4 writes it.
 */
export function pairWhy(_evidence: PairEvidence, _a: PairFacts, _b: PairFacts): string {
  throw new Error('PLACEHOLDER (S4, B01-7b): pairWhy is not written yet');
}
