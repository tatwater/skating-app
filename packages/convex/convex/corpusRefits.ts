/**
 * **The Chord re-fits lane's decision** (B01-7c, D324): `settleRefit`, one mutation — the rule first
 * (`lib/corpusRules`, the one `corpusTasks`' `can` asks: capability `body.shape`; the lock; the bay
 * removed or redrawn since; the side row present for `take: 'refit'`), then the bay's snapshot
 * (`auditSnapshots`: outline, mouth, review, stale note, `refitSettled`), then the write through
 * `rederiveSubArea`, `settle_refit`, and `decideTask` — nothing refused after the first audit row
 * (D270). What each review offers (GR22):
 *
 * - `refit` — *Take the re-fit* on a `kept` review: the stored re-fit and the current mouth —
 *   `refit_taken`.
 * - `drawn` — *Keep as drawn* on a `kept` review: the drawn side put back, `refitSettled` stamped so the
 *   bay holds until its lake's shore moves again (GR21) — `kept_as_drawn`.
 * - `reclip` — *Keep the re-clipped outline* on a stale mouth: the mouth dropped, the bay free-drawn —
 *   `reclip_kept`. (*Keep the re-fit* on a `refitted` review is confirm-only: also `refit_taken`.)
 * - `asIs` — *Keep as it is* on a review with no side row: the review cleared — `kept_as_drawn`.
 *
 * Its undo puts the snapshot back through `rederiveSubArea` and the review back, and the undo
 * engine's adoption reopens the task (GR7).
 *
 * PLACEHOLDER (S6, B01-7c): the seams' stub — gated as the rule gates it, then refused in words until
 * S6 writes it; the writer files no re-fit task before then.
 */

import { ConvexError, v } from 'convex/values';
import { mutation } from './_generated/server';
import { requireCapability } from './lib/auth';
import type { CorpusDecisionResult } from './lib/decisionResult';
import { literals } from './lib/validators';

/** What a stub write answers until its lane's builder writes it. */
const NOT_BUILT = 'This lane’s decisions aren’t built yet.';

/**
 * What `settleRefit` takes (GR22): the re-fit, the drawing, the re-clip, or the bay as it is. The verbs
 * the page draws (`takeRefit`, `keepAsDrawn`, `keepRefit`, `keepReclip`, `keepAsIs`) each send one.
 */
export const REFIT_TAKES = ['refit', 'drawn', 'reclip', 'asIs'] as const;

/** Settle a re-fit task. PLACEHOLDER (S6, B01-7c): gated on `body.shape`, then refused. */
export const settleRefit = mutation({
  args: { taskId: v.id('corpusTasks'), take: literals(REFIT_TAKES) },
  handler: async (ctx): Promise<CorpusDecisionResult> => {
    await requireCapability(ctx, 'body.shape');
    throw new ConvexError(NOT_BUILT);
  },
});
