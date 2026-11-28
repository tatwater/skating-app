/**
 * **The Orphan bays lane's rung** (B01-7b, D321, D322): rule 4 of `lib/corpusRules` for an orphan bay
 * — *Make a bay of …* and *Demote to landmark* answered for the suggested parent (listed, not merged,
 * not itself a bay, larger than the bay, the clip keeping at least a quarter of it, the merge's own
 * refusals), *Not a bay* always offered. `foldIntoBay` (the fold into an existing bay, D323) is drawn only
 * where the lake already holds a bay overlapping the clip or of the same name.
 *
 * PLACEHOLDER (S5, B01-7b): the seams' stub — every verb refused (*This lane’s decisions aren’t built yet.*),
 * and the fold not drawn, until S5 writes the rung; the writer files no Orphan bays task before then.
 */

import type { CorpusLaneRungOf } from '../corpusRules';

/** What every Orphan bays verb is told until the rung is written. */
const NOT_BUILT = 'This lane’s decisions aren’t built yet.';

/** The Orphan bays lane's rung. PLACEHOLDER (S5, B01-7b): refuses every verb; the fold not drawn. */
export const baysRung: CorpusLaneRungOf = async () => ({
  refusal: () => NOT_BUILT,
  offers: (verb) => verb !== 'foldIntoBay',
});
