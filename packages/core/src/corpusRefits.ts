/**
 * **A chord bay under re-fit review: its tab, its row's rings and its words** (B01-7c, D324) — shared
 * by the server's rows and items and the page.
 *
 * A campaign, merge or restore that moves a lake's shore re-derives each chord-drawn bay from its
 * mouth (`noteRederivation`): a re-fit that changed the bay a lot was **held back** (the drawing kept,
 * `mouthReview.outcome === 'kept'`); a drawing that no longer fit the lake was re-fitted **unseen**
 * (`refitted`), as was a bay whose mouth no longer derives (`mouthStale`, re-clipped plainly). The
 * words are invented, for the copy pass. Nothing here says or implies anything about the ice (D3): a
 * re-fit is a question about a bay's outline, never about conditions.
 *
 * PLACEHOLDER (S6, B01-7c): the seams' stub. {@link refitFacetOf} is GR17's rule as ruled; the ring
 * simplification and the words throw until S6 writes them — nothing files a re-fit task before then.
 */

/** What a bay's review is: the re-fit held back, the re-fit applied, or the mouth gone stale. */
export const REFIT_OUTCOMES = ['kept', 'refitted', 'stale'] as const;
export type RefitOutcome = (typeof REFIT_OUTCOMES)[number];

/** What re-derived the bay: a campaign's import, a lake merge, or a lake's restore (GR20). */
export const REFIT_CAUSES = ['campaign', 'merge', 'restore'] as const;
export type RefitCause = (typeof REFIT_CAUSES)[number];

/** The Chord re-fits lane's tabs (`CORPUS_TASK_FACETS.chordRefits`). */
export type RefitFacet = 'heldBack' | 'appliedUnseen';

/**
 * **A re-fit task's tab** (GR17): *held back* for a `kept` review (the campaign kept the drawing and
 * asks), *applied unseen* for a `refitted` one or a stale mouth (what the campaign did, no one
 * looking).
 */
export function refitFacetOf(outcome: RefitOutcome): RefitFacet {
  return outcome === 'kept' ? 'heldBack' : 'appliedUnseen';
}

/** The most points a row's thumbnail ring keeps (GR25): the lake's shore is never drawn there. */
export const REFIT_RING_MAX_POINTS = 200;

/** A ring as the row serves it: `[lng, lat]` pairs. */
export type RefitRing = [number, number][];

/**
 * **A ring simplified to at most `maxPoints`** (GR25), its shape kept for a thumbnail: closed when it
 * came closed, never fewer than a triangle. PLACEHOLDER (S6, B01-7c): throws until S6 writes it.
 */
export function simplifyRing(
  _ring: readonly (readonly [number, number])[],
  _maxPoints: number = REFIT_RING_MAX_POINTS,
): RefitRing {
  throw new Error('PLACEHOLDER (S6, B01-7c): simplifyRing is not written yet');
}

/** The facts a re-fit's words are read from, as the side table records them (GR20). */
export type RefitFacts = {
  outcome: RefitOutcome;
  /** The re-fit's area over the drawing's; `null` where not recorded. */
  areaRatio: number | null;
  /** The two outlines' intersection over union, 0–1; `null` where not recorded. */
  overlap: number | null;
  /** What re-derived it, and when; `null` where not recorded (a review with no side row). */
  cause: { kind: RefitCause; at: number; campaignId: string | null } | null;
};

/**
 * **The row's sub-line** — *The re-fit would be 1.7× the bay · after the 12 Oct campaign* — from the
 * recorded figures; a figure not recorded is left out, never guessed. Dates are the reader's, so the
 * cause's date is left to the page. PLACEHOLDER (S6, B01-7c): throws until S6 writes it.
 */
export function refitWords(_facts: RefitFacts): string {
  throw new Error('PLACEHOLDER (S6, B01-7c): refitWords is not written yet');
}
