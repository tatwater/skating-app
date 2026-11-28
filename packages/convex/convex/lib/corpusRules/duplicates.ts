/**
 * **The Duplicates lane's rung** (B01-7b, D320): rule 4 of `lib/corpusRules` for a Duplicates task.
 *
 * - **A pair** (A, the task's body; B, its paired body) draws *Keep A*, *Keep B* and *Not
 *   duplicates*, never *Looks right*. Its partner read once: gone (merged away, removed, deleted) is
 *   the writer's `TASK_LEFT` sentence for every verb; a skater's drawing in review is the Inbox's
 *   (GR2, D289). *Keep A* asks the merge's own rule with A surviving (`mergePairRefusal`), *Keep B*
 *   with B surviving; the weight (`assertMergeFits`) is the write's alone, as the Inbox's *Merge*
 *   leaves it, so `can` stays cheap.
 * - **A solo or a *Catalog twice*** (a reason task) draws *Looks right* only.
 */

import type { Doc } from '../../_generated/dataModel';
import { mergePairRefusal } from '../../waterBodies';
import type { CorpusLaneRungOf, CorpusVerb } from '../corpusRules';
import { drawingInReview } from '../corpusTaskKinds/pairs';
import { goneBecause, TASK_LEFT } from '../corpusTasks';

/** A pair whose drawing is back in review: the Inbox's *Drawn* item decides it (D289). */
export const PAIR_IN_REVIEW =
  'A skater’s drawing in this pair is in review; decide it from the Inbox.';

/** The verbs each shape draws. */
const PAIR_VERBS: readonly CorpusVerb[] = ['keepA', 'keepB', 'notDuplicates'];
const SOLO_VERBS: readonly CorpusVerb[] = ['looksRight'];

/**
 * The rung's refusal sentence for a merge refused by `mergePairRefusal` — the write's own words — or
 * `null`.
 */
function mergeRefusal(survivor: Doc<'waterBodies'>, loser: Doc<'waterBodies'>): string | null {
  // `mergePairRefusal` reads the viewer only for the author of a drawing *in review*, which a pair
  // never is (refused above), so no viewer answers differently.
  const refused = mergePairRefusal(survivor, loser, '' as Doc<'profiles'>['_id']);
  return refused?.refusal ?? null;
}

/** The Duplicates lane's rung, per shape. */
export const duplicatesRung: CorpusLaneRungOf = async (ctx, task, body) => {
  if (task.kind !== 'pair') {
    return {
      refusal: (verb) => (SOLO_VERBS.includes(verb) ? null : NOT_THIS_SHAPE),
      offers: (verb) => SOLO_VERBS.includes(verb),
    };
  }
  const partner = task.pairedWaterBodyId ? await ctx.db.get(task.pairedWaterBodyId) : null;
  const gone = goneBecause(partner);
  const offers = (verb: CorpusVerb) => PAIR_VERBS.includes(verb);
  if (gone !== null || partner === null) {
    const left = TASK_LEFT[gone ?? 'deleted'];
    return { refusal: () => left, offers };
  }
  if (drawingInReview(body) || drawingInReview(partner)) {
    return { refusal: () => PAIR_IN_REVIEW, offers };
  }
  const keepA = mergeRefusal(body, partner);
  const keepB = mergeRefusal(partner, body);
  return {
    refusal: (verb) => {
      switch (verb) {
        case 'keepA':
          return keepA;
        case 'keepB':
          return keepB;
        case 'notDuplicates':
          return null;
        default:
          return NOT_THIS_SHAPE;
      }
    },
    offers,
  };
};

/** A verb of the lane this task's shape doesn't draw (a pair's *Looks right*, a solo's *Keep A*). */
export const NOT_THIS_SHAPE = 'That decision isn’t one this task takes.';
