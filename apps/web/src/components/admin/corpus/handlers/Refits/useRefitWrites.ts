import { api } from '@skating/convex/api';
import { useMutation } from 'convex/react';
import { useCallback, useMemo } from 'react';

import { useDecisionRunner } from '../../../actions/useDecisionRunner';
import type { UndoTarget } from '../../../shell/undo';
import type { CorpusDecisionResult, SettleRefitArgs } from '../../corpusTypes';
import { type RefitLever, type RefitsItem, type RefitVerb, receiptOf } from './refitsModel';
import { REFIT_WORDS as W } from './refitWords';

/**
 * **The Chord re-fits handler's one write** (board 4.6): `corpusRefits.settleRefit` with the task and
 * what it takes (GR22: `refit`, `drawn`, `reclip` or `asIs`). Through the shared decision runner: a
 * refusal is one toast (D268), a landed decision the shell's receipt in the present tense, its Undo
 * the row the write answered with (`settle_refit`, on the bay), never looked up. Nothing optimistic:
 * the item's read draws what changed.
 */

/** The write, as the handler calls it (a story or a test fakes it). */
export type RefitServer = {
  settleRefit: (args: SettleRefitArgs) => Promise<CorpusDecisionResult>;
};

/** The mutation the handler decides through (a test holds the handler to it). */
export const SETTLE_REFIT = api.corpusRefits.settleRefit;

export function useRefitServer(): RefitServer {
  const settleRefit = useMutation(SETTLE_REFIT);
  return useMemo(() => ({ settleRefit }), [settleRefit]);
}

export function useRefitWrites(
  item: Pick<RefitsItem, 'taskId' | 'bay'>,
  server: RefitServer,
): { decide: (lever: RefitLever) => Promise<boolean>; pending: RefitVerb | null } {
  const { run, pending } = useDecisionRunner<RefitVerb>({
    itemId: item.taskId,
    subject: item.bay.name,
  });
  const taskId = item.taskId;
  const bay = item.bay;
  const decide = useCallback(
    (lever: RefitLever) =>
      run({
        act: lever.verb,
        what: W.theDecision,
        // Every end lands on the bay: `settle_refit`'s row targets the sub-area.
        write: async () => ({
          target: { targetType: 'waterBodySubArea', targetId: bay.id } satisfies UndoTarget,
          answer: await server.settleRefit({ taskId, take: lever.take }),
        }),
        receipt: receiptOf(bay.name, lever.verb),
      }),
    [run, server, taskId, bay],
  );
  return { decide, pending };
}
