/**
 * **The Duplicates lane's rung** (B01-7b, D320): rule 4 of `lib/corpusRules` for a pair or a solo
 * duplicate task — *Keep A* / *Keep B* each asked as the merge asks it (`mergePairRefusal` both ways,
 * `assertMergeFits`' facts), *Not duplicates* only on a pair, *Looks right* on a solo or a *Catalog
 * twice* task, the pair's partner gone, a pending drawing among them.
 *
 * PLACEHOLDER (S4, B01-7b): the seams' stub — every verb refused (*This lane’s decisions aren’t built yet.*)
 * until S4 writes the rung; the writer files no Duplicates task before then.
 */

import type { CorpusLaneRungOf } from '../corpusRules';

/** What every Duplicates verb is told until the rung is written. */
const NOT_BUILT = 'This lane’s decisions aren’t built yet.';

/** The Duplicates lane's rung. PLACEHOLDER (S4, B01-7b): refuses every verb. */
export const duplicatesRung: CorpusLaneRungOf = async () => ({ refusal: () => NOT_BUILT });
