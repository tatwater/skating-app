/**
 * **Place names' rule** (B01-7c, GR23): the Corpus rule asked of a place name (`corpusPlaceNames`),
 * never of a task — no task row carries the lane. For a viewer and a place name, each of the lane's
 * verbs answers `null` (allowed) or the sentence its write refuses with, and every place-name write
 * asks the same function before it writes ({@link assertPlaceNameVerb}), as every Corpus write does.
 *
 * In order, the first that refuses answers: the capability (`corpus.placeNames`, D217, in
 * `requireCapability`'s words); the lock — a place name someone placed or dismissed (its own
 * `decidedByUserId` / `decidedAt`, D283; *Reopen* asks the opposite); then the verb's own
 * precondition — *Set lake* on a lake that isn't listed, *Set spellings* on a spelling the landmark
 * rules refuse.
 *
 * PLACEHOLDER (S7, B01-7c): the seams' stub — the capability is asked as the rule asks it, then every
 * verb is refused (*This lane’s decisions aren’t built yet.*) until S7 writes the rule.
 */

import { ConvexError } from 'convex/values';
import type { Doc } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import {
  CORPUS_LANE_VERBS,
  type CorpusCan,
  type CorpusVerb,
  laneVerbRefusal,
  NOT_THIS_LANE,
  verbLane,
} from '../corpusRules';

/** What every Place names verb is told until the rule is written. */
const NOT_BUILT = 'This lane’s decisions aren’t built yet.';

/** The place name's own refusals (rules 2–4). PLACEHOLDER (S7, B01-7c): every verb refused. */
async function placeNameRefusals(
  _ctx: QueryCtx,
  _row: Doc<'corpusPlaceNames'>,
): Promise<{ refusal: (verb: CorpusVerb) => string | null }> {
  return { refusal: () => NOT_BUILT };
}

/**
 * The place name's `can`: each of Place names' verbs, `null` or the write's refusal, in the rule's
 * order. PLACEHOLDER (S7, B01-7c): the capability, then refused.
 */
export async function placeNameCan(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  row: Doc<'corpusPlaceNames'>,
): Promise<CorpusCan> {
  const rest = await placeNameRefusals(ctx, row);
  const can: CorpusCan = {};
  for (const verb of CORPUS_LANE_VERBS.placeNames) can[verb] = laneVerbRefusal(viewer, rest, verb);
  return can;
}

/** The rule's answer for one verb, drawn or not: another lane's verb first, then {@link placeNameCan}'s. */
export async function placeNameVerbRefusal(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  row: Doc<'corpusPlaceNames'>,
  verb: CorpusVerb,
): Promise<string | null> {
  const lane = verbLane(verb);
  if (lane !== 'placeNames') return NOT_THIS_LANE[lane];
  return laneVerbRefusal(viewer, await placeNameRefusals(ctx, row), verb);
}

/** The write's side: refuse `verb` on the place name in the rule's words (a `ConvexError`, for a toast). */
export async function assertPlaceNameVerb(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  row: Doc<'corpusPlaceNames'>,
  verb: CorpusVerb,
): Promise<void> {
  const refused = await placeNameVerbRefusal(ctx, viewer, row, verb);
  if (refused !== null) throw new ConvexError(refused);
}
