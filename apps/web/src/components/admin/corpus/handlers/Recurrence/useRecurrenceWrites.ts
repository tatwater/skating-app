import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { waterBodyDisplayName } from '@skating/core';
import { useMutation } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useCallback, useMemo } from 'react';

import { useDecisionRunner, type WriteAnswer } from '../../../actions/useDecisionRunner';
import type { UndoTarget } from '../../../shell/undo';
import { type CorpusDecisionResult, type DecidePatternArgs, isTaskView } from '../../corpusTypes';
import {
  type RecurrenceDecision,
  type RecurrenceItem,
  type RecurrenceVerb,
  receiptOf,
} from './recurrenceModel';
import { RECURRENCE_WORDS as W } from './recurrenceWords';

/**
 * **The Recurrence handler's writes** (board 4.8; B01-7d, GR45, GR40):
 *
 * - *Promote* and *Suppress* a pass task: `corpusPass.decidePattern` with the task, the verb, the
 *   type and note on a promotion, and the reason (required to either).
 * - *Unsuppress* a Suppressed tab's pattern: `recurrence.unsuppress` (the pattern, the reason),
 *   which reopens its task when it is in this season's pass (the server's) and answers its own row.
 * - *Recompute this lake*: `recurrence.recomputeForBody` with the task's body (audited
 *   `recompute_recurrence`, no undo: a recompute rereads the record).
 *
 * Through the shared decision runner: a refusal is one toast (D268), a landed decision the shell's
 * receipt in the present tense, its Undo the row the write answered with (`decidePattern`'s
 * `CorpusDecisionResult`, `unsuppress`'s `PatternDecisionResult`), never looked up — a recompute
 * answers none, so it offers no Undo. Nothing optimistic: the item's read draws what changed.
 */

/** The writes, as the handler calls them (a story or a test fakes them). */
export type RecurrenceServer = {
  decidePattern: (args: DecidePatternArgs) => Promise<CorpusDecisionResult>;
  unsuppress: (args: {
    recurrenceId: Id<'hazardRecurrence'>;
    reason: string;
  }) => Promise<FunctionReturnType<typeof api.recurrence.unsuppress>>;
  recomputeForBody: (args: { waterBodyId: Id<'waterBodies'> }) => Promise<unknown>;
};

/** The mutations the handler decides through (a test holds the handler to them). */
export const RECURRENCE_WRITES = {
  decidePattern: api.corpusPass.decidePattern,
  unsuppress: api.recurrence.unsuppress,
  recomputeForBody: api.recurrence.recomputeForBody,
} as const;

export function useRecurrenceServer(): RecurrenceServer {
  const decidePattern = useMutation(RECURRENCE_WRITES.decidePattern);
  const unsuppress = useMutation(RECURRENCE_WRITES.unsuppress);
  const recomputeForBody = useMutation(RECURRENCE_WRITES.recomputeForBody);
  return useMemo(
    () => ({ decidePattern, unsuppress, recomputeForBody }),
    [decidePattern, unsuppress, recomputeForBody],
  );
}

/** A decision's answer as the receipt's Undo reads it. */
function answerOf(a: WriteAnswer): WriteAnswer {
  return a.undoable
    ? { actionId: a.actionId, undoable: true, undoNeedsReason: a.undoNeedsReason }
    : { actionId: a.actionId, undoable: false };
}

export function useRecurrenceWrites(
  item: RecurrenceItem,
  server: RecurrenceServer,
): { decide: (d: RecurrenceDecision) => Promise<boolean>; pending: RecurrenceVerb | null } {
  const itemId = isTaskView(item) ? item.taskId : item.ref;
  const { run, pending } = useDecisionRunner<RecurrenceVerb>({
    itemId,
    subject: waterBodyDisplayName(item.lake),
  });
  const decide = useCallback(
    (d: RecurrenceDecision) => {
      const pattern: UndoTarget = { targetType: 'hazardRecurrence', targetId: item.pattern };
      const write = async () => {
        switch (d.verb) {
          case 'promotePattern':
          case 'suppressPattern': {
            if (!isTaskView(item)) throw new Error('A decision needs the pattern’s task.');
            const args: DecidePatternArgs =
              d.verb === 'promotePattern'
                ? {
                    taskId: item.taskId as DecidePatternArgs['taskId'],
                    verb: 'promote',
                    type: d.type,
                    ...(d.note !== '' && { note: d.note }),
                    reason: d.reason,
                  }
                : {
                    taskId: item.taskId as DecidePatternArgs['taskId'],
                    verb: 'suppress',
                    reason: d.reason,
                  };
            const answer = await server.decidePattern(args);
            return { target: pattern, answer: answerOf(answer) };
          }
          case 'unsuppressPattern': {
            const answer = await server.unsuppress({
              recurrenceId: item.pattern as Id<'hazardRecurrence'>,
              reason: d.reason,
            });
            return { target: pattern, answer: answerOf(answer) };
          }
          case 'recompute': {
            if (!isTaskView(item)) throw new Error('A recompute needs the pattern’s lake.');
            await server.recomputeForBody({ waterBodyId: item.body.id as Id<'waterBodies'> });
            return {
              target: { targetType: 'waterbody', targetId: item.body.id } satisfies UndoTarget,
              answer: null,
            };
          }
        }
      };
      return run({
        act: d.verb,
        what: W.theDecision,
        write,
        receipt: receiptOf(item, d),
      });
    },
    [run, server, item],
  );
  return { decide, pending };
}
