/**
 * **The Chord re-fits lane's rung** (B01-7c, D324): rule 4 of `lib/corpusRules` for a re-fit task —
 * what each review offers (GR22: a `kept` review *Take the re-fit* or *Keep as drawn*; a `refitted`
 * one *Keep the re-fit* only, its drawing never offered back, D10; a stale mouth *Keep the re-clipped
 * outline*; a review with no side row *Keep as it is*), the bay removed or redrawn since, and the side
 * row present for *Take the re-fit*.
 *
 * PLACEHOLDER (S6, B01-7c): the seams' stub — every verb refused (*This lane’s decisions aren’t built
 * yet.*) until S6 writes the rung; the writer files no re-fit task before then.
 */

import type { CorpusLaneRungOf } from '../corpusRules';

/** What every Chord re-fits verb is told until the rung is written. */
const NOT_BUILT = 'This lane’s decisions aren’t built yet.';

/** The Chord re-fits lane's rung. PLACEHOLDER (S6, B01-7c): refuses every verb. */
export const refitsRung: CorpusLaneRungOf = async () => ({ refusal: () => NOT_BUILT });
