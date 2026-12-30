/**
 * Two hazards folded into one row — layer 4 of D80 (A05c). A moderator's to undo and to do again; the
 * app no longer does it by itself.
 *
 * It once did: a pin whose drawing shared half its area with another's was folded into it as it was
 * posted, with nobody asked. That counted whoever posted it as having seen the other skater's hazard,
 * which they never said, so it stopped. The merges made then stay as they were made, and what follows
 * is what still reads them.
 *
 * **Built on D36's water-body merge pattern**: the loser is tombstoned rather than deleted, the chain is
 * resolved through a hop cap, and a moderator `unmerge` puts both pins back intact.
 *
 * **Confirmations are never re-pointed.** A confirmation is a named person's statement about a
 * *specific* pin (D65 names confirmers publicly), so rewriting its `hazardId` would edit that
 * statement. The chain is read *through* instead — the survivor's consensus counts the whole chain's
 * authors and confirmers, and every one of them stays attached to the pin they actually spoke about.
 *
 * A merge can never shrink the warned footprint (the survivor takes the union) and never pools
 * clearance votes, so a wrong one costs *a confusing pin*, not *unwarned ice*.
 */

/**
 * How much of two footprints had to be shared, as intersection-over-union, for the app to have folded
 * them together by itself, back when it did. Read by the console, to say what those merges were held to.
 */
export const AUTOMERGE_MIN_FOOTPRINT_IOU = 0.5;

/**
 * How many tombstones a survivor lookup will follow before giving up.
 *
 * Mirrors the water-body `resolveSurvivor` cap and exists for the same reason: a cycle written by a
 * bug must degrade into "we couldn't resolve this" rather than into a query that never returns. Three
 * is far past any real chain — a merge always points at a *survivor*, so chains longer than one hop
 * only appear when a survivor is later merged itself.
 */
export const MERGE_CHAIN_MAX_HOPS = 3;
