/**
 * **Known features' rule** (B01-7d, GR44 — GR23's shape): the Corpus rule asked of a known feature
 * (`bodyFeatures`), never of a task — no task row carries the lane. For a viewer and a feature, each of
 * the lane's verbs answers `null` (allowed) or the sentence its write refuses with: the capability
 * (`corpus.preIce`), then *Demote* only on a feature on the map and *Reactivate* only on a demoted one,
 * refused whole when its pin or pattern has been promoted to another feature since (GR46, *"This
 * feature's pattern has been promoted again since; demote that one first."*). Every feature write asks
 * the same function before it writes, as every Corpus write does.
 *
 * PLACEHOLDER (S9, B01-7d): the seams' stub — throws until S9 writes the rule; the lane's reads throw
 * before then, so nothing asks it.
 */

import type { Doc } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import type { CorpusCan } from '../corpusRules';

/** A known feature's `can`. PLACEHOLDER (S9, B01-7d): throws until S9 writes it. */
export async function knownFeatureCan(
  _ctx: QueryCtx,
  _viewer: Doc<'profiles'>,
  _feature: Doc<'bodyFeatures'>,
): Promise<CorpusCan> {
  throw new Error('PLACEHOLDER (S9, B01-7d): a known feature’s can is not written yet');
}
