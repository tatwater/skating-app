/**
 * **The Promotion candidates lane's rung** (B01-7d, board 4.9, GR45): rule 4 of `lib/corpusRules` for a
 * candidate task, read from the pin as it stands:
 *
 * - the task's pass is not the current one (D328) → *ended*;
 * - the pin gone (erased) → *gone*; hidden, withdrawn or merged into another since → *changed since*
 *   (the drift repair leaves the task `gone` within its rotation; the rung refuses at once, GR36);
 * - promoted since (by itself, or with its pattern: GR37) → *promoted since*.
 *
 * *Leave hidden* takes no reason (it takes nothing away); *Promote* takes one — the write's argument
 * check, after the rule. Every verb takes `corpus.preIce` (rule 1, asked before this). One pin read,
 * one pass read.
 */

import { PIN_CHANGED_SINCE, PIN_PROMOTED_SINCE } from '@skating/core';
import type { Doc } from '../../_generated/dataModel';
import type { CorpusLaneRung, CorpusLaneRungOf } from '../corpusRules';
import { pinOfOnce } from '../corpusTaskKinds/pass';
import { TASK_LEFT } from '../corpusTasks';
import { passOfTaskIsCurrent } from './recurrence';

/** The pin's own refusal for each verb, from the pin as stored (`null`: gone). */
export function pinRung(hazard: Doc<'hazards'> | null): CorpusLaneRung {
  return {
    refusal: () => {
      if (hazard === null) return TASK_LEFT.gone;
      if (hazard.promotedToFeatureId !== undefined) return PIN_PROMOTED_SINCE;
      if (hazard.moderationStatus !== 'visible' || hazard.mergedIntoHazardId !== undefined) {
        return PIN_CHANGED_SINCE;
      }
      return null;
    },
  };
}

/** The Promotion candidates lane's rung (rule 4): the task's pass, then its pin as it stands. */
export const promotionRung: CorpusLaneRungOf = async (ctx, task) => {
  if (!(await passOfTaskIsCurrent(ctx, task))) return { refusal: () => TASK_LEFT.ended };
  return pinRung(await pinOfOnce(ctx, task.subjectId));
};
