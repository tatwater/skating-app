/**
 * **The Promotion candidates lane's rung** (B01-7d, board 4.9, GR45): rule 4 of `lib/corpusRules` for a
 * candidate task — the pin gone, hidden, merged away or promoted since the opening (by its own
 * promotion, or its pattern's: GR37). *Leave hidden* takes no reason (it takes nothing away);
 * *Promote* takes one. Every verb takes `corpus.preIce`.
 *
 * PLACEHOLDER (S8, B01-7d): the seams' stub — every verb refused (*This lane’s decisions aren’t built
 * yet.*) until S8 writes the rung; no pass task is filed before then.
 */

import { PASS_NOT_BUILT } from '@skating/core';
import type { CorpusLaneRungOf } from '../corpusRules';

/** The Promotion candidates lane's rung. PLACEHOLDER (S8, B01-7d): refuses every verb. */
export const promotionRung: CorpusLaneRungOf = async () => ({ refusal: () => PASS_NOT_BUILT });
