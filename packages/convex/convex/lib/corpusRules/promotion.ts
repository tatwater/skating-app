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

import {
  PASS_NOT_LEFT_HIDDEN,
  PIN_CHANGED_SINCE,
  PIN_PROMOTED_SINCE,
  SCOPE_ALL,
} from '@skating/core';
import type { Doc } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import type { CorpusLaneRung, CorpusLaneRungOf } from '../corpusRules';
import { pinOf, pinOfOnce } from '../corpusTaskKinds/pass';
import { NO_SUCH_TASK, TASK_LEFT } from '../corpusTasks';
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

/**
 * The Promotion candidates lane's rung (rule 4): the task's pass, then its pin as it stands. It reads
 * no lake (rule 3's, asked before it).
 */
export async function promotionTaskRung(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'>,
): Promise<CorpusLaneRung> {
  if (!(await passOfTaskIsCurrent(ctx, task))) return { refusal: () => TASK_LEFT.ended };
  return pinRung(await pinOfOnce(ctx, task.subjectId));
}

/** {@link promotionTaskRung} as the dispatch's rung. */
export const promotionRung: CorpusLaneRungOf = (ctx, task) => promotionTaskRung(ctx, task);

/**
 * Why a task can't be reopened now (`null`: it can) — *Reopen*'s rule (`reopenCandidate`): it must be
 * a pin the current pass left hidden, on a lake not removed since (its library row's standing: one
 * small row, never the lake — a removed lake's tasks leave, so a reopen would write its row and the
 * task go `gone`), and the pin must still wait — the rung's own words otherwise. The write, the
 * reads' `can` and the undo's offer ask it.
 */
export async function reopenRefusal(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'> | null,
): Promise<string | null> {
  if (task === null) return NO_SUCH_TASK;
  if (task.status === 'left') return TASK_LEFT[task.leftBecause ?? 'notAsserted'];
  if (task.status !== 'decided' || task.decision !== 'left_hidden') return PASS_NOT_LEFT_HIDDEN;
  if (!(await passOfTaskIsCurrent(ctx, task))) return TASK_LEFT.ended;
  const lib = await ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', task.waterBodyId).eq('scope', SCOPE_ALL))
    .first();
  if (lib?.standing === 'removed') return TASK_LEFT.removed;
  return pinRung(await pinOf(ctx, task.subjectId)).refusal('promoteCandidate');
}
