/**
 * **The Duplicates lane's decisions** (B01-7b, D320): one mutation, the rule first (`lib/corpusRules`,
 * the one `corpusTasks`' `can` asks), nothing refused after the first audit row (D270).
 *
 * - `keepA` / `keepB`: the merge as built (`mergePairRefusal`, `assertMergeFits`, `mergeBodyInto` with
 *   `decides`), then `settlePair` — `merged`; undone by the unmerge (`corpus.duplicates`).
 * - `notDuplicates`: both flags cleared through `clearDuplicateFlag` with `prev` recorded,
 *   `dismiss_duplicate`, then `settlePair` — `dismissed`; undone by `redup_bodies`.
 * - `looksRight`: a solo or a *Catalog twice* task settled as 7a's *Keep* is
 *   (`settle_review_reason`, `corpus.intake`).
 *
 * PLACEHOLDER (S4, B01-7b): the seams' stub — gated as the rule gates it, then refused in words
 * until S4 writes it; the writer files no Duplicates task before then.
 */

import { ConvexError, v } from 'convex/values';
import { mutation } from './_generated/server';
import { requireCapability } from './lib/auth';
import type { CorpusDecisionResult } from './lib/decisionResult';
import { literals } from './lib/validators';

/** What a stub write answers until its lane's builder writes it. */
const NOT_BUILT = 'This lane’s decisions aren’t built yet.';

/** The Duplicates lane's verbs, as `decideDuplicate` takes them. */
export const DUPLICATE_VERBS = ['keepA', 'keepB', 'notDuplicates', 'looksRight'] as const;

/**
 * Decide a Duplicates task. PLACEHOLDER (S4, B01-7b): gated on the verb's capability, then refused.
 */
export const decideDuplicate = mutation({
  args: {
    taskId: v.id('corpusTasks'),
    verb: literals(DUPLICATE_VERBS),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { verb }): Promise<CorpusDecisionResult> => {
    if (verb === 'looksRight') await requireCapability(ctx, 'corpus.intake');
    else await requireCapability(ctx, 'corpus.duplicates');
    throw new ConvexError(NOT_BUILT);
  },
});
