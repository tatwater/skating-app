/**
 * **Place names' rule** (B01-7c, GR23): the Corpus rule asked of a place name (`corpusPlaceNames`),
 * never of a task — no task row carries the lane. For a viewer and a place name, each of the lane's
 * verbs answers `null` (allowed) or the sentence its write refuses with, and every place-name write
 * asks the same function before it writes ({@link assertPlaceNameVerb}), as every Corpus write does.
 *
 * In order, the first that refuses answers:
 *
 * 1. the capability (`corpus.placeNames`, D217, in `requireCapability`'s words);
 * 2. the lock — a place name someone placed or dismissed (its own `decidedByUserId` / `decidedAt`,
 *    D283) refuses *Set lake*, *Dismiss* and *Set spellings* in the lock's words; *Reopen* asks the
 *    opposite: only a dismissed name reopens (a placed one is a landmark now — its landmark is the
 *    thing to change);
 * 3. the verb's own precondition, where the row alone can answer it: none today. What a write's
 *    argument names — the lake *Set lake* picks (listed, on the map), the spellings *Set spellings*
 *    sets (the landmark rules) — is checked by the write after the rule ({@link placeNameLakeRefusal},
 *    {@link placeNameSpellingsRefusal}): the read has no argument to check, as Name conflicts' *Pick*.
 *
 * The lock reads the decider's profile (one row) for a decided name; nothing else is read.
 */

import { decidedBySentence, normalizeLandmarkNames } from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import {
  CORPUS_LANE_VERBS,
  type CorpusCan,
  type CorpusLaneRung,
  type CorpusVerb,
  laneVerbRefusal,
  NOT_THIS_LANE,
  verbLane,
} from '../corpusRules';
import { isListed } from '../listing';

/** A place name decided with no decider on file (a row written by hand). */
export const PLACE_NAME_DECIDED = 'This name has already been decided.';
/** *Reopen* asked of a name still open. */
export const PLACE_NAME_STILL_OPEN = 'This name is still open.';
/** *Reopen* asked of a placed name: it is a landmark now. */
export const PLACE_NAME_PLACED =
  'This name is a landmark now. Change the landmark in the Body console instead.';
/** *Set lake* naming a lake that is gone, merged away or delisted. */
export const LAKE_NOT_LISTED = 'That lake isn’t on the map.';
/** *Set lake* naming the lake the name is already on. */
export const LAKE_ALREADY_SET = 'The name is already on that lake.';
/** *Set spellings* with a name the landmark rules refuse (empty, or too long). */
export const SPELLING_REFUSED = 'A name needs a spelling, and one short enough for a landmark.';
/** *Set spellings* that changes nothing. */
export const SPELLINGS_UNCHANGED = 'Those are the spellings it has.';

/** The lock's sentence for a decided name: who decided it, and how. */
async function placeNameLockRefusal(
  ctx: QueryCtx,
  row: Doc<'corpusPlaceNames'>,
): Promise<string | null> {
  if (row.status === 'open') return null;
  const by = row.decidedByUserId ? await ctx.db.get(row.decidedByUserId) : null;
  if (!by) return PLACE_NAME_DECIDED;
  return decidedBySentence(by.displayName, 'placeNames', row.status);
}

/** The place name's own refusals (rules 2–3), read once a name. */
async function placeNameRefusals(
  ctx: QueryCtx,
  row: Doc<'corpusPlaceNames'>,
): Promise<CorpusLaneRung> {
  const locked = await placeNameLockRefusal(ctx, row);
  return {
    refusal: (verb) => {
      if (verb === 'reopenPlaceName') {
        if (row.status === 'open') return PLACE_NAME_STILL_OPEN;
        if (row.status === 'placed') return PLACE_NAME_PLACED;
        return null;
      }
      return locked;
    },
  };
}

/**
 * The place name's `can`: each of Place names' verbs, `null` or the write's refusal, in the rule's
 * order.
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

/**
 * What *Set lake* is told of the lake it names, after the rule allowed the verb: `null`, or why not —
 * a lake gone, merged away or delisted, or the one the name is already on.
 */
export function placeNameLakeRefusal(
  row: Doc<'corpusPlaceNames'>,
  lake: Doc<'waterBodies'> | null,
): string | null {
  if (lake === null || !isListed(lake)) return LAKE_NOT_LISTED;
  if (row.waterBodyId === lake._id) return LAKE_ALREADY_SET;
  return null;
}

/**
 * What *Set spellings* is told of the name and spellings it sets, after the rule allowed the verb:
 * the cleaned spellings (`normalizeLandmarkNames`, the landmark rules: trimmed, bounded, each once),
 * or why not — an empty or too-long name, or spellings that change nothing.
 */
export function placeNameSpellingsRefusal(
  row: Doc<'corpusPlaceNames'>,
  name: string,
  aliases: readonly string[],
): { names: { name: string; aliases: string[] } } | { refused: string } {
  const names = normalizeLandmarkNames(name, aliases);
  if (names === null) return { refused: SPELLING_REFUSED };
  if (
    names.name === row.name &&
    names.aliases.length === row.aliases.length &&
    names.aliases.every((a, i) => a === row.aliases[i])
  ) {
    return { refused: SPELLINGS_UNCHANGED };
  }
  return { names };
}
