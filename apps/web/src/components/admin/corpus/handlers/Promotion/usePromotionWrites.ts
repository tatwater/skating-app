import { api } from '@skating/convex/api';
import { waterBodyDisplayName } from '@skating/core';
import { useMutation } from 'convex/react';
import { useCallback, useMemo } from 'react';

import { useDecisionRunner, type WriteAnswer } from '../../../actions/useDecisionRunner';
import type { UndoTarget } from '../../../shell/undo';
import type {
  CorpusDecisionResult,
  DecideCandidateArgs,
  ReopenCorpusTaskArgs,
} from '../../corpusTypes';
import {
  type PromotionDecision,
  type PromotionItem,
  type PromotionVerb,
  receiptOf,
} from './promotionModel';
import { PROMOTION_WORDS as W } from './promotionWords';

/**
 * **The Promotion candidates handler's writes** (board 4.9; B01-7d, GR45): `corpusPass.decideCandidate`
 * with the task and *Promote* (the type, a note, the reason it needs) or *Leave hidden* (a reason if
 * one was given: it takes nothing away). Through the shared decision runner: a refusal is one toast
 * (D268), a landed decision the shell's receipt in the present tense, its Undo the write's own row
 * (`CorpusDecisionResult`: a promotion's undo demotes; leaving it hidden is undone by
 * `reopen_corpus_task`), never looked up. Nothing optimistic: the item's read draws what changed.
 */

export type PromotionServer = {
  decideCandidate: (args: DecideCandidateArgs) => Promise<CorpusDecisionResult>;
  /** *Reopen* on a pin left hidden (`reopenCandidate`): asked again in the pass. */
  reopenCorpusTask: (args: ReopenCorpusTaskArgs) => Promise<CorpusDecisionResult>;
};

/** The mutation the handler decides through (a test holds the handler to it). */
export const DECIDE_CANDIDATE = api.corpusPass.decideCandidate;
/** The mutation *Reopen* sends. */
export const REOPEN_CANDIDATE = api.corpusPass.reopenCorpusTask;

export function usePromotionServer(): PromotionServer {
  const decideCandidate = useMutation(DECIDE_CANDIDATE);
  const reopenCorpusTask = useMutation(REOPEN_CANDIDATE);
  return useMemo(
    () => ({ decideCandidate, reopenCorpusTask }),
    [decideCandidate, reopenCorpusTask],
  );
}

function answerOf(a: CorpusDecisionResult): WriteAnswer {
  return a.undoable
    ? { actionId: a.actionId, undoable: true, undoNeedsReason: a.undoNeedsReason }
    : { actionId: a.actionId, undoable: false };
}

export function usePromotionWrites(
  item: PromotionItem,
  server: PromotionServer,
): { decide: (d: PromotionDecision) => Promise<boolean>; pending: PromotionVerb | null } {
  const { run, pending } = useDecisionRunner<PromotionVerb>({
    itemId: item.taskId,
    subject: waterBodyDisplayName(item.lake),
  });
  const decide = useCallback(
    (d: PromotionDecision) => {
      const taskId = item.taskId as DecideCandidateArgs['taskId'];
      const send = (): Promise<CorpusDecisionResult> => {
        switch (d.verb) {
          case 'promoteCandidate':
            return server.decideCandidate({
              taskId,
              verb: 'promote',
              type: d.type,
              ...(d.note !== '' && { note: d.note }),
              reason: d.reason,
            });
          case 'leaveHidden':
            return server.decideCandidate({
              taskId,
              verb: 'leaveHidden',
              ...(d.reason !== '' && { reason: d.reason }),
            });
          case 'reopenCandidate':
            return server.reopenCorpusTask({ taskId });
        }
      };
      return run({
        act: d.verb,
        what: W.theDecision,
        write: async () => {
          const answer = await send();
          // A promotion's row targets the feature it made, leaving it hidden the task (`corpusTask`):
          // the receipt's Undo is the answer's own row either way.
          const target: UndoTarget = { targetType: 'corpusTask', targetId: item.taskId };
          return { target, answer: answerOf(answer) };
        },
        receipt: receiptOf(item, d),
      });
    },
    [run, server, item],
  );
  return { decide, pending };
}
