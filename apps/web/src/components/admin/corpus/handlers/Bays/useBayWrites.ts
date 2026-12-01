import { api } from '@skating/convex/api';
import { useMutation } from 'convex/react';
import { useCallback, useMemo } from 'react';

import { useDecisionRunner } from '../../../actions/useDecisionRunner';
import type {
  BayFoldArgs,
  CorpusDecisionResult,
  FoldIntoBayArgs,
  NotABayArgs,
} from '../../corpusTypes';
import { landedOn } from '../taskItem';
import type { BayDecision } from './BaysInspector';
import { type BaysItem, type BayVerb, bayName, receiptOf } from './baysModel';
import { BAY_WORDS as W } from './bayWords';

/**
 * **The Orphan bays handler's four writes** (board 4.5): `corpusBays.makeBay` and `bayToLandmark`
 * with the task and the parent picked (each a merge, its Undo the unmerge that removes the child
 * first, D321), `foldIntoBay` with the bay the lake already holds (D323), and `notABay` with the
 * class picked and the class and evidence its menu opened on (`shown`, `evidence`: refused once the
 * body moves or the task refreshes, Co40). Through the
 * shared decision runner: a refusal is one toast (D268), a landed decision the shell's receipt in
 * the present tense with Undo on the row the write answered with.
 */

/** The writes, as the handler calls them (a story or a test fakes them). */
export type BayServer = {
  makeBay: (args: BayFoldArgs) => Promise<CorpusDecisionResult>;
  bayToLandmark: (args: BayFoldArgs) => Promise<CorpusDecisionResult>;
  foldIntoBay: (args: FoldIntoBayArgs) => Promise<CorpusDecisionResult>;
  notABay: (args: NotABayArgs) => Promise<CorpusDecisionResult>;
};

/** The mutations the handler decides through (a test holds the handler to them). */
export const BAY_WRITES = {
  makeBay: api.corpusBays.makeBay,
  bayToLandmark: api.corpusBays.bayToLandmark,
  foldIntoBay: api.corpusBays.foldIntoBay,
  notABay: api.corpusBays.notABay,
} as const;

export function useBayServer(): BayServer {
  const makeBay = useMutation(BAY_WRITES.makeBay);
  const bayToLandmark = useMutation(BAY_WRITES.bayToLandmark);
  const foldIntoBay = useMutation(BAY_WRITES.foldIntoBay);
  const notABay = useMutation(BAY_WRITES.notABay);
  return useMemo(
    () => ({ makeBay, bayToLandmark, foldIntoBay, notABay }),
    [makeBay, bayToLandmark, foldIntoBay, notABay],
  );
}

/** The write a decision sends, with the task and its parent, bay or class. */
function send(server: BayServer, taskId: BaysItem['taskId'], d: BayDecision) {
  switch (d.verb) {
    case 'makeBay':
      return server.makeBay({ taskId, parentId: d.parent.id });
    case 'bayToLandmark':
      return server.bayToLandmark({ taskId, parentId: d.parent.id });
    case 'foldIntoBay':
      return server.foldIntoBay({ taskId, subAreaId: d.subAreaId });
    case 'notABay':
      return server.notABay({
        taskId,
        bodyClass: d.bodyClass,
        shown: d.shown,
        evidence: d.evidence,
      });
  }
}

export function useBayWrites(
  item: Pick<BaysItem, 'taskId' | 'body'>,
  server: BayServer,
): { decide: (d: BayDecision) => Promise<boolean>; pending: BayVerb | null } {
  const { run, pending } = useDecisionRunner<BayVerb>({
    itemId: item.taskId,
    subject: bayName(item),
  });
  const taskId = item.taskId;
  const bayId = item.body.id;
  const decide = useCallback(
    (d: BayDecision) =>
      run({
        act: d.verb,
        what: W.theDecision,
        // Every way out lands on the bay: a fold's merge row targets the bay merged away.
        write: async () => landedOn(bayId, await send(server, taskId, d)),
        receipt: receiptOf(d),
      }),
    [run, server, taskId, bayId],
  );
  return { decide, pending };
}
