/**
 * **The Recurrence lane's rung** (B01-7d, board 4.8, GR45): rule 4 of `lib/corpusRules` for a pattern
 * task, read from the pattern row as it stands — never a guess:
 *
 * - the task's pass is not the current one (the next season's opened over it, D328) → *ended*;
 * - the pattern gone (a recompute dropped it) → *gone*;
 * - promoted or suppressed since the opening → *promoted since* / *suppressed since* (a person
 *   decided it elsewhere: the old editor, the Body console, an undo);
 * - *Promote* on a stale pattern → refused (no recompute matches it, so it has no current shape).
 *
 * `offers` hides *Unsuppress* on every task row: it is drawn on the Suppressed tab's pattern rows
 * alone ({@link patternCan}). *Recompute this lake* stands while the task is open. Every verb takes
 * `corpus.preIce` (rule 1, asked before this). One pattern read, one pass read.
 */

import {
  PATTERN_NOT_SUPPRESSED,
  PATTERN_PROMOTED_SINCE,
  PATTERN_STALE,
  PATTERN_SUPPRESSED_SINCE,
} from '@skating/core';
import type { Doc } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import type { CorpusCan, CorpusLaneRung, CorpusLaneRungOf } from '../corpusRules';
import { currentPassOf, patternOfOnce } from '../corpusTaskKinds/pass';
import { TASK_LEFT } from '../corpusTasks';
import { capabilityRefusal } from '../inboxRules';

/**
 * Whether a pass task's pass is the current one — the only pass whose tasks take a decision (GR35):
 * an older pass ended when the next opened (D328), its open tasks leaving `ended` a page at a time.
 */
export async function passOfTaskIsCurrent(
  ctx: QueryCtx,
  task: Pick<Doc<'corpusTasks'>, 'season'>,
): Promise<boolean> {
  const pass = await currentPassOf(ctx);
  return pass !== null && task.season === pass.season;
}

/** The pattern's own refusal for each verb, from the row as stored (`null` row: gone). */
export function patternRung(row: Doc<'hazardRecurrence'> | null): CorpusLaneRung {
  return {
    refusal: (verb) => {
      if (row === null) return TASK_LEFT.gone;
      if (row.promotedToFeatureId !== undefined) return PATTERN_PROMOTED_SINCE;
      if (row.suppressedAt !== undefined) return PATTERN_SUPPRESSED_SINCE;
      if (verb === 'promotePattern' && row.staleSince !== undefined) return PATTERN_STALE;
      if (verb === 'unsuppressPattern') return PATTERN_NOT_SUPPRESSED;
      return null;
    },
    offers: (verb) => verb !== 'unsuppressPattern',
  };
}

/**
 * The Recurrence lane's rung (rule 4): the task's pass, then its pattern as it stands. It reads no
 * lake: the lake's standing is rule 3's, asked before it (`corpusCan`, or `passCanByStanding` from
 * the lake's library row).
 */
export async function recurrenceTaskRung(
  ctx: QueryCtx,
  task: Doc<'corpusTasks'>,
): Promise<CorpusLaneRung> {
  if (!(await passOfTaskIsCurrent(ctx, task))) {
    return { refusal: () => TASK_LEFT.ended, offers: (verb) => verb !== 'unsuppressPattern' };
  }
  return patternRung(await patternOfOnce(ctx, task.subjectId));
}

/** {@link recurrenceTaskRung} as the dispatch's rung. */
export const recurrenceRung: CorpusLaneRungOf = (ctx, task) => recurrenceTaskRung(ctx, task);

/**
 * **A read-only tab's pattern row's `can`** (GR40): *Unsuppress* on a suppressed pattern (through the
 * existing mutation, which reopens its task when it is in the current pass), nothing elsewhere — a
 * promoted row opens its feature instead. The capability first, as every Corpus rule asks.
 */
export async function patternCan(
  _ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  row: Doc<'hazardRecurrence'>,
): Promise<CorpusCan> {
  if (row.suppressedAt === undefined) return {};
  return { unsuppressPattern: capabilityRefusal(viewer, 'corpus.preIce') };
}
