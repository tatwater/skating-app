/**
 * **The Recurrence lane's rung** (B01-7d, board 4.8, GR45): rule 4 of `lib/corpusRules` for a pattern
 * task — the pattern gone (a recompute dropped it), merged, suppressed, promoted or stale since the
 * opening; *Promote* refused on a suppressed or stale pattern (`promoteFromRecurrence` once promoted a
 * suppressed one, the interrogation's item 13). `offers` hides *Unsuppress* on every task row: it is
 * drawn on the Suppressed tab's pattern rows alone ({@link patternCan}). Every verb takes
 * `corpus.preIce`.
 *
 * PLACEHOLDER (S8, B01-7d): the seams' stub — every verb refused (*This lane’s decisions aren’t built
 * yet.*) until S8 writes the rung; no pass task is filed before then.
 */

import { PASS_NOT_BUILT } from '@skating/core';
import type { Doc } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import type { CorpusCan, CorpusLaneRungOf } from '../corpusRules';

/** The Recurrence lane's rung. PLACEHOLDER (S8, B01-7d): refuses every verb; never offers *Unsuppress*. */
export const recurrenceRung: CorpusLaneRungOf = async () => ({
  refusal: () => PASS_NOT_BUILT,
  offers: (verb) => verb !== 'unsuppressPattern',
});

/**
 * **A read-only tab's pattern row's `can`** (GR40): *Unsuppress* on a suppressed pattern (through the
 * existing mutation; reopening its task when it is in this season's pass), nothing elsewhere — a
 * promoted row opens its feature instead. The capability first, as every Corpus rule asks.
 *
 * PLACEHOLDER (S8, B01-7d): throws until S8 writes it; the read-only tabs' page throws before then.
 */
export async function patternCan(
  _ctx: QueryCtx,
  _viewer: Doc<'profiles'>,
  _row: Doc<'hazardRecurrence'>,
): Promise<CorpusCan> {
  throw new Error('PLACEHOLDER (S8, B01-7d): a pattern row’s can is not written yet');
}
