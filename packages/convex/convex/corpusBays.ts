/**
 * **The Orphan bays lane's read and decisions** (B01-7b, D321, D322): `bayParents` (every body that
 * could hold the bay, each answered as the write would), and three ways out, each one mutation with
 * the rule first and nothing refused after the first audit row (D270):
 *
 * - `makeBay`: the child bay created on the parent (clipped to its outline, the bay's name and
 *   aliases), then the orphan merged into the parent with the fold recorded — `made_bay`; undone by
 *   the unmerge, which removes the child first (`corpus.duplicates` and `body.shape`).
 * - `bayToLandmark`: the same with a landmark at the bay's interior point — `made_landmark`
 *   (`corpus.duplicates` and `body.places`).
 * - `notABay`: the class set (`setClassImpl`) — `reclassed` (`body.identity`).
 * - `foldIntoBay`: the orphan folded into a bay its lake already holds (D323), drawn only where the
 *   lake holds one overlapping the clip or of the same name: the merge alone, no new child, the
 *   orphan's reports re-filed under the existing bay — `folded` (`corpus.duplicates`).
 *
 * PLACEHOLDER (S5, B01-7b): the seams' stub — each gated as the rule gates it, then refused in words
 * until S5 writes it; the writer files no Orphan bays task before then.
 */

import { WATER_BODY_CLASSES } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { requireCapability } from './lib/auth';
import type { BayParentsView } from './lib/corpusViews/bays';
import type { CorpusDecisionResult } from './lib/decisionResult';
import { literals } from './lib/validators';

/** What a stub answers until its lane's builder writes it. */
const NOT_BUILT = 'This lane’s decisions aren’t built yet.';

/**
 * Every listed body in the bay's box grown by its diagonal, at most twelve by prominence, each
 * answered as `makeBay` and `bayToLandmark` would answer it. PLACEHOLDER (S5, B01-7b): refused.
 */
export const bayParents = query({
  args: { taskId: v.id('corpusTasks'), now: v.optional(v.number()) },
  handler: async (ctx): Promise<BayParentsView> => {
    await requireCapability(ctx, 'corpus.read');
    throw new ConvexError(NOT_BUILT);
  },
});

/** *Make a bay of …*. PLACEHOLDER (S5, B01-7b): gated on both capabilities, then refused. */
export const makeBay = mutation({
  args: { taskId: v.id('corpusTasks'), parentId: v.id('waterBodies') },
  handler: async (ctx): Promise<CorpusDecisionResult> => {
    await requireCapability(ctx, 'corpus.duplicates');
    await requireCapability(ctx, 'body.shape');
    throw new ConvexError(NOT_BUILT);
  },
});

/** *Demote to landmark*. PLACEHOLDER (S5, B01-7b): gated on both capabilities, then refused. */
export const bayToLandmark = mutation({
  args: { taskId: v.id('corpusTasks'), parentId: v.id('waterBodies') },
  handler: async (ctx): Promise<CorpusDecisionResult> => {
    await requireCapability(ctx, 'corpus.duplicates');
    await requireCapability(ctx, 'body.places');
    throw new ConvexError(NOT_BUILT);
  },
});

/** *Not a bay*: the class it is instead. PLACEHOLDER (S5, B01-7b): gated, then refused. */
export const notABay = mutation({
  args: { taskId: v.id('corpusTasks'), bodyClass: literals(WATER_BODY_CLASSES) },
  handler: async (ctx): Promise<CorpusDecisionResult> => {
    await requireCapability(ctx, 'body.identity');
    throw new ConvexError(NOT_BUILT);
  },
});

/**
 * *Fold into <lake>'s <bay>* (D323): the orphan merged into the lake that
 * already holds `subAreaId`, no new child. PLACEHOLDER (S5, B01-7b): gated, then refused.
 */
export const foldIntoBay = mutation({
  args: { taskId: v.id('corpusTasks'), subAreaId: v.id('waterBodySubAreas') },
  handler: async (ctx): Promise<CorpusDecisionResult> => {
    await requireCapability(ctx, 'corpus.duplicates');
    throw new ConvexError(NOT_BUILT);
  },
});
